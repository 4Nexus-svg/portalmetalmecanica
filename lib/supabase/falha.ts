/**
 * Interrompe a renderização quando uma consulta ao Supabase falha.
 *
 * Em página ISR, engolir o erro e renderizar com `data = null` grava no cache
 * uma página vazia como se fosse válida — foi o que deixou a home sem notícias
 * depois do bloqueio do Supabase em 25/11/2026. Lançando o erro, o Next mantém
 * a última versão boa e tenta regenerar de novo no próximo acesso.
 */
export function falhaSupabase(error: unknown, onde: string): never {
  const msg =
    error && typeof error === "object" && "message" in error
      ? String((error as { message: unknown }).message)
      : String(error);
  throw new Error(`[supabase] ${onde}: ${msg}`);
}
