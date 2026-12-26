#!/usr/bin/env bash
# Restaura no Supabase self-hosted o que o 01-dump-cloud.sh exportou.
# APAGA E RECRIA o schema public do destino: rode só no banco novo do portal.
#
# Uso, de dentro do VPS (o Postgres do serviço não fica exposto):
#   DB_CONTAINER=supabase-db-<uuid> DUMP=/root/portal-dump ./02-restore-selfhosted.sh
set -euo pipefail
: "${DB_CONTAINER:?defina DB_CONTAINER (ex.: supabase-db-znxodxss0cro803vaxs2q2di)}"
DUMP="${DUMP:-$HOME/portal-dump}"
# Dois papéis, de propósito:
# - postgres (NÃO superusuário) cria e é dono de tudo no public, igual ao cloud.
#   Assim as funções SECURITY DEFINER (is_admin, user_role, handle_new_user...)
#   rodam como postgres, e não como superusuário.
# - supabase_admin (superusuário) só onde é indispensável: recriar o schema,
#   session_replication_role na carga de dados, e objetos em auth/storage.
PSQL=(docker exec -i "$DB_CONTAINER" psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 -q)
PSQL_APP=(docker exec -i "$DB_CONTAINER" psql -U postgres -d postgres -v ON_ERROR_STOP=1 -q)
for f in public-schema.sql public-data.sql auth-data.sql extras.sql; do
  [ -s "$DUMP/$f" ] || { echo "falta $DUMP/$f (rode o 01-dump-cloud.sh)"; exit 1; }
done

echo "==> recriando o schema public (vazio)"
"${PSQL[@]}" <<'SQL'
DROP SCHEMA IF EXISTS public CASCADE;
CREATE SCHEMA public;
ALTER SCHEMA public OWNER TO pg_database_owner;
GRANT ALL ON SCHEMA public TO postgres;
GRANT USAGE ON SCHEMA public TO anon, authenticated, service_role;
-- Extensões que o cloud tem DENTRO do public (migration 001). O pg_dump --schema=public
-- não as leva, e o DROP SCHEMA acima as apagaria.
CREATE EXTENSION IF NOT EXISTS unaccent SCHEMA public;
CREATE EXTENSION IF NOT EXISTS pg_trgm SCHEMA public;
SQL

echo "==> schema de produção (como postgres)"
# Remove "CREATE SCHEMA public" (já recriado acima) e os ALTER DEFAULT PRIVILEGES
# de supabase_admin, que o postgres não pode emitir e que a imagem já configura.
sed -E -e '/^CREATE SCHEMA public;$/d' -e '/^ALTER DEFAULT PRIVILEGES FOR ROLE supabase_admin /d' \
  "$DUMP/public-schema.sql" | "${PSQL_APP[@]}"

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

echo "==> conferência: nenhuma função SECURITY DEFINER do public pode pertencer a superusuário"
RUIM="$(docker exec "$DB_CONTAINER" psql -U supabase_admin -d postgres -At -c "SELECT p.oid::regprocedure FROM pg_proc p JOIN pg_roles r ON r.oid = p.proowner WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef AND r.rolsuper;")"
if [ -n "$RUIM" ]; then echo "ERRO: funções SECURITY DEFINER com dono superusuário:"; echo "$RUIM"; exit 1; fi

echo "==> recarregando o cache do PostgREST"
docker exec "$DB_CONTAINER" psql -U supabase_admin -d postgres -q -c "NOTIFY pgrst, 'reload schema';"

echo "==> contagens (compare com contagens-cloud.txt)"
docker exec "$DB_CONTAINER" psql -U supabase_admin -d postgres -At -c "select 'auth.users', count(*) from auth.users union all select 'profiles', count(*) from public.profiles union all select 'posts', count(*) from public.posts union all select 'storage.objects', count(*) from storage.objects;"
cat "$DUMP/contagens-cloud.txt" 2>/dev/null | sed 's/^/cloud: /'
