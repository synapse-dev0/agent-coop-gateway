"""Per-application fixed-window limits with optional shared Redis counters."""

import hashlib
import math
import re
import time
import weakref
from collections import OrderedDict

from starlette.datastructures import Headers, MutableHeaders
from starlette.responses import JSONResponse

from app.config import settings
from app.domain.pubsub import RedisClient

_LIMITERS: weakref.WeakSet = weakref.WeakSet()
_PROJECT_EVENTS = re.compile(r"/api/v1/projects/[^/]+/events/?$")
_WEBHOOK = re.compile(r"/api/v1/projects/[^/]+/git-webhooks/github/?$")
_OAUTH = re.compile(r"/api/v1/auth/oauth/[^/]+/(authorize|callback)/?$")
_AUTH_POST = {
    "/api/v1/auth/login", "/api/v1/auth/register", "/api/v1/auth/oauth/exchange", "/api/v1/demos/quick-login",
}


def reset_rate_limiter() -> None:
    """Reset local state for isolated tests; shared Redis counters retain their TTL."""
    for limiter in list(_LIMITERS):
        limiter.windows.clear()
        limiter.redis_retry_at = 0
        limiter.redis_connected = False


class RateLimitMiddleware:
    def __init__(self, app):
        self.app = app
        self.windows: OrderedDict[str, tuple[int, int]] = OrderedDict()
        self.redis_retry_at = 0.0
        self.redis_connected = False
        _LIMITERS.add(self)

    async def __call__(self, scope, receive, send):
        if "app" in scope:
            scope["app"].state.rate_limiter = self
        if scope["type"] != "http" or not settings.rate_limit_enabled:
            return await self.app(scope, receive, send)
        path, method = scope["path"], scope["method"]
        if (
            method == "OPTIONS" or path in {"/health", "/health/ready"}
            or (method == "GET" and (path.rstrip("/") == "/api/v1/notifications/stream" or _PROJECT_EVENTS.fullmatch(path)))
            or not (path.startswith("/api/v1/") or path == "/mcp" or path.startswith("/mcp/"))
        ):
            return await self.app(scope, receive, send)
        headers = Headers(scope=scope)
        ip = (scope.get("client") or ("unknown", 0))[0]
        if settings.rate_limit_trust_proxy_headers:
            ip = headers.get("x-forwarded-for", "").split(",", 1)[0].strip() or ip
        if (method == "POST" and path.rstrip("/") in _AUTH_POST) or (method == "GET" and _OAUTH.fullmatch(path)):
            bucket, identity, limit = "auth", ip, settings.rate_limit_auth_rpm
        elif method == "POST" and _WEBHOOK.fullmatch(path):
            bucket, identity, limit = "webhook", f"{path.rstrip('/')}:{ip}", settings.rate_limit_webhook_rpm
        else:
            bucket, identity, limit = "api", f"ip:{ip}", settings.rate_limit_default_rpm
            parts = headers.get("authorization", "").split()
            if len(parts) == 2 and parts[0].lower() == "bearer":
                identity = "token:" + hashlib.sha256(parts[1].encode()).hexdigest()[:32]
        # Hash IP/path too: Redis keys never expose credentials or client addresses.
        key = bucket + ":" + hashlib.sha256(identity.encode()).hexdigest()[:32]
        now = time.time()
        window = int(now // 60)
        remaining_ms = max(1, math.ceil(((window + 1) * 60 - now) * 1000))
        count = None
        if settings.redis_url and time.monotonic() >= self.redis_retry_at:
            try:
                redis_key = f"coop:ratelimit:{window}:{key}"
                # INCR is atomic across replicas. Expire on every hit so an interrupted
                # first request cannot leave an immortal key; fixed window is in the key.
                count, _, ttl = await RedisClient(settings.redis_url).execute_many([
                    ("INCR", redis_key), ("PEXPIRE", redis_key, remaining_ms), ("PTTL", redis_key),
                ])
                if not isinstance(count, int) or not isinstance(ttl, int) or ttl <= 0:
                    raise ValueError("Invalid Redis counter response")
                remaining_ms = min(remaining_ms, ttl)
                self.redis_connected = True
                self.redis_retry_at = 0.0
            except Exception:
                count = None
                self.redis_connected = False
                self.redis_retry_at = time.monotonic() + 1
        if count is None:
            old_window, old_count = self.windows.get(key, (window, 0))
            count = old_count + 1 if old_window == window else 1
            self.windows[key] = (window, count)
            self.windows.move_to_end(key)
            while len(self.windows) > 10000:
                self.windows.popitem(last=False)
        retry = max(1, math.ceil(remaining_ms / 1000))
        rate_headers = {
            "X-RateLimit-Limit": str(max(0, limit)),
            "X-RateLimit-Remaining": str(max(0, limit - count)),
            "X-RateLimit-Reset": str(math.ceil(now + remaining_ms / 1000)),
        }
        if count > limit:
            response = JSONResponse(
                {"detail": "Rate limit exceeded", "retry_after_seconds": retry, "bucket": bucket},
                status_code=429, headers={**rate_headers, "Retry-After": str(retry)},
            )
            return await response(scope, receive, send)

        async def send_with_headers(message):
            if message["type"] == "http.response.start":
                MutableHeaders(scope=message).update(rate_headers)
            await send(message)

        await self.app(scope, receive, send_with_headers)
