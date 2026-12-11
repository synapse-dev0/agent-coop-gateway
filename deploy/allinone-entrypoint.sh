#!/usr/bin/env bash
set -euo pipefail

PORT="${PORT:-8080}"

if [ -z "${COOP_DATABASE_URL:-}" ] && [ -n "${DATABASE_URL:-}" ]; then
  export COOP_DATABASE_URL="$DATABASE_URL"
fi

if [ -n "${COOP_PUBLIC_BASE_URL:-}" ]; then
  PUBLIC_URL="${COOP_PUBLIC_BASE_URL%/}"
elif [ -n "${COOP_PUBLIC_URL:-}" ]; then
  PUBLIC_URL="${COOP_PUBLIC_URL%/}"
elif [ -n "${RENDER_EXTERNAL_URL:-}" ]; then
  PUBLIC_URL="${RENDER_EXTERNAL_URL%/}"
elif [ -n "${RAILWAY_PUBLIC_DOMAIN:-}" ]; then
  PUBLIC_URL="https://${RAILWAY_PUBLIC_DOMAIN}"
else
  PUBLIC_URL="http://localhost:${PORT}"
fi

export COOP_PUBLIC_BASE_URL="${COOP_PUBLIC_BASE_URL:-$PUBLIC_URL}"
export COOP_FRONTEND_BASE_URL="${COOP_FRONTEND_BASE_URL:-$PUBLIC_URL}"
export COOP_CORS_ORIGINS="${COOP_CORS_ORIGINS:-$PUBLIC_URL}"
export COOP_RATE_LIMIT_TRUST_PROXY_HEADERS="${COOP_RATE_LIMIT_TRUST_PROXY_HEADERS:-true}"
export COOP_SITE_ADDRESS=":${PORT}"
export COOP_BACKEND_UPSTREAM="127.0.0.1:8000"
export COOP_FRONTEND_UPSTREAM="127.0.0.1:3000"

cleanup() {
  kill "${BACKEND_PID:-}" "${FRONTEND_PID:-}" "${CADDY_PID:-}" 2>/dev/null || true
  wait 2>/dev/null || true
}
trap cleanup INT TERM

(
  cd /app/backend
  exec uv run uvicorn app.main:app --host 127.0.0.1 --port 8000
) &
BACKEND_PID=$!

(
  cd /app/frontend
  export HOSTNAME="127.0.0.1"
  export PORT="3000"
  exec node /app/frontend/server.js
) &
FRONTEND_PID=$!

caddy run --config /etc/caddy/Caddyfile --adapter caddyfile &
CADDY_PID=$!

wait -n "$BACKEND_PID" "$FRONTEND_PID" "$CADDY_PID"
status=$?
cleanup
exit "$status"
