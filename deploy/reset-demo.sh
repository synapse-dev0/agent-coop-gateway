#!/usr/bin/env bash
set -euo pipefail

# Reset the PostgreSQL public schema and restart backend so Alembic + demo seed start fresh.
# Intended for a scheduled cron job on a public Live Demo server, e.g.:
#   0 4 * * * cd /opt/agent-coop-gateway && ./reset-demo.sh >> /var/log/coop-demo-reset.log 2>&1

COMPOSE_FILES=(-f docker-compose.yml -f docker-compose.demo.yml)
if [ -f .env ] && grep -qE '^COOP_SITE_ADDRESS=[^:]+' .env; then
  COMPOSE_FILES+=(-f docker-compose.https.yml)
fi

DB_USER="${POSTGRES_USER:-coop}"
DB_NAME="${POSTGRES_DB:-coop_gateway}"
if [ -f .env ]; then
  # shellcheck disable=SC1091
  set -a && source .env && set +a
  DB_USER="${POSTGRES_USER:-$DB_USER}"
  DB_NAME="${POSTGRES_DB:-$DB_NAME}"
fi

echo "[$(date -Is)] Resetting demo database (${DB_NAME})..."
docker compose "${COMPOSE_FILES[@]}" stop backend
docker compose "${COMPOSE_FILES[@]}" exec -T postgres \
  psql -v ON_ERROR_STOP=1 -U "$DB_USER" -d "$DB_NAME" \
  -c "DROP SCHEMA public CASCADE; CREATE SCHEMA public;"
docker compose "${COMPOSE_FILES[@]}" start backend
echo "[$(date -Is)] Demo reset complete."
