from datetime import UTC, datetime
from uuid import UUID, uuid4

import pytest
import pytest_asyncio
from sqlalchemy import delete
from sqlalchemy.exc import IntegrityError

import app.database as database_mod
from app.domain.events import event_broker
from app.models import AgentToken, Project, TaskComment


def auth(token):
    return {"Authorization": f"Bearer {token}"}


async def post(client, path, *, headers=None, **body):
    response = await client.post(path, headers=headers, json=body)
    assert response.is_success, response.text
    return response.json()


async def register(client, name):
    return await post(
        client, "/api/v1/auth/register", email=f"{name.lower()}@example.com", display_name=name, password="secret123"
    )


async def create_project(client, headers):
    return await post(client, "/api/v1/projects", headers=headers, name="Comments", goal="Discuss tasks")


@pytest_asyncio.fixture
async def context(client):
    owner = await register(client, "Owner")
    member = await register(client, "Member")
    owner_auth = auth(owner["access_token"])
    member_auth = auth(member["access_token"])
    project = await create_project(client, owner_auth)
    project_path = f"/api/v1/projects/{project['id']}"
    invitation = await post(
        client, f"{project_path}/invitations", headers=owner_auth, default_roles=["contributor"]
    )
    await post(client, f"/api/v1/invitations/{invitation['code']}/accept", headers=member_auth)
    task = await post(client, f"{project_path}/tasks", headers=owner_auth, title="Discuss API response")
    return project_path, task["id"], owner_auth, member_auth, member["user"]["id"]


def check_creation_event(event, comment):
    assert event["event"] == "task.comment_created"
    assert event["project_id"] == comment["project_id"]
    assert event["data"] == {
        "task_id": comment["task_id"],
        "comment_id": comment["id"],
        "comment_type": comment["comment_type"],
    }


async def test_rest_lists_comments_in_creation_order_and_emits_audited_event(client, context):
    project_path, task_id, owner, member, member_id = context
    project_id = project_path.rsplit("/", 1)[1]
    path = f"{project_path}/tasks/{task_id}/comments"
    empty = await client.get(path, headers=member)
    assert empty.status_code == 200
    assert empty.json() == []

    queue = event_broker.subscribe(project_id)
    try:
        response = await client.post(
            path, headers=member, json={"content": "请补充 total 字段", "comment_type": "contract_change_request"}
        )
        assert response.status_code == 201, response.text
        created = response.json()
        assert str(UUID(created["id"])) == created["id"]
        assert datetime.fromisoformat(created["created_at"]).tzinfo == UTC
        assert created == {
            "id": created["id"],
            "project_id": project_id,
            "task_id": task_id,
            "author_user_id": member_id,
            "author_user_name": "Member",
            "author_agent_token_id": None,
            "author_agent_name": None,
            "comment_type": "contract_change_request",
            "content": "请补充 total 字段",
            "resolved": False,
            "created_at": created["created_at"],
        }
        check_creation_event(queue.get_nowait(), created)
        assert queue.empty()
    finally:
        event_broker.unsubscribe(project_id, queue)

    logs = await client.get(f"{project_path}/audit-logs", headers=owner)
    assert logs.status_code == 200
    audit = next(log for log in logs.json() if log["resource_id"] == created["id"])
    assert audit["action"] == "task.comment_created"
    assert audit["resource_type"] == "task_comment"
    assert audit["actor_user_id"] == member_id

    second = await post(client, path, headers=owner, content="需要客户端确认", comment_type="blocker")
    listed = await client.get(path, headers=owner)
    assert listed.status_code == 200
    assert listed.json() == [created, second]


