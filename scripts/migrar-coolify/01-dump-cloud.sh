#!/usr/bin/env bash
# Exporta do Supabase cloud TUDO que o self-hosted precisa: o schema public EXATO
# (inclui tabelas criadas à mão, fora das migrations), os dados, os usuários do
# Auth e os objetos do portal que vivem fora do public (trigger em auth.users,
# buckets e policies do Storage).
# Uso: CLOUD_DB_URL='postgresql://postgres:SENHA@db.XXXX.supabase.co:5432/postgres' ./01-dump-cloud.sh
# Use a conexão direta (porta 5432) ou o pooler em *session mode* (5432); nunca o 6543.
set -euo pipefail
umask 077   # dumps têm hashes de senha e dados pessoais: só o dono lê
: "${CLOUD_DB_URL:?defina CLOUD_DB_URL}"
# Fora do repositório de propósito, para nunca cair em commit nem na imagem Docker.
OUT="${OUT:-$HOME/portal-dump}"
install -d -m 700 "$OUT"

echo "==> schema public (com GRANTs: as permissões de produção são parte da segurança)"
pg_dump "$CLOUD_DB_URL" --schema-only --no-owner --schema=public -f "$OUT/public-schema.sql"

echo "==> dados do schema public"
pg_dump "$CLOUD_DB_URL" --data-only --no-owner --no-privileges --schema=public -f "$OUT/public-data.sql"

echo "==> usuários do Auth (senhas ficam em hash, ninguém precisa redefinir)"
pg_dump "$CLOUD_DB_URL" --data-only --no-owner --no-privileges \
  -t auth.users -t auth.identities -f "$OUT/auth-data.sql"

echo "==> objetos fora do public: triggers em auth.users, buckets e policies do Storage"
psql "$CLOUD_DB_URL" -v ON_ERROR_STOP=1 -At -q > "$OUT/extras.sql" <<'SQL'
-- search_path vazio: as definições saem com schema explícito (public.user_role()...)
SET search_path = pg_catalog;
-- triggers criados pelo portal em auth.users
SELECT 'DROP TRIGGER IF EXISTS ' || quote_ident(t.tgname) || ' ON auth.users;' || chr(10) ||
       pg_get_triggerdef(t.oid) || ';'
FROM pg_trigger t
WHERE t.tgrelid = 'auth.users'::regclass AND NOT t.tgisinternal;
-- buckets
SELECT format('INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types) VALUES (%L, %L, %L, %s, %s) ON CONFLICT (id) DO UPDATE SET public = EXCLUDED.public, file_size_limit = EXCLUDED.file_size_limit, allowed_mime_types = EXCLUDED.allowed_mime_types;',
              id, name, public, coalesce(file_size_limit::text, 'NULL'),
              coalesce(quote_literal(allowed_mime_types::text) || '::text[]', 'NULL'))
FROM storage.buckets;
-- policies de storage.objects
SELECT format('DROP POLICY IF EXISTS %I ON storage.objects;', policyname) || chr(10) ||
       format('CREATE POLICY %I ON storage.objects AS %s FOR %s TO %s%s%s;',
              policyname, permissive, cmd, array_to_string(roles, ', '),
              coalesce(' USING (' || qual || ')', ''),
              coalesce(' WITH CHECK (' || with_check || ')', ''))
FROM pg_policies WHERE schemaname = 'storage' AND tablename = 'objects';
SQL

echo "==> dump completo de segurança (guardar, não restaurar)"
pg_dump "$CLOUD_DB_URL" -Fc --no-owner -f "$OUT/cloud-completo.dump"

echo "==> contagens de referência"
psql "$CLOUD_DB_URL" -At -c "select 'auth.users', count(*) from auth.users union all select 'profiles', count(*) from public.profiles union all select 'posts', count(*) from public.posts union all select 'storage.objects', count(*) from storage.objects;" | tee "$OUT/contagens-cloud.txt"
ls -lh "$OUT"
