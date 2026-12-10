import hashlib
import secrets
from datetime import UTC, datetime, timedelta

import bcrypt
import jwt

from app.config import settings


def hash_password(password: str) -> str:
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt()).decode("utf-8")


def verify_password(password: str, password_hash: str) -> bool:
    if not password_hash or not password_hash.startswith(("$2a$", "$2b$", "$2y$")):
        return False
    try:
        return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("utf-8"))
    except (ValueError, TypeError):
        return False


def has_password(password_hash: str) -> bool:
    return bool(password_hash) and not password_hash.startswith("!")


def create_access_token(user_id: str, email: str) -> str:
    expire = datetime.now(UTC) + timedelta(minutes=settings.jwt_expire_minutes)
    payload = {
        "sub": user_id,
        "email": email,
        "type": "user_jwt",
        "exp": expire,
    }
    return jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm)


def decode_access_token(token: str) -> dict | None:
    try:
        payload = jwt.decode(token, settings.jwt_secret, algorithms=[settings.jwt_algorithm])
        if payload.get("type") != "user_jwt":
            return None
        return payload
    except jwt.PyJWTError:
        return None


def generate_agent_token(scope_type: str = "project") -> tuple[str, str, str]:
    """Return (raw_token, token_prefix, token_hash)."""
    raw_secret = secrets.token_urlsafe(32)
    marker = "acgu_" if scope_type == "user" else "acg_"
    raw_token = f"{marker}{raw_secret}"
    prefix = raw_token[: len(marker) + 10]
    token_hash = hash_agent_token(raw_token)
    return raw_token, prefix, token_hash


def is_agent_token(raw: str) -> bool:
    return raw.startswith(("acg_", "acgu_"))


def hash_agent_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def generate_invite_code() -> str:
    return secrets.token_urlsafe(9)
