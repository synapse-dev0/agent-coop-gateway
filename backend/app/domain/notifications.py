"""Durable notification routing with commit-before-push delivery."""

import asyncio
from collections import defaultdict
from datetime import UTC
from typing import Any

from sqlalchemy import event, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import Session

from app.domain.pubsub import NOTIFICATION_CHANNEL
from app.models import Project, ProjectMember, Task, TaskSubmission, UserNotification
from app.rbac import ActorContext
from app.schemas import NotificationOut


class UserNotificationBroker:
    """Bounded per-user queues; a slow browser cannot block other subscribers."""

    def __init__(self) -> None:
        self.bridge = None
        self._subscribers: dict[str, set[asyncio.Queue[dict[str, Any]]]] = defaultdict(set)

    def subscribe(self, user_id: str) -> asyncio.Queue[dict[str, Any]]:
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=200)
        self._subscribers[user_id].add(queue)
        return queue

    def unsubscribe(self, user_id: str, queue: asyncio.Queue[dict[str, Any]]) -> None:
        queues = self._subscribers.get(user_id)
        if queues:
            queues.discard(queue)
            if not queues:
                self._subscribers.pop(user_id, None)

    def publish_nowait(self, user_id: str, event: dict[str, Any]) -> None:
        self.publish_local(user_id, event)
        if self.bridge is not None:
            self.bridge.publish_nowait(NOTIFICATION_CHANNEL, user_id, event)

    def publish_local(self, user_id: str, event: dict[str, Any]) -> None:
        for queue in list(self._subscribers.get(user_id, ())):
            if queue.full():
                queue.get_nowait()
            queue.put_nowait(event)


notification_broker = UserNotificationBroker()
_PENDING = "pending_user_notifications"


@event.listens_for(Session, "after_commit")
def _publish_committed_notifications(session: Session) -> None:
    for user_id, payload in session.info.pop(_PENDING, []):
        notification_broker.publish_nowait(user_id, payload)


@event.listens_for(Session, "after_rollback")
def _discard_rolled_back_notifications(session: Session) -> None:
    session.info.pop(_PENDING, None)


_EVENT_RULES = {
    "conflict.detected": ("error", "contracts", "检测到协作冲突", {"owner", "pm"}),
    "task.rejected": ("warning", "tasks", "任务被退回", {"pm"}),
    "submission.created": ("info", "reviews", "收到新交付物", {"owner", "pm", "reviewer"}),
    "task.comment_created": ("warning", "tasks", "任务需要协作处理", set()),
    "submission.ci_updated": ("success", "reviews", "CI 验证结果已更新", {"pm", "reviewer"}),
    "task.lease_stalled": ("warning", "tasks", "任务租约已超时", {"pm"}),
    "task.lease_auto_released": ("warning", "tasks", "任务租约已自动释放", {"pm"}),
}
_SELF_NOTIFY = {"conflict.detected", "submission.ci_updated", "task.lease_stalled", "task.lease_auto_released"}


def notification_out(row: UserNotification, project_name: str) -> NotificationOut:
    result = NotificationOut.model_validate(row)
    # SQLite DateTime drops timezone metadata; stored timestamps are always UTC.
    result.created_at = result.created_at.replace(tzinfo=UTC) if result.created_at.tzinfo is None else result.created_at
    if result.read_at is not None and result.read_at.tzinfo is None:
        result.read_at = result.read_at.replace(tzinfo=UTC)
    result.project_name = project_name
    return result


async def dispatch_notifications_for_event(
    db: AsyncSession,
    project_id: str,
    event_type: str,
    data: dict[str, Any],
    actor: ActorContext | None = None,
    *,
    commit: bool = True,
) -> None:
    rule = _EVENT_RULES.get(event_type)
    if rule is None:
        return
    if event_type == "task.comment_created" and data.get("comment_type") not in {"blocker", "contract_change_request"}:
        return
    severity, tab, title, roles = rule
    if event_type == "submission.ci_updated" and data.get("ci_status") == "failed":
        severity = "error"
    project = await db.get(Project, project_id)
    if project is None:
        return
    task_ids = {data.get("task_id"), data.get("related_task_id")}
    for conflict in data.get("conflicts", []):
        task_ids.update((conflict.get("task_id"), conflict.get("related_task_id")))
    task_ids.discard(None)
    tasks = (await db.scalars(select(Task).where(Task.project_id == project_id, Task.id.in_(task_ids)))).all()
    task = next((t for t in tasks if t.id == data.get("task_id")), None)
    recipients = set()
    if event_type == "conflict.detected":
        recipients.update(t.claimed_by_user_id for t in tasks)
    elif event_type == "task.rejected" and task:
        recipients.update((task.claimed_by_user_id, task.assignee_user_id))
    elif event_type in {"task.lease_stalled", "task.lease_auto_released"}:
        recipients.add(data.get("claimed_by_user_id"))
        if task:
            recipients.add(task.claimed_by_user_id)
    elif event_type == "submission.ci_updated":
        submission = await db.get(TaskSubmission, data.get("submission_id")) if data.get("submission_id") else None
        if submission and submission.project_id == project_id:
            recipients.add(submission.submitted_by_user_id)
    members = (await db.scalars(select(ProjectMember).where(ProjectMember.project_id == project_id))).all()
    project_name = project.name
    payload = dict(data)
    if task:
        payload.setdefault("title", task.title)
    message = str(data.get("message") or data.get("comment") or data.get("content") or payload.get("title") or "")
    rows = []
    for member in members:
        if not (
            event_type == "task.comment_created" or roles.intersection(member.roles) or member.user_id in recipients
        ):
            continue
        if (
            actor
            and actor.user_id == member.user_id
            and actor.agent_token_id is None
            and event_type not in _SELF_NOTIFY
        ):
            continue
        row = UserNotification(
            user_id=member.user_id,
            project_id=project_id,
            task_id=task.id if task else None,
            event_type=event_type,
            severity=severity,
            title=title,
            message=message,
            target_tab=tab,
            payload=payload,
        )
        db.add(row)
        rows.append(row)
    if not rows:
        return
    await db.flush()
    pending = db.sync_session.info.setdefault(_PENDING, [])
    pending.extend(
        (
            row.user_id,
            {
                "event": "notification.created",
                "notification": notification_out(row, project_name).model_dump(mode="json"),
            },
        )
        for row in rows
    )
    if commit:
        await db.commit()
