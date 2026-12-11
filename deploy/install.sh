#!/usr/bin/env bash
set -euo pipefail

INSTALL_DIR="${COOP_INSTALL_DIR:-./agent-coop-gateway}"
REPO_REF="${COOP_REPO_REF:-main}"
BASE_RAW_URL="https://raw.githubusercontent.com/synapse-dev0/agent-coop-gateway/${REPO_REF}/deploy"

FILES=(
  "docker-compose.yml"
  "docker-compose.https.yml"
  "docker-compose.demo.yml"
  "Caddyfile"
  "reset-demo.sh"
  ".env.example"
)

random_hex() {
  local bytes="$1"
  if command -v openssl >/dev/null 2>&1; then
    openssl rand -hex "$bytes"
  else
    python3 -c "import secrets; print(secrets.token_hex(${bytes}))"
  fi
}

CURL_RETRY_ARGS=(--retry 3 --retry-delay 2)
if curl --help all 2>/dev/null | grep -q -- "--retry-all-errors"; then
  CURL_RETRY_ARGS+=(--retry-all-errors)
fi

mkdir -p "$INSTALL_DIR"
echo "Downloading deployment files to ${INSTALL_DIR}..."
for file in "${FILES[@]}"; do
  curl -fsSL "${CURL_RETRY_ARGS[@]}" "${BASE_RAW_URL}/${file}" -o "${INSTALL_DIR}/${file}"
done
chmod +x "${INSTALL_DIR}/reset-demo.sh"

if [ ! -f "${INSTALL_DIR}/.env" ]; then
  cp "${INSTALL_DIR}/.env.example" "${INSTALL_DIR}/.env"
  jwt_secret="$(random_hex 32)"
  db_pass="$(random_hex 16)"
  python3 - "$INSTALL_DIR/.env" "$jwt_secret" "$db_pass" <<'PY'
import pathlib, sys
env_path = pathlib.Path(sys.argv[1])
jwt_secret, db_pass = sys.argv[2], sys.argv[3]
text = env_path.read_text(encoding="utf-8")
text = text.replace("please-generate-a-random-32-plus-char-secret", jwt_secret, 1)
text = text.replace("please-change-db-password", db_pass, 1)
env_path.write_text(text, encoding="utf-8")
PY
  echo "Generated ${INSTALL_DIR}/.env with random COOP_JWT_SECRET and POSTGRES_PASSWORD."
else
  echo "Keeping existing ${INSTALL_DIR}/.env untouched."
fi

cat <<EOF

Agent Coop Gateway deployment bundle is ready in: ${INSTALL_DIR}

Next steps:
  1. cd ${INSTALL_DIR}
  2. Edit .env if exposing on a LAN IP or domain (update COOP_PUBLIC_URL / COOP_SITE_ADDRESS).
  3. Start over HTTP:
       docker compose up -d
     Or start with automatic Caddy HTTPS (ports 80/443, set COOP_SITE_ADDRESS=your-domain):
       docker compose -f docker-compose.yml -f docker-compose.https.yml up -d
EOF
