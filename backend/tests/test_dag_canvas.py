import pytest_asyncio

import app.database as database_mod
from app.models import ConflictRecord, Task, TaskDependency


def auth(token):
    return {"Authorization": f"Bearer {token}"}


async def post(client, path, *, headers=None, **payload):
    response = await client.post(path, headers=headers, json=payload)
    assert response.is_success, response.text
    return response.json()


@pytest_asyncio.fixture
async def project(client):
    owner = await post(
        client, "/api/v1/auth/register", email="dag@example.com", display_name="Graph Owner", password="secret123"
    )
    headers = auth(owner["access_token"])
    project = await post(client, "/api/v1/projects", headers=headers, name="DAG", goal="Show task dependencies")
    return f"/api/v1/projects/{project['id']}", headers, owner["user"]["id"]


async def seed_graph(project, tasks, dependencies=(), conflicts=()):
    project_path, _, user_id = project
    project_id = project_path.rsplit("/", 1)[1]
    async with database_mod.async_session_factory() as db:
        db.add_all(
            Task(project_id=project_id, created_by_user_id=user_id, title=task_id, id=task_id, **fields)
            for task_id, fields in tasks
        )
        await db.flush()
        db.add_all(
            TaskDependency(project_id=project_id, depends_on_task_id=source, task_id=target)
            for source, target in dependencies
        )
        db.add_all(ConflictRecord(project_id=project_id, message="Test conflict", **fields) for fields in conflicts)
        await db.commit()


async def get_dag(client, project_path, headers, params=None):
    response = await client.get(f"{project_path}/tasks/dag", headers=headers, params=params)
    assert response.status_code == 200, response.text
    return response.json()


async def test_dag_route_precedes_task_detail_and_returns_empty_graph(client, project):
    path, headers, _ = project
    assert await get_dag(client, path, headers) == {
        "nodes": [],
        "edges": [],
        "summary": {
            "total_nodes": 0,
            "leaf_nodes": 0,
            "dependency_edges": 0,
            "conflict_edges": 0,
            "max_layer": 0,
            "has_cycle": False,
            "critical_path_task_ids": [],
        },
    }
    task = await post(client, f"{path}/tasks", headers=headers, title="Regular task")
    detail = await client.get(f"{path}/tasks/{task['id']}", headers=headers)
    assert detail.status_code == 200
    assert detail.json()["title"] == "Regular task"


async def test_topological_layers_lanes_and_tied_critical_path_are_deterministic(client, project):
    path, headers, user_id = project
    await seed_graph(
        project,
        [
            ("z", {"status": "ready"}),
            ("g", {"status": "blocked"}),
            ("a", {"status": "done"}),
            ("y", {"status": "ready"}),
            ("c", {"status": "in_progress", "claimed_by_user_id": user_id}),
            ("b", {"status": "ready", "parent_id": "g", "priority": "high", "exclusive_scopes": ["src/b"]}),
        ],
        [("y", "z"), ("a", "y"), ("a", "b"), ("b", "c")],
    )
    graph = await get_dag(client, path, headers)
    assert graph == await get_dag(client, path, headers)

    nodes = {node["id"]: node for node in graph["nodes"]}
    assert {key: (node["layer"], node["lane"]) for key, node in nodes.items()} == {
        "a": (0, 0), "g": (0, 1), "b": (1, 0), "y": (1, 1), "c": (2, 0), "z": (2, 1),
    }
    assert nodes["b"] == {
        "id": "b",
        "parent_id": "g",
        "title": "b",
        "status": "ready",
        "priority": "high",
        "is_leaf": True,
        "exclusive_scopes": ["src/b"],
        "claimed_by_user_id": None,
        "claimed_by_user_name": None,
        "depends_on_task_ids": ["a"],
        "child_ids": [],
        "layer": 1,
        "lane": 0,
        "in_conflict": False,
        "is_critical_path": True,
    }
    assert nodes["c"]["claimed_by_user_id"] == user_id
    assert nodes["c"]["claimed_by_user_name"] == "Graph Owner"
    assert nodes["g"]["child_ids"] == ["b"]
    assert nodes["g"]["is_leaf"] is False
    assert {node["id"] for node in graph["nodes"] if node["is_critical_path"]} == {"a", "b", "c"}
    assert graph["summary"] == {
        "total_nodes": 6,
        "leaf_nodes": 5,
        "dependency_edges": 4,
        "conflict_edges": 0,
        "max_layer": 2,
        "has_cycle": False,
        "critical_path_task_ids": ["a", "b", "c"],
    }
    edges = {edge["id"]: edge for edge in graph["edges"]}
    assert edges["dep:a->b"] == {
        "id": "dep:a->b", "source": "a", "target": "b", "edge_type": "dependency", "label": "", "is_satisfied": True,
    }
    assert edges["dep:b->c"]["is_satisfied"] is False
    assert edges["hierarchy:g->b"] == {
        "id": "hierarchy:g->b", "source": "g", "target": "b", "edge_type": "hierarchy",
        "label": "", "is_satisfied": True,
    }


