import base64
import json
from io import StringIO

import httpx
import pytest
from alembic.config import Config
from sqlalchemy import inspect, text
from test_cli_verification import claimed_task as claimed_task
from test_cli_verification import upgrade_to_v04
from test_e2e_workflow import _auth, _register

from alembic import command
from app import database
from app.config import settings
from app.database import ALEMBIC_INI, init_db, make_engine
from app.domain import auditor
from app.domain.events import event_broker

KEY = "sk-private-test-secret-a1b2"


async def configure(client, project, headers, **fields):
    response = await client.put(f"{project}/auditor/config", headers=headers, json={"enabled": True, **fields})
    assert response.status_code == 200, response.text
    assert response.headers["cache-control"] == "no-store"
    return response.json()


def mock_provider(monkeypatch, handler):
    original = httpx.AsyncClient
    monkeypatch.setattr(auditor.httpx, "AsyncClient", lambda **kw: original(transport=httpx.MockTransport(handler), **kw))


def test_authenticated_key_encryption(monkeypatch):
    assert hasattr(auditor, "encrypt_api_key")
    encrypted = auditor.encrypt_api_key(KEY)
    assert encrypted.startswith("enc1:") and KEY not in encrypted
    assert auditor.decrypt_api_key(encrypted) == KEY
    assert auditor.encrypt_api_key(KEY) != encrypted
    assert auditor.mask_api_key(KEY) == "sk-...a1b2"
    assert auditor.mask_api_key("tiny") == "****"
    blob = bytearray(base64.urlsafe_b64decode(encrypted[5:]))
    for index in (0, 16, len(blob) - 1):
        damaged = blob.copy()
        damaged[index] ^= 1
        with pytest.raises(ValueError, match="Invalid encrypted API key"):
            auditor.decrypt_api_key("enc1:" + base64.urlsafe_b64encode(damaged).decode())
    for invalid in (KEY, "enc1:!", "enc1:"):
        with pytest.raises(ValueError):
            auditor.decrypt_api_key(invalid)
    monkeypatch.setattr(settings, "jwt_secret", "different-secret")
    with pytest.raises(ValueError):
        auditor.decrypt_api_key(encrypted)


@pytest.mark.parametrize("versioned", [True, False])
async def test_upgrade_v08_preserves_data(tmp_path, monkeypatch, versioned):
    monkeypatch.setattr(settings, "upload_dir", str(tmp_path / "uploads"))
    engine = make_engine(f"sqlite+aiosqlite:///{tmp_path / 'old.db'}")
    try:
        async with engine.begin() as conn:
            await conn.run_sync(upgrade_to_v04)
            await conn.run_sync(lambda sync: command.upgrade(
                Config(str(ALEMBIC_INI), attributes={"connection": sync}), "0005_notifications"
            ))
            before = (await conn.execute(text("SELECT id, name FROM projects"))).all()
            if not versioned:
                await conn.exec_driver_sql("DROP TABLE alembic_version")
        await init_db(engine)
        await init_db(engine)
        async with engine.connect() as conn:
            assert await conn.scalar(text("SELECT version_num FROM alembic_version")) == "0006_semantic_auditor"
            assert (await conn.execute(text("SELECT id, name FROM projects"))).all() == before
            tables = await conn.run_sync(lambda sync: inspect(sync).get_table_names())
            assert {"project_auditor_configs", "semantic_audit_runs"} <= set(tables)
    finally:
        await engine.dispose()


def test_postgresql_upgrade_native_defaults(monkeypatch):
    monkeypatch.setattr(settings, "database_url", "postgresql://postgres@localhost/migration_test")
    output = StringIO()
    config = Config(str(ALEMBIC_INI), output_buffer=output)
    command.upgrade(config, "0005_notifications:head", sql=True)
    sql = output.getvalue()
    assert "CREATE TABLE project_auditor_configs" in sql
    assert "CREATE TABLE semantic_audit_runs" in sql
    assert "BOOLEAN DEFAULT false NOT NULL" in sql
    assert "BOOLEAN DEFAULT true NOT NULL" in sql
    assert "ON DELETE CASCADE" in sql and "ON DELETE SET NULL" in sql


