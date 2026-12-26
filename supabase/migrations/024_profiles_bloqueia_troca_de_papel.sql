-- Segurança: impede que um usuário logado altere o próprio papel (role).
-- A policy profiles_update (001) libera UPDATE na própria linha, e o GRANT padrão
-- do Supabase dá UPDATE em todas as colunas a anon/authenticated. Com isso,
-- qualquer conta conseguia se promover a admin via PostgREST usando a anon key.
-- Troca de papel legítima é feita pelo painel com service_role (app/painel/usuarios/actions.ts).
REVOKE UPDATE ON public.profiles FROM anon, authenticated;
GRANT UPDATE (name, cnpj) ON public.profiles TO authenticated;
