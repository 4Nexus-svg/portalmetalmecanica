import { createPublicClient } from "@/lib/supabase/public";
import { POST_CARD_COLUNAS } from "@/lib/posts-colunas";
import { getSettings } from "@/lib/settings";
import Manchete from "@/components/home/Manchete";
import FaixaColunistas from "@/components/home/FaixaColunistas";
import { EmpresasDestaque } from "@/components/ui/EmpresasDestaque";
import GridNoticias from "@/components/home/GridNoticias";
import BannerBetween from "@/components/home/BannerBetween";
import SecoesCategorias from "@/components/home/SecoesCategorias";
import BannerSidebar from "@/components/home/BannerSidebar";
import MaisLidas from "@/components/home/MaisLidas";
import Newsletter from "@/components/home/Newsletter";
import Assinar from "@/components/home/Assinar";
import CanaisRegionais from "@/components/home/CanaisRegionais";
import { absoluteUrl } from "@/lib/seo";
import type { Database } from "@/types/database";
import { falhaSupabase } from "@/lib/supabase/falha";

type Post = Database["public"]["Tables"]["posts"]["Row"];
type Bloco = Database["public"]["Tables"]["home_blocks"]["Row"];

export const revalidate = 900;

export const metadata = {
  alternates: { canonical: absoluteUrl("/") },
};

const ORDEM_PADRAO: Pick<Bloco, "key" | "coluna" | "ordem" | "ativo">[] = [
  { key: "manchete", coluna: "full", ordem: 0, ativo: true },
  { key: "faixa_colunistas", coluna: "full", ordem: 1, ativo: true },
  { key: "empresas_destaque", coluna: "full", ordem: 2, ativo: true },
  { key: "grid_noticias", coluna: "main", ordem: 0, ativo: true },
  { key: "banner_between", coluna: "main", ordem: 1, ativo: true },
  { key: "mais_noticias", coluna: "after" as "main", ordem: 0, ativo: true },
  { key: "banner_sidebar", coluna: "sidebar", ordem: 0, ativo: true },
  { key: "mais_lidas", coluna: "sidebar", ordem: 1, ativo: true },
  { key: "newsletter", coluna: "sidebar", ordem: 2, ativo: true },
  { key: "assinar", coluna: "sidebar", ordem: 3, ativo: true },
  { key: "canais_regionais", coluna: "sidebar", ordem: 4, ativo: true },
];

export default async function HomePage() {
  const supabase = createPublicClient();

  const { data: posts, error: erroPosts } = await supabase
    .from("posts").select(POST_CARD_COLUNAS).not("published_at", "is", null).neq("category", "Legislacao")
    .order("published_at", { ascending: false }).limit(20) as { data: Post[] | null; error: unknown };
  if (erroPosts) falhaSupabase(erroPosts, "page.tsx posts");

  const { data: postsSecoes, error: erroPostsSecoes } = await supabase
    .from("posts").select(POST_CARD_COLUNAS).not("published_at", "is", null)
    .or("region.eq.ES,region.eq.MG,category.eq.Legislacao,category.eq.Mercado")
    .order("published_at", { ascending: false }).limit(60) as { data: Post[] | null; error: unknown };
  if (erroPostsSecoes) falhaSupabase(erroPostsSecoes, "page.tsx postsSecoes");

  const todos = postsSecoes ?? [];
  const secoes = [
    { titulo: "Espírito Santo",        href: "/noticias/es",        posts: todos.filter((p) => p.region === "ES") },
    { titulo: "Minas Gerais",          href: "/noticias/mg",        posts: todos.filter((p) => p.region === "MG") },
    { titulo: "Segurança do Trabalho", href: "/noticias/seguranca", posts: todos.filter((p) => p.category === "Legislacao") },
    { titulo: "Economia",              href: "/noticias/economia",  posts: todos.filter((p) => p.category === "Mercado") },
  ];

  const { data: blocosDb, error: erroBlocosDb } = await supabase
    .from("home_blocks").select("*").eq("ativo", true).order("ordem", { ascending: true }) as { data: Bloco[] | null; error: unknown };
  if (erroBlocosDb) falhaSupabase(erroBlocosDb, "page.tsx blocosDb");

  const settings = await getSettings();

  const lista = (blocosDb && blocosDb.length > 0 ? blocosDb : ORDEM_PADRAO) as Pick<Bloco, "key" | "coluna" | "ordem" | "ativo">[];
  const ativos = lista.filter((b) => b.ativo);

  const destaque = posts?.[0];
  const secundarias = posts?.slice(1, 4) ?? [];
  const grid = posts?.slice(4, 10) ?? [];
  const maisLidas = posts?.slice(0, 6) ?? [];
  const ultimasNoticias = posts?.slice(10, 16) ?? [];

  const COMPONENTES: Record<string, React.ReactNode> = {
    manchete: <Manchete destaque={destaque} secundarias={secundarias} />,
    faixa_colunistas: <FaixaColunistas />,
    empresas_destaque: <EmpresasDestaque />,
    grid_noticias: <GridNoticias posts={grid} />,
    banner_between: <BannerBetween />,
    mais_noticias: null,
    banner_sidebar: <BannerSidebar />,
    mais_lidas: <MaisLidas posts={maisLidas} />,
    newsletter: <Newsletter />,
    assinar: <Assinar preco={settings.subscription_price || "290"} />,
    canais_regionais: <CanaisRegionais />,
  };

  const porColuna = (col: string) =>
    ativos.filter((b) => b.coluna === col).sort((a, b) => a.ordem - b.ordem);

  const full = porColuna("full");
  const main = porColuna("main");
  const sidebar = porColuna("sidebar");
  const after = porColuna("after");

  return (
    <>
      <div className="max-w-7xl mx-auto px-4 pt-6">
        {full.map((b) => <div key={b.key}>{COMPONENTES[b.key]}</div>)}
      </div>

      <div className="max-w-7xl mx-auto px-4">
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-8 mt-8">
          <div className="lg:col-span-2 space-y-8">
            {main.map((b) => <div key={b.key}>{COMPONENTES[b.key]}</div>)}
          </div>
          <aside className="space-y-6">
            {sidebar.map((b) => <div key={b.key}>{COMPONENTES[b.key]}</div>)}
          </aside>
        </div>
      </div>

      <div className="max-w-7xl mx-auto px-4 pb-8 mt-12">
        <SecoesCategorias secoes={secoes} />
      </div>
    </>
  );
}
