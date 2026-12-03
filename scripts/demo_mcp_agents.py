#!/usr/bin/env python3
"""实时多 Agent MCP 协作演示脚本。

运行方式：
    cd backend && uv run python ../scripts/demo_mcp_agents.py --base-url http://localhost:8100

脚本会自动：
1. 登录演示账号并生成一个全新的「线上书店 MVP」Demo 项目
2. 为 PM（Claude Code）和参与方（Cursor）分别签发专属 Agent 工牌
3. 通过真实 MCP Streamable HTTP（/mcp）演示：
   - 不同角色看到的 MCP 工具集自动隔离
   - PM Agent 尝试发布冲突任务 -> 被防冲突引擎硬拦截
   - PM Agent 添加先后依赖后再发布 -> 顺利放行
   - Cursor Agent 认领就绪前端任务 -> 提交交付物
   - 同时你在网页端（http://localhost:3100）可以看到 SSE 实时动态刷新！
"""

import argparse
import sys
import time

import httpx


def mcp_call(client: httpx.Client, base_url: str, token: str, method: str, params: dict | None = None, req_id: int = 1):
    resp = client.post(
        f"{base_url.rstrip('/')}/mcp",
        headers={
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
        },
        json={"jsonrpc": "2.0", "id": req_id, "method": method, "params": params or {}},
    )
    resp.raise_for_status()
    return resp.json()


def main() -> None:
    parser = argparse.ArgumentParser(description="演示多个异构 Agent 通过 MCP 接入 agent-coop-gateway 实时协作")
    parser.add_argument("--base-url", default="http://localhost:8100", help="后端网关地址（默认 http://localhost:8100）")
    parser.add_argument("--delay", type=float, default=1.2, help="每步演示停顿秒数，方便在网页观察实时变化")
    args = parser.parse_args()

    base = args.base_url.rstrip("/")
    with httpx.Client(timeout=15.0) as client:
        print(f"🔌 连接网关：{base}")
        health = client.get(f"{base}/health")
        if health.status_code != 200:
            print("❌ 网关未启动，请先运行 docker compose up 或 ./start.sh")
            sys.exit(1)

        # 1. Quick demo login + fresh bookstore demo project
        login_res = client.post(f"{base}/api/v1/demos/quick-login").json()
        jwt_token = login_res["access_token"]
        headers = {"Authorization": f"Bearer {jwt_token}"}

        proj = client.post(f"{base}/api/v1/demos/seed", headers=headers, json={"template": "bookstore"}).json()
        pid = proj["id"]
        print(f"✅ 已创建演示项目：{proj['name']}")
        print(f"🌐 可在浏览器实时围观：http://localhost:3100/projects/{pid}\n")
        time.sleep(args.delay)

        # 2. Issue two Agent Tokens: PM (full) & Dev (narrowed contributor-like)
        pm_tok = client.post(
            f"{base}/api/v1/projects/{pid}/agent-tokens",
            headers=headers,
            json={"name": "演示-PM-Claude Code", "agent_type": "claude-code"},
        ).json()["raw_token"]

        dev_tok = client.post(
            f"{base}/api/v1/projects/{pid}/agent-tokens",
            headers=headers,
            json={
                "name": "演示-前端-Cursor",
                "agent_type": "cursor",
                "permission_overrides": ["project:read", "contract:read", "task:read", "task:claim", "task:submit"],
            },
        ).json()["raw_token"]

        # 3. Compare MCP tools/list between PM and Dev
        pm_tools = [t["name"] for t in mcp_call(client, base, pm_tok, "tools/list")["result"]["tools"]]
        dev_tools = [t["name"] for t in mcp_call(client, base, dev_tok, "tools/list")["result"]["tools"]]
        print(f"🧰 [MCP 权限动态过滤] PM Agent 可见工具数：{len(pm_tools)}（含 publish_task / waive_submission_scope）")
        print(f"🧰 [MCP 权限动态过滤] Dev Agent 可见工具数：{len(dev_tools)}（仅可见：{', '.join(dev_tools)}）\n")
        time.sleep(args.delay)

        # 4. PM Agent inspects task tree & attempts to publish the conflicting draft task
        tree = mcp_call(client, base, pm_tok, "tools/call", {"name": "get_task_tree", "arguments": {}}, 2)["result"][
            "structuredContent"
        ]["result"]
        conflict_draft = next(t for t in tree if "冲突演示草稿" in t["title"])
        orders_task = next(t for t in tree if "后端下单与库存扣减" in t["title"])

        print(f"🚀 [PM Agent] 尝试直接发布草稿《{conflict_draft['title']}》...")
        pub_fail = mcp_call(
            client, base, pm_tok, "tools/call", {"name": "publish_task", "arguments": {"task_id": conflict_draft["id"]}}, 3
        )["result"]["structuredContent"]
        print(f"🛑 [网关硬拦截成功] {pub_fail['detail']['message']}")
        for c in pub_fail["detail"]["conflicts"]:
            print(f"   ↳ 冲突详情：{c['message']}")
        time.sleep(args.delay)

        # 5. PM Agent resolves conflict by setting dependency, then publishes cleanly
        print("\n🔧 [PM Agent] 为其添加前置依赖（等待《后端下单与库存扣减》完成），重新发布...")
        mcp_call(
            client,
            base,
            pm_tok,
            "tools/call",
            {
                "name": "set_task_dependencies",
                "arguments": {"task_id": conflict_draft["id"], "depends_on_task_ids": [orders_task["id"]]},
            },
            4,
        )
        pub_ok = mcp_call(
            client, base, pm_tok, "tools/call", {"name": "publish_task", "arguments": {"task_id": conflict_draft["id"]}}, 5
        )["result"]["structuredContent"]
        print(f"✅ [发布成功] 状态变更为：{pub_ok['status']}（已排入有序等待队列，零冲突！）\n")
        time.sleep(args.delay)

        # 6. Dev Agent lists ready tasks, claims frontend books page, and submits deliverable!
        ready = mcp_call(client, base, dev_tok, "tools/call", {"name": "list_ready_tasks", "arguments": {}}, 6)["result"][
            "structuredContent"
        ]["result"]
        fe_task = ready[0]
        print(f"🤖 [Cursor Agent] 发现可认领任务：《{fe_task['title']}》，立即认领并锁定领地 {fe_task['exclusive_scopes']}...")
        mcp_call(client, base, dev_tok, "tools/call", {"name": "claim_task", "arguments": {"task_id": fe_task["id"]}}, 7)
        time.sleep(args.delay)

        print("📦 [Cursor Agent] 按公共契约完成页面开发，提交交付物与改动清单...")
        sub_res = mcp_call(
            client,
            base,
            dev_tok,
            "tools/call",
            {
                "name": "submit_deliverable",
                "arguments": {
                    "task_id": fe_task["id"],
                    "summary": "Cursor Agent 已完成 /books 列表检索与详情页，支持移动端自适应",
                    "changed_scopes": ["frontend/books/page.tsx", "frontend/books/[id]/page.tsx"],
                    "git_branch": "feat/frontend-books",
                    "deliverable_markdown": "### 自检完成\n- 对齐 `bookstore-api` v2 字段\n- 价格已统一格式化为 ¥XX.XX",
                },
            },
            8,
        )["result"]["structuredContent"]
        print(f"🎉 [提交结果] {sub_res['message']}（submission_id: {sub_res['submission_id']}）")
        print(f"\n✨ 全流程演示完毕！现在你可以打开 http://localhost:3100/projects/{pid} 在「验收工作台」验收它！")


if __name__ == "__main__":
    main()
