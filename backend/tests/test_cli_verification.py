import pytest
from alembic.config import Config
from sqlalchemy import inspect, text
from test_e2e_workflow import _auth, _register
from test_mcp_server import _mcp_call

from alembic import command
from app.database import ALEMBIC_INI, init_db, make_engine
from app.domain.events import event_broker

REVISION_0002 = "0002_user_scoped_agent_tokens"
REVISION_0003 = "0003_submission_cli_verification"
REVISION_0004 = "0004_github_integration"


@pytest.fixture
async def claimed_task(client):
    user = await _register(client, "verification@example.com", "Verification")
    headers = _auth(user["access_token"])
    response = await client.post("/api/v1/projects", headers=headers, json={"name": "Verification", "goal": "Verify submissions"})
    assert response.status_code == 201, response.text
    project = f"/api/v1/projects/{response.json()['id']}"
    response = await client.post(
        f"{project}/tasks", headers=headers, json={"title": "CLI verification", "goal_alignment": "Verify CLI", "exclusive_scopes": ["cli/**"]}
    )
    assert response.status_code == 201, response.text
    task = f"{project}/tasks/{response.json()['id']}"
    for action, expected in [("publish", "ready"), ("claim", "in_progress")]:
        response = await client.post(f"{task}/{action}", headers=headers)
        assert response.status_code == 200, response.text
        assert response.json()["status"] == expected
    return headers, project, task


async def test_legacy_submission_defaults_to_self_reported(client, claimed_task):
    headers, _, task = claimed_task
    response = await client.post(f"{task}/submissions", headers=headers, json={"summary": "Legacy client"})
    assert response.status_code == 201, response.text
    assert response.json()["verification_source"] == "self_reported"
    assert response.json()["verification_metadata"] is None


@pytest.mark.parametrize(
    "fields",
    [
        {"verification_source": "cli_verified"},
        {"verification_source": "ci_verified"},
        {"verification_source": "unknown"},
    ],
)
async def test_invalid_verification_is_rejected(client, claimed_task, fields):
    headers, project, task = claimed_task
    response = await client.post(f"{task}/submissions", headers=headers, json={"summary": "Invalid", **fields})
    assert response.status_code == 422, response.text
    if fields["verification_source"] == "cli_verified":
        assert "cli_verified 提交必须附带 verification_metadata" in response.json()["detail"][0]["msg"]
    assert (await client.get(f"{project}/submissions", headers=headers)).json() == []


@pytest.mark.parametrize(
    ("path", "status", "event"),
    [
        ("cli/main.py", "pending_review", "submission.created"),
        ("backend/main.py", "scope_blocked", "submission.scope_blocked"),
    ],
)
async def test_verification_persists_with_audit_and_event(client, claimed_task, path, status, event):
    headers, project, task = claimed_task
    project_id = project.rsplit("/", 1)[1]
    queue = event_broker.subscribe(project_id)
    metadata = {"test_passed": True, "test_output_tail": "start" + "x" * 3996 + " END", "extension": {"key": 1}}
    try:
        response = await client.post(
            f"{task}/submissions",
            headers=headers,
            json={
                "summary": "Verified",
                "changed_scopes": [path],
                "verification_source": "cli_verified",
                "verification_metadata": metadata,
            },
        )
        assert response.status_code == 201, response.text
        submission = response.json()
        assert submission["status"] == status
        response = await client.get(f"{project}/submissions", headers=headers)
        assert response.status_code == 200, response.text
        assert response.json() == [submission]
        assert submission["verification_source"] == "cli_verified"
        assert submission["verification_metadata"] == {**metadata, "test_output_tail": "x" * 3996 + " END"}

        response = await client.get(f"{project}/audit-logs", headers=headers)
        assert response.status_code == 200, response.text
        audit = next(row for row in response.json() if row["action"] == event)
        assert audit["details"]["verification_source"] == "cli_verified"
        events = {}
        while not queue.empty():
            message = queue.get_nowait()
            events[message["event"]] = message["data"]
        assert events[event]["verification_source"] == "cli_verified"
        if status == "scope_blocked":
            assert events["conflict.detected"]["out_of_bounds_scopes"] == [path]
    finally:
        event_broker.unsubscribe(project_id, queue)


