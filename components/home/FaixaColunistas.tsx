import { createPublicClient } from "@/lib/supabase/public";
import ColunistasCarrossel from "@/components/ui/ColunistasCarrossel";
import { falhaSupabase } from "@/lib/supabase/falha";

export default async function FaixaColunistas() {
  const supabase = createPublicClient();
  const { data: colunistas, error } = await supabase
    .from("columnists")
    .select("nome, slug, especialidade, iniciais, cor, foto_url")
    .eq("ativo", true)
    .order("id");
  if (error) falhaSupabase(error, "FaixaColunistas columnists");

  if (!colunistas?.length) return null;

  return <ColunistasCarrossel colunistas={colunistas} />;
}
