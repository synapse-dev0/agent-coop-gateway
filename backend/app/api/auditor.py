from fastapi import APIRouter, Depends, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.routing import APIRoute
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_project_actor, require_permission
from app.database import get_db
from app.domain.auditor import config_output, run_semantic_audit, test_connection, upsert_config
from app.models import Project, ProjectAuditorConfig, SemanticAuditRun
from app.rbac import PERM_PROJECT_MANAGE, PERM_PROJECT_READ, PERM_TASK_READ, ActorContext
from app.schemas import (
    AuditorConfigOut,
    AuditorConfigUpsert,
    AuditorLanguageRequest,
    AuditorTestResultOut,
    AuditTargetType,
    SemanticAuditRunOut,
)


class SecretSafeRoute(APIRoute):
    def get_route_handler(self):
        handler = super().get_route_handler()

        async def safe_handler(request: Request):
            try:
                return await handler(request)
            except RequestValidationError:
                # Pydantic/FastAPI error input and JSON decode context can contain an API key.
                return JSONResponse(status_code=422, content={"detail": "Invalid auditor request"},
                                    headers={"Cache-Control": "no-store"})
        return safe_handler


router = APIRouter(prefix="/api/v1/projects/{project_id}", tags=["auditor"], route_class=SecretSafeRoute)


@router.get("/auditor/config", response_model=AuditorConfigOut)
async def get_auditor_config(
    response: Response,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor), db: AsyncSession = Depends(get_db),
) -> AuditorConfigOut:
    project, actor = ctx
    require_permission(actor, PERM_PROJECT_READ)
    response.headers["Cache-Control"] = "no-store"
    return config_output(await db.get(ProjectAuditorConfig, project.id), project.id)


@router.put("/auditor/config", response_model=AuditorConfigOut)
async def put_auditor_config(
    payload: AuditorConfigUpsert, response: Response,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor), db: AsyncSession = Depends(get_db),
) -> AuditorConfigOut:
    project, actor = ctx
    require_permission(actor, PERM_PROJECT_MANAGE)
    response.headers["Cache-Control"] = "no-store"
    return await upsert_config(db, project, actor, payload)


@router.post("/auditor/test", response_model=AuditorTestResultOut)
async def test_auditor(
    payload: AuditorLanguageRequest | None = None,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor), db: AsyncSession = Depends(get_db),
) -> AuditorTestResultOut:
    project, actor = ctx
    require_permission(actor, PERM_PROJECT_MANAGE)
    return await test_connection(await db.get(ProjectAuditorConfig, project.id), payload.lang if payload else "zh")


@router.get("/auditor/runs", response_model=list[SemanticAuditRunOut])
async def list_auditor_runs(
    target_type: AuditTargetType | None = None, target_id: str | None = None,
    limit: int = Query(default=50, ge=1, le=200),
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor), db: AsyncSession = Depends(get_db),
):
    project, actor = ctx
    require_permission(actor, PERM_PROJECT_READ)
    query = select(SemanticAuditRun).where(SemanticAuditRun.project_id == project.id)
    if target_type is not None:
        query = query.where(SemanticAuditRun.target_type == target_type)
    if target_id is not None:
        query = query.where(SemanticAuditRun.target_id == target_id)
    return (await db.scalars(query.order_by(SemanticAuditRun.created_at.desc(), SemanticAuditRun.id.desc()).limit(limit))).all()


@router.post("/tasks/{task_id}/semantic-audit", response_model=SemanticAuditRunOut)
async def audit_task(
    task_id: str, payload: AuditorLanguageRequest | None = None,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor), db: AsyncSession = Depends(get_db),
):
    project, actor = ctx
    require_permission(actor, PERM_TASK_READ)
    return await run_semantic_audit(db, project, actor, "task_alignment", task_id, payload.lang if payload else "zh")


@router.post("/submissions/{submission_id}/semantic-audit", response_model=SemanticAuditRunOut)
async def audit_submission(
    submission_id: str, payload: AuditorLanguageRequest | None = None,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor), db: AsyncSession = Depends(get_db),
):
    project, actor = ctx
    require_permission(actor, PERM_TASK_READ)
    return await run_semantic_audit(db, project, actor, "submission_review", submission_id, payload.lang if payload else "zh")
