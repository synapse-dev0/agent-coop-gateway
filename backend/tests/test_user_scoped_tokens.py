import tomllib

import pytest
from sqlalchemy import delete, event, insert, inspect, text

from app.config import settings
from app.database import Base, init_db, make_engine
from app.models import AgentToken, Project, Task, TaskComment, User

USER_TOKENS = "/api/v1/users/me/agent-tokens"


def bearer(token):
    return {"Authorization": f"Bearer {token}"}


@pytest.fixture
async def projects(client):
    async def register(name):
        response = await client.post(
            "/api/v1/auth/register",
            json={"email": f"{name}@example.com", "display_name": name, "password": "secret123"},
        )
        assert response.status_code == 201
        return bearer(response.json()["access_token"])

    async def create(name, headers):
        response = await client.post("/api/v1/projects", headers=headers, json={"name": name, "goal": "Test goal"})
        assert response.status_code == 201
        return response.json()["id"]

    user = await register("developer")
    other = await register("maintainer")
    owned = await create("Owned", user)
    shared = await create("Shared", other)
    private = await create("Private", other)
    invite = await client.post(
        f"/api/v1/projects/{shared}/invitations", headers=other, json={"default_roles": ["contributor"]}
    )
    assert invite.status_code == 201
    accepted = await client.post(f"/api/v1/invitations/{invite.json()['code']}/accept", headers=user)
    assert accepted.status_code == 200
    return user, other, owned, shared, private


async def test_user_token_rest_lifecycle_and_project_token_compatibility(client, projects):
    user, other, owned, shared, private = projects
    forbidden = await client.post(
        USER_TOKENS, headers=user, json={"name": "No membership", "default_project_id": private}
    )
    assert forbidden.status_code == 403

    response = await client.post(USER_TOKENS, headers=user, json={"name": "Global", "default_project_id": shared})
    assert response.status_code == 201
    issued = response.json()
    raw = issued["raw_token"]
    assert raw.startswith("acgu_")
    assert issued["token_prefix"] == raw[:15]
    assert issued["scope_type"] == "user"
    assert issued["project_id"] is None
    assert issued["default_project_id"] == shared
    assert issued["default_project_name"] == "Shared"
    endpoint = f"{settings.public_base_url.rstrip('/')}/mcp"
    assert issued["rest_api_base"] == f"{settings.public_base_url.rstrip('/')}/api/v1"
    assert issued["mcp_config_snippet"]["mcpServers"]["agent-coop-gateway"] == {"url": endpoint, "headers": bearer(raw)}
    assert tomllib.loads(issued["codex_toml_snippet"])["mcp_servers"]["agent_coop_gateway"] == {
        "url": endpoint,
        "http_headers": bearer(raw),
    }

    project_tokens = f"/api/v1/projects/{owned}/agent-tokens"
    response = await client.post(project_tokens, headers=user, json={"name": "Project"})
    assert response.status_code == 201
    legacy = response.json()
    assert legacy["scope_type"] == "project"
    assert legacy["token_prefix"] == legacy["raw_token"][:14]
    assert legacy["mcp_config_snippet"]["mcpServers"]["coop-owned"]["url"] == endpoint
    assert tomllib.loads(legacy["codex_toml_snippet"])["mcp_servers"][f"coop_{owned}"] == {
        "url": endpoint,
        "http_headers": bearer(legacy["raw_token"]),
    }
    assert (await client.get(project_tokens, headers=user)).json()[0]["id"] == legacy["id"]
    assert (await client.get(USER_TOKENS, headers=bearer(legacy["raw_token"]))).status_code == 403

    own_token = f"{USER_TOKENS}/{issued['id']}"
    listed = (await client.get(USER_TOKENS, headers=user)).json()
    assert [item["id"] for item in listed] == [issued["id"]]
    assert listed[0]["default_project_name"] == "Shared"
    assert "raw_token" not in listed[0]
    assert (await client.get(USER_TOKENS, headers=other)).json() == []
    assert (await client.patch(own_token, headers=other, json={})).status_code == 404
    assert (await client.delete(own_token, headers=other)).status_code == 404
    assert (await client.patch(own_token, headers=user, json={"default_project_id": private})).status_code == 403
    assert (await client.patch(own_token, headers=user, json={})).json()["default_project_id"] == shared

    for method, path in [("GET", USER_TOKENS), ("POST", USER_TOKENS), ("PATCH", own_token), ("DELETE", own_token)]:
        assert (await client.request(method, path, headers=bearer(raw), json={"name": "Denied"})).status_code == 403

    cleared = await client.patch(own_token, headers=user, json={"default_project_id": None})
    assert cleared.status_code == 200
    assert cleared.json()["default_project_id"] is None
    assert cleared.json()["default_project_name"] is None
    assert (await client.delete(own_token, headers=user)).status_code == 204
    assert (await client.get("/api/v1/auth/me", headers=bearer(raw))).status_code == 401


