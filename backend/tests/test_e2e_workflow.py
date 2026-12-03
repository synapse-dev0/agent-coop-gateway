import pytest


async def _register(client, email: str, name: str, password: str = "secret123"):
    r = await client.post("/api/v1/auth/register", json={"email": email, "display_name": name, "password": password})
    assert r.status_code == 201, r.text
    return r.json()


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


@pytest.mark.asyncio
async def test_full_four_person_coop_workflow(client):
    # 1. Register 4 users: Zhangsan (Owner/PM), Lisi (Backend), Wangwu (Frontend), Zhaoliu (Reviewer)
    pm = await _register(client, "pm@example.com", "张三")
    dev_be = await _register(client, "be@example.com", "李四")
    dev_fe = await _register(client, "fe@example.com", "王五")
    reviewer = await _register(client, "qa@example.com", "赵六")

    # 2. Create project with North Star goal & constraints
    proj_resp = await client.post(
        "/api/v1/projects",
        headers=_auth(pm["access_token"]),
        json={
            "name": "线上书店平台",
            "description": "4人多Agent协作研发",
            "goal": "上线可浏览图书、下单支付并支持后台管理的线上书店 MVP",
            "success_criteria": "前后端联调通过且核心自动化测试 100% 通过",
            "constraints": ["所有接口返回统一 JSON 格式", "严禁擅自修改共享契约文件"],
            "settings": {
                "require_human_task_publish": False,
                "require_human_acceptance": True,
                "lease_timeout_minutes": 60,
                "lease_auto_release": False,
            },
        },
    )
    assert proj_resp.status_code == 201, proj_resp.text
    project_id = proj_resp.json()["id"]

    # 3. Create invitations and onboard members with distinct roles
    inv_dev = (
        await client.post(
            f"/api/v1/projects/{project_id}/invitations",
            headers=_auth(pm["access_token"]),
            json={"default_roles": ["contributor"], "max_uses": 5},
        )
    ).json()
    inv_rev = (
        await client.post(
            f"/api/v1/projects/{project_id}/invitations",
            headers=_auth(pm["access_token"]),
            json={"default_roles": ["reviewer"], "max_uses": 2},
        )
    ).json()

    assert (
        await client.post(f"/api/v1/invitations/{inv_dev['code']}/accept", headers=_auth(dev_be["access_token"]))
    ).status_code == 200
    assert (
        await client.post(f"/api/v1/invitations/{inv_dev['code']}/accept", headers=_auth(dev_fe["access_token"]))
    ).status_code == 200
    assert (
        await client.post(f"/api/v1/invitations/{inv_rev['code']}/accept", headers=_auth(reviewer["access_token"]))
    ).status_code == 200

    # 4. Publish shared read-only Contract (interface blueprint)
    contract_resp = await client.post(
        f"/api/v1/projects/{project_id}/contracts",
        headers=_auth(pm["access_token"]),
        json={
            "title": "图书与订单 API 契约",
            "slug": "bookstore-api",
            "summary": "前后端统一接口规范",
            "content": "GET /books -> [{id, title, price}]",
        },
    )
    assert contract_resp.status_code == 201

    # 5. Issue Agent Tokens (including a narrowed read-only token!)
    be_agent = (
        await client.post(
            f"/api/v1/projects/{project_id}/agent-tokens",
            headers=_auth(dev_be["access_token"]),
            json={"name": "李四-Antigravity", "agent_type": "antigravity"},
        )
    ).json()
    assert be_agent["raw_token"].startswith("acg_")

    rev_agent = (
        await client.post(
            f"/api/v1/projects/{project_id}/agent-tokens",
            headers=_auth(reviewer["access_token"]),
            json={"name": "赵六-QA-Bot", "agent_type": "custom"},
        )
    ).json()

    readonly_agent = (
        await client.post(
            f"/api/v1/projects/{project_id}/agent-tokens",
            headers=_auth(pm["access_token"]),
            json={
                "name": "只读观察助手",
                "agent_type": "custom",
                "permission_overrides": ["project:read", "task:read"],
            },
        )
    ).json()
    # Narrowed token cannot create tasks even though owner has full permissions!
    denied = await client.post(
        f"/api/v1/projects/{project_id}/tasks",
        headers=_auth(readonly_agent["raw_token"]),
        json={"title": "越权任务", "goal_alignment": "test"},
    )
    assert denied.status_code == 403

    # 6. Create parent task & split into nested subtasks
    parent = (
        await client.post(
            f"/api/v1/projects/{project_id}/tasks",
            headers=_auth(pm["access_token"]),
            json={
                "title": "用户认证模块",
                "goal_alignment": "为线上书店提供账号注册与登录基础能力",
                "exclusive_scopes": ["backend/auth/**", "frontend/auth/**"],
            },
        )
    ).json()

    # Subtask violating parent scope is blocked immediately!
    bad_sub = await client.post(
        f"/api/v1/projects/{project_id}/tasks",
        headers=_auth(pm["access_token"]),
        json={
            "parent_id": parent["id"],
            "title": "越界子任务",
            "exclusive_scopes": ["backend/billing/**"],
        },
    )
    assert bad_sub.status_code == 409

    # Split into 2 subtasks that intentionally overlap in scope first
    split_resp = await client.post(
        f"/api/v1/projects/{project_id}/tasks/{parent['id']}/split",
        headers=_auth(pm["access_token"]),
        json={
            "subtasks": [
                {
                    "title": "后端登录接口",
                    "exclusive_scopes": ["backend/auth/**"],
                    "acceptance_criteria": [
                        {"id": "c1", "type": "automated_evidence", "description": "单元测试通过", "required": True}
                    ],
                },
                {
                    "title": "后端JWT中间件（领地故意重叠）",
                    "exclusive_scopes": ["backend/auth/jwt.py"],
                    "acceptance_criteria": [
                        {"id": "c2", "type": "review_checklist", "description": "代码审阅通过", "required": True}
                    ],
                },
            ]
        },
    )
    assert split_resp.status_code == 201
    t_login, t_jwt = split_resp.json()

    # 7. Publish parent -> HARD BLOCKED due to overlapping parallel sibling scopes!
    pub_blocked = await client.post(
        f"/api/v1/projects/{project_id}/tasks/{parent['id']}/publish",
        headers=_auth(pm["access_token"]),
    )
    assert pub_blocked.status_code == 409
    assert pub_blocked.json()["detail"]["conflicts"][0]["conflict_type"] == "scope_overlap"

    # Resolve conflict by adding dependency: t_jwt depends on t_login
    dep_resp = await client.put(
        f"/api/v1/projects/{project_id}/tasks/{t_jwt['id']}/dependencies",
        headers=_auth(pm["access_token"]),
        json={"depends_on_task_ids": [t_login["id"]]},
    )
    assert dep_resp.status_code == 200

    # Now publishing succeeds! t_login -> ready, t_jwt -> blocked
    pub_ok = await client.post(
        f"/api/v1/projects/{project_id}/tasks/{parent['id']}/publish",
        headers=_auth(pm["access_token"]),
    )
    assert pub_ok.status_code == 200
    tasks_after_pub = {
        t["id"]: t
        for t in (
            await client.get(f"/api/v1/projects/{project_id}/tasks", headers=_auth(pm["access_token"]))
        ).json()
    }
    assert tasks_after_pub[t_login["id"]]["status"] == "ready"
    assert tasks_after_pub[t_jwt["id"]]["status"] == "blocked"

    # 8. Lisi's Agent claims t_login
    claim_resp = await client.post(
        f"/api/v1/projects/{project_id}/tasks/{t_login['id']}/claim",
        headers=_auth(be_agent["raw_token"]),
    )
    assert claim_resp.status_code == 200
    assert claim_resp.json()["status"] == "in_progress"

    # 9. Lisi's Agent submits deliverable with an OUT-OF-BOUNDS file -> blocked!
    sub_oob = await client.post(
        f"/api/v1/projects/{project_id}/tasks/{t_login['id']}/submissions",
        headers=_auth(be_agent["raw_token"]),
        json={
            "summary": "实现登录接口并顺手改了全局配置",
            "git_branch": "feat/login",
            "changed_scopes": ["backend/auth/login.py", "backend/config.py"],
            "evidence_items": [{"criteria_id": "c1", "note": "pytest 12 passed"}],
        },
    )
    assert sub_oob.status_code == 201
    sub_data = sub_oob.json()
    assert sub_data["status"] == "scope_blocked"
    assert sub_data["out_of_bounds_scopes"] == ["backend/config.py"]

    # 10. PM explicitly waives out-of-bounds change -> enters in_review!
    waive_resp = await client.post(
        f"/api/v1/projects/{project_id}/submissions/{sub_data['id']}/waive-scope",
        headers=_auth(pm["access_token"]),
        json={"reason": "新增 JWT_SECRET 配置项确属必要，已复核无冲突"},
    )
    assert waive_resp.status_code == 200
    assert waive_resp.json()["status"] == "pending_review"

    # 11. Reviewer's Agent tries to approve -> because require_human_acceptance=True, records pre_approve!
    pre_rev = await client.post(
        f"/api/v1/projects/{project_id}/tasks/{t_login['id']}/reviews",
        headers=_auth(rev_agent["raw_token"]),
        json={
            "decision": "approve",
            "comment": "自动化证据已核验，建议人类终审通过",
            "checklist_results": [{"criteria_id": "c1", "passed": True, "note": "OK"}],
        },
    )
    assert pre_rev.status_code == 201
    assert pre_rev.json()["decision"] == "pre_approve"

    # Human reviewer approves -> t_login becomes DONE, t_jwt automatically unlocks to READY!
    final_rev = await client.post(
        f"/api/v1/projects/{project_id}/tasks/{t_login['id']}/reviews",
        headers=_auth(reviewer["access_token"]),
        json={
            "decision": "approve",
            "comment": "确认通过",
            "checklist_results": [{"criteria_id": "c1", "passed": True, "note": "Verified"}],
        },
    )
    assert final_rev.status_code == 201
    assert final_rev.json()["decision"] == "approve"

    t_jwt_now = (
        await client.get(f"/api/v1/projects/{project_id}/tasks/{t_jwt['id']}", headers=_auth(pm["access_token"]))
    ).json()
    assert t_jwt_now["status"] == "ready"

    # 12. Complete t_jwt -> Parent task automatically completes!
    assert (
        await client.post(f"/api/v1/projects/{project_id}/tasks/{t_jwt['id']}/claim", headers=_auth(be_agent["raw_token"]))
    ).status_code == 200
    assert (
        await client.post(
            f"/api/v1/projects/{project_id}/tasks/{t_jwt['id']}/submissions",
            headers=_auth(be_agent["raw_token"]),
            json={"summary": "完成 JWT 中间件", "changed_scopes": ["backend/auth/jwt.py"]},
        )
    ).json()["status"] == "pending_review"
    assert (
        await client.post(
            f"/api/v1/projects/{project_id}/tasks/{t_jwt['id']}/reviews",
            headers=_auth(reviewer["access_token"]),
            json={
                "decision": "approve",
                "comment": "完美",
                "checklist_results": [{"criteria_id": "c2", "passed": True, "note": "LGTM"}],
            },
        )
    ).status_code == 201

    parent_now = (
        await client.get(f"/api/v1/projects/{project_id}/tasks/{parent['id']}", headers=_auth(pm["access_token"]))
    ).json()
    assert parent_now["status"] == "done"

    overview = (
        await client.get(f"/api/v1/projects/{project_id}/overview", headers=_auth(pm["access_token"]))
    ).json()
    assert overview["stats"]["completion_percent"] == 100.0

    # Verify audit trail captured both human and named agent actors
    logs = (
        await client.get(f"/api/v1/projects/{project_id}/audit-logs", headers=_auth(pm["access_token"]))
    ).json()
    agent_actions = [log for log in logs if log["actor_agent_name"] == "李四-Antigravity"]
    assert len(agent_actions) >= 2
