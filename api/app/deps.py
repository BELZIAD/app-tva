from dataclasses import dataclass
from typing import Iterator
from uuid import UUID

from fastapi import Depends, Header, HTTPException, Request
from psycopg import Connection

from . import db
from .config import settings
from .security import hash_token

ROLES_WRITE_ENTRIES = ("preparer", "validator", "daf")
ROLES_READ = ("preparer", "validator", "daf", "auditor")


@dataclass
class Context:
    conn: Connection
    user_id: UUID
    company_id: UUID
    role: str


def _unauthorized() -> HTTPException:
    return HTTPException(status_code=401, detail="Session invalide ou expirée.")


def current_user_id(request: Request) -> UUID:
    token = request.cookies.get(settings.cookie_name)
    if not token:
        raise _unauthorized()
    with db.transaction() as conn:
        row = conn.execute("SELECT app_session_user(%s) AS user_id", (hash_token(token),)).fetchone()
    if not row or not row["user_id"]:
        raise _unauthorized()
    return row["user_id"]


def user_context(user_id: UUID = Depends(current_user_id)) -> Iterator[Connection]:
    """Connection scoped to the user only (no company yet)."""
    with db.transaction(user_id) as conn:
        yield conn


def company_context(
    user_id: UUID = Depends(current_user_id),
    x_company_id: str | None = Header(default=None),
) -> Iterator[Context]:
    """Connection scoped to a verified (user, company) pair with the member's role."""
    with db.transaction(user_id) as conn:
        memberships = conn.execute(
            """SELECT company_id, role_name FROM company_memberships
               WHERE user_id = %s AND status = 'active' AND valid_from <= CURRENT_DATE
                 AND (valid_until IS NULL OR valid_until >= CURRENT_DATE)""",
            (user_id,),
        ).fetchall()
        if x_company_id:
            try:
                wanted = UUID(x_company_id)
            except ValueError:
                raise HTTPException(status_code=400, detail="X-Company-Id invalide.")
            chosen = next((m for m in memberships if m["company_id"] == wanted), None)
        elif len(memberships) == 1:
            chosen = memberships[0]
        else:
            raise HTTPException(status_code=400, detail="Précisez la société avec l'en-tête X-Company-Id.")
        if chosen is None:
            raise HTTPException(status_code=403, detail="Accès refusé à cette société.")
        db.set_context(conn, user_id, chosen["company_id"])
        yield Context(conn, user_id, chosen["company_id"], chosen["role_name"])


def require_roles(*allowed: str):
    def checker(ctx: Context = Depends(company_context)) -> Iterator[Context]:
        if ctx.role not in allowed:
            raise HTTPException(status_code=403, detail="Rôle insuffisant pour cette action.")
        yield ctx

    return checker