async def test_filtering_drafts_recomputes_edges_levels_and_conflict_flags(client, project):
    path, headers, _ = project
    await seed_graph(
        project,
        [
            ("a", {"status": "ready", "exclusive_scopes": ["backend/shared/**"]}),
            ("d", {"status": "draft", "parent_id": "p", "exclusive_scopes": ["backend/shared/a.py"]}),
            ("b", {"status": "ready", "parent_id": "p", "exclusive_scopes": ["backend/isolated/**"]}),
            ("p", {"status": "draft", "exclusive_scopes": ["backend/**"]}),
            ("group", {"status": "blocked"}),
            ("draft-child", {"status": "draft", "parent_id": "group"}),
        ],
        [("d", "b")],
        [
            {
                "conflict_type": "scope_overlap", "task_id": "d", "related_task_id": "a",
                "overlapping_scopes": ["doc:also-overlapping", "backend/shared/a.py ∩ backend/shared/**"],
            },
        ],
    )
    full = await get_dag(client, path, headers)
    nodes = {node["id"]: node for node in full["nodes"]}
    assert nodes["a"]["in_conflict"] and nodes["d"]["in_conflict"]
    assert nodes["b"]["layer"] == 1
    assert full["summary"]["conflict_edges"] == 1
    edge = next(edge for edge in full["edges"] if edge["edge_type"] == "conflict")
    assert edge == {
        "id": "conflict:a<->d", "source": "a", "target": "d", "edge_type": "conflict",
        "label": "backend/shared/** ∩ backend/shared/a.py, doc:also-overlapping", "is_satisfied": False,
    }

    filtered = await get_dag(client, path, headers, {"include_drafts": "false"})
    nodes = {node["id"]: node for node in filtered["nodes"]}
    assert set(nodes) == {"a", "b", "group"}
    assert all(node["layer"] == 0 and not node["in_conflict"] for node in nodes.values())
    assert nodes["b"]["parent_id"] is None
    assert nodes["b"]["depends_on_task_ids"] == []
    assert nodes["group"]["child_ids"] == []
    assert nodes["group"]["is_leaf"] is False
    assert filtered["edges"] == []
    assert filtered["summary"]["leaf_nodes"] == 2
    assert filtered["summary"]["conflict_edges"] == 0
    assert filtered["summary"]["dependency_edges"] == 0
    assert filtered["summary"]["max_layer"] == 0


