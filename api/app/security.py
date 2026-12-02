import hashlib
import secrets
from datetime import datetime, timedelta, timezone

import pyotp
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError, VerifyMismatchError
from cryptography.fernet import Fernet, InvalidToken

from .config import settings

_hasher = PasswordHasher()
# Verified against when the account does not exist, to keep timing comparable.
_DUMMY_HASH = _hasher.hash("timing-equalisation-only")
MIN_PASSWORD_LENGTH = 12


def hash_password(password: str) -> str:
    if len(password) < MIN_PASSWORD_LENGTH:
        raise ValueError(f"Le mot de passe doit contenir au moins {MIN_PASSWORD_LENGTH} caractères.")
    return _hasher.hash(password)


def verify_password(password: str, stored_hash: str | None) -> bool:
    try:
        return _hasher.verify(stored_hash or _DUMMY_HASH, password) and stored_hash is not None
    except (VerifyMismatchError, VerificationError, InvalidHashError):
        return False


def new_session_token() -> tuple[str, bytes, datetime]:
    token = secrets.token_urlsafe(32)
    expires_at = datetime.now(timezone.utc) + timedelta(hours=settings.session_hours)
    return token, hash_token(token), expires_at


def hash_token(token: str) -> bytes:
    return hashlib.sha256(token.encode()).digest()


def _fernet() -> Fernet:
    if not settings.mfa_encryption_key:
        raise RuntimeError("MFA_ENCRYPTION_KEY n'est pas défini (clé Fernet, voir README).")
    return Fernet(settings.mfa_encryption_key.encode())


def new_totp_secret() -> str:
    return pyotp.random_base32()


def encrypt_totp_secret(secret: str) -> bytes:
    return _fernet().encrypt(secret.encode())


def verify_totp(ciphertext: bytes, code: str) -> bool:
    try:
        secret = _fernet().decrypt(bytes(ciphertext)).decode()
    except InvalidToken:
        return False
    return pyotp.TOTP(secret).verify(code.strip(), valid_window=1)


def totp_uri(secret: str, email: str) -> str:
    return pyotp.TOTP(secret).provisioning_uri(name=email, issuer_name=settings.mfa_issuer)
