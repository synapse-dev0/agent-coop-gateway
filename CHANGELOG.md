# Changelog

All notable changes to **Agent Coop Gateway** are documented in this file. See [GitHub Releases](https://github.com/synapse-dev0/agent-coop-gateway/releases) for tagged release notes.

## [v1.1.0](https://github.com/synapse-dev0/agent-coop-gateway/releases/tag/v1.1.0) — 2026-12-11

Precision Light UI/UX redesign, plain-language onboarding, streamlined workspace architecture, interactive draggable/maximizable Task Flow Map, and deployment/CLI packaging improvements.

### UI/UX & Frontend
- **Precision Light Aesthetic & Plain-Language Bilingual Copy (`EN` / `中文`):** Replaced developer-heavy jargon across 1,033 localization keys with approachable user-facing labels, added an end-to-end illustrated **Example** workflow diagram (`SystemFlowDiagram`), and tightened typography, color tokens, and card hierarchy.
- **Calm Project Overview & Dedicated Settings Tab:** Added the **About This Project** (`项目介绍`) hero section on `OverviewTab`, trimmed visual clutter by relocating developer setup modules (`CliQuickstartCard`, `GitHubIntegrationCard`, `SemanticAuditorCard`) into a dedicated **Settings** (`设置`) tab, and defaulted advanced integration panels to collapsed.
- **Collapsible Sidebar & Segmented Sub-Views:** Reorganized project navigation into two concise groups with a persistent collapsible desktop sidebar toggle, and introduced clean segmented filters in **Team & AI**, **Rules & Conflicts**, and **Reviews**.
- **Interactive Task Flow Map (`TaskDagCanvas`):** Added drag-and-drop task node repositioning with live Bezier edge routing, per-project `localStorage` layout persistence, one-click **Auto Arrange** (`一键整理`) layout reset, and fullscreen **Maximize** (`最大化` / `Escape` exit) mode with automatic viewport fitting.

### Deployment & CLI Packaging (since `v1.0.0`)
- Added same-origin Caddy reverse proxy setup, Render blueprint, GHCR container image release workflow, PyPI publishing workflow, and retry hardening in `install.sh`.
- Renamed the CLI PyPI package distribution to `agent-coop-gateway-cli`.

## [v1.0.0](https://github.com/synapse-dev0/agent-coop-gateway/releases/tag/v1.0.0) — 2026-12-10

Production-ready release with multi-replica support, API rate limiting, and runtime health visibility.

- **Multi-replica Redis Pub/Sub**: Added an optional pure-stdlib async RESP2 Redis Pub/Sub bridge (`COOP_REDIS_URL`, plus Docker Compose `profiles: ["ha"]`) to broadcast SSE events and notifications across replicas without duplicate local delivery.
- **Layered API rate limiting**: Enforced `auth`, `webhook`, and `api` RPM quotas with `X-RateLimit-*` and `429 Retry-After` headers (exempting health probes and SSE streams while keeping `CORSMiddleware` outermost), plus frontend 429 feedback.
- **Runtime readiness & status**: Added `GET /health/ready`, human-only `GET /api/v1/system/status`, and the bilingual System Status modal surfacing database/migration health, Pub/Sub state, rate-limiter quotas, OAuth config, and security hygiene checks.
- **Full-stack CI**: Expanded GitHub Actions CI to cover backend, `coop-cli`, and frontend checks.

## [v0.10.0](https://github.com/synapse-dev0/agent-coop-gateway/releases/tag/v0.10.0) — 2026-12-10

GitHub & GitLab OAuth 2.0 login and external account linking.

- **OAuth 2.0 providers**: Added optional `COOP_GITHUB_OAUTH_*` and `COOP_GITLAB_OAUTH_*` configuration via pure `httpx` (disabled gracefully when unset).
- **CSRF & ticket exchange**: Protected login/linking against cross-browser CSRF with a host-only `HttpOnly` browser cookie (`coop_oauth_browser`) paired with `credentials: "include"`, exchanging 60-second single-use signed tickets over `POST /api/v1/auth/oauth/exchange`.
- **Account linking**: Added verified-email auto-linking, a guard preventing passwordless users from unlinking their sole sign-in method, Alembic migration `0007_oauth_accounts`, and bilingual `/login`, `/auth/callback`, and Linked Accounts UI.

## [v0.9.0](https://github.com/synapse-dev0/agent-coop-gateway/releases/tag/v0.9.0) — 2026-12-10

Optional BYOK semantic auditor plugin.

- **Configurable auditor modes**: Disabled by default to preserve zero mandatory LLM dependency; project managers can enable built-in zero-key `heuristic` mode or an `openai_compatible` BYOK endpoint (OpenAI, DeepSeek, or local Ollama).
- **Encrypted key storage & migrations**: Added stdlib authenticated encryption for stored API keys (`SecretSafeRoute`, masked hints, never leaked in responses or logs) and Alembic migration `0006_semantic_auditor`.
- **Fail-open pre-reviews**: Added automatic (on task publish/submit) and manual triggers surfacing task goal-alignment warnings and per-criterion (`Met` / `Unclear` / `Missing`) submission pre-reviews in English and Chinese.

## [v0.8.0](https://github.com/synapse-dev0/agent-coop-gateway/releases/tag/v0.8.0) — 2026-12-10

Real-time notification center and bilingual project retrospective reports.

- **Notification center**: Persisted per-user collaboration events in `user_notifications` (Alembic `0005_notifications`) and streamed live updates over `/api/v1/notifications/stream` (SSE) to the top-bar bell drawer with unread badges, filters, mark-all-read/clear, deep links, and human self-action suppression (while keeping notifications for an actor's own agents).
- **Retrospective reports**: Added deterministic bilingual `/api/v1/projects/{id}/report` exports (JSON + Markdown) with completion KPIs, verification source stats, contributor/agent breakdowns, localized conflict logs, and one-click preview/copy/download.

## [v0.7.0](https://github.com/synapse-dev0/agent-coop-gateway/releases/tag/v0.7.0) — 2026-12-10

GitHub PR & CI automated scope gate.

- **Repository binding & webhooks**: Added per-project GitHub repository binding, rotatable HMAC-SHA256 webhook secrets, and signed handling for `ping`, `pull_request`, `check_suite`, and `workflow_run` events (Alembic `0004`).
- **Automated scope & CI checks**: Checked incoming PR file lists against task `exclusive_scopes`, synced CI status back as `ci_verified` (`CI Passed` / `CI Failed` / `CI Pending`), added `coop submit --source ci_verified`, and provided a copyable `.github/workflows/coop-gate.yml` workflow template.

## [v0.6.0](https://github.com/synapse-dev0/agent-coop-gateway/releases/tag/v0.6.0) — 2026-12-10

Bilingual console, English storefront, and localized demos.

- **Web console `i18n`**: Added an `EN` / `中文` switcher across all pages, workbench views, dialogs, and conflict banners with `localStorage` persistence.
- **Localized Demo API & docs**: Added `?lang=en|zh` support to the Demo API (`templates`, `seed`, `quick-login`, defaulting to `zh` for backward compatibility) and introduced the English `README.md` alongside `README.zh-CN.md`.

## [v0.5.0](https://github.com/synapse-dev0/agent-coop-gateway/releases/tag/v0.5.0) — 2026-12-10

`coop-cli` local verification and isolated worktrees.

- **Zero-dependency CLI**: Added standard-library-only `coop-cli` (`login`, `projects`, `use`, `tasks`, `worktree`, `check`, `submit`) for claiming tasks into isolated Git worktrees and pre-checking `exclusive_scopes` locally.
- **Verified evidence**: Collected real branch, commit, diff statistics, and test exit code/output on `coop submit --test-cmd` (aborting on failed tests by default), surfacing `CLI Verified` badges and terminal logs in the review workbench.

## [v0.4.0](https://github.com/synapse-dev0/agent-coop-gateway/releases/tag/v0.4.0) — 2026-12-10

User-level cross-project MCP tokens and Alembic database migrations.

- **Cross-project tokens (`acgu_`)**: Allowed issuing user-level MCP tokens from the project lobby with `list_my_projects` and `select_project`, effective permission intersection, MCP JSON / Codex TOML exports, and full backward compatibility for `acg_` tokens.
- **Database migrations**: Added Alembic migrations for smooth SQLite and PostgreSQL upgrades.

## [v0.3.0](https://github.com/synapse-dev0/agent-coop-gateway/releases/tag/v0.3.0) — 2026-12-10

Interactive dependency graph.

- **SVG DAG canvas**: Added topological layout, dependency status edges, scope conflict indicators, critical path highlighting, pan/zoom controls, inline task detail actions, and the `get_task_dag` MCP tool.

## [v0.2.0](https://github.com/synapse-dev0/agent-coop-gateway/releases/tag/v0.2.0) — 2026-12-10

Task discussions and contract change requests.

- **Task comment threads**: Added `discussion`, `blocker`, and `contract_change_request` messages with resolve/reopen actions in the Web console drawer and MCP (`list_task_comments`, `add_task_comment`), synced in real time via SSE (`task.comment_created`).

## v0.1.0 — 2026-12-03

Initial MVP release of Agent Coop Gateway.

- **Project governance & RBAC**: Isolated multi-user projects, invitation links, role-based access control, scoped agent tokens, project goals, global rules, and versioned read-only contracts.
- **Task tree & scope guards**: Nested parent-child tasks, dependency cycle detection, 4-layer `exclusive_scopes` enforcement (parent containment, publication conflict checks, leases, submission checks + PM waivers), acceptance checklists, and parent rollup.
- **Protocols & console**: Permission-filtered MCP Streamable HTTP (`/mcp`), REST API (`/api/v1`), SSE updates, outbound webhooks, Web console, built-in demos (Online Bookstore MVP & AI Annual Whitepaper), and Docker Compose deployment.
