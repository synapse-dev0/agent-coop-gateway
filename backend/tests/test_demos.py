import pytest


@pytest.mark.asyncio
async def test_demo_quick_login_and_both_templates(client):
    # 1. One-click demo quick-login auto-creates demo user and seeds Bookstore demo
    login_resp = await client.post("/api/v1/demos/quick-login")
    assert login_resp.status_code == 200, login_resp.text
    token = login_resp.json()["access_token"]
    headers = {"Authorization": f"Bearer {token}"}

    projects = (await client.get("/api/v1/projects", headers=headers)).json()
    assert len(projects) == 1
    bookstore_id = projects[0]["id"]

    # 2. Verify Bookstore demo contains intentional conflict draft -> publishing triggers 409 HARD BLOCK!
    tasks = (await client.get(f"/api/v1/projects/{bookstore_id}/tasks", headers=headers)).json()
    conflict_draft = next(t for t in tasks if "冲突演示草稿" in t["title"])
    pub_resp = await client.post(
        f"/api/v1/projects/{bookstore_id}/tasks/{conflict_draft['id']}/publish",
        headers=headers,
    )
    assert pub_resp.status_code == 409
    assert pub_resp.json()["detail"]["conflicts"][0]["conflict_type"] == "scope_overlap"

    # 3. Verify Bookstore demo contains an out-of-bounds blocked submission that PM can waive!
    subs = (await client.get(f"/api/v1/projects/{bookstore_id}/submissions", headers=headers)).json()
    oob_sub = next(s for s in subs if s["status"] == "scope_blocked")
    waive_resp = await client.post(
        f"/api/v1/projects/{bookstore_id}/submissions/{oob_sub['id']}/waive-scope",
        headers=headers,
        json={"reason": "Demo 演示：确认配置项变更安全，特批放行"},
    )
    assert waive_resp.status_code == 200
    assert waive_resp.json()["status"] == "pending_review"

    # 4. Seed second template: Whitepaper general collaboration demo
    wp_resp = await client.post(
        "/api/v1/demos/seed",
        headers=headers,
        json={"template": "whitepaper"},
    )
    assert wp_resp.status_code == 201, wp_resp.text
    wp_id = wp_resp.json()["id"]
    wp_tasks = (await client.get(f"/api/v1/projects/{wp_id}/tasks", headers=headers)).json()
    assert len(wp_tasks) == 4
    assert any("doc:chapter-1-market" in t["exclusive_scopes"] for t in wp_tasks)


@pytest.mark.asyncio
async def test_demo_disabled_guard(client, monkeypatch):
    from app.config import settings

    monkeypatch.setattr(settings, "enable_demo", False)
    status_resp = await client.get("/api/v1/demos/status")
    assert status_resp.status_code == 200
    assert status_resp.json() == {"enabled": False}

    blocked = await client.post("/api/v1/demos/quick-login")
    assert blocked.status_code == 403
