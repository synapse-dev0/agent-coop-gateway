import asyncio
from datetime import UTC, datetime, timedelta

import pytest
from alembic.config import Config
from sqlalchemy import inspect, select, text

import app.database as database
from alembic import command
from app.database import ALEMBIC_INI, init_db, make_engine
from app.domain.events import emit_project_event
from app.models import ConflictRecord, Project, ProjectMember, Task, TaskSubmission, User
from app.rbac import ActorContext
from app.security import create_access_token


@pytest.fixture
async def world(client):
    async with database.async_session_factory() as db:
        users = {}
        for role in ["owner", "pm", "reviewer", "contributor", "observer", "outsider"]:
            user = User(email=f"{role}@example.com", display_name=role, password_hash="unused")
            db.add(user)
            await db.flush()
            users[role] = user.id
        project = Project(
            name="通知项目", goal="Deliver safely", constraints=["Keep data"], created_by_id=users["owner"]
        )
        db.add(project)
        await db.flush()
        for role, uid in users.items():
            if role != "outsider":
                db.add(ProjectMember(project_id=project.id, user_id=uid, roles=[role]))
        task = Task(
            project_id=project.id,
            title="Implement API",
            status="in_progress",
            created_by_user_id=users["owner"],
            claimed_by_user_id=users["contributor"],
            assignee_user_id=users["reviewer"],
        )
        db.add(task)
        await db.flush()
        sub = TaskSubmission(project_id=project.id, task_id=task.id, submitted_by_user_id=users["contributor"])
        db.add(sub)
        await db.commit()
        return users, project.id, task.id, sub.id


def headers(uid):
    return {"Authorization": f"Bearer {create_access_token(uid, 'test@example.com')}"}


@pytest.mark.parametrize(
    ("event_type", "extra", "recipients", "severity", "tab"),
    [
        ("conflict.detected", {}, {"owner", "pm", "contributor"}, "error", "contracts"),
        ("task.rejected", {}, {"pm", "contributor", "reviewer"}, "warning", "tasks"),
        ("submission.created", {}, {"owner", "pm", "reviewer"}, "info", "reviews"),
        (
            "task.comment_created",
            {"comment_type": "blocker"},
            {"owner", "pm", "reviewer", "contributor", "observer"},
            "warning",
            "tasks",
        ),
        (
            "task.comment_created",
            {"comment_type": "contract_change_request"},
            {"owner", "pm", "reviewer", "contributor", "observer"},
            "warning",
            "tasks",
        ),
        ("submission.ci_updated", {"ci_status": "failed"}, {"pm", "reviewer", "contributor"}, "error", "reviews"),
        ("submission.ci_updated", {"ci_status": "passed"}, {"pm", "reviewer", "contributor"}, "success", "reviews"),
        ("task.lease_stalled", {}, {"pm", "contributor"}, "warning", "tasks"),
        ("task.comment_created", {"comment_type": "note"}, set(), "", ""),
        ("task.created", {}, set(), "", ""),
    ],
)
async def test_event_recipients_and_payload(client, world, event_type, extra, recipients, severity, tab):
    users, pid, tid, sid = world
    async with database.async_session_factory() as db:
        await emit_project_event(db, pid, event_type, {"task_id": tid, "submission_id": sid, **extra})
    for role, uid in users.items():
        response = await client.get("/api/v1/notifications", headers=headers(uid))
        assert response.status_code == 200
        body = response.json()
        assert body["unread_count"] == int(role in recipients)
        assert len(body["items"]) == int(role in recipients)
        if role in recipients:
            item = body["items"][0]
            assert (item["severity"], item["target_tab"]) == (severity, tab)
            assert item["project_name"] == "通知项目"
            assert item["task_id"] == tid
            assert item["payload"]["submission_id"] == sid


