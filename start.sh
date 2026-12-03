#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "$0")" && pwd)"
BACKEND_PORT="${COOP_BACKEND_PORT:-8100}"
FRONTEND_PORT="${COOP_FRONTEND_PORT:-3100}"

echo "🚀 启动 agent-coop-gateway 本地服务..."
echo "   - 后端 API / MCP : http://localhost:${BACKEND_PORT}  (Swagger: http://localhost:${BACKEND_PORT}/docs)"
echo "   - 中文 Web 控制台: http://localhost:${FRONTEND_PORT}"
echo "   按 Ctrl+C 同时停止前后端服务"
echo ""

cleanup() {
  echo ""
  echo "🛑 正在停止服务..."
  kill "${BACKEND_PID:-}" "${FRONTEND_PID:-}" 2>/dev/null || true
  wait 2>/dev/null || true
}
trap cleanup INT TERM EXIT

(
  cd "$ROOT_DIR/backend"
  export COOP_PUBLIC_BASE_URL="http://localhost:${BACKEND_PORT}"
  export COOP_FRONTEND_BASE_URL="http://localhost:${FRONTEND_PORT}"
  export COOP_CORS_ORIGINS="http://localhost:${FRONTEND_PORT},http://127.0.0.1:${FRONTEND_PORT}"
  exec uv run uvicorn app.main:app --host 0.0.0.0 --port "${BACKEND_PORT}"
) &
BACKEND_PID=$!

(
  cd "$ROOT_DIR/frontend"
  export NEXT_PUBLIC_API_URL="http://localhost:${BACKEND_PORT}"
  exec npx next dev -H 0.0.0.0 -p "${FRONTEND_PORT}"
) &
FRONTEND_PID=$!

wait
