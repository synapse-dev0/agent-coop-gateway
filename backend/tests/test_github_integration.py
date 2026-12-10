import asyncio
import hmac
import json

import pytest
from alembic.config import Config
from httpx import Headers
from sqlalchemy import inspect, text
from test_cli_verification import REVISION_0003, upgrade_to_v04
from test_cli_verification import claimed_task as claimed_task
from test_e2e_workflow import _auth, _register

from alembic import command
from app.config import settings
from app.database import ALEMBIC_INI, init_db, make_engine
from app.domain.events import event_broker

REPO = "acme/coop"
HEAD_SHA = "a" * 40


async def deliver(client, project, secret, event, payload, *, signature=None):
    raw = json.dumps(payload, ensure_ascii=False).encode()
    headers = {"X-GitHub-Event": event, "Content-Type": "application/json"}
    if secret is not None:
        headers["X-Hub-Signature-256"] = "sha256=" + hmac.digest(secret.encode(), raw, "sha256").hex()
    if signature is not None:
        headers["X-Hub-Signature-256"] = signature
    return await client.post(
        f"{project}/git-webhooks/github", content=raw, headers=Headers(headers, encoding="latin-1")
    )


async def configure(client, project, headers, **fields):
    result = await client.put(
        f"{project}/integrations/github", headers=headers, json={"repo_full_name": REPO, **fields}
    )
    assert result.status_code == 200, result.text
    return result.json()


def pull_request(task, **fields):
    return {
        "action": "opened",
        "number": 7,
        "repository": {"full_name": REPO.upper()},
        "pull_request": {
            "number": 7,
            "title": "联动 [task:" + task.rsplit("/", 1)[1][:8] + "]",
            "state": "open",
            "html_url": "https://github.com/acme/coop/pull/7",
            "head": {"ref": "feature/coop", "sha": HEAD_SHA},
            "base": {"ref": "main"},
            **fields,
        },
    }


async def test_integration_crud_permissions_and_secret_rotation(client, claimed_task, monkeypatch):
    headers, project, _ = claimed_task
    monkeypatch.setattr(settings, "public_base_url", "https://gateway.example/")
    path = f"{project}/integrations/github"
    assert (await client.get(path, headers=headers)).json() is None
    assert (await deliver(client, project, None, "ping", {})).status_code == 404
    outsider = await _register(client, "outsider@example.com", "Outsider")
    assert (await client.get(path, headers=_auth(outsider["access_token"]))).status_code == 403
    token = await client.post(
        f"{project}/agent-tokens",
        headers=headers,
        json={"name": "Read-only", "agent_type": "custom", "permission_overrides": ["project:read"]},
    )
    assert token.status_code == 201, token.text
    reader = _auth(token.json()["raw_token"])
    assert (await client.get(path, headers=reader)).json() is None
    assert (await client.put(path, headers=reader, json={"repo_full_name": REPO})).status_code == 403
    assert (await client.delete(path, headers=reader)).status_code == 403
    assert (
        await client.put(path, headers=headers, json={"repo_full_name": "https://github.com/a/b"})
    ).status_code == 422

    created = await configure(client, project, headers, repo_full_name=" acme/coop ", default_base_branch="release")
    secret = created["raw_webhook_secret"]
    assert created["repo_full_name"] == REPO
    assert created["webhook_url"] == f"https://gateway.example{project}/git-webhooks/github"
    assert secret.startswith("whsec_")
    assert created["webhook_secret_preview"].endswith("...")
    assert secret.startswith(created["webhook_secret_preview"][:-3])
    assert secret not in created["github_actions_yaml"]
    assert all(value in created["github_actions_yaml"] for value in (REPO, created["project_id"], "release"))
    assert (await client.get(path, headers=reader)).json()["raw_webhook_secret"] is None

    unchanged = await configure(client, project, headers, is_active=False)
    assert unchanged["id"] == created["id"]
    assert unchanged["raw_webhook_secret"] is None
    assert (await deliver(client, project, secret, "ping", {})).status_code == 403
    rotated = await configure(client, project, headers, rotate_secret=True)
    assert rotated["raw_webhook_secret"] != secret
    assert (await deliver(client, project, secret, "ping", {})).status_code == 401
    assert (await client.delete(path, headers=headers)).status_code == 204
    assert (await client.get(path, headers=headers)).json() is None
    audit = (await client.get(f"{project}/audit-logs", headers=headers)).json()
    actions = [row["action"] for row in audit]
    assert actions.count("integration.github_updated") == 3
    assert actions.count("integration.github_deleted") == 1
    assert secret not in json.dumps(audit)
    assert rotated["raw_webhook_secret"] not in json.dumps(audit)