@pytest.mark.parametrize("agent", [False, True])
async def test_human_self_suppression_but_agent_owner_receives(client, world, agent):
    users, pid, tid, _ = world
    actor = ActorContext(
        user_id=users["owner"],
        email="owner@example.com",
        display_name="owner",
        agent_token_id="agent" if agent else None,
    )
    async with database.async_session_factory() as db:
        await emit_project_event(db, pid, "submission.created", {"task_id": tid}, actor=actor)
    body = (await client.get("/api/v1/notifications", headers=headers(users["owner"]))).json()
    assert body["unread_count"] == int(agent)


async def test_notification_read_isolation_and_counts(client, world):
    users, pid, tid, _ = world
    auth = headers(users["owner"])
    async with database.async_session_factory() as db:
        for n in range(3):
            await emit_project_event(db, pid, "submission.created", {"task_id": tid, "sequence": n})
    response = await client.get("/api/v1/notifications?limit=1", headers=auth)
    assert response.status_code == 200
    assert response.json()["unread_count"] == 3
    item = response.json()["items"][0]
    assert item["payload"]["sequence"] == 2
    url = f"/api/v1/notifications/{item['id']}/read"
    assert (await client.post(url, headers=headers(users["outsider"]))).status_code == 404
    read = await client.post(url, headers=auth)
    assert read.json()["is_read"] is True
    assert (await client.post(url, headers=auth)).json()["read_at"] == read.json()["read_at"]
    assert (await client.get("/api/v1/notifications?unread_only=true", headers=auth)).json()["unread_count"] == 2
    assert (await client.post("/api/v1/notifications/read-all?project_id=other", headers=auth)).json()[
        "marked_count"
    ] == 0
    assert (await client.post(f"/api/v1/notifications/read-all?project_id={pid}", headers=auth)).json()[
        "marked_count"
    ] == 2
    assert (await client.post("/api/v1/notifications/read-all", headers=auth)).json()["marked_count"] == 0
    assert (await client.get("/api/v1/notifications?limit=101", headers=auth)).status_code == 422
    assert (await client.get("/api/v1/notifications")).status_code == 401


@pytest.mark.parametrize("versioned", [False, True])
async def test_v07_upgrade_preserves_data(tmp_path, monkeypatch, versioned):
    from test_cli_verification import upgrade_to_v04

    from app.config import settings

    monkeypatch.setattr(settings, "upload_dir", str(tmp_path / "uploads"))
    engine = make_engine(f"sqlite+aiosqlite:///{tmp_path / 'old.db'}")
    try:
        async with engine.begin() as conn:
            await conn.run_sync(upgrade_to_v04)
            await conn.run_sync(
                lambda sync: command.upgrade(
                    Config(str(ALEMBIC_INI), attributes={"connection": sync}), "0004_github_integration"
                )
            )
            if not versioned:
                await conn.exec_driver_sql("DROP TABLE alembic_version")
        await init_db(engine)
        await init_db(engine)
        async with engine.begin() as conn:
            assert await conn.scalar(text("SELECT version_num FROM alembic_version")) == "0006_semantic_auditor"
            assert await conn.scalar(text("SELECT summary FROM task_submissions")) == "Legacy submission"
            indexes = await conn.run_sync(lambda sync: inspect(sync).get_indexes("user_notifications"))
            assert {i["column_names"][0] for i in indexes} == {"user_id", "project_id", "is_read", "created_at"}
            await conn.run_sync(
                lambda sync: command.downgrade(
                    Config(str(ALEMBIC_INI), attributes={"connection": sync}), "0004_github_integration"
                )
            )
            assert not await conn.run_sync(lambda sync: inspect(sync).has_table("user_notifications"))
            assert await conn.scalar(text("SELECT summary FROM task_submissions")) == "Legacy submission"
    finally:
        await engine.dispose()


