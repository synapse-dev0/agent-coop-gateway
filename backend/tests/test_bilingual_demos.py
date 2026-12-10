import re

import pytest
import pytest_asyncio

DEMOS = "/api/v1/demos"
PROJECTS = "/api/v1/projects"
HAN = re.compile(r"[\u3400-\u9fff]")


async def get_json(client, url, headers=None):
    response = await client.get(url, headers=headers)
    assert response.status_code == 200, response.text
    return response.json()


@pytest_asyncio.fixture
async def owner_headers(client):
    response = await client.post(
        "/api/v1/auth/register",
        json={"email": "owner@example.com", "display_name": "Demo Owner", "password": "demo-owner-password"},
    )
    assert response.status_code == 201, response.text
    return {"Authorization": f"Bearer {response.json()['access_token']}"}


@pytest.mark.asyncio
async def test_templates_default_to_chinese(client):
    templates = await get_json(client, f"{DEMOS}/templates?lang=zh")
    assert templates == await get_json(client, f"{DEMOS}/templates")
    assert [template["id"] for template in templates] == ["bookstore", "whitepaper"]
    assert templates[0]["title"] == "线上书店 MVP（4人多 Agent 研发协作）"
    assert templates[1]["title"] == "2026 AI 行业年度白皮书（多 Agent 协同撰写）"


@pytest.mark.asyncio
async def test_english_templates_localize_all_copy(client):
    templates = await get_json(client, f"{DEMOS}/templates?lang=en")
    assert [template["id"] for template in templates] == ["bookstore", "whitepaper"]
    assert "Online Bookstore" in templates[0]["title"]
    assert "2026 AI Industry" in templates[1]["title"]
    for template in templates:
        copy = [template["title"], template["category"], template["summary"], *template["highlights"]]
        assert template["highlights"]
        assert all(text.strip() and not HAN.search(text) for text in copy)


@pytest.mark.parametrize(
    ("method", "path", "payload", "location"),
    [
        ("GET", "/templates?lang=fr", None, "query"),
        ("POST", "/seed", {"lang": "fr"}, "body"),
        ("POST", "/quick-login?lang=fr", None, "query"),
    ],
)
@pytest.mark.asyncio
async def test_demo_endpoints_reject_unknown_languages(client, owner_headers, method, path, payload, location):
    response = await client.request(method, f"{DEMOS}{path}", json=payload, headers=owner_headers)
    assert response.status_code == 422, response.text
    assert response.json()["detail"][0]["loc"] == [location, "lang"]
    assert await get_json(client, PROJECTS, owner_headers) == []


@pytest.mark.parametrize(
    ("template", "project_name", "task_title", "contract_slug", "contract_title", "task_count"),
    [
        (
            "bookstore",
            "Online Bookstore MVP (Demo)",
            "Backend Registration and JWT Login",
            "bookstore-api",
            "Books and Orders REST API Contract",
            9,
        ),
        (
            "whitepaper",
            "2026 AI Industry Annual Whitepaper (Doc Demo)",
            "Finalize the Outline and Data Standards",
            "whitepaper-style-guide",
            "Whitepaper Style and Terminology Guide",
            4,
        ),
    ],
)
@pytest.mark.asyncio
async def test_seed_english_project_localizes_persisted_demo(
    client, owner_headers, template, project_name, task_title, contract_slug, contract_title, task_count
):
    response = await client.post(f"{DEMOS}/seed", headers=owner_headers, json={"template": template, "lang": "en"})
    assert response.status_code == 201, response.text
    project = response.json()
    assert project["name"] == project_name
    url = f"{PROJECTS}/{project['id']}"
    tasks = await get_json(client, f"{url}/tasks", owner_headers)
    contracts = await get_json(client, f"{url}/contracts", owner_headers)
    submissions = await get_json(client, f"{url}/submissions", owner_headers)
    logs = await get_json(client, f"{url}/audit-logs", owner_headers)
    assert len(tasks) == task_count
    assert any(task["title"] == task_title for task in tasks)
    assert any(contract["slug"] == contract_slug and contract["title"] == contract_title for contract in contracts)
    assert any(
        submission["status"] == "pending_review" and submission["deliverable_markdown"] for submission in submissions
    )
    assert any(log["action"] == "submission.created" for log in logs)
    assert any(task["acceptance_criteria"] for task in tasks)
    for records in (project, tasks, contracts, submissions, logs):
        assert not HAN.search(str(records))

    if template == "bookstore":
        conflicts = await get_json(client, f"{url}/conflicts", owner_headers)
        assert conflicts[0]["conflict_type"] == "out_of_bounds_change"
        assert not HAN.search(conflicts[0]["message"])
        api_contract = next(contract for contract in contracts if contract["slug"] == contract_slug)
        revisions = await get_json(client, f"{url}/contracts/{api_contract['id']}/revisions", owner_headers)
        assert [revision["version"] for revision in revisions] == [2, 1]
        assert not HAN.search(str(revisions))
        draft = next(task for task in tasks if task["status"] == "draft")
        blocked = await client.post(f"{url}/tasks/{draft['id']}/publish", headers=owner_headers)
        assert blocked.status_code == 409, blocked.text
        assert blocked.json()["detail"]["conflicts"][0]["conflict_type"] == "scope_overlap"


@pytest.mark.parametrize(
    ("template", "title"),
    [
        ("bookstore", "线上书店 MVP（Demo 演示项目）"),
        ("whitepaper", "2026 AI 行业年度白皮书（通用文档协作 Demo）"),
    ],
)
@pytest.mark.asyncio
async def test_seed_accepts_explicit_chinese_and_keeps_default(client, owner_headers, template, title):
    for language in ({}, {"lang": "zh"}):
        response = await client.post(f"{DEMOS}/seed", headers=owner_headers, json={"template": template, **language})
        assert response.status_code == 201, response.text
        assert response.json()["name"] == title
        assert HAN.search(response.json()["goal"])


@pytest.mark.parametrize(
    ("first_query", "title"),
    [
        ("", "线上书店 MVP（Demo 演示项目）"),
        ("?lang=zh", "线上书店 MVP（Demo 演示项目）"),
        ("?lang=en", "Online Bookstore MVP (Demo)"),
    ],
)
@pytest.mark.asyncio
async def test_quick_login_localizes_first_project_and_reuses_it(client, first_query, title):
    response = await client.post(f"{DEMOS}/quick-login{first_query}")
    assert response.status_code == 200, response.text
    login = response.json()
    assert login["user"]["email"] == "demo@coop.local"
    headers = {"Authorization": f"Bearer {login['access_token']}"}
    projects = await get_json(client, PROJECTS, headers)
    assert [project["name"] for project in projects] == [title]

    other_lang = "zh" if first_query == "?lang=en" else "en"
    again = await client.post(f"{DEMOS}/quick-login?lang={other_lang}")
    assert again.status_code == 200, again.text
    assert again.json()["user"]["id"] == login["user"]["id"]
    assert await get_json(client, PROJECTS, headers) == projects