async def test_open_graph_conflicts_mark_nodes_and_merge_duplicate_edges(client, project):
    path, headers, _ = project
    await seed_graph(
        project,
        [
            ("child", {"status": "ready", "parent_id": "parent", "exclusive_scopes": ["outside/**"]}),
            ("parent", {"status": "blocked", "exclusive_scopes": ["within/**"]}),
            ("unary", {"status": "ready"}),
            ("ignored", {"status": "ready"}),
        ],
        conflicts=[
            {
                "conflict_type": "parent_scope_violation", "task_id": "parent", "related_task_id": "child",
                "overlapping_scopes": ["outside/**", "another/**"],
            },
            {"conflict_type": "cycle_dependency", "task_id": "unary"},
            {"conflict_type": "scope_overlap", "task_id": "ignored", "related_task_id": "parent",
             "resolution_status": "waived"},
            {"conflict_type": "out_of_bounds_change", "task_id": "ignored"},
        ],
    )
    graph = await get_dag(client, path, headers)
    assert {node["id"] for node in graph["nodes"] if node["in_conflict"]} == {"child", "parent", "unary"}
    assert graph["summary"]["has_cycle"] is False
    assert graph["summary"]["conflict_edges"] == 1
    edge = next(edge for edge in graph["edges"] if edge["edge_type"] == "conflict")
    assert edge["id"] == "conflict:child<->parent"
    assert edge["label"] == "another/**, outside/**"


async def test_overlapping_scopes_only_conflict_when_tasks_can_run_in_parallel(client, project):
    path, headers, _ = project
    await seed_graph(
        project,
        [(key, {"exclusive_scopes": ["src/**"]}) for key in ("a", "b", "c", "d")],
        [("a", "b"), ("b", "c")],
    )
    graph = await get_dag(client, path, headers)
    assert {edge["id"] for edge in graph["edges"] if edge["edge_type"] == "conflict"} == {
        "conflict:a<->d",
        "conflict:b<->d",
        "conflict:c<->d",
    }


async def test_cycle_fallback_preserves_acyclic_chains_and_terminates(client, project):
    path, headers, _ = project
    await seed_graph(
        project,
        [(key, {"status": "ready"}) for key in ("a", "b", "downstream", "tail", "root", "end")],
        [("a", "b"), ("b", "a"), ("b", "downstream"), ("downstream", "tail"), ("root", "end")],
    )
    graph = await get_dag(client, path, headers)
    assert graph["summary"]["has_cycle"] is True
    assert graph["summary"]["critical_path_task_ids"] == ["b", "downstream", "tail"]
    assert {node["id"]: node["layer"] for node in graph["nodes"]} == {
        "a": 0, "b": 0, "downstream": 1, "tail": 2, "root": 0, "end": 1,
    }
    assert {node["id"] for node in graph["nodes"] if node["in_conflict"]} == {"a", "b"}
    assert {edge["id"] for edge in graph["edges"] if edge["edge_type"] == "conflict"} == {"conflict:a<->b"}
    assert graph["summary"]["max_layer"] == 2


async def mcp(client, token, method, **params):
    response = await client.post(
        "/mcp",
        headers={**auth(token), "Accept": "application/json, text/event-stream"},
        json={"jsonrpc": "2.0", "id": 1, "method": method, "params": params},
    )
    assert response.status_code == 200, response.text
    return response.json()["result"]


async def test_mcp_matches_rest_filtering_and_enforces_read_permission(client, test_app, project):
    path, headers, _ = project
    await seed_graph(project, [("visible", {"status": "ready"}), ("draft", {"status": "draft"})])
    reader = await post(
        client, f"{path}/agent-tokens", headers=headers, name="Reader", permission_overrides=["task:read"]
    )
    restricted = await post(
        client, f"{path}/agent-tokens", headers=headers, name="No task read", permission_overrides=["project:read"]
    )
    denied = await client.get(f"{path}/tasks/dag", headers=auth(restricted["raw_token"]))
    assert denied.status_code == 403

    async with test_app.state.mcp_server.session_manager.run():
        listed = await mcp(client, reader["raw_token"], "tools/list")
        assert "get_task_dag" in {tool["name"] for tool in listed["tools"]}
        hidden = await mcp(client, restricted["raw_token"], "tools/list")
        assert "get_task_dag" not in {tool["name"] for tool in hidden["tools"]}
        denied = await mcp(client, restricted["raw_token"], "tools/call", name="get_task_dag", arguments={})
        assert denied.get("isError"), denied

        for arguments in ({}, {"include_drafts": False}):
            result = await mcp(client, reader["raw_token"], "tools/call", name="get_task_dag", arguments=arguments)
            assert not result.get("isError"), result
            assert result["structuredContent"] == await get_dag(client, path, headers, arguments)
