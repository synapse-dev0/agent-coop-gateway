import asyncio
import hashlib
import hmac
import json
from collections import defaultdict
from datetime import UTC, datetime
from typing import Any

import httpx
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.domain.pubsub import PROJECT_CHANNEL
from app.models import AuditLog, Task, WebhookDelivery, WebhookSubscription
from app.rbac import ActorContext


class ProjectEventBroker:
    """In-process pub/sub broker powering per-project SSE streams."""

    def __init__(self) -> None:
        self.bridge = None
        self._subscribers: dict[str, set[asyncio.Queue[dict[str, Any]]]] = defaultdict(set)

    def subscribe(self, project_id: str) -> asyncio.Queue[dict[str, Any]]:
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=200)
        self._subscribers[project_id].add(queue)
        return queue

    def unsubscribe(self, project_id: str, queue: asyncio.Queue[dict[str, Any]]) -> None:
        queues = self._subscribers.get(project_id)
        if queues:
            queues.discard(queue)
            if not queues:
                self._subscribers.pop(project_id, None)

    def publish_nowait(self, project_id: str, event: dict[str, Any]) -> None:
        self.publish_local(project_id, event)
        if self.bridge is not None:
            self.bridge.publish_nowait(PROJECT_CHANNEL, project_id, event)

    def publish_local(self, project_id: str, event: dict[str, Any]) -> None:
        queues = self._subscribers.get(project_id)
        if not queues:
            return
        for q in list(queues):
            try:
                q.put_nowait(event)
            except asyncio.QueueFull:
                try:
                    q.get_nowait()
                    q.put_nowait(event)
                except asyncio.QueueEmpty:
                    pass


event_broker = ProjectEventBroker()


async def record_audit(
    db: AsyncSession,
    project_id: str,
    actor: ActorContext | None,
    action: str,
    resource_type: str,
    resource_id: str | None = None,
    details: dict[str, Any] | None = None,
) -> AuditLog:
    log = AuditLog(
        project_id=project_id,
        actor_user_id=actor.user_id if actor else None,
        actor_agent_token_id=actor.agent_token_id if actor else None,
        actor_agent_name=actor.agent_name if actor else None,
        action=action,
        resource_type=resource_type,
        resource_id=resource_id,
        details=details or {},
    )
    db.add(log)
    return log


async def _deliver_webhook(
    sub_id: str,
    project_id: str,
    target_url: str,
    secret: str | None,
    event_type: str,
    payload: dict[str, Any],
    session_factory,
) -> None:
    body = json.dumps(payload, ensure_ascii=False, default=str).encode("utf-8")
    headers = {
        "Content-Type": "application/json",
        "X-Coop-Event": event_type,
        "X-Coop-Project-Id": project_id,
    }
    if secret:
        sig = hmac.new(secret.encode("utf-8"), body, hashlib.sha256).hexdigest()
        headers["X-Coop-Signature-256"] = f"sha256={sig}"

    status_code: int | None = None
    success = False
    error_message: str | None = None
    try:
        async with httpx.AsyncClient(timeout=settings.webhook_timeout_seconds) as client:
            resp = await client.post(target_url, content=body, headers=headers)
            status_code = resp.status_code
            success = 200 <= resp.status_code < 300
            if not success:
                error_message = f"HTTP {resp.status_code}: {resp.text[:300]}"
    except Exception as exc:
        error_message = str(exc)[:500]

    try:
        async with session_factory() as delivery_db:
            delivery = WebhookDelivery(
                subscription_id=sub_id,
                project_id=project_id,
                event_type=event_type,
                payload=payload,
                status_code=status_code,
                success=success,
                error_message=error_message,
            )
            delivery_db.add(delivery)
            await delivery_db.commit()
    except Exception:
        pass


async def emit_project_event(
    db: AsyncSession,
    project_id: str,
    event_type: str,
    data: dict[str, Any],
    actor: ActorContext | None = None,
    dispatch_webhooks: bool = True,
) -> dict[str, Any]:
    # Lease expiry clears the claimant before emitting; capture the persisted owner
    # before webhook queries or notification queries autoflush that change.
    if event_type == "task.lease_auto_released" and not data.get("claimed_by_user_id"):
        with db.no_autoflush:
            previous_owner = await db.scalar(
                select(Task.claimed_by_user_id).where(Task.id == data.get("task_id"), Task.project_id == project_id)
            )
        data = {**data, "claimed_by_user_id": previous_owner}
    pending_changes = bool(db.new or db.dirty or db.deleted)
    event_payload: dict[str, Any] = {
        "event": event_type,
        "project_id": project_id,
        "timestamp": datetime.now(UTC).isoformat(),
        "actor": (
            {
                "user_id": actor.user_id,
                "display_name": actor.display_name,
                "agent_token_id": actor.agent_token_id,
                "agent_name": actor.agent_name,
            }
            if actor
            else None
        ),
        "data": data,
    }
    event_broker.publish_nowait(project_id, event_payload)

    if dispatch_webhooks:
        result = await db.execute(
            select(WebhookSubscription).where(
                WebhookSubscription.project_id == project_id,
                WebhookSubscription.is_active.is_(True),
            )
        )
        subs = result.scalars().all()
        matching = [s for s in subs if "*" in (s.events or []) or event_type in (s.events or [])]
        if matching:
            from app.database import async_session_factory

            for sub in matching:
                asyncio.create_task(
                    _deliver_webhook(
                        sub_id=sub.id,
                        project_id=project_id,
                        target_url=sub.target_url,
                        secret=sub.secret,
                        event_type=event_type,
                        payload=event_payload,
                        session_factory=async_session_factory,
                    )
                )

    from app.domain.notifications import dispatch_notifications_for_event

    await dispatch_notifications_for_event(db, project_id, event_type, data, actor, commit=not pending_changes)
    return event_payload
