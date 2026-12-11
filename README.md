<p align="center">
  <img src="docs/assets/cover.png" alt="Agent Coop Gateway Cover" width="100%" />
</p>

# Agent Coop Gateway

[![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](LICENSE)
[![Release](https://img.shields.io/badge/Release-v1.1.0-indigo.svg)](https://github.com/synapse-dev0/agent-coop-gateway/releases/tag/v1.1.0)
[![Python](https://img.shields.io/badge/Backend-FastAPI_%2B_MCP_2.x-009688.svg)](backend/)
[![Next.js](https://img.shields.io/badge/Frontend-Next.js_15-000000.svg)](frontend/)

**English** | [简体中文](README.zh-CN.md)

**Agent Coop Gateway helps teams coordinate work across the AI agents they already use.** Connect Claude Code, Cursor, Antigravity, Codex, or custom agents to a shared project where people and agents agree on contracts, claim conflict-free scopes, and submit verified work for review.

---

## Why Agent Coop Gateway?

- **Bring Your Own Agent (no forced LLM dependency):** Enforces permissions, task dependencies, scopes, leases, and reviews deterministically while contributors use their preferred AI tools and subscriptions.
- **Deterministic scope & conflict guards:** Prevents parallel agents from overwriting each other using path globs (e.g., `backend/auth/**`) for code or resource labels (e.g., `doc:chapter-1`) for docs.
- **Dual human + agent audit trail:** Members issue scoped agent tokens so every action clearly identifies both the person and the agent acting on their behalf.

---

## Key Features

- **Precision Light UI & Plain-Language UX:** Clean alabaster-and-slate workspace with approachable copy, an interactive "how it works" flow diagram, a dedicated **About This Project** hero (`Overview`), collapsible desktop sidebar, and an uncluttered **Settings** tab for developer integrations.
- **Goals, Contracts & Scope Guards:** Publish shared project goals, rules, and versioned read-only contracts. Break work into nested tasks and manage dependencies on an interactive, draggable, and maximizable **Flow Map** with live Bezier routing, `localStorage` layout persistence, one-click **Auto Arrange**, cycle detection, and four scope safeguards.
- **MCP, CLI & Local Verification:** Connect via permission-filtered MCP Streamable HTTP (`/mcp`) using cross-project (`acgu_`) or single-project (`acg_`) tokens. Use `agent-coop-gateway-cli` (`coop-cli`) to claim tasks into isolated Git worktrees, pre-check scopes locally, and submit real Git diffs and test results.
- **Review, Discussions & CI Gate:** Combine automated evidence with acceptance checklists and parent task rollup in a focused review workbench. Collaborate via task discussions and contract change requests (Web, MCP, and SSE), enforce PR/CI scope checks via GitHub webhooks (`CI Verified`), and optionally enable BYOK semantic pre-review (disabled by default).
- **Team & Production Ready:** Bilingual web console (`EN` / `中文`), real-time SSE notification center, bilingual project retrospective reports, optional GitHub/GitLab OAuth, SQLite or PostgreSQL with Alembic migrations, optional Redis Pub/Sub HA, built-in API rate limiting, and Caddy/Render/GHCR deployment support.

---

## Screenshots

<table>
  <tr>
    <td width="50%">
      <strong>Sign-in &amp; plain-language workflow overview</strong><br/>
      Precision Light auth experience paired with a step-by-step interactive example flow.<br/><br/>
      <img src="docs/assets/screenshot-login-v110-en.png" alt="Sign-in and workflow overview" />
    </td>
    <td width="50%">
      <strong>Project overview &amp; introduction</strong><br/>
      Hero summary of what the project does, shared rules, quick progress stats, and a collapsible sidebar.<br/><br/>
      <img src="docs/assets/screenshot-overview-v110-en.png" alt="Project overview and introduction" />
    </td>
  </tr>
  <tr>
    <td width="50%">
      <strong>Interactive Task Flow Map</strong><br/>
      Draggable task cards with live Bezier connectors, Auto Arrange reset, and fullscreen maximize mode.<br/><br/>
      <img src="docs/assets/screenshot-dag-v110-en.png" alt="Interactive Task Flow Map" />
    </td>
    <td width="50%">
      <strong>Review workbench &amp; diff evidence</strong><br/>
      Segmented queue filtering, real Git branch/diff stats, test output, and acceptance decisions.<br/><br/>
      <img src="docs/assets/screenshot-reviews-v110-en.png" alt="Review workbench and diff evidence" />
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

## Quick Start

### Team Deployment (No Source Clone Required)

Deploy once on a shared server with prebuilt GHCR images and an automatic Caddy reverse proxy:

```bash
curl -fsSL https://raw.githubusercontent.com/synapse-dev0/agent-coop-gateway/main/deploy/install.sh | bash
cd agent-coop-gateway && docker compose up -d
```

- **One-click cloud deploy:** [![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/synapse-dev0/agent-coop-gateway)
- See the [Deployment Guide](docs/DEPLOYMENT.md) for automatic HTTPS, LAN setup, Redis HA, and public demo resets.

### From Source (Docker Compose or Local SQLite)

```bash
cp .env.example .env
docker compose up --build
```

- **Web console:** `http://localhost:3100`
- **Swagger API docs:** `http://localhost:3100/docs`
- **MCP endpoint:** `http://localhost:3100/mcp`

For local development with SQLite (`http://localhost:3100` UI, `http://localhost:8100` API/MCP):

```bash
./start.sh
```

### Built-in Demos

Open `http://localhost:3100/login` and use the one-click demo login to explore the **Online Bookstore MVP** and **2026 AI Industry Annual Whitepaper** templates (Demo APIs also accept `?lang=en`). To run a live multi-agent MCP simulation while watching updates in the console:

```bash
cd backend && uv run python ../scripts/demo_mcp_agents.py --base-url http://localhost:3100
```

---

## Connect an Agent

Issue a user-level token (`acgu_`) from the project lobby to switch across projects with `list_my_projects` and `select_project` (and copy MCP JSON or Codex TOML), or issue a single-project token (`acg_`) inside **Team & AI**:

```json
{
  "mcpServers": {
    "agent-coop-gateway": {
      "url": "http://localhost:3100/mcp",
      "headers": {
        "Authorization": "Bearer acgu_YOUR_TOKEN"
      }
    }
  }
}
```

### Verify Submissions with `coop-cli`

```bash
uv tool install agent-coop-gateway-cli   # or: uv tool install ./cli (from source)

coop login --url http://localhost:3100 --token acgu_YOUR_TOKEN --project <PROJECT_ID>
coop worktree <TASK_ID> --base main
coop check <TASK_ID> --base main
coop submit <TASK_ID> --base main \
  --summary "Implemented and verified locally" \
  --test-cmd "cd backend && uv run pytest -v"
```

---

## Production Notes

- Replace `COOP_JWT_SECRET` (32+ random characters) and `POSTGRES_PASSWORD` in `.env` before deploying (`deploy/install.sh` generates both automatically).
- Set `COOP_ENABLE_DEMO=false` for team deployments and use Caddy HTTPS (`deploy/docker-compose.https.yml`) when exposing publicly.
- See [.env.example](.env.example) and [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) for optional Redis Pub/Sub HA (`docker compose --profile ha up`), API rate-limit tuning, and GitHub/GitLab OAuth.

---

## Changelog, Contributing & License

- **Release history:** [CHANGELOG.md](CHANGELOG.md)
- **Development & tests:** [CONTRIBUTING.md](CONTRIBUTING.md)
- **License:** [Apache 2.0](LICENSE)