@pytest.mark.parametrize(
    "payload",
    [
        {"comment_type": "discussion"},
        {"content": "", "comment_type": "discussion"},
        {"content": " \t\n", "comment_type": "discussion"},
        {"content": "ok", "comment_type": "unknown"},
        {"content": "abc\0def", "comment_type": "discussion"},
    ],
)
async def test_rest_rejects_invalid_comment(client, context, payload):
    project_path, task_id, _, member, _ = context
    path = f"{project_path}/tasks/{task_id}/comments"
    response = await client.post(path, headers=member, json=payload)
    assert response.status_code == 422
    assert (await client.get(path, headers=member)).json() == []


async def test_rest_update_allows_author_and_manager(client, context):
    project_path, task_id, owner, member, _ = context
    path = f"{project_path}/tasks/{task_id}/comments"
    owner_comment = await post(client, path, headers=owner, content="Owner note", comment_type="discussion")
    member_comment = await post(client, path, headers=member, content="Member note", comment_type="blocker")
    owner_comment_path = f"{path}/{owner_comment['id']}"
    member_comment_path = f"{path}/{member_comment['id']}"

    forbidden = await client.patch(owner_comment_path, headers=member, json={"resolved": True})
    assert forbidden.status_code == 403
    invalid = await client.patch(member_comment_path, headers=member, json={"resolved": "yes"})
    assert invalid.status_code == 422
    resolved = await client.patch(member_comment_path, headers=member, json={"resolved": True})
    assert resolved.status_code == 200
    assert resolved.json() == {**member_comment, "resolved": True}
    reopened = await client.patch(member_comment_path, headers=owner, json={"resolved": False})
    assert reopened.status_code == 200
    assert reopened.json() == member_comment
    assert (await client.get(path, headers=member)).json() == [owner_comment, member_comment]


async def test_rest_checks_project_task_and_comment_scope(client, context):
    project_path, task_id, owner, _, _ = context
    comments = f"{project_path}/tasks/{task_id}/comments"
    comment = await post(client, comments, headers=owner, content="Scoped", comment_type="discussion")
    other = await create_project(client, owner)
    other_comments = f"/api/v1/projects/{other['id']}/tasks/{task_id}/comments"
    same_project_task = await post(client, f"{project_path}/tasks", headers=owner, title="Another task")

    assert (await client.get(other_comments, headers=owner)).status_code == 404
    post_response = await client.post(
        other_comments, headers=owner, json={"content": "Wrong project", "comment_type": "discussion"}
    )
    assert post_response.status_code == 404
    for path in (
        f"{other_comments}/{comment['id']}",
        f"{project_path}/tasks/{same_project_task['id']}/comments/{comment['id']}",
        f"{comments}/{uuid4()}",
    ):
        assert (await client.patch(path, headers=owner, json={"resolved": True})).status_code == 404


@pytest.mark.parametrize("delete_parent", ["task", "project"])
async def test_reference_deletions_apply_to_comments_on_sqlite(client, context, delete_parent):
    project_path, task_id, owner, member, _ = context
    project_id = project_path.rsplit("/", 1)[1]
    task_path = f"{project_path}/tasks/{task_id}"
    token = await post(client, f"{project_path}/agent-tokens", headers=member, name="Disposable agent")
    path = f"{task_path}/comments"
    comment = await post(client, path, headers=auth(token["raw_token"]), content="Note", comment_type="discussion")

    async with database_mod.async_session_factory() as db:
        await db.execute(delete(AgentToken).where(AgentToken.id == token["id"]))
        await db.commit()

    listed = await client.get(path, headers=owner)
    assert listed.status_code == 200
    assert listed.json() == [{**comment, "author_agent_token_id": None, "author_agent_name": None}]

    if delete_parent == "task":
        assert (await client.delete(task_path, headers=owner)).status_code == 204
    else:
        async with database_mod.async_session_factory() as db:
            await db.execute(delete(Project).where(Project.id == project_id))
            await db.commit()

    async with database_mod.async_session_factory() as db:
        assert await db.get(TaskComment, comment["id"]) is None


