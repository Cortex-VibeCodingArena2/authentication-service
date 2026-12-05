#!/usr/bin/env bash
set -euo pipefail

: "${POSTGRES_CONTAINER:?POSTGRES_CONTAINER is required}"
pg_user="${POSTGRES_USER:-auth_user}"
pg_db="${POSTGRES_DB:-auth_db}"
restore_db="auth_db_restore_test"
dump_path="/tmp/auth-backup.dump"

cleanup() {
  docker exec "$POSTGRES_CONTAINER" sh -c "rm -f '${dump_path}'" >/dev/null 2>&1 || true
  docker exec "$POSTGRES_CONTAINER" psql -U "$pg_user" -d postgres -c "DROP DATABASE IF EXISTS \"${restore_db}\";" >/dev/null 2>&1 || true
}
trap cleanup EXIT

docker exec "$POSTGRES_CONTAINER" pg_dump -U "$pg_user" -d "$pg_db" --format=custom -f "$dump_path"
docker exec "$POSTGRES_CONTAINER" psql -U "$pg_user" -d postgres -c "DROP DATABASE IF EXISTS \"${restore_db}\";"
docker exec "$POSTGRES_CONTAINER" psql -U "$pg_user" -d postgres -c "CREATE DATABASE \"${restore_db}\";"
docker exec "$POSTGRES_CONTAINER" pg_restore -U "$pg_user" -d "$restore_db" --no-owner --no-privileges "$dump_path"

for table in user session account verification jwks; do
  found=$(docker exec "$POSTGRES_CONTAINER" psql -U "$pg_user" -d "$restore_db" -tAc \
    "SELECT to_regclass('public.\"${table}\"');")
  if [ "$found" != "$table" ] && [ "$found" != "\"${table}\"" ]; then
    echo "ERROR: Expected table '$table' missing after restore (got '$found')." >&2
    exit 1
  fi
done
echo "[backup-restore] PostgreSQL dump & restore verified across auth tables."