@pytest.mark.parametrize("lang", ["zh", "en"])
async def test_report_export_and_permission(client, world, lang):
    users, pid, _, _ = world
    url = f"/api/v1/projects/{pid}/report"
    response = await client.get(url, params={"format": "json", "lang": lang}, headers=headers(users["owner"]))
    assert response.status_code == 200
    report = response.json()
    assert report["lang"] == lang
    assert report["summary_stats"]["total_tasks"] == 1
    assert report["summary_stats"]["leaf_tasks"] == 1
    assert report["summary_stats"]["completion_percent"] == 0
    assert report["summary_stats"]["self_reported_submissions"] == 1
    contributor = next(c for c in report["contributors"] if c["user_id"] == users["contributor"])
    assert contributor["submissions_count"] == 1
    assert "Deliver safely" in report["markdown"]
    assert "Keep data" in report["markdown"]
    assert ("项目复盘报告" if lang == "zh" else "Project Retrospective") in report["markdown"]
    download = await client.get(url, params={"lang": lang}, headers=headers(users["owner"]))
    assert download.status_code == 200
    assert download.headers["content-type"].startswith("text/markdown")
    assert 'attachment; filename="' in download.headers["content-disposition"]
    assert "Implement API" in download.text
    assert (await client.get(url, headers=headers(users["outsider"]))).status_code == 403
    assert (await client.get(url + "?lang=fr", headers=headers(users["owner"]))).status_code == 422


async def test_auto_released_lease_notifies_original_claimant(client, world):
    from app.domain.tasks import scan_expired_leases

    users, pid, tid, _ = world
    async with database.async_session_factory() as db:
        project = await db.get(Project, pid)
        project.settings = {**project.settings, "lease_auto_release": True}
        task = await db.get(Task, tid)
        task.lease_expires_at = datetime.now(UTC) - timedelta(minutes=1)
        await db.commit()
        await scan_expired_leases(db, project)
    response = await client.get("/api/v1/notifications", headers=headers(users["contributor"]))
    assert response.status_code == 200
    assert response.json()["items"][0]["event_type"] == "task.lease_auto_released"


async def test_broker_delivers_only_to_recipient_after_persistence(client, world):
    from app.domain.notifications import notification_broker
    from app.models import UserNotification

    users, pid, tid, _ = world
    queue = notification_broker.subscribe(users["owner"])
    other = notification_broker.subscribe(users["outsider"])
    try:
        async with database.async_session_factory() as db:
            await emit_project_event(db, pid, "submission.created", {"task_id": tid})
        event = await asyncio.wait_for(queue.get(), timeout=1)
        assert event["event"] == "notification.created"
        async with database.async_session_factory() as db:
            assert await db.get(UserNotification, event["notification"]["id"]) is not None
        assert other.empty()
    finally:
        notification_broker.unsubscribe(users["owner"], queue)
        notification_broker.unsubscribe(users["outsider"], other)


async def test_agent_credentials_cannot_read_cross_project_human_inbox(client, world):
    users, pid, tid, _ = world
    auth = headers(users["owner"])
    token_response = await client.post(f"/api/v1/projects/{pid}/agent-tokens", headers=auth, json={"name": "limited"})
    assert token_response.status_code == 201
    token = token_response.json()["raw_token"]
    agent_auth = {"Authorization": f"Bearer {token}"}
    async with database.async_session_factory() as db:
        await emit_project_event(db, pid, "submission.created", {"task_id": tid})
    item = (await client.get("/api/v1/notifications", headers=auth)).json()["items"][0]
    for path, method in [
        ("/api/v1/notifications", client.get),
        ("/api/v1/notifications/read-all", client.post),
        (f"/api/v1/notifications/{item['id']}/read", client.post),
    ]:
        assert (await method(path, headers=agent_auth)).status_code == 403
    assert (await client.get("/api/v1/notifications/stream", params={"token": token})).status_code == 403


