"""Public OAuth login and human-only external-account management."""

import secrets
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from fastapi.responses import RedirectResponse
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.auth import user_out
from app.api.deps import get_human_user
from app.config import settings
from app.database import get_db
from app.domain import oauth
from app.models import User, UserOAuthAccount
from app.schemas import (
    AuthResponse,
    OAuthAccountOut,
    OAuthAccountsResponse,
    OAuthExchangeRequest,
    OAuthLinkRequest,
    OAuthLinkUrlResponse,
    OAuthProvidersResponse,
)
from app.security import create_access_token, has_password

router = APIRouter(prefix="/api/v1/auth/oauth", tags=["oauth"])
BROWSER_COOKIE = "coop_oauth_browser"
NO_STORE = {"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"}


def browser_cookie(request: Request, response: Response) -> str:
    # Reuse this browser's proof so parallel tabs do not invalidate each other.
    # Only its digest enters URLs; the proof remains in a host-only HttpOnly cookie.
    nonce = request.cookies.get(BROWSER_COOKIE) or secrets.token_urlsafe(32)
    response.set_cookie(
        BROWSER_COOKIE, nonce, httponly=True, samesite="lax", path=router.prefix,
        max_age=max(0, settings.oauth_state_ttl_seconds) + 60,
        secure=request.url.scheme == "https" or urlsplit(settings.public_base_url).scheme == "https",
    )
    return nonce


def require_provider(provider: str) -> None:
    if provider not in oauth.PROVIDERS:
        raise HTTPException(status_code=404, detail="Unknown OAuth provider")
    if not oauth.provider_configured(provider):
        raise HTTPException(status_code=503, detail="OAuth provider is not configured")


def callback_redirect(**params) -> RedirectResponse:
    from urllib.parse import urlencode

    return RedirectResponse(f"{settings.frontend_base_url.rstrip('/')}/auth/callback?{urlencode(params)}",
                            status_code=302, headers=NO_STORE)


@router.get("/providers", response_model=OAuthProvidersResponse)
async def providers() -> OAuthProvidersResponse:
    return OAuthProvidersResponse(providers=oauth.provider_list())


@router.get("/{provider}/authorize")
async def authorize(provider: str, request: Request, next: str = "/") -> RedirectResponse:
    require_provider(provider)
    response = RedirectResponse("/", status_code=302, headers=NO_STORE)
    nonce = browser_cookie(request, response)
    response.headers["location"] = oauth.authorize_url(provider, next, nonce)
    return response


@router.post("/{provider}/link-url", response_model=OAuthLinkUrlResponse)
async def link_url(provider: str, request: Request, response: Response, payload: OAuthLinkRequest | None = None,
                   user: User = Depends(get_human_user)) -> OAuthLinkUrlResponse:
    require_provider(provider)
    response.headers.update(NO_STORE)
    nonce = browser_cookie(request, response)
    return OAuthLinkUrlResponse(authorize_url=oauth.authorize_url(
        provider, payload.next if payload else "/", nonce, user.id,
    ))


@router.get("/{provider}/callback")
async def callback(provider: str, request: Request, state: str = "", code: str = "", error: str | None = None,
                   db: AsyncSession = Depends(get_db)) -> RedirectResponse:
    try:
        claims = oauth.consume_state(state, provider, request.cookies.get(BROWSER_COOKIE, ""))
    except oauth.OAuthError:
        return callback_redirect(error="invalid_state", provider=provider)
    if error is not None:
        return callback_redirect(error="oauth_denied", provider=provider)
    if not code or not oauth.provider_configured(provider):
        return callback_redirect(error="provider_error", provider=provider)
    try:
        identity = await oauth.fetch_identity(provider, code)
        user = await oauth.resolve_identity(db, provider, identity, claims)
    except (oauth.OAuthError, IntegrityError) as exc:
        await db.rollback()
        reason = "already_linked" if isinstance(exc, IntegrityError) or str(exc) == "already_linked" else "provider_error"
        return callback_redirect(error=reason, provider=provider)
    return callback_redirect(ticket=oauth.issue_ticket(user, claims["browser_hash"]), mode=claims["mode"], provider=provider,
                             next=oauth.safe_next(claims.get("next", "/")))


@router.post("/exchange", response_model=AuthResponse)
async def exchange(payload: OAuthExchangeRequest, request: Request, response: Response,
                   db: AsyncSession = Depends(get_db)) -> AuthResponse:
    response.headers.update(NO_STORE)
    try:
        user_id = oauth.consume_ticket(payload.ticket, request.cookies.get(BROWSER_COOKIE, ""))
    except oauth.OAuthError as exc:
        raise HTTPException(status_code=401, detail="Invalid or expired OAuth ticket", headers=NO_STORE) from exc
    user = await db.get(User, user_id)
    if not user:
        raise HTTPException(status_code=401, detail="User no longer exists", headers=NO_STORE)
    return AuthResponse(access_token=create_access_token(user.id, user.email), user=user_out(user))


@router.get("/accounts", response_model=OAuthAccountsResponse)
async def accounts(user: User = Depends(get_human_user), db: AsyncSession = Depends(get_db)) -> OAuthAccountsResponse:
    rows = await db.scalars(select(UserOAuthAccount).where(UserOAuthAccount.user_id == user.id)
                            .order_by(UserOAuthAccount.provider))
    return OAuthAccountsResponse(has_password=has_password(user.password_hash), providers=oauth.provider_list(),
                                 accounts=[OAuthAccountOut.model_validate(row) for row in rows])


@router.delete("/accounts/{provider}", status_code=204)
async def unlink(provider: str, user: User = Depends(get_human_user), db: AsyncSession = Depends(get_db)) -> Response:
    user = await oauth.lock_user(db, user.id)
    if not user:
        raise HTTPException(status_code=401, detail="User no longer exists")
    rows = list(await db.scalars(select(UserOAuthAccount).where(UserOAuthAccount.user_id == user.id)))
    account = next((row for row in rows if row.provider == provider), None)
    if not account:
        raise HTTPException(status_code=404, detail="OAuth account not found")
    if not has_password(user.password_hash) and len(rows) <= 1:
        raise HTTPException(status_code=400, detail="Cannot remove the last login method")
    await db.delete(account)
    await db.commit()
    return Response(status_code=204)
