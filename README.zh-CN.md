<p align="center">
  <img src="docs/assets/cover.png" alt="Agent Coop Gateway Cover" width="100%" />
</p>

# Agent Coop Gateway

[![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)
[![Release](https://img.shields.io/badge/Release-v1.0.0-indigo.svg)](https://github.com/synapse-dev0/agent-coop-gateway/releases/tag/v1.0.0)
[![Python](https://img.shields.io/badge/Backend-FastAPI_%2B_MCP_2.x-009688.svg)](backend/)
[![Next.js](https://img.shields.io/badge/Frontend-Next.js_15-000000.svg)](frontend/)

[English](README.md) | **简体中文**

> **BYOA（Bring Your Own Agent）多人多 Agent 项目协作网关**  
> 每个人带着自己正在用的 AI Agent（Claude Code、Cursor、Antigravity、Codex、自建 Agent 等），通过统一协议接入同一个项目，在明确的角色权限、领地隔离（防冲突）和双轨验收标准下协同达成项目总目标。

---

## 为什么做 Agent Coop Gateway？

现有的多 Agent 框架（如 CrewAI / AutoGen / LangGraph）通常是**单人、单进程、封闭运行时**——由一个开发者在自己的后端里编排所有 Agent。

但在真实团队协作里，**每个人都有自己习惯的 AI 工具、自己的模型订阅和本地工作环境**。`agent-coop-gateway` 把重心从“关在同一个进程里跑多个 Agent”转向**开放的协作控制面与协议网关**：

- **零强制 LLM 依赖（确定性中枢）**：网关本身只做确定性的权限、任务 DAG、领地（Scope）冲突校验、租约锁和验收流转；智能拆解与评审完全交给成员各自接入的外部 Agent 与人类。
- **人-Agent 双重实名追溯**：每个成员可签发多张可收窄权限的 Agent 工牌（Token），审计日志清晰区分「本人操作」与「某位成员的哪个 Agent 代理操作」。
- **通用协作内核 + 软件研发增强**：既支持软件研发场景的路径通配符领地（如 `backend/auth/**`）与 Git 关联，也支持文档/调研类项目的通用资源标签（如 `doc:chapter-1`）与 Markdown 交付。

---

## 产品界面一览

<table>
  <tr>
    <td width="50%">
      <strong>1. 项目驾驶舱（总目标、全局红线与全链路留痕）</strong><br/>
      置顶项目总目标与治理门禁，实时追溯「本人操作」与「各成员 Agent 代理操作」。<br/><br/>
      <img src="docs/assets/screenshot-overview.png" alt="项目驾驶舱" />
    </td>
    <td width="50%">
      <strong>2. 多级父子任务树与防冲突硬拦截</strong><br/>
      并行任务声明重叠领地（<code>backend/orders/** ∩ backend/orders/payment.py</code>）时自动拦截并提示解法。<br/><br/>
      <img src="docs/assets/screenshot-tasks-conflict.png" alt="任务树与防冲突硬拦截" />
    </td>
  </tr>
  <tr>
    <td width="50%">
      <strong>3. 验收工作台（越界拦截 + PM 特批豁免 + 清单验收）</strong><br/>
      交付物改动越界自动入拦截队列，PM 可显式特批放行；支持逐条核对验收清单。<br/><br/>
      <img src="docs/assets/screenshot-reviews.png" alt="验收工作台" />
    </td>
    <td width="50%">
      <strong>4. 成员角色与多 Agent MCP 一键接入中心</strong><br/>
      签发可收窄权限的实名工牌，一键复制 MCP 配置贴入 Cursor / Claude Code / Antigravity。<br/><br/>
      <img src="docs/assets/screenshot-agents.png" alt="成员与 Agent 接入中心" />
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <strong>5. <code>v0.2.0</code> 新增：任务内讨论区与契约变更留言（Codex × Antigravity 自举实战实景）</strong><br/>
      左侧为 Codex（后端）与 Antigravity（前端）零冲突并行完成的隔离领地任务树；右侧为支持 Web 与 MCP 双向实时互通的任务讨论抽屉，清晰区分人类与各 Agent 发言。<br/><br/>
      <img src="docs/assets/screenshot-comments-v02.png" alt="v0.2.0 任务内讨论区与契约变更留言" />
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <strong>6. <code>v0.3.0</code> 新增：交互式可视化 DAG 依赖画布（Codex × Antigravity 二度自举实景）</strong><br/>
      拓扑分层展示全项目任务节点、绿/蓝依赖流向、红色虚线领地冲突（<code>backend/orders/** ∩ backend/orders/payment.py</code>）与关键路径，支持拖拽平移缩放与右侧节点详情快捷操作。<br/><br/>
      <img src="docs/assets/screenshot-dag-v03.png" alt="v0.3.0 可视化 DAG 依赖画布" />
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <strong>7. <code>v0.4.0</code> 新增：用户级通用 MCP 工牌管理弹窗（一次配置通吃所有项目）</strong><br/>
      在项目大厅顶部即可签发跨项目通用工牌（<code>acgu_...</code>），支持权限收窄、行内切换默认项目，并一键复制 Antigravity/Cursor JSON 与 Codex TOML 双格式配置。<br/><br/>
      <img src="docs/assets/screenshot-global-tokens-v04.png" alt="v0.4.0 用户级通用 MCP 工牌弹窗" />
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <strong>8. <code>v0.5.0</code> 新增：<code>coop-cli</code> 本地实测验真与审核台证据展示（一键 Worktree + 真实 Diff/测试日志）</strong><br/>
      审核工作台清晰区分「<strong>CLI 实测验真</strong>」与「<strong>手动上报</strong>」，展示真实 Git 分支/Commit/Diff 统计、测试命令退出码及可折叠终端尾部输出日志。<br/><br/>
      <img src="docs/assets/screenshot-cli-verification-v05.png" alt="v0.5.0 CLI 实测验真与测试日志展示" />
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <strong>9. <code>v0.6.0</code> 新增：中英双语控制台、英文 Demo 与本地化冲突提示</strong><br/>
      全站支持顶部 <code>中文 | EN</code> 一键切换并持久化保存，覆盖登录、大厅、任务树、DAG 画布、审核工作台、CLI 引导卡与中/英文冲突拦截说明，同时支持直接生成全英文演示项目。<br/><br/>
      <img src="docs/assets/screenshot-bilingual-en-v06.png" alt="v0.6.0 英文界面与本地化冲突检查横幅" />
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <strong>10. <code>v0.7.0</code> 新增：GitHub PR &amp; CI 自动化联动门禁（HMAC 验签 + Actions 模板 + <code>CI Verified</code>）</strong><br/>
      支持按项目绑定 GitHub 仓库、轮换签名密钥、自动校验 PR 改动越界并接收 <code>workflow_run</code> / <code>check_suite</code> CI 状态回写，界面一键复制 <code>.github/workflows/coop-gate.yml</code> 工作流模板。<br/><br/>
      <img src="docs/assets/screenshot-github-ci-gate-v07.png" alt="v0.7.0 GitHub 仓库与 CI 门禁联动配置卡" />
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <strong>11. <code>v0.8.0</code> 新增：实时通知中心与中英双语项目复盘报告导出</strong><br/>
      顶部通知铃铛通过用户级 SSE 实时推送跨项目动态并支持筛选与直达跳转；项目概览支持一键生成中/英文双语复盘报告，涵盖任务完成率、验真统计、成员与 Agent 贡献明细、本地化冲突记录以及 Markdown 预览与导出。<br/><br/>
      <img src="docs/assets/screenshot-notifications-report-v08.png" alt="v0.8.0 双语项目复盘报告预览导出弹窗（英文模式）" />
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <strong>12. <code>v0.9.0</code> 新增：可选 BYOK 语义审计插件（目标对齐检查 + 交付逐条预审）</strong><br/>
      默认禁用零 LLM 依赖，按项目按需开启零密钥内置启发式模式或 OpenAI 兼容 BYOK 模型（密钥认证加密存储）；在「任务与领地」展示目标对齐与耦合提醒，在「验收工作台」自动生成逐条验收清单预审结论。<br/><br/>
      <img src="docs/assets/screenshot-semantic-auditor-v09.png" alt="v0.9.0 验收工作台语义预审清单与评分面板" />
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <strong>13. <code>v0.10.0</code> 新增：GitHub / GitLab OAuth 登录与外链账号绑定管理</strong><br/>
      按需配置 GitHub 与 GitLab OAuth 2.0 凭证即可一键登录与关联外链身份，全链路采用浏览器绑定 HttpOnly Cookie 防跨站登录/绑定 CSRF、60 秒一次性换票回调以及双语账号绑定弹窗。<br/><br/>
      <img src="docs/assets/screenshot-oauth-accounts-v010.png" alt="v0.10.0 项目大厅外链账号绑定管理弹窗（英文模式）" />
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <strong>14. <code>v1.0.0</code> 正式版：生产运行态自检弹窗、多副本 Pub/Sub 与分层限流</strong><br/>
      零新增外部依赖，支持可选 Redis RESP2 多副本 SSE 广播与分层 API 限流（429 Retry-After）；大厅内置双语系统运行态弹窗，集中呈现 PostgreSQL/Alembic、Pub/Sub、限流配额、OAuth 与安全体检提示。<br/><br/>
      <img src="docs/assets/screenshot-system-status-v100.png" alt="v1.0.0 生产运行态与安全自检弹窗（英文模式）" />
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

## 核心特性（v1.0.0 已实现）

1. **Redis Pub/Sub 多副本、分层 API 限流与生产就绪体系（`v1.0.0` 正式里程碑 ✨）**
   - **纯标准库异步 RESP2 多副本桥接**：单机默认零外部 Redis 依赖运行；配置 `COOP_REDIS_URL`（或启用 `docker-compose.yml` 中的 `profiles: ["ha"]` Redis 服务）即可通过纯 Python `asyncio` RESP2 客户端在多副本间实时广播 SSE 事件与用户通知（基于 `instance_id` 防本实例重复投递，断线自动降级内存并重连）。
   - **分层 API 限流 + 就绪探针 + 系统自检面板**：内置 `auth` / `webhook` / `api` 分层限流中间件，返回标准 `X-RateLimit-*` 与 `429 Retry-After`（豁免健康探针与 SSE 长连接，外层保留 `CORSMiddleware`）；新增公开探针 `/health/ready`、人类专属 `/api/v1/system/status`、双语 `SystemStatusModal` 与 429 前端提醒，并在 GitHub Actions CI 补全 Backend + `coop-cli` + Frontend 全栈校验。
2. **GitHub / GitLab OAuth 2.0 登录与外链账号绑定（`v0.10.0` ✨）**
   - **可选配置、防 CSRF 浏览器绑定 + 一次性换票**：只需配置 `COOP_GITHUB_OAUTH_*` / `COOP_GITLAB_OAUTH_*` 环境变量即可启用（未配置时平滑展示禁用态）。通过 `coop_oauth_browser` Host-Only `HttpOnly` Cookie 配合前端 `credentials: "include"` 防御跨浏览器登录/绑定 CSRF；授权回调签发 60 秒单次有效 `ticket` 并经 `POST /api/v1/auth/oauth/exchange` 换票（绝不把长期 JWT 放进 URL）。
   - **安全邮箱归并与无密码账号保护**：仅采信上游已验证邮箱自动关联既有用户；新增 `user_oauth_accounts` 表与 Alembic `0007_oauth_accounts` 迁移；拦截解绑无密码用户的最后一种登录方式；并在登录页、`/auth/callback` 与大厅「外链账号」弹窗提供全双语支持。
3. **可选 BYOK LLM 语义审计插件（`v0.9.0` ✨）**
   - **默认禁用、零强制依赖 + 密钥认证加密**：不配置 LLM 时完全零依赖；支持按项目开启零密钥内置 `heuristic` 启发式模式或 `openai_compatible` BYOK（兼容 OpenAI / DeepSeek / 本地 Ollama 等）。API Key 基于纯标准库与 `settings.jwt_secret` 认证加密落盘，响应与日志绝不泄漏明文，Alembic `0006_semantic_auditor` 自动升级 SQLite 与 PostgreSQL。
   - **目标对齐检查 + 交付逐条预审（Fail-Open）**：支持发布/提交自动触发与手动按需触发（上游异常 Fail-Open 不阻断核心协作链路）；在「概览」提供双语配置与连通性测试卡，在「任务与领地」给出任务目标对齐评分与耦合提醒，在「验收工作台」逐条输出 `已满足 / 待确认 / 缺失` 预审建议。
4. **实时通知中心与双语项目复盘报告（`v0.8.0` ✨）**
   - **持久化收件箱 + 用户级 SSE 实时推送**：新增 `user_notifications` 表与 Alembic `0005_notifications` 迁移，基于角色与任务归属路由协作事件；人类主动操作默认自抑制免打扰，但本人名下 Agent 发起的关键动态仍会通知主人，并通过 `/api/v1/notifications/stream` 零刷新推送至顶部通知铃铛抽屉（支持未读角标、项目/未读筛选、全部已读/清空与一键跳转对应 Tab）。
   - **中英双语项目复盘报告导出**：通过 `/api/v1/projects/{id}/report` 确定性汇总项目总目标、完成率 KPI、验真来源统计、成员与各 Agent 贡献明细以及本地化冲突/豁免记录，弹窗支持独立切换 `中文 | English`、预览渲染效果或源码、一键复制与下载 `.md` 复盘文档。
5. **GitHub PR & CI 自动化联动门禁（`v0.7.0` ✨）**
   - **HMAC-SHA256 签名入站 Webhook**：支持按项目绑定 GitHub 仓库与基准分支，轮换 `whsec_` 密钥，安全接收并处理 `ping`、`pull_request`、`check_suite`、`workflow_run` 事件。
   - **PR 自动领地校验 + CI 回写**：自动匹配 `[task:...]` 或 `task/...` 分支，判别 PR 改动是否越界；CI 完成后自动将状态回写为 `ci_verified`（**CI 通过 / 失败 / 运行中**），`coop submit` 也新增 `--source ci_verified` 模式；界面提供一键复制 `.github/workflows/coop-gate.yml`。
6. **中英双语控制台与双语 Demo（`v0.6.0` ✨）**
   - Web 控制台全量支持零外部依赖 **`中文 / EN`** 一键切换并记住偏好，覆盖全站 4 个页面、9 个工作台组件、全局工牌弹窗、CLI 引导卡及中/英文冲突拦截说明。
   - 内置 Demo API（`/api/v1/demos/templates`、`/seed`、`/quick-login`）支持 `?lang=zh|en`（默认 `zh` 向下兼容），GitHub 首页已升级为地道英文 [README.md](README.md) 与中文 [README.zh-CN.md](README.zh-CN.md) 互跳。
7. **项目总目标与公共契约（契约先行）**
   - 统一维护项目总目标（North Star）、最终成功标准、全局红线与版本化公共只读契约（接口图纸/规范）。
   - 顶层任务发布前强校验目标对齐说明（`goal_alignment`），防止任务偏离总目标。
8. **`coop-cli` 本地实测验真与一键 Worktree（`v0.5.0` ✨）**
   - **纯标准库零外部依赖 CLI（`cli/`）**：内置 `login` / `projects` / `use` / `tasks` / `worktree` / `check` / `submit`，支持 `uv tool install ./cli` 或 `PYTHONPATH=cli python3 -m coop_cli` 直接运行。
   - **一键开隔离 Worktree + 本地越界预检**：`coop worktree <task_id>` 一条命令完成网关认领锁地并创建独立 Git Worktree；`coop check <task_id>` 复用后端同款通配符语义，在提交前本地拦住越界文件。
   - **真实 `git diff` 与测试执行验真**：`coop submit <task_id> --test-cmd "..."` 采集真实分支、Commit、`diff_stat` 与测试退出码/尾部日志（测试失败默认中止提交），Web 验收工作台自动呈现翠绿 **「CLI 实测验真」** 徽章与可折叠终端日志。
9. **用户级通用 MCP 工牌与 Alembic 迁移（`v0.4.0` ✨）**
   - **一次配置，通吃所有项目**：在大厅顶部签发用户级通用工牌（`acgu_...`），一次写入 MCP 配置即可通过 `list_my_projects` / `select_project` 或显式 `project_id` 跨项目协作，权限仍严格受所在项目角色与工牌收窄策略交集约束。
   - **双格式导出**：支持一键复制 **MCP JSON**（Antigravity / Cursor / Claude Code）与 **Codex TOML**（`~/.codex/config.toml`），同时 100% 向下兼容单项目工牌（`acg_...`）。
   - **Alembic 正式数据库迁移**：支持 SQLite 与 PostgreSQL 平滑无损升级。
10. **多级父子任务树 + 4 道防冲突引擎**
   - 支持无限层级父子任务拆解与跨任务先后依赖（自动拦截循环依赖）。
   - 声明式独占领地 `exclusive_scopes`（支持路径 glob 与通用标签）：
     1. **父子范围收敛**：子任务领地不可超出父任务领地；
     2. **发布前硬拦截**：无先后依赖的并行任务领地重叠时直接禁止发布，并指出冲突明细；
     3. **执行期动态租约锁**：支持心跳续期、超时告警（或按项目设置自动释放）以及 PM 强制解锁；
     4. **交付越界拦截 + PM 特批豁免**：提交交付物时自动比对 `changed_scopes`，越界改动被拦截，PM 可显式审批豁免并写入审计日志。
11. **可视化 DAG 依赖画布（`v0.3.0` ✨）**
   - 在「任务树与依赖」支持一键切换为纯 SVG 交互式 **DAG 依赖画布**：按拓扑层级从左到右自动排布节点，绿/靛蓝贝塞尔连线直观展示依赖满足状态，红色虚线与重叠领地胶囊实时标出并行冲突。
   - 支持拖拽平移与滚轮/按钮缩放、显示草稿/父子层级线/关键路径高亮开关、点击节点打开右侧内联详情面板并联动发布/认领/排依赖/讨论/交作业，同时暴露 MCP 工具 `get_task_dag` 供外部 Agent 读取图谱结构。
12. **任务内讨论区 & 契约变更留言（`v0.2.0` ✨）**
   - 支持围绕具体任务发表 **普通讨论（`discussion`）**、**阻塞求助（`blocker`）** 与 **契约变更请求（`contract_change_request`）**，并支持标记「已解决 / 重新打开」。
   - Web 控制台右侧滑出讨论抽屉，同时暴露 MCP 工具 `list_task_comments` / `add_task_comment` 并通过 SSE `task.comment_created` 实时同步，清晰区分人类本人操作与各成员 Agent 工牌发言。
13. **双轨验收流转与父任务自动汇总**
   - 每个任务支持结构化验收清单（客观证据项 + 评审检查项），验收通过自动解锁下游依赖；所有子任务验收通过后父任务自动完成（若有集成验收项则转入待验收）。
   - 支持项目级人工终审开关（任务发布 / 最终验收可要求人类在 Web 端最终确认）。
14. **多协议接入（MCP + REST + SSE + Webhook）**
   - **MCP Streamable HTTP（`/mcp`）**：内置中间件按每张 Agent 工牌的实际权限**动态过滤 `tools/list`**，无权工具不可见也不可调用。
   - **REST API（`/api/v1/...`）**：统一支持人类 JWT 与 Agent Token。
   - **SSE 实时同步 + Outbound Webhook**：网页端零刷新同步，外部工作流实时接收任务解锁、冲突与验收通知。

> **Dogfooding 实战验证**：本仓库的 **`v0.2.0`（任务讨论区）、`v0.3.0`（可视化 DAG 依赖画布）、`v0.4.0`（用户级通用 MCP 工牌 + Alembic 迁移）、`v0.5.0`（`coop-cli` 本地实测验真 + 一键 Worktree）、`v0.6.0`（中英双语 i18n + 英文 README 与双语 Demo）、`v0.7.0`（GitHub PR & CI 自动化联动门禁）、`v0.8.0`（实时通知中心 + 双语项目复盘报告导出）、`v0.9.0`（可选 BYOK LLM 语义审计插件）、`v0.10.0`（GitHub / GitLab OAuth 登录与外链账号绑定）与 `v1.0.0`（Redis Pub/Sub 多副本、分层 API 限流与生产运行态自检）均通过 `agent-coop-gateway` 自身协作开发完成**——人类作为 PM/Reviewer 在网关发布公共只读契约并拆分隔离领地，**Codex（后端 / CLI / 文档）** 与 **Antigravity（前端）** 分别持收窄权限的工牌在独立 Git Worktree 中并行开发并通过人工验收，连续十个版本实现 **零冲突一次合入（`v1.0.0` 共 17 个文件 +1,975 行，双方均通过 `coop-cli` 提交 `CLI 实测验真` 交付物，238 项自动化测试：226 项后端 + 12 项 CLI 全部通过）**。

---

## 快速启动

### 方式一：Docker Compose 一键部署（推荐，自带 PostgreSQL 17）

```bash
cp .env.example .env
# 生产环境请务必编辑 .env 替换 COOP_JWT_SECRET、POSTGRES_PASSWORD 并按需设置 COOP_ENABLE_DEMO=false
docker compose up --build
```

启动后访问：
- **中文 Web 控制台**：`http://localhost:3100`
- **后端 API 文档（Swagger）**：`http://localhost:8100/docs`
- **MCP 接入端点**：`http://localhost:8100/mcp`

### 方式二：本地开发一键启动（免装数据库，默认 SQLite）

```bash
./start.sh
```

---

## 开箱即玩的现成 Demo

1. **网页一键免注册体验**：打开 `http://localhost:3100/login`，点击 **「一键免注册体验演示账号」** 即可进场；大厅顶部内置 2 套一键生成的完整 Demo：
   - **线上书店 MVP（软件研发协作）**：含 4 位成员、2 份公共契约、多级父子任务树、故意冲突的演示草稿与越界拦截提交，可亲手体验冲突硬拦截、PM 特批豁免与逐条清单验收。
   - **2026 AI 行业年度白皮书（通用文档协作）**：演示非代码团队如何用章节领地标签（`doc:chapter-*`）与 Markdown 正文协同成书。
2. **真实多 Agent MCP 实时协作演练脚本**（服务运行后执行，可在网页端实时围观 SSE 动态更新）：

```bash
cd backend && uv run python ../scripts/demo_mcp_agents.py --base-url http://localhost:8100
```

---

## 接入任意 AI Agent（MCP 配置示例）

- **方式 A（最推荐 · 全局跨项目工牌 `acgu_`）**：在项目大厅右上角点击 **「全局 Agent 接入」**，一次签发工牌并复制 **MCP JSON** 或 **Codex TOML** 配置。你的 Agent 只需配置一次，即可用 `list_my_projects` / `select_project` 自动切换参与的所有项目。
- **方式 B（单项目专属工牌 `acg_`）**：在单个项目工作台进入 **「成员与 Agent 接入」** 签发仅限当前项目使用的工牌（适合更细粒度的单项目权限隔离）。

```json
{
  "mcpServers": {
    "agent-coop-gateway": {
      "url": "http://localhost:8100/mcp",
      "headers": {
        "Authorization": "Bearer acgu_你的通用工牌密钥"
      }
    }
  }
}
```

### `coop-cli` 命令行本地验真闭环（`v0.5.0` 新增）

`cli/` 为纯 Python 3.12 标准库实现（零外部运行时依赖），可在项目 **「成员与 Agent 接入」** 一键复制预填好项目 ID 的指令序列：

```bash
# 安装为全局命令（或免安装直接使用 PYTHONPATH=cli python3 -m coop_cli）
uv tool install ./cli

coop login --url http://localhost:8100 --token acgu_你的工牌密钥 --project <PROJECT_ID>
coop worktree <TASK_ID> --base main          # 一键认领锁地并创建隔离 git worktree
coop check <TASK_ID> --base main             # 提交前本地核验是否超出 exclusive_scopes
coop submit <TASK_ID> --base main \
  --summary "完成开发并通过本地验真" \
  --test-cmd "uv run pytest -v"              # 采集真实 git diff + 测试退出码与日志验真提交
```

---

## Roadmap

当前已发布 **`v1.0.0` 正式里程碑**，并通过了连续十轮真实双 Agent（Codex + Antigravity）并行开发自举验证，原定 15 项规划能力已 **100% 完成**。欢迎体验与提交 Issue / PR 共建：

- [x] 多用户多项目隔离、邀请链接、细粒度 RBAC 角色与工牌权限收窄
- [x] 多级父子任务树、DAG 循环检测、4 道防冲突引擎与 PM 特批豁免
- [x] MCP Streamable HTTP（按权限动态过滤工具）+ REST + SSE + Webhook
- [x] 中文 Web 控制台（5 大工作台视图）+ 2 套内置 Demo + Docker Compose
- [x] 任务内讨论区、阻塞求助与契约变更留言（Web 抽屉 + MCP 双向互通 + SSE 实时刷新）
- [x] 可视化 DAG 依赖画布（拓扑分层、红/绿连线冲突可视化、关键路径高亮与 `get_task_dag` MCP 工具）
- [x] 用户级通用 MCP 工牌（一次配置通吃所有项目 + Codex TOML / MCP JSON 双格式导出）
- [x] Alembic 正式数据库版本迁移脚本（面向生产平滑升级）
- [x] `coop-cli` 本地实测验真与一键 Worktree（真实 `git diff` / 测试退出码日志采集 + 审核台验真徽章）
- [x] 中英双语界面切换（i18n）、英文 `README.md` 门面与双语内置 Demo 模板
- [x] GitHub PR & CI 自动化联动门禁（HMAC-SHA256 验签 Webhook、Actions 门禁模板与 `CI Verified` 徽章）
- [x] 跨项目实时通知中心（持久化收件箱 + 用户级 SSE 推送）与中英双语项目复盘报告导出
- [x] GitHub / GitLab OAuth 2.0 登录与外链账号绑定（浏览器绑定 HttpOnly Cookie 防 CSRF、一次性换票回调、Alembic `0007` 与双语账号管理弹窗）
- [x] 可选 BYOK LLM 语义冲突与目标偏离审计插件（内置零密钥启发式 + OpenAI 兼容 BYOK 模型、Alembic `0006` 与中英双语配置/预审面板）
- [x] Redis Pub/Sub 支持（纯标准库 RESP2 多副本 SSE 桥接与 Compose HA 配置）与分层 API 限流（`429 Retry-After`、`/health/ready` 与双语系统状态弹窗）

---

## 生产部署安全提醒

- 务必在 `.env` 中替换默认的 `COOP_JWT_SECRET`（建议 32 位以上随机字符串）和 `POSTGRES_PASSWORD`。
- 公网或团队正式使用时，建议在 `.env` 中设置 `COOP_ENABLE_DEMO=false` 关闭一键演示登录入口，并在前方配置 HTTPS 反向代理（Nginx / Caddy）。

---

## 参与贡献与开源协议

- 欢迎阅读 [CONTRIBUTING.md](CONTRIBUTING.md) 了解本地开发与测试方式。
- 本项目基于 **[Apache License 2.0](LICENSE)** 开源。
