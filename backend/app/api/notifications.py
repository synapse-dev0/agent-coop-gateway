import asyncio
import json

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from fastapi.responses import StreamingResponse
from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user, get_human_user
from app.database import get_db
from app.domain.notifications import notification_broker, notification_out
from app.models import Project, User, UserNotification, utcnow
from app.schemas import NotificationListOut, NotificationOut, NotificationReadAllOut

# This cross-project inbox belongs to the signed-in human. Project or narrowed
# agent credentials must not inherit access to the owner's other projects.
router = APIRouter(prefix="/api/v1/notifications", tags=["notifications"], dependencies=[Depends(get_human_user)])


@router.get("", response_model=NotificationListOut)
async def list_notifications(
    unread_only: bool = False,
    limit: int = Query(default=30, ge=1, le=100),
    project_id: str | None = None,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> NotificationListOut:
    filters = [UserNotification.user_id == user.id]
    if project_id is not None:
        filters.append(UserNotification.project_id == project_id)
    unread_count = await db.scalar(
        select(func.count()).select_from(UserNotification).where(*filters, UserNotification.is_read.is_(False))
    )
    if unread_only:
        filters.append(UserNotification.is_read.is_(False))
    rows = (
        await db.execute(
            select(UserNotification, Project.name)
            .join(Project, Project.id == UserNotification.project_id)
            .where(*filters)
            .order_by(UserNotification.created_at.desc(), UserNotification.id.desc())
            .limit(limit)
        )
    ).all()
    return NotificationListOut(
        unread_count=unread_count or 0, items=[notification_out(row, name) for row, name in rows]
    )


@router.get("/stream")
async def stream_notifications(request: Request, user: User = Depends(get_current_user)) -> StreamingResponse:
    user_id = user.id

    async def event_generator():
        queue = notification_broker.subscribe(user_id)
        try:
            yield 'event: connected\ndata: {"event": "connected"}\n\n'
            while not await request.is_disconnected():
                try:
                    payload = await asyncio.wait_for(queue.get(), timeout=20.0)
                    yield f"event: notification.created\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"
                except TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            notification_broker.unsubscribe(user_id, queue)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.post("/read-all", response_model=NotificationReadAllOut)
async def read_all_notifications(
    project_id: str | None = None,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> NotificationReadAllOut:
    filters = [UserNotification.user_id == user.id, UserNotification.is_read.is_(False)]
    if project_id is not None:
        filters.append(UserNotification.project_id == project_id)
    result = await db.execute(update(UserNotification).where(*filters).values(is_read=True, read_at=utcnow()))
    marked = result.rowcount
    await db.commit()
    return NotificationReadAllOut(marked_count=marked)


@router.post("/{notification_id}/read", response_model=NotificationOut)
async def read_notification(
    notification_id: str,
    user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db),
) -> NotificationOut:
    filters = [UserNotification.id == notification_id, UserNotification.user_id == user.id]
    await db.execute(
        update(UserNotification)
        .where(*filters, UserNotification.is_read.is_(False))
        .values(is_read=True, read_at=utcnow())
    )
    row = (
        await db.execute(
            select(UserNotification, Project.name)
            .join(Project, Project.id == UserNotification.project_id)
            .where(*filters)
        )
    ).one_or_none()
    if row is None:
        raise HTTPException(404, "通知不存在")
    result = notification_out(*row)
    await db.commit()
    return result
