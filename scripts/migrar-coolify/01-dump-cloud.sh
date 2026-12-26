#!/usr/bin/env bash
# Exporta os DADOS do Supabase cloud (o schema vem das migrations do repo).
# Uso: CLOUD_DB_URL='postgresql://postgres:SENHA@db.XXXX.supabase.co:5432/postgres' ./01-dump-cloud.sh
# Use a conexão direta (porta 5432), não o pooler 6543 (transaction mode quebra o pg_dump).
set -euo pipefail
: "${CLOUD_DB_URL:?defina CLOUD_DB_URL}"
OUT="${OUT:-./dump}"
mkdir -p "$OUT"

echo "==> dados do schema public"
pg_dump "$CLOUD_DB_URL" --data-only --no-owner --no-privileges --schema=public \
  -f "$OUT/public-data.sql"

echo "==> usuários do Auth (senhas ficam em hash, ninguém precisa redefinir)"
pg_dump "$CLOUD_DB_URL" --data-only --no-owner --no-privileges \
  -t auth.users -t auth.identities \
  -f "$OUT/auth-data.sql"

echo "==> dump completo de segurança (guardar, não restaurar)"
pg_dump "$CLOUD_DB_URL" -Fc --no-owner -f "$OUT/cloud-completo.dump"

ls -lh "$OUT"
