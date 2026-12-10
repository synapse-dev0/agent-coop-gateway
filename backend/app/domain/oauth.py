"""OAuth provider exchange, identity resolution and short-lived one-use credentials."""

import hashlib
import secrets
import threading
import time
from dataclasses import dataclass
from urllib.parse import unquote, urlencode, urlsplit
from uuid import uuid4

import httpx
import jwt
from pydantic import EmailStr, TypeAdapter, ValidationError
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.models import User, UserOAuthAccount
from app.schemas import OAuthProviderInfo

PROVIDERS = {"github": "GitHub", "gitlab": "GitLab"}
# Pending credentials, rather than a replay blacklist, fail closed after restart.
# This deliberately process-local store follows the v1 single-process contract.
_pending: dict[str, float] = {}
_pending_lock = threading.Lock()
_email_adapter = TypeAdapter(EmailStr)


class OAuthError(Exception):
    pass


def provider_configured(provider: str) -> bool:
    return provider in PROVIDERS and bool(
        getattr(settings, f"{provider}_oauth_client_id").strip()
        and getattr(settings, f"{provider}_oauth_client_secret").strip()
    )


def provider_list() -> list[OAuthProviderInfo]:
    return [OAuthProviderInfo(provider=name, label=label, configured=provider_configured(name))
            for name, label in PROVIDERS.items()]


def safe_next(value: str) -> str:
    decoded = value
    for _ in range(3):
        if not decoded.startswith("/") or decoded.startswith("//"):
            return "/"
        if "\\" in decoded or any(ord(c) < 32 or ord(c) == 127 for c in decoded):
            return "/"
        try:
            parsed = urlsplit(decoded)
        except ValueError:
            return "/"
        if parsed.scheme or parsed.netloc:
            return "/"
        decoded = unquote(decoded)
    return value


def _issue(kind: str, ttl: int, **claims) -> str:
    now = int(time.time())
    payload = {**claims, "type": kind, "iat": now, "exp": now + ttl, "jti": uuid4().hex}
    token = jwt.encode(payload, settings.jwt_secret, algorithm=settings.jwt_algorithm)
    with _pending_lock:
        for key, expires in list(_pending.items()):
            if expires <= now:
                del _pending[key]
        _pending[payload["jti"]] = payload["exp"]
    return token


def _decode(token: str, kind: str) -> dict:
    try:
        payload = jwt.decode(token, settings.jwt_secret, algorithms=[settings.jwt_algorithm],
                             options={"require": ["exp", "iat", "jti", "type"]})
        if payload.get("type") != kind or not isinstance(payload["jti"], str):
            raise OAuthError("Invalid credential type")
        return payload
    except jwt.PyJWTError as exc:
        raise OAuthError("Invalid or expired credential") from exc


def _consume(payload: dict) -> None:
    with _pending_lock:
        expires = _pending.pop(payload["jti"], None)
        if expires is None or expires <= time.time():
            raise OAuthError("Credential already used or expired")


def callback_url(provider: str) -> str:
    return f"{settings.public_base_url.rstrip('/')}/api/v1/auth/oauth/{provider}/callback"


def browser_digest(nonce: str) -> str:
    return hashlib.sha256(nonce.encode("utf-8")).hexdigest()


def _check_browser(payload: dict, nonce: str) -> None:
    expected = payload.get("browser_hash")
    if not nonce or not isinstance(expected, str) or not secrets.compare_digest(expected, browser_digest(nonce)):
        raise OAuthError("Credential belongs to another browser")


def authorize_url(provider: str, next_path: str, browser_nonce: str, user_id: str | None = None) -> str:
    state = _issue("oauth_state", settings.oauth_state_ttl_seconds, provider=provider,
                   mode="link" if user_id else "login", next=safe_next(next_path), user_id=user_id,
                   browser_hash=browser_digest(browser_nonce))
    base = getattr(settings, f"{provider}_oauth_base_url").rstrip("/")
    path = "/login/oauth/authorize" if provider == "github" else "/oauth/authorize"
    return f"{base}{path}?{urlencode({
        'client_id': getattr(settings, f'{provider}_oauth_client_id').strip(),
        'redirect_uri': callback_url(provider), 'response_type': 'code',
        'scope': 'read:user user:email' if provider == 'github' else 'read_user', 'state': state,
    })}"


def consume_state(state: str, provider: str, browser_nonce: str) -> dict:
    payload = _decode(state, "oauth_state")
    if (payload.get("provider") != provider or payload.get("mode") not in {"link", "login"}
            or (payload["mode"] == "link" and not payload.get("user_id"))):
        raise OAuthError("Invalid state")
    _check_browser(payload, browser_nonce)
    _consume(payload)
    return payload


def issue_ticket(user: User, browser_hash: str) -> str:
    return _issue("oauth_ticket", 60, sub=user.id, browser_hash=browser_hash)


def consume_ticket(ticket: str, browser_nonce: str) -> str:
    payload = _decode(ticket, "oauth_ticket")
    if not isinstance(payload.get("sub"), str) or not payload["sub"]:
        raise OAuthError("Invalid ticket")
    _check_browser(payload, browser_nonce)
    _consume(payload)
    return payload["sub"]