async def test_config_defaults_encryption_retention_and_clear(client, claimed_task, caplog):
    headers, project, task = claimed_task
    response = await client.get(f"{project}/auditor/config", headers=headers)
    assert response.status_code == 200
    assert response.json()["enabled"] is False
    assert response.json()["has_api_key"] is False
    assert (await client.post(f"{task}/semantic-audit", headers=headers)).status_code == 400
    config = await configure(client, project, headers, api_key=KEY)
    assert config["has_api_key"] and config["api_key_hint"] == "sk-...a1b2"
    assert KEY not in json.dumps(config)
    from app.models import ProjectAuditorConfig
    async with database.async_session_factory() as db:
        stored = await db.get(ProjectAuditorConfig, project.rsplit("/", 1)[1])
        assert stored.api_key_encrypted.startswith("enc1:")
        assert auditor.decrypt_api_key(stored.api_key_encrypted) == KEY
    for key in (None, ""):
        assert (await configure(client, project, headers, api_key=key))["has_api_key"] is True
    response = await client.get(f"{project}/auditor/config", headers=headers)
    assert KEY not in response.text and "encrypted" not in response.text
    assert (await configure(client, project, headers, clear_api_key=True))["has_api_key"] is False
    logs = await client.get(f"{project}/audit-logs", headers=headers)
    assert "auditor.config_updated" in logs.text
    assert KEY not in logs.text + caplog.text


@pytest.mark.parametrize("fields", [
    {"provider": "unknown"}, {"base_url": "file:///tmp/model"}, {"timeout_seconds": 2},
    {"timeout_seconds": 121}, {"api_key": {"secret": KEY}},
])
async def test_config_validation_never_echoes_key(client, claimed_task, fields):
    headers, project, _ = claimed_task
    result = await client.put(f"{project}/auditor/config", headers=headers, json={"api_key": KEY, **fields})
    assert result.status_code == 422
    assert KEY not in result.text


async def test_heuristic_audit_persists_localized_results_and_events(client, claimed_task):
    headers, project, task = claimed_task
    await configure(client, project, headers)
    queue = event_broker.subscribe(project.rsplit("/", 1)[1])
    try:
        result = await client.post(f"{task}/semantic-audit", headers=headers, json={"lang": "en"})
        assert result.status_code == 200, result.text
        run = result.json()
        assert run["target_type"] == "task_alignment"
        assert run["status"] == "warning" and 0 <= run["score"] <= 100
        assert run["warnings"] and run["suggestions"]
        assert (await queue.get())["event"] == "auditor.completed"
        assert (await client.get(f"{project}/auditor/runs?target_id={run['target_id']}&limit=1", headers=headers)).json() == [run]
        assert (await client.get(f"{project}/auditor/runs?target_id=other", headers=headers)).json() == []
        logs = (await client.get(f"{project}/audit-logs", headers=headers)).json()
        assert any(row["action"] == "auditor.task_audited" for row in logs)
        test = (await client.post(f"{project}/auditor/test", headers=headers)).json()
        assert test["ok"] and test["provider"] == "heuristic"
    finally:
        event_broker.unsubscribe(project.rsplit("/", 1)[1], queue)


@pytest.mark.parametrize("failure", [None, "http", "timeout", "json", "shape", "score"])
async def test_openai_provider_and_fail_open(client, claimed_task, monkeypatch, caplog, failure):
    headers, project, task = claimed_task
    await configure(client, project, headers, provider="openai_compatible", api_key=KEY, timeout_seconds=3)
    def handler(request):
        assert request.url == "https://api.openai.com/v1/chat/completions"
        assert request.headers["Authorization"] == f"Bearer {KEY}"
        assert KEY not in request.content.decode()
        if failure == "timeout":
            raise httpx.ReadTimeout(KEY, request=request)
        if failure == "http":
            return httpx.Response(401, text=KEY)
        if failure == "json":
            return httpx.Response(200, json={"choices": [{"message": {"content": KEY}}]})
        if failure == "shape":
            return httpx.Response(200, json={"choices": []})
        data = {"status": "passed", "score": 101 if failure == "score" else 92, "summary": "Aligned " + KEY,
                "warnings": [], "suggestions": [KEY], "criteria_checks": []}
        return httpx.Response(200, json={"choices": [{"message": {"content": "```json\n" + json.dumps(data) + "\n```"}}]})
    mock_provider(monkeypatch, handler)
    result = await client.post(f"{task}/semantic-audit", headers=headers)
    assert result.status_code == 200, result.text
    assert result.json()["status"] == ("error" if failure else "passed")
    assert KEY not in result.text + caplog.text
    runs = (await client.get(f"{project}/auditor/runs", headers=headers)).json()
    assert len(runs) == 1 and runs[0]["id"] == result.json()["id"]
    test = await client.post(f"{project}/auditor/test", headers=headers, json={"lang": "en"})
    assert test.status_code == 200
    assert test.json()["ok"] is (failure is None)
    assert KEY not in test.text


