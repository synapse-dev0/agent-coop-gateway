from pathlib import Path
from uuid import uuid4

from fastapi import APIRouter, Depends, File, HTTPException, Query, UploadFile, status
from fastapi.responses import FileResponse
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_project_actor, require_permission
from app.config import settings
from app.database import get_db
from app.domain.dag import load_task_dag
from app.domain.tasks import (
    _load_project_graph,
    check_conflicts,
    claim_task_service,
    create_task_service,
    publish_task_service,
    release_lease_service,
    renew_lease_service,
    review_task_service,
    scan_expired_leases,
    serialize_tasks,
    split_task_service,
    submit_deliverable_service,
    update_dependencies_service,
    update_task_service,
    waive_submission_scope_service,
)
from app.models import ConflictRecord, Project, Task, TaskReview, TaskSubmission
from app.rbac import PERM_PROJECT_READ, PERM_TASK_MANAGE, PERM_TASK_READ, PERM_TASK_SUBMIT, ActorContext
from app.schemas import (
    AttachmentMeta,
    ConflictCheckResult,
    ConflictRecordOut,
    LeaseRenewRequest,
    ReleaseLeaseRequest,
    ReviewCreate,
    ReviewOut,
    SubmissionCreate,
    SubmissionOut,
    SubmissionWaiveRequest,
    TaskCreate,
    TaskDagOut,
    TaskDependenciesUpdate,
    TaskOut,
    TaskSplitRequest,
    TaskUpdate,
)

router = APIRouter(prefix="/api/v1", tags=["tasks"])