async def test_report_mixed_data_is_project_scoped_and_counts_leaf_work(client, world):
    from app.models import AgentToken, ConflictRecord, TaskComment, TaskReview

    users, pid, tid, sid = world
    async with database.async_session_factory() as db:
        task = await db.get(Task, tid)
        task.status = "done"
        parent = Task(project_id=pid, title="Parent", status="done", created_by_user_id=users["owner"])
        db.add(parent)
        await db.flush()
        task.parent_id = parent.id
        agent = AgentToken(
            project_id=pid, user_id=users["contributor"], name="Delivery Agent", token_prefix="test", token_hash="test"
        )
        db.add(agent)
        await db.flush()
        task.claimed_by_agent_token_id = agent.id
        for state in ["in_review", "in_progress", "blocked"]:
            db.add(Task(project_id=pid, title=state, status=state, created_by_user_id=users["owner"]))
        for source in ["cli_verified", "ci_verified"]:
            db.add(
                TaskSubmission(
                    project_id=pid,
                    task_id=tid,
                    submitted_by_user_id=users["contributor"],
                    submitted_by_agent_token_id=agent.id,
                    verification_source=source,
                )
            )
        db.add(
            TaskReview(
                project_id=pid, task_id=tid, submission_id=sid, reviewer_user_id=users["reviewer"], decision="approve"
            )
        )
        db.add(ConflictRecord(project_id=pid, task_id=tid, conflict_type="scope_overlap", message="Open conflict"))
        db.add(
            ConflictRecord(
                project_id=pid,
                task_id=tid,
                conflict_type="scope_overlap",
                message="Waived conflict",
                resolution_status="waived",
                resolved_by_user_id=users["pm"],
                resolution_note="Approved exception",
            )
        )
        submission = await db.get(TaskSubmission, sid)
        submission.waived_by_user_id = users["pm"]
        submission.waiver_reason = "Reviewed waiver"
        for kind, resolved, content in [
            ("blocker", False, "Need API key"),
            ("blocker", True, "Already fixed"),
            ("contract_change_request", False, "Please change schema"),
        ]:
            db.add(
                TaskComment(
                    project_id=pid,
                    task_id=tid,
                    author_user_id=users["contributor"],
                    comment_type=kind,
                    resolved=resolved,
                    content=content,
                )
            )
        other = Project(name="Other", goal="Private goal", created_by_id=users["outsider"])
        db.add(other)
        await db.flush()
        db.add(Task(project_id=other.id, title="Private task", status="done", created_by_user_id=users["outsider"]))
        await db.commit()
    response = await client.get(f"/api/v1/projects/{pid}/report?format=json&lang=en", headers=headers(users["owner"]))
    assert response.status_code == 200
    body = response.json()
    assert body["summary_stats"] == {
        "total_tasks": 5,
        "leaf_tasks": 4,
        "done_tasks": 1,
        "in_review_tasks": 1,
        "in_progress_tasks": 1,
        "blocked_tasks": 1,
        "completion_percent": 25.0,
        "total_submissions": 3,
        "cli_verified_submissions": 1,
        "ci_verified_submissions": 1,
        "self_reported_submissions": 1,
        "total_conflicts": 2,
        "open_conflicts": 1,
        "waived_conflicts": 1,
        "total_comments": 3,
        "unresolved_blockers": 1,
    }
    contributor = next(c for c in body["contributors"] if c["user_id"] == users["contributor"])
    assert contributor == {
        "user_id": users["contributor"],
        "display_name": "contributor",
        "agent_names": ["Delivery Agent"],
        "tasks_completed": 1,
        "submissions_count": 3,
        "reviews_count": 0,
    }
    reviewer = next(c for c in body["contributors"] if c["user_id"] == users["reviewer"])
    assert reviewer["reviews_count"] == 1
    for content in ["Approved exception", "Reviewed waiver", "Need API key", "Please change schema"]:
        assert content in body["markdown"]
    assert "Private task" not in body["markdown"]
    assert "Already fixed" not in body["markdown"]


async def test_notifications_rollback_never_pushes_or_persists(client, world):
    from app.domain.notifications import notification_broker
    from app.models import UserNotification

    users, pid, tid, _ = world
    queue = notification_broker.subscribe(users["owner"])
    try:
        async with database.async_session_factory() as db:
            task = await db.get(Task, tid)
            task.title = "Will roll back"
            await emit_project_event(db, pid, "submission.created", {"task_id": tid})
            assert queue.empty()
            await db.rollback()
            await db.commit()
        assert queue.empty()
        async with database.async_session_factory() as db:
            assert (await db.scalars(select(UserNotification))).all() == []
    finally:
        notification_broker.unsubscribe(users["owner"], queue)