async def test_permissions_and_project_isolation(client, claimed_task):
    headers, project, task = claimed_task
    await configure(client, project, headers)
    outsider = await _register(client, "auditor-outsider@example.com", "Outsider")
    other_headers = _auth(outsider["access_token"])
    other = await client.post("/api/v1/projects", headers=other_headers, json={"name": "Other", "goal": "Other"})
    other_project = f"/api/v1/projects/{other.json()['id']}"
    await configure(client, other_project, other_headers)
    assert (await client.post(f"{other_project}/tasks/{task.rsplit('/', 1)[1]}/semantic-audit", headers=other_headers)).status_code == 404
    for permissions in ([], ["project:read"], ["task:read"]):
        token = await client.post(f"{project}/agent-tokens", headers=headers,
                                  json={"name": "Narrow", "permission_overrides": permissions})
        auth = _auth(token.json()["raw_token"])
        for path in ("config", "runs"):
            assert (await client.get(f"{project}/auditor/{path}", headers=auth)).status_code == (200 if "project:read" in permissions else 403)
        assert (await client.put(f"{project}/auditor/config", headers=auth, json={})).status_code == 403
        assert (await client.post(f"{project}/auditor/test", headers=auth)).status_code == 403
        assert (await client.post(f"{task}/semantic-audit", headers=auth)).status_code == (200 if "task:read" in permissions else 403)
    assert (await client.get(f"{project}/auditor/config", headers=other_headers)).status_code == 403


@pytest.mark.parametrize("source,metadata,expected", [
    ("cli_verified", {"test_exit_code": 0}, "met"),
    ("cli_verified", {"test_exit_code": 1}, "missing"),
    ("ci_verified", {"ci_status": "pending"}, "unclear"),
    ("ci_verified", {"ci_status": "passed"}, "met"),
    ("self_reported", None, "unclear"),
])
async def test_submission_criteria_and_auto_hook(client, claimed_task, source, metadata, expected):
    headers, project, task = claimed_task
    await configure(client, project, headers)
    response = await client.patch(task, headers=headers, json={"acceptance_criteria": [
        {"id": "tests", "type": "automated_evidence", "description": "CLI verification tests"},
        {"id": "docs", "description": "Documentation explains installation"},
    ]})
    assert response.status_code == 200, response.text
    response = await client.post(f"{task}/submissions", headers=headers, json={
        "summary": "CLI verification tests completed", "deliverable_markdown": "Tests cover CLI verification",
        "changed_scopes": ["cli/main.py"], "verification_source": source, "verification_metadata": metadata,
    })
    assert response.status_code == 201, response.text
    sub_id = response.json()["id"]
    runs = (await client.get(f"{project}/auditor/runs", headers=headers)).json()
    assert len(runs) == 1
    assert runs[0]["target_id"] == sub_id and runs[0]["target_type"] == "submission_review"
    assert [check["status"] for check in runs[0]["criteria_checks"]] == [expected, "missing"]
    rerun = await client.post(f"{project}/submissions/{sub_id}/semantic-audit", headers=headers, json={"lang": "en"})
    assert rerun.status_code == 200 and rerun.json()["id"] != runs[0]["id"]
    assert "auditor.submission_audited" in (await client.get(f"{project}/audit-logs", headers=headers)).text


