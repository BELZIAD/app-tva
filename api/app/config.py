import os
from dataclasses import dataclass


def _bool(name: str, default: bool) -> bool:
    return os.getenv(name, str(default)).strip().lower() in {"1", "true", "yes", "on"}


@dataclass(frozen=True)
class Settings:
    app_env: str = os.getenv("APP_ENV", "development")
    postgres_host: str = os.getenv("POSTGRES_HOST", "db")
    postgres_port: int = int(os.getenv("POSTGRES_PORT", "5432"))
    postgres_db: str = os.getenv("POSTGRES_DB", "app_tva_dev")
    db_app_user: str = os.getenv("DB_APP_USER", "tva_app")
    db_app_password: str = os.getenv("DB_APP_PASSWORD", "")
    session_hours: int = int(os.getenv("SESSION_HOURS", "8"))
    cookie_name: str = os.getenv("SESSION_COOKIE_NAME", "tva_session")
    cookie_secure: bool = _bool("COOKIE_SECURE", True)
    max_login_failures: int = int(os.getenv("MAX_LOGIN_FAILURES", "5"))
    lock_minutes: int = int(os.getenv("LOGIN_LOCK_MINUTES", "15"))
    mfa_encryption_key: str = os.getenv("MFA_ENCRYPTION_KEY", "")
    mfa_issuer: str = os.getenv("MFA_ISSUER", "APP TVA")


settings = Settings()