async def test_stream_frames_keepalive_and_disconnect_cleanup(client, world, monkeypatch):
    import app.api.notifications as api
    from app.domain.notifications import notification_broker

    users, pid, tid, _ = world

    class Connection:
        async def is_disconnected(self):
            return False

    async with database.async_session_factory() as db:
        user = await db.get(User, users["owner"])
        response = await api.stream_notifications(Connection(), user)
    iterator = response.body_iterator
    assert (await anext(iterator)).startswith("event: connected\n")
    async with database.async_session_factory() as db:
        await emit_project_event(db, pid, "submission.created", {"task_id": tid})
    frame = await anext(iterator)
    assert frame.startswith("event: notification.created\n")
    assert "通知项目" in frame

    async def idle(awaitable, timeout):
        awaitable.close()
        raise TimeoutError

    monkeypatch.setattr(api.asyncio, "wait_for", idle)
    assert await anext(iterator) == ": keepalive\n\n"
    await iterator.aclose()
    assert users["owner"] not in notification_broker._subscribers


async def test_sse_route_accepts_query_jwt_and_disconnects(test_app, client, world):
    users, _, _, _ = world
    token = create_access_token(users["owner"], "owner@example.com")
    sent = []
    connected = asyncio.Event()

    async def receive():
        await connected.wait()
        return {"type": "http.disconnect"}

    async def send(message):
        sent.append(message)
        if message["type"] == "http.response.body" and b"event: connected" in message.get("body", b""):
            connected.set()

    await asyncio.wait_for(
        test_app(
            {
                "type": "http",
                "asgi": {"version": "3.0"},
                "http_version": "1.1",
                "method": "GET",
                "scheme": "http",
                "path": "/api/v1/notifications/stream",
                "raw_path": b"/api/v1/notifications/stream",
                "query_string": f"token={token}".encode(),
                "headers": [],
                "server": ("testserver", 80),
                "client": ("testclient", 1),
                "root_path": "",
            },
            receive,
            send,
        ),
        timeout=3,
    )
    start = next(m for m in sent if m["type"] == "http.response.start")
    assert start["status"] == 200
    assert b"text/event-stream" in dict(start["headers"])[b"content-type"]
    assert connected.is_set()


def test_notification_broker_slow_consumers_are_bounded_and_isolated():
    from app.domain.notifications import UserNotificationBroker

    broker = UserNotificationBroker()
    queue = broker.subscribe("user")
    other = broker.subscribe("other")
    for i in range(210):
        broker.publish_nowait("user", {"sequence": i})
    assert queue.qsize() == 200
    assert queue.get_nowait() == {"sequence": 10}
    assert other.empty()
    broker.unsubscribe("user", queue)
    broker.publish_nowait("user", {"sequence": 211})
    assert queue.qsize() == 199


async def test_notification_timestamps_stay_utc_after_sqlite_reload(client, world):
    users, pid, tid, _ = world
    async with database.async_session_factory() as db:
        await emit_project_event(db, pid, "submission.created", {"task_id": tid})
    auth = headers(users["owner"])
    item = (await client.get("/api/v1/notifications", headers=auth)).json()["items"][0]
    assert item["created_at"].endswith("Z")
    read = (await client.post(f"/api/v1/notifications/{item['id']}/read", headers=auth)).json()
    assert read["read_at"].endswith("Z")
    reloaded = (await client.get("/api/v1/notifications", headers=auth)).json()["items"][0]
    assert reloaded["read_at"] == read["read_at"]


