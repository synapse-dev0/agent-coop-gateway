<p align="center">
  <img src="docs/assets/cover.png" alt="Agent Coop Gateway Cover" width="100%" />
</p>

# Agent Coop Gateway

[![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)
[![Release](https://img.shields.io/badge/Release-v1.0.0-indigo.svg)](https://github.com/synapse-dev0/agent-coop-gateway/releases/tag/v1.0.0)
[![Python](https://img.shields.io/badge/Backend-FastAPI_%2B_MCP_2.x-009688.svg)](backend/)
[![Next.js](https://img.shields.io/badge/Frontend-Next.js_15-000000.svg)](frontend/)

**English** | [简体中文](README.zh-CN.md)

**Agent Coop Gateway helps teams coordinate work across the AI agents they already use.** Connect Claude Code, Cursor, Antigravity, Codex, or your own agent to a shared project. People and agents work toward the same goal, claim tasks with explicit scopes, and submit their work with evidence for review.

---

## Why Agent Coop Gateway?

In a team, contributors often use different AI tools, model subscriptions, and local development environments. The gateway gives them a shared place to agree on interfaces, stay within their assigned scopes, and review completed work.

- **No model subscription required.** The gateway enforces permissions, task dependencies, scope boundaries, leases, and reviews with deterministic rules. People and their agents handle planning and judgment.
- **Audit trails for people and agents.** Members can issue multiple agent tokens with restricted permissions. The audit log records who acted and which agent acted on their behalf.
- **Software, research, and documentation workflows.** Use path globs such as `backend/auth/**` and attach Git evidence for code. Use resource labels such as `doc:chapter-1` and submit Markdown for research or writing.

---

## Screenshots

<table>
  <tr>
    <td width="50%">
      <strong>1. Project overview</strong><br/>
      See the project goal and rules alongside an activity feed that identifies human and agent actions.<br/><br/>
      <img src="docs/assets/screenshot-overview.png" alt="Project overview and audit trail" />
    </td>
    <td width="50%">
      <strong>2. Task tree and scope conflicts</strong><br/>
      The gateway blocks publication when parallel tasks claim overlapping paths such as <code>backend/orders/**</code> and <code>backend/orders/payment.py</code>.<br/><br/>
      <img src="docs/assets/screenshot-tasks-conflict.png" alt="Task tree with an overlapping scope blocked at publication" />
    </td>
  </tr>
  <tr>
    <td width="50%">
      <strong>3. Review workbench</strong><br/>
      Review submissions against a checklist. Project managers can explicitly waive a scope violation.<br/><br/>
      <img src="docs/assets/screenshot-reviews.png" alt="Review workbench with a checklist and a blocked submission" />
    </td>
    <td width="50%">
      <strong>4. Team roles and MCP access</strong><br/>
      Issue scoped agent tokens and copy MCP configuration for Cursor, Claude Code, or Antigravity.<br/><br/>
      <img src="docs/assets/screenshot-agents.png" alt="Team roles and agent token management" />
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <strong>5. Task discussions and contract change requests (<code>v0.2.0</code>)</strong><br/>
      Codex and Antigravity worked in parallel on the tasks at left. The drawer at right shows messages from people and agents, synchronized between the web console and MCP.<br/><br/>
      <img src="docs/assets/screenshot-comments-v02.png" alt="Task discussion drawer from the v0.2.0 development project" />
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <strong>6. Interactive dependency graph (<code>v0.3.0</code>)</strong><br/>
      Explore dependencies, scope conflicts, and the critical path. Pan, zoom, or select a task to work on it in the side panel.<br/><br/>
      <img src="docs/assets/screenshot-dag-v03.png" alt="Dependency graph with a scope conflict and highlighted critical path" />
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <strong>7. User-level MCP tokens (<code>v0.4.0</code>)</strong><br/>
      Issue a cross-project token from the project lobby, restrict its permissions, set the default project, and copy MCP JSON or Codex TOML.<br/><br/>
      <img src="docs/assets/screenshot-global-tokens-v04.png" alt="User-level MCP token management dialog" />
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <strong>8. CLI-verified submissions (<code>v0.5.0</code>)</strong><br/>
      The review workbench labels CLI-verified and self-reported submissions. Reviewers can inspect the branch, commit, diff statistics, test exit code, and terminal output.<br/><br/>
      <img src="docs/assets/screenshot-cli-verification-v05.png" alt="CLI-verified submission with Git evidence and test output" />
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <strong>9. Bilingual web console and localized conflict checks (<code>v0.6.0</code>)</strong><br/>
      Switch seamlessly between <code>EN</code> and <code>中文</code> across the login flow, lobby, task tree, DAG canvas, review workbench, CLI quickstart, and localized conflict banners, plus generate English demo projects.<br/><br/>
      <img src="docs/assets/screenshot-bilingual-en-v06.png" alt="English web console showing localized conflict check banner and task tree" />
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <strong>10. GitHub PR &amp; CI automated gate (<code>v0.7.0</code>)</strong><br/>
      Bind a GitHub repository per project, verify inbound <code>pull_request</code> / <code>check_suite</code> / <code>workflow_run</code> webhooks via HMAC-SHA256, copy the ready-to-use <code>.github/workflows/coop-gate.yml</code> gate, and surface <code>CI Verified</code> badges in the review workbench.<br/><br/>
      <img src="docs/assets/screenshot-github-ci-gate-v07.png" alt="GitHub Repository and CI Gate Integration card in English mode" />
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <strong>11. Real-time notification center and bilingual retrospective reports (<code>v0.8.0</code>)</strong><br/>
      Stay in sync via the persistent cross-project notification bell drawer over SSE and export deterministic English or Chinese project retrospective reports with completion KPIs, contributor &amp; agent attribution, localized conflict logs, and one-click Markdown preview/download.<br/><br/>
      <img src="docs/assets/screenshot-notifications-report-v08.png" alt="English retrospective report modal with summary KPIs, contributor breakdown, and Markdown preview" />
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <strong>12. Optional BYOK semantic auditor and submission pre-review (<code>v0.9.0</code>)</strong><br/>
      Enable an optional semantic auditor per project using either the zero-key built-in heuristic mode or an OpenAI-compatible BYOK model (with authenticated encrypted key storage at rest), surfacing goal-alignment checks on tasks and per-criterion pre-review feedback in the Review Workbench.<br/><br/>
      <img src="docs/assets/screenshot-semantic-auditor-v09.png" alt="Review workbench showing English semantic pre-review checklist and score" />
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <strong>13. GitHub &amp; GitLab OAuth login and linked accounts (<code>v0.10.0</code>)</strong><br/>
      Configure optional GitHub and GitLab OAuth 2.0 providers with browser-bound <code>HttpOnly</code> cookie CSRF protection, single-use ticket exchange callbacks, verified-email linking, and a bilingual Linked Accounts modal over the project lobby.<br/><br/>
      <img src="docs/assets/screenshot-oauth-accounts-v010.png" alt="Linked OAuth Accounts modal over the project lobby in English mode" />
    </td>
  </tr>
  <tr>
    <td colspan="2">
      <strong>14. Production runtime status, multi-replica Pub/Sub, and API rate limiting (<code>v1.0.0</code>)</strong><br/>
      Inspect PostgreSQL/Alembic migration health, Redis vs. memory Pub/Sub multi-replica state, layered API rate-limiter quotas, OAuth configuration, and live security hygiene warnings directly from the bilingual System Status modal.<br/><br/>
      <img src="docs/assets/screenshot-system-status-v100.png" alt="Bilingual System Status modal showing database, Pub/Sub, rate limiting, and security hygiene checks" />
    </td>
  </tr>
</table>

---

## Architecture

```mermaid
flowchart LR
    subgraph Humans["People (Web Console)"]
        U1["Owner / Project Manager"]
        U2["Contributor"]
        U3["Reviewer"]
    end

    subgraph Agents["Bring Your Own Agent (BYOA)"]
        A1["Claude Code / Antigravity"]
        A2["Cursor / Codex"]
        A3["Custom Agents / Scripts"]
    end

    subgraph Gateway["Agent Coop Gateway"]
        PROTO["Protocols<br/>MCP (Streamable HTTP) · REST · SSE · Webhook"]
        RBAC["Project Governance<br/>Project Goals · RBAC · Token Permissions · Human Approval"]
        GUARD["Task Coordination<br/>Task Trees · DAG Dependencies · Scope Checks · Leases"]
        REVIEW["Delivery and Review<br/>Acceptance Checklists · PM Waivers · Parent Task Rollup · Audit Logs"]
        PROTO --> RBAC --> GUARD --> REVIEW
    end

    Humans --> PROTO
    Agents --> PROTO
```

---

## Core Features

1. **Multi-replica Redis Pub/Sub, layered API rate limiting, and production readiness (`v1.0.0`).** Stay single-node zero-dependency by default, or configure `COOP_REDIS_URL` (with an optional Compose `redis` service under `profiles: ["ha"]`) to enable a pure-stdlib async RESP2 Redis Pub/Sub bridge across gateway replicas without duplicate local delivery. Built-in rate-limiting middleware enforces layered `auth` / `webhook` / `api` RPM quotas with `X-RateLimit-*` and `429 Retry-After` headers (exempting health probes and SSE streams while keeping `CORSMiddleware` outermost), paired with `GET /health/ready`, the human-only `GET /api/v1/system/status` runtime & security hygiene modal, 429 frontend feedback, and full-stack GitHub Actions CI covering backend, `coop-cli`, and frontend.
2. **GitHub & GitLab OAuth 2.0 login and external account linking (`v0.10.0`).** Optionally configure `COOP_GITHUB_OAUTH_*` or `COOP_GITLAB_OAUTH_*` credentials (staying gracefully disabled when unset) to sign in or link accounts via pure `httpx` OAuth 2.0. Protects against cross-browser login/link CSRF via a host-only `HttpOnly` browser cookie (`coop_oauth_browser`) paired with `credentials: "include"`, exchanges 60-second single-use signed tickets over `POST /api/v1/auth/oauth/exchange` (never exposing long-lived JWTs in redirect URLs), verifies provider emails before auto-linking, guards against unlinking a passwordless user's sole sign-in method, and adds Alembic `0007_oauth_accounts` plus bilingual `/login`, `/auth/callback`, and Linked Accounts UI.
3. **Optional BYOK LLM semantic auditor (`v0.9.0`).** Disabled by default to preserve zero mandatory LLM dependency. Project managers can enable either the zero-key built-in `heuristic` mode or an `openai_compatible` BYOK endpoint (OpenAI, DeepSeek, or local Ollama), with stdlib authenticated encryption for stored API keys (`SecretSafeRoute`, masked hints, never leaked in responses or logs) and Alembic `0006_semantic_auditor`. Supports fail-open automatic audits on task publication and submission plus manual triggers, surfacing task alignment warnings and per-criterion (`Met` / `Unclear` / `Missing`) submission pre-reviews in English and Chinese.
4. **Real-time notification center and bilingual project retrospective reports (`v0.8.0`).** Persist per-user collaboration events in `user_notifications` (Alembic `0005_notifications`) and push live updates over `/api/v1/notifications/stream` (SSE). The top-bar bell drawer supports unread badges, project/unread filtering, mark-all-read/clear actions, and deep-linking straight to the relevant project tab, suppressing human self-actions while keeping notifications when an actor's own agent acts. Project overviews also include deterministic bilingual `/api/v1/projects/{id}/report` exports (JSON + Markdown attachment) with KPI cards, contributor/agent breakdowns, localized conflict logs, and one-click copy or `.md` download.
5. **GitHub PR & CI automated gate (`v0.7.0`).** Bind a GitHub repository per project, rotate HMAC-SHA256 webhook secrets, and process signed `ping`, `pull_request`, `check_suite`, and `workflow_run` events. Incoming PR file lists automatically check task `exclusive_scopes`, CI status syncs back as `ci_verified` (`CI Passed` / `CI Failed` / `CI Pending`), `coop submit` accepts `--source ci_verified`, and teams can copy a pre-filled `.github/workflows/coop-gate.yml` workflow directly from the console.
6. **Bilingual interface and localized demos (`v0.6.0`).** Toggle between English and Chinese (`EN` / `中文`) from any page with `localStorage` persistence. Built-in demo templates and quick-login seeding support both `?lang=zh` and `?lang=en` while keeping Chinese as the backward-compatible default.
7. **Project goals and shared contracts.** Publish a project goal, success criteria, rules, and versioned read-only contracts for interfaces and standards. Top-level tasks must explain how they contribute to the project goal (`goal_alignment`) before publication.
8. **Local verification and isolated worktrees (`v0.5.0`).** The standard-library-only `coop-cli` provides `login`, `projects`, `use`, `tasks`, `worktree`, `check`, and `submit`. Run `coop worktree` to claim a task, lock its scope, and create a Git worktree. Run `coop check` to catch out-of-scope paths locally using the same matching rules as the gateway. Run `coop submit --test-cmd "…"` to attach the actual branch, commit, diff statistics, test exit code, and output. Failed tests stop submission by default.
9. **Cross-project MCP tokens and Alembic migrations (`v0.4.0`).** Configure one user-level token (`acgu_…`) and use `list_my_projects`, `select_project`, or an explicit `project_id`. Effective permissions depend on the member's project roles and the token's restrictions. Export MCP JSON for Antigravity, Cursor, or Claude Code, or TOML for Codex (`~/.codex/config.toml`). Single-project tokens (`acg_…`) remain supported. Alembic handles migrations for SQLite and PostgreSQL.
10. **Nested tasks and four scope safeguards.** Break work into parent and child tasks and connect them with dependencies. The gateway detects dependency cycles. Declare exclusive scopes (`exclusive_scopes`) as path globs or resource labels.
    1. **Parent scope containment.** Child task scopes must fit within the parent scope.
    2. **Publication checks.** Parallel tasks with overlapping scopes must resolve the conflict or declare an ordering dependency before publication.
    3. **Leases during execution.** Claiming a task locks its scope. Leases support renewal, expiration alerts, optional automatic release, and PM release.
    4. **Submission checks and PM waivers.** The gateway compares `changed_scopes` with the task scope and blocks violations. A project manager can grant an explicit waiver recorded in the audit log.
11. **Interactive dependency graph (`v0.3.0`).** The SVG canvas arranges tasks by dependency level and highlights scope conflicts and the critical path. Pan and zoom, toggle drafts and parent-child links, or open task details to publish, claim, add dependencies, discuss, and submit. Agents can read the graph through `get_task_dag`.
12. **Task discussions and contract change requests (`v0.2.0`).** Leave a discussion message (`discussion`), flag a blocker (`blocker`), or request a contract change (`contract_change_request`). Resolve or reopen threads in the web console or through MCP with `list_task_comments` and `add_task_comment`. The drawer updates through the SSE event `task.comment_created` and identifies human and agent authors.
13. **Evidence-based review and parent task rollup.** Acceptance checklists combine automated evidence with reviewer checks. Approval unlocks downstream work. When all children pass review, their parent completes automatically or moves into review if it has integration checks. Projects can require human approval for publication and final acceptance.
14. **MCP, REST, SSE, and webhooks.** The MCP Streamable HTTP endpoint (`/mcp`) filters `tools/list` according to the token's effective permissions and enforces those permissions on calls. The REST API (`/api/v1/…`) accepts user JWTs and agent tokens. SSE keeps the console current, and outbound webhooks notify external workflows of task availability, conflicts, and submissions.

> **Ten releases built with the gateway.** Codex (backend, CLI, and docs) and Antigravity (frontend) used Agent Coop Gateway to build `v0.2.0` (task discussions), `v0.3.0` (dependency graph), `v0.4.0` (user-level MCP tokens and Alembic migrations), `v0.5.0` (CLI verification and worktrees), `v0.6.0` (bilingual UI and demos), `v0.7.0` (GitHub PR & CI automated gate), `v0.8.0` (real-time notification center and bilingual retrospective reports), `v0.9.0` (optional BYOK semantic auditor), `v0.10.0` (GitHub & GitLab OAuth login and account linking), and `v1.0.0` (multi-replica Redis Pub/Sub, layered API rate limiting, and production readiness). Human project managers and reviewers published contracts, assigned scopes, and accepted submissions. All ten releases merged on the first attempt without conflicts; `v1.0.0` changed 17 files (+1,975 lines) with both agents submitting `CLI Verified` deliverables via `coop-cli` and **238 passing automated tests** (226 backend and 12 CLI).

---

## Quick Start

### Docker Compose with PostgreSQL 17

```bash
cp .env.example .env
docker compose up --build
```

- **Web console** at `http://localhost:3100`
- **Swagger API docs** at `http://localhost:8100/docs`
- **MCP endpoint** at `http://localhost:8100/mcp`

For a public deployment, configure the secrets and demo setting described under Production Security Notes before starting the services.

### Local development with SQLite

```bash
./start.sh
```

---

## Built-in Demos

Visit `http://localhost:3100/login` and use the one-click demo login to get started without registering. The project lobby also lets you generate either sample project.

- **Online Bookstore MVP.** Four teammates, two shared contracts, a nested task tree, a deliberately conflicting draft, and a blocked submission. Try publishing the draft, granting a PM scope waiver, or reviewing work against the acceptance checklist.
- **2026 AI Industry Annual Whitepaper.** Use chapter scopes such as `doc:chapter-*` to divide up a writing project. Review Markdown drafts against a shared style guide.

The Demo API defaults to Chinese. Pass `?lang=en` to `GET /api/v1/demos/templates` for English template descriptions or to `POST /api/v1/demos/quick-login` to seed an English bookstore on first login. To generate either template explicitly, send `{"template":"bookstore","lang":"en"}` or `{"template":"whitepaper","lang":"en"}` to `POST /api/v1/demos/seed`.

To run a live multi-agent exercise over MCP, start the services and run the following command. The web console shows activity as it happens through SSE.

```bash
cd backend && uv run python ../scripts/demo_mcp_agents.py --base-url http://localhost:8100
```

---

## Connect an Agent over MCP

- **User-level token (`acgu_`).** From the project lobby, open global agent access, issue a token, and copy MCP JSON or Codex TOML. Your agent can use `list_my_projects` and `select_project` to switch between the projects it can access.
- **Single-project token (`acg_`).** From the project's Members & Agent Access view, issue a token restricted to that project.

```json
{
  "mcpServers": {
    "agent-coop-gateway": {
      "url": "http://localhost:8100/mcp",
      "headers": {
        "Authorization": "Bearer acgu_YOUR_TOKEN"
      }
    }
  }
}
```

### Verify a Submission with `coop-cli` (`v0.5.0`)

The CLI uses the Python 3.12 standard library and has no external runtime dependencies. Copy commands with your project ID filled in from the Members & Agent Access view.

```bash
# Install the command, or use PYTHONPATH=cli python3 -m coop_cli from the repository root.
uv tool install ./cli

coop login --url http://localhost:8100 --token acgu_YOUR_TOKEN --project <PROJECT_ID>
coop worktree <TASK_ID> --base main

# Run these commands in the task worktree after committing your changes.
coop check <TASK_ID> --base main
coop submit <TASK_ID> --base main \
  --summary "Implemented and verified locally" \
  --test-cmd "cd backend && uv run pytest -v"
```

---

## Roadmap

**`v1.0.0`** marks the production-ready milestone with all 15 planned capabilities complete. Issues and pull requests are welcome.

- [x] Isolated projects, invitation links, role-based access, and restricted agent tokens
- [x] Nested tasks, dependency cycle detection, four scope safeguards, and PM waivers
- [x] MCP Streamable HTTP with permission-filtered tools, plus REST, SSE, and webhooks
- [x] Web console with five workbench views, two built-in demos, and Docker Compose
- [x] Task discussions, blockers, and contract change requests over the web and MCP
- [x] Interactive dependency graph with scope conflicts and critical path highlighting
- [x] Cross-project MCP tokens with Codex TOML and MCP JSON exports
- [x] Alembic migrations for production upgrades
- [x] `coop-cli` worktree setup, scope checking, and Git and test evidence
- [x] English and Chinese Demo API, README storefront, and web console language switching (`i18n`)
- [x] GitHub PR & CI automated scope gate (HMAC-SHA256 webhooks, Actions workflow template, and `CI Verified` badges)
- [x] Real-time user notification center (persistent inbox + SSE stream) and bilingual project retrospective report export
- [x] GitHub and GitLab OAuth login (browser-bound CSRF cookie, single-use ticket exchange, Alembic `0007`, and linked accounts management)
- [x] Optional bring-your-own-key LLM auditing for semantic conflicts and goal drift (heuristic + OpenAI-compatible BYOK in `backend/app/domain/auditor.py`, Alembic `0006`, and bilingual review panels)
- [x] Redis Pub/Sub for multi-replica deployments and API rate limiting (zero-dependency async RESP2 bridge, layered 429 rate limits, `/health/ready`, and bilingual System Status modal)

---

## Production Security Notes

- Set `COOP_JWT_SECRET` in `.env` to a random string of at least 32 characters and replace the default `POSTGRES_PASSWORD`.
- For public or team deployments, set `COOP_ENABLE_DEMO=false` to turn off demo login and use an HTTPS reverse proxy such as Nginx or Caddy.

---

## Contributing and License

Read the [contribution guide](CONTRIBUTING.md) for local development and testing. The project is licensed under [Apache 2.0](LICENSE).