async def test_webhook_authenticates_raw_body_and_checks_repository(client, claimed_task):
    headers, project, _ = claimed_task
    secret = (await configure(client, project, headers))["raw_webhook_secret"]
    assert (await deliver(client, project, None, "ping", {})).status_code == 401
    for signature in ("sha1=" + "0" * 40, "sha256=" + "0" * 64, "sha256=é"):
        assert (await deliver(client, project, None, "ping", {}, signature=signature)).status_code == 401
    wrong_repo = {"repository": {"full_name": "other/coop"}}
    assert (await deliver(client, project, secret, "ping", wrong_repo)).status_code == 403
    null_repo = {"repository": {"full_name": None}}
    assert (await deliver(client, project, secret, "ping", null_repo)).status_code == 403
    path = f"{project}/integrations/github"
    assert (await client.get(path, headers=headers)).json()["last_delivery_at"] is None
    result = await deliver(client, project, secret, "ping", {"repository": {"full_name": REPO.upper()}})
    assert result.status_code == 200, result.text
    assert result.json()["accepted"] is True
    integration = (await client.get(path, headers=headers)).json()
    assert integration["last_delivery_at"].endswith("Z")
    assert "ping" in integration["last_event_summary"]


@pytest.mark.parametrize(
    ("files", "submission_status", "task_status", "event"),
    [
        (["cli/main.py"], "pending_review", "in_review", "submission.created"),
        (["cli/main.py", "backend/main.py"], "scope_blocked", "in_progress", "conflict.detected"),
    ],
)
async def test_pull_request_checks_scopes_and_deduplicates_deliveries(
    client, claimed_task, files, submission_status, task_status, event
):
    headers, project, task = claimed_task
    secret = (await configure(client, project, headers))["raw_webhook_secret"]
    payload = pull_request(task, changed_files_list=files)
    project_id = project.rsplit("/", 1)[1]
    queue = event_broker.subscribe(project_id)
    try:
        responses = await asyncio.gather(*(deliver(client, project, secret, "pull_request", payload) for _ in range(2)))
        assert all(response.status_code == 200 for response in responses), [r.text for r in responses]
        first, second = [response.json() for response in responses]
        assert first["matched_task_id"] == task.rsplit("/", 1)[1]
        assert first["submission_id"] == second["submission_id"]
        assert first["submission_status"] == submission_status
        assert first["ci_status"] == "pending"
        assert first["out_of_bounds_scopes"] == [path for path in files if path.startswith("backend/")]
        submissions = (await client.get(f"{project}/submissions", headers=headers)).json()
        assert len(submissions) == 1
        submission = submissions[0]
        assert submission["changed_scopes"] == files
        assert submission["verification_source"] == "ci_verified"
        assert submission["verification_metadata"]["pr_number"] == 7
        assert submission["verification_metadata"]["repo_full_name"] == REPO
        assert (await client.get(task, headers=headers)).json()["status"] == task_status
        events = [queue.get_nowait() for _ in range(queue.qsize())]
        [published] = [item for item in events if item["event"] == event]
        assert published["data"]["submission_id"] == submission["id"]
        if submission_status == "scope_blocked":
            [conflict] = (await client.get(f"{project}/conflicts", headers=headers)).json()
            assert conflict["conflict_type"] == "out_of_bounds_change"
            assert conflict["overlapping_scopes"] == ["backend/main.py"]
    finally:
        event_broker.unsubscribe(project_id, queue)