async def test_mcp_accepts_and_returns_verification(test_app, client, claimed_task):
    headers, project, task = claimed_task
    token = await client.post(
        f"{project}/agent-tokens", headers=headers, json={"name": "CLI", "agent_type": "custom"}
    )
    assert token.status_code == 201, token.text
    raw_token = token.json()["raw_token"]
    task_id = task.rsplit("/", 1)[1]

    async def call(name, **arguments):
        response = await _mcp_call(
            client, raw_token, "tools/call", {"name": name, "arguments": {"task_id": task_id, **arguments}}
        )
        assert response.status_code == 200, response.text
        result = response.json()["result"]
        assert not result.get("isError"), result
        return result["structuredContent"]

    metadata = {"base_ref": "main", "test_exit_code": 0}
    async with test_app.state.mcp_server.session_manager.run():
        created = await call(
            "submit_deliverable",
            summary="MCP verification",
            verification_source="cli_verified",
            verification_metadata=metadata,
        )
        detail = await call("get_task_detail")
        listing = await call("list_submissions")
    for submission in [detail["recent_submissions"][0], listing["result"][0]]:
        assert submission["id"] == created["submission_id"]
        assert submission["verification_source"] == "cli_verified"
        assert submission["verification_metadata"] == metadata


def upgrade_to_v04(connection):
    config = Config(str(ALEMBIC_INI), attributes={"connection": connection})
    command.upgrade(config, REVISION_0002)
    connection.execute(
        text("INSERT INTO users VALUES ('user', 'a@example.com', 'A', 'hash', CURRENT_TIMESTAMP)")
    )
    connection.execute(
        text("""
        INSERT INTO projects
            (id, name, description, goal, success_criteria, constraints, settings, created_by_id, created_at, updated_at)
        VALUES ('project', 'Legacy', '', '', '', '[]', '{}', 'user', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        """)
    )
    connection.execute(
        text("""
        INSERT INTO tasks
            (id, project_id, title, description, goal_alignment, status, priority, exclusive_scopes, read_scopes,
             acceptance_criteria, lease_stalled_alerted, pending_human_publish, created_by_user_id, created_at, updated_at)
        VALUES ('task', 'project', 'Legacy task', '', '', 'in_review', 'normal', '[]', '[]', '[]',
                FALSE, FALSE, 'user', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)
        """)
    )
    connection.execute(
        text("""
        INSERT INTO task_submissions
            (id, project_id, task_id, submitted_by_user_id, summary, deliverable_markdown,
             attachments, changed_scopes, out_of_bounds_scopes, evidence_items, status, created_at)
        VALUES ('submission', 'project', 'task', 'user', 'Legacy submission', '', '[]', '[]', '[]', '[]',
                'pending_review', CURRENT_TIMESTAMP)
        """)
    )


@pytest.mark.parametrize("versioned", [True, False])
async def test_init_db_migrates_v04_and_preserves_submissions(tmp_path, monkeypatch, versioned):
    from app.config import settings

    monkeypatch.setattr(settings, "upload_dir", str(tmp_path / "uploads"))
    engine = make_engine(f"sqlite+aiosqlite:///{tmp_path / 'legacy.db'}")
    try:
        async with engine.begin() as connection:
            await connection.run_sync(upgrade_to_v04)
            if not versioned:
                await connection.exec_driver_sql("DROP TABLE alembic_version")

        await init_db(engine)
        await init_db(engine)

        async with engine.connect() as connection:
            assert await connection.scalar(text("SELECT version_num FROM alembic_version")) == REVISION_0004
            submission = await connection.execute(
                text("SELECT summary, verification_source, verification_metadata FROM task_submissions")
            )
            assert submission.one() == ("Legacy submission", "self_reported", None)

        async with engine.begin() as connection:
            await connection.run_sync(
                lambda sync: command.downgrade(Config(str(ALEMBIC_INI), attributes={"connection": sync}), REVISION_0002)
            )
            columns = await connection.run_sync(lambda sync: inspect(sync).get_columns("task_submissions"))
            assert "verification_source" not in {column["name"] for column in columns}
            assert "verification_metadata" not in {column["name"] for column in columns}
            assert await connection.scalar(text("SELECT summary FROM task_submissions")) == "Legacy submission"
    finally:
        await engine.dispose()
