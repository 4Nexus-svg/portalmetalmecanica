-- Troca o host antigo do Supabase cloud pelo novo em TODA coluna text/varchar/jsonb
-- do schema public (imagens de notícias, banners, avatares, HTML de conteúdo...).
-- Uso:
--   psql "$NEW_DB_URL" -v old='XXXX.supabase.co' -v new='supabase.SEU-DOMINIO.com.br' \
--        -f 04-reescrever-urls.sql
-- Pode rodar de novo sem efeito colateral (idempotente).
\set ON_ERROR_STOP on
SELECT set_config('app.old_host', :'old', false), set_config('app.new_host', :'new', false);

DO $$
DECLARE
  r record;
  n bigint;
  antigo text := current_setting('app.old_host');
  novo   text := current_setting('app.new_host');
BEGIN
  FOR r IN
    SELECT c.table_name, c.column_name, c.data_type
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_schema = c.table_schema AND t.table_name = c.table_name
    WHERE c.table_schema = 'public' AND t.table_type = 'BASE TABLE'
      AND c.data_type IN ('text', 'character varying', 'jsonb')
      AND c.is_generated = 'NEVER'
  LOOP
    IF r.data_type = 'jsonb' THEN
      EXECUTE format('UPDATE public.%I SET %I = replace(%I::text, %L, %L)::jsonb WHERE %I::text LIKE %L',
                     r.table_name, r.column_name, r.column_name, antigo, novo, r.column_name, '%' || antigo || '%');
    ELSE
      EXECUTE format('UPDATE public.%I SET %I = replace(%I, %L, %L) WHERE %I LIKE %L',
                     r.table_name, r.column_name, r.column_name, antigo, novo, r.column_name, '%' || antigo || '%');
    END IF;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n > 0 THEN RAISE NOTICE '%.%: % linhas', r.table_name, r.column_name, n; END IF;
  END LOOP;
END $$;
