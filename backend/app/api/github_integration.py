from fastapi import APIRouter, Depends, Header, Request, Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_project_actor, require_permission
from app.database import get_db
from app.domain.github_integration import (
    delete_integration,
    get_integration,
    handle_webhook,
    integration_output,
    upsert_integration,
)
from app.models import Project
from app.rbac import PERM_PROJECT_MANAGE, PERM_PROJECT_READ, ActorContext
from app.schemas import GitIntegrationOut, GitIntegrationUpsert, GitWebhookResultOut

router = APIRouter(prefix="/api/v1/projects/{project_id}", tags=["github"])


@router.get("/integrations/github", response_model=GitIntegrationOut | None)
async def get_github_integration(
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> GitIntegrationOut | None:
    project, actor = ctx
    require_permission(actor, PERM_PROJECT_READ)
    integration = await get_integration(db, project.id)
    return integration_output(integration) if integration is not None else None


@router.put("/integrations/github", response_model=GitIntegrationOut)
async def put_github_integration(
    payload: GitIntegrationUpsert,
    response: Response,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> GitIntegrationOut:
    project, actor = ctx
    require_permission(actor, PERM_PROJECT_MANAGE)
    response.headers["Cache-Control"] = "no-store"
    return await upsert_integration(db, project, actor, payload)


@router.delete("/integrations/github", status_code=204)
async def delete_github_integration(
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> Response:
    project, actor = ctx
    require_permission(actor, PERM_PROJECT_MANAGE)
    await delete_integration(db, project, actor)
    return Response(status_code=204)


@router.post("/git-webhooks/github", response_model=GitWebhookResultOut)
async def receive_github_webhook(
    project_id: str,
    request: Request,
    x_github_event: str = Header(default=""),
    x_hub_signature_256: str | None = Header(default=None),
    db: AsyncSession = Depends(get_db),
) -> GitWebhookResultOut:
    return await handle_webhook(db, project_id, x_github_event, x_hub_signature_256, await request.body())
