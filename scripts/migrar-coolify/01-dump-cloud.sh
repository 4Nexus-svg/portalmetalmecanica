#!/usr/bin/env bash
# Exporta os DADOS do Supabase cloud (o schema vem das migrations do repo).
# Uso: CLOUD_DB_URL='postgresql://postgres:SENHA@db.XXXX.supabase.co:5432/postgres' ./01-dump-cloud.sh
# Use a conexão direta (porta 5432), não o pooler 6543 (transaction mode quebra o pg_dump).
set -euo pipefail
umask 077   # dumps têm hashes de senha e dados pessoais: só o dono lê
: "${CLOUD_DB_URL:?defina CLOUD_DB_URL}"
# Fora do repositório de propósito, para nunca cair em commit nem na imagem Docker.
OUT="${OUT:-$HOME/portal-dump}"
install -d -m 700 "$OUT"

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