@pytest.mark.parametrize("enabled,automatic,broken", [(False, True, False), (True, False, False), (True, True, False), (True, True, True)])
async def test_publish_hook_is_optional_and_isolates_database_failure(client, claimed_task, monkeypatch, enabled, automatic, broken):
    headers, project, _ = claimed_task
    await configure(client, project, headers, enabled=enabled, auto_audit_task_publish=automatic)
    if broken:
        async def fail(db, *args, **kwargs):
            # Force a real aborted audit transaction, not just a provider exception.
            await db.execute(text("INSERT INTO semantic_audit_runs (nonexistent) VALUES (1)"))
        monkeypatch.setattr(auditor, "run_semantic_audit", fail)
    response = await client.post(f"{project}/tasks", headers=headers, json={
        "title": "Publish audit", "goal_alignment": "Verify submissions through isolated audits", "exclusive_scopes": ["audits/**"]
    })
    task = f"{project}/tasks/{response.json()['id']}"
    response = await client.post(f"{task}/publish", headers=headers)
    assert response.status_code == 200 and response.json()["status"] == "ready", response.text
    assert (await client.get(task, headers=headers)).json()["status"] == "ready"
    runs = (await client.get(f"{project}/auditor/runs", headers=headers)).json()
    assert len(runs) == int(enabled and automatic and not broken)


async def test_keyless_local_provider(client, claimed_task, monkeypatch):
    headers, project, task = claimed_task
    await configure(client, project, headers, provider="openai_compatible", base_url="http://localhost:11434/v1/")
    def handler(request):
        assert request.url == "http://localhost:11434/v1/chat/completions"
        assert "authorization" not in request.headers
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps({
            "status": "passed", "score": 90, "summary": "Local result", "warnings": [], "suggestions": [], "criteria_checks": []
        })}}]})
    mock_provider(monkeypatch, handler)
    result = await client.post(f"{task}/semantic-audit", headers=headers)
    assert result.status_code == 200 and result.json()["status"] == "passed"


async def test_create_all_database_can_be_stamped_and_downgraded(tmp_path, monkeypatch):
    monkeypatch.setattr(settings, "upload_dir", str(tmp_path / "uploads"))
    engine = make_engine(f"sqlite+aiosqlite:///{tmp_path / 'unversioned.db'}")
    try:
        async with engine.begin() as conn:
            await conn.run_sync(database.Base.metadata.create_all)
        await init_db(engine)
        async with engine.begin() as conn:
            assert await conn.scalar(text("SELECT version_num FROM alembic_version")) == "0006_semantic_auditor"
            await conn.run_sync(lambda sync: command.downgrade(
                Config(str(ALEMBIC_INI), attributes={"connection": sync}), "0005_notifications"
            ))
            tables = await conn.run_sync(lambda sync: inspect(sync).get_table_names())
            assert "semantic_audit_runs" not in tables and "projects" in tables
        await init_db(engine)
    finally:
        await engine.dispose()


@pytest.mark.parametrize("lang", ["zh", "en"])
async def test_heuristic_coupling_excludes_ordered_tasks(client, claimed_task, lang):
    from app.models import Contract, Project, Task, TaskDependency
    headers, project, task_url = claimed_task
    pid, tid = project.rsplit("/", 1)[1], task_url.rsplit("/", 1)[1]
    await configure(client, project, headers)
    async with database.async_session_factory() as db:
        task = await db.get(Task, tid)
        project_row = await db.get(Project, pid)
        project_row.goal = "保障语义审计协作稳定性"
        project_row.constraints = ["禁止新增依赖"]
        task.goal_alignment = "通过语义审计保障协作稳定性，遵守禁止新增依赖红线并完善验收机制"
        task.description = "shared-audit-contract"
        db.add(Contract(project_id=pid, title="Audit", slug="shared-audit-contract",
                        created_by_id=project_row.created_by_id, updated_by_id=project_row.created_by_id))
        peer = Task(project_id=pid, title="Parallel endpoint", description="shared-audit-contract", status="in_progress",
                    created_by_user_id=project_row.created_by_id)
        db.add(peer)
        await db.commit()
        peer_id = peer.id
    response = await client.post(f"{task_url}/semantic-audit", headers=headers, json={"lang": lang})
    assert response.status_code == 200, response.text
    warnings = response.json()["warnings"]
    assert len(warnings) == 1 and "Parallel endpoint" in warnings[0]
    assert ("耦合" if lang == "zh" else "coupling") in warnings[0]
    async with database.async_session_factory() as db:
        db.add(TaskDependency(project_id=pid, task_id=tid, depends_on_task_id=peer_id))
        await db.commit()
    response = await client.post(f"{task_url}/semantic-audit", headers=headers, json={"lang": lang})
    assert response.json()["warnings"] == [] and response.json()["score"] == 100


