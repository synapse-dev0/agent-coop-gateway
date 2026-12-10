from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from mcp.server.transport_security import TransportSecuritySettings

from app.api.auditor import router as auditor_router
from app.api.auth import router as auth_router
from app.api.comments import router as comments_router
from app.api.demos import router as demos_router
from app.api.events import router as events_router
from app.api.github_integration import router as github_integration_router
from app.api.notifications import router as notifications_router
from app.api.oauth import router as oauth_router
from app.api.projects import router as projects_router
from app.api.reports import router as reports_router
from app.api.system import router as system_router
from app.api.tasks import router as tasks_router
from app.api.tokens import router as tokens_router
from app.config import settings
from app.database import init_db
from app.domain.events import event_broker
from app.domain.notifications import notification_broker
from app.domain.pubsub import INSTANCE_ID, PubSubBridge
from app.domain.rate_limit import RateLimitMiddleware
from app.mcp_server.server import build_mcp_server


def create_app() -> FastAPI:
    mcp_srv = build_mcp_server()
    mcp_http_app = mcp_srv.streamable_http_app(
        streamable_http_path="/mcp",
        stateless_http=True,
        json_response=True,
        transport_security=TransportSecuritySettings(enable_dns_rebinding_protection=False),
    )

    bridge = PubSubBridge(settings.redis_url, event_broker, notification_broker, instance_id=INSTANCE_ID)

    @asynccontextmanager
    async def lifespan(_app: FastAPI):
        await init_db()
        await bridge.start()
        try:
            async with mcp_srv.session_manager.run():
                yield
        finally:
            await bridge.stop()

    application = FastAPI(
        title="agent-coop-gateway",
        description="BYOA 多人多 Agent 项目协作网关（MCP + REST + SSE + Webhook）",
        version="1.0.0",
        lifespan=lifespan,
    )
    application.state.mcp_server = mcp_srv

    application.state.pubsub_bridge = bridge
    application.add_middleware(RateLimitMiddleware)

    @application.middleware("http")
    async def oauth_no_store(request, call_next):
        response = await call_next(request)
        if request.url.path.startswith("/api/v1/auth/oauth/"):
            response.headers["Cache-Control"] = "no-store"
        return response

    # Last added middleware is outermost, including on early 429 responses.
    application.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["X-RateLimit-Limit", "X-RateLimit-Remaining", "X-RateLimit-Reset", "Retry-After"],
    )

    application.include_router(system_router)
    application.include_router(auditor_router)
    application.include_router(auth_router)
    application.include_router(oauth_router)
    application.include_router(demos_router)
    application.include_router(projects_router)
    application.include_router(tokens_router)
    application.include_router(tasks_router)
    application.include_router(comments_router)
    application.include_router(events_router)
    application.include_router(notifications_router)
    application.include_router(reports_router)
    application.include_router(github_integration_router)

    @application.get("/health")
    async def health() -> dict[str, str]:
        return {"status": "ok", "service": settings.app_name}

    # Mount official MCP Streamable HTTP app at root so POST /mcp works directly without 307 redirect
    application.mount("/", mcp_http_app)

    return application


app = create_app()