async def test_sqlite_notification_delete_actions_without_foreign_keys(client, world):
    from sqlalchemy import delete

    from app.models import UserNotification

    users, pid, tid, _ = world
    async with database.async_session_factory() as db:
        await emit_project_event(db, pid, "submission.created", {"task_id": tid})
        await db.execute(delete(Task).where(Task.id == tid))
        await db.commit()
    async with database.async_session_factory() as db:
        rows = (await db.scalars(select(UserNotification))).all()
        assert len(rows) == 3
        assert all(row.task_id is None for row in rows)
        await db.execute(delete(User).where(User.id == users["reviewer"]))
        await db.commit()
    async with database.async_session_factory() as db:
        assert len((await db.scalars(select(UserNotification))).all()) == 2
        await db.execute(delete(Project).where(Project.id == pid))
        await db.commit()
    body = (await client.get("/api/v1/notifications", headers=headers(users["owner"]))).json()
    assert body == {"unread_count": 0, "items": []}


@pytest.mark.parametrize("event_type", ["conflict.detected", "submission.ci_updated", "task.lease_stalled"])
async def test_system_events_do_not_suppress_human_actor(client, world, event_type):
    users, pid, tid, sid = world
    actor = ActorContext(user_id=users["pm"], email="pm@example.com", display_name="pm")
    async with database.async_session_factory() as db:
        await emit_project_event(db, pid, event_type, {"task_id": tid, "submission_id": sid}, actor)
    body = (await client.get("/api/v1/notifications", headers=headers(users["pm"]))).json()
    assert body["unread_count"] == 1


async def test_conflict_routes_to_both_task_claimants_once(client, world):
    users, pid, tid, _ = world
    async with database.async_session_factory() as db:
        related = Task(
            project_id=pid, title="Related", created_by_user_id=users["owner"], claimed_by_user_id=users["observer"]
        )
        db.add(related)
        await db.commit()
        await emit_project_event(
            db,
            pid,
            "conflict.detected",
            {
                "task_id": tid,
                "conflicts": [{"task_id": tid, "related_task_id": related.id}],
            },
        )
    for role in ["owner", "pm", "contributor", "observer"]:
        body = (await client.get("/api/v1/notifications", headers=headers(users[role]))).json()
        assert body["unread_count"] == 1


async def test_project_filters_do_not_limit_unread_count_to_page(client, world):
    users, pid, tid, _ = world
    auth = headers(users["owner"])
    async with database.async_session_factory() as db:
        another = Project(name="Another", goal="More", created_by_id=users["owner"])
        db.add(another)
        await db.flush()
        db.add(ProjectMember(project_id=another.id, user_id=users["owner"], roles=["owner"]))
        await db.commit()
        for _ in range(2):
            await emit_project_event(db, pid, "submission.created", {"task_id": tid})
        await emit_project_event(db, another.id, "submission.created", {})
        other_id = another.id
    body = (await client.get(f"/api/v1/notifications?project_id={pid}&limit=1", headers=auth)).json()
    assert body["unread_count"] == 2
    assert len(body["items"]) == 1
    assert body["items"][0]["project_id"] == pid
    await client.post(f"/api/v1/notifications/read-all?project_id={pid}", headers=auth)
    body = (await client.get("/api/v1/notifications?unread_only=true", headers=auth)).json()
    assert body["unread_count"] == 1
    assert body["items"][0]["project_id"] == other_id


async def test_empty_report_and_agent_permission_enforcement(client, world):
    users, pid, _, _ = world
    auth = headers(users["owner"])
    project = (
        await client.post("/api/v1/projects", headers=auth, json={"name": "Empty", "goal": "Nothing yet"})
    ).json()
    report = (await client.get(f"/api/v1/projects/{project['id']}/report?format=json", headers=auth)).json()
    assert report["summary_stats"]["completion_percent"] == 0
    assert report["summary_stats"]["total_tasks"] == 0
    token = (
        await client.post(
            f"/api/v1/projects/{pid}/agent-tokens",
            headers=auth,
            json={"name": "No report permission", "permission_overrides": ["task:read"]},
        )
    ).json()["raw_token"]
    denied = await client.get(f"/api/v1/projects/{pid}/report", headers={"Authorization": f"Bearer {token}"})
    assert denied.status_code == 403


