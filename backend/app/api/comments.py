from datetime import UTC

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_project_actor, require_permission
from app.database import get_db
from app.domain.events import emit_project_event, record_audit
from app.models import AgentToken, Project, Task, TaskComment, User
from app.rbac import PERM_TASK_MANAGE, PERM_TASK_READ, ActorContext
from app.schemas import TaskCommentCreate, TaskCommentOut, TaskCommentUpdate

router = APIRouter(prefix="/api/v1/projects/{project_id}/tasks/{task_id}/comments", tags=["task-comments"])


async def _require_task(db: AsyncSession, project_id: str, task_id: str) -> None:
    task = await db.get(Task, task_id)
    if not task or task.project_id != project_id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="任务不存在")


def _select_comments(project_id: str, task_id: str):
    return (
        select(TaskComment, User.display_name, AgentToken.name)
        .join(User, User.id == TaskComment.author_user_id)
        .outerjoin(AgentToken, AgentToken.id == TaskComment.author_agent_token_id)
        .where(TaskComment.project_id == project_id, TaskComment.task_id == task_id)
    )


def _serialize(comment: TaskComment, user_name: str, agent_name: str | None) -> TaskCommentOut:
    created_at = comment.created_at
    # SQLite returns naive datetimes for the UTC timestamp written by the model.
    if created_at.tzinfo is None:
        created_at = created_at.replace(tzinfo=UTC)
    return TaskCommentOut(
        id=comment.id,
        project_id=comment.project_id,
        task_id=comment.task_id,
        author_user_id=comment.author_user_id,
        author_user_name=user_name,
        author_agent_token_id=comment.author_agent_token_id,
        author_agent_name=agent_name,
        comment_type=comment.comment_type,
        content=comment.content,
        resolved=comment.resolved,
        created_at=created_at.astimezone(UTC),
    )


async def list_task_comments_service(
    db: AsyncSession, project_id: str, actor: ActorContext, task_id: str
) -> list[TaskCommentOut]:
    require_permission(actor, PERM_TASK_READ)
    await _require_task(db, project_id, task_id)
    rows = await db.execute(
        _select_comments(project_id, task_id).order_by(TaskComment.created_at, TaskComment.id)
    )
    return [_serialize(comment, user_name, agent_name) for comment, user_name, agent_name in rows]


async def create_task_comment_service(
    db: AsyncSession, project_id: str, actor: ActorContext, task_id: str, payload: TaskCommentCreate
) -> TaskCommentOut:
    require_permission(actor, PERM_TASK_READ)
    await _require_task(db, project_id, task_id)
    comment = TaskComment(
        project_id=project_id,
        task_id=task_id,
        author_user_id=actor.user_id,
        author_agent_token_id=actor.agent_token_id,
        comment_type=payload.comment_type,
        content=payload.content,
    )
    db.add(comment)
    await db.flush()
    action = "task.comment_created"
    data = {"task_id": task_id, "comment_id": comment.id, "comment_type": comment.comment_type}
    await record_audit(db, project_id, actor, action, "task_comment", resource_id=comment.id, details=data)
    await db.commit()
    await emit_project_event(db, project_id, action, data, actor=actor)
    return _serialize(comment, actor.display_name, actor.agent_name)


@router.get("", response_model=list[TaskCommentOut])
async def list_task_comments(
    task_id: str,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> list[TaskCommentOut]:
    project, actor = ctx
    return await list_task_comments_service(db, project.id, actor, task_id)


@router.post("", response_model=TaskCommentOut, status_code=status.HTTP_201_CREATED)
async def create_task_comment(
    task_id: str,
    payload: TaskCommentCreate,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> TaskCommentOut:
    project, actor = ctx
    return await create_task_comment_service(db, project.id, actor, task_id, payload)


@router.patch("/{comment_id}", response_model=TaskCommentOut)
async def update_task_comment(
    task_id: str,
    comment_id: str,
    payload: TaskCommentUpdate,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> TaskCommentOut:
    project, actor = ctx
    rows = await db.execute(_select_comments(project.id, task_id).where(TaskComment.id == comment_id))
    row = rows.one_or_none()
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="留言不存在")
    comment, user_name, agent_name = row
    is_manager = actor.has_permission(PERM_TASK_MANAGE) and bool({"pm", "owner"}.intersection(actor.roles or []))
    if actor.user_id != comment.author_user_id and not is_manager:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="仅留言作者或项目管理者可更新解决状态")
    comment.resolved = payload.resolved
    await db.commit()
    return _serialize(comment, user_name, agent_name)