async def test_sqlite_rejects_insert_after_task_deletion(client, context):
    project_path, task_id, owner, _, member_id = context
    assert (await client.delete(f"{project_path}/tasks/{task_id}", headers=owner)).status_code == 204
    async with database_mod.async_session_factory() as db:
        db.add(
            TaskComment(
                project_id=project_path.rsplit("/", 1)[1],
                task_id=task_id,
                author_user_id=member_id,
                content="Concurrent note",
                comment_type="discussion",
            )
        )
        with pytest.raises(IntegrityError):
            await db.flush()


async def mcp(client, token, method, **params):
    response = await client.post(
        "/mcp",
        headers={**auth(token), "Accept": "application/json, text/event-stream"},
        json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params},
    )
    assert response.status_code == 200, response.text
    return response.json()["result"]


async def test_mcp_comments_round_trip_to_rest_and_emit_event(client, test_app, context):
    project_path, task_id, owner, member, member_id = context
    token = await post(
        client, f"{project_path}/agent-tokens", headers=member, name="Member agent", permission_overrides=["task:read"]
    )
    project_id = project_path.rsplit("/", 1)[1]
    queue = event_broker.subscribe(project_id)
    try:
        async with test_app.state.mcp_server.session_manager.run():
            tools = await mcp(client, token["raw_token"], "tools/list")
            assert {"list_task_comments", "add_task_comment"} <= {tool["name"] for tool in tools["tools"]}
            result = await mcp(
                client,
                token["raw_token"],
                "tools/call",
                name="add_task_comment",
                arguments={"task_id": task_id, "content": "MCP note"},
            )
            assert not result.get("isError"), result
            created = result["structuredContent"]
            assert created["comment_type"] == "discussion"
            assert created["author_user_id"] == member_id
            assert created["author_user_name"] == "Member"
            assert created["author_agent_token_id"] == token["id"]
            assert created["author_agent_name"] == "Member agent"
            check_creation_event(queue.get_nowait(), created)

            path = f"{project_path}/tasks/{task_id}/comments"
            listed = await client.get(path, headers=owner)
            assert listed.status_code == 200
            assert listed.json() == [created]
            updated = await client.patch(f"{path}/{created['id']}", headers=member, json={"resolved": True})
            assert updated.status_code == 200
            result = await mcp(
                client, token["raw_token"], "tools/call", name="list_task_comments", arguments={"task_id": task_id}
            )
            assert result["structuredContent"] == {"result": [{**created, "resolved": True}]}

            for invalid in ({"content": " "}, {"content": "Valid text", "comment_type": "unknown"}):
                result = await mcp(
                    client, token["raw_token"], "tools/call", name="add_task_comment",
                    arguments={"task_id": task_id, **invalid},
                )
                assert result.get("isError"), result
    finally:
        event_broker.unsubscribe(project_id, queue)


async def test_tokens_without_task_read_cannot_list_or_create_comments(client, test_app, context):
    project_path, task_id, owner, member, _ = context
    token = await post(
        client, f"{project_path}/agent-tokens", headers=member, name="No task read", permission_overrides=[]
    )
    path = f"{project_path}/tasks/{task_id}/comments"
    restricted = auth(token["raw_token"])
    assert (await client.get(path, headers=restricted)).status_code == 403
    response = await client.post(path, headers=restricted, json={"content": "Denied", "comment_type": "discussion"})
    assert response.status_code == 403

    async with test_app.state.mcp_server.session_manager.run():
        tools = await mcp(client, token["raw_token"], "tools/list")
        assert {"list_task_comments", "add_task_comment"}.isdisjoint(tool["name"] for tool in tools["tools"])
        for name, arguments in (
            ("list_task_comments", {"task_id": task_id}),
            ("add_task_comment", {"task_id": task_id, "content": "Denied"}),
        ):
            result = await mcp(client, token["raw_token"], "tools/call", name=name, arguments=arguments)
            assert result.get("isError"), result

    assert (await client.get(path, headers=owner)).json() == []
