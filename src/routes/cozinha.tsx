import { sincronizarMontagem, sincronizarIngredientes } from "@/lib/cozinha-sincronizacao";
import { FichaSincronizacaoPreview } from "@/components/FichaSincronizacaoPreview";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { alocarQuantidadePorPesos, escalarVolumesModoPreparo, fatorCapacidade, fatorLoteMassaPanqueca, ingredientesCozinhaCorrespondem, nomeComponenteMontagem, nomesCozinhaCorrespondem, quantidadeBrutaPorRendimento, quantidadeNoLote, quantidadeRestante, sugerirMarmitas, acumularQuantidadeComQB } from "@/lib/cozinha-planejamento";
import { useCallback, useEffect, useMemo, useState, type CSSProperties } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { calcularCustoPreparacao, linhasCustoReceita, custoLinhaReceita, custoComMargemReceita, custoUnitarioIngrediente, MARGEM_SEGURANCA_RECEITA } from "@/lib/cozinha-custos";
import { SugestoesProducaoSinergia } from "@/components/cozinha/SugestoesProducaoSinergia";
import { EmbalagensManager } from "@/components/cozinha/EmbalagensManager";
import { DemandaProducao } from "@/components/cozinha/DemandaProducao";
import { ListaCompras } from "@/components/cozinha/ListaCompras";
import { ehBatataInglesa, receitaComArrozEBatata, batatasPorTamanho, batatasPorMontagem, textoBatatasInteiras, notaBatatas } from "@/lib/cozinha-batatas";
import { auditarRendimentosTeoricos } from "@/lib/cozinha-auditoria";
import { VisaoSemanalCozinha } from "@/components/cozinha/VisaoSemanalCozinha";
import { periodoComDuracao, type PeriodoProducao } from "@/lib/cozinha-periodo";
import { consultarEstoquePronto, indexarEstoqueMarmitasCozinha } from "@/lib/cozinha-estoque-producao";
import {
  aplicarIngredientesManuais, EditarQuantidadeIngrediente,
  NovaAdicaoIngrediente, useIngredientesManuais,
} from "@/components/cozinha/EdicaoIngredientesCozinha";
import { AuditoriaCardapioCozinha } from "@/components/cozinha/AuditoriaCardapioCozinha";
import { GestaoOperacional } from "@/components/cozinha/GestaoOperacional";
import { CardapioCompleto } from "@/components/cozinha/CardapioCompleto";
import { AtualizarEstoqueCozinha } from "@/components/cozinha/AtualizarEstoqueCozinha";
import { ListaEstoquePronto } from "@/components/cozinha/ListaEstoquePronto";
import { EtiquetasManager } from "./cozinha.etiquetas";
import { toast } from "sonner";
import {
  BookOpen,
  BarChart3,
  Barcode,
  CheckCircle2,
  ChefHat,
  ClipboardList,
  CookingPot,
  LogOut,
  Package,
  Pencil,
  Plus,
  RefreshCw,
  Salad,
  Store,
  Table2,
  Trash2,
  X,
} from "lucide-react";

export const Route = createFileRoute("/cozinha")({
  head: () => ({
    meta: [{ name: "robots", content: "noindex, nofollow, noarchive" }],
  }),
  component: CozinhaPage,
  ssr: false,
});
type Aba = "producao" | "demanda" | "separar" | "compras" | "gestao" | "ingredientes" | "preparacoes" | "marmitas" | "cardapio" | "estoque" | "embalagens" | "relatorio" | "etiquetas";
type Tamanho = "150" | "200" | "300" | "400" | "personalizada";
type ReceitaLinha = {
  ingrediente_id: string | null;
  preparacao_id: string | null;
  gramas_200: number;
  gramas_300: number;
  gramas_400: number;
  gramas_personalizada: number;
  rendimento_quebra: number;
  operacao_producao: "direto" | "acrescentar" | "dividir";
  fator_producao: number;
  observacao: string;
};
type MontagemLinha = {
  id?: string;
  nome: string;
  gramas_150: number;
  gramas_200: number;
  gramas_300: number;
  gramas_400: number;
  observacao: string;
  observacao_200: string;
  observacao_300: string;
  observacao_400: string;
};
const TAMANHOS: { id: Tamanho; label: string }[] = [
  { id: "150", label: "150 g" },
  { id: "200", label: "200 g" },
  { id: "300", label: "300 g" },
  { id: "400", label: "400 g" },
];
const TAMANHOS_RECEITA = TAMANHOS.filter((t) => t.id !== "150");
const ehComplemento150 = (produto: any) => /^CO\d+/i.test(codigoProduto(produto)) || produto?.tipo_produto === "complemento";
const tamanhosDoProduto = (produto: any) => produto?.tipo_produto === "sopa"
  ? TAMANHOS_RECEITA.filter((t) => t.id === "400")
  : ehComplemento150(produto) ? TAMANHOS.filter((t) => t.id === "150") : TAMANHOS_RECEITA;
const campoGramasReceita = (tamanho: string) => tamanho === "150" ? "gramas_personalizada" : `gramas_${tamanho}`;
const labelGramatura = (gramatura: string) =>
  gramatura === "personalizada"
    ? "Personalizada"
    : TAMANHOS.find((t) => t.id === gramatura)?.label || "400 g";