async def test_multiple_auto_released_leases_keep_original_recipients(client, world):
    from app.domain.tasks import scan_expired_leases

    users, pid, tid, _ = world
    async with database.async_session_factory() as db:
        project = await db.get(Project, pid)
        project.settings = {**project.settings, "lease_auto_release": True}
        task = await db.get(Task, tid)
        task.lease_expires_at = datetime.now(UTC) - timedelta(minutes=1)
        other = Task(
            project_id=pid,
            title="Second",
            created_by_user_id=users["owner"],
            status="in_progress",
            claimed_by_user_id=users["observer"],
            lease_expires_at=task.lease_expires_at,
        )
        db.add(other)
        await db.commit()
        assert len(await scan_expired_leases(db, project)) == 2
    for role, count in [("contributor", 1), ("observer", 1), ("pm", 2)]:
        body = (await client.get("/api/v1/notifications", headers=headers(users[role]))).json()
        assert body["unread_count"] == count


def test_postgresql_migration_uses_native_false_default(monkeypatch):
    from io import StringIO

    from app.config import settings

    monkeypatch.setattr(settings, "database_url", "postgresql://postgres@localhost/migration_test")
    buffer = StringIO()
    config = Config(str(ALEMBIC_INI), output_buffer=buffer)
    config.set_main_option("sqlalchemy.url", "postgresql://postgres@localhost/migration_test")
    command.upgrade(config, "0004_github_integration:0005_notifications", sql=True)
    sql = buffer.getvalue()
    assert "CREATE TABLE user_notifications" in sql
    assert "BOOLEAN DEFAULT false NOT NULL" in sql
    assert "ON DELETE SET NULL" in sql
    assert "ON DELETE CASCADE" in sql
    assert "CREATE TRIGGER" not in sql


async def test_english_report_localizes_chinese_conflict_records(client, world):
    users, pid, tid, _ = world
    auth = headers(users["owner"])
    async with database.async_session_factory() as db:
        primary = await db.get(Task, tid)
        primary.exclusive_scopes = ["backend/api/**"]
        other = Task(
            project_id=pid,
            title="Build UI",
            created_by_user_id=users["owner"],
            exclusive_scopes=["backend/api/routes.py"],
        )
        db.add(other)
        await db.flush()
        db.add(
            ConflictRecord(
                project_id=pid,
                conflict_type="scope_overlap",
                task_id=primary.id,
                related_task_id=other.id,
                overlapping_scopes=["backend/api/routes.py"],
                message="并行任务「Implement API」与「Build UI」存在领地重叠：backend/api/routes.py。",
                resolution_status="open",
            )
        )
        db.add(
            ConflictRecord(
                project_id=pid,
                conflict_type="out_of_bounds_change",
                task_id=primary.id,
                overlapping_scopes=["infra/deploy.yml"],
                message="任务「Implement API」提交的改动包含越界路径/标签：infra/deploy.yml",
                resolution_status="waived",
                resolved_by_user_id=users["pm"],
                resolution_note="Approved hotfix",
            )
        )
        await db.commit()

    en_report = (await client.get(f"/api/v1/projects/{pid}/report?format=json&lang=en", headers=auth)).json()
    en_md = en_report["markdown"]
    assert "Parallel tasks &quot;Implement API&quot; and &quot;Build UI&quot;" in en_md or (
        'Parallel tasks "Implement API" and "Build UI" have overlapping exclusive scopes: backend/api/routes.py.'
        in en_md
    )
    assert 'Submission on task "Implement API" touches out-of-bounds paths/tags: infra/deploy.yml' in en_md
    assert "存在领地重叠" not in en_md
    assert "提交的改动包含越界路径" not in en_md

    zh_report = (await client.get(f"/api/v1/projects/{pid}/report?format=json&lang=zh", headers=auth)).json()
    zh_md = zh_report["markdown"]
    assert "存在领地重叠" in zh_md
    assert "提交的改动包含越界路径" in zh_md
