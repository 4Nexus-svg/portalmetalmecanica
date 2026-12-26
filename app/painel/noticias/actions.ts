"use server";

import { revalidatePath } from "next/cache";
import { createServiceClient } from "@/lib/supabase/server";
import { exigirSecao } from "@/lib/painel/auth";
import { NOTICIAS_FILTROS } from "@/lib/noticias-filtros";

export interface PostInput {
  title: string;
  slug: string;
  excerpt: string | null;
  content: string | null;
  featured_image: string | null;
  category: string | null;
  region: string | null;
  published_at: string | null;
  is_exclusive: boolean;
}

/**
 * Regera só o que a mudança afeta: a(s) notícia(s) em questão e as listagens.
 * Não usar `revalidatePath("/noticias/[slug]", "page")` — isso invalida as
 * ~1.800 notícias de uma vez e cada visita (inclusive de robôs) vira uma
 * regeração, o que contribuiu para estourar o ISR Writes da Vercel em 11/2026.
 */
function revalidarNoticias(slugs: (string | null | undefined)[]) {
  revalidatePath("/painel/noticias");
  revalidatePath("/");
  revalidatePath("/noticias");
  for (const filtro of Object.keys(NOTICIAS_FILTROS)) revalidatePath(`/noticias/${filtro}`);
  for (const slug of new Set(slugs)) if (slug) revalidatePath(`/noticias/${slug}`);
}

async function slugAtual(supabase: Awaited<ReturnType<typeof createServiceClient>>, id: number) {
  const { data, error } = (await supabase.from("posts").select("slug").eq("id", id).maybeSingle()) as {
    data: { slug: string } | null;
    error: { message: string } | null;
  };
  if (error) throw new Error(error.message);
  return data?.slug ?? null;
}

export async function criarPost(input: PostInput) {
  await exigirSecao("noticias");
  const supabase = await createServiceClient();
  const { error } = await (supabase.from("posts") as any).insert({
    ...input,
    is_auto: false,
  });
  if (error) throw new Error(error.message);
  revalidarNoticias([input.slug]);
}

export async function atualizarPost(id: number, input: PostInput) {
  await exigirSecao("noticias");
  const supabase = await createServiceClient();
  // Slug antigo também: se mudou, a URL antiga precisa deixar de servir a versão em cache.
  const anterior = await slugAtual(supabase, id);
  const { error } = await (supabase.from("posts") as any).update(input).eq("id", id);
  if (error) throw new Error(error.message);
  revalidarNoticias([anterior, input.slug]);
}

export async function excluirPost(id: number) {
  await exigirSecao("noticias");
  const supabase = await createServiceClient();
  const anterior = await slugAtual(supabase, id);
  const { error } = await supabase.from("posts").delete().eq("id", id);
  if (error) throw new Error(error.message);
  revalidarNoticias([anterior]);
}
