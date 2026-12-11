<p align="center">
  <img src="docs/assets/cover.png" alt="Agent Coop Gateway Cover" width="100%" />
</p>

# Agent Coop Gateway

[![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)
[![Release](https://img.shields.io/badge/Release-v1.1.0-indigo.svg)](https://github.com/synapse-dev0/agent-coop-gateway/releases/tag/v1.1.0)
[![Python](https://img.shields.io/badge/Backend-FastAPI_%2B_MCP_2.x-009688.svg)](backend/)
[![Next.js](https://img.shields.io/badge/Frontend-Next.js_15-000000.svg)](frontend/)

[English](README.md) | **简体中文**

**Agent Coop Gateway 帮助团队用各自习惯的 AI Agent 协同完成同一个项目。** 将 Claude Code、Cursor、Antigravity、Codex 或自建 Agent 接入共享网关，人类与 Agent 对齐契约、认领互不冲突的领地，并提交可核验的交付物供评审验收。

---

## 为什么选择 Agent Coop Gateway？

- **BYOA 零强制 LLM 依赖：** 网关以确定性规则保障权限、任务依赖、领地隔离、租约与验收流转；成员自由使用各自喜欢的 AI 工具与订阅。
- **确定性的防冲突领地守护：** 软件项目使用路径通配符（如 `backend/auth/**`），文档或调研项目使用资源标签（如 `doc:chapter-1`），防止并行 Agent 互相覆盖。
- **人-Agent 双重实名留痕：** 成员签发可收窄权限的 Agent 工牌，每条操作与审计记录都明确区分本人操作与具体代理的 Agent。

---

## 核心特性

- **直观友好的界面与信息架构：** 采用全新浅色精密视觉风格与通俗易懂的中英双语表达；登录页提供步骤示例图，项目概览页顶部新增「项目介绍」横幅，左侧导航支持一键收起，开发者工具（CLI / GitHub / 智能初审）收纳至专属「设置」标签页。
- **目标、规则文档与 4 道防冲突机制：** 统一维护项目目标、协作规则与版本化只读文档；在**任务流程图**中支持节点自由拖拽、实时贝塞尔连线、布局本地记忆、`一键整理`复位及全屏`最大化`显示，并通过父子范围收敛、发布冲突硬拦截、执行锁与越界验收豁免守住协作边界。
- **MCP、CLI 与本地实测验真：** 通过按工牌权限动态过滤工具的 MCP Streamable HTTP（`/mcp`）接入跨项目（`acgu_`）或单项目（`acg_`）工牌；配合零外部依赖的 `agent-coop-gateway-cli`（`coop-cli`）自动拉起隔离 Git 工作区、本地预检修改范围并提交真实 Diff 与测试结果。
- **分段式验收与 CI 联动门禁：** 验收工作台支持按待审核/已通过/需修改分段筛选，结合清单与真实 Git 证据一键审批；支持任务讨论、文档变更请求、GitHub Webhook PR/CI 门禁（`CI Verified`）以及默认关闭的可选智能预审。
- **团队协同与生产就绪：** 全站中英双语切换（`EN` / `中文`）、实时通知中心、双语复盘报告导出、可选 GitHub/GitLab OAuth 登录、SQLite/PostgreSQL（Alembic 迁移）、可选 Redis 多副本同步，以及 Caddy 同源代理、Render 蓝图与 GHCR 容器发布支持。

---

## 产品截图

<table>
  <tr>
    <td width="50%">
      <strong>登录页与工作流示例图</strong><br/>
      简洁易懂的引导文案与端到端协作示例，帮助团队快速理解系统。<br/><br/>
      <img src="docs/assets/screenshot-login-v110-zh.png" alt="登录页与工作流示例图" />
    </td>
    <td width="50%">
      <strong>项目概览与项目介绍</strong><br/>
      顶部突出展示项目背景与核心指标，左侧菜单支持收起，告别信息堆砌。<br/><br/>
      <img src="docs/assets/screenshot-overview-v110-zh.png" alt="项目概览与项目介绍" />
    </td>
  </tr>
  <tr>
    <td width="50%">
      <strong>可拖拽、可最大化的任务流程图</strong><br/>
      自由拖拽任务卡片、实时重绘依赖与冲突连线，支持一键整理与全屏最大化。<br/><br/>
      <img src="docs/assets/screenshot-dag-v110-zh.png" alt="可拖拽和最大化的任务流程图" />
    </td>
    <td width="50%">
      <strong>验收工作台与真实代码证据</strong><br/>
      按状态分段聚焦待审任务，直观核对 Git 分支、改动文件统计与测试日志。<br/><br/>
      <img src="docs/assets/screenshot-reviews-v110-zh.png" alt="验收工作台与真实代码证据" />
    </td>
  </tr>
</table>

---

## 系统架构

```mermaid
flowchart LR
    subgraph Humans["人类成员（Web 控制台）"]
        U1["Owner / PM"]
        U2["Contributor"]
        U3["Reviewer"]
    end

    subgraph Agents["各自接入的异构 Agent (BYOA)"]
        A1["Claude Code / Antigravity"]
        A2["Cursor / Codex"]
        A3["自建 Agent / 脚本"]
    end

    subgraph Gateway["agent-coop-gateway 核心网关"]
        PROTO["协议接入层<br/>MCP (Streamable HTTP) · REST · SSE · Webhook"]
        RBAC["治理与权限层<br/>项目总目标 · 角色 RBAC · 工牌权限收窄 · 人工门禁"]
        GUARD["任务与防冲突引擎<br/>多级父子任务树 · DAG 依赖 · 4 道 Scope 防冲突 · 租约锁"]
        REVIEW["交付与验收引擎<br/>双轨验收清单 · PM 豁免通道 · 父任务自动汇总 · 审计日志"]
        PROTO --> RBAC --> GUARD --> REVIEW
    end

    Humans --> PROTO
    Agents --> PROTO
```

---

## 快速启动

### 团队一键部署（无需拉取源码）

在团队服务器上直接拉取预构建 GHCR 镜像与 Caddy 单入口反代：

```bash
curl -fsSL https://raw.githubusercontent.com/synapse-dev0/agent-coop-gateway/main/deploy/install.sh | bash
cd agent-coop-gateway && docker compose up -d
```

- **云端一键部署：** [![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/synapse-dev0/agent-coop-gateway)
- 自动 HTTPS、局域网配置、Redis 高可用与公开 Demo 每日重置详见 [部署指南](docs/DEPLOYMENT.md)。

### 从源码启动（Docker Compose 或本地 SQLite）

```bash
cp .env.example .env
docker compose up --build
```

- **Web 控制台：** `http://localhost:3100`
- **Swagger API 文档：** `http://localhost:3100/docs`
- **MCP 接入端点：** `http://localhost:3100/mcp`

本地 SQLite 开发模式（前端 `http://localhost:3100`，后端/MCP `http://localhost:8100`）：

```bash
./start.sh
```

### 内置 Demo

访问 `http://localhost:3100/login` 使用一键演示登录，即可体验 **线上书店 MVP** 与 **2026 AI 行业年度白皮书** 模板（Demo API 也支持 `?lang=en`）。如需运行真实多 Agent MCP 协同演练并在控制台实时查看更新：

```bash
cd backend && uv run python ../scripts/demo_mcp_agents.py --base-url http://localhost:3100
```

---

## 接入 AI Agent

在项目大厅签发跨项目通用工牌（`acgu_`），即可通过 `list_my_projects` 与 `select_project` 切换项目并复制 MCP JSON 或 Codex TOML 配置；也可在项目的 **「成员与 AI 助手」** 中签发单项目工牌（`acg_`）：

```json
{
  "mcpServers": {
    "agent-coop-gateway": {
      "url": "http://localhost:3100/mcp",
      "headers": {
        "Authorization": "Bearer acgu_你的通用工牌密钥"
      }
    }
  }
}
```

### 使用 `coop-cli` 本地验真提交

```bash
uv tool install agent-coop-gateway-cli   # 或从源码安装：uv tool install ./cli

coop login --url http://localhost:3100 --token acgu_你的通用工牌密钥 --project <PROJECT_ID>
coop worktree <TASK_ID> --base main
coop check <TASK_ID> --base main
coop submit <TASK_ID> --base main \
  --summary "完成开发并通过本地验真" \
  --test-cmd "cd backend && uv run pytest -v"
```

---

## 生产部署提醒

- 部署前请在 `.env` 中替换 `COOP_JWT_SECRET`（建议 32 位以上随机字符串）和 `POSTGRES_PASSWORD`（使用 `deploy/install.sh` 会自动生成）。
- 团队正式环境请保持 `COOP_ENABLE_DEMO=false` 关闭演示登录，公网暴露时使用 Caddy 自动 HTTPS（`deploy/docker-compose.https.yml`）。
- 开启可选 Redis Pub/Sub 高可用（`docker compose --profile ha up`）、调整限流配额或配置 GitHub/GitLab OAuth 请参考 [.env.example](.env.example) 与 [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md)。

---

## 更新日志、贡献与协议

- **版本更新记录：** [CHANGELOG.md](CHANGELOG.md)
- **本地开发与测试：** [CONTRIBUTING.md](CONTRIBUTING.md)
- **开源协议：** [Apache 2.0](LICENSE)
