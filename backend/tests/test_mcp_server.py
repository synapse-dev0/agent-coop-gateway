import pytest


async def _mcp_call(client, token: str, method: str, params: dict | None = None, req_id: int = 1):
    headers = {
        "Authorization": f"Bearer {token}",
        "Content-Type": "application/json",
        "Accept": "application/json, text/event-stream",
    }
    payload = {"jsonrpc": "2.0", "id": req_id, "method": method, "params": params or {}}
    return await client.post("/mcp", headers=headers, json=payload)


@pytest.mark.asyncio
async def test_mcp_streamable_http_role_filtering_and_tool_calls(test_app, client):
    async with test_app.state.mcp_server.session_manager.run():
        await _run_mcp_assertions(client)


async def _run_mcp_assertions(client):
    # Setup owner/PM + contributor
    pm = (
        await client.post(
            "/api/v1/auth/register",
            json={"email": "mcp_pm@example.com", "display_name": "PM", "password": "secret123"},
        )
    ).json()
    dev = (
        await client.post(
            "/api/v1/auth/register",
            json={"email": "mcp_dev@example.com", "display_name": "Dev", "password": "secret123"},
        )
    ).json()

    proj = (
        await client.post(
            "/api/v1/projects",
            headers={"Authorization": f"Bearer {pm['access_token']}"},
            json={"name": "MCP测试项目", "goal": "验证异构 Agent 通过 MCP 协作"},
        )
    ).json()
    project_id = proj["id"]

    inv = (
        await client.post(
            f"/api/v1/projects/{project_id}/invitations",
            headers={"Authorization": f"Bearer {pm['access_token']}"},
            json={"default_roles": ["contributor"]},
        )
    ).json()
    await client.post(
        f"/api/v1/invitations/{inv['code']}/accept",
        headers={"Authorization": f"Bearer {dev['access_token']}"},
    )

    pm_tok = (
        await client.post(
            f"/api/v1/projects/{project_id}/agent-tokens",
            headers={"Authorization": f"Bearer {pm['access_token']}"},
            json={"name": "PM-Claude", "agent_type": "claude-code"},
        )
    ).json()["raw_token"]

    dev_tok = (
        await client.post(
            f"/api/v1/projects/{project_id}/agent-tokens",
            headers={"Authorization": f"Bearer {dev['access_token']}"},
            json={"name": "Dev-Cursor", "agent_type": "cursor"},
        )
    ).json()["raw_token"]

    # 1. PM lists tools via MCP -> sees publish_task & waive_submission_scope
    pm_tools_resp = await _mcp_call(client, pm_tok, "tools/list")
    assert pm_tools_resp.status_code == 200, pm_tools_resp.text
    pm_tool_names = {t["name"] for t in pm_tools_resp.json()["result"]["tools"]}
    assert "publish_task" in pm_tool_names
    assert "waive_submission_scope" in pm_tool_names
    assert "create_task" in pm_tool_names

    # 2. Contributor lists tools via MCP -> sees claim_task/submit_deliverable, does NOT see publish_task/review_task!
    dev_tools_resp = await _mcp_call(client, dev_tok, "tools/list")
    assert dev_tools_resp.status_code == 200, dev_tools_resp.text
    dev_tool_names = {t["name"] for t in dev_tools_resp.json()["result"]["tools"]}
    assert "claim_task" in dev_tool_names
    assert "submit_deliverable" in dev_tool_names
    assert "publish_task" not in dev_tool_names
    assert "review_task" not in dev_tool_names

    # 3. PM Agent creates & publishes a task purely through MCP tools!
    create_resp = await _mcp_call(
        client,
        pm_tok,
        "tools/call",
        {
            "name": "create_task",
            "arguments": {
                "title": "开发首页组件",
                "goal_alignment": "提供用户进入系统的主界面",
                "exclusive_scopes": ["frontend/home/**"],
            },
        },
        req_id=2,
    )
    assert create_resp.status_code == 200, create_resp.text
    created_data = create_resp.json()["result"]["structuredContent"]
    task_id = created_data["id"]

    pub_resp = await _mcp_call(
        client,
        pm_tok,
        "tools/call",
        {"name": "publish_task", "arguments": {"task_id": task_id}},
        req_id=3,
    )
    assert pub_resp.status_code == 200
    assert pub_resp.json()["result"]["structuredContent"]["status"] == "ready"

    # 4. Contributor Agent claims & submits purely through MCP tools!
    claim_resp = await _mcp_call(
        client,
        dev_tok,
        "tools/call",
        {"name": "claim_task", "arguments": {"task_id": task_id}},
        req_id=4,
    )
    assert claim_resp.status_code == 200
    assert claim_resp.json()["result"]["structuredContent"]["status"] == "in_progress"

    sub_resp = await _mcp_call(
        client,
        dev_tok,
        "tools/call",
        {
            "name": "submit_deliverable",
            "arguments": {
                "task_id": task_id,
                "summary": "首页组件已完成",
                "changed_scopes": ["frontend/home/index.tsx"],
            },
        },
        req_id=5,
    )
    assert sub_resp.status_code == 200
    assert sub_resp.json()["result"]["structuredContent"]["status"] == "pending_review"
