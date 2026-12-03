# 贡献指南 (Contributing to Agent Coop Gateway)

感谢你对 **Agent Coop Gateway** 的关注！本项目目前处于早期快速演进阶段，非常欢迎任何形式的反馈、Issue、文档改进和 Pull Request。

---

## 目录结构

```text
agent_coop_gateway/
├── backend/                 # Python 3.12 + FastAPI + MCP 2.x + SQLAlchemy 2.0
│   ├── app/
│   │   ├── api/             # REST API、SSE 与 Demo 路由
│   │   ├── domain/          # 核心领域服务（Scope 冲突引擎、DAG、任务状态机、事件/审计）
│   │   └── mcp_server/      # 官方 MCP Streamable HTTP 服务端与权限过滤中间件
│   └── tests/               # Pytest 单元与端到端集成测试
├── frontend/                # Next.js 15 + TypeScript + Tailwind CSS 中文 Web 控制台
├── scripts/                 # 真实多 Agent MCP 实时协作演练脚本
└── docker-compose.yml       # PostgreSQL 17 + Backend + Frontend 一键部署
```

---

## 本地开发环境

### 1. 后端开发与测试

需要 Python 3.12+ 与 [`uv`](https://docs.astral.sh/uv/)：

```bash
cd backend
uv sync --python 3.12

# 运行静态检查
uv run ruff check app tests

# 运行全部测试（含冲突引擎、4人端到端流程、MCP 协议与 Demo 测试）
uv run pytest -v

# 启动开发服务器（端口 8100）
uv run uvicorn app.main:app --reload --port 8100
```

### 2. 前端开发与构建校验

需要 Node.js 20+：

```bash
cd frontend
npm install

# 启动开发服务器（端口 3100）
NEXT_PUBLIC_API_URL=http://localhost:8100 npx next dev -p 3100

# 生产构建与 TypeScript/ESLint 校验
npm run build
```

---

## 提交 Pull Request 建议

1. Fork 本仓库并从 `main` 创建特性分支（如 `feat/dag-canvas`、`fix/scope-glob`）。
2. 如果修改了核心冲突引擎、状态机或 MCP 工具，请在 `backend/tests/` 补充对应的自动化测试。
3. 提交前请确保本地通过：
   - `cd backend && uv run ruff check app tests && uv run pytest -v`
   - `cd frontend && npm run build`
4. 在 PR 描述中简要说明改动动机与验证方式。

---

## 协议说明

向本项目提交的任何贡献均默认按照本项目采用的 [Apache License 2.0](LICENSE) 发布。
