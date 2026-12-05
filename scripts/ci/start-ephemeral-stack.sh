#!/usr/bin/env bash
set -euo pipefail

# Starts an ephemeral Postgres + authentication-service stack from the pre-built candidate image.
# shellcheck source=scripts/ci/ephemeral-compose.sh
source "$(dirname "${BASH_SOURCE[0]}")/ephemeral-compose.sh"

: "${AUTH_IMAGE:?}"

pg_pw="$(openssl rand -hex 24)"
better_auth_secret="$(openssl rand -hex 32)"

rm -f .env.ci
(
  umask 077
  set -o noclobber
  cat > .env.ci <<EOF
AUTH_IMAGE=${AUTH_IMAGE}
POSTGRES_USER=auth_user
POSTGRES_PASSWORD=${pg_pw}
POSTGRES_DB=auth_db
BETTER_AUTH_URL=http://127.0.0.1:3001
BETTER_AUTH_SECRET=${better_auth_secret}
FRONTEND_URL=http://127.0.0.1:5173
GOOGLE_CLIENT_ID=ci-google-client-id
GOOGLE_CLIENT_SECRET=ci-google-client-secret
JWT_AUDIENCE=cortex-api
EOF
)

compose_ci up -d --wait postgres
postgres_container=$(compose_ci ps -aq postgres)
test -n "$postgres_container"

compose_ci run --rm --no-deps db-migrate
compose_ci up -d --wait authentication-service

binding=$(compose_ci port authentication-service 3001)
[[ $binding =~ ^127\.0\.0\.1:[0-9]+$ ]]
ci_api_url="http://${binding}"
smoke_url="$ci_api_url"
runner_id=$(ci_runner_container)
if [[ -n $runner_id ]]; then
  network=$(ci_private_network)
  docker network connect "$network" "$runner_id"
  auth_id=$(compose_ci ps -q authentication-service)
  auth_ip=$(docker inspect --type container --format \
    "{{(index .NetworkSettings.Networks \"$network\").IPAddress}}" "$auth_id")
  test -n "$auth_ip"
  smoke_url="http://${auth_ip}:3001"
fi

for _ in $(seq 1 30); do
  if curl -fsS --noproxy '*' --max-time 5 "$smoke_url/healthz" >/dev/null \
    && curl -fsS --noproxy '*' --max-time 5 "$smoke_url/readyz" >/dev/null \
    && curl -fsS --noproxy '*' --max-time 5 "$smoke_url/api/auth/ok" >/dev/null \
    && curl -fsS --noproxy '*' --max-time 5 "$smoke_url/api/auth/jwks" >/dev/null; then
    if [ -n "${GITHUB_ENV:-}" ]; then
      printf 'CI_API_URL=%s\nCI_SMOKE_API_URL=%s\nPOSTGRES_CONTAINER=%s\n' \
        "$ci_api_url" "$smoke_url" "$postgres_container" >> "$GITHUB_ENV"
    fi
    echo "[ci-stack] Postgres and authentication-service are healthy at $smoke_url."
    exit 0
  fi
  sleep 2
done

echo "[ci-stack] Stack failed health checks." >&2
compose_ci logs --tail=80 > .ci-stack.log || true
exit 1