@router.get("/projects/{project_id}/tasks", response_model=list[TaskOut])
async def list_tasks(
    status_filter: str | None = Query(default=None, alias="status"),
    leaf_only: bool = Query(default=False),
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> list[TaskOut]:
    project, actor = ctx
    require_permission(actor, PERM_TASK_READ)
    await scan_expired_leases(db, project)
    tasks, deps = await _load_project_graph(db, project.id)
    out = serialize_tasks(tasks, deps)
    if status_filter:
        out = [t for t in out if t.status == status_filter]
    if leaf_only:
        out = [t for t in out if t.is_leaf]
    return out


@router.post(
    "/projects/{project_id}/tasks",
    response_model=TaskOut,
    status_code=status.HTTP_201_CREATED,
)
async def create_task(
    payload: TaskCreate,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> TaskOut:
    project, actor = ctx
    return await create_task_service(db, project, actor, payload)


@router.get("/projects/{project_id}/tasks/dag", response_model=TaskDagOut)
async def get_task_dag(
    include_drafts: bool = True,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> TaskDagOut:
    project, actor = ctx
    require_permission(actor, PERM_TASK_READ)
    return await load_task_dag(db, project.id, include_drafts)


@router.get("/projects/{project_id}/tasks/{task_id}", response_model=TaskOut)
async def get_task(
    task_id: str,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> TaskOut:
    project, actor = ctx
    require_permission(actor, PERM_TASK_READ)
    tasks, deps = await _load_project_graph(db, project.id)
    for t in serialize_tasks(tasks, deps):
        if t.id == task_id:
            return t
    raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="任务不存在")


@router.patch("/projects/{project_id}/tasks/{task_id}", response_model=TaskOut)
async def update_task(
    task_id: str,
    payload: TaskUpdate,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> TaskOut:
    project, actor = ctx
    return await update_task_service(db, project, actor, task_id, payload)


@router.delete("/projects/{project_id}/tasks/{task_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_task(
    task_id: str,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> None:
    project, actor = ctx
    require_permission(actor, PERM_TASK_MANAGE)
    task = await db.get(Task, task_id)
    if not task or task.project_id != project.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="任务不存在")
    if task.status != "draft":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="仅草稿状态的任务可直接删除")
    await db.delete(task)
    await db.commit()


@router.post(
    "/projects/{project_id}/tasks/{task_id}/split",
    response_model=list[TaskOut],
    status_code=status.HTTP_201_CREATED,
)
async def split_task(
    task_id: str,
    payload: TaskSplitRequest,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> list[TaskOut]:
    project, actor = ctx
    return await split_task_service(db, project, actor, task_id, payload)


@router.put("/projects/{project_id}/tasks/{task_id}/dependencies", response_model=TaskOut)
async def update_dependencies(
    task_id: str,
    payload: TaskDependenciesUpdate,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> TaskOut:
    project, actor = ctx
    return await update_dependencies_service(db, project, actor, task_id, payload.depends_on_task_ids)


@router.get("/projects/{project_id}/conflicts/check", response_model=ConflictCheckResult)
async def run_conflict_check(
    task_id: str | None = Query(default=None),
    include_drafts: bool = Query(default=True),
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> ConflictCheckResult:
    project, actor = ctx
    require_permission(actor, PERM_TASK_READ)
    return await check_conflicts(db, project.id, target_task_id=task_id, include_drafts=include_drafts)


@router.get("/projects/{project_id}/conflicts", response_model=list[ConflictRecordOut])
async def list_conflict_records(
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> list[ConflictRecordOut]:
    project, actor = ctx
    require_permission(actor, PERM_TASK_READ)
    rows = (
        await db.execute(
            select(ConflictRecord)
            .where(ConflictRecord.project_id == project.id)
            .order_by(desc(ConflictRecord.created_at))
        )
    ).scalars().all()
    return [ConflictRecordOut.model_validate(r) for r in rows]


@router.post("/projects/{project_id}/tasks/{task_id}/publish", response_model=TaskOut)
async def publish_task(
    task_id: str,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> TaskOut:
    project, actor = ctx
    return await publish_task_service(db, project, actor, task_id)


@router.post("/projects/{project_id}/tasks/{task_id}/claim", response_model=TaskOut)
async def claim_task(
    task_id: str,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> TaskOut:
    project, actor = ctx
    return await claim_task_service(db, project, actor, task_id)


@router.post("/projects/{project_id}/tasks/{task_id}/lease/renew", response_model=TaskOut)
async def renew_lease(
    task_id: str,
    payload: LeaseRenewRequest = LeaseRenewRequest(),
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> TaskOut:
    project, actor = ctx
    return await renew_lease_service(db, project, actor, task_id, payload.extend_minutes)


@router.post("/projects/{project_id}/tasks/{task_id}/lease/release", response_model=TaskOut)
async def release_lease(
    task_id: str,
    payload: ReleaseLeaseRequest = ReleaseLeaseRequest(),
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> TaskOut:
    project, actor = ctx
    return await release_lease_service(db, project, actor, task_id, payload.reason)


@router.post(
    "/projects/{project_id}/tasks/{task_id}/submissions",
    response_model=SubmissionOut,
    status_code=status.HTTP_201_CREATED,
)
async def submit_deliverable(
    task_id: str,
    payload: SubmissionCreate,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> SubmissionOut:
    project, actor = ctx
    sub = await submit_deliverable_service(db, project, actor, task_id, payload)
    return SubmissionOut.model_validate(sub)


@router.get("/projects/{project_id}/submissions", response_model=list[SubmissionOut])
async def list_project_submissions(
    task_id: str | None = Query(default=None),
    status_filter: str | None = Query(default=None, alias="status"),
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> list[SubmissionOut]:
    project, actor = ctx
    require_permission(actor, PERM_TASK_READ)
    stmt = select(TaskSubmission).where(TaskSubmission.project_id == project.id)
    if task_id:
        stmt = stmt.where(TaskSubmission.task_id == task_id)
    if status_filter:
        stmt = stmt.where(TaskSubmission.status == status_filter)
    rows = (await db.execute(stmt.order_by(desc(TaskSubmission.created_at)))).scalars().all()
    return [SubmissionOut.model_validate(s) for s in rows]


@router.post("/projects/{project_id}/submissions/{submission_id}/waive-scope", response_model=SubmissionOut)
async def waive_submission_scope(
    submission_id: str,
    payload: SubmissionWaiveRequest,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> SubmissionOut:
    project, actor = ctx
    sub = await waive_submission_scope_service(db, project, actor, submission_id, payload.reason)
    return SubmissionOut.model_validate(sub)


@router.post(
    "/projects/{project_id}/tasks/{task_id}/reviews",
    response_model=ReviewOut,
    status_code=status.HTTP_201_CREATED,
)
async def review_task(
    task_id: str,
    payload: ReviewCreate,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> ReviewOut:
    project, actor = ctx
    review, _ = await review_task_service(db, project, actor, task_id, payload)
    return ReviewOut.model_validate(review)


@router.get("/projects/{project_id}/tasks/{task_id}/reviews", response_model=list[ReviewOut])
async def list_task_reviews(
    task_id: str,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> list[ReviewOut]:
    project, actor = ctx
    require_permission(actor, PERM_TASK_READ)
    rows = (
        await db.execute(
            select(TaskReview)
            .where(TaskReview.project_id == project.id, TaskReview.task_id == task_id)
            .order_by(desc(TaskReview.created_at))
        )
    ).scalars().all()
    return [ReviewOut.model_validate(r) for r in rows]


@router.post("/projects/{project_id}/attachments", response_model=AttachmentMeta, status_code=status.HTTP_201_CREATED)
async def upload_attachment(
    file: UploadFile = File(...),
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
) -> AttachmentMeta:
    project, actor = ctx
    require_permission(actor, PERM_TASK_SUBMIT)
    settings.ensure_dirs()
    content = await file.read()
    max_bytes = 10 * 1024 * 1024  # 10MB cap for small attachments
    if len(content) > max_bytes:
        raise HTTPException(status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE, detail="单个附件不能超过 10MB")

    safe_name = Path(file.filename or "attachment.bin").name
    stored_id = f"{uuid4().hex}_{safe_name}"
    proj_dir = Path(settings.upload_dir) / project.id
    proj_dir.mkdir(parents=True, exist_ok=True)
    target = proj_dir / stored_id
    target.write_bytes(content)

    return AttachmentMeta(
        filename=safe_name,
        url=f"/api/v1/projects/{project.id}/attachments/{stored_id}",
        size_bytes=len(content),
    )


@router.get("/projects/{project_id}/attachments/{stored_id}")
async def download_attachment(
    stored_id: str,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
) -> FileResponse:
    project, actor = ctx
    require_permission(actor, PERM_PROJECT_READ)
    safe_id = Path(stored_id).name
    target = Path(settings.upload_dir) / project.id / safe_id
    if not target.exists() or not target.is_file():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="附件不存在")
    return FileResponse(path=target, filename=safe_id.split("_", 1)[-1])
