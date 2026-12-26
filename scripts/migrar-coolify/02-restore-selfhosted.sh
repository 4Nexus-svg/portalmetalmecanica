#!/usr/bin/env bash
# Restaura no Supabase self-hosted o que o 01-dump-cloud.sh exportou.
# APAGA E RECRIA o schema public do destino: rode só no banco novo do portal.
#
# Uso, de dentro do VPS (o Postgres do serviço não fica exposto):
#   DB_CONTAINER=supabase-db-<uuid> DUMP=/root/portal-dump ./02-restore-selfhosted.sh
set -euo pipefail
: "${DB_CONTAINER:?defina DB_CONTAINER (ex.: supabase-db-znxodxss0cro803vaxs2q2di)}"
DUMP="${DUMP:-$HOME/portal-dump}"
# supabase_admin é o superusuário da imagem: precisa dele para session_replication_role
# e para mexer em auth/storage. O usuário postgres não é superusuário no self-hosted.
PSQL=(docker exec -i "$DB_CONTAINER" psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q)
for f in public-schema.sql public-data.sql auth-data.sql extras.sql; do
  [ -s "$DUMP/$f" ] || { echo "falta $DUMP/$f (rode o 01-dump-cloud.sh)"; exit 1; }
done

echo "==> recriando o schema public (vazio)"
"${PSQL[@]}" <<'SQL'
DROP SCHEMA IF EXISTS public CASCADE;
CREATE SCHEMA public;
ALTER SCHEMA public OWNER TO pg_database_owner;
GRANT USAGE ON SCHEMA public TO postgres, anon, authenticated, service_role;
SQL

echo "==> schema de produção"
# O dump já traz "CREATE SCHEMA public" em algumas versões; ignora só essa linha.
sed -E '/^CREATE SCHEMA public;$/d' "$DUMP/public-schema.sql" | "${PSQL[@]}"

echo "==> usuários do Auth + dados (triggers e FKs desligados na sessão)"
docker exec "$DB_CONTAINER" psql -U supabase_admin -d postgres -q -c "TRUNCATE auth.users CASCADE;"
{
  echo "SET session_replication_role = replica;"
  cat "$DUMP/auth-data.sql"
  cat "$DUMP/public-data.sql"
  echo "SET session_replication_role = DEFAULT;"
} | "${PSQL[@]}"

echo "==> trigger em auth.users, buckets e policies do Storage"
"${PSQL[@]}" < "$DUMP/extras.sql"

echo "==> recarregando o cache do PostgREST"
docker exec "$DB_CONTAINER" psql -U supabase_admin -d postgres -q -c "NOTIFY pgrst, 'reload schema';"

echo "==> contagens (compare com contagens-cloud.txt)"
docker exec "$DB_CONTAINER" psql -U supabase_admin -d postgres -At -c "select 'auth.users', count(*) from auth.users union all select 'profiles', count(*) from public.profiles union all select 'posts', count(*) from public.posts union all select 'storage.objects', count(*) from storage.objects;"
cat "$DUMP/contagens-cloud.txt" 2>/dev/null | sed 's/^/cloud: /'
