from contextlib import asynccontextmanager

import psycopg
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse

from . import db
from .config import settings
from .routes import accounting, auth

docs_enabled = settings.app_env == "development"


@asynccontextmanager
async def lifespan(_: FastAPI):
    yield
    db.close_pool()


app = FastAPI(
    title="APP TVA API",
    version="0.2.0",
    docs_url="/docs" if docs_enabled else None,
    redoc_url=None,
    openapi_url="/openapi.json" if docs_enabled else None,
    lifespan=lifespan,
)
app.include_router(auth.router)
app.include_router(accounting.router)


@app.exception_handler(psycopg.errors.RaiseException)
async def business_rule_violation(_: Request, error: psycopg.errors.RaiseException):
    # Règles métier levées par les triggers PostgreSQL (séparation des tâches, périodes closes, etc.)
    return JSONResponse(status_code=409, content={"detail": translate_rule(str(error).split("\n")[0])})


# Messages des triggers (001_core.sql) traduits pour l'interface; un message inconnu est renvoyé tel quel.
RULE_MESSAGES = {
    "Author and submitter cannot decide their own entry": "L'auteur ou l'émetteur d'une écriture ne peut pas la valider ni la rejeter.",
    "Only a validator or DAF may decide an entry": "Seul un validateur ou le DAF peut décider d'une écriture.",
    "A rejection reason is required": "Un motif de rejet est requis.",
    "Approved entries are immutable; create a reversal": "Une écriture approuvée est définitive; passez une contre-passation.",
    "A submitted entry is locked until a decision is recorded": "Une écriture soumise est verrouillée jusqu'à la décision.",
    "Accounting period is closed or unavailable": "La période comptable est clôturée ou indisponible.",
    "Accounting period is closed": "La période comptable est clôturée.",
    "Closed period is immutable": "Une période clôturée ne peut plus être modifiée.",
    "The period creator cannot close the same period": "Le créateur de la période ne peut pas la clôturer lui-même.",
    "Only a DAF may close a period": "Seul le DAF peut clôturer une période.",
    "Only a DAF may create accounting periods": "Seul le DAF peut ouvrir une période.",
    "Not authorized to create an accounting entry": "Vous n'êtes pas autorisé à créer une écriture.",
    "Lines may only be changed while an entry is draft or rejected": "Les lignes ne sont modifiables qu'en brouillon ou après rejet.",
}


def translate_rule(message: str) -> str:
    if message.startswith("Unsupported entry state transition"):
        return "Ce changement de statut n'est pas autorisé pour cette écriture."
    return RULE_MESSAGES.get(message, message)


@app.exception_handler(psycopg.errors.InsufficientPrivilege)
async def forbidden(_: Request, __: psycopg.errors.InsufficientPrivilege):
    return JSONResponse(status_code=403, content={"detail": "Action non autorisée."})


@app.exception_handler(psycopg.errors.IntegrityError)
async def integrity(_: Request, error: psycopg.errors.IntegrityError):
    return JSONResponse(status_code=409, content={"detail": "Donnée en conflit ou invalide."})


@app.get("/health", tags=["health"])
def health() -> dict[str, str]:
    """Check API availability and its PostgreSQL connection."""
    try:
        with db.transaction() as conn:
            conn.execute("SELECT 1")
    except Exception as error:
        raise HTTPException(status_code=503, detail="database unavailable") from error
    return {"status": "ok", "database": "ok"}