@dataclass(frozen=True)
class ProviderIdentity:
    provider_user_id: str
    username: str
    email: str
    avatar_url: str
    display_name: str


def _verified_email(value) -> str:
    if not isinstance(value, str):
        return ""
    try:
        return str(_email_adapter.validate_python(value.strip().lower()))
    except ValidationError:
        return ""


def _text(value, limit: int) -> str:
    return value[:limit] if isinstance(value, str) else ""


async def fetch_identity(provider: str, code: str) -> ProviderIdentity:
    base = getattr(settings, f"{provider}_oauth_base_url").rstrip("/")
    token_path = "/login/oauth/access_token" if provider == "github" else "/oauth/token"
    api = settings.github_oauth_api_base_url.rstrip("/") if provider == "github" else f"{base}/api/v4"
    try:
        async with httpx.AsyncClient(timeout=15.0, follow_redirects=False) as client:
            response = await client.post(f"{base}{token_path}", data={
                "client_id": getattr(settings, f"{provider}_oauth_client_id").strip(),
                "client_secret": getattr(settings, f"{provider}_oauth_client_secret").strip(),
                "code": code, "grant_type": "authorization_code", "redirect_uri": callback_url(provider),
            }, headers={"Accept": "application/json"})
            response.raise_for_status()
            token_data = response.json()
            token = token_data.get("access_token") if isinstance(token_data, dict) else None
            if not isinstance(token, str) or not token or token_data.get("error"):
                raise OAuthError("Provider did not return a token")
            headers = {"Authorization": f"Bearer {token}", "Accept": "application/json"}
            response = await client.get(f"{api}/user", headers=headers)
            response.raise_for_status()
            profile = response.json()
            if not isinstance(profile, dict):
                raise OAuthError("Invalid provider profile")
            identity = profile.get("id")
            if isinstance(identity, bool) or not isinstance(identity, (int, str)) or not str(identity):
                raise OAuthError("Missing provider identity")
            if len(str(identity)) > 128:
                raise OAuthError("Invalid provider identity")
            email = ""
            if provider == "github":
                response = await client.get(f"{api}/user/emails", headers=headers)
                response.raise_for_status()
                emails = response.json()
                if not isinstance(emails, list):
                    raise OAuthError("Invalid email response")
                email = next((_verified_email(item.get("email")) for item in emails
                              if isinstance(item, dict) and item.get("verified") is True
                              and item.get("primary") is True), "")
            elif profile.get("confirmed_at") or profile.get("email_verified") is True:
                email = _verified_email(profile.get("email"))
            username = _text(profile.get("login" if provider == "github" else "username"), 128)
            return ProviderIdentity(str(identity), username, email, _text(profile.get("avatar_url"), 512),
                                    _text(profile.get("name") or username or PROVIDERS[provider], 120))
    except (httpx.HTTPError, ValueError, TypeError) as exc:
        # Never expose upstream errors or access tokens in redirects/log messages.
        raise OAuthError("Provider exchange failed") from exc


async def lock_user(db: AsyncSession, user_id: str) -> User | None:
    # A no-op write takes a per-user row lock on PostgreSQL and the writer lock
    # on SQLite, serializing link/unlink decisions on both supported databases.
    await db.execute(update(User).where(User.id == user_id).values(password_hash=User.password_hash))
    return await db.get(User, user_id, populate_existing=True)


async def resolve_identity(db: AsyncSession, provider: str, identity: ProviderIdentity, state: dict) -> User:
    account_query = select(UserOAuthAccount).where(
        UserOAuthAccount.provider == provider, UserOAuthAccount.provider_user_id == identity.provider_user_id,
    )
    account = await db.scalar(account_query)
    if state["mode"] == "link":
        user = await lock_user(db, state["user_id"])
        if not user:
            raise OAuthError("provider_error")
        if account and account.user_id != user.id:
            raise OAuthError("already_linked")
    elif account:
        user = await lock_user(db, account.user_id)
    else:
        user = await db.scalar(select(User).where(func.lower(User.email) == identity.email)) if identity.email else None
        if user:
            user = await lock_user(db, user.id)
        else:
            # Without a verified email use an unguessable address in a reserved
            # example domain, never the untrusted provider email.
            user = User(email=identity.email or f"{provider}-{uuid4().hex}@oauth.example.com",
                        display_name=identity.display_name, password_hash="!oauth_only")
            db.add(user)
            await db.flush()
    if not user:
        raise OAuthError("provider_error")
    # Re-read after taking the user lock in case another callback linked first.
    account = await db.scalar(account_query.execution_options(populate_existing=True))
    if account and account.user_id != user.id:
        raise OAuthError("already_linked")
    current = await db.scalar(select(UserOAuthAccount).where(
        UserOAuthAccount.user_id == user.id, UserOAuthAccount.provider == provider,
    ))
    if current and current.provider_user_id != identity.provider_user_id:
        # Never silently replace a different identity, including by email match.
        raise OAuthError("already_linked")
    if not account:
        account = UserOAuthAccount(user_id=user.id, provider=provider, provider_user_id=identity.provider_user_id)
        db.add(account)
    account.provider_username = identity.username
    account.provider_email = identity.email
    account.avatar_url = identity.avatar_url
    await db.commit()
    return user
