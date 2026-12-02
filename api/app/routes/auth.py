from datetime import datetime, timezone
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from pydantic import BaseModel, Field

from .. import db
from ..config import settings
from ..deps import current_user_id, user_context
from ..security import hash_token, new_session_token, verify_password, verify_totp

router = APIRouter(prefix="/auth", tags=["auth"])

GENERIC_FAILURE = "Identifiants invalides."


class LoginBody(BaseModel):
    # Pas de EmailStr ici : il refuse les domaines réservés (.local, .test…) et la connexion
    # n'a pas à juger le format — le compte existe ou non, et la réponse reste générique.
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=1, max_length=256)
    totp_code: str | None = Field(default=None, max_length=12)


@router.post("/login")
def login(body: LoginBody, request: Request, response: Response) -> dict:
    with db.transaction() as conn:
        user = conn.execute("SELECT * FROM app_auth_lookup_user(%s)", (body.email.strip(),)).fetchone()

    now = datetime.now(timezone.utc)
    password_ok = verify_password(body.password, user["password_hash"] if user else None)
    if not user or not user["is_active"] or not password_ok:
        if user:
            with db.transaction() as conn:
                conn.execute(
                    "SELECT app_register_login_failure(%s, %s, %s)",
                    (user["user_id"], settings.max_login_failures, settings.lock_minutes),
                )
        raise HTTPException(status_code=401, detail=GENERIC_FAILURE)
    if user["locked_until"] and user["locked_until"] > now:
        raise HTTPException(status_code=423, detail="Compte temporairement verrouillé. Réessayez plus tard.")

    if user["mfa_enrolled_at"] and user["mfa_secret_ciphertext"]:
        if not body.totp_code:
            raise HTTPException(status_code=401, detail="mfa_required")
        if not verify_totp(user["mfa_secret_ciphertext"], body.totp_code):
            with db.transaction() as conn:
                conn.execute(
                    "SELECT app_register_login_failure(%s, %s, %s)",
                    (user["user_id"], settings.max_login_failures, settings.lock_minutes),
                )
            raise HTTPException(status_code=401, detail=GENERIC_FAILURE)

    token, token_hash, expires_at = new_session_token()
    with db.transaction(user["user_id"]) as conn:
        conn.execute("SELECT app_register_login_success(%s)", (user["user_id"],))
        conn.execute(
            "INSERT INTO auth_sessions (user_id, token_hash, expires_at) VALUES (%s, %s, %s)",
            (user["user_id"], token_hash, expires_at),
        )
    response.set_cookie(
        settings.cookie_name,
        token,
        max_age=settings.session_hours * 3600,
        httponly=True,
        secure=settings.cookie_secure,
        samesite="strict",
        path="/",
    )
    return {"expires_at": expires_at, "password_reset_required": user["password_reset_required"]}


@router.post("/logout", status_code=204)
def logout(request: Request, response: Response, user_id: UUID = Depends(current_user_id)) -> None:
    token = request.cookies.get(settings.cookie_name)
    if token:
        with db.transaction(user_id) as conn:
            conn.execute(
                "UPDATE auth_sessions SET revoked_at = clock_timestamp() WHERE token_hash = %s AND revoked_at IS NULL",
                (hash_token(token),),
            )
    response.delete_cookie(settings.cookie_name, path="/")


@router.get("/me")
def me(user_id: UUID = Depends(current_user_id), conn=Depends(user_context)) -> dict:
    user = conn.execute("SELECT id, email FROM app_users WHERE id = %s", (user_id,)).fetchone()
    memberships = conn.execute(
        """SELECT company_id, role_name FROM company_memberships
           WHERE user_id = %s AND status = 'active' AND valid_from <= CURRENT_DATE
             AND (valid_until IS NULL OR valid_until >= CURRENT_DATE)""",
        (user_id,),
    ).fetchall()
    companies = []
    for membership in memberships:
        db.set_context(conn, user_id, membership["company_id"])
        company = conn.execute(
            "SELECT id, legal_name, functional_currency FROM companies WHERE id = %s",
            (membership["company_id"],),
        ).fetchone()
        if company:
            companies.append({**company, "role": membership["role_name"]})
    return {"id": user["id"], "email": user["email"], "companies": companies}