async def test_user_token_intersects_permissions_per_project(client, projects):
    user, _, owned, shared, private = projects
    token = await client.post(
        USER_TOKENS,
        headers=user,
        json={"name": "Restricted", "permission_overrides": ["project:read", "project:manage"]},
    )
    assert token.status_code == 201
    headers = bearer(token.json()["raw_token"])
    assert (await client.get("/api/v1/auth/me", headers=headers)).status_code == 200
    listed = await client.get("/api/v1/projects", headers=headers)
    assert {row["id"] for row in listed.json()} == {owned, shared}
    assert (await client.get(f"/api/v1/projects/{owned}", headers=headers)).json()["my_permissions"] == [
        "project:manage",
        "project:read",
    ]
    assert (await client.get(f"/api/v1/projects/{shared}", headers=headers)).json()["my_permissions"] == [
        "project:read"
    ]
    denied = await client.get(f"/api/v1/projects/{private}", headers=headers)
    assert denied.status_code == 403
    assert denied.json()["detail"] == "你不是该项目的成员"
    assert (
        await client.post("/api/v1/projects", headers=headers, json={"name": "Denied", "goal": "Denied"})
    ).status_code == 403
    assert (await client.get(USER_TOKENS, headers=user)).json()[0]["last_used_at"] is not None


async def test_empty_user_token_cannot_inherit_human_ownership_privileges(client, projects):
    user, _, owned, _, _ = projects
    project_path = f"/api/v1/projects/{owned}"
    created = await client.post(
        f"{project_path}/tasks",
        headers=user,
        json={"title": "Lease", "goal_alignment": "Test goal", "exclusive_scopes": ["src/**"]},
    )
    assert created.status_code == 201
    task_path = f"{project_path}/tasks/{created.json()['id']}"
    assert (await client.post(f"{task_path}/publish", headers=user)).status_code == 200
    assert (await client.post(f"{task_path}/claim", headers=user)).status_code == 200
    comment = await client.post(
        f"{task_path}/comments", headers=user, json={"content": "Owned comment", "comment_type": "discussion"}
    )
    assert comment.status_code == 201
    project_token = await client.post(f"{project_path}/agent-tokens", headers=user, json={"name": "Legacy"})
    assert project_token.status_code == 201

    issued = await client.post(USER_TOKENS, headers=user, json={"name": "No permissions", "permission_overrides": []})
    assert issued.status_code == 201
    headers = bearer(issued.json()["raw_token"])
    assert (await client.get("/api/v1/auth/me", headers=headers)).status_code == 200
    assert (await client.get("/api/v1/projects", headers=headers)).status_code == 403
    assert (await client.post(f"{task_path}/lease/renew", headers=headers)).status_code == 403
    assert (await client.post(f"{task_path}/lease/release", headers=headers)).status_code == 403
    assert (
        await client.patch(f"{task_path}/comments/{comment.json()['id']}", headers=headers, json={"resolved": True})
    ).status_code == 403
    assert (
        await client.delete(f"{project_path}/agent-tokens/{project_token.json()['id']}", headers=headers)
    ).status_code == 403


