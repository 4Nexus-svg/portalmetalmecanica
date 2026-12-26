import { createPublicClient } from "@/lib/supabase/public";
import { notFound } from "next/navigation";
import Link from "next/link";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import { sanitizeContent } from "@/lib/sanitize";
import type { Database } from "@/types/database";
import { falhaSupabase } from "@/lib/supabase/falha";

type Artigo = Database["public"]["Tables"]["articles"]["Row"];
type Colunista = Database["public"]["Tables"]["columnists"]["Row"];

type Props = { params: Promise<{ slug: string }> };

export const revalidate = 3600;

// Lista vazia = cada página é gerada na 1ª visita e fica em cache (ISR),
// em vez de consultar o Supabase a cada acesso.
export async function generateStaticParams() {
  return [];
}

export default async function ArtigoPage({ params }: Props) {
  const { slug } = await params;
  const supabase = createPublicClient();

  const { data: artigo, error: erroArtigo } = await supabase
    .from("articles").select("*").eq("slug", slug).not("published_at", "is", null).maybeSingle() as { data: Artigo | null; error: unknown };
  if (erroArtigo) falhaSupabase(erroArtigo, "artigos/[slug]/page.tsx artigo");

  if (!artigo) notFound();

  const { data: colunista, error: erroColunista } = await supabase
    .from("columnists").select("*").eq("id", artigo.columnist_id).maybeSingle() as { data: Colunista | null; error: unknown };
  if (erroColunista) falhaSupabase(erroColunista, "artigos/[slug]/page.tsx colunista");

  return (
    <main className="max-w-3xl mx-auto px-4 py-10">
      {colunista && (
        <Link href={"/colunistas/" + colunista.slug} className="inline-flex items-center gap-2 text-sm text-[#C9A84C] font-semibold mb-3">
          {colunista.nome}
        </Link>
      )}
      <h1 className="text-3xl font-bold text-[#1A2B4A] leading-tight">{artigo.title}</h1>
      {artigo.published_at && (
        <p className="text-sm text-gray-400 mt-2">
          {format(new Date(artigo.published_at), "d 'de' MMMM 'de' yyyy", { locale: ptBR })}
        </p>
      )}
      {artigo.cover_url && (
        <img src={artigo.cover_url} alt={artigo.title} className="w-full rounded-xl mt-6 object-cover" />
      )}
      {artigo.content && (
        <article
          className="prose prose-lg max-w-none mt-8"
          dangerouslySetInnerHTML={{ __html: sanitizeContent(artigo.content) }}
        />
      )}
    </main>
  );
}