@pytest.mark.parametrize("failure", ["provider", "database", "disabled"])
async def test_submission_fail_open_preserves_core_result(client, claimed_task, monkeypatch, failure):
    headers, project, task = claimed_task
    await configure(client, project, headers, provider="openai_compatible", auto_audit_submissions=failure != "disabled")
    def unavailable(request):
        raise httpx.ConnectError("upstream unavailable", request=request)
    mock_provider(monkeypatch, unavailable)
    if failure == "database":
        async def abort(db, *args, **kwargs):
            await db.execute(text("INSERT INTO semantic_audit_runs (nonexistent) VALUES (1)"))
        monkeypatch.setattr(auditor, "run_semantic_audit", abort)
    response = await client.post(f"{task}/submissions", headers=headers, json={"summary": "Deliver CLI", "changed_scopes": ["cli/main.py"]})
    assert response.status_code == 201 and response.json()["status"] == "pending_review", response.text
    assert (await client.get(task, headers=headers)).json()["status"] == "in_review"
    runs = (await client.get(f"{project}/auditor/runs", headers=headers)).json()
    if failure == "provider":
        assert len(runs) == 1 and runs[0]["status"] == "error"
    else:
        assert runs == []


async def test_submission_permissions_and_isolation(client, claimed_task):
    headers, project, task = claimed_task
    await configure(client, project, headers, auto_audit_submissions=False)
    sub = (await client.post(f"{task}/submissions", headers=headers, json={"summary": "Done"})).json()
    endpoint = f"{project}/submissions/{sub['id']}/semantic-audit"
    outsider = await _register(client, "submission-outsider@example.com", "Outsider")
    outsider_auth = _auth(outsider["access_token"])
    other = (await client.post("/api/v1/projects", headers=outsider_auth, json={"name": "Other", "goal": "Other"})).json()
    other_project = f"/api/v1/projects/{other['id']}"
    await configure(client, other_project, outsider_auth)
    assert (await client.post(f"{other_project}/submissions/{sub['id']}/semantic-audit", headers=outsider_auth)).status_code == 404
    for perms, expected in [(["project:read"], 403), (["task:read"], 200)]:
        token = (await client.post(f"{project}/agent-tokens", headers=headers, json={"name": "Reader", "permission_overrides": perms})).json()
        assert (await client.post(endpoint, headers=_auth(token["raw_token"]))).status_code == expected
    assert (await client.get(f"{other_project}/auditor/runs", headers=outsider_auth)).json() == []
    await configure(client, project, headers, enabled=False)
    assert (await client.post(endpoint, headers=headers)).status_code == 400


async def test_corrupt_stored_key_fails_open_without_echo(client, claimed_task):
    from app.models import ProjectAuditorConfig
    headers, project, task = claimed_task
    await configure(client, project, headers, provider="openai_compatible", api_key=KEY)
    async with database.async_session_factory() as db:
        config = await db.get(ProjectAuditorConfig, project.rsplit("/", 1)[1])
        config.api_key_encrypted = "enc1:corrupted"
        await db.commit()
    response = await client.post(f"{task}/semantic-audit", headers=headers)
    assert response.status_code == 200 and response.json()["status"] == "error"
    result = await client.post(f"{project}/auditor/test", headers=headers)
    assert result.json()["ok"] is False
    assert "corrupted" not in result.text + response.text


