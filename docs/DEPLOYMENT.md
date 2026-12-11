# Deployment & Release Guide

Agent Coop Gateway uses a single-entry reverse proxy (**Caddy**) so the web console, REST API (`/api/*`), MCP endpoint (`/mcp`), and health checks (`/health/ready`) all share one origin. Team members connect directly without cloning the repository or managing CORS.

---

## 1. Team Self-Hosting (No Source Clone Required)

On any Linux/macOS server with Docker Compose v2:

```bash
curl -fsSL https://raw.githubusercontent.com/synapse-dev0/agent-coop-gateway/main/deploy/install.sh | bash
cd agent-coop-gateway
docker compose up -d
```

`install.sh` downloads [deploy/docker-compose.yml](../deploy/docker-compose.yml), [deploy/Caddyfile](../deploy/Caddyfile), and generates random `COOP_JWT_SECRET` and `POSTGRES_PASSWORD` values in `.env` with `COOP_ENABLE_DEMO=false`.

### HTTP / LAN Deployment

If users connect via a LAN IP (e.g., `http://192.168.1.50:8080`), update `.env`:

```dotenv
COOP_SITE_ADDRESS=:8080
COOP_PUBLIC_URL=http://192.168.1.50:8080
```

Then restart:

```bash
docker compose up -d
```

### Automatic HTTPS with a Domain

Point your domain's DNS A/AAAA record to the server, update `.env`:

```dotenv
COOP_SITE_ADDRESS=coop.example.com
COOP_PUBLIC_URL=https://coop.example.com
```

And start with the HTTPS override (ports `80` and `443`):

```bash
docker compose -f docker-compose.yml -f docker-compose.https.yml up -d
```

### Multi-Replica Redis Pub/Sub (Optional)

Enable the `ha` Compose profile and set `COOP_REDIS_URL=redis://redis:6379/0` in `.env`:

```bash
docker compose --profile ha up -d
```

---

## 2. One-Click Cloud Deployment (Render)

[render.yaml](../render.yaml) builds the all-in-one image ([deploy/Dockerfile.allinone](../deploy/Dockerfile.allinone)), provisions a managed PostgreSQL database, generates `COOP_JWT_SECRET`, and exposes the unified gateway at `https://<service>.onrender.com`.

- Web console: `https://<service>.onrender.com`
- MCP endpoint: `https://<service>.onrender.com/mcp`

> For a private team instance on Render, set `COOP_ENABLE_DEMO=false` in the Render dashboard environment variables.

---

## 3. Hosting a Public Live Demo with Daily Reset

To run a public evaluation sandbox using the prebuilt images:

```bash
docker compose -f docker-compose.yml -f docker-compose.demo.yml up -d
```

To reset demo data daily at 04:00 via cron:

```cron
0 4 * * * cd /opt/agent-coop-gateway && ./reset-demo.sh >> /var/log/coop-demo-reset.log 2>&1
```

---

## 4. Team Member CLI Installation

Once `agent-coop-gateway-cli` is published to PyPI, contributors install `coop` without cloning the repository:

```bash
uv tool install agent-coop-gateway-cli
# or: pipx install agent-coop-gateway-cli
```

---

## 5. Maintainer Release Checklist

1. **PyPI Trusted Publisher**: On PyPI (`https://pypi.org/manage/account/publishing/`), add a pending publisher for project `agent-coop-gateway-cli`, repository `synapse-dev0/agent-coop-gateway`, workflow `publish-cli.yml`, and environment `pypi`.
2. **GHCR Package Visibility**: After the first run of [release-images.yml](../.github/workflows/release-images.yml), ensure `agent-coop-gateway`, `agent-coop-gateway-backend`, and `agent-coop-gateway-frontend` are set to **Public** under GitHub Packages so teams can pull without `docker login ghcr.io`.
3. **Publish a Release**: Push a semver tag (e.g., `git tag v1.0.1 && git push origin v1.0.1`) to trigger both multi-arch GHCR builds (`linux/amd64`, `linux/arm64`) and the `agent-coop-gateway-cli` PyPI release.
