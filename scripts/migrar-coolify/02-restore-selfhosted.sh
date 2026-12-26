#!/usr/bin/env bash
# Aplica schema (migrations do repo) e dados no Postgres do Supabase self-hosted.
# Uso: NEW_DB_URL='postgresql://postgres:SENHA@IP-OU-HOST:5432/postgres' ./02-restore-selfhosted.sh
# Rode de uma máquina que alcance o Postgres (túnel SSH: ssh -L 5432:localhost:5432 root@VPS).
set -euo pipefail
: "${NEW_DB_URL:?defina NEW_DB_URL}"
DUMP="${DUMP:-$HOME/portal-dump}"
MIG="$(cd "$(dirname "$0")/../../supabase/migrations" && pwd)"

echo "==> migrations (ordem numérica)"
for f in $(ls "$MIG"/*.sql | sort); do
  echo "   $(basename "$f")"
  psql "$NEW_DB_URL" -v ON_ERROR_STOP=1 -q -f "$f"
done

echo "==> buckets de Storage"
psql "$NEW_DB_URL" -v ON_ERROR_STOP=1 -q <<'SQL'
INSERT INTO storage.buckets (id, name, public) VALUES
  ('painel', 'painel', true),
  ('classifieds', 'classifieds', true)
ON CONFLICT (id) DO UPDATE SET public = true;
SQL

echo "==> dados (triggers e FKs desligados na sessão)"
{
  echo "SET session_replication_role = replica;"
  cat "$DUMP/auth-data.sql"
  cat "$DUMP/public-data.sql"
  echo "SET session_replication_role = DEFAULT;"
} | psql "$NEW_DB_URL" -v ON_ERROR_STOP=1 -q

echo "==> contagens para conferir"
psql "$NEW_DB_URL" -c "select 'auth.users' t, count(*) from auth.users union all select 'profiles', count(*) from public.profiles union all select 'posts', count(*) from public.posts;"
