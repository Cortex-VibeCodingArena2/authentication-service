#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.."

if ! docker info >/dev/null 2>&1; then
  echo 'DB integration must run with access to a Docker daemon.' >&2
  exit 1
fi

runner_id=""
if [[ -f /.dockerenv ]]; then
  runner_id=$(docker inspect --type container --format \
    '{{if ne .HostConfig.NetworkMode "host"}}{{.Id}}{{end}}' "$(hostname)" 2>/dev/null || true)
fi

pg_pw="$(openssl rand -hex 24)"
if [[ -n $runner_id ]]; then
  pg_id=$(docker create --network "container:$runner_id" \
    -e POSTGRES_USER=auth_user -e "POSTGRES_PASSWORD=${pg_pw}" -e POSTGRES_DB=auth_db \
    postgres:17.12-alpine@sha256:f9cf3e1f0066f0eb0c48707d864f0ac5941e9ff454a072077d97a4d278d07d73 \
    -c listen_addresses=127.0.0.1)
else
  # Atomic loopback port allocation avoids TOCTOU races on host-network runners.
  pg_id=$(docker create -p 127.0.0.1::5432 \
    -e POSTGRES_USER=auth_user -e "POSTGRES_PASSWORD=${pg_pw}" -e POSTGRES_DB=auth_db \
    postgres:17.12-alpine@sha256:f9cf3e1f0066f0eb0c48707d864f0ac5941e9ff454a072077d97a4d278d07d73)
fi

auth_pid=""
auth_log=$(mktemp)
port_file=$(mktemp)
cleanup() {
  rc=$?
  if [ "$rc" -ne 0 ] && [ -f "$auth_log" ]; then
    echo "--- authentication-service logs ---" >&2
    cat "$auth_log" >&2 || true
  fi
  rm -f "$auth_log" "$port_file"
  if [[ -n $auth_pid ]]; then
    kill "$auth_pid" >/dev/null 2>&1 || true
    wait "$auth_pid" >/dev/null 2>&1 || true
  fi
  docker rm -fv "$pg_id" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker start "$pg_id" >/dev/null

postgres_ready() {
  docker exec "$pg_id" pg_isready -h 127.0.0.1 -U auth_user -d auth_db
}
for _ in $(seq 1 30); do
  postgres_ready >/dev/null 2>&1 && break
  sleep 1
done
if ! postgres_ready; then
  docker logs --tail 40 "$pg_id" >&2
  exit 1
fi

if [[ -n $runner_id ]]; then
  pg_port=5432
else
  pg_binding=$(docker port "$pg_id" 5432/tcp)
  pg_port="${pg_binding##*:}"
  [[ $pg_port =~ ^[0-9]+$ ]]
fi

npm exec --yes --package=npm@11.21.3 -- npm ci
npm run build
npx --no-install drizzle-kit check

export DATABASE_URL="postgresql://auth_user:${pg_pw}@127.0.0.1:${pg_port}/auth_db"
node dist/db/migrate.js

export HOST="127.0.0.1"
export PORT=0
export PORT_FILE="$port_file"
export BETTER_AUTH_URL="http://127.0.0.1:3001"
export FRONTEND_URL="http://127.0.0.1:5173"
BETTER_AUTH_SECRET="$(openssl rand -hex 32)"
export BETTER_AUTH_SECRET
export GOOGLE_CLIENT_ID="ci-google-client-id"
export GOOGLE_CLIENT_SECRET="ci-google-client-secret"
export JWT_AUDIENCE="cortex-api"

node dist/index.js >"$auth_log" 2>&1 &
auth_pid=$!

auth_port=""
for _ in $(seq 1 30); do
  if ! kill -0 "$auth_pid" >/dev/null 2>&1; then
    echo "ERROR: authentication-service exited prematurely." >&2
    exit 1
  fi
  if [ -s "$port_file" ]; then
    auth_port=$(cat "$port_file")
    if [[ $auth_port =~ ^[0-9]+$ ]] && [ "$auth_port" -gt 0 ]; then
      break
    fi
  fi
  sleep 0.5
done

if ! [[ $auth_port =~ ^[0-9]+$ ]] || [ "$auth_port" -le 0 ]; then
  echo "ERROR: authentication-service did not report an atomic listening port." >&2
  exit 1
fi

for _ in $(seq 1 20); do
  kill -0 "$auth_pid" >/dev/null 2>&1 || exit 1
  if curl -fsS --noproxy '*' --max-time 3 "http://127.0.0.1:${auth_port}/readyz" >/dev/null; then
    break
  fi
  sleep 0.5
done

curl -fsS --noproxy '*' --max-time 5 "http://127.0.0.1:${auth_port}/healthz" >/dev/null
curl -fsS --noproxy '*' --max-time 5 "http://127.0.0.1:${auth_port}/readyz" >/dev/null
curl -fsS --noproxy '*' --max-time 5 "http://127.0.0.1:${auth_port}/api/auth/ok" >/dev/null
curl -fsS --noproxy '*' --max-time 5 "http://127.0.0.1:${auth_port}/api/auth/jwks" >/dev/null

# Confirm our launched process is still running and wrote the JWKS key to our ephemeral Postgres.
kill -0 "$auth_pid" >/dev/null 2>&1
jwks_count=$(docker exec "$pg_id" psql -U auth_user -d auth_db -tAc "SELECT count(*) FROM jwks;")
if [ "${jwks_count:-0}" -lt 1 ]; then
  echo "ERROR: Expected JWKS row in ephemeral Postgres after /api/auth/jwks (got '${jwks_count:-0}')." >&2
  exit 1
fi
echo "[db-integration] Migrations and authentication-service endpoints verified (pg=${pg_port}, http=127.0.0.1:${auth_port})."