async def test_mcp_discovery_switching_and_project_permissions(test_app, client, projects):
    user, _, owned, shared, private = projects
    issued = await client.post(
        USER_TOKENS,
        headers=user,
        json={"name": "MCP", "permission_overrides": ["project:read", "task:publish"]},
    )
    assert issued.status_code == 201
    raw = issued.json()["raw_token"]
    project_token = await client.post(f"/api/v1/projects/{owned}/agent-tokens", headers=user, json={"name": "Legacy"})
    legacy_raw = project_token.json()["raw_token"]

    async def mcp(method, params=None, token=raw):
        response = await client.post(
            "/mcp",
            headers={**bearer(token), "Accept": "application/json, text/event-stream"},
            json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params or {}},
        )
        assert response.status_code == 200, response.text
        return response.json()["result"]

    async def call(name, token=raw, **arguments):
        return await mcp("tools/call", {"name": name, "arguments": arguments}, token)

    async with test_app.state.mcp_server.session_manager.run():
        initial = {tool["name"]: tool["inputSchema"] for tool in (await mcp("tools/list"))["tools"]}
        assert set(initial) == {"list_my_projects", "select_project", "get_project_overview", "publish_task"}
        assert "project_id" in initial["get_project_overview"]["properties"]
        missing = await call("get_project_overview")
        assert missing["isError"]
        assert "select_project" in missing["content"][0]["text"]

        found = (await call("list_my_projects"))["structuredContent"]["result"]
        assert {row["id"]: row["is_default_project"] for row in found} == {owned: False, shared: False}
        assert (await call("select_project", project_id=private))["isError"]
        selected = (await call("select_project", project_id=shared))["structuredContent"]
        assert selected == {
            "project_id": shared,
            "project_name": "Shared",
            "roles": ["contributor"],
            "effective_permissions": ["project:read"],
        }
        assert (await client.get(USER_TOKENS, headers=user)).json()[0]["default_project_id"] == shared
        assert (await call("get_project_overview"))["structuredContent"]["project_id"] == shared
        assert (await call("get_project_overview", project_id=owned))["structuredContent"]["project_id"] == owned
        assert (await call("get_project_overview", project_id=private))["isError"]
        assert (await call("get_task_tree", project_id=owned))["isError"]
        names = {tool["name"] for tool in (await mcp("tools/list"))["tools"]}
        assert names == {"list_my_projects", "select_project", "get_project_overview"}

        legacy_tools = {tool["name"] for tool in (await mcp("tools/list", token=legacy_raw))["tools"]}
        assert "select_project" not in legacy_tools
        assert [
            row["id"] for row in (await call("list_my_projects", token=legacy_raw))["structuredContent"]["result"]
        ] == [owned]
        assert (await call("select_project", token=legacy_raw, project_id=owned))["isError"]
        assert (await call("get_project_overview", token=legacy_raw, project_id=shared))["isError"]


