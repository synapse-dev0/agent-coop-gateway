from typing import Literal

from fastapi import APIRouter, Depends
from fastapi.responses import Response
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_project_actor, require_permission
from app.database import get_db
from app.domain.reports import build_project_report
from app.models import Project
from app.rbac import PERM_PROJECT_READ, ActorContext
from app.schemas import ProjectReportOut

router = APIRouter(prefix="/api/v1/projects", tags=["reports"])


@router.get("/{project_id}/report", response_model=ProjectReportOut)
async def export_project_report(
    format: Literal["markdown", "json"] = "markdown",
    lang: Literal["zh", "en"] = "zh",
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> ProjectReportOut | Response:
    project, actor = ctx
    require_permission(actor, PERM_PROJECT_READ)
    report = await build_project_report(db, project, lang)
    if format == "json":
        return report
    return Response(
        report.markdown,
        media_type="text/markdown; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="{report.filename}"',
        },
    )
