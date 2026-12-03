import asyncio
import json

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import StreamingResponse
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_project_actor, require_permission
from app.database import get_db
from app.domain.events import event_broker, record_audit
from app.models import Project, WebhookDelivery, WebhookSubscription
from app.rbac import PERM_PROJECT_READ, PERM_WEBHOOK_MANAGE, ActorContext
from app.schemas import WebhookCreate, WebhookDeliveryOut, WebhookOut

router = APIRouter(prefix="/api/v1", tags=["events-and-webhooks"])


@router.get("/projects/{project_id}/events")
async def stream_project_events(
    request: Request,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
) -> StreamingResponse:
    project, actor = ctx
    require_permission(actor, PERM_PROJECT_READ)
    queue = event_broker.subscribe(project.id)

    async def event_generator():
        try:
            init_payload = {
                "event": "connected",
                "project_id": project.id,
                "actor": actor.display_name,
            }
            yield f"event: connected\ndata: {json.dumps(init_payload, ensure_ascii=False)}\n\n"
            while True:
                if await request.is_disconnected():
                    break
                try:
                    ev = await asyncio.wait_for(queue.get(), timeout=20.0)
                    ev_name = ev.get("event", "message")
                    yield f"event: {ev_name}\ndata: {json.dumps(ev, ensure_ascii=False, default=str)}\n\n"
                except TimeoutError:
                    yield ": keepalive\n\n"
        finally:
            event_broker.unsubscribe(project.id, queue)

    return StreamingResponse(
        event_generator(),
        media_type="text/event-stream",
        headers={
            "Cache-Control": "no-cache",
            "Connection": "keep-alive",
            "X-Accel-Buffering": "no",
        },
    )


@router.get("/projects/{project_id}/webhooks", response_model=list[WebhookOut])
async def list_webhooks(
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> list[WebhookOut]:
    project, actor = ctx
    require_permission(actor, PERM_PROJECT_READ)
    rows = (
        await db.execute(
            select(WebhookSubscription)
            .where(WebhookSubscription.project_id == project.id)
            .order_by(desc(WebhookSubscription.created_at))
        )
    ).scalars().all()
    return [WebhookOut.model_validate(r) for r in rows]


@router.post(
    "/projects/{project_id}/webhooks",
    response_model=WebhookOut,
    status_code=status.HTTP_201_CREATED,
)
async def create_webhook(
    payload: WebhookCreate,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> WebhookOut:
    project, actor = ctx
    require_permission(actor, PERM_WEBHOOK_MANAGE)
    url = payload.target_url.strip()
    if not (url.startswith("http://") or url.startswith("https://")):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Webhook 地址必须以 http:// 或 https:// 开头")

    sub = WebhookSubscription(
        project_id=project.id,
        name=payload.name.strip(),
        target_url=url,
        secret=payload.secret,
        events=payload.events or ["*"],
        is_active=True,
        created_by_id=actor.user_id,
    )
    db.add(sub)
    await record_audit(
        db,
        project.id,
        actor,
        action="webhook.created",
        resource_type="webhook",
        resource_id=sub.id,
        details={"name": sub.name, "target_url": sub.target_url, "events": sub.events},
    )
    await db.commit()
    await db.refresh(sub)
    return WebhookOut.model_validate(sub)


@router.delete("/projects/{project_id}/webhooks/{webhook_id}", status_code=status.HTTP_204_NO_CONTENT)
async def delete_webhook(
    webhook_id: str,
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> None:
    project, actor = ctx
    require_permission(actor, PERM_WEBHOOK_MANAGE)
    sub = await db.get(WebhookSubscription, webhook_id)
    if not sub or sub.project_id != project.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Webhook 订阅不存在")
    await db.delete(sub)
    await db.commit()


@router.get("/projects/{project_id}/webhooks/deliveries", response_model=list[WebhookDeliveryOut])
async def list_webhook_deliveries(
    ctx: tuple[Project, ActorContext] = Depends(get_project_actor),
    db: AsyncSession = Depends(get_db),
) -> list[WebhookDeliveryOut]:
    project, actor = ctx
    require_permission(actor, PERM_PROJECT_READ)
    rows = (
        await db.execute(
            select(WebhookDelivery)
            .where(WebhookDelivery.project_id == project.id)
            .order_by(desc(WebhookDelivery.created_at))
            .limit(50)
        )
    ).scalars().all()
    return [WebhookDeliveryOut.model_validate(r) for r in rows]