async def test_noop_compatibility():
    result = await auditor.active_auditor.audit_task_alignment("goal", "title", "description", "alignment")
    assert result.passed and result.warnings == []
    assert (await auditor.NoOpSemanticAuditor().audit_submission("title", [], "summary")).passed


@pytest.mark.parametrize("provider", ["heuristic", "openai_compatible"])
async def test_auditor_uses_criterion_specific_evidence(client, claimed_task, monkeypatch, provider):
    headers, project, task = claimed_task
    await configure(client, project, headers, provider=provider)
    criteria = [{"id": "proof", "type": "automated_evidence", "description": "Parser rejects malformed input"}]
    response = await client.patch(task, headers=headers, json={"acceptance_criteria": criteria})
    assert response.status_code == 200
    if provider == "openai_compatible":
        def handler(request):
            context = json.loads(json.loads(request.content)["messages"][1]["content"])
            assert context["submission"]["evidence_items"][0]["criteria_id"] == "proof"
            return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps({
                "status": "passed", "score": 100, "summary": "Evidence reviewed", "warnings": [], "suggestions": [],
                "criteria_checks": [{"criterion": criteria[0]["description"], "status": "met", "note": "Passing evidence"}]
            })}}]})
        mock_provider(monkeypatch, handler)
    response = await client.post(f"{task}/submissions", headers=headers, json={
        "summary": "Completed", "changed_scopes": ["cli/main.py"],
        "evidence_items": [{"criteria_id": "proof", "note": "Malformed payload regression coverage", "artifact_url": "https://example.com/results"}],
        "verification_source": "cli_verified", "verification_metadata": {"test_exit_code": 0},
    })
    assert response.status_code == 201
    run = (await client.get(f"{project}/auditor/runs", headers=headers)).json()[0]
    assert run["status"] == "passed"
    assert run["criteria_checks"][0]["status"] == "met"


@pytest.mark.parametrize("migrated", [False, True])
async def test_sqlite_cleanup_with_default_foreign_keys_off(tmp_path, monkeypatch, migrated):
    from sqlalchemy.ext.asyncio import AsyncSession

    from app.models import Project, ProjectAuditorConfig, SemanticAuditRun, User
    monkeypatch.setattr(settings, "upload_dir", str(tmp_path / "uploads"))
    engine = make_engine(f"sqlite+aiosqlite:///{tmp_path / 'cleanup.db'}")
    try:
        if migrated:
            await init_db(engine)
        else:
            async with engine.begin() as conn:
                await conn.run_sync(database.Base.metadata.create_all)
        async with AsyncSession(engine) as db:
            owner = User(id="owner", email="owner@example.com", display_name="Owner", password_hash="unused")
            actor = User(id="actor", email="actor@example.com", display_name="Actor", password_hash="unused")
            project = Project(id="project", name="Cleanup", goal="Goal", created_by_id=owner.id)
            db.add_all([owner, actor])
            await db.flush()
            db.add(project)
            await db.flush()
            db.add_all([
                ProjectAuditorConfig(project_id="project", updated_by_user_id="actor", api_key_encrypted="enc1:secret"),
                SemanticAuditRun(project_id="project", target_type="task_alignment", target_id="task",
                                 provider="heuristic", model="unused", status="passed", triggered_by_user_id="actor"),
            ])
            await db.commit()
            await db.execute(text("DELETE FROM users WHERE id='actor'"))
            await db.commit()
            assert await db.scalar(text("SELECT updated_by_user_id FROM project_auditor_configs")) is None
            assert await db.scalar(text("SELECT triggered_by_user_id FROM semantic_audit_runs")) is None
            await db.execute(text("DELETE FROM projects WHERE id='project'"))
            await db.commit()
            assert await db.scalar(text("SELECT count(*) FROM project_auditor_configs")) == 0
            assert await db.scalar(text("SELECT count(*) FROM semantic_audit_runs")) == 0
        async with engine.begin() as conn:
            if migrated:
                await conn.run_sync(lambda sync: command.downgrade(
                    Config(str(ALEMBIC_INI), attributes={"connection": sync}), "0005_notifications"
                ))
            else:
                await conn.run_sync(database.Base.metadata.drop_all)
    finally:
        await engine.dispose()