@pytest.mark.parametrize(
    ("event", "conclusion", "expected"),
    [("workflow_run", "success", "passed"), ("check_suite", "timed_out", "failed")],
)
async def test_ci_completion_updates_legacy_submission(client, claimed_task, event, conclusion, expected):
    headers, project, task = claimed_task
    secret = (await configure(client, project, headers))["raw_webhook_secret"]
    before = await client.post(
        f"{task}/submissions",
        headers=headers,
        json={"summary": "Existing submission", "git_branch": "feature/coop", "git_commit_sha": HEAD_SHA},
    )
    assert before.status_code == 201, before.text
    submission_id = before.json()["id"]
    pr = pull_request(task, title="Existing by branch")
    assert (await deliver(client, project, secret, "pull_request", pr)).json()["submission_id"] == submission_id
    project_id = project.rsplit("/", 1)[1]
    queue = event_broker.subscribe(project_id)
    payload = {
        "action": "completed",
        "repository": {"full_name": REPO},
        event: {
            "head_sha": HEAD_SHA,
            "head_branch": "feature/coop",
            "conclusion": conclusion,
            **(
                {"html_url": "https://github.com/acme/coop/actions/runs/2", "name": "Test suite"}
                if event == "workflow_run"
                else {"url": "https://api.github.com/repos/acme/coop/check-suites/2", "app": {"name": "Test suite"}}
            ),
        },
    }
    try:
        stale_payload = {**payload, event: {**payload[event], "head_sha": "b" * 40}}
        stale = await deliver(client, project, secret, event, stale_payload)
        assert stale.json()["submission_id"] is None
        other_branch = {**payload, event: {**payload[event], "head_branch": "feature/other"}}
        unrelated = await deliver(client, project, secret, event, other_branch)
        assert unrelated.json()["submission_id"] is None
        after = await deliver(client, project, secret, event, payload)
        assert after.status_code == 200, after.text
        assert after.json()["submission_id"] == submission_id
        assert after.json()["ci_status"] == expected
        [submission] = (await client.get(f"{project}/submissions", headers=headers)).json()
        assert submission["verification_source"] == "ci_verified"
        assert submission["pr_url"] == "https://github.com/acme/coop/pull/7"
        metadata = submission["verification_metadata"]
        assert metadata["ci_provider"] == "github_actions"
        assert metadata["ci_status"] == expected
        assert metadata["test_passed"] is (expected == "passed")
        assert metadata["ci_run_url"] == (payload[event].get("html_url") or payload[event]["url"])
        assert metadata["workflow_name"] == "Test suite"
        assert metadata["verified_at"]
        assert metadata["pr_number"] == 7
        assert queue.get_nowait()["event"] == "submission.ci_updated"
        audit = (await client.get(f"{project}/audit-logs", headers=headers)).json()
        assert any(row["action"] == "submission.ci_updated" and row["resource_id"] == submission_id for row in audit)
    finally:
        event_broker.unsubscribe(project_id, queue)


async def test_pull_request_scope_checks_do_not_replace_in_review_evidence(client, claimed_task):
    headers, project, task = claimed_task
    secret = (await configure(client, project, headers))["raw_webhook_secret"]
    result = await deliver(client, project, secret, "pull_request", {**pull_request(task), "changed_files": ["cli/a"]})
    assert result.json()["submission_status"] == "pending_review"
    new_pr = pull_request(task, head={"ref": "feature/coop", "sha": "b" * 40})
    new_pr.update(action="synchronize", changed_files=["backend/a"])
    next_result = await deliver(client, project, secret, "pull_request", new_pr)
    assert next_result.json()["out_of_bounds_scopes"] == ["backend/a"]
    [submission] = (await client.get(f"{project}/submissions", headers=headers)).json()
    assert submission["id"] == result.json()["submission_id"]
    assert submission["git_commit_sha"] == HEAD_SHA
    assert submission["changed_scopes"] == ["cli/a"]


async def test_pull_request_does_not_normalize_a_different_git_path_into_scope(client, claimed_task):
    headers, project, task = claimed_task
    secret = (await configure(client, project, headers))["raw_webhook_secret"]
    pr = pull_request(task, changed_files_list=[" cli/main.py"])
    assert (await deliver(client, project, secret, "pull_request", pr)).status_code == 400
    assert (await client.get(f"{project}/submissions", headers=headers)).json() == []


@pytest.mark.parametrize("versioned", [True, False])
async def test_upgrade_v06_retains_submissions_and_creates_integration_table(tmp_path, monkeypatch, versioned):
    monkeypatch.setattr(settings, "upload_dir", str(tmp_path / "uploads"))
    engine = make_engine(f"sqlite+aiosqlite:///{tmp_path / 'v06.db'}")
    try:
        async with engine.begin() as conn:
            await conn.run_sync(upgrade_to_v04)
            await conn.run_sync(
                lambda sync: command.upgrade(Config(str(ALEMBIC_INI), attributes={"connection": sync}), REVISION_0003)
            )
            if not versioned:
                await conn.exec_driver_sql("DROP TABLE alembic_version")

        await init_db(engine)
        async with engine.begin() as conn:
            assert await conn.scalar(text("SELECT version_num FROM alembic_version")) == "0004_github_integration"
            assert await conn.scalar(text("SELECT summary FROM task_submissions")) == "Legacy submission"
            indexes = await conn.run_sync(lambda sync: inspect(sync).get_indexes("project_git_integrations"))
            assert any(index["unique"] and index["column_names"] == ["project_id"] for index in indexes)
            await conn.run_sync(
                lambda sync: command.downgrade(Config(str(ALEMBIC_INI), attributes={"connection": sync}), REVISION_0003)
            )
            assert not await conn.run_sync(lambda sync: inspect(sync).has_table("project_git_integrations"))
            assert await conn.scalar(text("SELECT summary FROM task_submissions")) == "Legacy submission"
    finally:
        await engine.dispose()