@pytest.mark.parametrize("initial_schema", ["empty", "unversioned_v03", "unversioned_v04"])
async def test_init_db_upgrades_to_head_and_preserves_legacy_records(tmp_path, monkeypatch, initial_schema):
    database_url = f"sqlite+aiosqlite:///{tmp_path / 'migration.db'}"
    monkeypatch.setattr(settings, "database_url", database_url)
    monkeypatch.setattr(settings, "upload_dir", str(tmp_path / "uploads"))
    engine = make_engine(database_url)

    @event.listens_for(engine.sync_engine, "connect")
    def enable_foreign_keys(connection, _):
        cursor = connection.cursor()
        cursor.execute("PRAGMA foreign_keys=ON")
        cursor.close()

    try:
        async with engine.begin() as conn:
            if initial_schema == "unversioned_v03":
                await conn.execute(
                    text("""
                    CREATE TABLE agent_tokens (
                        id VARCHAR(36) PRIMARY KEY, project_id VARCHAR(36) NOT NULL, user_id VARCHAR(36) NOT NULL,
                        name VARCHAR(120) NOT NULL,
                        agent_type VARCHAR(64) NOT NULL, token_prefix VARCHAR(24) NOT NULL, token_hash VARCHAR(128) NOT NULL,
                        permission_overrides JSON, is_revoked BOOLEAN NOT NULL, last_used_at DATETIME,
                        created_at DATETIME NOT NULL,
                        FOREIGN KEY (project_id) REFERENCES projects (id) ON DELETE CASCADE,
                        FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
                    )
                """)
                )
                await conn.execute(text("CREATE INDEX ix_agent_tokens_project_id ON agent_tokens (project_id)"))
            if initial_schema != "empty":
                await conn.run_sync(Base.metadata.create_all)
            if initial_schema == "unversioned_v03":
                await conn.execute(
                    insert(User).values(
                        id="user-1",
                        email="legacy@example.com",
                        display_name="Legacy",
                        password_hash="unused",
                    )
                )
                await conn.execute(
                    insert(Project).values(
                        id="project-1",
                        name="Legacy",
                        goal="Keep existing data",
                        created_by_id="user-1",
                    )
                )
                await conn.execute(
                    text("""
                    INSERT INTO agent_tokens (id, project_id, user_id, name, agent_type, token_prefix, token_hash, is_revoked, created_at)
                    VALUES ('legacy-token', 'project-1', 'user-1', 'Legacy', 'custom', 'acg_test', 'digest', 0, CURRENT_TIMESTAMP)
                """)
                )
                await conn.execute(
                    insert(Task).values(
                        id="task-1",
                        project_id="project-1",
                        title="Existing task",
                        created_by_user_id="user-1",
                        created_by_agent_token_id="legacy-token",
                    )
                )
                await conn.execute(
                    insert(TaskComment).values(
                        id="comment-1",
                        project_id="project-1",
                        task_id="task-1",
                        author_user_id="user-1",
                        author_agent_token_id="legacy-token",
                        comment_type="discussion",
                        content="Existing comment",
                    )
                )

        await init_db(engine)
        await init_db(engine)

        async with engine.connect() as conn:
            assert await conn.scalar(text("SELECT version_num FROM alembic_version")) == "0003_submission_cli_verification"
            columns, foreign_keys, indexes = await conn.run_sync(
                lambda sync: (
                    {col["name"]: col for col in inspect(sync).get_columns("agent_tokens")},
                    inspect(sync).get_foreign_keys("agent_tokens"),
                    inspect(sync).get_indexes("agent_tokens"),
                )
            )
            assert columns["project_id"]["nullable"]
            assert not columns["scope_type"]["nullable"]
            assert any(idx["column_names"] == ["project_id"] for idx in indexes)
            assert {(tuple(fk["constrained_columns"]), fk["options"].get("ondelete")) for fk in foreign_keys} >= {
                (("project_id",), "CASCADE"),
                (("default_project_id",), "SET NULL"),
            }
            if initial_schema == "unversioned_v03":
                legacy = await conn.execute(
                    text("SELECT id, token_hash, scope_type, default_project_id FROM agent_tokens")
                )
                assert legacy.one() == ("legacy-token", "digest", "project", None)
                assert await conn.scalar(text("SELECT author_agent_token_id FROM task_comments")) == "legacy-token"
                assert await conn.scalar(text("SELECT created_by_agent_token_id FROM tasks")) == "legacy-token"
                assert await conn.scalar(text("PRAGMA foreign_keys")) == 1
                assert (
                    await conn.scalar(
                        text(
                            "SELECT count(*) FROM sqlite_master WHERE type = 'trigger' AND name LIKE 'task_comments_%'"
                        )
                    )
                    == 4
                )
    finally:
        await engine.dispose()


async def test_sqlite_clears_deleted_default_project_with_default_settings(tmp_path, monkeypatch):
    database_url = f"sqlite+aiosqlite:///{tmp_path / 'default-project.db'}"
    monkeypatch.setattr(settings, "database_url", database_url)
    monkeypatch.setattr(settings, "upload_dir", str(tmp_path / "uploads"))
    engine = make_engine(database_url)
    try:
        await init_db(engine)
        async with engine.begin() as conn:
            await conn.execute(
                insert(User).values(
                    id="user",
                    email="sqlite@example.com",
                    display_name="User",
                    password_hash="unused",
                )
            )
            await conn.execute(
                insert(Project).values(
                    id="project",
                    name="Default",
                    goal="Test project deletion",
                    created_by_id="user",
                )
            )
            await conn.execute(
                insert(AgentToken).values(
                    id="token",
                    scope_type="user",
                    user_id="user",
                    name="Global",
                    default_project_id="project",
                    token_prefix="acgu_test",
                    token_hash="digest",
                )
            )
            await conn.execute(delete(Project).where(Project.id == "project"))
            assert (await conn.execute(text("SELECT id, default_project_id FROM agent_tokens"))).one() == (
                "token",
                None,
            )
    finally:
        await engine.dispose()
