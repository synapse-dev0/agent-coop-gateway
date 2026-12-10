"""Readiness is public; runtime and security configuration require a human JWT."""

import asyncio

from fastapi import APIRouter, Depends, Request
from fastapi.responses import JSONResponse
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_human_user
from app.config import Settings, settings
from app.database import get_db
from app.domain.pubsub import RedisClient
from app.models import User
from app.schemas import SystemStatusOut

router = APIRouter()


async def database_status(db: AsyncSession) -> dict:
    result = {"dialect": db.get_bind().dialect.name, "connected": False, "alembic_revision": None}
    try:
        async with asyncio.timeout(2):
            await db.execute(text("SELECT 1"))
            result["connected"] = True
            revisions = (await db.execute(text("SELECT version_num FROM alembic_version"))).scalars().all()
            result["alembic_revision"] = ",".join(sorted(revisions)) or None
    except Exception:
        # Missing version metadata is degraded readiness, not necessarily a dead DB.
        pass
    return result


@router.get("/health/ready")
async def readiness(db: AsyncSession = Depends(get_db)):
    database = await database_status(db)
    redis = "disabled" if not settings.redis_url else ("ok" if await RedisClient(settings.redis_url).ping() else "error")
    ready = database["connected"] and bool(database["alembic_revision"]) and redis != "error"
    return JSONResponse({
        "status": "ready" if ready else "degraded",
        "database": "ok" if database["connected"] and database["alembic_revision"] else "error",
        "redis": redis,
        "alembic_revision": database["alembic_revision"],
    }, status_code=200 if ready else 503)


@router.get("/api/v1/system/status", response_model=SystemStatusOut)
async def system_status(
    request: Request,
    _user: User = Depends(get_human_user),
    db: AsyncSession = Depends(get_db),
):
    database = await database_status(db)
    bridge = request.app.state.pubsub_bridge
    redis_ok = bool(settings.redis_url) and await RedisClient(settings.redis_url).ping()
    pubsub_ok = not settings.redis_url or (redis_ok and bridge.connected)
    limiter = getattr(request.app.state, "rate_limiter", None)
    distributed_limits = bool(settings.redis_url and settings.rate_limit_enabled and limiter and limiter.redis_connected)
    default_secret = settings.jwt_secret in {
        Settings.model_fields["jwt_secret"].default,
        "dev-only-change-me-in-production-32bytes!!",  # Compose fallback
        "please-generate-a-random-32-plus-char-secret",  # .env.example placeholder
    }
    warnings = []
    if default_secret:
        warnings.append("default_jwt_secret")
    if settings.enable_demo:
        warnings.append("demo_enabled")
    if not pubsub_ok:
        warnings.append("redis_disconnected")
    if not settings.rate_limit_enabled:
        warnings.append("rate_limit_disabled")
    return {
        "version": "1.0.0", "service": settings.app_name,
        "database": database,
        "pubsub": {"mode": "redis" if settings.redis_url else "memory", "connected": pubsub_ok, "instance_id": bridge.instance_id},
        "rate_limit": {
            "enabled": settings.rate_limit_enabled, "backend": "redis" if distributed_limits else "memory",
            "default_rpm": settings.rate_limit_default_rpm, "auth_rpm": settings.rate_limit_auth_rpm,
            "webhook_rpm": settings.rate_limit_webhook_rpm,
        },
        "oauth": {
            "github_configured": bool(settings.github_oauth_client_id and settings.github_oauth_client_secret),
            "gitlab_configured": bool(settings.gitlab_oauth_client_id and settings.gitlab_oauth_client_secret),
        },
        "security": {
            "demo_enabled": settings.enable_demo, "using_default_jwt_secret": default_secret,
            "trust_proxy_headers": settings.rate_limit_trust_proxy_headers, "warnings": warnings,
        },
    }