const hoje = () => new Date().toISOString().slice(0, 10);
// Operações em UTC ao meio-dia: datas de produção nunca mudam por fuso/horário de verão.
const somarDiasISO = (iso: string, dias: number) => {
  const data = new Date(`${iso}T12:00:00Z`);
  data.setUTCDate(data.getUTCDate() + dias);
  return data.toISOString().slice(0, 10);
};
const inicioSemanaISO = (iso: string) => {
  const dia = new Date(`${iso}T12:00:00Z`).getUTCDay();
  return somarDiasISO(iso, -(dia === 0 ? 6 : dia - 1));
};
const n = (v: unknown) => Number(v || 0);
const arredondarProducao = (v: unknown, unidade: "g" | "un" = "g") => {
  const valor = Math.max(0, n(v));
  if (!(valor > 0)) return 0;
  const inteiro = Math.floor(valor);
  const fracao = valor - inteiro;
  const arredondado = fracao <= 0.2 + Number.EPSILON ? inteiro : inteiro + 1;
  return unidade === "un" ? Math.max(1, arredondado) : arredondado;
};
const normalizarRegraCozinha = (v: unknown) => String(v || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const normalizarNomeIngrediente = (v: unknown) =>
  normalizarRegraCozinha(v).replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
const ehQB = (v: unknown) => /^(q\.?b\.?|quanto baste|a gosto)(?:$|\s|[·:—-])/i.test(normalizarRegraCozinha(v));
const textoCozinha = (v: unknown) => ehQB(v) ? "a gosto" : String(v || "").trim();
const codigoProduto = (produto: any) => {
  const nome = String(produto?.nome || produto || "");
  const codigoGeral = nome.match(/\b([A-Z]{2}\d{2})\b/i)?.[1]?.toUpperCase();
  if (codigoGeral) return codigoGeral;
  const codigoCadastrado = String(produto?.codigo_integracao || "").trim().toUpperCase();
  return /^[A-Z]{1,4}\d{1,6}$/.test(codigoCadastrado) ? codigoCadastrado : "";
};
const nomeProdutoSemCodigo = (produto: any) => {
  const nome = String(produto?.nome || produto || "").trim().replace(/^\s*\d{8,14}\s*[-–—:]?\s*/, "");
  const codigo = codigoProduto(produto);
  return codigo ? nome.replace(new RegExp(`^\\s*${codigo}\\s*[-–—:]?\\s*`, "i"), "").trim() : nome;
};
const rotuloProduto = (produto: any) => {
  const codigo = codigoProduto(produto);
  const nome = nomeProdutoSemCodigo(produto);
  return codigo && nome ? `${codigo} — ${nome}` : (nome || codigo || "Produto não identificado");
};
const capitalizarNomeCozinha = (v: unknown) => {
  const texto = String(v || "").trim();
  return texto ? texto.charAt(0).toUpperCase() + texto.slice(1) : "Componente";
};
const nomeCompletoComponente = (nome: unknown, preparacoes: any[] = [], ingredientes: any[] = []) => {
  return capitalizarNomeCozinha(nomeComponenteMontagem(nome, preparacoes, ingredientes));
};
const observacaoMontagemDoTamanho = (linha: any, tamanho: string) => String(linha?.[`observacao_${tamanho}`] || "").trim();
const ehMicroIngrediente = (nome: unknown) => /(^|\b)(sal|salsinha|cebolinha|cheiro verde|tempero|pimenta|oregano|alho em po|paprica|noz moscada)(\b|$)/i.test(normalizarRegraCozinha(nome));
const formatarQuantidadeProducao = (v: unknown, unidade: "g" | "un" | "L" = "g", nome: unknown = "") => {
  const qtd = Math.max(0, n(v));
  if (normalizarNomeIngrediente(nome) === "leite") return `${(unidade === "L" ? qtd : qtd / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 3 })} L`;
  if (unidade === "un") return `${arredondarProducao(qtd, "un").toLocaleString("pt-BR")} un`;
  if (unidade === "L") return `${qtd.toLocaleString("pt-BR", { maximumFractionDigits: 3 })} L`;
  if (ehMicroIngrediente(nome) && qtd > 0 && qtd < 1) return `${qtd.toLocaleString("pt-BR", { maximumFractionDigits: 3 })} g`;
  return `${arredondarProducao(qtd, "g").toLocaleString("pt-BR")} g`;
};
const valor = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const input =
  "w-full rounded-lg border border-[#cbd8ce] bg-white p-2.5 text-sm outline-none focus:border-[#087443]";
const imprimirElemento = (id: string, titulo: string) => {
  const elemento = document.getElementById(id);
  if (!elemento) return toast.error("Não foi possível preparar a ficha para impressão.");
  const janela = window.open("", "_blank", "width=1000,height=800");
  if (!janela) return toast.error("Permita pop-ups para imprimir a ficha.");
  const estilos = Array.from(document.head.querySelectorAll('link[rel="stylesheet"], style')).map((x) => x.outerHTML).join("");
  janela.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${titulo}</title>${estilos}<style>
    @page{size:A4;margin:8mm}*{-webkit-print-color-adjust:exact!important;print-color-adjust:exact!important}html,body{background:#fff!important}body{margin:0;color:#173a2d}.print-root{width:100%;max-width:none!important;font-size:10.5px;line-height:1.22}.print-root button,.print-root [data-screen-only]{display:none!important}.print-only{display:block!important}.print-group-break{break-before:page!important;page-break-before:always!important}.print-planned-row,.print-prep-row,.print-ingredient-row,.print-montage-card,article{break-inside:avoid!important;page-break-inside:avoid!important}.print-root .print-prep-row{display:grid!important;grid-template-columns:170px minmax(0,1fr) minmax(0,1fr)!important}.print-root .prep-table-header{display:grid!important;grid-template-columns:170px minmax(0,1fr) minmax(0,1fr)!important}.print-root .print-prep-row>div{padding:5px!important}.print-root .print-ingredient-row{padding:4px 7px!important}.print-root .print-montage-card>div{padding-top:5px!important;padding-bottom:5px!important}.print-root .print-compact-section{margin-top:6px!important}.print-root .print-compact-section>p{margin-top:0!important;margin-bottom:3px!important}.print-root .print-section-heading,.print-root .print-table-header{break-after:avoid!important;page-break-after:avoid!important}.print-root h2,.print-root h3,.print-root p{orphans:3;widows:3}.print-root .montagem-visual-page{break-before:page!important;page-break-before:always!important;break-inside:avoid-page!important;page-break-inside:avoid!important}.print-root .montagem-visual-page .montagem-topo{display:grid!important;grid-template-columns:minmax(0,1.15fr) minmax(225px,.85fr)!important;gap:10px!important;align-items:start!important}.print-root .montagem-visual-page .montagem-titulo{font-size:18px!important;line-height:1.05!important;margin-top:0!important}.print-root .montagem-visual-page .producao-tamanhos{margin-top:6px!important;gap:5px!important;grid-template-columns:repeat(3,minmax(0,1fr))!important}.print-root .montagem-visual-page .producao-chip{font-size:11.5px!important;padding:4px 6px!important}.print-root .montagem-visual-page .foto-topo-wrap{min-height:150px!important;display:flex!important;align-items:center!important;justify-content:center!important}.print-root .montagem-visual-page .foto-montagem-topo{display:block!important;width:100%!important;height:auto!important;max-width:285px!important;max-height:215px!important;object-fit:contain!important;margin:0 auto!important}.print-root .montagem-visual-page .montagem-cabecalho{font-size:11.5px!important}.print-root .montagem-visual-page .montagem-linha,.print-root .montagem-visual-page .montagem-total{font-size:12px!important;line-height:1.12!important}.print-root .montagem-visual-page .montagem-linha{padding-top:4px!important;padding-bottom:4px!important}.print-root .montagem-visual-page .checklist-montagem{margin-top:7px!important}.print-root .montagem-visual-page .checklist-montagem h3{font-size:15px!important}.print-root .montagem-visual-page .checklist-itens{grid-template-columns:1fr 1fr!important;column-gap:12px!important;row-gap:2px!important}.print-root .montagem-visual-page .checklist-itens p{font-size:11.25px!important;line-height:1.16!important}
  </style></head><body><main class="print-root">${elemento.outerHTML}</main></body></html>`);
  janela.document.close();
  janela.focus();
  const imagens = Array.from(janela.document.images);
  const folhas = Array.from(janela.document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]'));
  const prontas = [
    ...imagens.map((img) => img.complete ? Promise.resolve() : new Promise<void>((resolve) => { img.onload = () => resolve(); img.onerror = () => resolve(); })),
    ...folhas.map((link) => link.sheet ? Promise.resolve() : new Promise<void>((resolve) => { link.onload = () => resolve(); link.onerror = () => resolve(); })),
  ];
  Promise.race([Promise.all(prontas), new Promise((resolve) => setTimeout(resolve, 1500))]).then(() => {
    setTimeout(() => { janela.print(); janela.close(); }, 150);
  });
};
const receitaVazia = (): ReceitaLinha => ({
  ingrediente_id: null,
  preparacao_id: null,
  gramas_200: 0,
  gramas_300: 0,
  gramas_400: 0,
  gramas_personalizada: 0,
  rendimento_quebra: 1,
  operacao_producao: "direto",
  fator_producao: 1,
  observacao: "",
});

function CozinhaPage() {
  const navigate = useNavigate(),
    qc = useQueryClient();
  const [ok, setOk] = useState(false),
    [aba, setAba] = useState<Aba>("producao"),
    [dataProducao, setDataProducao] = useState(hoje()),
    [modoProducao, setModoProducao] = useState<"dia" | "semana">("dia"),
    [periodoProducao, setPeriodoProducao] = useState<PeriodoProducao>(() =>
      periodoComDuracao(inicioSemanaISO(hoje()), 7),
    ),
    [filtroProducao, setFiltroProducao] = useState<"todos" | "planejada" | "em_preparo" | "concluida">("todos"),
    [buscaProducao, setBuscaProducao] = useState(""),
    [modal, setModal] = useState<null | "producao" | "editar-producao" | "ficha-producao" | "ficha-dia" | "ficha-montagem" | "ingrediente" | "preparacao" | "receita" | "transferencia" | "ajuste-marmitas" | "ajuste-estoque">(
      null,
    );
  const [edit, setEdit] = useState<any>(null),
    [estoqueAba, setEstoqueAba] = useState<"loja" | "cozinha" | "geral">("loja"),
    [produtoTransferenciaRapida, setProdutoTransferenciaRapida] = useState("");
  useEffect(() => {
    (async () => {
      const {
        data: { session },
      } = await supabase.auth.getSession();
      if (!session?.user) return navigate({ to: "/cozinha-login" as any, replace: true });
      const { data } = await supabase
        .from("user_roles")
        .select("role")
        .eq("user_id", session.user.id)
        .in("role", ["admin", "cozinha"]);
      if (!data?.length) {
        await supabase.auth.signOut();
        return navigate({ to: "/cozinha-login" as any, replace: true });
      }
      setOk(true);
    })();
  }, [navigate]);
  const useTableQuery = (key: string, table: string, select = "*", order?: string) =>
    useQuery({
      queryKey: [key],
      enabled: ok,
      queryFn: async () => {
        let q: any = supabase.from(table).select(select);
        if (order) q = q.order(order);
        const { data, error } = await q;
        if (error) throw error;
        return data ?? [];
      },
    });
  const { data: produtos = [] } = useTableQuery(
    "coz-prod",
    "produtos",
    "id,nome,descricao,codigo_integracao,imagem_url,imagens,imagem_200g,imagem_300g,imagem_400g,ingredientes,preco,preco_300g,preco_400g,preco_custo,estoque_200g,estoque_300g,estoque_400g,ativo,tipo_produto,subgrupo,proteina,observacao_cardapio,sem_gluten,sem_lactose,tabela_nutricional,tabela_nutricional_200g,tabela_nutricional_300g,tabela_nutricional_400g,restricoes_200g,restricoes_300g,restricoes_400g,visivel_online,categoria,categoria_id",
    "nome",
  );
  const { data: ingredientes = [] } = useTableQuery("coz-ing", "cozinha_ingredientes", "*", "nome");
  const { data: embalagens = [] } = useTableQuery("coz-embalagens", "cozinha_embalagens", "*", "nome");
  const { data: preparacoes = [] } = useTableQuery("coz-prep", "cozinha_preparacoes", "*", "nome");
  const { data: preparacaoItens = [] } = useTableQuery(
    "coz-prep-itens",
    "cozinha_preparacao_itens",
    "*",
    "ordem",
  );
  const { data: receitas = [] } = useTableQuery("coz-rec", "cozinha_receitas", "*");
  const { data: receitaItens = [] } = useTableQuery(
    "coz-rec-itens",
    "cozinha_receita_itens",
    "*",
    "ordem",
  );
  const { data: montagemItens = [] } = useTableQuery("coz-montagem-itens", "cozinha_receita_montagem_itens", "*", "ordem");
  const { data: estoque = [] } = useTableQuery(
    "coz-estoque",
    "cozinha_estoque",
    "*",
    "ingrediente",
  );
  const { data: estoqueMarmitas = [], isError: erroEstoqueMarmitas, isFetching: atualizandoEstoqueMarmitas } = useTableQuery(
    "coz-estoque-marmitas",
    "cozinha_estoque_marmitas",
    "*",
  );
  const { data: transferencias = [] } = useTableQuery("coz-transferencias", "cozinha_transferencias_estoque", "*", "created_at");
  const { data: movimentosIngredientes = [] } = useTableQuery("coz-movimentos-ingredientes", "cozinha_movimentacoes_ingredientes", "*", "created_at");
  const { data: inteligenciaEstoque = [] } = useQuery({
    queryKey: ["coz-inteligencia-estoque"],
    enabled: ok,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("inteligencia_estoque");
      if (error) throw error;
      return data ?? [];
    },
    staleTime: 1000 * 60 * 10,
  });

  const { data: producoes = [] } = useQuery({
    queryKey: ["coz-prod-dia", dataProducao],
    enabled: ok,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("cozinha_producoes")
        .select("*")
        .eq("data_producao", dataProducao)
        .order("created_at");
      if (error) throw error;
      return data ?? [];
    },
  });
  const { data: producoesPeriodo = [], isLoading: carregandoPeriodo, isError: erroPeriodo } = useQuery({
    queryKey: ["coz-prod-periodo", periodoProducao.inicio, periodoProducao.fim],
    enabled: ok && modoProducao === "semana",
    queryFn: async () => {
      // Paginar para não descartar lançamentos ao consultar vários meses.
      const total: any[] = [];
      for (let offset = 0; ; offset += 500) {
        const { data, error } = await supabase
          .from("cozinha_producoes")
          .select("*")
          .gte("data_producao", periodoProducao.inicio)
          .lte("data_producao", periodoProducao.fim)
          .order("data_producao")
          .order("created_at")
          .order("id")
          .range(offset, offset + 499);
        if (error) throw error;
        total.push(...(data ?? []));
        if (!data || data.length < 500) return total;
      }
    },
  });

  const marmitas = useMemo(
    () =>
      (produtos as any[]).filter((p) =>
        ["marmita", "sopa", "complemento"].includes(p.tipo_produto || "marmita"),
      ),
    [produtos],
  );
  const porId = (lista: any[]) => new Map(lista.map((x) => [x.id, x]));
  const produto = useMemo(() => porId(produtos as any[]), [produtos]),
    ing = useMemo(() => porId(ingredientes as any[]), [ingredientes]),
    prep = useMemo(() => porId(preparacoes as any[]), [preparacoes]),
    rec = useMemo(() => new Map((receitas as any[]).map((x) => [x.produto_id, x])), [receitas]);
  const agrupar = (linhas: any[], campo: string) => {
    const m = new Map<string, any[]>();
    linhas.forEach((x) => m.set(x[campo], [...(m.get(x[campo]) || []), x]));
    return m;
  };
  const itensPrep = useMemo(
      () => agrupar(preparacaoItens as any[], "preparacao_id"),
      [preparacaoItens],
    ),
    itensRec = useMemo(() => agrupar(receitaItens as any[], "receita_id"), [receitaItens]),
    itensMontagem = useMemo(() => agrupar(montagemItens as any[], "receita_id"), [montagemItens]);
  const alertasRendimentoTeorico = useMemo(
    () => auditarRendimentosTeoricos(preparacoes as any[], preparacaoItens as any[], ingredientes as any[]),
    [preparacoes, preparacaoItens, ingredientes],
  );
  const custoIng = custoUnitarioIngrediente;
  const quantidadeCorreta = (gramas: number, linha: any) => {
    const fator = n(linha?.fator_producao || 1);
    if (linha?.operacao_producao === "acrescentar") return gramas * (1 + fator);
    if (linha?.operacao_producao === "dividir") return gramas / fator;
    return gramas;
  };
  const custoPrep = (id: string, visitados = new Set<string>()): number => {
    return calcularCustoPreparacao(id, prep, itensPrep, ing, visitados).porGrama;
  };

  // Mesma rotina de matérias-primas para a ficha diária e cada dia da semana.
  // Jamais calcular uma preparação com produções de dias diferentes.
  const calcularNecessidades = useCallback((linhasProducao: any[]) => {
    const mapa = new Map<string, { id: string; quantidade: number; pratos: string[]; unidade: "g" | "un" | "L"; item: any; qb: boolean; batatasFracionadas?: number; gramasBatataPorcao?: number }>();
    let batatasLinha = 0;
    let batataContabilizada = false;
    const unidadeItemPreparacao = (item: any): "g" | "un" | "L" => {
      if (item?.preparacao_componente_id) return "g";
      const ingrediente = ing.get(item?.ingrediente_id) as any;
      // O cadastro legado do leite guarda ml equivalentes em g, inclusive quando o texto diz litros.
      // Consolidar na unidade do cadastro; converter somente a apresentação para litros.
      if (normalizarNomeIngrediente(ingrediente?.nome) === "leite") return ingrediente.unidade_medida === "L" ? "L" : "g";
      if (ingrediente?.unidade_medida === "L") return "L";
      if (ingrediente?.unidade_medida === "un") return "un";
      const texto = String(item?.quantidade_texto || "").trim();
      if (/\blitro(s)?\b|\bL\b/i.test(texto)) return "L";
      if (/\bkg\b|\bgr\b|grama|\bg\b|ml/i.test(texto)) return "g";
      if (texto && /^\s*[\d.,]+/.test(texto)) return "un";
      return "g";
    };
    const add = (id: string, q: number, nomePrato: string, unidade: "g" | "un" | "L", qb = false) => {
      const item = ing.get(id);
      if (!item || !Number.isFinite(q) || (q <= 0 && !qb)) return;
      const chave = `${id}:${unidade}`;
      const atual = mapa.get(chave) || { id, quantidade: 0, pratos: [] as string[], unidade, item, qb: false, batatasFracionadas: 0, gramasBatataPorcao: 0 };
      if (batatasLinha > 0 && q > 0 && unidade === "g" && ehBatataInglesa(item.nome)) {
        atual.gramasBatataPorcao = (atual.gramasBatataPorcao || 0) + q;
        if (!batataContabilizada) { atual.batatasFracionadas = (atual.batatasFracionadas || 0) + batatasLinha; batataContabilizada = true; }
      }
      const consolidado = acumularQuantidadeComQB(atual, q, qb);
      atual.quantidade = consolidado.quantidade;
      atual.qb = consolidado.qb;
      if (!atual.pratos.includes(nomePrato)) atual.pratos.push(nomePrato);
      mapa.set(chave, atual);
    };
    const ingredientesDaPreparacao = (prepId: string, visitados = new Set<string>()): Set<string> => {
      if (!prepId || visitados.has(prepId)) return new Set();
      const proximos = new Set(visitados);
      proximos.add(prepId);
      const ids = new Set<string>();
      (itensPrep.get(prepId) || []).forEach((item: any) => {
        if (item.ingrediente_id) ids.add(item.ingrediente_id);
        if (item.preparacao_componente_id) {
          ingredientesDaPreparacao(item.preparacao_componente_id, proximos).forEach((id) => ids.add(id));
        }
      });
      return ids;
    };
    const expandirPreparacao = (
      prepId: string,
      prontoTotal: number,
      nomePrato: string,
      visitados = new Set<string>(),
      fatorLote?: number,
      ignorarIngredientes = new Set<string>(),
    ) => {
      if (!prepId || !(prontoTotal > 0) || visitados.has(prepId)) return;
      const preparacao = prep.get(prepId);
      const itens = itensPrep.get(prepId) || [];
      if (!preparacao || !itens.length) return;
      const proximos = new Set(visitados);
      proximos.add(prepId);
      const rendimento =
        n(preparacao.rendimento_final_g) ||
        itens.reduce(
          (s: number, item: any) => s + (unidadeItemPreparacao(item) === "g" ? n(item.quantidade) : 0),
          0,
        );
      if (!(rendimento > 0)) return;
      itens.forEach((item: any) => {
        const quantidade = n(item.quantidade) * (fatorLote ?? prontoTotal / rendimento);
        if (item.preparacao_componente_id) {
          expandirPreparacao(
            item.preparacao_componente_id,
            quantidade,
            nomePrato,
            proximos,
            undefined,
            ignorarIngredientes,
          );
          return;
        }
        if (item.ingrediente_id && ignorarIngredientes.has(item.ingrediente_id)) return;
        const qb = ehQB(item.quantidade_texto);
        // Os itens da receita-base são insumos de entrada (inclusive arroz
        // cru). O rendimento final do preparo já contempla a transformação;
        // inverter o fator aqui aplicaria perda/ganho uma segunda vez.
        add(item.ingrediente_id, quantidade, nomePrato, unidadeItemPreparacao(item), qb);
      });
    };

    (linhasProducao as any[]).forEach((p) => {
      const prato = produto.get(p.produto_id), r = rec.get(p.produto_id);
      if (!prato || !r) return;
      const campo = campoGramasReceita(p.gramatura || "400");
      const multiplicador = n(p.quantidade_planejada);
      const linhasReceita = itensRec.get(r.id) || [];
      const montagemReceita = itensMontagem.get(r.id) || [];
      batatasLinha = receitaComArrozEBatata(montagemReceita) ? multiplicador * batatasPorTamanho(p.gramatura) : 0;
      batataContabilizada = false;
      const preparacoesVinculadas = (Array.isArray(r.preparacoes) ? r.preparacoes : [])
        .map((ref: any) => prep.get(ref?.id))
        .filter(Boolean);
      const linhasIngredientes = linhasReceita.filter((linha: any) => linha.ingrediente_id);
      if (linhasIngredientes.length) {
        // A ficha técnica por tamanho é a fonte de verdade para ingredientes.
        // A preparação vinculada só completa ingredientes que não aparecem
        // diretamente na ficha, evitando dupla contagem e bases antigas.
        const idsIngredientesDiretos = new Set<string>(
          linhasIngredientes.filter((linha: any) => quantidadeCorreta(n(linha[campo]), linha) > 0)
            .map((linha: any) => linha.ingrediente_id).filter(Boolean),
        );

        linhasIngredientes.forEach((linha: any) => {
          const ingrediente = ing.get(linha.ingrediente_id);
          if (!ingrediente) return;
          const unidade = ingrediente.unidade_medida === "un" ? "un" : ingrediente.unidade_medida === "L" ? "L" : "g";
          const liquido = quantidadeCorreta(n(linha[campo]), linha);
          const qtd = quantidadeBrutaPorRendimento(liquido, ingrediente) * multiplicador;
          add(linha.ingrediente_id, qtd, prato.nome, unidade, ehQB(linha.observacao));
        });

        preparacoesVinculadas.forEach((preparacao: any) => {
          const montagensDaPreparacao = montagemReceita.filter((montagem: any) =>
            nomesCozinhaCorrespondem(preparacao.nome, montagem.nome),
          );
          if (!montagensDaPreparacao.length) return;
          const prontoTotal = montagensDaPreparacao.reduce((s:number,m:any)=>s+n(m[campo]),0) * multiplicador;
          if (!(prontoTotal > 0)) return;
          const fatorMassa = normalizarNomeIngrediente(preparacao.nome).includes("massa panqueca")
            ? fatorLoteMassaPanqueca({ [String(p.gramatura || "400")]: multiplicador })
            : undefined;
          expandirPreparacao(
            preparacao.id,
            prontoTotal,
            prato.nome,
            new Set<string>(),
            fatorMassa,
            idsIngredientesDiretos,
          );
        });
        return;
      }

      linhasReceita.forEach((linha: any) => {
        if (!linha.preparacao_id) return;
        const prontoTotal = quantidadeCorreta(n(linha[campo]), linha) * multiplicador;
        const preparacao = prep.get(linha.preparacao_id);
        const fatorMassa = normalizarNomeIngrediente(preparacao?.nome).includes("massa panqueca")
          ? fatorLoteMassaPanqueca({ [String(p.gramatura || "400")]: multiplicador })
          : undefined;
        expandirPreparacao(linha.preparacao_id, prontoTotal, prato.nome, new Set<string>(), fatorMassa);
      });
    });
    return [...mapa.values()].sort((a, b) => a.item.nome.localeCompare(b.item.nome));
  }, [produto, rec, itensRec, itensMontagem, ing, prep, itensPrep]);
  const separar = useMemo(() => calcularNecessidades(
    (producoes as any[]).filter((p) => p.status !== "concluida" && n(p.quantidade_planejada) > 0),
  ), [producoes, calcularNecessidades]);
  // Ajustes manuais são somente do planejamento da data escolhida.
  // Mantemos as receitas e seus cálculos originais inalterados.
  const ingredientesManuaisDia = useIngredientesManuais(
    dataProducao, dataProducao, ok && (aba === "separar" || aba === "compras"),
  );
  const separarAjustado = useMemo(
    () => aplicarIngredientesManuais(separar, ingredientesManuaisDia.dados, ingredientes as any[]),
    [separar, ingredientesManuaisDia.dados, ingredientes],
  );
    const alertasEstoquePlanejado = useMemo(
    () =>
      separar
        .filter((x) => {
          if (x.qb) return false;
          const saldo = (estoque as any[]).find((e) => e.ingrediente_id === x.id);
          return n(saldo?.quantidade_atual) < n(x.quantidade);
        })
        .map((x) => x.item.nome),
    [separar, estoque],
  );
  const producoesVisiveis = useMemo(
    () =>
      (producoes as any[]).filter((p) => {
        const nome = String(produto.get(p.produto_id)?.nome || "").toLowerCase();
        return (filtroProducao === "todos" || p.status === filtroProducao) &&
          (!buscaProducao.trim() || nome.includes(buscaProducao.trim().toLowerCase()));
      }),
    [producoes, produto, filtroProducao, buscaProducao],
  );
  const producoesAgrupadasVisiveis = useMemo(() => {
    const grupos = new Map<string, any[]>();
    (producoesVisiveis as any[]).forEach((p: any) => grupos.set(p.produto_id, [...(grupos.get(p.produto_id) || []), p]));
    return Array.from(grupos.entries()).map(([produtoId, linhas]) => {
      const total = linhas.reduce((s: number, x: any) => s + n(x.quantidade_planejada), 0);
      const variacoes = TAMANHOS.map((t) => ({
        ...t,
        quantidade: linhas.filter((x: any) => x.gramatura === t.id).reduce((s: number, x: any) => s + n(x.quantidade_planejada), 0),
      })).filter((x) => x.quantidade > 0);
      const status = linhas.every((x: any) => x.status === "concluida")
        ? "concluida"
        : linhas.some((x: any) => x.status === "em_preparo" || x.status === "concluida")
          ? "em_preparo"
          : "planejada";
      return { produtoId, linhas, total, variacoes, status };
    });
  }, [producoesVisiveis]);
  const estoqueMarmitasPorProduto = useMemo(
    () => indexarEstoqueMarmitasCozinha(estoqueMarmitas as { produto_id: string; estoque_200g: number; estoque_300g: number; estoque_400g: number }[]),
    [estoqueMarmitas],
  );
  const invalidar = (...keys: string[]) =>
    Promise.all([
      ...keys.map((queryKey) => qc.invalidateQueries({ queryKey: [queryKey] })),
      ...(keys.includes("coz-prod-dia") ? [qc.invalidateQueries({ queryKey: ["coz-prod-periodo"] })] : []),
    ]);
  const salvarIngredienteCadastro = async (itemAtual: any, dados: any) => {
    const nomeNormalizado = normalizarNomeIngrediente(dados?.nome);
    if (!nomeNormalizado) {
      toast.error("Informe o nome do ingrediente.");
      return null;
    }

    const duplicado = (ingredientes as any[]).find(
      (x: any) => x.id !== itemAtual?.id && normalizarNomeIngrediente(x.nome) === nomeNormalizado,
    );
    if (duplicado) return { data: duplicado, duplicado: true };

    const {
      data: { user },
    } = await supabase.auth.getUser();
    const payload = {
      ...dados,
      nome: String(dados.nome || "").trim().replace(/\s+/g, " "),
      updated_by: user?.id,
      updated_at: new Date().toISOString(),
    };
    const resposta = itemAtual?.id
      ? await supabase.from("cozinha_ingredientes").update(payload).eq("id", itemAtual.id).select().single()
      : await supabase.from("cozinha_ingredientes").insert(payload).select().single();

    if (resposta.error || !resposta.data) {
      if (resposta.error?.code === "23505") {
        toast.error("Esse ingrediente já está cadastrado. Selecione o existente para evitar duplicidade.");
      } else {
        toast.error(resposta.error?.message || "Não foi possível salvar o ingrediente.");
      }
      return null;
    }

    await invalidar("coz-ing");
    return { data: resposta.data, duplicado: false };
  };
  if (!ok)
    return (
      <div className="grid min-h-screen place-items-center bg-[#f7f6f0]">Verificando acesso…</div>
    );
  const abas: { id: Aba; label: string; icon: any }[] = [
    { id: "producao", label: "Produção", icon: ClipboardList },
    { id: "demanda", label: "Demanda", icon: BarChart3 },
    { id: "separar", label: "Separar hoje", icon: Salad },
    { id: "compras", label: "Lista de compras", icon: Package },
    { id: "gestao", label: "Gestão operacional", icon: Store },
    { id: "ingredientes", label: "Ingredientes", icon: Package },
    { id: "marmitas", label: "Marmitas", icon: BookOpen },
    { id: "cardapio", label: "Cardápio Completo", icon: Table2 },
    { id: "estoque", label: "Estoque", icon: Store },
    { id: "embalagens", label: "Embalagens", icon: Package },
    { id: "relatorio", label: "Relatórios", icon: BarChart3 },
    { id: "etiquetas", label: "Etiquetas", icon: Barcode },
  ];
  const abrir = (tipo: any, item?: any) => {
    setEdit(item || null);
    setModal(tipo);
  };
  return (
    <div className="min-h-screen bg-[#f7f6f0] text-[#173a2d]">
      <header className="sticky top-0 z-10 border-b border-[#dbe7dd] bg-white/95">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-4 py-3 md:px-8">
          <div className="flex items-center gap-3">
            <div className="grid h-10 w-10 place-items-center rounded-xl bg-[#087443] text-white">
              <ChefHat size={22} />
            </div>
            <div>
              <h1 className="font-black">Cozinha Saborosa</h1>
              <p className="text-xs text-[#62766b]">Produção e fichas técnicas</p>
            </div>
          </div>
          <button
            onClick={async () => {
              await supabase.auth.signOut();
              navigate({ to: "/cozinha-login" as any });
            }}
            className="flex items-center gap-2 text-sm font-semibold text-[#587066]"
          >
            <LogOut size={16} />
            Sair
          </button>
        </div>
      </header>
      <div className="mx-auto grid max-w-7xl min-w-0 md:grid-cols-[220px_1fr]">
        <aside className="flex min-w-0 gap-1 overflow-x-auto border-b bg-white p-2 md:block md:min-h-[calc(100vh-65px)] md:border-b-0 md:border-r md:p-3">
          {abas.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setAba(id)}
              className={`mb-1 flex w-auto shrink-0 items-center gap-2 whitespace-nowrap rounded-xl px-3 py-2.5 text-sm font-bold md:w-full md:gap-3 ${aba === id ? "bg-[#e0f2e7] text-[#087443]" : "text-[#52695f] hover:bg-[#f3f6f3]"}`}
            >
              <Icon size={18} />
              {label}
            </button>
          ))}
        </aside>
        <main className="min-w-0 p-3 sm:p-4 md:p-8">
          {alertasRendimentoTeorico.length > 0 && ["producao", "preparacoes", "ingredientes"].includes(aba) && (
            <div role="alert" className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-950">
              <p className="font-black">Atenção: rendimentos que precisam de conferência</p>
              <p className="mt-1 text-xs">Compara as perdas cadastradas com os rendimentos calculáveis. Divergências sem rendimento teórico declarado precisam ser pesadas no lote real antes de qualquer alteração. Preparamos o aviso sem modificar automaticamente receitas medidas, ingredientes, água ou subpreparações.</p>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                {alertasRendimentoTeorico.map((alerta) => (
                  <li key={alerta.preparacaoId}>
                    <b>{alerta.preparacao}</b> — {alerta.tipo === "rendimento_a_conferir" ? "revisar/pesar lote: " : "divergência teórica: "} cadastrado {formatarQuantidadeProducao(alerta.cadastrado,"g")},
                    soma modelada das perdas {formatarQuantidadeProducao(alerta.teorico,"g")}.
                  </li>
                ))}
              </ul>
            </div>
          )}
          {aba === "demanda" && <DemandaProducao />}
          {aba === "producao" && (
            <section>
              <Titulo
                titulo="Produção"
                texto="Planeje, acompanhe e corrija a produção de qualquer dia."
                acao={
                  <div className="flex flex-wrap gap-2">
                    <Botao onClick={() => abrir("producao")}>
                      <Plus size={18} />
                      Adicionar produção
                    </Botao>
                  </div>
                }
              />
              <div className="mb-4 flex w-fit gap-1 rounded-xl border border-[#dbe7dd] bg-[#edf5e6] p-1" role="group" aria-label="Visualização da produção">
                <button type="button" aria-pressed={modoProducao === "dia"} onClick={() => setModoProducao("dia")} className={`rounded-lg px-4 py-2 text-sm font-bold transition-colors ${modoProducao === "dia" ? "bg-white text-[#087443] shadow-sm" : "text-[#527164] hover:bg-white/60"}`}>Dia</button>
                <button type="button" aria-pressed={modoProducao === "semana"} onClick={() => setModoProducao("semana")} className={`rounded-lg px-4 py-2 text-sm font-bold transition-colors ${modoProducao === "semana" ? "bg-white text-[#087443] shadow-sm" : "text-[#527164] hover:bg-white/60"}`}>Período</button>
              </div>
              {modoProducao === "semana" ? (
                <VisaoSemanalCozinha
                  periodo={periodoProducao}
                  producoes={producoesPeriodo as any[]}
                  carregando={carregandoPeriodo}
                  erro={erroPeriodo}
                  produtosPorId={produto}
                  receitasPorProduto={rec}
                  preparacoesPorId={prep}
                  montagensPorReceita={itensMontagem}
                  estoque={estoque as any[]}
                  catalogoIngredientes={ingredientes as any[]}
                  calcularNecessidades={calcularNecessidades}
                  formatarQuantidade={formatarQuantidadeProducao}
                  rotuloProduto={rotuloProduto}
                  onAlterarPeriodo={setPeriodoProducao}
                  onAbrirDia={(data) => { setDataProducao(data); setModoProducao("dia"); }}
                />
              ) : (
                <>
              <div className="mb-5 grid gap-3 rounded-2xl border border-[#dbe7dd] bg-white p-4 lg:grid-cols-[185px_1fr_auto]">
                <Campo label="Dia da produção"><input className={input} type="date" value={dataProducao} onChange={(e) => setDataProducao(e.target.value)} /></Campo>
                <Campo label="Buscar item"><input className={input} value={buscaProducao} onChange={(e) => setBuscaProducao(e.target.value)} placeholder="Ex.: frango, sopa, lasanha..." /></Campo>
                <Campo label="Status"><select className={input} value={filtroProducao} onChange={(e) => setFiltroProducao(e.target.value as typeof filtroProducao)}><option value="todos">Todos os status</option><option value="planejada">Planejadas</option><option value="em_preparo">Em preparo</option><option value="concluida">Produzidas</option></select></Campo>
              </div>
              {(inteligenciaEstoque as any[]).some((item) => ["urgente", "atencao"].includes(item.prioridade)) && (
                <section className="mb-5 rounded-2xl border border-[#dbe7dd] bg-white p-4">
                  <div className="flex flex-wrap items-end justify-between gap-2">
                    <div>
                      <p className="text-xs font-black uppercase tracking-wide text-[#087443]">
                        Sugestão por ritmo de venda
                      </p>
                      <h3 className="mt-1 text-lg font-black">O que tende a acabar primeiro</h3>
                      <p className="mt-1 text-xs text-[#62766b]">
                        Base: vendas entregues dos últimos 30 dias e estoque atual. A sugestão busca aproximadamente 10 dias de cobertura.
                      </p>
                    </div>
                    <span className="rounded-full bg-[#edf5e6] px-3 py-1 text-xs font-bold text-[#087443]">
                      Apoio ao planejamento
                    </span>
                  </div>
                  <div className="mt-3 grid gap-2 md:grid-cols-2 xl:grid-cols-3">
                    {(inteligenciaEstoque as any[])
                      .filter((item) => ["urgente", "atencao"].includes(item.prioridade))
                      .slice(0, 6)
                      .map((item) => (
                        <article key={item.produto_id} className="rounded-xl bg-[#f7f9f5] p-3">
                          <div className="flex items-start justify-between gap-2">
                            <b className="text-sm">{item.nome}</b>
                            <span className={
                              "rounded-full px-2 py-0.5 text-[9px] font-black uppercase " +
                              (item.prioridade === "urgente"
                                ? "bg-red-100 text-red-700"
                                : "bg-amber-100 text-amber-700")
                            }>
                              {item.prioridade}
                            </span>
                          </div>
                          <p className="mt-2 text-xs text-[#62766b]">
                            {item.dias_restantes ?? "—"} dias de cobertura · {item.vendidos_30d} vendidos/30d
                          </p>
                          <p className="mt-1 text-sm font-black text-[#087443]">
                            Sugestão: produzir {item.sugestao_producao} un
                          </p>
                        </article>
                      ))}
                  </div>
                </section>
              )}
              <SugestoesProducaoSinergia
                dataProducao={dataProducao}
                producoes={producoes as any[]}
                produtos={produtos as any[]}
                receitas={receitas as any[]}
                receitaItens={receitaItens as any[]}
                ingredientes={ingredientes as any[]}
                estoqueMarmitas={estoqueMarmitas as any[]}
              />
              <div className="mb-5 grid gap-3 sm:grid-cols-3">
                {[["Planejadas", (producoes as any[]).filter((p) => p.status === "planejada").length, "bg-[#fff4d9] text-[#8b5a00]"], ["Em preparo", (producoes as any[]).filter((p) => p.status === "em_preparo").length, "bg-[#e8f1ff] text-[#175da8]"], ["Produzidas", (producoes as any[]).filter((p) => p.status === "concluida").length, "bg-[#e0f2e7] text-[#087443]"]].map(([label, quantidade, cor]) => <article key={String(label)} className={`rounded-xl p-3 ${cor}`}><p className="text-xs font-bold">{label}</p><p className="text-2xl font-black">{quantidade}</p></article>)}
              </div>
              <div className="mb-5 flex justify-end">
                <Botao leve onClick={() => abrir("ficha-dia")}>
                  <BookOpen size={18} />
                  Ver ficha de produção total do dia
                </Botao>
              </div>
              {!(producoesAgrupadasVisiveis as any[]).length ? (
                <Vazio texto="Nenhuma produção encontrada para estes filtros." />
              ) : (
                <div className="grid gap-3">
                  {(producoesAgrupadasVisiveis as any[]).map((grupo) => {
                    const pr = produto.get(grupo.produtoId);
                    const ids = grupo.linhas.map((x: any) => x.id);
                    const resumoVariacoes = grupo.variacoes.map((v: any) => `${v.quantidade}×${v.label}`).join(" + ");
                    return (
                      <article key={grupo.produtoId} className="rounded-2xl border bg-white p-4">
                        <div className="flex flex-wrap items-center gap-4">
                          <div className="min-w-0 flex-1 sm:min-w-[220px]">
                            <h3 className="font-bold">{rotuloProduto(pr)}</h3>
                            <p className="text-sm text-[#62766b]">{grupo.total} unidades · {resumoVariacoes}</p>
                          </div>
                          <span className="rounded-full bg-[#e0f2e7] px-3 py-1 text-xs font-bold text-[#087443]">
                            {grupo.status === "concluida" ? "Concluída" : grupo.status === "em_preparo" ? "Em preparo" : "Planejada"}
                          </span>
                          <Botao leve onClick={() => abrir("ficha-producao", pr)}><BookOpen size={16} />Ver ficha da produção</Botao>
                          <Botao leve onClick={() => abrir("ficha-montagem", pr)}><CookingPot size={16} />Ver ficha de montagem</Botao>
                          <Botao leve onClick={() => abrir("editar-producao", { produto: pr, linhas: grupo.linhas })}><Pencil size={16} />Editar quantidades</Botao>
                          {grupo.status === "planejada" && <Botao leve onClick={async () => {
                            const { error } = await supabase.from("cozinha_producoes").update({ status: "em_preparo", updated_at: new Date().toISOString() }).in("id", ids);
                            if (error) toast.error(error.message); else invalidar("coz-prod-dia");
                          }}>Começar preparo</Botao>}
                          {grupo.status !== "concluida" && <Botao onClick={async () => {
                            if (alertasEstoquePlanejado.length) toast.warning(`Atenção: estoque insuficiente para ${alertasEstoquePlanejado.join(", ")}. A produção será registrada mesmo assim.`);
                            for (const linha of grupo.linhas.filter((x: any) => x.status !== "concluida")) {
                              const { error } = await supabase.rpc("concluir_producao_cozinha", { p_producao_id: linha.id } as any);
                              if (error) return toast.error(error.message);
                            }
                            invalidar("coz-prod-dia", "coz-estoque-marmitas");
                            toast.success("Produção concluída e adicionada ao estoque da cozinha.");
                          }}><CheckCircle2 size={16} />Marcar como produzida</Botao>}
                          {grupo.status === "concluida" && <Botao leve onClick={async () => {
                            for (const linha of grupo.linhas) {
                              const { error } = await supabase.rpc("reverter_conclusao_producao_cozinha", { p_producao_id: linha.id } as any);
                              if (error) return toast.error(error.message);
                            }
                            invalidar("coz-prod-dia", "coz-estoque-marmitas");
                            toast.success("Produção voltou para planejada e o saldo da cozinha foi corrigido.");
                          }}>Marcar como pendente</Botao>}
                          <button aria-label={`Excluir ${pr?.nome || "produção"}`} onClick={async () => {
                            if (!window.confirm(`Excluir todos os lançamentos de ${pr?.nome || "produção"} deste dia?`)) return;
                            if (grupo.linhas.some((x: any) => x.status === "concluida")) return toast.error("Antes de excluir, marque esta produção como pendente para corrigir o estoque.");
                            const { error } = await supabase.from("cozinha_producoes").delete().in("id", ids);
                            if (error) toast.error(error.message); else { invalidar("coz-prod-dia"); toast.success("Lançamentos excluídos."); }
                          }} className="rounded-xl p-2.5 text-red-600 hover:bg-red-50"><Trash2 size={18} /></button>
                        </div>
                        {grupo.linhas.length > 1 && <details className="mt-3 border-t border-[#edf1ed] pt-3">
                          <summary className="cursor-pointer text-xs font-bold text-[#527164]">Ver variações separadas</summary>
                          <div className="mt-2 grid gap-2 sm:grid-cols-3">{grupo.variacoes.map((v: any) => <div key={v.id} className="rounded-xl bg-[#f4f7f4] px-3 py-2 text-sm"><b>{v.label}</b><span className="ml-2 text-[#62766b]">{v.quantidade} un</span></div>)}</div>
                        </details>}
                      </article>
                    );
                  })}
                </div>
              )}
                </>
              )}
            </section>
          )}
          {aba === "separar" && (
            <section>
              <Titulo
                titulo="Separar e preparar hoje"
                texto="Totais calculados conforme as fichas técnicas e a produção planejada."
                acao={separarAjustado.length ? (
                  <Botao leve onClick={() => imprimirElemento("separar-hoje-impressao", `Separar hoje — ${new Date(`${dataProducao}T12:00:00`).toLocaleDateString("pt-BR")}`)}>
                    <BookOpen size={18} />
                    Exportar PDF
                  </Botao>
                ) : null}
              />
              {ingredientesManuaisDia.isLoading && <p role="status" className="mb-3 rounded-lg bg-white p-3 text-sm">Carregando ajustes de ingredientes…</p>}
              {ingredientesManuaisDia.isError && <p role="alert" className="mb-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm font-bold text-red-700">Não foi possível carregar os ajustes deste dia. Confira a conexão antes de usar os totais.</p>}
              {!ingredientesManuaisDia.isLoading && !ingredientesManuaisDia.isError &&
                <NovaAdicaoIngrediente data={dataProducao} calculados={separar} catalogo={ingredientes as any[]} controle={ingredientesManuaisDia} />
              }
                            <div className="grid gap-3 md:grid-cols-2">
                {!separarAjustado.length ? (
                  <Vazio texto="Adicione produção e cadastre fichas técnicas para gerar a lista." />
                ) : (
                  separarAjustado.map((x) => (
                    <article key={x.id} className="rounded-2xl border bg-white p-4">
                      <h3 className="font-bold">{x.item.nome}</h3>
                      <p className="mt-2 text-2xl font-black text-[#087443]">
                        {x.qb ? "a gosto" : formatarQuantidadeProducao(x.quantidade, x.unidade, x.item?.nome)}
                      </p>
                      {notaBatatas(x) && <p className="mt-1 text-sm font-bold text-[#087443]">{notaBatatas(x)}</p>}
                      <p className="mt-2 text-xs text-[#62766b]">
                        Usado em: {x.pratos.join(" · ")}
                      </p>
                      <EditarQuantidadeIngrediente data={dataProducao} linha={x} controle={ingredientesManuaisDia} catalogo={ingredientes as any[]} />
                    </article>
                  ))
                )}
              </div>

              {separarAjustado.length > 0 && (
                <div id="separar-hoje-impressao" className="hidden print-only">
                  <section>
                    <p className="text-sm font-black text-[#087443]">SaborosaMente - Separar e preparar hoje</p>
                    <h2 className="mt-1 text-2xl font-black text-[#173a2d]">Lista de separação da cozinha</h2>
                    <p className="mt-1 text-sm text-[#62766b]">Produção de {new Date(`${dataProducao}T12:00:00`).toLocaleDateString("pt-BR")}</p>
                    <p className="mt-2 text-sm text-[#62766b]">Quantidades cruas para separar, já considerando os ganhos × e perdas % cadastrados.</p>
                  </section>
                  <section className="mt-4">
                    <div className="rounded-xl border border-[#dbe7dd] bg-white">
                      <div className="grid bg-[#173a2d] px-3 py-2 text-xs font-bold uppercase text-white" style={{gridTemplateColumns:"minmax(260px,1fr) 150px 1fr"}}>
                        <span>Ingrediente</span><span>Quantidade</span><span>Usado em</span>
                      </div>
                      {separarAjustado.map((x) => (
                        <div key={`pdf-${x.id}-${x.unidade}`} className="grid min-w-0 items-center border-t border-[#dbe7dd] px-2 py-2 text-[13px] sm:px-3 sm:text-sm" style={{gridTemplateColumns:"minmax(260px,1fr) 150px 1fr"}}>
                          <b>{x.item.nome}</b>
                          <b className="text-[#087443]">{x.qb ? "QB · a gosto" : formatarQuantidadeProducao(x.quantidade, x.unidade, x.item?.nome)}{notaBatatas(x) && <small className="block">{notaBatatas(x)}</small>}</b>
                          <span className="text-xs text-[#62766b]">{(x.pratos || []).map((nome: string) => String(nome).match(/\b([A-Z]{2}\d{2})\b/)?.[1] || nome).join(" · ")}</span>
                        </div>
                      ))}
                    </div>
                  </section>
                </div>
              )}
            </section>
          )}
          {aba === "compras" && (
            <>
              {ingredientesManuaisDia.isLoading && <p className="mb-3 p-3">Carregando ajustes manuais…</p>}
              {ingredientesManuaisDia.isError && <p role="alert" className="mb-3 rounded-lg border border-red-200 bg-red-50 p-3 text-sm font-bold text-red-700">Erro ao carregar ajustes manuais. Lista de compras indisponível até corrigir a conexão.</p>}
              {!ingredientesManuaisDia.isLoading && !ingredientesManuaisDia.isError &&
              <NovaAdicaoIngrediente data={dataProducao} calculados={separar} catalogo={ingredientes as any[]} controle={ingredientesManuaisDia} />}
              {!ingredientesManuaisDia.isError && !ingredientesManuaisDia.isLoading && <ListaCompras
              dataProducao={dataProducao}
              necessidades={ingredientesManuaisDia.isLoading || ingredientesManuaisDia.isError ? [] : separarAjustado}
              estoque={estoque as any[]}
            />}
            </>
          )}
          {aba === "gestao" && <GestaoOperacional />}
          {aba === "ingredientes" && (
            <section>
              <Titulo
                titulo="Ingredientes"
                texto="Cadastre cada item uma vez, com último valor pago, custo e rendimento."
                acao={
                  <Botao onClick={() => abrir("ingrediente")}>
                    <Plus size={18} />
                    Novo ingrediente
                  </Botao>
                }
              />
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
                {!(ingredientes as any[]).length ? (
                  <Vazio texto="Cadastre o primeiro ingrediente para começar." />
                ) : (
                  (ingredientes as any[]).map((x) => (
                    <article key={x.id} className="rounded-2xl border bg-white p-4">
                      <div className="flex justify-between">
                        <h3 className="font-bold">{x.nome}</h3>
                        <button onClick={() => abrir("ingrediente", x)} className="text-[#087443]">
                          <Pencil size={17} />
                        </button>
                      </div>
                      <p className="mt-3 font-bold text-[#087443]">
                        {x.unidade_medida === "un"
                          ? `${valor(n(x.custo_por_unidade))}/un`
                          : x.unidade_medida === "L"
                            ? `${valor(n(x.custo_por_unidade))}/L`
                            : `${valor(n(x.custo_por_kg))}/kg`}
                      </p>
                      <p className="mt-1 text-xs text-[#62766b]">
                        Último pago:{" "}
                        {x.ultimo_valor_pago == null ? "—" : valor(n(x.ultimo_valor_pago))} ·
                        {x.tipo_rendimento === "perda"
                          ? `Perda: ${n(x.quebra_percentual)}%`
                          : x.tipo_rendimento === "ganho"
                            ? `Ganho: ×${n(x.fator_rendimento)}`
                            : "Sem perda ou ganho"}
                      </p>
                    </article>
                  ))
                )}
              </div>
            </section>
          )}
          {aba === "preparacoes" && (
            <section>
              <Titulo
                titulo="Preparações"
                texto="Molhos, purês e bases: cada cadastro representa uma receita-base que escala proporcionalmente na produção."
                acao={
                  <Botao onClick={() => abrir("preparacao")}>
                    <Plus size={18} />
                    Nova preparação
                  </Botao>
                }
              />
              <div className="grid gap-4 lg:grid-cols-2">
                {!(preparacoes as any[]).length ? (
                  <Vazio texto="Cadastre um molho ou outra preparação pronta." />
                ) : (
                  (preparacoes as any[]).map((x) => (
                    <article key={x.id} className="rounded-2xl border bg-white p-5">
                      <div className="flex justify-between">
                        <div>
                          <h3 className="font-bold">{x.nome}</h3>
                          <p className="mt-1 text-sm text-[#087443]">
                            Receita-base proporcional · {(itensPrep.get(x.id) || []).length} ingrediente(s)
                          </p>
                        </div>
                        <button onClick={() => abrir("preparacao", x)} className="text-[#087443]">
                          <Pencil size={17} />
                        </button>
                      </div>
                      <p className="mt-3 text-xs text-[#62766b]">
                        {(itensPrep.get(x.id) || [])
                          .map((l) => ing.get(l.ingrediente_id)?.nome)
                          .filter(Boolean)
                          .join(" · ") || "Sem ingredientes cadastrados"}
                      </p>
                    </article>
                  ))
                )}
              </div>
            </section>
          )}
          {aba === "marmitas" && (
            <section>
              <Titulo
                titulo="Itens de produção e fichas técnicas"
                texto="Escolha refeições, sopas ou complementos e informe as gramas de cada componente por tamanho."
              />
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {marmitas.map((x: any) => {
                  const r = rec.get(x.id),
                    quantidade = (itensRec.get(r?.id) || []).length;
                  return (
                    <article key={x.id} className="overflow-hidden rounded-2xl border bg-white">
                      <div className="h-36 bg-[#e9f1e8]">
                        {x.imagem_url || x.imagens?.[0] ? (
                          <img
                            src={x.imagem_url || x.imagens?.[0]}
                            className="size-full object-cover"
                            alt=""
                          />
                        ) : (
                          <div className="grid size-full place-items-center text-[#087443]">
                            <ChefHat />
                          </div>
                        )}
                      </div>
                      <div className="p-4">
                        <h3 className="font-bold">{x.nome}</h3>
                        <p className="mt-1 text-xs text-[#62766b]">
                          {quantidade
                            ? `${quantidade} componente(s) cadastrado(s)`
                            : "Ficha técnica ainda não cadastrada"}
                        </p>
                        <div className="mt-3">
                          <Botao leve onClick={() => abrir("receita", x)}>
                            <Pencil size={16} />
                            {quantidade ? "Editar ficha" : "Cadastrar ficha"}
                          </Botao>
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          )}
          {aba === "estoque" && (
            <section>
              <Titulo
                titulo="Estoque geral"
                texto="Saldo de refeições, sopas, complementos e ingredientes da cozinha."
              />
              <div className="mb-5 flex flex-wrap items-center gap-2">
                <div className="inline-flex rounded-xl bg-[#e7eee8] p-1">
                <button
                  onClick={() => setEstoqueAba("loja")}
                  className={`rounded-lg px-4 py-2 text-sm font-bold ${estoqueAba === "loja" ? "bg-white text-[#087443]" : "text-[#62766b]"}`}
                >
                  Loja
                </button>
                <button
                  onClick={() => setEstoqueAba("cozinha")}
                  className={`rounded-lg px-4 py-2 text-sm font-bold ${estoqueAba === "cozinha" ? "bg-white text-[#087443]" : "text-[#62766b]"}`}
                >
                  Cozinha
                </button>
                <button
                  onClick={() => setEstoqueAba("geral")}
                  className={`rounded-lg px-4 py-2 text-sm font-bold ${estoqueAba === "geral" ? "bg-white text-[#087443]" : "text-[#62766b]"}`}
                >
                  Geral
                </button>
                </div>
                <button type="button" onClick={() => { void invalidar("coz-estoque-marmitas", "coz-prod"); }}
                  disabled={atualizandoEstoqueMarmitas}
                  className="inline-flex min-h-9 items-center gap-1.5 rounded-xl border border-[#cbd8ce] bg-white px-3 py-2 text-xs font-bold text-[#087443] disabled:opacity-60">
                  <RefreshCw size={14} aria-hidden="true" className={atualizandoEstoqueMarmitas ? "animate-spin" : ""} />
                  {atualizandoEstoqueMarmitas ? "Atualizando..." : "Atualizar saldos"}
                </button>
              </div>
              {erroEstoqueMarmitas && (
                <p role="alert" className="mb-3 rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-sm font-bold text-amber-900">
                  Não foi possível consultar o estoque da cozinha. Clique em Atualizar saldos para tentar novamente.
                </p>
              )}
              {estoqueAba === "loja" ? (
                <ListaEstoquePronto produtos={marmitas} local="loja" />
              ) : estoqueAba === "geral" ? (
                <ListaEstoquePronto produtos={marmitas} local="geral" saldosCozinha={estoqueMarmitasPorProduto} />
              ) : (
                <div className="grid gap-6">
                  <div className="grid gap-3 lg:grid-cols-2">
                    <div className="mb-5 rounded-2xl border border-[#b9d6c2] bg-white p-4 sm:p-5">
                      <h3 className="flex items-center gap-2 font-black text-[#173a2d]"><Store size={19} /> Transferir para a loja</h3>
                      <p className="mt-1 text-sm text-[#62766b]">
                        Selecione um produto com saldo na cozinha. As unidades sairão da cozinha e entrarão na loja.
                      </p>
                      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                        <select className={input + " min-w-0 flex-1"} aria-label="Produto para transferência"
                          value={produtoTransferenciaRapida} onChange={(e) => setProdutoTransferenciaRapida(e.target.value)}>
                          <option value="">Selecionar produto</option>
                          {marmitas.filter((x: any) => tamanhosDoProduto(x).some((t) => {
                            const saldo = estoqueMarmitasPorProduto.get(x.id);
                            const chave = (t.id === "150" ? "estoque_200g" : "estoque_" + t.id + "g") as "estoque_200g" | "estoque_300g" | "estoque_400g";
                            return n(saldo?.[chave]) > 0;
                          })).map((x: any) => <option key={x.id} value={x.id}>{x.nome}</option>)}
                        </select>
                        <Botao disabled={!produtoTransferenciaRapida}
                          onClick={() => {
                            const escolhido = marmitas.find((x: any) => x.id === produtoTransferenciaRapida);
                            if (escolhido) abrir("transferencia", escolhido);
                          }}>Transferir</Botao>
                      </div>
                    </div>
                    <AtualizarEstoqueCozinha
                      produtos={marmitas}
                      onAtualizado={() => { void invalidar("coz-estoque-marmitas", "coz-prod"); }}
                    />
                  </div>
                  <div>
                    <h3 className="mb-1 text-lg font-black">Estoque pronto na cozinha</h3>
                    <p className="mb-3 text-sm text-[#62766b]">Transfira ou atualize as quantidades por produto e tamanho.</p>
                    <ListaEstoquePronto
                      produtos={marmitas}
                      local="cozinha"
                      saldosCozinha={estoqueMarmitasPorProduto}
                      onTransferir={(produto) => abrir("transferencia", produto)}
                      onAtualizar={(produto) => abrir("ajuste-marmitas", produto)}
                    />
                  </div>
                  <div>
                    <h3 className="mb-1 text-lg font-black">Ingredientes da cozinha</h3>
                    {(estoque as any[]).filter((x) => n(x.quantidade_atual) <= n(x.quantidade_minima)).length > 0 && <p className="mb-3 rounded-xl bg-[#fff4d9] px-3 py-2 text-sm font-bold text-[#8b5a00]">{(estoque as any[]).filter((x) => n(x.quantidade_atual) <= n(x.quantidade_minima)).length} ingrediente(s) no estoque mínimo ou abaixo.</p>}
                    <div className="overflow-hidden rounded-2xl border border-[#d9e3da] bg-white">
                      <div className="divide-y divide-[#e8eee7]">
                        {(estoque as any[]).map((x) => {
                          const baixo = n(x.quantidade_atual) <= n(x.quantidade_minima);
                          return (
                            <div key={x.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 px-3 py-2.5 sm:px-4">
                              <div className="min-w-0 flex-1">
                                <h4 className="break-words text-sm font-semibold text-[#173a2d]">{x.ingrediente}</h4>
                                <p className="text-[11px] text-[#62766b]">Mínimo: {x.quantidade_minima} {x.unidade}</p>
                              </div>
                              <span className={`shrink-0 rounded-md px-2 py-1 text-xs font-black tabular-nums ${baixo ? "bg-amber-50 text-[#a56808]" : "bg-[#e2f3e6] text-[#075636]"}`}>{x.quantidade_atual} {x.unidade}</span>
                              <button type="button" onClick={() => abrir("ajuste-estoque", x)}
                                className="inline-flex min-h-8 items-center gap-1 rounded-lg border border-[#bcd8c5] px-2.5 py-1.5 text-xs font-bold text-[#087443]"
                                aria-label={`Ajustar estoque de ${x.ingrediente}`}>
                                <Pencil size={13} aria-hidden="true" /> Ajustar
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </section>
          )}
          {aba === "relatorio" && (
            <section>
              <Titulo titulo="Relatório diário" texto="Acompanhe a produção, transferências e consumo do dia selecionado." />
              <div className="mb-5 grid gap-3 sm:grid-cols-3">
                <article className="rounded-2xl bg-[#e0f2e7] p-4"><p className="text-xs font-bold">Produzidas</p><p className="mt-1 text-2xl font-black">{(producoes as any[]).filter((p) => p.status === "concluida").reduce((s, p) => s + n(p.quantidade_produzida), 0)}</p></article>
                <article className="rounded-2xl bg-[#e8f1ff] p-4"><p className="text-xs font-bold">Transferidas para a loja</p><p className="mt-1 text-2xl font-black">{(transferencias as any[]).filter((t) => String(t.created_at).slice(0,10) === dataProducao).reduce((s, t) => s + n(t.quantidade), 0)}</p></article>
                <article className="rounded-2xl bg-[#fff4d9] p-4"><p className="text-xs font-bold">Alertas de ingrediente</p><p className="mt-1 text-2xl font-black">{(estoque as any[]).filter((x) => n(x.quantidade_atual) <= n(x.quantidade_minima)).length}</p></article>
              </div>
              <div className="grid gap-6 lg:grid-cols-2">
                <div className="rounded-2xl border bg-white p-4"><h3 className="font-black">Transferências para a loja</h3><div className="mt-3 grid gap-2">{(transferencias as any[]).filter((t) => String(t.created_at).slice(0,10) === dataProducao).length ? (transferencias as any[]).filter((t) => String(t.created_at).slice(0,10) === dataProducao).map((t) => <div key={t.id} className="flex justify-between rounded-xl bg-[#f4f7f4] p-3 text-sm"><span>{produto.get(t.produto_id)?.nome || "Marmita"} · {labelGramatura(t.tamanho)}</span><b>{t.quantidade} un</b></div>) : <p className="text-sm text-[#62766b]">Nenhuma transferência neste dia.</p>}</div></div>
                <div className="rounded-2xl border bg-white p-4"><h3 className="font-black">Últimos consumos de ingredientes</h3><div className="mt-3 grid gap-2">{(movimentosIngredientes as any[]).filter((m) => m.tipo === "consumo_producao" && String(m.created_at).slice(0,10) === dataProducao).length ? (movimentosIngredientes as any[]).filter((m) => m.tipo === "consumo_producao" && String(m.created_at).slice(0,10) === dataProducao).map((m) => <div key={m.id} className="flex justify-between rounded-xl bg-[#f4f7f4] p-3 text-sm"><span>{ing.get(m.ingrediente_id)?.nome || "Ingrediente"}</span><b>{Math.abs(n(m.quantidade)).toLocaleString("pt-BR")} g</b></div>) : <p className="text-sm text-[#62766b]">Nenhum consumo registrado neste dia.</p>}</div></div>
              </div>
            </section>
          )}
          {aba === "cardapio" && (
            <>
              <AuditoriaCardapioCozinha
                produtos={marmitas}
                receitas={receitas as any[]}
                receitaItens={receitaItens as any[]}
                montagemItens={montagemItens as any[]}
                preparacoes={preparacoes as any[]}
                preparacaoItens={preparacaoItens as any[]}
                ingredientes={ingredientes as any[]}
              />
              <CardapioCompleto
                produtos={marmitas}
                receitas={receitas as any[]}
                receitaItens={receitaItens as any[]}
                montagemItens={montagemItens as any[]}
                preparacoes={preparacoes as any[]}
                preparacaoItens={preparacaoItens as any[]}
                ingredientes={ingredientes as any[]}
                embalagens={embalagens as any[]}
                onOpenRecipe={(produtoSelecionado) => abrir("receita", produtoSelecionado)}
              />
            </>
          )}
          {aba === "embalagens" && <EmbalagensManager />}
          {aba === "etiquetas" && <EtiquetasManager />}
        </main>
      </div>
      {modal === "producao" && (
        <ProducaoModal
          marmitas={marmitas}
          dataInicial={dataProducao}
          fechar={() => setModal(null)}
          salvar={async (produtoId: string, data: string, qs: any, observacao: string) => {
            if (!produtoId) return toast.error("Escolha o item de produção.");
            const {
              data: { user },
            } = await supabase.auth.getUser();
            const linhas = TAMANHOS.filter((t) => n(qs[t.id]) > 0).map((t) => ({
              data_producao: data,
              produto_id: produtoId,
              gramatura: t.id,
              quantidade_planejada: n(qs[t.id]),
              observacao: observacao || null,
              created_by: user?.id,
            }));
            if (!linhas.length) return toast.error("Informe ao menos uma quantidade.");
            const { error } = await supabase.from("cozinha_producoes").insert(linhas);
            if (error) toast.error(error.message);
            else {
              invalidar("coz-prod-dia");
              setModal(null);
              toast.success("Produção adicionada.");
            }
          }}
        />
      )}
      {modal === "editar-producao" && edit && (
        <EditarProducaoModal
          produto={edit.produto}
          linhas={edit.linhas}
          fechar={() => setModal(null)}
          salvar={async (qs: Record<string, number>) => {
            if (edit.linhas.some((x: any) => x.status === "concluida")) return toast.error("Marque a produção como pendente antes de editar as quantidades.");
            for (const tamanho of TAMANHOS) {
              const existentes = edit.linhas.filter((x: any) => x.gramatura === tamanho.id);
              const quantidade = n(qs[tamanho.id]);
              if (existentes.length) {
                const [principal, ...duplicadas] = existentes;
                if (quantidade > 0) {
                  const { error } = await supabase.from("cozinha_producoes").update({ quantidade_planejada: quantidade, updated_at: new Date().toISOString() }).eq("id", principal.id);
                  if (error) return toast.error(error.message);
                } else {
                  const { error } = await supabase.from("cozinha_producoes").delete().eq("id", principal.id);
                  if (error) return toast.error(error.message);
                }
                if (duplicadas.length) await supabase.from("cozinha_producoes").delete().in("id", duplicadas.map((x: any) => x.id));
              } else if (quantidade > 0) {
                const { data: { user } } = await supabase.auth.getUser();
                const { error } = await supabase.from("cozinha_producoes").insert({ data_producao: dataProducao, produto_id: edit.produto.id, gramatura: tamanho.id, quantidade_planejada: quantidade, created_by: user?.id });
                if (error) return toast.error(error.message);
              }
            }
            await invalidar("coz-prod-dia");
            setModal(null);
            toast.success("Quantidades atualizadas.");
          }}
        />
      )}
      {modal === "ficha-producao" && edit && (
        <FichaProducaoModal
          produto={edit}
          dataProducao={dataProducao}
          producoes={(producoes as any[]).filter((p) => p.produto_id === edit.id)}
          receita={rec.get(edit.id)}
          montagem={itensMontagem.get(rec.get(edit.id)?.id) || []}
          preparacoes={preparacoes as any[]}
          embalagens={embalagens as any[]}
          itensPreparacao={itensPrep}
          itensReceita={itensRec.get(rec.get(edit.id)?.id) || []}
          ingredientes={ingredientes as any[]}
          fechar={() => setModal(null)}
        />
      )}
      {modal === "ficha-dia" && (
        <FichaProducaoDiaModal
          dataProducao={dataProducao}
          producoes={producoes as any[]}
          produtos={produtos as any[]}
          receitas={receitas as any[]}
          montagemPorReceita={itensMontagem}
          itensReceita={itensRec}
          separar={separar}
          preparacoes={preparacoes as any[]}
          itensPreparacao={itensPrep}
          ingredientes={ingredientes as any[]}
          salvarQuantidades={async (produtoId: string, qs: Record<string, number>) => {
            const linhasProduto = (producoes as any[]).filter((x:any)=>x.produto_id===produtoId);
            if (linhasProduto.some((x:any)=>x.status==="concluida")) throw new Error("Marque a produção como pendente antes de editar as quantidades.");
            for (const tamanho of TAMANHOS) {
              const existentes = linhasProduto.filter((x:any)=>x.gramatura===tamanho.id);
              const quantidade = Math.max(0, Math.floor(n(qs[tamanho.id])));
              if (existentes.length) {
                const [principal, ...duplicadas] = existentes;
                const operacao = quantidade > 0
                  ? supabase.from("cozinha_producoes").update({ quantidade_planejada:quantidade, updated_at:new Date().toISOString() }).eq("id",principal.id)
                  : supabase.from("cozinha_producoes").delete().eq("id",principal.id);
                const { error } = await operacao;
                if (error) throw error;
                if (duplicadas.length) await supabase.from("cozinha_producoes").delete().in("id",duplicadas.map((x:any)=>x.id));
              } else if (quantidade > 0) {
                const { data:{ user } } = await supabase.auth.getUser();
                const { error } = await supabase.from("cozinha_producoes").insert({ data_producao:dataProducao, produto_id:produtoId, gramatura:tamanho.id, quantidade_planejada:quantidade, created_by:user?.id });
                if (error) throw error;
              }
            }
            await invalidar("coz-prod-dia");
          }}
          fechar={() => setModal(null)}
        />
      )}
      {modal === "ficha-montagem" && edit && (
        <FichaMontagemModal
          produto={edit}
          dataProducao={dataProducao}
          producoes={(producoes as any[]).filter((p) => p.produto_id === edit.id)}
          receita={rec.get(edit.id)}
          montagem={itensMontagem.get(rec.get(edit.id)?.id) || []}
          preparacoes={preparacoes as any[]}
          ingredientes={ingredientes as any[]}
          fechar={() => setModal(null)}
        />
      )}
      {modal === "transferencia" && (
        <TransferenciaEstoqueModal
          produto={edit}
          saldo={estoqueMarmitasPorProduto.get(edit?.id)}
          fechar={() => setModal(null)}
          salvar={async (tamanho: string, quantidade: number) => {
            const { error } = await supabase.rpc("transferir_cozinha_para_loja", {
              p_produto_id: edit.id,
              p_tamanho: tamanho,
              p_quantidade: quantidade,
            } as any);
            if (error) return toast.error(error.message);
            await invalidar("coz-estoque-marmitas", "coz-prod", "coz-transferencias");
            setProdutoTransferenciaRapida("");
            setModal(null);
            toast.success("Transferência concluída. Estoque da loja atualizado.");
          }}
        />
      )}
      {modal === "ajuste-marmitas" && (
        <AjusteEstoqueMarmitasModal
          produto={edit}
          saldo={estoqueMarmitasPorProduto.get(edit?.id)}
          fechar={() => setModal(null)}
          salvar={async (tamanho: string, quantidade: number, observacao: string) => {
            const { error } = await supabase.rpc("ajustar_estoque_marmitas_cozinha", {
              p_produto_id: edit.id,
              p_tamanho: tamanho,
              p_quantidade: quantidade,
              p_observacao: observacao || null,
            } as any);
            if (error) {
              toast.error(error.message);
              return;
            }
            await invalidar("coz-estoque-marmitas");
            setModal(null);
            toast.success("Estoque da cozinha atualizado. A loja não foi alterada.");
          }}
        />
      )}
      {modal === "ajuste-estoque" && <AjusteEstoqueModal item={edit} fechar={() => setModal(null)} salvar={async (quantidade: number, minimo: number, observacao: string) => {
        const { error } = await supabase.rpc("ajustar_estoque_ingrediente", { p_ingrediente_id: edit.ingrediente_id, p_quantidade: quantidade, p_minimo: minimo, p_observacao: observacao || null } as any);
        if (error) return toast.error(error.message);
        invalidar("coz-estoque", "coz-movimentos-ingredientes"); setModal(null); toast.success("Estoque do ingrediente atualizado.");
      }} />}
      {modal === "ingrediente" && (
        <IngredienteModal
          item={edit}
          fechar={() => setModal(null)}
          salvar={async (d: any) => {
            const resultado = await salvarIngredienteCadastro(edit, d);
            if (!resultado) return;
            if (resultado.duplicado) {
              toast.error(`Já existe o ingrediente "${resultado.data.nome}". Edite o cadastro existente em vez de criar outro.`);
              return;
            }
            setModal(null);
            toast.success("Ingrediente salvo e atualizado em todas as fichas que o utilizam.");
          }}
        />
      )}
      {modal === "preparacao" && (
        <PreparacaoModal
          item={edit}
          ingredientes={ingredientes as any[]}
          preparacoes={preparacoes as any[]}
          linhasIniciais={itensPrep.get(edit?.id) || []}
          fechar={() => setModal(null)}
          salvar={async (d: any, linhas: any[]) => {
            const {
              data: { user },
            } = await supabase.auth.getUser();
            const payload = { ...d, updated_by: user?.id, updated_at: new Date().toISOString() };
            const { data, error } = edit?.id
              ? await supabase
                  .from("cozinha_preparacoes")
                  .update(payload)
                  .eq("id", edit.id)
                  .select()
                  .single()
              : await supabase.from("cozinha_preparacoes").insert(payload).select().single();
            if (error || !data) return toast.error(error?.message || "Erro ao salvar.");
            await supabase.from("cozinha_preparacao_itens").delete().eq("preparacao_id", data.id);
            const validas = linhas.filter((x) => x.ingrediente_id || x.preparacao_componente_id);
            if (validas.length) {
              const { error: e } = await supabase
                .from("cozinha_preparacao_itens")
                .insert(validas.map((x, i) => ({ ...x, preparacao_id: data.id, ordem: i })));
              if (e) return toast.error(e.message);
            }
            invalidar("coz-prep", "coz-prep-itens");
            setModal(null);
            toast.success("Preparação salva.");
          }}
        />
      )}
      {modal === "receita" && (
        <ReceitaModal
          produto={edit}
          receita={rec.get(edit?.id)}
          linhasIniciais={itensRec.get(rec.get(edit?.id)?.id) || []}
          montagemInicial={itensMontagem.get(rec.get(edit?.id)?.id) || []}
          ingredientes={ingredientes as any[]}
          preparacoes={preparacoes as any[]}
          embalagens={embalagens as any[]}
          itensPreparacao={itensPrep}
          custoIng={custoIng}
          custoPrep={custoPrep}
          salvarIngredienteFicha={async (itemAtual: any, dados: any) => {
            const resultado = await salvarIngredienteCadastro(itemAtual, dados);
            if (!resultado) return null;
            if (resultado.duplicado && !itemAtual?.id) {
              toast.info(`"${resultado.data.nome}" já existia. Usei o cadastro existente para evitar duplicidade.`);
            } else if (!resultado.duplicado) {
              toast.success(itemAtual?.id ? "Ingrediente atualizado em todas as fichas." : "Ingrediente criado e vinculado.");
            }
            return resultado;
          }}
          fechar={() => setModal(null)}
          salvar={async (linhas: any[], montagem: MontagemLinha[], margemPercentual: number) => {
            const { data: { user } } = await supabase.auth.getUser();
            const preparacoesExistentes = Array.isArray(rec.get(edit?.id)?.preparacoes) ? rec.get(edit?.id)?.preparacoes : [];
            const preparacoesFicha = Array.from(
              new Map(
                [
                  ...preparacoesExistentes.map((p: any) => [p.id, p]),
                  ...linhas
                    .filter((x) => x.preparacao_id)
                    .map((x) => [
                      x.preparacao_id,
                      {
                        id: x.preparacao_id,
                        nome: (preparacoes as any[]).find((p) => p.id === x.preparacao_id)?.nome || "Preparação",
                      },
                    ]),
                ].filter(([id]) => id),
              ).values(),
            );
            const { data, error } = await supabase.from("cozinha_receitas").upsert({ produto_id: edit.id, margem_custo_percentual: Math.max(0,margemPercentual), ingredientes: [], modo_preparo: rec.get(edit.id)?.modo_preparo || null, preparacoes: preparacoesFicha.filter((p:any)=>linhas.some((l:any)=>l.preparacao_id===p.id)), updated_by: user?.id, updated_at: new Date().toISOString() }, { onConflict: "produto_id" }).select().single();
            if (error || !data) return toast.error(error?.message || "Erro ao salvar.");
            await qc.invalidateQueries({queryKey:["admin-financeiro-operacional"]});
            const { error: apagarIngredientes } = await supabase.from("cozinha_receita_itens").delete().eq("receita_id", data.id);
            if (apagarIngredientes) return toast.error(apagarIngredientes.message);
            const validas = linhas.filter((x) => x.ingrediente_id || x.preparacao_id);
            if (validas.length) {
              const { error: e } = await supabase.from("cozinha_receita_itens").insert(validas.map((x, i) => ({ ...x, receita_id: data.id, ordem: i, operacao_producao: x.operacao_producao || "direto", fator_producao: n(x.fator_producao || 1) })));
              if (e) return toast.error(e.message);
            }
            const { error: apagarMontagem } = await supabase.from("cozinha_receita_montagem_itens").delete().eq("receita_id", data.id);
            if (apagarMontagem) return toast.error(apagarMontagem.message);
            const final = montagem.filter((x) => x.nome.trim());
            if (final.length) {
              const { error: e } = await supabase.from("cozinha_receita_montagem_itens").insert(final.map((x, i) => ({ receita_id: data.id, nome: x.nome.trim(), gramas_150: n(x.gramas_150), gramas_200: n(x.gramas_200), gramas_300: n(x.gramas_300), gramas_400: n(x.gramas_400), observacao: x.observacao || null, observacao_200: x.observacao_200 || null, observacao_300: x.observacao_300 || null, observacao_400: x.observacao_400 || null, ordem: i })));
              if (e) return toast.error(e.message);
            }
            invalidar("coz-rec", "coz-rec-itens", "coz-montagem-itens");
            setModal(null); toast.success("Ficha técnica salva.");
          }}        />
      )}
    </div>
  );
}
function Titulo({ titulo, texto, acao }: any) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h2 className="text-3xl font-black">{titulo}</h2>
        <p className="mt-1 text-sm text-[#62766b]">{texto}</p>
      </div>
      {acao}
    </div>
  );
}
function Vazio({ texto }: any) {
  return (
    <div className="rounded-2xl border border-dashed border-[#bed2c4] bg-white p-10 text-center text-sm text-[#62766b]">
      {texto}
    </div>
  );
}
function Botao({ children, onClick, leve = false, disabled = false }: any) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={`inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold disabled:cursor-not-allowed disabled:opacity-50 ${leve ? "border border-[#bcd8c5] bg-white text-[#087443]" : "bg-[#087443] text-white"}`}
    >
      {children}
    </button>
  );
}
function Janela({ titulo, fechar, children }: any) {
  return (
    <div className="fixed inset-0 z-30 overflow-x-hidden overflow-y-auto bg-black/45 p-1.5 sm:p-4">
      <div className="mx-auto my-1.5 w-full max-w-6xl min-w-0 overflow-hidden rounded-2xl bg-white p-2.5 shadow-2xl sm:my-4 sm:p-5">
        <div className="mb-3 flex min-w-0 items-start justify-between gap-3 sm:mb-5">
          <h3 className="min-w-0 break-words text-lg font-black sm:text-xl">{titulo}</h3>
          <button onClick={fechar}>
            <X />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
function Campo({ label, children }: any) {
  return (
    <label className="block text-sm font-bold text-[#355445]">
      <span className="mb-1.5 block">{label}</span>
      {children}
    </label>
  );
}
// Estoque pronto compartilhado entre inclusão e edição do planejamento.
function useEstoqueProntoProducao(produto: string) {
  return useQuery({
    queryKey: ["coz-estoque-pronto-form-producao", produto],
    enabled: Boolean(produto),
    staleTime: 0,
    refetchOnWindowFocus: true,
    queryFn: async () => {
      const [loja, cozinha] = await Promise.all([
        supabase.from("produtos")
          .select("estoque_200g,estoque_300g,estoque_400g")
          .eq("id", produto).single(),
        supabase.from("cozinha_estoque_marmitas")
          .select("estoque_200g,estoque_300g,estoque_400g")
          .eq("produto_id", produto).maybeSingle(),
      ]);
      if (loja.error) throw loja.error;
      if (cozinha.error) throw cozinha.error;
      return { loja: loja.data, cozinha: cozinha.data };
    },
  });
}
function ProducaoModal({ marmitas, dataInicial, fechar, salvar }: any) {
  const [produto, setProduto] = useState(""),
    [data, setData] = useState(dataInicial || hoje()),
    [q, setQ] = useState<any>({}),
    [obs, setObs] = useState(""),
    [salvando, setSalvando] = useState(false);
  const produtoSelecionado = marmitas.find((x: any) => x.id === produto);
  const tamanhosDisponiveis = tamanhosDoProduto(produtoSelecionado);
  const { data: saldos, isLoading: carregandoEstoque, isFetching: atualizandoEstoque,
    isError: erroEstoque, refetch: atualizarEstoque } = useEstoqueProntoProducao(produto);
  return (
    <Janela titulo="Adicionar à produção" fechar={fechar}>
      <div className="grid gap-4">
        <Campo label="Dia da produção">
          <input className={input} type="date" value={data} onChange={(e) => setData(e.target.value)} />
        </Campo>
        <Campo label="Item de produção">
          <select className={input} value={produto} onChange={(e) => setProduto(e.target.value)}>
            <option value="">Selecione o item</option>
            {marmitas.map((x: any) => (
              <option key={x.id} value={x.id}>
                {rotuloProduto(x)}
              </option>
            ))}
          </select>
        </Campo>
        {produto && (
          <div className="rounded-xl border border-[#c9dfd0] bg-[#f3f9f3] p-3" aria-live="polite">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="flex items-center gap-2 text-sm font-bold text-[#075636]">
                  <Package size={17} /> Estoque atual de marmitas prontas
                </p>
                <p className="mt-0.5 text-xs text-[#62766b]">
                  Total disponível na loja + cozinha, antes desta produção.
                </p>
              </div>
              <button type="button" disabled={atualizandoEstoque}
                onClick={() => { void atualizarEstoque(); }}
                className="flex items-center gap-1 rounded-lg border border-[#bdd5c3] bg-white px-2.5 py-1.5 text-xs font-semibold text-[#087443] hover:bg-[#e4f1e8] disabled:opacity-50">
                <RefreshCw size={13} className={atualizandoEstoque ? "animate-spin" : ""} />
                Atualizar
              </button>
            </div>
            {carregandoEstoque && <p className="mt-2 text-xs text-[#527164]">Consultando estoque…</p>}
            {erroEstoque && <p role="alert" className="mt-2 text-xs font-semibold text-red-700">
              Não foi possível consultar o estoque. Tente atualizar antes de decidir a quantidade.
            </p>}
            {saldos && !erroEstoque && <div className="mt-2 flex flex-wrap gap-2">
              {tamanhosDisponiveis.map((t) => {
                const saldo = consultarEstoquePronto(saldos.loja, saldos.cozinha, t.id);
                return saldo ? <span key={t.id} className="rounded-lg border border-[#d5e5d9] bg-white px-2.5 py-1 text-xs text-[#527164]">
                  {t.label}: <b className="text-[#075636]">{saldo.total.toLocaleString("pt-BR")} un</b>
                </span> : <span key={t.id} className="text-xs text-amber-800">{t.label}: sem estoque específico cadastrado</span>;
              })}
            </div>}
          </div>
        )}
        <div className="grid gap-3 sm:grid-cols-3">
          {tamanhosDisponiveis.map((t) => {
            const saldo = saldos && !erroEstoque
              ? consultarEstoquePronto(saldos.loja, saldos.cozinha, t.id) : null;
            return (
              <div key={t.id} className="rounded-xl border border-[#dbe7dd] bg-white p-3">
                <Campo label={t.label}>
                  <input
                    className={input}
                    min="0"
                    step="1"
                    inputMode="numeric"
                    type="number"
                    aria-label={`Quantidade a produzir de ${t.label}`}
                    value={q[t.id] || ""}
                    onChange={(e) => setQ({ ...q, [t.id]: e.target.value })}
                  />
                </Campo>
                {produto && saldo && (
                  <p className="mt-2 text-xs leading-relaxed text-[#527164]">
                    Em estoque: <b className="text-[#075636]">{saldo.total.toLocaleString("pt-BR")} un</b>
                    <span className="block">Loja {saldo.loja.toLocaleString("pt-BR")} · Cozinha {saldo.cozinha.toLocaleString("pt-BR")}</span>
                  </p>
                )}
                {produto && saldos && !saldo && (
                  <p className="mt-2 text-xs text-amber-800">Sem controle de estoque específico para este tamanho.</p>
                )}
              </div>
            );
          })}
        </div>
        <Campo label="Observação">
          <input
            className={input}
            value={obs}
            onChange={(e) => setObs(e.target.value)}
            placeholder="Opcional"
          />
        </Campo>
        <Botao
          disabled={salvando}
          onClick={async () => {
            if (salvando) return;
            setSalvando(true);
            try {
              await salvar(produto, data, q, obs);
            } finally {
              setSalvando(false);
            }
          }}
        >
          {salvando ? "Adicionando…" : "Adicionar produção"}
        </Botao>
      </div>
    </Janela>
  );
}
function EditarProducaoModal({ produto, linhas, fechar, salvar }: any) {
  const tamanhos = tamanhosDoProduto(produto);
  const { data: saldos, isLoading, isFetching, isError, refetch } = useEstoqueProntoProducao(produto.id);
  const [q, setQ] = useState<Record<string, number>>(() => Object.fromEntries(tamanhos.map((t) => [t.id, (linhas as any[]).filter((x: any) => x.gramatura === t.id).reduce((s: number, x: any) => s + n(x.quantidade_planejada), 0)])));
  return <Janela titulo={`Editar quantidades — ${rotuloProduto(produto)}`} fechar={fechar}>
    <p className="mb-4 text-sm text-[#62766b]">Informe quantas unidades serão produzidas em cada tamanho. Use zero para retirar um tamanho do planejamento.</p>
    <div className="mb-4 flex flex-wrap items-center justify-between gap-2 text-xs text-[#527164]" aria-live="polite">
      <span>Estoque atual de marmitas prontas · Loja + Cozinha</span>
      <button type="button" disabled={isFetching} onClick={() => { void refetch(); }} className="flex items-center gap-1 rounded-lg border border-[#bdd5c3] px-2.5 py-1.5 font-semibold text-[#087443] disabled:opacity-50">
        <RefreshCw size={13} className={isFetching ? "animate-spin" : ""} /> Atualizar estoque
      </button>
      {isLoading && <p className="w-full">Consultando estoque…</p>}
      {isError && <p role="alert" className="w-full text-red-700">Não foi possível consultar o estoque. Tente atualizar antes de decidir a quantidade.</p>}
    </div>
    <div className="grid gap-3 sm:grid-cols-3">{tamanhos.map((t) => {
      const saldo = saldos && !isError ? consultarEstoquePronto(saldos.loja, saldos.cozinha, t.id) : null;
      return <div key={t.id} className="rounded-xl border border-[#dbe7dd] bg-white p-3">
        <Campo label={t.label}><input className={input} min="0" step="1" inputMode="numeric" type="number" aria-label={`Quantidade a produzir de ${t.label}`} value={q[t.id] ?? 0} onChange={(e) => setQ((atual) => ({ ...atual, [t.id]: Math.max(0, n(e.target.value)) }))} /></Campo>
        {saldo && <p className="mt-2 text-xs leading-relaxed text-[#527164]">
          Em estoque: <b className="text-[#075636]">{saldo.total.toLocaleString("pt-BR")} un</b>
          <span className="block">Loja {saldo.loja.toLocaleString("pt-BR")} · Cozinha {saldo.cozinha.toLocaleString("pt-BR")}</span>
        </p>}
        {saldos && !isError && !saldo && <p className="mt-2 text-xs text-amber-800">Sem controle de estoque específico para este tamanho.</p>}
      </div>;
    })}</div>
    <div className="mt-5 flex justify-end gap-2"><Botao leve onClick={fechar}>Cancelar</Botao><Botao onClick={() => salvar(q)}>Salvar quantidades</Botao></div>
  </Janela>;
}
function TransferenciaEstoqueModal({ produto, saldo, fechar, salvar }: any) {
  const tamanhos = tamanhosDoProduto(produto);
  const [tamanho, setTamanho] = useState(tamanhos[0]?.id || "200");
  const [quantidade, setQuantidade] = useState("");
  const [salvando, setSalvando] = useState(false);
  const campo = (tam: string) => tam === "150" ? "estoque_200g" : "estoque_" + tam + "g";
  const disponivel = n(saldo?.[campo(tamanho)]);
  return <Janela titulo={"Transferir para a loja — " + rotuloProduto(produto)} fechar={fechar}>
    <div className="grid gap-3 sm:grid-cols-2">
      <Campo label="Tamanho"><select className={input} value={tamanho} onChange={(e)=>{setTamanho(e.target.value as Tamanho);setQuantidade("");}}>{tamanhos.map((t)=><option key={t.id} value={t.id}>{t.label} · disponível {n(saldo?.[campo(t.id)])} un</option>)}</select></Campo>
      <Campo label="Quantidade"><input className={input} type="number" min="1" max={disponivel} step="1" value={quantidade} onChange={(e)=>setQuantidade(e.target.value)} /></Campo>
    </div>
    <p className="mt-2 text-sm text-[#62766b]">Saldo disponível: <b>{disponivel} unidades</b>. A loja receberá a quantidade transferida; a cozinha terá a mesma quantidade descontada.</p>
    <div className="mt-4 flex justify-end gap-2"><Botao leve onClick={fechar}>Cancelar</Botao><Botao disabled={salvando || disponivel <= 0} onClick={async ()=>{
      const qtd=Number(quantidade);
      if(!Number.isSafeInteger(qtd) || qtd<=0)return toast.error("Informe uma quantidade inteira válida.");
      if(qtd>disponivel)return toast.error("Quantidade maior que o saldo da cozinha.");
      setSalvando(true);
      try { await salvar(tamanho === "150" ? "200" : tamanho,qtd); }
      finally { setSalvando(false); }
    }}>{salvando ? "Transferindo..." : "Transferir"}</Botao></div>
  </Janela>;
}
function AjusteEstoqueMarmitasModal({ produto, saldo, fechar, salvar }: any) {
  const tamanhos = tamanhosDoProduto(produto);
  const [tamanho, setTamanho] = useState(tamanhos[0]?.id || "200");
  const campo = (tam: string) => tam === "150" ? "estoque_200g" : "estoque_" + tam + "g";
  const [quantidade, setQuantidade] = useState(String(n(saldo?.[campo(tamanho)])));
  const [observacao, setObservacao] = useState("");
  const [salvando, setSalvando] = useState(false);
  return <Janela titulo={"Atualizar estoque da cozinha — " + rotuloProduto(produto)} fechar={fechar}>
    <p className="mb-4 text-sm text-[#62766b]">
      Informe o saldo real de unidades prontas na cozinha. Este ajuste não altera o estoque da loja e fica registrado no histórico.
    </p>
    <div className="grid gap-3 sm:grid-cols-2">
      <Campo label="Tamanho">
        <select className={input} value={tamanho} onChange={(e) => {
          const proximo = e.target.value;
          setTamanho(proximo as Tamanho);
          setQuantidade(String(n(saldo?.[campo(proximo)])));
        }}>
          {tamanhos.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
        </select>
      </Campo>
      <Campo label="Quantidade atual na cozinha">
        <input className={input} type="number" min="0" max="100000" step="1"
          value={quantidade} onChange={(e) => setQuantidade(e.target.value)} />
      </Campo>
    </div>
    <p className="mt-2 text-xs text-[#62766b]">Saldo registrado: {n(saldo?.[campo(tamanho)])} unidades.</p>
    <div className="mt-3"><Campo label="Motivo do ajuste (opcional)">
      <input className={input} maxLength={500} value={observacao}
        onChange={(e) => setObservacao(e.target.value)} placeholder="Ex.: conferência física" />
    </Campo></div>
    <div className="mt-4 flex justify-end gap-2">
      <Botao leve onClick={fechar}>Cancelar</Botao>
      <Botao disabled={salvando} onClick={async () => {
        const qtd = Number(quantidade);
        if (!quantidade.trim() || !Number.isSafeInteger(qtd) || qtd < 0 || qtd > 100000)
          return toast.error("Informe uma quantidade inteira entre 0 e 100.000.");
        setSalvando(true);
        try { await salvar(tamanho, qtd, observacao.trim()); }
        finally { setSalvando(false); }
      }}>{salvando ? "Salvando..." : "Salvar estoque"}</Botao>
    </div>
  </Janela>;
}
function AjusteEstoqueModal({ item, fechar, salvar }: any) {
  const [quantidade, setQuantidade] = useState(String(item?.quantidade_atual ?? 0));
  const [minimo, setMinimo] = useState(String(item?.quantidade_minima ?? 0));
  const [observacao, setObservacao] = useState("");
  return <Janela titulo={`Ajustar estoque — ${item?.ingrediente || "Ingrediente"}`} fechar={fechar}>
    <div className="grid gap-3 sm:grid-cols-2"><Campo label={`Quantidade atual (${item?.unidade || "g"})`}><input className={input} type="number" min="0" value={quantidade} onChange={(e)=>setQuantidade(e.target.value)} /></Campo><Campo label={`Estoque mínimo (${item?.unidade || "g"})`}><input className={input} type="number" min="0" value={minimo} onChange={(e)=>setMinimo(e.target.value)} /></Campo></div>
    <div className="mt-3"><Campo label="Observação"><input className={input} value={observacao} onChange={(e)=>setObservacao(e.target.value)} placeholder="Motivo do ajuste" /></Campo></div>
    <div className="mt-4 flex justify-end gap-2"><Botao leve onClick={fechar}>Cancelar</Botao><Botao onClick={()=>salvar(Math.max(0,n(quantidade)),Math.max(0,n(minimo)),observacao)}>Salvar ajuste</Botao></div>
  </Janela>;
}
function FichaProducaoDiaModal({ dataProducao, producoes, produtos, receitas, montagemPorReceita, itensReceita, separar, preparacoes, itensPreparacao, ingredientes, salvarQuantidades, fechar }: any) {
  const [preparoPronto, setPreparoPronto] = useState<Record<string, number>>({});
  const [ingredienteAjustado, setIngredienteAjustado] = useState<Record<string, number>>({});
  const [salvandoProduto, setSalvandoProduto] = useState<string | null>(null);
  const produtoPorId = new Map((produtos as any[]).map((x: any) => [x.id, x]));
  const receitaPorProduto = new Map((receitas as any[]).map((x: any) => [x.produto_id, x]));
  const prepPorId = new Map((preparacoes as any[]).map((x: any) => [x.id, x]));
  const ingPorId = new Map((ingredientes as any[]).map((x: any) => [x.id, x]));
  const mesmo = nomesCozinhaCorrespondem;
  const grupos = new Map<string, any[]>();
  (producoes as any[]).forEach((p: any) => grupos.set(p.produto_id, [...(grupos.get(p.produto_id) || []), p]));
  const pratos = Array.from(grupos.entries()).map(([produtoId, linhas]) => {
    const produto = produtoPorId.get(produtoId) as any;
    const receita = receitaPorProduto.get(produtoId) as any;
    const montagem = receita ? (montagemPorReceita.get(receita.id) || []) : [];
    const linhasReceita = receita ? (itensReceita.get(receita.id) || []) : [];
    const q = { '150': 0, '200': 0, '300': 0, '400': 0 } as Record<string, number>;
    linhas.forEach((p: any) => { if (q[p.gramatura] != null) q[p.gramatura] += n(p.quantidade_planejada); });
    const montagemTotalPadrao = montagem.map((m: any) => ({ ...m, total: n(m.gramas_150)*q['150'] + n(m.gramas_200)*q['200'] + n(m.gramas_300)*q['300'] + n(m.gramas_400)*q['400'] })).filter((m:any)=>m.total>0 || m.observacao);
    // Complementos CO são porções prontas de 150 g. Como a tabela de montagem
    // possui somente as colunas 200/300/400, use a preparação vinculada como a
    // montagem integral da porção, sem duplicar uma receita paralela.
    const preparacao150 = q['150'] > 0 && ehComplemento150(produto)
      ? (Array.isArray(receita?.preparacoes) ? receita.preparacoes[0] : null)
      : null;
    const montagemTotal = preparacao150
      ? [{ nome: preparacao150.nome, total: 150 * q['150'], gramas_150: 150, observacao: "Porção avulsa do mesmo preparo vinculado." }]
      : montagemTotalPadrao;
    return { produto, receita, linhasReceita, q, montagem, montagemTotal, total:q['150']+q['200']+q['300']+q['400'] };
  }).filter((x:any)=>x.produto).sort((a:any,b:any)=>a.produto.nome.localeCompare(b.produto.nome));

  const prepDia = new Map<string, any>();
  const quantidadeCruaBase = (pronto:number, ingrediente:any) => {
    if (ingrediente?.tipo_rendimento === "perda") return pronto / (1 - Math.min(99.999, Math.max(0, n(ingrediente.quebra_percentual))) / 100);
    if (ingrediente?.tipo_rendimento === "ganho") return pronto / Math.max(0.000001, n(ingrediente.fator_rendimento || 1));
    return pronto;
  };
  const ingredienteBrutoDoPrato = (ingredienteId:string, prato:any) => {
    return (prato.linhasReceita as any[])
      .filter((linha:any)=>linha.ingrediente_id===ingredienteId)
      .reduce((total:number,linha:any)=>{
        const corrigir=(gramas:number)=>linha.operacao_producao==='acrescentar'
          ? gramas*(1+n(linha.fator_producao||1))
          : linha.operacao_producao==='dividir'
            ? gramas/Math.max(0.000001,n(linha.fator_producao||1))
            : gramas;
        return total
          + corrigir(n(linha.gramas_personalizada))*n(prato.q['150'])
          + corrigir(n(linha.gramas_200))*n(prato.q['200'])
          + corrigir(n(linha.gramas_300))*n(prato.q['300'])
          + corrigir(n(linha.gramas_400))*n(prato.q['400']);
      },0);
  };
  pratos.forEach((prato:any) => {
    const vinculadas = (Array.isArray(prato.receita?.preparacoes) ? prato.receita.preparacoes : []).map((r:any)=>prepPorId.get(r?.id)).filter(Boolean) as any[];
    prato.montagemTotal.forEach((m:any) => {
      const prepVinculada = vinculadas.find((x:any)=>mesmo(x.nome,m.nome));
      const linhaIngrediente = !prepVinculada ? (prato.linhasReceita as any[]).find((linha:any)=>{
        const ingrediente=ingPorId.get(linha.ingrediente_id) as any;
        return ingrediente&&mesmo(ingrediente.nome,m.nome);
      }) : null;
      const prep = prepVinculada || (!linhaIngrediente ? (preparacoes as any[]).find((x:any)=>mesmo(x.nome,m.nome)) : null);
      const ingredienteBase = !prep
        ? (ingPorId.get(linhaIngrediente?.ingrediente_id) || (ingredientes as any[]).find((x:any)=>mesmo(x.nome,m.nome)))
        : null;
      if ((!prep && !ingredienteBase) || !(m.total>0)) return;
      const chave = prep?.id || `base:${ingredienteBase.id}`;
      const prepExibicao = prep || { id:chave, nome:ingredienteBase.nome, modo_preparo:"Preparar o ingrediente-base conforme o padrão da cozinha e conferir o peso pronto antes de separar por prato." };
      const atual = prepDia.get(chave) || { prep:prepExibicao, total:0, bruto:0, pratos:[] as any[], ingredienteBase };
      atual.total += m.total;
      if (ingredienteBase) {
        // A montagem é a fonte do peso pronto. Converter daqui evita reutilizar uma
        // quantidade antiga da planilha como se ela já fosse peso de compra.
        atual.bruto += quantidadeCruaBase(m.total, ingredienteBase);
      }
      const ja = atual.pratos.find((x:any)=>x.produto_id===prato.produto.id);
      if (ja) ja.total += m.total; else atual.pratos.push({produto_id:prato.produto.id,nome:prato.produto.nome,rotulo:rotuloProduto(prato.produto),receita_id:prato.receita?.id,q:prato.q,total:m.total});
      prepDia.set(chave, atual);
    });
  });

  // Preparações podem usar outras preparações compartilhadas como componentes.
  // Ex.: Molho Bolonhesa usa o mesmo Molho sugo do restante do cardápio.
  // Incluímos esses subpreparos no consolidado do dia para que sejam produzidos
  // uma única vez e somados aos usos diretos do mesmo preparo.
  const gruposRaiz = Array.from(prepDia.values()).filter((g:any)=>!g.ingredienteBase);
  const adicionarSubpreparo = (prepPaiId:string, quantidadePai:number, pratoUso:any, visitados = new Set<string>()) => {
    if (!prepPaiId || !(quantidadePai > 0) || visitados.has(prepPaiId)) return;
    const prepPai = prepPorId.get(prepPaiId) as any;
    if (!prepPai) return;
    const rendimentoPai = n(prepPai.rendimento_final_g);
    if (!(rendimentoPai > 0)) return;
    const proximos = new Set(visitados);
    proximos.add(prepPaiId);
    ((itensPreparacao.get(prepPaiId) || []) as any[]).forEach((item:any) => {
      if (!item.preparacao_componente_id || !(n(item.quantidade) > 0)) return;
      const prepFilho = prepPorId.get(item.preparacao_componente_id) as any;
      if (!prepFilho) return;
      const quantidadeFilho = n(item.quantidade) * quantidadePai / rendimentoPai;
      if (!(quantidadeFilho > 0)) return;
      const chave = prepFilho.id;
      const atual = prepDia.get(chave) || { prep:prepFilho, total:0, bruto:0, pratos:[] as any[], ingredienteBase:null };
      atual.total += quantidadeFilho;
      const ja = atual.pratos.find((x:any)=>x.produto_id===pratoUso.produto_id);
      if (ja) {
        ja.total += quantidadeFilho;
      } else {
        atual.pratos.push({ ...pratoUso, total:quantidadeFilho });
      }
      prepDia.set(chave, atual);
      adicionarSubpreparo(prepFilho.id, quantidadeFilho, pratoUso, proximos);
    });
  };
  gruposRaiz.forEach((grupo:any) => {
    grupo.pratos.forEach((pr:any) => adicionarSubpreparo(grupo.prep.id, n(pr.total), pr));
  });

  const preparacoesConsolidadas = Array.from(prepDia.values()).sort((a:any,b:any)=>a.prep.nome.localeCompare(b.prep.nome));
  const idsPreparacoesConsolidadas = new Set(preparacoesConsolidadas.map((g:any)=>g.prep.id));
  const preparacoesVinculadasInformativas = Array.from(
    new Map(
      pratos.flatMap((prato:any)=>
        (Array.isArray(prato.receita?.preparacoes) ? prato.receita.preparacoes : [])
          .map((ref:any)=>prepPorId.get(ref?.id))
          .filter((p:any)=>p?.id && (!idsPreparacoesConsolidadas.has(p.id) || normalizarNomeIngrediente(p.nome).includes("massa panqueca")))
          .map((p:any)=>[p.id,p]),
      ),
    ).values(),
  ).sort((a:any,b:any)=>a.nome.localeCompare(b.nome));
  const formatarItemPreparacaoBase = (item:any) => {
    const ingrediente = ingPorId.get(item.ingrediente_id) as any;
    const prepComponente = prepPorId.get(item.preparacao_componente_id) as any;
    const nome = ingrediente?.nome || prepComponente?.nome || "Componente";
    if (normalizarNomeIngrediente(nome) === "leite") return `${nome}: ${formatarQuantidadeProducao(item.quantidade, ingrediente?.unidade_medida === "L" ? "L" : "g", nome)}`;
    if (item.quantidade_texto) return `${nome}: ${textoCozinha(item.quantidade_texto)}`;
    const unidade = item.preparacao_componente_id ? "g" : (ingrediente?.unidade_medida || "g");
    return `${nome}: ${formatarQuantidadeProducao(n(item.quantidade), unidade, nome)}`;
  };
  const ehMassaPanqueca = (prep:any) => normalizarNomeIngrediente(prep?.nome).includes("massa panqueca");
  const necessidadeMassaPanqueca = (prep:any) => {
    if (!ehMassaPanqueca(prep)) return null;
    const usos = pratos.filter((prato:any) =>
      (Array.isArray(prato.receita?.preparacoes) ? prato.receita.preparacoes : []).some((ref:any)=>ref?.id===prep.id),
    );
    const porPrato = usos.map((prato:any) => {
      const totalPanquecas = n(prato.q["200"]) + 2*n(prato.q["300"]) + 3*n(prato.q["400"]);
      const chavePronto = `panquecas:${prep.id}:${prato.produto.id}`;
      const pronto = Math.min(totalPanquecas, Math.max(0, n(preparoPronto[chavePronto])));
      return {
        produto_id: prato.produto.id,
        rotulo: rotuloProduto(prato.produto),
        totalPanquecas,
        pronto,
        falta: Math.max(0, totalPanquecas - pronto),
        chavePronto,
      };
    }).filter((x:any)=>x.totalPanquecas>0);
    const totalPanquecas = porPrato.reduce((total:number, uso:any) => total + uso.totalPanquecas, 0);
    const totalPronto = porPrato.reduce((total:number, uso:any) => total + uso.pronto, 0);
    const faltaPanquecas = Math.max(0, totalPanquecas - totalPronto);
    if (!(totalPanquecas > 0)) return null;
    const panquecasPorReceitaBase = 30;
    return { totalPanquecas, totalPronto, faltaPanquecas, porPrato, fator: faltaPanquecas / panquecasPorReceitaBase };
  };
  const formatarItemPreparacaoEscalado = (item:any, fator:number) => {
    const ingrediente = ingPorId.get(item.ingrediente_id) as any;
    const prepComponente = prepPorId.get(item.preparacao_componente_id) as any;
    const nome = ingrediente?.nome || prepComponente?.nome || "Componente";
    const texto = String(item.quantidade_texto || "").trim();
    const quantidade = n(item.quantidade) * fator;
    if (!(n(item.quantidade) > 0)) {
      if (/pitada/i.test(texto)) return `${nome}: ≈ ${fator.toLocaleString("pt-BR",{maximumFractionDigits:1})} pitadas`;
      return `${nome}: ${textoCozinha(texto) || "a gosto"}`;
    }
    if (ingrediente?.unidade_medida === "un") return `${nome}: ${Math.ceil(quantidade).toLocaleString("pt-BR")} un`;
    if (ingrediente?.unidade_medida === "L") return `${nome}: ${quantidade.toLocaleString("pt-BR",{maximumFractionDigits:3})} L`;
    if (/\bml\b/i.test(texto) || normalizarNomeIngrediente(nome)==="leite") return `${nome}: ${(quantidade/1000).toLocaleString("pt-BR",{maximumFractionDigits:3})} L`;
    return `${nome}: ${formatarQuantidadeProducao(quantidade,"g",nome)}`;
  };
  type ContribuicaoIngrediente = { prepId:string; produtoId:string; itemId:string; ingredienteAlvoId:string; quantidade:number };
  const contribuicoesIngredientes:ContribuicaoIngrediente[]=[];
  pratos.forEach((prato:any) => {
    (prato.linhasReceita as any[]).filter((linha:any)=>linha.ingrediente_id).forEach((linha:any) => {
      const ingredienteAlvo=ingPorId.get(linha.ingrediente_id) as any;
      if (!ingredienteAlvo) return;
      const corrigir=(gramas:number)=>linha.operacao_producao==='acrescentar'
        ? gramas*(1+n(linha.fator_producao||1))
        : linha.operacao_producao==='dividir'
          ? gramas/Math.max(0.000001,n(linha.fator_producao||1))
          : gramas;
      const totalCompra=quantidadeBrutaPorRendimento(corrigir(n(linha.gramas_personalizada)),ingredienteAlvo)*n(prato.q['150'])
        +quantidadeBrutaPorRendimento(corrigir(n(linha.gramas_200)),ingredienteAlvo)*n(prato.q['200'])
        +quantidadeBrutaPorRendimento(corrigir(n(linha.gramas_300)),ingredienteAlvo)*n(prato.q['300'])
        +quantidadeBrutaPorRendimento(corrigir(n(linha.gramas_400)),ingredienteAlvo)*n(prato.q['400']);
      if (!(totalCompra>0)) return;
      const candidatos:any[]=[];
      preparacoesConsolidadas.forEach((grupo:any) => {
        const uso=grupo.pratos.find((x:any)=>x.produto_id===prato.produto.id);
        if (!uso || grupo.ingredienteBase) return;
        const itens=(itensPreparacao.get(grupo.prep.id)||[]) as any[];
        const rendimento=n(grupo.prep.rendimento_final_g)||itens.reduce((s:number,item:any)=>s+n(item.quantidade),0);
        if (!(rendimento>0)) return;
        itens.forEach((item:any) => {
          const ingredienteItem=ingPorId.get(item.ingrediente_id) as any;
          if (!(n(item.quantidade)>0)||!ingredienteItem) return;
          if (item.ingrediente_id!==linha.ingrediente_id&&!ingredientesCozinhaCorrespondem(ingredienteItem.nome,ingredienteAlvo.nome)) return;
          candidatos.push({prepId:grupo.prep.id,produtoId:prato.produto.id,itemId:item.id,ingredienteAlvoId:linha.ingrediente_id,peso:n(item.quantidade)*n(uso.total)/rendimento});
        });
      });
      contribuicoesIngredientes.push(...alocarQuantidadePorPesos(totalCompra,candidatos));
    });
  });
  const formatPeso = (g:number) => formatarQuantidadeProducao(arredondarProducao(g,'g'),'g');
  const aproximacaoItemPrep = (item:any, fator:number) => {
    const base=n(item?.quantidade_aproximada);
    const unidade=String(item?.unidade_aproximada||'').trim();
    if (!(base>0) || !unidade || !(fator>=0)) return '';
    const qtd=base*fator;
    return ` · ≈ ${qtd.toLocaleString('pt-BR',{maximumFractionDigits:2})} ${unidade}`;
  };
  const fmtItemPrep = (item:any, fator:number) => {
    const ing = ingPorId.get(item.ingrediente_id) as any;
    const prepComponente = prepPorId.get(item.preparacao_componente_id) as any;
    const nomeItem = ing?.nome || prepComponente?.nome || 'Componente';
    const txt = String(item.quantidade_texto || '').trim();
    if (ehQB(txt) || !n(item.quantidade)) return `${nomeItem}: QB`;
    if (prepComponente) {
      const qtd = n(item.quantidade) * fator;
      return `${nomeItem}: ${formatarQuantidadeProducao(arredondarProducao(qtd,'g'),'g',nomeItem)} · preparo compartilhado${aproximacaoItemPrep(item,fator)}`;
    }
    if (ing?.unidade_medida === "L" || /\blitro(s)?\b|\bl\b/i.test(txt)) {
      const litros = ing?.unidade_medida === "L" ? n(item.quantidade) * fator : (n(item.quantidade) * fator) / 1000;
      return `${nomeItem}: ${litros.toLocaleString('pt-BR',{maximumFractionDigits:3})} L${aproximacaoItemPrep(item,fator)}`;
    }
    const qtd = n(item.quantidade)*fator;
    const unidadeTexto = txt && /^\s*[\d.,]+/.test(txt) && !/\bkg\b|\bgr\b|grama|\bg\b|ml|litro|litros/i.test(txt);
    if (unidadeTexto) {
      const complemento = txt.replace(/^\s*[\d.,]+\s*/i,'').trim();
      return `${nomeItem}: ${arredondarProducao(qtd,'un').toLocaleString('pt-BR')}${complemento ? ` ${complemento}` : ' un'}${aproximacaoItemPrep(item,fator)}`;
    }
    return `${nomeItem}: ${formatarQuantidadeProducao(arredondarProducao(qtd,'g'),'g',nomeItem)}${aproximacaoItemPrep(item,fator)}`;
  };
  const contribuicoesItemGrupo = (item:any,grupo:any) => contribuicoesIngredientes.filter((x)=>x.prepId===grupo.prep.id&&x.itemId===item.id);
  const totalReceitaGrupo = (item:any,grupo:any) => contribuicoesItemGrupo(item,grupo).reduce((s,x)=>s+x.quantidade,0);
  const fatorRecuperadoGrupo = (itens:any[], grupo:any) => {
    for (const item of itens) {
      const texto = String(item.quantidade_texto || '').trim();
      const base = n(item.quantidade);
      const exato = totalReceitaGrupo(item, grupo);
      if (base > 0 && exato > 0 && /\bkg\b|\bgr\b|grama|\bg\b/i.test(texto)) return exato / base;
    }
    return 0;
  };
  const fmtItemPrepExato = (item:any, grupo:any, fatorRecuperado:number, escala=1, fatorPadrao=0) => {
    const ing = ingPorId.get(item.ingrediente_id) as any;
    const prepComponente = prepPorId.get(item.preparacao_componente_id) as any;
    const nomeItem = ing?.nome || prepComponente?.nome || 'Componente';
    const texto = String(item.quantidade_texto || '').trim();
    if (ehQB(texto)) return `${nomeItem}: QB · a gosto`;
    // Quando a própria ficha do prato traz a quantidade do ingrediente, ela é
    // mais específica que a receita-base e deve prevalecer no lote do dia.
    const contribuicoes=contribuicoesItemGrupo(item,grupo);
    const totalExato = contribuicoes.reduce((s,contribuicao)=>{
      const uso=grupo.pratos.find((pr:any)=>pr.produto_id===contribuicao.produtoId);
      if (!uso || !(uso.total>0)) return s;
      const pronto=Math.min(uso.total,n(preparoPronto[`${grupo.prep.id}:${uso.produto_id}`]));
      return s+contribuicao.quantidade*(1-pronto/uso.total);
    },0);
    if (totalExato > 0) {
      const fatorAprox = n(item.quantidade) > 0 ? totalExato / n(item.quantidade) : 0;
      const unidadeExata = ing?.unidade_medida === "un" ? "un" : ing?.unidade_medida === "L" ? "L" : "g";
      return `${nomeItem}: ${formatarQuantidadeProducao(totalExato,unidadeExata,nomeItem)}${aproximacaoItemPrep(item,fatorAprox)}`;
    }
    // Só usa a receita-base como fallback quando não existe quantidade exata na ficha.
    if (fatorPadrao > 0) return fmtItemPrep(item, fatorPadrao);
    if (!(fatorRecuperado > 0) || !(n(item.quantidade) > 0)) {
      return `${nomeItem}: REVISAR CADASTRO`;
    }
    const escalado = n(item.quantidade) * fatorRecuperado;
    const unidadeTexto = texto && /^\s*[\d.,]+/.test(texto) && !/\bkg\b|\bgr\b|grama|\bg\b|ml|litro|litros/i.test(texto);
    if (unidadeTexto) {
      const complemento = texto.replace(/^\s*[\d.,]+\s*/i,'').trim();
      return `${nomeItem}: ${arredondarProducao(escalado,'un').toLocaleString('pt-BR')}${complemento ? ` ${complemento}` : ' un'}${aproximacaoItemPrep(item,fatorRecuperado)}`;
    }
    return `${nomeItem}: ${formatarQuantidadeProducao(escalado,'g',nomeItem)}${aproximacaoItemPrep(item,fatorRecuperado)}`;
  };
  const descontosIngredientes = new Map<string, number>();
  const somarDesconto = (ingredienteId:string, quantidade:number) => {
    if (!(quantidade > 0)) return;
    const linha = (separar as any[]).find((x:any)=>x.id===ingredienteId&&!x.qb);
    if (!linha) return;
    const chave = `${ingredienteId}:${linha.unidade}`;
    descontosIngredientes.set(chave, (descontosIngredientes.get(chave) || 0) + quantidade);
  };
  const descontarPreparacaoPronta = (prepId:string, pronto:number, visitados = new Set<string>()) => {
    if (!prepId || !(pronto > 0) || visitados.has(prepId)) return;
    const preparo = prepPorId.get(prepId) as any;
    const itens = (itensPreparacao.get(prepId) || []) as any[];
    if (!preparo || !itens.length) return;
    const proximos = new Set(visitados);
    proximos.add(prepId);
    const rendimento = n(preparo.rendimento_final_g) || itens.reduce((s:number,item:any)=>s+n(item.quantidade),0);
    if (!(rendimento > 0)) return;
    itens.forEach((item:any) => {
      if (ehQB(item.quantidade_texto) || !(n(item.quantidade) > 0)) return;
      const quantidade = n(item.quantidade) * pronto / rendimento;
      if (item.preparacao_componente_id) {
        descontarPreparacaoPronta(item.preparacao_componente_id, quantidade, proximos);
      } else if (item.ingrediente_id) {
        somarDesconto(item.ingrediente_id, quantidade);
      }
    });
  };
  preparacoesConsolidadas.forEach((grupo:any) => {
    const massaPanqueca = necessidadeMassaPanqueca(grupo.prep);
    if (massaPanqueca) {
      // O botão desta preparação informa discos prontos, não gramas.
      const rendimento = n(grupo.prep.rendimento_final_g);
      descontarPreparacaoPronta(grupo.prep.id, rendimento * massaPanqueca.totalPronto / 30);
      return;
    }
    const jaPronto = grupo.pratos.reduce((s:number,pr:any)=>s+Math.min(pr.total,n(preparoPronto[`${grupo.prep.id}:${pr.produto_id}`])),0);
    if (!(jaPronto > 0) || !(grupo.total > 0)) return;
    const proporcaoPronta = Math.min(1, jaPronto / grupo.total);
    if (grupo.ingredienteBase) {
      somarDesconto(grupo.ingredienteBase.id, grupo.bruto * proporcaoPronta);
      return;
    }
    descontarPreparacaoPronta(grupo.prep.id, jaPronto);
  });
  const batatasRestantes = preparacoesConsolidadas.filter((g:any)=>normalizarNomeIngrediente(g.prep.nome)==="batata rustica").reduce((total:number,g:any)=>total+g.pratos.reduce((s:number,pr:any)=>{
    const prato=pratos.find((p:any)=>p.produto.id===pr.produto_id);
    const qtd=prato?batatasPorMontagem(prato.montagem,pr.q):0;
    const pronto=Math.min(pr.total,n(preparoPronto[`${g.prep.id}:${pr.produto_id}`]));
    return s+(pr.total>0?qtd*Math.max(0,1-pronto/pr.total):0);
  },0),0);
  const ingredientesDiaAjustados = (separar as any[]).map((x:any) => ({
    ...x,
    ...(ehBatataInglesa(x.item?.nome) && x.batatasFracionadas > 0 ? {batatasFracionadas:batatasRestantes, manual:ingredienteAjustado[`${x.id}:${x.unidade}`]!==undefined} : {}),
    quantidade: x.qb ? x.quantidade : Math.max(0, ingredienteAjustado[`${x.id}:${x.unidade}`] ?? quantidadeRestante(n(x.quantidade), descontosIngredientes.get(`${x.id}:${x.unidade}`) || 0)),
    quantidadeCalculada: x.qb ? x.quantidade : quantidadeRestante(n(x.quantidade), descontosIngredientes.get(`${x.id}:${x.unidade}`) || 0),
  }));
  const ajustesComBase = ingredientesDiaAjustados.filter((x:any)=>!x.qb&&ingredienteAjustado[`${x.id}:${x.unidade}`]!==undefined&&x.quantidadeCalculada>0);
  const fatorIngredientes = fatorCapacidade(ajustesComBase.map((x:any)=>({disponivel:x.quantidade,necessario:x.quantidadeCalculada})));
  const simulandoIngredientes = ajustesComBase.length>0;
  const editarPlanejamento = async (prato:any) => {
    const qs:Record<string,number> = {...prato.q};
    for (const tamanho of tamanhosDoProduto(prato.produto)) {
      const valor=window.prompt(`Quantidade de ${tamanho.label} para ${prato.produto.nome}:`,String(qs[tamanho.id]||0));
      if(valor===null)return;
      qs[tamanho.id]=Math.max(0,Math.floor(n(String(valor).replace(',','.'))));
    }
    try { setSalvandoProduto(prato.produto.id); await salvarQuantidades(prato.produto.id,qs); toast.success("Planejamento atualizado. Preparações e ingredientes foram recalculados."); }
    catch (erro:any) { toast.error(erro?.message||"Não foi possível atualizar o planejamento."); }
    finally { setSalvandoProduto(null); }
  };
  const totalMarmitas = pratos.reduce((s:number,x:any)=>s+x.total,0);
  const dataFmt = new Date(`${dataProducao}T12:00:00`).toLocaleDateString('pt-BR');
  const exatos = (montagem:any[], tamanho:'150'|'200'|'300'|'400') => {
    const chave=`gramas_${tamanho}`;
    const vals=montagem.map((m:any)=>n(m[chave])>0?arredondarProducao(m[chave],'g'):0);
    const ids=vals.map((v:number,i:number)=>v>0?i:-1).filter((i:number)=>i>=0);
    if(ids.length){const soma=vals.reduce((a:number,b:number)=>a+b,0); vals[ids[ids.length-1]]=Math.max(0,vals[ids[ids.length-1]]+n(tamanho)-soma);}
    return vals;
  };

  return <Janela titulo={`Ficha de produção total do dia — ${dataFmt}`} fechar={fechar}>
    <div className="mb-4 flex justify-end"><Botao leve onClick={() => imprimirElemento("ficha-producao-dia-impressao", `Ficha de produção do dia — ${dataFmt}`)}>Imprimir ficha do dia</Botao></div>
    <div id="ficha-producao-dia-impressao">
      <section>
        <p className="text-sm font-black text-[#087443]">SaborosaMente - Ficha operacional da cozinha</p>
        <h2 className="mt-1 text-2xl font-black text-[#173a2d]">Produção do dia</h2>
        <p className="mt-1 text-sm text-[#62766b]">{dataFmt}</p>
        <div className="mt-2 grid gap-1" style={{gridTemplateColumns:"repeat(3,1fr)"}}>
          <div className="border border-[#dbe7dd] bg-[#edf5e6] p-2 text-center"><p className="text-xs font-bold uppercase text-[#62766b]">Unidades</p><p className="text-lg font-black text-[#087443]">{totalMarmitas}</p></div>
          <div className="border border-[#dbe7dd] bg-[#edf5e6] p-2 text-center"><p className="text-xs font-bold uppercase text-[#62766b]">Produtos</p><p className="text-lg font-black text-[#087443]">{pratos.length}</p></div>
          <div className="border border-[#dbe7dd] bg-[#edf5e6] p-2 text-center"><p className="text-xs font-bold uppercase text-[#62766b]">Preparações</p><p className="text-lg font-black text-[#087443]">{preparacoesConsolidadas.length}</p></div>
        </div>
      </section>
      <section className="mt-3 print-compact-section">
        <p className="mb-1 text-lg font-black uppercase text-[#087443]">1. Produção planejada</p>
        <div className="border border-[#dbe7dd] bg-white">
          <div className="print-table-header grid bg-[#173a2d] px-2 py-1.5 text-xs font-bold text-white" style={{gridTemplateColumns:"minmax(0,1.6fr) 44px 44px 44px 44px 52px"}}><span>Produto</span><span className="text-center">150 g</span><span className="text-center">200 g</span><span className="text-center">300 g</span><span className="text-center">400 g</span><span className="text-center">Total</span></div>
          {pratos.map((x:any)=><div key={x.produto.id} className="print-planned-row grid min-w-0 items-center border-t border-[#dbe7dd] px-2 py-1.5 text-xs sm:text-sm" style={{gridTemplateColumns:"minmax(0,1.6fr) 44px 44px 44px 44px 52px"}}><div className="min-w-0"><b className="block break-words leading-tight">{rotuloProduto(x.produto)}</b><div data-screen-only><button disabled={salvandoProduto===x.produto.id} className="mt-1 rounded-lg border border-[#b9d4c2] px-2 py-1 text-xs font-bold text-[#087443] disabled:opacity-50" onClick={()=>editarPlanejamento(x)}>{salvandoProduto===x.produto.id?"Salvando…":"Editar quantidades"}</button></div></div><span className="text-center">{x.q["150"]||"—"}</span><span className="text-center">{x.q["200"]||"—"}</span><span className="text-center">{x.q["300"]||"—"}</span><span className="text-center">{x.q["400"]||"—"}</span><b className="text-center text-[#087443]">{x.total}</b></div>)}
        </div>
      </section>
      <section className="print-compact-section mt-3">
        <div className="print-section-heading">
          <p className="text-sm font-black uppercase text-[#087443]">2. Montagem por tamanho</p>
          <h2 className="mt-1 text-2xl font-black text-[#173a2d]">Referência de montagem do dia</h2>
          <p className="mt-1 text-sm text-[#62766b]">As preparações devem estar prontas e separadas. Aqui é somente a montagem final das marmitas.</p>
        </div>
        <div className="mt-3 grid gap-3">{pratos.map((x:any)=>{const v150=exatos(x.montagem,"150"),v200=exatos(x.montagem,"200"),v300=exatos(x.montagem,"300"),v400=exatos(x.montagem,"400"); return <article key={x.produto.id} className="print-montage-card border border-[#dbe7dd] bg-white">
          <div className="flex flex-wrap items-start justify-between gap-3 bg-[#edf5e6] p-3"><div className="min-w-0 flex-1"><h3 className="break-words text-lg font-black">{rotuloProduto(x.produto)}</h3><p className="mt-1 text-xs text-[#62766b]">Produção: {TAMANHOS.filter(t=>x.q[t.id]>0).map(t=>`${x.q[t.id]}×${t.label}`).join(" + ")}</p></div><b className="shrink-0 text-[#087443]">{x.total} un</b></div>
          <div className="grid min-w-0 bg-[#173a2d] px-2 py-2 text-[11px] font-bold text-white sm:px-3 sm:text-xs" style={{gridTemplateColumns:"minmax(0,1.7fr) 48px 48px 48px 48px"}}><span>Componente pronto</span><span>150 g</span><span>200 g</span><span>300 g</span><span>400 g</span></div>
          {x.montagem.map((m:any,i:number)=><div key={m.id||i} className="grid items-center border-t border-[#dbe7dd] px-3 py-2 text-sm" style={{gridTemplateColumns:"minmax(0,1.7fr) 48px 48px 48px 48px"}}><b className="min-w-0 break-words pr-1 leading-tight">{`${i+1}. ${nomeCompletoComponente(m.nome, preparacoes as any[], ingredientes as any[])}`}</b><span>{v150[i]>0?`${v150[i]} g`:(ehQB(m.observacao)?"a gosto":"—")}</span><span>{v200[i]>0?`${v200[i]} g`:(ehQB(m.observacao)?"a gosto":"—")}</span><span>{v300[i]>0?`${v300[i]} g`:(ehQB(m.observacao)?"a gosto":"—")}</span><span>{v400[i]>0?`${v400[i]} g`:(ehQB(m.observacao)?"a gosto":"—")}</span></div>)}
          <div className="grid border-t border-[#dbe7dd] bg-[#edf5e6] px-3 py-2 text-sm font-black" style={{gridTemplateColumns:"minmax(0,1.7fr) 48px 48px 48px 48px"}}><span>TOTAL</span><span>150 g</span><span>200 g</span><span>300 g</span><span>400 g</span></div>
        </article>})}</div>
      </section>
      <section className="print-group-break mt-3">
        <div className="print-section-heading">
          <p className="mb-1 text-lg font-black uppercase text-[#087443]">3. Preparações consolidadas do dia</p>
          <p className="mb-1 text-sm text-[#62766b]">Produzir cada preparação uma vez e separar a quantidade pronta indicada para cada prato.</p>
        </div>
        <div className="border border-[#dbe7dd] bg-white">
          <div className="prep-table-header print-table-header hidden bg-[#173a2d] px-3 py-2 text-xs font-bold text-white md:grid md:grid-cols-[170px_minmax(0,1fr)_minmax(0,1fr)]"><span>Preparação</span><span>Quantidade / ingredientes</span><span>Modo de preparo</span></div>
          {preparacoesConsolidadas.filter((g:any)=>!ehMassaPanqueca(g.prep)).map((g:any)=>{const jaPronto=g.pratos.reduce((s:number,pr:any)=>s+Math.min(pr.total,n(preparoPronto[`${g.prep.id}:${pr.produto_id}`])),0); const produzir=Math.max(0,g.total-jaPronto); const escala=g.total>0?produzir/g.total:0; const rendimento=n(g.prep.rendimento_final_g); const fator=rendimento>0?produzir/rendimento:0; const itens=(itensPreparacao.get(g.prep.id)||[]) as any[]; const cadastroIncompleto=!g.ingredienteBase&&!(rendimento>0); const fatorRecuperado=cadastroIncompleto?fatorRecuperadoGrupo(itens,g)*escala:0; return <div key={g.prep.id} className="print-prep-row grid min-w-0 grid-cols-1 border-t border-[#dbe7dd] text-sm md:grid-cols-[170px_minmax(0,1fr)_minmax(0,1fr)]">
            <div className="min-w-0 bg-[#f8fbf7] p-2.5 md:bg-white"><b className="block break-words text-base leading-tight md:text-sm">{capitalizarNomeCozinha(g.prep.nome)}</b>{g.ingredienteBase&&<p className="text-xs font-black uppercase text-[#527164]">Ingrediente-base</p>}<p className="text-xs text-[#62766b]">Produzir <b className="text-[#087443]">{normalizarNomeIngrediente(g.prep.nome)==="almondegas" ? `${Math.ceil(produzir/40).toLocaleString("pt-BR")} almôndegas de 50 g cruas · ${formatPeso(Math.ceil(produzir/40)*50)} de mistura crua · ${formatPeso(produzir)} prontos (40 g/un. na montagem)` : formatPeso(produzir)}</b></p>{jaPronto>0&&<p className="text-xs font-bold text-[#087443]">Já pronto: {formatPeso(jaPronto)}</p>}{cadastroIncompleto&&<p className="text-xs font-bold text-amber-700">Rendimento-base ausente · quantidades recuperadas da ficha do prato</p>}</div>
            <div className="min-w-0 border-t border-[#dbe7dd] p-2.5 md:border-l md:border-t-0"><p className="text-xs font-black uppercase text-[#527164]">Separar por prato</p>{g.pratos.map((pr:any)=>{const chave=`${g.prep.id}:${pr.produto_id}`; const pronto=Math.min(pr.total,n(preparoPronto[chave])); const falta=Math.max(0,pr.total-pronto); return <div key={pr.produto_id}><p><b>{pr.rotulo}</b>: {formatPeso(pr.total)}{normalizarNomeIngrediente(g.prep.nome)==="almondegas"&&` · ${Math.round(pr.total/40).toLocaleString("pt-BR")} almôndegas`}{pronto>0?` · já pronto ${formatPeso(pronto)}`:""}</p><div data-screen-only className="mt-1 flex flex-col gap-1 sm:flex-row sm:flex-wrap"><button className="w-full rounded-lg border border-[#b9d4c2] px-2 py-1.5 text-xs font-bold text-[#087443] sm:w-auto" onClick={()=>{const valor=window.prompt(`Quanto de ${g.prep.nome} já está pronto para ${pr.rotulo}? (em gramas)`,String(pronto)); if(valor!==null)setPreparoPronto((atual)=>({...atual,[chave]:Math.min(pr.total,Math.max(0,n(String(valor).replace(',','.'))))}));}}>Alterar quantidade pronta</button><button className="w-full rounded-lg border border-red-200 px-2 py-1.5 text-xs font-bold text-red-600 sm:w-auto" onClick={()=>setPreparoPronto((atual)=>({...atual,[chave]:pr.total}))}>Retirar este preparo</button>{pronto>0&&<button className="w-full rounded-lg border px-2 py-1.5 text-xs sm:w-auto" onClick={()=>setPreparoPronto((atual)=>({...atual,[chave]:0}))}>Restaurar</button>}</div>{pronto>0&&<p className="text-xs text-[#62766b]">Falta produzir: {formatPeso(falta)}</p>}</div>})}<p className="mt-1 text-xs font-black uppercase text-[#527164]">Ingredientes do lote</p>{normalizarNomeIngrediente(g.prep.nome)==="batata rustica"&&produzir>0&&batatasRestantes>0&&<p className="mt-1 text-xs font-bold text-[#087443]">Comprar {textoBatatasInteiras(batatasRestantes)} para os pratos com arroz (cortar em 4).</p>}{produzir<=0?<p className="font-bold text-[#087443]">Nada a produzir · preparo já disponível</p>:g.ingredienteBase?<p><b>{g.ingredienteBase.nome}</b>: {formatarQuantidadeProducao(g.bruto*escala,g.ingredienteBase.unidade_medida==="un"?"un":"g",g.ingredienteBase.nome)} <span className="text-xs text-[#62766b]">(cru)</span></p>:!itens.length?<p className="font-bold text-red-600">REVISAR CADASTRO · ingredientes não informados</p>:itens.map((item:any)=><p key={item.id}>{fmtItemPrepExato(item,g,fatorRecuperado,escala,fator)}</p>)}</div>
            <div className="min-w-0 border-t border-[#dbe7dd] p-2.5 md:border-l md:border-t-0"><p className="mb-1 text-xs font-black uppercase text-[#527164] md:hidden">Modo de preparo</p><p className="whitespace-pre-line break-words text-sm leading-snug">{escalarVolumesModoPreparo(textoCozinha(g.prep.modo_preparo), cadastroIncompleto ? fatorRecuperado : fator).replace(/\\n/g,"\n") || "Modo de preparo não informado."}</p></div>
          </div>})}
          {preparacoesVinculadasInformativas.map((prep:any)=>{const itens=(itensPreparacao.get(prep.id)||[]) as any[]; const necessidadePanqueca=necessidadeMassaPanqueca(prep); const fatorExibicao=necessidadePanqueca?.fator ?? 1; return <div key={`base-${prep.id}`} className="print-prep-row grid min-w-0 grid-cols-1 border-t border-[#dbe7dd] bg-white text-sm md:grid-cols-[170px_minmax(0,1fr)_minmax(0,1fr)]">
            <div className="min-w-0 p-2.5">
              <b className="block break-words text-base leading-tight md:text-sm">{capitalizarNomeCozinha(prep.nome)}</b>
              {necessidadePanqueca
                ? <><p className="mt-1 text-sm text-[#62766b]">Produzir <b className="text-[#087443]">{necessidadePanqueca.faltaPanquecas.toLocaleString("pt-BR")} panquecas</b></p>{necessidadePanqueca.totalPronto>0&&<p className="text-xs font-bold text-[#087443]">Já prontas: {necessidadePanqueca.totalPronto.toLocaleString("pt-BR")} de {necessidadePanqueca.totalPanquecas.toLocaleString("pt-BR")}</p>}</>
                : <><p className="mt-1 text-xs font-black uppercase text-[#527164]">Preparo vinculado</p>{n(prep.rendimento_final_g)>0&&<p className="text-xs text-[#62766b]">Rendimento de referência: <b>{formatPeso(n(prep.rendimento_final_g))}</b></p>}</>}
            </div>
            <div className="min-w-0 border-t border-[#dbe7dd] p-2.5 md:border-l md:border-t-0">
              {necessidadePanqueca&&<>
                <p className="text-xs font-black uppercase text-[#527164]">Separar por prato</p>
                <div className="mt-1 space-y-2">{necessidadePanqueca.porPrato.map((uso:any)=><div key={uso.produto_id}><p className="break-words"><b>{uso.rotulo}</b>: {uso.totalPanquecas.toLocaleString("pt-BR")} panquecas{uso.pronto>0?` · já prontas ${uso.pronto.toLocaleString("pt-BR")}`:""}</p><div data-screen-only className="mt-1 flex flex-col gap-1 sm:flex-row sm:flex-wrap"><button className="w-full rounded-lg border border-[#b9d4c2] px-2 py-1.5 text-xs font-bold text-[#087443] sm:w-auto" onClick={()=>{const valor=window.prompt(`Quantas panquecas da ${prep.nome} já estão prontas para ${uso.rotulo}?`,String(uso.pronto));if(valor!==null)setPreparoPronto((atual)=>({...atual,[uso.chavePronto]:Math.min(uso.totalPanquecas,Math.max(0,Math.floor(n(String(valor).replace(',','.')))))}));}}>Alterar quantidade pronta</button><button className="w-full rounded-lg border border-red-200 px-2 py-1.5 text-xs font-bold text-red-600 sm:w-auto" onClick={()=>setPreparoPronto((atual)=>({...atual,[uso.chavePronto]:uso.totalPanquecas}))}>Retirar este preparo</button>{uso.pronto>0&&<button className="w-full rounded-lg border px-2 py-1.5 text-xs sm:w-auto" onClick={()=>setPreparoPronto((atual)=>({...atual,[uso.chavePronto]:0}))}>Restaurar</button>}</div>{uso.pronto>0&&<p className="mt-1 text-xs text-[#62766b]">Falta produzir: {uso.falta.toLocaleString("pt-BR")} panquecas</p>}</div>)}</div>
                <p className="mt-2 text-xs font-black uppercase text-[#527164]">Ingredientes do lote</p>
              </>}
              {!necessidadePanqueca&&<p className="text-xs font-black uppercase text-[#527164]">Ingredientes / quantidades da receita-base</p>}
              {!itens.length?<p className="mt-1 font-bold text-red-600">REVISAR CADASTRO · ingredientes não informados</p>:<div className="mt-1 space-y-0.5">{itens.map((item:any)=><p key={item.id}>{necessidadePanqueca?formatarItemPreparacaoEscalado(item,fatorExibicao):formatarItemPreparacaoBase(item)}</p>)}</div>}
              {necessidadePanqueca&&<p className="mt-2 text-xs text-[#62766b]">Lote-base: 30 panquecas = 8 ovos. Cada disco pesa 25 g; usar 1/2/3 panquecas nas marmitas de 200/300/400 g. Quantidades acima escaladas automaticamente para a produção.</p>}
              {prep.observacao&&!necessidadePanqueca&&<p className="mt-2 text-xs leading-snug text-[#62766b]">{textoCozinha(prep.observacao)}</p>}
            </div>
            <div className="min-w-0 border-t border-[#dbe7dd] p-2.5 md:border-l md:border-t-0"><p className="mb-1 text-xs font-black uppercase text-[#527164] md:hidden">Modo de preparo</p><p className="whitespace-pre-line break-words text-sm leading-snug">{escalarVolumesModoPreparo(textoCozinha(prep.modo_preparo), fatorExibicao).replace(/\\n/g,"\n") || "Modo de preparo não informado."}</p></div>
          </div>})}
        </div>
      </section>
      <section className="print-compact-section mt-3">
        <div className="print-section-heading">
          <p className="mb-1 text-lg font-black uppercase text-[#087443]">4. Ingredientes necessários do dia</p>
          <p className="mb-1 text-sm text-[#62766b]">Quantidades cruas, considerando ganhos ×, perdas % e os preparos marcados como já prontos.</p>
        </div>
        <div className="overflow-hidden border border-[#dbe7dd] bg-white">
          <div className="print-table-header grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 bg-[#173a2d] px-3 py-2 text-xs font-bold text-white md:grid-cols-[minmax(250px,1fr)_140px_1fr]">
            <span>Ingrediente</span><span className="text-right md:text-left">Quantidade</span><span className="hidden md:block">Usado em</span>
          </div>
          {ingredientesDiaAjustados.map((x:any)=>{const chave=`${x.id}:${x.unidade}`; const pratosUsados=(x.pratos||[]).map((nome:string)=>rotuloProduto((produtos as any[]).find((produto:any)=>produto.nome===nome)||nome)); const zerado=!x.qb&&!(x.quantidade>0); const editado=ingredienteAjustado[chave]!==undefined; return <div key={chave} className="print-ingredient-row grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-1 border-t border-[#dbe7dd] px-3 py-2 text-sm md:grid-cols-[minmax(250px,1fr)_140px_1fr] md:items-center">
            <div className="min-w-0">
              <b className="block break-words">{x.item?.nome}</b>
              {!x.qb&&<div data-screen-only className="mt-1 flex flex-wrap gap-1"><button className="rounded-lg border border-[#b9d4c2] px-2 py-1 text-xs font-bold text-[#087443]" onClick={()=>{const valor=window.prompt(`Quantidade disponível de ${x.item?.nome} (${normalizarNomeIngrediente(x.item?.nome)==="leite"?"L":x.unidade}):`,String(normalizarNomeIngrediente(x.item?.nome)==="leite"&&x.unidade!=="L"?x.quantidade/1000:x.quantidade));if(valor!==null)setIngredienteAjustado((atual)=>({...atual,[chave]:Math.max(0,n(String(valor).replace(',','.')))*(normalizarNomeIngrediente(x.item?.nome)==="leite"&&x.unidade!=="L"?1000:1)}));}}>Editar ingrediente</button>{editado&&<button className="rounded-lg border px-2 py-1 text-xs" onClick={()=>setIngredienteAjustado((atual)=>{const novo={...atual};delete novo[chave];return novo;})}>Restaurar</button>}</div>}
            </div>
            <div className="whitespace-nowrap text-right md:text-left"><b className="text-[#087443]">{x.qb?"QB · a gosto":formatarQuantidadeProducao(x.quantidade,x.unidade,x.item?.nome)}</b>{notaBatatas(x)&&<p className="text-xs font-bold text-[#087443] whitespace-normal">{notaBatatas(x)}</p>}{zerado&&<p className="text-xs font-bold text-[#62766b]">já disponível</p>}{editado&&<p className="text-xs font-bold text-amber-700">necessário: {formatarQuantidadeProducao(x.quantidadeCalculada,x.unidade,x.item?.nome)}</p>}</div>
            <span className="col-span-2 min-w-0 break-words text-[11px] leading-snug text-[#62766b] md:col-span-1 md:text-xs"><span className="font-bold md:hidden">Usado em: </span>{pratosUsados.join(" · ")||"—"}</span>
          </div>})}
        </div>
        {simulandoIngredientes&&<div className="mt-2 border border-amber-200 bg-amber-50 p-3 text-sm"><p className="font-black text-amber-800">Capacidade estimada com os ingredientes informados: {(fatorIngredientes*100).toLocaleString('pt-BR',{maximumFractionDigits:1})}% do planejamento</p><div className="mt-2 grid gap-2 sm:grid-cols-2">{pratos.map((prato:any)=><div key={prato.produto.id}><b>{rotuloProduto(prato.produto)}</b><p className="text-xs text-[#62766b]">Sugestão: {TAMANHOS.map((t)=>`${sugerirMarmitas(n(prato.q[t.id]),fatorIngredientes)}×${t.label}`).join(' · ')}</p></div>)}</div><p className="mt-2 text-xs text-[#62766b]">Preparos estimados: {preparacoesConsolidadas.map((g:any)=>`${capitalizarNomeCozinha(g.prep.nome)} ${formatPeso(g.total*fatorIngredientes)}`).join(' · ')}</p></div>}
      </section>
    </div>
  </Janela>;
}

function FichaMontagemModal({ produto, dataProducao, producoes, receita, montagem, preparacoes, ingredientes, fechar }: any) {
  const tamanhos = tamanhosDoProduto(produto);
  const q = Object.fromEntries(tamanhos.map((t) => [t.id, 0])) as Record<string, number>;
  (producoes as any[]).forEach((p: any) => {
    if (q[p.gramatura] != null) q[p.gramatura] += n(p.quantidade_planejada);
  });
  const campoMontagem = (tamanho: string) => tamanho === "150" ? "gramas_150" : `gramas_${tamanho}`;
  const fmt = (v: unknown, observacao?: unknown) =>
    n(v) > 0 ? `${arredondarProducao(v, "g").toLocaleString("pt-BR")} g` : (ehQB(observacao) ? "a gosto" : "—");
  const totalTamanho = (tamanho: string) =>
    (montagem as any[]).reduce((s: number, m: any) => s + n(m[campoMontagem(tamanho)]), 0);
  const colunas = `minmax(105px,1.6fr) repeat(${Math.max(1, tamanhos.length)},minmax(52px,.7fr))`;
  const imagem = produto.imagem_url || produto.imagens?.[0];
  const idImpressao = `ficha-montagem-${produto.id}`;

  return <Janela titulo={`Ficha de montagem — ${rotuloProduto(produto)}`} fechar={fechar}>
    <div data-screen-only className="mb-3 flex justify-end">
      <Botao leve onClick={() => imprimirElemento(idImpressao, `Ficha de montagem — ${rotuloProduto(produto)}`)}>
        <BookOpen size={16}/>Imprimir ficha de montagem
      </Botao>
    </div>

    {!receita || !(montagem as any[]).length ? <Vazio texto="Esta ficha ainda não possui montagem cadastrada." /> :
    <section id={idImpressao} className="montagem-visual-page min-w-0">
      <div className="montagem-topo grid min-w-0 grid-cols-1 items-start gap-3 sm:grid-cols-[minmax(0,1.15fr)_minmax(180px,.85fr)]">
        <div className="min-w-0">
          <p className="text-xs font-black uppercase text-[#087443]">Montagem por tamanho</p>
          <h2 className="montagem-titulo mt-1 break-words text-xl font-black leading-tight text-[#173a2d]">{rotuloProduto(produto)}</h2>
        </div>

        <div className="foto-topo-wrap overflow-hidden rounded-2xl border border-[#dbe7dd] bg-[#fbf8ef] p-1.5">
          {imagem
            ? <img className="foto-montagem-topo mx-auto block h-auto max-h-[220px] w-full object-contain" src={imagem} alt={produto.nome} />
            : <div className="grid h-[150px] place-items-center"><ChefHat size={42}/></div>}
        </div>
      </div>

      <div className={`producao-tamanhos mt-2 grid gap-2 ${tamanhos.length === 1 ? "grid-cols-1" : tamanhos.length === 2 ? "grid-cols-2" : "grid-cols-3"}`}>
        {tamanhos.map((tam)=><div key={tam.id} className={`producao-chip rounded-lg border px-2 py-2 text-center text-sm font-black ${q[tam.id]>0?"border-[#b9d6c2] bg-[#edf5e6] text-[#173a2d]":"border-[#e1e8e2] bg-[#f7f9f7] text-[#7c8c82]"}`}>
          {tam.label}: <span className="text-[#087443]">{n(q[tam.id]).toLocaleString("pt-BR")} un</span>
        </div>)}
      </div>

      <div className="mt-2 min-w-0 overflow-hidden border border-[#dbe7dd] bg-white">
        <div className="montagem-cabecalho grid min-w-0 items-center bg-[#173a2d] px-2 py-2 text-[11px] font-bold text-white sm:text-sm" style={{gridTemplateColumns:colunas}}>
          <span className="min-w-0">Componente pronto</span>
          {tamanhos.map((tam)=><span key={tam.id} className="text-center">{tam.label}</span>)}
        </div>
        {(montagem as any[]).map((m:any,idx:number)=><div key={m.id||idx} className="montagem-linha grid min-w-0 items-center border-t border-[#dbe7dd] px-2 py-1.5 text-[11px] sm:text-sm" style={{gridTemplateColumns:colunas}}>
          <b className="min-w-0 break-words pr-2 leading-tight">{`${idx+1}. ${nomeCompletoComponente(m.nome, preparacoes, ingredientes)}`}</b>
          {tamanhos.map((tam)=><span key={tam.id} className="text-center font-semibold"><span className="block">{fmt(m[campoMontagem(tam.id)],m.observacao)}</span>{observacaoMontagemDoTamanho(m,tam.id) && <small className="mt-0.5 block text-[9px] font-medium leading-tight text-[#527164]">{observacaoMontagemDoTamanho(m,tam.id)}</small>}</span>)}
        </div>)}
        <div className="montagem-total grid min-w-0 items-center border-t border-[#dbe7dd] bg-[#edf5e6] px-2 py-1.5 text-[11px] font-black sm:text-sm" style={{gridTemplateColumns:colunas}}>
          <span>TOTAL</span>
          {tamanhos.map((tam)=><span key={tam.id} className="text-center">{fmt(totalTamanho(tam.id))}</span>)}
        </div>
      </div>

      <div className="checklist-montagem mt-3">
        <h3 className="text-base font-black uppercase text-[#087443]">Checklist antes de tampar</h3>
        <div className="checklist-itens mt-1.5 grid grid-cols-1 gap-x-3 gap-y-1.5 sm:grid-cols-2">
          <p className="text-[13px] leading-snug"><b>1.</b> Pesar a embalagem e dar <b>TARA</b> na balança.</p>
          <p className="text-[13px] leading-snug"><b>2.</b> Pesar cada componente e dar <b>TARA</b> para sair correto.</p>
          <p className="text-[13px] leading-snug"><b>3.</b> Conferir o peso total da marmita no final <b>(terá o peso da embalagem junto)</b>.</p>
          <p className="text-[13px] leading-snug"><b>4.</b> Comparar com a foto da marmita acima.</p>
          <p className="text-[13px] leading-snug"><b>5.</b> Fazer o acabamento com papel toalha <b>(deixar limpo as bordas)</b>.</p>
          <p className="text-[13px] leading-snug"><b>6.</b> Tampar somente quando estiver bem fria para não suar.</p>
        </div>
      </div>
    </section>}
  </Janela>;
}
function FichaProducaoModal({ produto, dataProducao, producoes, receita, montagem, preparacoes, itensPreparacao, itensReceita = [], ingredientes, fechar }: any) {
  const mesmo = nomesCozinhaCorrespondem;
  const porId = new Map((ingredientes as any[]).map((x: any) => [x.id, x]));
  const prepPorIdLocal = new Map((preparacoes as any[]).map((x: any) => [x.id, x]));
  const quantidades = { "200": 0, "300": 0, "400": 0 } as Record<string, number>;
  (producoes as any[]).forEach((p: any) => { if (quantidades[p.gramatura] != null) quantidades[p.gramatura] += n(p.quantidade_planejada); });
  const montagemTotal = (montagem as any[]).map((m: any) => ({
    ...m,
    total: n(m.gramas_200) * quantidades["200"] + n(m.gramas_300) * quantidades["300"] + n(m.gramas_400) * quantidades["400"],
  })).filter((m: any) => m.total > 0 || m.observacao);
  const idsPreps = Array.from(new Set((Array.isArray(receita?.preparacoes) ? receita.preparacoes : []).map((p: any) => p?.id).filter(Boolean)));
  const preps = idsPreps.map((id: any) => (preparacoes as any[]).find((p: any) => p.id === id)).filter(Boolean);
  const formatPeso = (g: number) => `${arredondarProducao(g, "g").toLocaleString("pt-BR")} g`;
  const interpretar = (item: any, fator: number) => {
    const texto = String(item.quantidade_texto || "").trim();
    const aproxBase = n(item.quantidade_aproximada);
    const aproxUn = String(item.unidade_aproximada || "").trim();
    const aprox = aproxBase > 0 && aproxUn
      ? ` · ≈ ${(aproxBase*fator).toLocaleString("pt-BR",{maximumFractionDigits:2})} ${aproxUn}`
      : "";
    const ingrediente = porId.get(item.ingrediente_id) as any;
    const prepComponente = prepPorIdLocal.get(item.preparacao_componente_id) as any;
    if (ehQB(texto) || !n(item.quantidade)) return { tipo: "texto", valor: 0, exibicao: ehQB(texto) || !texto ? "a gosto" : textoCozinha(texto) };
    if (prepComponente) {
      const g = arredondarProducao(n(item.quantidade) * fator, "g");
      return { tipo: "peso", valor: g, exibicao: formatarQuantidadeProducao(g, "g", prepComponente.nome) + " · preparo compartilhado" + aprox };
    }
    const volumeLitros = ingrediente?.unidade_medida === "L" || /\blitro(s)?\b|\bml\b|\bl\b/i.test(texto);
    if (volumeLitros) {
      const litros = ingrediente?.unidade_medida === "L"
        ? n(item.quantidade) * fator
        : (n(item.quantidade) * fator) / 1000;
      return { tipo: "volume", valor: litros, exibicao: `${litros.toLocaleString("pt-BR", { minimumFractionDigits: 0, maximumFractionDigits: 3 })} L${aprox}` };
    }
    const peso = /\bkg\b|\bgr\b|grama|\bg\b/i.test(texto);
    if (peso) {
      const bruto = n(item.quantidade) * fator;
      if (ehMicroIngrediente(ingrediente?.nome) && bruto > 0 && bruto < 1) return { tipo: "peso", valor: bruto, exibicao: formatarQuantidadeProducao(bruto, "g", ingrediente?.nome) };
      const g = arredondarProducao(bruto, "g");
      return { tipo: "peso", valor: g, exibicao: formatPeso(g) + aprox };
    }
    const semNumero = textoCozinha(texto.replace(/^\s*[\d.,]+\s*/i, "").trim());
    const un = arredondarProducao(n(item.quantidade) * fator, "un");
    return { tipo: "un", valor: un, exibicao: `${un.toLocaleString("pt-BR")}${semNumero ? ` ${semNumero}` : " un"}${aprox}` };
  };
  const totalReceitaPorIngrediente = new Map<string, number>();
  (itensReceita as any[]).filter((x: any) => x.ingrediente_id).forEach((x: any) => {
    const total = n(x.gramas_200) * n(quantidades["200"]) + n(x.gramas_300) * n(quantidades["300"]) + n(x.gramas_400) * n(quantidades["400"]);
    if (total > 0) totalReceitaPorIngrediente.set(x.ingrediente_id, (totalReceitaPorIngrediente.get(x.ingrediente_id) || 0) + total);
  });

  const preparacoesCalculadas = preps.map((prep: any) => {
    const componente = montagemTotal.find((m: any) => mesmo(m.nome, prep.nome));
    const massaPanqueca = normalizarNomeIngrediente(prep.nome).includes("massa panqueca");
    const fatorPanqueca = massaPanqueca ? fatorLoteMassaPanqueca(quantidades) : 0;
    const fatorNormal = n(prep.rendimento_final_g) > 0 ? n(componente?.total) / n(prep.rendimento_final_g) : 0;
    const fator = massaPanqueca ? fatorPanqueca : fatorNormal;
    const pronto = massaPanqueca && n(prep.rendimento_final_g) > 0 ? n(prep.rendimento_final_g) * fator : n(componente?.total);
    const itens = (itensPreparacao.get(prep.id) || []).map((item: any) => {
      const ingrediente = porId.get(item.ingrediente_id);
      const prepComponente = prepPorIdLocal.get(item.preparacao_componente_id);
      const nomeComponente = ingrediente?.nome || prepComponente?.nome || "Componente";
      const fallbackExato = item.ingrediente_id ? n(totalReceitaPorIngrediente.get(item.ingrediente_id)) : 0;
      const calculadoBase = interpretar(item, fator);
      const usarFallback = !item.preparacao_componente_id && (!(n(prep.rendimento_final_g) > 0) || !(n(item.quantidade) > 0) || calculadoBase.tipo === "texto" || !(n(calculadoBase.valor) > 0));
      const calculado = usarFallback && fallbackExato > 0
        ? { tipo: "peso", valor: fallbackExato, exibicao: formatarQuantidadeProducao(fallbackExato, "g", nomeComponente) }
        : calculadoBase;
      const pendente = usarFallback && !(fallbackExato > 0) && !(n(calculadoBase.valor) > 0);
      return { ...item, ingrediente, prepComponente, nomeComponente, calculado, pendente };
    });
    return { prep, componente, pronto, fator, itens };
  }).filter((x: any) => x.pronto > 0 || x.itens.length);
  const nomesPrep = preps.map((p: any) => p.nome);
  const montagemDireta = montagemTotal.filter((m: any) => !nomesPrep.some((nome: string) => mesmo(m.nome, nome)));
  const diretos = montagemDireta.map((m: any) => {
    const ingrediente = (ingredientes as any[]).find((x: any) => mesmo(x.nome, m.nome));
    let bruto = m.total;
    if (ingrediente?.tipo_rendimento === "perda") {
      const perda = Math.min(99.999, Math.max(0, n(ingrediente.quebra_percentual))) / 100;
      bruto = m.total / (1 - perda);
    }
    if (ingrediente?.tipo_rendimento === "ganho") bruto = m.total / Math.max(0.000001, n(ingrediente.fator_rendimento || 1));
    return { montagem: m, ingrediente, bruto };
  });
  const idsEmPreparacoes = new Set(preparacoesCalculadas.flatMap((pc: any) => pc.itens.map((item: any) => item.ingrediente_id).filter(Boolean)));
  const idsDiretosMontagem = new Set(diretos.map((d: any) => d.ingrediente?.id).filter(Boolean));
  const ingredientesSemVinculo = (itensReceita as any[])
    .filter((x: any) => x.ingrediente_id && !idsEmPreparacoes.has(x.ingrediente_id) && !idsDiretosMontagem.has(x.ingrediente_id))
    .map((x: any) => ({
      ...x,
      ingrediente: porId.get(x.ingrediente_id),
      total: n(x.gramas_200) * n(quantidades["200"]) + n(x.gramas_300) * n(quantidades["300"]) + n(x.gramas_400) * n(quantidades["400"]),
    }))
    .filter((x: any) => x.total > 0);
  const totais = new Map<string, { nome: string; peso: number; unidades: number; textos: string[] }>();
  const addTotal = (id: string, nome: string, tipo: string, valor: number, exibicao?: string) => {
    const atual = totais.get(id) || { nome, peso: 0, unidades: 0, textos: [] };
    if (tipo === "peso") atual.peso += valor;
    else if (tipo === "un") atual.unidades += valor;
    else if (exibicao && !atual.textos.includes(exibicao)) atual.textos.push(exibicao);
    totais.set(id, atual);
  };
  if ((itensReceita as any[]).some((x: any) => x.ingrediente_id && totalReceitaPorIngrediente.get(x.ingrediente_id))) {
    totalReceitaPorIngrediente.forEach((qtd: number, ingredienteId: string) => {
      const ingrediente = porId.get(ingredienteId);
      if (ingrediente) addTotal(ingredienteId, ingrediente.nome, "peso", qtd);
    });
  } else {
    preparacoesCalculadas.forEach((pc: any) => pc.itens.forEach((item: any) => {
      if (!item.ingrediente_id || !item.ingrediente) return;
      addTotal(item.ingrediente_id, item.ingrediente.nome, item.calculado.tipo, item.calculado.valor, item.calculado.exibicao);
    }));
  }
  diretos.forEach((d: any) => {
    if (!d.ingrediente) return;
    totais.delete(d.ingrediente.id);
    addTotal(d.ingrediente.id, d.ingrediente.nome, "peso", d.bruto);
  });
  const listaSeparar = Array.from(totais.values()).sort((a, b) => a.nome.localeCompare(b.nome));
  const resumo = TAMANHOS.filter((t) => quantidades[t.id] > 0).map((t) => `${quantidades[t.id]}×${t.label}`).join(" + ");
  const montagemExata = (tamanho: "200" | "300" | "400") => {
    const chave = `gramas_${tamanho}` as "gramas_200" | "gramas_300" | "gramas_400";
    const valores = (montagem as any[]).map((m: any) => n(m[chave]) > 0 ? arredondarProducao(m[chave], "g") : 0);
    const indices = valores.map((v: number, i: number) => v > 0 ? i : -1).filter((i: number) => i >= 0);
    if (indices.length) {
      const soma = valores.reduce((a: number, b: number) => a + b, 0);
      valores[indices[indices.length - 1]] = Math.max(0, valores[indices[indices.length - 1]] + n(tamanho) - soma);
    }
    return valores;
  };
  const montagem200 = montagemExata("200");
  const montagem300 = montagemExata("300");
  const montagem400 = montagemExata("400");
  const totalLoteProduto = montagemTotal.reduce((s:number,m:any)=>s+n(m.total),0);
  const preparacoesExibicao = preparacoesCalculadas.filter((pc:any)=>pc.pronto>0 || pc.itens.length>0);
  const limparPassos = (texto: unknown) => {
    const linhas = textoCozinha(texto)
      .replace(/\\n/g, "\n")
      .split(/\r?\n/)
      .map((x: string) => x.trim())
      .filter(Boolean);

    const passos: string[] = [];
    let emIngredientes = false;
    for (const linhaOriginal of linhas) {
      const linha = linhaOriginal.replace(/^[-•]\s*/, "").trim();
      if (!linha) continue;

      if (/^prepara[cç][aã]o\s*:/i.test(linha)) {
        emIngredientes = false;
        continue;
      }
      if (/^ingredientes\s*:/i.test(linha)) {
        emIngredientes = true;
        continue;
      }
      if (/^modo de preparo\s*:/i.test(linha)) {
        emIngredientes = false;
        continue;
      }
      if (emIngredientes) continue;

      const limpo = linha
        .replace(/^\d+[.)-]\s*/, "")
        .replace(/\s+/g, " ")
        .trim();

      if (limpo && !passos.some((p) => p.toLocaleLowerCase("pt-BR") === limpo.toLocaleLowerCase("pt-BR"))) {
        passos.push(limpo);
      }
    }
    return passos;
  };

  const preparoDetalhado = preparacoesExibicao.map((pc: any) => ({
    nome: textoCozinha(pc.prep.nome).replace(/ • [A-Z]{2}\d{2}$/i, ""),
    prep: pc.prep,
    itens: pc.itens,
    passos: limparPassos(escalarVolumesModoPreparo(textoCozinha(pc.prep.modo_preparo), pc.fator)),
  }));

  const passosReceita = limparPassos(receita?.modo_preparo);
  const passosPreparacoes = preparoDetalhado.flatMap((x: any) => x.passos);
  const receitaTemPassosExtras = passosReceita.filter((passo: string) =>
    !passosPreparacoes.some((p: string) => p.toLocaleLowerCase("pt-BR") === passo.toLocaleLowerCase("pt-BR")),
  );

  const instrucoesFicha = preparacoesExibicao.length > 0
    ? [
        "Separar todos os ingredientes e componentes do lote antes de iniciar.",
        `Executar as preparações na ordem: ${preparacoesExibicao.map((pc:any)=>textoCozinha(pc.prep.nome).replace(/ • [A-Z]{2}\d{2}$/i, "")).join(" → ")}.`,
        "Conferir o rendimento pronto de cada preparação antes da montagem.",
        "Montar usando a coluna correta de 200 g, 300 g ou 400 g.",
        "Conferir o peso final e a referência visual antes de tampar.",
      ]
    : [
        "Separar todos os componentes do lote antes de iniciar.",
        "Conferir as quantidades prontas necessárias para este produto.",
        "Usar a coluna correta de 200 g, 300 g ou 400 g.",
        "Montar a marmita respeitando exatamente a ordem indicada.",
        "Conferir o peso e comparar com a foto antes de tampar.",
      ];
  return <Janela titulo={`Ficha de produção — ${rotuloProduto(produto)}`} fechar={fechar}>
    <div className="mb-4 flex justify-end"><Botao leve onClick={() => imprimirElemento("ficha-producao-produto-impressao", `Ficha de produção — ${rotuloProduto(produto)}`)}>Imprimir ficha</Botao></div>
    <div id="ficha-producao-produto-impressao">
      <section>
        <p className="text-sm font-black text-[#087443]">SaborosaMente - Ficha operacional da cozinha</p>
        <h2 className="mt-1 text-2xl font-black text-[#173a2d]">{rotuloProduto(produto)}</h2>
        <p className="mt-1 text-sm text-[#62766b]">Produção do dia: <b className="text-[#173a2d]">{resumo || "Sem quantidade planejada"}</b></p>
        <div className="mt-3 border border-[#dbe7dd] bg-[#edf5e6]">{instrucoesFicha.map((txt:string,i:number)=><div key={txt} className="grid border-t border-[#dbe7dd] px-3 py-2 text-sm first:border-t-0" style={{gridTemplateColumns:"28px 1fr"}}><b>{i+1}.</b><span>{txt}</span></div>)}</div>
      </section>
      <section className="mt-4">
        <p className="mb-2 text-lg font-black uppercase text-[#087443]">1. Componentes prontos para este produto</p>
        <div className="border border-[#dbe7dd] bg-white">
          <div className="grid bg-[#173a2d] px-3 py-2 text-xs font-bold text-white" style={{gridTemplateColumns:"minmax(240px,1fr) 150px minmax(280px,1fr)"}}><span>Componente pronto</span><span>Total do prato</span><span>Quantidade por unidade</span></div>
          {(montagem as any[]).map((m:any,idx:number)=><div key={m.id||idx} className="grid border-t border-[#dbe7dd] text-sm" style={{gridTemplateColumns:"minmax(240px,1fr) 150px minmax(280px,1fr)"}}><div className="p-3"><b>{nomeCompletoComponente(m.nome, preparacoes, ingredientes)}</b>{m.observacao && !ehQB(m.observacao) && <p className="mt-1 text-xs text-[#62766b]">{textoCozinha(m.observacao)}</p>}</div><div className="border-l border-[#dbe7dd] p-3"><b className="text-[#087443]">{montagemTotal[idx]?.total>0?formatPeso(montagemTotal[idx].total):(ehQB(m.observacao)?"QB · a gosto":"—")}</b></div><div className="border-l border-[#dbe7dd] p-3">200 g: <b>{montagem200[idx]>0?`${montagem200[idx]} g`:(ehQB(m.observacao)?"a gosto":"—")}</b> · 300 g: <b>{montagem300[idx]>0?`${montagem300[idx]} g`:(ehQB(m.observacao)?"a gosto":"—")}</b> · 400 g: <b>{montagem400[idx]>0?`${montagem400[idx]} g`:(ehQB(m.observacao)?"a gosto":"—")}</b></div></div>)}
        </div>
      </section>
      <section className="mt-4">
        <p className="mb-2 text-lg font-black uppercase text-[#087443]">2. Total a separar</p>
        <div className="grid gap-0 sm:grid-cols-3">{montagemTotal.map((m:any)=><div key={m.id||m.nome} className="border border-[#dbe7dd] bg-[#fff9ee] px-3 py-2"><p className="text-xs font-bold">{nomeCompletoComponente(m.nome, preparacoes, ingredientes)}</p><p className="mt-1 text-sm font-black text-[#087443]">{m.total>0?formatPeso(m.total):(ehQB(m.observacao)?"QB · a gosto":"—")}</p></div>)}</div>
        <div className="border border-t-0 border-[#dbe7dd] bg-[#fff9ee] px-3 py-2 text-sm"><b>Total de componentes do lote deste produto:</b> {formatPeso(totalLoteProduto)}</div>
      </section>
      <section className="page-break-before">
        <p className="text-sm font-black uppercase text-[#087443]">Modo de preparo do prato</p>
        <h2 className="mt-1 text-2xl font-black text-[#173a2d]">{rotuloProduto(produto)}</h2>
        <p className="mt-1 text-sm text-[#62766b]">Siga as etapas abaixo na ordem. Os modos de preparo vêm das preparações vinculadas à ficha técnica deste prato.</p>

        <div className="mt-4 space-y-4">
          {preparoDetalhado.length > 0 ? preparoDetalhado.map((grupo:any,grupoIdx:number)=><article key={`${grupo.nome}-${grupoIdx}`} className="border border-[#dbe7dd] bg-white">
            <div className="bg-[#173a2d] px-3 py-2 text-sm font-black text-white">{grupoIdx+1}. {grupo.nome}</div>{normalizarNomeIngrediente(grupo.prep.nome).includes("massa panqueca")&&<p className="px-3 pt-3 font-bold text-[#087443]">Produzir {Math.round(fatorLoteMassaPanqueca(quantidades)*30).toLocaleString("pt-BR")} panquecas de 25 g · 1/2/3 unidades nas marmitas de 200/300/400 g</p>}{normalizarNomeIngrediente(grupo.prep.nome)==="almondegas"&&<p className="px-3 pt-3 font-bold text-[#087443]">Produzir {Math.round((montagemTotal.find((m:any)=>mesmo(m.nome,grupo.prep.nome))?.total||0)/40).toLocaleString("pt-BR")} almôndegas de 50 g cruas · referência de 40 g prontas na montagem · 2/3/4 unidades nas marmitas de 200/300/400 g</p>}{normalizarNomeIngrediente(grupo.prep.nome)==="batata rustica"&&batatasPorMontagem(montagem,quantidades)>0&&<p className="px-3 pt-3 font-bold text-[#087443]">Separar {textoBatatasInteiras(batatasPorMontagem(montagem,quantidades))} (cortar em 4).</p>}
            <div className="grid gap-4 p-3 lg:grid-cols-[minmax(230px,.85fr)_minmax(0,1.4fr)]">
              <div className="rounded-xl bg-[#f4f8f4] p-3">
                <p className="text-xs font-black uppercase tracking-wide text-[#527164]">Ingredientes e quantidades para este lote</p>
                {grupo.itens.length > 0 ? <div className="mt-2 space-y-1.5">
                  {grupo.itens.map((item:any)=><div key={item.id} className="flex items-start justify-between gap-3 border-b border-[#dfe9df] pb-1.5 text-sm last:border-b-0 last:pb-0"><span>{item.nomeComponente}</span><b className="text-right text-[#173a2d]">{item.calculado?.exibicao || item.quantidade_texto || (item.ingrediente?.unidade_medida==="un" ? `${n(item.quantidade).toLocaleString("pt-BR")} un` : item.ingrediente?.unidade_medida==="L" ? `${n(item.quantidade).toLocaleString("pt-BR")} L` : formatPeso(n(item.quantidade)))}</b></div>)}
                </div> : <p className="mt-2 text-sm text-amber-700">Ingredientes não informados.</p>}
                {n(grupo.prep.rendimento_final_g)>0&&<p className="mt-3 text-xs font-bold text-[#087443]">Rendimento da receita-base: {formatPeso(n(grupo.prep.rendimento_final_g))}</p>}
                {grupo.prep.observacao&&<p className="mt-2 whitespace-pre-line text-xs leading-relaxed text-[#62766b]">{textoCozinha(grupo.prep.observacao).replace(/\\n/g,"\n")}</p>}
              </div>
              <div>
                <p className="mb-2 text-xs font-black uppercase tracking-wide text-[#527164]">Como fazer</p>
                {grupo.passos.length > 0 ? <ol className="space-y-2">
                  {grupo.passos.map((passo:string,idx:number)=><li key={`${grupo.nome}-${idx}`} className="grid items-start gap-2 text-sm leading-relaxed" style={{gridTemplateColumns:"26px 1fr"}}>
                    <span className="grid h-6 w-6 place-items-center rounded-full bg-[#e3f1e7] text-xs font-black text-[#087443]">{idx+1}</span>
                    <span>{passo}</span>
                  </li>)}
                </ol> : <p className="text-sm text-[#62766b]">Sem etapas textuais cadastradas para esta preparação.</p>}
              </div>
            </div>
          </article>) : null}

          {receitaTemPassosExtras.length > 0 && <article className="border border-[#dbe7dd] bg-white">
            <div className="bg-[#527164] px-3 py-2 text-sm font-black text-white">Etapas complementares da receita</div>
            <div className="p-3"><ol className="space-y-2">
              {receitaTemPassosExtras.map((passo:string,idx:number)=><li key={idx} className="grid items-start gap-2 text-sm leading-relaxed" style={{gridTemplateColumns:"26px 1fr"}}>
                <span className="grid h-6 w-6 place-items-center rounded-full bg-[#edf5e6] text-xs font-black text-[#087443]">{idx+1}</span>
                <span>{passo}</span>
              </li>)}
            </ol></div>
          </article>}

          <article className="border border-[#dbe7dd] bg-[#fff9ee]">
            <div className="bg-[#087443] px-3 py-2 text-sm font-black text-white">{preparoDetalhado.length+1}. Montagem da marmita</div>
            <div className="p-3">
              <ol className="space-y-2">
                {(montagem as any[]).map((m:any,idx:number)=><li key={m.id||idx} className="grid items-start gap-2 text-sm leading-relaxed" style={{gridTemplateColumns:"26px 1fr"}}>
                  <span className="grid h-6 w-6 place-items-center rounded-full bg-white text-xs font-black text-[#087443]">{idx+1}</span>
                  <span><b>{nomeCompletoComponente(m.nome, preparacoes, ingredientes)}</b>: pesar conforme a coluna do tamanho escolhido na página de montagem{m.observacao && !ehQB(m.observacao) ? `. ${textoCozinha(m.observacao)}` : ""}.</span>
                </li>)}
                <li className="grid items-start gap-2 text-sm leading-relaxed" style={{gridTemplateColumns:"26px 1fr"}}>
                  <span className="grid h-6 w-6 place-items-center rounded-full bg-white text-xs font-black text-[#087443]">{(montagem as any[]).length+1}</span>
                  <span>Conferir o peso total da unidade, comparar com a foto de referência e somente então tampar.</span>
                </li>
              </ol>
            </div>
          </article>
        </div>
      </section>

      <section className="page-break-before montagem-visual-page">
        <div className="montagem-topo grid min-w-0 grid-cols-1 items-start gap-3 sm:grid-cols-[minmax(0,1.15fr)_minmax(180px,.85fr)]">
          <div className="min-w-0">
            <p className="text-xs font-black uppercase text-[#087443]">Montagem por tamanho</p>
            <h2 className="montagem-titulo mt-1 text-xl font-black leading-tight text-[#173a2d]">{rotuloProduto(produto)}</h2>
          </div>

          <div className="foto-topo-wrap overflow-hidden rounded-2xl border border-[#dbe7dd] bg-[#fbf8ef] p-1.5">
            {produto.imagem_url || produto.imagens?.[0]
              ? <img className="foto-montagem-topo" src={produto.imagem_url || produto.imagens?.[0]} alt={produto.nome} style={{width:"100%",height:"auto",maxHeight:"220px",objectFit:"contain",objectPosition:"center center",display:"block",margin:"0 auto"}} />
              : <div className="grid place-items-center" style={{height:"150px"}}><ChefHat size={42}/></div>}
          </div>
        </div>

        <div className="producao-tamanhos mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
          {(["200","300","400"] as const).map((tam)=><div key={tam} className={`producao-chip rounded-lg border px-2 py-2 text-center text-sm font-black ${quantidades[tam]>0?"border-[#b9d6c2] bg-[#edf5e6] text-[#173a2d]":"border-[#e1e8e2] bg-[#f7f9f7] text-[#7c8c82]"}`}>
            {tam} g: <span className="text-[#087443]">{n(quantidades[tam]).toLocaleString("pt-BR")} un</span>
          </div>)}
        </div>

        <div className="mt-2 overflow-hidden border border-[#dbe7dd] bg-white">
          <div className="montagem-cabecalho grid min-w-0 items-center bg-[#173a2d] px-2 py-2 text-[11px] font-bold text-white sm:text-sm" style={{gridTemplateColumns:"minmax(130px,1.6fr) repeat(3,minmax(58px,.7fr))"}}><span>Componente pronto</span><span className="text-center">200 g</span><span className="text-center">300 g</span><span className="text-center">400 g</span></div>
          {(montagem as any[]).map((m:any,idx:number)=><div key={m.id||idx} className="montagem-linha grid min-w-0 items-center border-t border-[#dbe7dd] px-2 py-1.5 text-[11px] sm:text-sm" style={{gridTemplateColumns:"minmax(130px,1.6fr) repeat(3,minmax(58px,.7fr))"}}><b className="min-w-0 pr-2 leading-tight">{`${idx+1}. ${nomeCompletoComponente(m.nome, preparacoes, ingredientes)}`}</b><span className="text-center font-semibold">{montagem200[idx]>0?`${montagem200[idx]} g`:(ehQB(m.observacao)?"a gosto":"—")}</span><span className="text-center font-semibold">{montagem300[idx]>0?`${montagem300[idx]} g`:(ehQB(m.observacao)?"a gosto":"—")}</span><span className="text-center font-semibold">{montagem400[idx]>0?`${montagem400[idx]} g`:(ehQB(m.observacao)?"a gosto":"—")}</span></div>)}
          <div className="montagem-total grid min-w-0 items-center border-t border-[#dbe7dd] bg-[#edf5e6] px-2 py-1.5 text-[11px] font-black sm:text-sm" style={{gridTemplateColumns:"minmax(130px,1.6fr) repeat(3,minmax(58px,.7fr))"}}><span>TOTAL</span><span className="text-center">200 g</span><span className="text-center">300 g</span><span className="text-center">400 g</span></div>
        </div>

        <div className="checklist-montagem mt-2">
          <h3 className="text-base font-black uppercase text-[#087443]">Checklist antes de tampar</h3>
          <div className="checklist-itens mt-1.5 grid grid-cols-1 gap-x-3 gap-y-1.5 sm:grid-cols-2">
            <p className="text-[13px] leading-snug"><b>1.</b> Pesar a embalagem e dar <b>TARA</b> na balança.</p>
            <p className="text-[13px] leading-snug"><b>2.</b> Pesar cada componente e dar <b>TARA</b> para sair correto.</p>
            <p className="text-[13px] leading-snug"><b>3.</b> Conferir o peso total da marmita no final <b>(terá o peso da embalagem junto)</b>.</p>
            <p className="text-[13px] leading-snug"><b>4.</b> Comparar com a foto da marmita acima.</p>
            <p className="text-[13px] leading-snug"><b>5.</b> Fazer o acabamento com papel toalha <b>(deixar limpo as bordas)</b>.</p>
            <p className="text-[13px] leading-snug"><b>6.</b> Tampar somente quando estiver bem fria para não suar.</p>
          </div>
        </div>
      </section>    </div>
  </Janela>;
}
function IngredienteModal({ item, nomeInicial = "", fechar, salvar }: any) {
  const [d, setD] = useState<any>({
    nome: item?.nome || nomeInicial || "",
    unidade_medida: item?.unidade_medida || "g",
    rendimento_padrao: String(item?.rendimento_padrao ?? 1),
    tipo_rendimento: item?.tipo_rendimento || "nenhum",
    quebra_percentual: String(item?.quebra_percentual ?? 0),
    fator_rendimento: String(item?.fator_rendimento ?? 1),
    custo_por_kg: String(item?.custo_por_kg ?? 0),
    custo_por_unidade: String(item?.custo_por_unidade ?? 0),
    ultimo_valor_pago: item?.ultimo_valor_pago == null ? "" : String(item.ultimo_valor_pago),
    observacao: item?.observacao || "",
    calorias_100g: item?.calorias_100g == null ? "" : String(item.calorias_100g),
    carboidratos_100g: item?.carboidratos_100g == null ? "" : String(item.carboidratos_100g),
    proteinas_100g: item?.proteinas_100g == null ? "" : String(item.proteinas_100g),
    gorduras_totais_100g: item?.gorduras_totais_100g == null ? "" : String(item.gorduras_totais_100g),
    gorduras_saturadas_100g: item?.gorduras_saturadas_100g == null ? "" : String(item.gorduras_saturadas_100g),
    gorduras_trans_100g: item?.gorduras_trans_100g == null ? "" : String(item.gorduras_trans_100g),
    fibra_100g: item?.fibra_100g == null ? "" : String(item.fibra_100g),
    sodio_mg_100g: item?.sodio_mg_100g == null ? "" : String(item.sodio_mg_100g),
    contem_gluten: Boolean(item?.contem_gluten),
    contem_lactose: Boolean(item?.contem_lactose),
    alergenos_confirmados: Boolean(item?.alergenos_confirmados),
  });
  const set = (k: string, v: string) => setD({ ...d, [k]: v });
  return (
    <Janela titulo={item?.id ? "Editar ingrediente" : "Novo ingrediente"} fechar={fechar}>
      <div className="grid gap-4 md:grid-cols-2">
        <Campo label="Nome">
          <input
            autoFocus
            className={input}
            value={d.nome}
            onChange={(e) => set("nome", e.target.value)}
          />
        </Campo>
        <Campo label="Medida">
          <select
            className={input}
            value={d.unidade_medida}
            onChange={(e) => set("unidade_medida", e.target.value)}
          >
            <option value="g">Gramas</option>
            <option value="un">Unidade</option>
            <option value="L">Litros</option>
          </select>
        </Campo>
        <Campo label="Perda ou ganho">
          <select className={input} value={d.tipo_rendimento} onChange={(e) => set("tipo_rendimento", e.target.value)}>
            <option value="nenhum">Sem perda ou ganho</option>
            <option value="perda">Perda percentual</option>
            <option value="ganho">Ganho por multiplicador</option>
          </select>
        </Campo>
        {d.tipo_rendimento === "perda" && <Campo label="Perda (%)">
          <input className={input} type="number" min="0" step="0.01" value={d.quebra_percentual} onChange={(e) => set("quebra_percentual", e.target.value)} />
        </Campo>}
        {d.tipo_rendimento === "ganho" && <Campo label="Ganho (×)">
          <input className={input} type="number" min="0.01" step="0.01" value={d.fator_rendimento} onChange={(e) => set("fator_rendimento", e.target.value)} />
        </Campo>}
        <Campo label="Último valor pago">
          <input
            className={input}
            type="number"
            step="0.01"
            value={d.ultimo_valor_pago}
            onChange={(e) => set("ultimo_valor_pago", e.target.value)}
          />
        </Campo>
        <Campo label={d.unidade_medida === "g" ? "Custo por kg" : d.unidade_medida === "L" ? "Custo por litro" : "Custo por unidade"}>
          <input
            className={input}
            type="number"
            step="0.01"
            value={d.unidade_medida === "g" ? d.custo_por_kg : d.custo_por_unidade}
            onChange={(e) =>
              set(d.unidade_medida === "g" ? "custo_por_kg" : "custo_por_unidade", e.target.value)
            }
          />
        </Campo>
        <Campo label="Observação">
          <input
            className={input}
            value={d.observacao}
            onChange={(e) => set("observacao", e.target.value)}
          />
        </Campo>
      </div>
      <div className="mt-5 rounded-2xl border border-[#dbe7dd] bg-[#f7fbf7] p-4">
        <p className="text-sm font-black text-[#173a2d]">Informação nutricional por 100 g</p>
        <p className="mb-3 text-xs text-[#62766b]">Preencha conforme a embalagem ou ficha do fornecedor. A marmita será calculada automaticamente pelas gramas da receita.</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {[["calorias_100g","KCAL"],["carboidratos_100g","Carboidratos (g)"],["proteinas_100g","Proteínas (g)"],["gorduras_totais_100g","Gorduras totais (g)"],["gorduras_saturadas_100g","Gorduras saturadas (g)"],["gorduras_trans_100g","Gorduras trans (g)"],["fibra_100g","Fibra (g)"],["sodio_mg_100g","Sódio (mg)"]].map(([campo,label]) => <Campo key={campo} label={label}><input className={input} type="number" min="0" step="0.01" value={d[campo]} onChange={(e) => set(campo, e.target.value)} /></Campo>)}
        </div>
        <div className="mt-4 flex flex-wrap gap-5 text-sm font-bold">
          <label className="flex items-center gap-2"><input type="checkbox" checked={d.contem_gluten} onChange={(e) => setD({ ...d, contem_gluten: e.target.checked })} />Contém glúten</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={d.contem_lactose} onChange={(e) => setD({ ...d, contem_lactose: e.target.checked })} />Contém lactose</label>
          <label className="flex items-center gap-2"><input type="checkbox" checked={d.alergenos_confirmados} onChange={(e) => setD({ ...d, alergenos_confirmados: e.target.checked })} />Restrições conferidas</label>
        </div>
      </div>
      <div className="mt-5">
        <Botao
          onClick={() => {
            if (!d.nome.trim()) return toast.error("Informe o nome.");
            salvar({
              ...d,
              rendimento_padrao: n(d.rendimento_padrao),
              tipo_rendimento: d.tipo_rendimento,
              quebra_percentual: d.tipo_rendimento === "perda" ? n(d.quebra_percentual) : 0,
              fator_rendimento: d.tipo_rendimento === "ganho" ? n(d.fator_rendimento) || 1 : 1,
              custo_por_kg: n(d.custo_por_kg),
              custo_por_unidade: n(d.custo_por_unidade),
              ultimo_valor_pago: d.ultimo_valor_pago === "" ? null : n(d.ultimo_valor_pago),
              calorias_100g: d.calorias_100g === "" ? null : n(d.calorias_100g),
              carboidratos_100g: d.carboidratos_100g === "" ? null : n(d.carboidratos_100g),
              proteinas_100g: d.proteinas_100g === "" ? null : n(d.proteinas_100g),
              gorduras_totais_100g: d.gorduras_totais_100g === "" ? null : n(d.gorduras_totais_100g),
              gorduras_saturadas_100g: d.gorduras_saturadas_100g === "" ? null : n(d.gorduras_saturadas_100g),
              gorduras_trans_100g: d.gorduras_trans_100g === "" ? null : n(d.gorduras_trans_100g),
              fibra_100g: d.fibra_100g === "" ? null : n(d.fibra_100g),
              sodio_mg_100g: d.sodio_mg_100g === "" ? null : n(d.sodio_mg_100g),
              contem_gluten: Boolean(d.contem_gluten),
              contem_lactose: Boolean(d.contem_lactose),
              alergenos_confirmados: Boolean(d.alergenos_confirmados),
            });
          }}
        >
          Salvar ingrediente
        </Botao>
      </div>
    </Janela>
  );
}
function PreparacaoModal({ item, ingredientes, preparacoes = [], linhasIniciais, fechar, salvar }: any) {
  const [d, setD] = useState<any>({
    nome: item?.nome || "",
    rendimento_final_g: String(item?.rendimento_final_g || ""),
    modo_preparo: item?.modo_preparo || "",
    observacao: item?.observacao || "",
  });
  const [linhas, setLinhas] = useState<any[]>(
    linhasIniciais.length
      ? linhasIniciais.map((x: any) => ({
          ingrediente_id: x.ingrediente_id || null,
          preparacao_componente_id: x.preparacao_componente_id || null,
          quantidade: n(x.quantidade),
          rendimento_quebra: n(x.rendimento_quebra || 1),
          quantidade_texto: x.quantidade_texto || "",
          quantidade_aproximada: x.quantidade_aproximada == null ? "" : String(x.quantidade_aproximada),
          unidade_aproximada: x.unidade_aproximada || "",
          aproximacao_observacao: x.aproximacao_observacao || "",
        }))
      : [{ ingrediente_id: null, preparacao_componente_id: null, quantidade: 0, rendimento_quebra: 1, quantidade_texto: "", quantidade_aproximada: "", unidade_aproximada: "", aproximacao_observacao: "" }],
  );
  const edit = (i: number, k: string, v: any) =>
    setLinhas(linhas.map((x, j) => (j === i ? { ...x, [k]: v } : x)));
  const valorComponente = (x: any) =>
    x.preparacao_componente_id ? "p:" + x.preparacao_componente_id : x.ingrediente_id ? "i:" + x.ingrediente_id : "";
  const selecionarComponente = (i: number, valor: string) => {
    const [tipo, id] = valor.split(":");
    setLinhas(linhas.map((x, j) => j === i ? {
      ...x,
      ingrediente_id: tipo === "i" ? id : null,
      preparacao_componente_id: tipo === "p" ? id : null,
    } : x));
  };
  const entradaPrincipal = Math.max(
    0,
    ...linhas
      .filter((x: any) => x.ingrediente_id && n(x.quantidade) > 0)
      .map((x: any) => n(x.quantidade)),
  );
  const saida = n(d.rendimento_final_g);
  const variacao = entradaPrincipal > 0 && saida > 0 ? ((saida / entradaPrincipal) - 1) * 100 : 0;
  const resumoRendimento = entradaPrincipal > 0 && saida > 0
    ? variacao < -0.05
      ? "Entrada principal " + entradaPrincipal.toLocaleString("pt-BR") + " g → saída " + saida.toLocaleString("pt-BR") + " g · perda " + Math.abs(variacao).toLocaleString("pt-BR",{maximumFractionDigits:1}) + "% neste preparo"
      : variacao > 0.05
        ? "Entrada principal " + entradaPrincipal.toLocaleString("pt-BR") + " g → saída " + saida.toLocaleString("pt-BR") + " g · ganho " + variacao.toLocaleString("pt-BR",{maximumFractionDigits:1}) + "% neste preparo"
        : "Entrada principal " + entradaPrincipal.toLocaleString("pt-BR") + " g → saída " + saida.toLocaleString("pt-BR") + " g · sem variação relevante"
    : "";

  return (
    <Janela titulo={item ? "Editar preparação" : "Nova preparação"} fechar={fechar}>
      <div className="grid gap-4 md:grid-cols-2">
        <Campo label="Nome">
          <input className={input} value={d.nome} onChange={(e) => setD({ ...d, nome: e.target.value })} />
        </Campo>
        <Campo label="Rendimento pronto de referência (g)">
          <input className={input} type="number" min="0" value={d.rendimento_final_g} onChange={(e) => setD({ ...d, rendimento_final_g: e.target.value })} />
        </Campo>
      </div>
      {resumoRendimento && (
        <div className="mt-3 rounded-xl border border-[#cfe1d3] bg-[#f5faf3] px-3 py-2 text-xs font-bold text-[#355445]">
          {resumoRendimento}
        </div>
      )}

      <p className="mb-2 mt-5 text-sm font-bold">Componentes da receita-base</p>
      <p className="mb-3 text-xs text-[#62766b]">
        O rendimento pertence ao preparo, não ao ingrediente. Assim a mesma Batata Inglesa pode perder peso na Batata Rústica e ganhar peso no Purê. Um preparo também pode usar outro preparo compartilhado, como Bolonhesa → Molho sugo.
      </p>

      {linhas.map((x, i) => {
        const prepComponente = preparacoes.find((p: any) => p.id === x.preparacao_componente_id);
        return (
          <div key={i} className="mb-2 rounded-xl bg-[#f4f7f4] p-3">
            <div className="grid gap-2 md:grid-cols-[minmax(250px,1fr)_110px_minmax(210px,1fr)_auto]">
              <select className={input} value={valorComponente(x)} onChange={(e) => selecionarComponente(i, e.target.value)}>
                <option value="">Ingrediente ou preparo</option>
                <optgroup label="Ingredientes">
                  {ingredientes.map((a: any) => <option key={"i:"+a.id} value={"i:"+a.id}>{a.nome}</option>)}
                </optgroup>
                <optgroup label="Preparações compartilhadas">
                  {preparacoes.filter((a: any) => a.id !== item?.id && a.ativo !== false).map((a: any) =>
                    <option key={"p:"+a.id} value={"p:"+a.id}>{a.nome}</option>
                  )}
                </optgroup>
              </select>
              <input className={input} type="number" min="0" step="0.001" value={x.quantidade || ""} placeholder="Qtd. exata" onChange={(e) => edit(i, "quantidade", n(e.target.value))} />
              <input className={input} value={x.quantidade_texto || ""} placeholder={prepComponente ? "Ex.: 530 g de Molho sugo pronto" : "Descrição da quantidade exata"} onChange={(e) => edit(i, "quantidade_texto", e.target.value)} />
              <button onClick={() => setLinhas(linhas.filter((_, j) => j !== i))} className="font-bold text-red-500">×</button>
            </div>
            <div className="mt-2 grid gap-2 md:grid-cols-[140px_minmax(190px,.7fr)_1fr]">
              <label className="text-[10px] font-black uppercase tracking-wide text-[#62766b]">
                Aproximadamente
                <input className={input+" mt-1"} type="number" min="0" step="0.01" value={x.quantidade_aproximada ?? ""} placeholder="Ex.: 1" onChange={(e)=>edit(i,"quantidade_aproximada",e.target.value)} />
              </label>
              <label className="text-[10px] font-black uppercase tracking-wide text-[#62766b]">
                Medida prática
                <input
                  className={input+" mt-1"}
                  list="medidas-aproximadas-cozinha"
                  value={x.unidade_aproximada || ""}
                  placeholder="maço, xícara, colher..."
                  onChange={(e)=>edit(i,"unidade_aproximada",e.target.value)}
                />
              </label>
              <label className="text-[10px] font-black uppercase tracking-wide text-[#62766b]">
                Observação da conversão
                <input className={input+" mt-1"} value={x.aproximacao_observacao || ""} placeholder="Ex.: 1 maço ≈ 250 g; ajustar ao fornecedor" onChange={(e)=>edit(i,"aproximacao_observacao",e.target.value)} />
              </label>
            </div>
            {prepComponente && (
              <p className="mt-2 text-[11px] font-bold text-[#087443]">
                PREPARO COMPARTILHADO · alterações em {prepComponente.nome} passam a valer aqui automaticamente.
              </p>
            )}
          </div>
        );
      })}

      <datalist id="medidas-aproximadas-cozinha">
        <option value="maço" />
        <option value="bandeja" />
        <option value="xícara" />
        <option value="xícaras" />
        <option value="colher de sopa" />
        <option value="colher de sopa rasa" />
        <option value="colher de chá" />
        <option value="unidade" />
        <option value="unidades" />
        <option value="folha" />
        <option value="folhas" />
        <option value="cabeça" />
        <option value="dente" />
        <option value="dentes" />
        <option value="lata" />
        <option value="pacote" />
      </datalist>
      <button
        onClick={() => setLinhas([...linhas, { ingrediente_id: null, preparacao_componente_id: null, quantidade: 0, rendimento_quebra: 1, quantidade_texto: "", quantidade_aproximada: "", unidade_aproximada: "", aproximacao_observacao: "" }])}
        className="mt-2 text-sm font-bold text-[#087443]"
      >
        + Adicionar componente
      </button>

      <div className="mt-4">
        <Campo label="Modo de preparo">
          <textarea className={input + " min-h-24"} value={d.modo_preparo} onChange={(e) => setD({ ...d, modo_preparo: e.target.value })} />
        </Campo>
      </div>
      <div className="mt-4">
        <Campo label="Observação">
          <textarea className={input + " min-h-20"} value={d.observacao} onChange={(e) => setD({ ...d, observacao: e.target.value })} />
        </Campo>
      </div>
      <div className="mt-5">
        <Botao
          onClick={() => {
            if (!d.nome || !n(d.rendimento_final_g)) return toast.error("Informe nome e rendimento pronto de referência.");
            if (linhas.some((x: any) => x.preparacao_componente_id === item?.id)) return toast.error("Uma preparação não pode usar ela mesma como componente.");
            salvar(
              { ...d, rendimento_final_g: n(d.rendimento_final_g) },
              linhas.map((linha:any)=>({
                ...linha,
                quantidade_aproximada: String(linha.quantidade_aproximada ?? "").trim() === "" ? null : n(linha.quantidade_aproximada),
                unidade_aproximada: String(linha.unidade_aproximada || "").trim() || null,
                aproximacao_observacao: String(linha.aproximacao_observacao || "").trim() || null,
              })),
            );
          }}
        >
          Salvar preparação
        </Botao>
      </div>
    </Janela>
  );
}
function ReceitaModal({ produto, receita, linhasIniciais, montagemInicial, ingredientes, preparacoes = [], embalagens = [], itensPreparacao, custoIng, custoPrep, salvarIngredienteFicha, fechar, salvar }: any) {
  const qc = useQueryClient();
  const [margemPercentual, setMargemPercentual] = useState(String(receita?.margem_custo_percentual ?? MARGEM_SEGURANCA_RECEITA));
  const [abaFicha, setAbaFicha] = useState<"ingredientes" | "montagem" | "preparacoes" | "custos">("ingredientes");
  const [custosInsumosEditados, setCustosInsumosEditados] = useState<Record<string,string>>({});
  const [salvandoInsumo, setSalvandoInsumo] = useState<string | null>(null);
  const tamanhosFicha = tamanhosDoProduto(produto);
  const colunasFicha = "grid-cols-[var(--colunas-tabela)]";
  const colunasMontagem = "grid-cols-[var(--colunas-tabela)]";
  const catalogoSync = { preparacoes, ingredientes, bases: itensPreparacao };
  const [inicialSync] = useState(() => {
    const originais = linhasIniciais.map((x:any) => ({...receitaVazia(), ...x}));
    return montagemInicial.length ? sincronizarMontagem(originais, montagemInicial, catalogoSync) : sincronizarIngredientes([], originais, [], catalogoSync);
  });
  const [linhas, setLinhasState] = useState<ReceitaLinha[]>(inicialSync.linhas as ReceitaLinha[]);
  const [montagem, setMontagemState] = useState<MontagemLinha[]>(inicialSync.montagem as MontagemLinha[]);
  const [pendenciasSync, setPendenciasSync] = useState<string[]>(inicialSync.pendencias);
  const aplicarSync = (resultado: ReturnType<typeof sincronizarMontagem>) => {
    setLinhasState(resultado.linhas as ReceitaLinha[]);
    setMontagemState(resultado.montagem as MontagemLinha[]);
    setPendenciasSync(resultado.pendencias);
  };
  const setLinhas = (valor: ReceitaLinha[] | ((atuais: ReceitaLinha[]) => ReceitaLinha[])) => {
    const novas = typeof valor === 'function' ? valor(linhas) : valor;
    aplicarSync(sincronizarIngredientes(linhas, novas, montagem, catalogoSync));
  };
  const setMontagem = (novas: MontagemLinha[]) => aplicarSync(sincronizarMontagem(linhas, novas, catalogoSync));
  const [percentuaisMontagemEditando, setPercentuaisMontagemEditando] = useState<Record<string,string>>({});
  const [selecionado, setSelecionado] = useState("");
  const [buscaComponente, setBuscaComponente] = useState("");
  const [ingredienteEditorAberto, setIngredienteEditorAberto] = useState(false);
  const [ingredienteEdicao, setIngredienteEdicao] = useState<any | null>(null);
  const [nomeNovoIngrediente, setNomeNovoIngrediente] = useState("");
  const nome = (x: ReceitaLinha) => x.preparacao_id ? (preparacoes.find((a:any) => a.id === x.preparacao_id)?.nome || "Preparação") : (ingredientes.find((a:any) => a.id === x.ingrediente_id)?.nome || "Ingrediente");
  const ingredienteDaLinha = (x: ReceitaLinha) => x.ingrediente_id ? ingredientes.find((a:any) => a.id === x.ingrediente_id) : null;
  const termoComponente = normalizarNomeIngrediente(buscaComponente);
  const ingredientesFiltrados = ingredientes.filter((x:any) => !termoComponente || normalizarNomeIngrediente(x.nome).includes(termoComponente));
  const preparacoesFiltradas = preparacoes.filter((x:any) => !termoComponente || normalizarNomeIngrediente(x.nome).includes(termoComponente));
  const ingredienteExato = buscaComponente.trim()
    ? ingredientes.find((x:any) => normalizarNomeIngrediente(x.nome) === normalizarNomeIngrediente(buscaComponente))
    : null;
  const editar = (i:number,k:string,v:any) => setLinhas(linhas.map((x,j) => j === i ? {...x,[k]:v}:x));
  const editarMontagem = (i:number,k:string,v:any) => setMontagem(montagem.map((x,j) => j === i ? {...x,[k]:v}:x));
  const addComponente = () => {
    if(!selecionado) return toast.error("Escolha um ingrediente ou preparação.");
    const [tipo,id] = selecionado.split(":");
    if(tipo === "p" && linhas.some(x => x.preparacao_id === id)) return toast.error("Essa preparação já está na ficha.");
    if(tipo === "i" && linhas.some(x => x.ingrediente_id === id)) return toast.error("Esse ingrediente já está na ficha.");
    setLinhas([...linhas,{...receitaVazia(),ingrediente_id:tipo === "i" ? id : null,preparacao_id:tipo === "p" ? id : null}]);
    setSelecionado("");
    setBuscaComponente("");
  };
  const abrirNovoIngrediente = () => {
    if (ingredienteExato) {
      setSelecionado(`i:${ingredienteExato.id}`);
      toast.info(`"${ingredienteExato.nome}" já está cadastrado. Selecionei o existente para você.`);
      return;
    }
    setIngredienteEdicao(null);
    setNomeNovoIngrediente(buscaComponente.trim());
    setIngredienteEditorAberto(true);
  };
  const abrirEditarIngrediente = (ingrediente: any) => {
    setIngredienteEdicao(ingrediente);
    setNomeNovoIngrediente("");
    setIngredienteEditorAberto(true);
  };
  const qCorreta = (g:number, item:any) => {
    if (item?.tipo_rendimento === "perda") {
      const perda = Math.min(99.999, Math.max(0, n(item.quebra_percentual))) / 100;
      return g / (1 - perda);
    }
    if (item?.tipo_rendimento === "ganho") return g / Math.max(0.000001, n(item.fator_rendimento || 1));
    return g;
  };
  const preparacoesCustoPorId = new Map<string,any>(preparacoes.map((p:any)=>[p.id,p]));
  const ingredientesCustoPorId = new Map<string,any>(ingredientes.map((i:any)=>[i.id,i]));
  const linhasCustoMontagem:ReceitaLinha[] = linhasCustoReceita(receita,linhas,montagem,preparacoes,itensPreparacao,ingredientes);
  const custoLinha = (x:ReceitaLinha,t:Tamanho) => custoLinhaReceita(x,t,preparacoesCustoPorId,itensPreparacao,ingredientesCustoPorId);
  const custoIngredientes=(t:Tamanho)=>linhasCustoMontagem.reduce((a,x)=>a+custoLinha(x,t),0);
  const etiquetaCusto = embalagens.find((x:any)=>x.categoria === "etiqueta" && x.ativo !== false);
  const embalagemDoTamanho=(t:Tamanho)=>{
    const categoria =
      produto?.tipo_produto === "sopa"
        ? "sopa"
        : produto?.tipo_produto === "complemento"
          ? "marmita_200"
          : `marmita_${t}`;
    return embalagens.find((x:any)=>x.categoria === categoria && x.ativo !== false);
  };
  const custoSomenteEmbalagem=(t:Tamanho)=>n(embalagemDoTamanho(t)?.custo_unitario);
  const custoSomenteEtiqueta=()=>n(etiquetaCusto?.custo_unitario);
  const custoEmbalagem=(t:Tamanho)=>custoSomenteEmbalagem(t)+custoSomenteEtiqueta();
  const custoBase=(t:Tamanho)=>custoIngredientes(t)+custoEmbalagem(t);
  const margemCusto=(t:Tamanho)=>custoComMargemReceita(custoBase(t), n(margemPercentual)).margem;
  const custo=(t:Tamanho)=>custoComMargemReceita(custoBase(t), n(margemPercentual)).total;
  const pendenciasCusto = [...new Set(linhasCustoMontagem.flatMap((linha) => {
    if (!tamanhosFicha.some((t)=>n(linha[campoGramasReceita(t.id) as keyof ReceitaLinha])>0)) return [];
    if (linha.preparacao_id) return calcularCustoPreparacao(linha.preparacao_id,
      preparacoesCustoPorId, itensPreparacao, ingredientesCustoPorId).pendencias;
    const ingrediente = ingredientes.find((i:any)=>i.id===linha.ingrediente_id);
    if (!ingrediente) return ["Ingrediente não cadastrado"];
    return !(custoIng(ingrediente)>0) && !/^água$/i.test(ingrediente.nome)
      ? [`${ingrediente.nome}: preço não cadastrado`] : [];
  }))];
  const custoInsumoExibido=(item:any)=>custosInsumosEditados[item?.id] ?? String(item?.custo_unitario ?? 0);
  const salvarCustoInsumo=async(item:any)=>{
    if(!item?.id) return;
    const novo = Math.max(0, n(custoInsumoExibido(item)));
    setSalvandoInsumo(item.id);
    const { error } = await supabase.from("cozinha_embalagens").update({
      custo_unitario: novo,
      updated_at: new Date().toISOString(),
    }).eq("id", item.id);
    setSalvandoInsumo(null);
    if(error) return toast.error(error.message);
    setCustosInsumosEditados((atual)=>{const proximo={...atual};delete proximo[item.id];return proximo;});
    await qc.invalidateQueries({queryKey:["coz-embalagens"]});
    toast.success(`${item.nome} atualizado. Custos e lucros foram recalculados.`);
  };
  const peso=(t:Tamanho)=>{
    const totalDaMontagem=montagem.reduce((a,x)=>a+n(x[`gramas_${t}` as keyof MontagemLinha]),0);
    return totalDaMontagem>0 ? totalDaMontagem : linhasCustoMontagem.reduce((a,x)=>a+n(x[campoGramasReceita(t) as keyof ReceitaLinha]),0);
  };
  const totalMontagem=(t:Tamanho)=>montagem.reduce((a,x)=>a+n(x[`gramas_${t}` as keyof MontagemLinha]),0);
  const alvoMontagem=(t:Tamanho)=>n(t);
  const diferencaMontagem=(t:Tamanho)=>alvoMontagem(t)-totalMontagem(t);
  const percentualMontagem=(gramas:unknown,t:Tamanho)=>{
    const alvo=alvoMontagem(t);
    return alvo>0 ? Math.max(0,n(gramas))/alvo*100 : 0;
  };
  const formatarPercentualMontagem=(gramas:unknown,t:Tamanho)=>
    `${percentualMontagem(gramas,t).toLocaleString("pt-BR",{maximumFractionDigits:1})}%`;
  const valorPercentualInput=(gramas:unknown,t:Tamanho)=>{
    const pct=percentualMontagem(gramas,t);
    return Number.isInteger(pct) ? String(pct) : pct.toFixed(1);
  };
  const chavePercentualMontagem=(x:MontagemLinha,i:number,t:Tamanho)=>`${x.id||i}:${t}`;
  const editarPercentualMontagem=(i:number,t:Tamanho,valor:string)=>{
    const x=montagem[i];
    if(!x) return;
    const chave=chavePercentualMontagem(x,i,t);
    setPercentuaisMontagemEditando(atual=>({...atual,[chave]:valor}));
    if(valor.trim()===""){
      editarMontagem(i,`gramas_${t}`,0);
      return;
    }
    const percentual=Number(valor.replace(",","."));
    if(!Number.isFinite(percentual) || percentual<0) return;
    const gramas=alvoMontagem(t)*(percentual/100);
    editarMontagem(i,`gramas_${t}`,Math.round(gramas*1000000)/1000000);
  };
  const finalizarEdicaoPercentual=(chave:string)=>{
    setPercentuaisMontagemEditando(atual=>{
      const proximo={...atual};
      delete proximo[chave];
      return proximo;
    });
  };
  const novaMontagem=()=>({nome:"",gramas_150:0,gramas_200:0,gramas_300:0,gramas_400:0,observacao:"",observacao_200:"",observacao_300:"",observacao_400:""});
  const idsPreparacoesFicha = Array.from(new Set([
    ...(Array.isArray(receita?.preparacoes) ? receita.preparacoes.map((p:any) => p?.id).filter(Boolean) : []),
    ...linhas.filter((x) => x.preparacao_id).map((x) => x.preparacao_id).filter(Boolean),
  ]));
  const preparacoesFicha = idsPreparacoesFicha.map((id) => preparacoes.find((p:any) => p.id === id)).filter(Boolean);
  const formatarGramas = (v: unknown) => arredondarProducao(v, "g").toLocaleString("pt-BR");
  const formatarQuantidadeCusto = (v: unknown, itemNome: unknown = "", unidade: "g" | "un" = "g") => {
    const qtd = Math.max(0, n(v));
    if (unidade === "un") return formatarQuantidadeProducao(qtd, "un", itemNome);
    return formatarQuantidadeProducao(qtd, "g", itemNome);
  };
  const insumosEmbalagemFicha = Array.from(
    new Map(
      tamanhosFicha
        .map((t:any) => {
          const item = embalagemDoTamanho(t.id);
          return item ? [item.id, { item, t }] : null;
        })
        .filter(Boolean) as Array<[string, { item:any; t:any }]>,
    ).values(),
  );
  return <Janela titulo={`Ficha técnica — ${produto.nome}`} fechar={fechar}>
    <div className="mb-6 grid gap-4 rounded-2xl bg-[#edf5e6] p-4 md:grid-cols-[180px_1fr]"><div className="h-32 overflow-hidden rounded-xl bg-white">{produto.imagem_url || produto.imagens?.[0] ? <img src={produto.imagem_url || produto.imagens?.[0]} alt="" className="size-full object-cover" />:<div className="grid size-full place-items-center text-[#087443]"><ChefHat /></div>}</div><div><p className="text-xs font-bold uppercase tracking-wide text-[#087443]">Monte a ficha técnica</p><h4 className="mt-1 text-xl font-black">{produto.nome}</h4><p className="mt-2 text-sm text-[#527164]">Ingredientes são a base de custo e produção. Em Montagem, registre somente o que entra pronto na embalagem.</p></div></div>
    <div className="mb-6 grid grid-cols-2 rounded-xl bg-[#e7eee8] p-1 sm:grid-cols-4">{[["ingredientes","1. Ingredientes"],["montagem","2. Montagem"],["preparacoes","3. Preparações"],["custos","4. Custos"]].map(([id,label])=><button key={id} type="button" onClick={()=>setAbaFicha(id as typeof abaFicha)} className={`rounded-lg px-2 py-2.5 text-sm font-bold ${abaFicha===id?"bg-white text-[#087443] shadow-sm":"text-[#62766b]"}`}>{label}</button>)}</div>
    {(abaFicha === "ingredientes" || abaFicha === "montagem") && <FichaSincronizacaoPreview anteriores={linhasIniciais} linhas={linhas} catalogo={catalogoSync} tamanhos={tamanhosFicha} pendencias={pendenciasSync}/>}
    {abaFicha==="ingredientes" && <section>
      <p className="text-xs font-bold uppercase tracking-wide text-[#087443]">1. Ingredientes da receita</p>
      <p className="mb-3 mt-1 text-sm text-[#62766b]">Selecione um ingrediente já cadastrado sempre que possível. Daqui você também pode editar custo, perda/ganho, unidade, nutrição e restrições; a alteração é global e vale para todas as fichas que usam o mesmo ingrediente.</p>
      {Array.isArray(receita?.preparacoes) && receita.preparacoes.length>0 && <div className="mb-4 rounded-xl border border-[#cfe1d3] bg-[#f5faf3] p-3"><p className="text-xs font-bold uppercase tracking-wide text-[#087443]">Preparações desta ficha</p><div className="mt-2 flex flex-wrap gap-2">{receita.preparacoes.map((p:any)=><span key={p.id || p.nome} className="rounded-full bg-white px-3 py-1.5 text-sm font-bold text-[#355445] shadow-sm">{p.nome}</span>)}</div><p className="mt-2 text-xs text-[#62766b]">As preparações ficam vinculadas à ficha e são escaladas proporcionalmente na produção.</p></div>}
      <div className="rounded-2xl border border-[#cfe1d3] bg-[#f8fbf8] p-3">
        <div className="grid gap-2 lg:grid-cols-[minmax(220px,.8fr)_minmax(280px,1fr)_auto]">
          <input
            className={input}
            value={buscaComponente}
            placeholder="Buscar ingrediente ou preparação..."
            onChange={(e)=>{setBuscaComponente(e.target.value);setSelecionado("");}}
          />
          <select className={input} value={selecionado} onChange={e=>setSelecionado(e.target.value)}>
            <option value="">Selecione um cadastro existente</option>
            {ingredientesFiltrados.length>0 && <optgroup label="Ingredientes">{ingredientesFiltrados.map((x:any)=><option key={`i:${x.id}`} value={`i:${x.id}`}>{x.nome}</option>)}</optgroup>}
            {preparacoesFiltradas.length>0 && <optgroup label="Preparações prontas">{preparacoesFiltradas.map((x:any)=><option key={`p:${x.id}`} value={`p:${x.id}`}>{x.nome}</option>)}</optgroup>}
          </select>
          <Botao onClick={addComponente}><Plus size={17}/>Adicionar</Botao>
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs text-[#62766b]">
            {ingredienteExato ? <><b>{ingredienteExato.nome}</b> já existe no cadastro.</> : buscaComponente.trim() ? "Não encontrou exatamente esse ingrediente? Cadastre somente se ele realmente ainda não existir." : "Digite parte do nome para localizar antes de criar um cadastro novo."}
          </p>
          <button type="button" onClick={abrirNovoIngrediente} className="text-sm font-bold text-[#087443]">
            {ingredienteExato ? `Usar "${ingredienteExato.nome}"` : "+ Criar ingrediente novo"}
          </button>
        </div>
      </div>
      {!linhas.length?<div className="mt-4"><Vazio texto="Nenhum ingrediente adicionado ainda."/></div>:<TabelaCabecalho titulo="Ingrediente" tamanhos={tamanhosFicha}>{linhas.map((x,i)=>{const ingrediente=ingredienteDaLinha(x);return <div key={i} className={`grid ${colunasFicha} items-center gap-2 border-t border-[#e2ebe3] bg-white px-3 py-3`}><div><div className="flex flex-wrap items-center gap-2"><b>{nome(x)}</b><span className="rounded-full bg-[#e8f3eb] px-2 py-0.5 text-[10px] font-bold text-[#087443]">{x.preparacao_id ? "PREPARAÇÃO" : "INGREDIENTE"}</span>{ingrediente&&<button type="button" onClick={()=>abrirEditarIngrediente(ingrediente)} className="inline-flex items-center gap-1 rounded-lg border border-[#bcd8c5] px-2 py-1 text-[11px] font-bold text-[#087443]"><Pencil size={12}/>Editar ingrediente</button>}</div>{ingrediente&&<p className="mt-1 text-[11px] text-[#62766b]">{ingrediente.unidade_medida==="un"
  ? `${valor(n(ingrediente.custo_por_unidade))}/un`
  : ingrediente.unidade_medida==="L"
    ? `${valor(n(ingrediente.custo_por_unidade))}/L`
    : `${valor(n(ingrediente.custo_por_kg))}/kg`} · {ingrediente.tipo_rendimento==="perda"?`Perda ${n(ingrediente.quebra_percentual)}%`:ingrediente.tipo_rendimento==="ganho"?`Ganho ×${n(ingrediente.fator_rendimento)}`:"Sem perda/ganho"}</p>}<input className="mt-1 w-full rounded border border-[#dbe7dd] px-2 py-1 text-xs" value={x.observacao||""} placeholder="Observação da ficha" onChange={e=>editar(i,"observacao",e.target.value)}/></div>{tamanhosFicha.map(t=>{const campo=campoGramasReceita(t.id);return <input key={t.id} className={input} type="number" min="0" value={n(x[campo as keyof ReceitaLinha])||""} placeholder="0 g" onChange={e=>editar(i,campo,n(e.target.value))}/>})}<button title="Retirar da ficha" onClick={()=>setLinhas(linhas.filter((_,j)=>j!==i))} className="p-2 text-red-600"><Trash2 size={17}/></button></div>})}</TabelaCabecalho>}
    </section>}
    {abaFicha==="montagem" && <section><p className="text-xs font-bold uppercase tracking-wide text-[#087443]">2. Lista de montagem</p><p className="mb-3 mt-1 text-sm text-[#62766b]">Cadastre somente os componentes prontos que entram na marmita: por exemplo, frango empanado, molho, arroz e brócolis. O total de cada tamanho é conferido automaticamente enquanto você digita.</p><Botao onClick={()=>setMontagem([...montagem,novaMontagem()])}><Plus size={17}/>Adicionar componente pronto</Botao>{!montagem.length?<div className="mt-4"><Vazio texto="Nenhum componente pronto cadastrado." /></div>:<div className="mt-4"><TabelaCabecalho titulo="Componente pronto" tamanhos={tamanhosFicha} larguraTamanho={132} larguraComponente={250}>{montagem.map((x,i)=><div key={x.id||i} className={`grid ${colunasMontagem} items-start gap-2 border-t border-[#e2ebe3] bg-white px-3 py-3`}><div><input className={input} value={x.nome} placeholder="Ex.: Frango empanado americano" onChange={e=>editarMontagem(i,"nome",e.target.value)}/><input className="mt-1 w-full rounded border border-[#dbe7dd] px-2 py-1 text-xs" value={x.observacao||""} placeholder="Observação geral do preparo" onChange={e=>editarMontagem(i,"observacao",e.target.value)}/></div>{tamanhosFicha.map(t=>{const campo=`gramas_${t.id}` as keyof MontagemLinha;const campoObservacao=`observacao_${t.id}` as keyof MontagemLinha;const gramas=n(x[campo]);const chave=chavePercentualMontagem(x,i,t.id);const percentualExibido=percentuaisMontagemEditando[chave]??valorPercentualInput(gramas,t.id);return <div key={t.id} className="grid min-w-0 gap-1"><div className="relative"><input className={input+" w-full min-w-0 pr-7 text-right font-bold text-[#173a2d]"} type="number" min="0" step="0.1" value={gramas||""} placeholder="0" onChange={e=>{finalizarEdicaoPercentual(chave);editarMontagem(i,`gramas_${t.id}`,n(e.target.value));}}/><span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-bold text-[#7a8b81]">g</span></div><label title="Você pode editar os gramas ou a porcentagem; um recalcula o outro automaticamente." className="flex w-full items-center justify-end rounded-lg bg-[#edf5e6] px-2 py-1.5 text-[#087443]"><span className="mr-auto text-[9px] font-bold uppercase text-[#527164]">%</span><input aria-label={`Percentual de ${x.nome||"componente"} na marmita de ${t.id} g`} className="w-[60px] bg-transparent text-right text-[11px] font-black text-[#087443] outline-none" type="number" min="0" step="0.1" value={percentualExibido} onFocus={()=>setPercentuaisMontagemEditando(atual=>({...atual,[chave]:valorPercentualInput(gramas,t.id)}))} onChange={e=>editarPercentualMontagem(i,t.id,e.target.value)} onBlur={()=>finalizarEdicaoPercentual(chave)}/><span className="pl-1 text-[11px] font-black">%</span></label>{String(t.id)!=="150"&&<input aria-label={`Observação de ${x.nome||"componente"} no tamanho ${t.id} g`} className="w-full rounded border border-[#dbe7dd] px-2 py-1 text-[11px]" value={String(x[campoObservacao]||"")} placeholder="Obs. deste tamanho" onChange={e=>editarMontagem(i,campoObservacao,e.target.value)}/>}</div>})}<button onClick={()=>setMontagem(montagem.filter((_,j)=>j!==i))} className="p-2 text-red-600"><Trash2 size={17}/></button></div>)}<div role="status" aria-live="polite" className={`grid ${colunasMontagem} items-stretch gap-2 border-t-2 border-[#bcd8c5] bg-[#f5faf3] px-3 py-3`}><div className="flex flex-col justify-center"><b className="text-sm text-[#173a2d]">TOTAL DA MONTAGEM</b><span className="text-[11px] text-[#62766b]">Conferência automática do peso final</span></div>{tamanhosFicha.map(t=>{const total=totalMontagem(t.id);const diferenca=diferencaMontagem(t.id);const completo=Math.abs(diferenca)<0.01;const faltando=diferenca>0.01;return <div key={t.id} className={`rounded-xl border px-3 py-2 text-center ${completo?"border-emerald-200 bg-emerald-50":faltando?"border-amber-200 bg-amber-50":"border-red-200 bg-red-50"}`}><p className="text-base font-black text-[#173a2d]">{formatarGramas(total)} g</p><p className={`mt-0.5 text-[11px] font-black ${completo?"text-emerald-700":faltando?"text-amber-700":"text-red-700"}`}>{completo?"Completo ✓":faltando?`Faltam ${formatarGramas(diferenca)} g`:`Excede ${formatarGramas(Math.abs(diferenca))} g`}</p><p className="text-[10px] text-[#62766b]">Meta: {formatarGramas(alvoMontagem(t.id))} g · {formatarPercentualMontagem(total,t.id)}</p></div>})}<div/></div></TabelaCabecalho></div>}</section>}
    {abaFicha==="preparacoes" && <section><p className="text-xs font-bold uppercase tracking-wide text-[#087443]">3. Preparações vinculadas</p><p className="mb-4 mt-1 text-sm text-[#62766b]">Cada preparação mostra sua receita-base, ingredientes e modo de preparo. Na produção, o lote é reduzido ou aumentado mantendo a mesma proporção.</p>{!preparacoesFicha.length?<Vazio texto="Nenhuma preparação vinculada a esta ficha."/>:<div className="grid gap-4">{preparacoesFicha.map((preparacao:any)=>{const itens=itensPreparacao.get(preparacao.id)||[];return <article key={preparacao.id} className="rounded-2xl border border-[#dbe7dd] bg-white p-4"><div className="flex flex-wrap items-start justify-between gap-2"><div><h3 className="font-black text-[#173a2d]">{preparacao.nome}</h3><p className="mt-1 text-sm text-[#62766b]">Receita-base proporcional conforme as quantidades abaixo.</p></div><span className="rounded-full bg-[#edf5e6] px-3 py-1 text-xs font-bold text-[#087443]">BASE PROPORCIONAL</span></div><div className="mt-4 grid gap-4 lg:grid-cols-2"><div className="rounded-xl bg-[#f4f8f4] p-3"><p className="text-xs font-bold uppercase tracking-wide text-[#527164]">Ingredientes</p>{!itens.length?<p className="mt-2 text-sm text-[#62766b]">Ingredientes não informados.</p>:<div className="mt-2 grid gap-2">{itens.map((item:any)=>{const ingrediente=ingredientes.find((x:any)=>x.id===item.ingrediente_id);return <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-white px-3 py-2 text-sm"><div className="flex items-center gap-2"><span>{ingrediente?.nome||"Ingrediente"}</span>{ingrediente&&<button type="button" onClick={()=>abrirEditarIngrediente(ingrediente)} className="inline-flex items-center gap-1 rounded-md border border-[#bcd8c5] px-2 py-1 text-[10px] font-bold text-[#087443]"><Pencil size={11}/>Editar</button>}</div><b>{item.quantidade_texto||`${formatarGramas(item.quantidade)} g`}</b></div>})}</div>}</div><div><p className="text-xs font-bold uppercase tracking-wide text-[#527164]">Modo de preparo</p><div className="mt-2 whitespace-pre-line rounded-xl border border-[#e2ebe3] bg-white p-3 text-sm leading-relaxed text-[#355445]">{preparacao.modo_preparo||"Modo de preparo não informado."}</div></div></div></article>})}</div>}</section>}
    {abaFicha==="custos" && <section>
      <div className="mb-5 rounded-2xl border border-[#dbe7dd] bg-white p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-wide text-[#087443]">Insumos fixos por unidade</p>
            <h4 className="mt-1 font-black text-[#173a2d]">Embalagem + etiqueta</h4>
            <p className="mt-1 text-xs text-[#62766b]">Estes valores são únicos no sistema. Ao editar aqui, o Cardápio Completo, custo e lucro de todos os pratos que usam o mesmo insumo são atualizados.</p>
          </div>
          <span className="rounded-full bg-[#edf5e6] px-3 py-1 text-xs font-bold text-[#087443]">FONTE ÚNICA</span>
        </div>
        <div className="mt-4 grid gap-3 lg:grid-cols-2">
          {etiquetaCusto ? <div className="rounded-xl border border-[#dbe7dd] bg-[#f8fbf8] p-3">
            <div className="mb-2 flex items-center justify-between gap-2"><div><b className="text-sm">{etiquetaCusto.nome}</b><p className="text-[11px] text-[#62766b]">Aplicada em cada unidade produzida</p></div><span className="text-xs font-bold text-[#087443]">{valor(n(etiquetaCusto.custo_unitario))}</span></div>
            <div className="flex gap-2"><input className={input} type="number" min="0" step="0.01" value={custoInsumoExibido(etiquetaCusto)} onChange={(e)=>setCustosInsumosEditados((a)=>({...a,[etiquetaCusto.id]:e.target.value}))}/><button type="button" onClick={()=>salvarCustoInsumo(etiquetaCusto)} disabled={salvandoInsumo===etiquetaCusto.id} className="rounded-lg bg-[#087443] px-3 py-2 text-xs font-bold text-white disabled:opacity-60">{salvandoInsumo===etiquetaCusto.id?"Salvando...":"Salvar"}</button></div>
          </div> : <div className="rounded-xl border border-dashed border-[#d6b66e] bg-[#fff9ea] p-3 text-sm text-[#765b1c]">Etiqueta ainda não cadastrada na aba Embalagens.</div>}
          {insumosEmbalagemFicha.map(({item,t}:any)=><div key={item.id} className="rounded-xl border border-[#dbe7dd] bg-[#f8fbf8] p-3">
            <div className="mb-2 flex items-center justify-between gap-2"><div><b className="text-sm">{item.nome}</b><p className="text-[11px] text-[#62766b]">{produto?.tipo_produto==="sopa"?"Usada nas sopas":"Aplicada ao tamanho "+t.label}</p></div><span className="text-xs font-bold text-[#087443]">{valor(n(item.custo_unitario))}</span></div>
            <div className="flex gap-2"><input className={input} type="number" min="0" step="0.01" value={custoInsumoExibido(item)} onChange={(e)=>setCustosInsumosEditados((a)=>({...a,[item.id]:e.target.value}))}/><button type="button" onClick={()=>salvarCustoInsumo(item)} disabled={salvandoInsumo===item.id} className="rounded-lg bg-[#087443] px-3 py-2 text-xs font-bold text-white disabled:opacity-60">{salvandoInsumo===item.id?"Salvando...":"Salvar"}</button></div>
          </div>)}
        </div>
      </div>
      <div className="mb-5 rounded-2xl bg-[#edf5e6] p-4">
        <p className="text-xs font-bold uppercase tracking-wide text-[#087443]">Resumo de custos</p>
        <label className="mt-3 flex items-center gap-3 text-sm font-bold text-[#355445]">Margem de segurança da receita<input aria-label="Margem de segurança da receita (%)" type="number" min="0" step="0.1" value={margemPercentual} onChange={(e)=>setMargemPercentual(e.target.value)} className="w-16 rounded-lg border border-[#cbd8ce] bg-white p-2 text-center" />%</label>
        <p className="mt-1 text-xs text-[#62766b]">Padrão de 10%, editável. Salve a ficha para manter a margem nos totais e no Cardápio Completo. Aplicada uma vez sobre ingredientes, embalagem e etiqueta. O custo das preparações usa os insumos da base divididos pelo rendimento pronto.</p>
        {pendenciasCusto.length>0&&<div role="status" className="mt-3 rounded-lg border border-[#cbd8ce] bg-white p-3 text-sm text-[#355445]"><b>Custo parcial — completar cadastro:</b><ul className="mt-1 list-inside list-disc">{pendenciasCusto.map((p)=><li key={p}>{p}</li>)}</ul></div>}
        <div className="mt-3 grid gap-2 sm:grid-cols-3">{tamanhosFicha.map(t=><div key={t.id} className="rounded-xl bg-white p-3">
          <p className="text-xs font-bold text-[#62766b]">{t.label}</p>
          <p className="mt-1 text-lg font-black text-[#087443]">{formatarGramas(peso(t.id))} g</p>
          <p className="text-sm font-bold text-[#355445]">{valor(custo(t.id))} de custo total</p>
          <div className="mt-2 space-y-1 text-xs text-[#62766b]">
            <p className="flex justify-between gap-3"><span>Ingredientes</span><b>{valor(custoIngredientes(t.id))}</b></p>
            <p className="flex justify-between gap-3"><span>Embalagem</span><b>{embalagemDoTamanho(t.id)?valor(custoSomenteEmbalagem(t.id)):"—"}</b></p>
            <p className="flex justify-between gap-3"><span>Etiqueta</span><b>{etiquetaCusto?valor(custoSomenteEtiqueta()):"—"}</b></p>
            <p className="flex justify-between gap-3"><span>Subtotal</span><b>{valor(custoBase(t.id))}</b></p>
            <p className="flex justify-between gap-3"><span>Margem de segurança ({margemPercentual || 0}%)</span><b>{valor(margemCusto(t.id))}</b></p>
            <p className="flex justify-between gap-3 border-t border-[#dbe7dd] pt-1 font-black text-[#355445]"><span>Total</span><span>{valor(custo(t.id))}</span></p>
          </div>
        </div>)}</div>
      </div>
      {!linhasCustoMontagem.length?<Vazio texto="Adicione ingredientes ou preparações para ver os custos."/>:<TabelaCustos linhas={linhasCustoMontagem} ingredientes={ingredientes} nome={nome} custoLinha={custoLinha} custoPrep={custoPrep} tamanhos={tamanhosFicha}/>}
    </section>}
    <div className="mt-5"><Botao disabled={pendenciasSync.length > 0} onClick={()=>{const final=sincronizarMontagem(linhas,montagem,catalogoSync);if(final.pendencias.length)return toast.error(final.pendencias.join(" "));salvar(final.linhas,final.montagem,n(margemPercentual));}}>Salvar ficha técnica</Botao></div>
    {ingredienteEditorAberto && <IngredienteModal
      item={ingredienteEdicao}
      nomeInicial={nomeNovoIngrediente}
      fechar={()=>{setIngredienteEditorAberto(false);setIngredienteEdicao(null);setNomeNovoIngrediente("");}}
      salvar={async (dados:any)=>{
        const resultado = await salvarIngredienteFicha(ingredienteEdicao, dados);
        if (!resultado?.data) return;
        const salvo = resultado.data;
        if (!ingredienteEdicao?.id && !linhas.some((linha)=>linha.ingrediente_id===salvo.id)) {
          setLinhas((atuais)=>[...atuais,{...receitaVazia(),ingrediente_id:salvo.id}]);
        }
        setIngredienteEditorAberto(false);
        setIngredienteEdicao(null);
        setNomeNovoIngrediente("");
        setBuscaComponente("");
        setSelecionado("");
      }}
    />}
  </Janela>;
}
function TabelaCabecalho({titulo,children,tamanhos=TAMANHOS_RECEITA,larguraTamanho=120,larguraComponente=300}:any){
  const grid = `minmax(${larguraComponente}px,1fr) ${tamanhos.map(() => `${larguraTamanho}px`).join(" ")} 42px`;
  const minWidth = Math.max(480, larguraComponente + (tamanhos.length * larguraTamanho) + 42 + (tamanhos.length + 1) * 8 + 24);
  return <div className="mt-4 overflow-x-auto rounded-2xl border border-[#dbe7dd]"><div style={{minWidth, "--colunas-tabela":grid} as CSSProperties}><div className="grid gap-2 bg-[#edf5e6] px-3 py-3 text-xs font-bold uppercase tracking-wide text-[#527164]" style={{gridTemplateColumns:grid}}><span>{titulo}</span>{tamanhos.map((t:any)=><span key={t.id} className="text-center">{t.label}</span>)}<span/></div>{children}</div></div>
}
function TabelaCustos({linhas,ingredientes,nome,custoLinha,custoPrep,formatarGramas,tamanhos=TAMANHOS_RECEITA}:any){
  const grid = `minmax(220px,1fr) 100px ${tamanhos.map(() => "125px").join(" ")}`;
  const visiveis = linhas.filter((x:any)=>tamanhos.some((t:any)=>n(x[campoGramasReceita(t.id)]) > 0));
  return <div className="overflow-x-auto rounded-2xl border border-[#dbe7dd]"><div className="min-w-[520px]"><div className="grid gap-2 bg-[#edf5e6] px-3 py-3 text-xs font-bold uppercase tracking-wide text-[#527164]" style={{gridTemplateColumns:grid}}><span>Componente</span><span>Custo base</span>{tamanhos.map((t:any)=><span key={t.id}>{t.label}</span>)}</div>{visiveis.map((x:any,i:number)=>{const item=ingredientes.find((a:any)=>a.id===x.ingrediente_id);const custoKg=x.preparacao_id
  ? valor(n(custoPrep(x.preparacao_id))*1000)+"/kg pronto"
  : item
    ? item.unidade_medida==="un"
      ? valor(n(item.custo_por_unidade))+"/un"
      : item.unidade_medida==="L"
        ? valor(n(item.custo_por_unidade))+"/L"
        : valor(n(item.custo_por_kg))+"/kg"
    : "—";return <div key={i} className="grid gap-2 border-t border-[#e2ebe3] bg-white px-3 py-3 text-sm" style={{gridTemplateColumns:grid}}><b>{nome(x)}</b><span>{custoKg}</span>{tamanhos.map((t:any)=><span key={t.id}>{formatarQuantidadeProducao(x[campoGramasReceita(t.id)], item?.unidade_medida === "un" ? "un" : item?.unidade_medida === "L" ? "L" : "g", item?.nome || nome(x))} · <b>{valor(custoLinha(x,t.id))}</b></span>)}</div>})}</div></div>
}
