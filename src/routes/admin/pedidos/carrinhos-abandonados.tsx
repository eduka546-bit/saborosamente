import { useBlackFridayActive } from "@/lib/black-friday";
import { getAdminProducts } from "@/lib/products.functions";
import { usePrecosMarmita } from "@/lib/use-precos-marmita";
import { repriceOpenCart } from "@/lib/abandoned-cart-pricing";
import { gerarPngCarrinhoCliente, prepararImagemCarrinho } from "@/lib/carrinho-imagem-cliente";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import {
  ShoppingCart,
  Loader2,
  Search,
  MessageCircle,
  TrendingUp,
  DollarSign,
  RefreshCw,
  CheckCircle2,
  Eye,
  FilePenLine,
  ArrowLeft,
  X,
  ImageDown,
  Download,
  Share2,
} from "lucide-react";
import { useState, useMemo, useEffect } from "react";
import { createPortal } from "react-dom";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { toast } from "sonner";
import { format, formatDistanceToNow } from "date-fns";
import { ptBR } from "date-fns/locale";

export const Route = createFileRoute("/admin/pedidos/carrinhos-abandonados")({
  component: AdminCarrinhosAbandonadosPage,
});

const STATUS_COLORS: Record<string, string> = {
  em_andamento: "bg-blue-100 text-blue-700",
  esvaziado: "bg-gray-100 text-gray-600",
  abandonado: "bg-red-100 text-red-700",
  recuperado: "bg-yellow-100 text-yellow-700",
  convertido: "bg-green-100 text-green-700",
};

const STATUS_LABELS: Record<string,string> = { em_andamento: "Em andamento", abandonado: "Abandonado", recuperado: "Recuperado", convertido: "Convertido", esvaziado: "Esvaziado" };

const itemQuantidade = (item: any) => Math.max(1, Number(item.quantity ?? item.quantidade ?? 1) || 1);
const itemTamanho = (item: any) => String(item.weight ?? item.tamanho ?? item.gramatura ?? item.peso ?? "").trim();
const itemSubtotal = (item: any) => Number(item.subtotal ?? item.total ?? 0) || 0;
const itemPrecoUnitario = (item: any) => {
  const quantidade = itemQuantidade(item);
  const subtotal = itemSubtotal(item);
  return subtotal > 0 ? subtotal / quantidade : Number(item.preco ?? item.preco_unitario ?? 0) || 0;
};
const moeda = (valor: unknown) => Number(valor || 0).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

function ItemsPreview({ itens }: { itens: any[] }) {
  return (
    <div className="space-y-1 text-xs text-gray-600">
      {itens.slice(0, 3).map((item: any, i: number) => (
        <div key={i} className="flex items-center gap-2">
          {item.imagem && (
            <img
              src={item.imagem}
              className="h-6 w-6 rounded object-cover border shrink-0"
              alt=""
            />
          )}
          <span className="truncate max-w-[160px]">{item.nome ?? item.productId}</span>
          <span className="text-gray-400 shrink-0">×{item.quantity}</span>
        </div>
      ))}
      {itens.length > 3 && <p className="text-gray-400">+{itens.length - 3} mais</p>}
    </div>
  );
}

function AdminCarrinhosAbandonadosPage() {
  const queryClient = useQueryClient();
  const [search, setSearch] = useState("");
  const [filterStatus, setFilterStatus] = useState("todos");
  const [selectedSnapshot, setSelectedCarrinho] = useState<any>(null);
  const [gerandoImagem, setGerandoImagem] = useState(false);
  const [imagemCliente, setImagemCliente] = useState<{url: string; blob: Blob; id: string} | null>(null);
  useEffect(() => {
    return () => { if (imagemCliente?.url) URL.revokeObjectURL(imagemCliente.url); };
  }, [imagemCliente?.url]);
  const bfActive = useBlackFridayActive();
  const tabelaPrecos = usePrecosMarmita();
  const { data: catalog = [] } = useQuery({queryKey:["abandoned-cart-price-catalog"],queryFn:getAdminProducts,staleTime:60_000});
  const {data: priceSettings} = useQuery({queryKey:["site-settings-precos"],queryFn:async()=>{const {data}=await supabase.from("site_settings").select("parametros_loja").maybeSingle();return data;},staleTime:300_000});
  const priceExtras = (priceSettings as any)?.parametros_loja?.acrescimos;
  const priceCart = (c:any) => repriceOpenCart(c,catalog,tabelaPrecos,bfActive,priceExtras);
  const selectedCarrinho = selectedSnapshot ? priceCart(selectedSnapshot) : null;
  useEffect(() => {
    if (!selectedCarrinho) return;
    const fecharEsc = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setImagemCliente(null);
        setSelectedCarrinho(null);
      }
    };
    document.addEventListener("keydown", fecharEsc);
    return () => document.removeEventListener("keydown", fecharEsc);
  }, [selectedCarrinho]);

  const { data = [], isLoading, isError, error: loadError, refetch } = useQuery({
    queryKey: ["carrinhos-abandonados-admin"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("carrinhos_abandonados")
        .select("*")
        .order("updated_at", { ascending: false })
        .order("created_at", { ascending: false });
      if (error) throw error;
      return Array.isArray(data) ? data : [];
    },
    refetchInterval: 30_000, // atualiza a cada 30s
  });

  const markRecuperadoMutation = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase
        .from("carrinhos_abandonados")
        .update({ status: "recuperado" })
        .eq("id", id);
      if (error) throw error;
      return id;
    },
    onSuccess: (id) => {
      queryClient.setQueryData<any[]>(["carrinhos-abandonados-admin"], (current) =>
        current?.map((c) => c.id === id ? { ...c, status: "recuperado" } : c) ?? current,
      );
      setSelectedCarrinho((current: any) =>
        current?.id === id ? { ...current, status: "recuperado" } : current,
      );
      queryClient.invalidateQueries({ queryKey: ["carrinhos-abandonados-admin"] });
      toast.success("Marcado como recuperado. Agora você pode lançar o pedido manualmente.");
    },
  });

  // Cada sessão pode salvar mais de um snapshot. Exibimos somente o mais recente
  // para que um mesmo carrinho não apareça várias vezes nem infle os indicadores.
  const carrinhosUnicos = useMemo(() => {
    const porSessao = new Map<string, any>();
    for (const carrinho of data) {
      const chave = String(carrinho.session_id || carrinho.id);
      const atual = porSessao.get(chave);
      const instante = new Date(carrinho.updated_at ?? carrinho.created_at ?? 0).getTime();
      const instanteAtual = atual
        ? new Date(atual.updated_at ?? atual.created_at ?? 0).getTime()
        : Number.NEGATIVE_INFINITY;
      if (!atual || instante > instanteAtual) porSessao.set(chave, carrinho);
    }
    return [...porSessao.values()].map(priceCart).sort(
      (a, b) => new Date(b.updated_at ?? b.created_at).getTime() - new Date(a.updated_at ?? a.created_at).getTime(),
    );
  }, [data,catalog,tabelaPrecos,bfActive,priceExtras]);

  const filtered = useMemo(
    () =>
      carrinhosUnicos.filter((c: any) => {
        const matchStatus = filterStatus === "todos" || c.status === filterStatus;
        const matchSearch =
          !search ||
          c.nome?.toLowerCase().includes(search.toLowerCase()) ||
          c.telefone?.includes(search) ||
          c.email?.toLowerCase().includes(search.toLowerCase());
        return matchStatus && matchSearch;
      }),
    [carrinhosUnicos, search, filterStatus],
  );

  // Estatísticas
  const stats = useMemo(() => {
    const total = carrinhosUnicos.length;
    const emAndamento = carrinhosUnicos.filter((c: any) => c.status === "em_andamento").length;
    const abandonados = carrinhosUnicos.filter((c: any) => c.status === "abandonado").length;
    const convertidos = carrinhosUnicos.filter((c: any) => c.status === "convertido").length;
    const valorPerdido = carrinhosUnicos
      .filter((c: any) => c.status === "abandonado")
      .reduce((s: number, c: any) => s + (c.valor_total ?? 0), 0);
    const taxaConversao = total > 0 ? ((convertidos / total) * 100).toFixed(1) : "0";
    return { total, emAndamento, abandonados, convertidos, valorPerdido, taxaConversao };
  }, [carrinhosUnicos]);

  const prepararPrintCarrinho = async () => {
    if (!selectedCarrinho || gerandoImagem) return;
    setGerandoImagem(true);
    try {
      // Gera uma imagem de altura variável com todos os itens, sem capturar
      // a área rolável do celular nem expor consentimento ou status internos.
      const resumo = prepararImagemCarrinho(selectedCarrinho, catalog);
      const blob = await gerarPngCarrinhoCliente(resumo);
      const url = URL.createObjectURL(blob);
      setImagemCliente({url, blob, id: resumo.identificador});
    } catch (erro: any) {
      toast.error(erro?.message ?? "Não foi possível gerar a imagem do carrinho.");
    } finally {
      setGerandoImagem(false);
    }
  };

  const baixarImagemCarrinho = () => {
    if (!imagemCliente) return;
    const a = document.createElement("a");
    a.href = imagemCliente.url;
    a.download = `saborosamente-carrinho-${imagemCliente.id || "cliente"}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    toast.success("Imagem completa preparada para salvar.");
  };

  const compartilharImagemCarrinho = async () => {
    if (!imagemCliente) return;
    const nome = `saborosamente-carrinho-${imagemCliente.id || "cliente"}.png`;
    const arquivo = new File([imagemCliente.blob], nome, {type: "image/png"});
    if (!navigator.share || !navigator.canShare?.({files: [arquivo]})) {
      baixarImagemCarrinho();
      return;
    }
    try {
      await navigator.share({files: [arquivo], title: "Carrinho SaborosaMente"});
    } catch (erro: any) {
      // Cancelamento é uma escolha da pessoa, não é erro ou autorização
      // para baixar sem que ela peça.
      if (erro?.name !== "AbortError") baixarImagemCarrinho();
    }
  };

  const buildWhatsAppUrl = (carrinho: any) => {
    const phone = carrinho.telefone?.replace(/\D/g, "");
    if (!phone) return null;
    const itens = (carrinho.itens as any[])
      .map((i: any) => `• ${itemQuantidade(i)}× ${i.nome ?? i.productId}${itemTamanho(i) ? ` — ${itemTamanho(i)}` : ""}`)
      .join("\n");
    const coupon = !bfActive && carrinho.cupom_oferta
      ? `\n\n🎟️ Use o cupom *${carrinho.cupom_oferta}* para garantir seu desconto!`
      : "";
    const msg = encodeURIComponent(
      `Olá${carrinho.nome ? `, ${carrinho.nome}` : ""}! 👋\n\nVimos que você deixou itens no carrinho da Saborosamente:\n\n${itens}\n\n💰 Total: R$ ${Number(carrinho.valor_total).toFixed(2)}${coupon}\n\nPosso te ajudar a finalizar o pedido? 😊`,
    );
    return `https://wa.me/55${phone}?text=${msg}`;
  };

  return (
    <div className="mx-auto w-full min-w-0 max-w-[1600px] overflow-x-clip p-3 sm:p-4 md:p-6">
      {/* Navegação sempre visível, mesmo ao deslizar a tabela no celular. */}
      <nav
        aria-label="Voltar da tela de carrinhos abandonados"
        className="sticky top-0 z-40 -mx-3 mb-4 flex items-center justify-between gap-2 border-b border-gray-200 bg-gray-50/95 px-3 py-2 shadow-sm backdrop-blur sm:-mx-4 sm:px-4 md:-mx-6 md:px-6"
      >
        <Link
          to="/admin/pedidos"
          className="inline-flex min-h-11 min-w-0 items-center gap-2 rounded-lg px-2 text-sm font-semibold text-[#075d3a] hover:bg-green-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#075d3a]"
          aria-label="Voltar aos pedidos"
        >
          <ArrowLeft className="size-5 shrink-0" aria-hidden="true" />
          <span>Voltar aos pedidos</span>
        </Link>
        <Link
          to="/admin/pedidos"
          aria-label="Fechar carrinhos abandonados e voltar aos pedidos"
          title="Fechar carrinhos abandonados"
          className="grid size-11 shrink-0 place-items-center rounded-full border border-gray-200 bg-white text-[#075d3a] shadow-sm transition-colors hover:bg-green-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#075d3a]"
        >
          <X className="size-6" aria-hidden="true" />
        </Link>
      </nav>
      <div className="mb-8">
        <h1 className="text-2xl font-bold text-[#5850ec]">Carrinhos Abandonados</h1>
        <p className="text-gray-500 text-sm mt-1">
          Carrinhos salvos em segundos e classificados como abandonados após 10 minutos sem atividade. Contato via WhatsApp só com autorização.
        </p>
        <a href="/admin/pedidos/leads"
          className="inline-flex mt-3 items-center gap-2 rounded-lg border border-green-200 bg-green-50 px-4 py-2 text-sm font-semibold text-green-800 hover:bg-green-100">
          Ver leads do sorteio e vínculos com carrinhos
        </a>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-4 mb-6">
        <div className="bg-white rounded-xl border p-4">
          <div className="flex items-center gap-2 mb-1">
            <ShoppingCart size={16} className="text-gray-400" />
            <p className="text-xs font-bold uppercase text-gray-400">Total</p>
          </div>
          <p className="text-2xl font-black text-gray-900">{stats.total}</p>
        </div>
        <div className="bg-white rounded-xl border p-4 border-blue-100">
          <div className="flex items-center gap-2 mb-1">
            <RefreshCw size={16} className="text-blue-400" />
            <p className="text-xs font-bold uppercase text-blue-500">Em andamento</p>
          </div>
          <p className="text-2xl font-black text-blue-600">{stats.emAndamento}</p>
        </div>
        <div className="bg-white rounded-xl border p-4 border-red-100">
          <div className="flex items-center gap-2 mb-1">
            <X size={16} className="text-red-400" />
            <p className="text-xs font-bold uppercase text-red-400">Abandonados</p>
          </div>
          <p className="text-2xl font-black text-red-500">{stats.abandonados}</p>
        </div>
        <div className="bg-white rounded-xl border p-4 border-green-100">
          <div className="flex items-center gap-2 mb-1">
            <CheckCircle2 size={16} className="text-green-500" />
            <p className="text-xs font-bold uppercase text-green-500">Convertidos</p>
          </div>
          <p className="text-2xl font-black text-green-600">{stats.convertidos}</p>
          <p className="text-xs text-green-400">{stats.taxaConversao}% taxa</p>
        </div>
        <div className="bg-white rounded-xl border p-4 border-orange-100">
          <div className="flex items-center gap-2 mb-1">
            <DollarSign size={16} className="text-orange-400" />
            <p className="text-xs font-bold uppercase text-orange-400">Valor perdido</p>
          </div>
          <p className="text-2xl font-black text-orange-500">
            R$ {stats.valorPerdido.toFixed(2).replace(".", ",")}
          </p>
        </div>
      </div>

      {/* Filtros */}
      <div className="mb-6 flex min-w-0 flex-wrap gap-3 rounded-xl border bg-white p-3 sm:p-4">
        <div className="relative flex-1 min-w-[200px]">
          <Search
            className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
            size={16}
          />
          <Input
            placeholder="Buscar por nome, telefone ou e-mail..."
            className="pl-9"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <div
          className="flex w-full min-w-0 flex-nowrap gap-2 overflow-x-auto overscroll-x-contain pb-1 touch-pan-x md:w-auto"
          role="group"
          aria-label="Filtrar carrinhos por status"
        >
          {["todos", "em_andamento", "abandonado", "recuperado", "convertido", "esvaziado"].map((s) => (
            <button
              key={s}
              onClick={() => setFilterStatus(s)}
              className={`shrink-0 whitespace-nowrap px-3 py-1.5 rounded-lg text-xs font-bold capitalize transition-all border ${
                filterStatus === s
                  ? "bg-[#5850ec] text-white border-[#5850ec]"
                  : "border-gray-200 text-gray-500 hover:border-[#5850ec]"
              }`}
            >
              {s === "todos" ? "Todos" : (STATUS_LABELS[s] ?? s)}
            </button>
          ))}
        </div>
        <Button
          variant="outline"
          size="sm"
          className="gap-2"
          onClick={() =>
            queryClient.invalidateQueries({ queryKey: ["carrinhos-abandonados-admin"] })
          }
        >
          <RefreshCw size={14} /> Atualizar
        </Button>
      </div>

      {isError && (
        <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <span>Não foi possível carregar os carrinhos. {loadError instanceof Error ? loadError.message : "Verifique sua conexão ou suas permissões."}</span>
          <Button type="button" variant="outline" onClick={() => void refetch()}>Tentar novamente</Button>
        </div>
      )}
      {isLoading ? (
        <div className="flex justify-center py-20">
          <Loader2 className="animate-spin text-[#5850ec]" size={32} />
        </div>
      ) : isError ? null : filtered.length === 0 ? (
        <div className="bg-white rounded-2xl border border-dashed p-20 text-center">
          <ShoppingCart size={48} className="mx-auto text-gray-200 mb-4" />
          <p className="text-gray-400 font-medium">Nenhum carrinho encontrado.</p>
        </div>
      ) : (
        <section className="min-w-0 rounded-xl border bg-white" aria-label="Tabela de carrinhos abandonados">
          <p className="flex items-center gap-2 border-b px-3 py-2 text-xs font-medium text-gray-500 md:hidden" aria-hidden="true">
            <span className="text-base">↔</span> Deslize a tabela para os lados para ver todas as colunas
          </p>
          <div
            className="max-h-[62dvh] w-full min-w-0 max-w-full overflow-x-auto overflow-y-auto overscroll-contain touch-pan-x touch-pan-y [-webkit-overflow-scrolling:touch]"
            role="region"
            aria-label="Carrinhos abandonados: deslize horizontalmente para consultar todas as colunas"
            tabIndex={0}
          >
            <table className="w-max min-w-[1040px] text-left text-sm lg:w-full">
            <thead className="sticky top-0 z-10 bg-gray-50 border-b text-xs font-bold uppercase tracking-wider text-gray-400">
              <tr>
                <th className="px-6 py-4">Cliente</th>
                <th className="px-6 py-4">Itens</th>
                <th className="px-6 py-4">Valor</th>
                <th className="px-6 py-4">Cupom</th>
                <th className="px-6 py-4">Status</th>
                <th className="px-6 py-4">Última atividade</th>
                <th className="px-6 py-4 text-center">Ações</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {filtered.map((c: any) => {
                const waUrl = c.recuperacao_whatsapp_consentimento && c.status === "abandonado"
                  ? buildWhatsAppUrl(c)
                  : null;
                return (
                  <tr key={c.id} className="hover:bg-gray-50 transition-colors">
                    <td className="px-6 py-4">
                      <p className="font-bold text-gray-900">{c.nome ?? "Anônimo"}</p>
                      {c.telefone && <p className="text-xs text-gray-400">{c.telefone}</p>}
                      {c.email && <p className="text-xs text-gray-400">{c.email}</p>}
                      {c.recuperacao_whatsapp_consentimento ? (
                        <p className="mt-1 text-[10px] font-bold uppercase tracking-wide text-green-600">
                          WhatsApp autorizado
                        </p>
                      ) : (
                        <p className="mt-1 text-[10px] font-bold uppercase tracking-wide text-gray-400">
                          Sem consentimento de recuperação
                        </p>
                      )}
                    </td>
                    <td className="px-6 py-4">
                      {Array.isArray(c.itens) && c.itens.length > 0 ? (
                        <ItemsPreview itens={c.itens} />
                      ) : (
                        <span className="text-gray-400">—</span>
                      )}
                    </td>
                    <td className="px-6 py-4 font-bold text-green-600">
                      R$ {Number(c.valor_total).toFixed(2).replace(".", ",")}
                    </td>
                    <td className="px-6 py-4">
                      {!bfActive && c.cupom_oferta ? (
                        <span className="text-xs font-black tracking-widest text-[#5850ec] bg-[#5850ec]/10 px-2 py-1 rounded-lg">
                          {c.cupom_oferta}
                        </span>
                      ) : (
                        <span className="text-gray-300">—</span>
                      )}
                    </td>
                    <td className="px-6 py-4">
                      <span
                        className={`text-[10px] font-bold px-2 py-1 rounded-full ${STATUS_COLORS[c.status] ?? "bg-gray-100 text-gray-500"}`}
                      >
                        {STATUS_LABELS[c.status] ?? c.status}
                      </span>
                    </td>
                    <td className="px-6 py-4 text-gray-400 text-xs">
                      {formatDistanceToNow(new Date(c.updated_at ?? c.created_at), {
                        locale: ptBR,
                        addSuffix: true,
                      })}
                    </td>
                    <td className="px-6 py-4">
                      <div className="flex items-center gap-2 justify-center">
                        <Button
                          variant="ghost"
                          size="icon"
                          className="h-8 w-8 text-gray-400 hover:text-[#5850ec]"
                          title="Ver detalhes"
                          onClick={() => { setImagemCliente(null); setSelectedCarrinho(data.find((raw:any)=>raw.id===c.id) ?? c); }}
                        >
                          <Eye size={15} />
                        </Button>
                        {c.status === "recuperado" && (
                          <Button asChild size="sm" className="h-8 bg-[#075d3a] px-3 text-white hover:bg-[#064c30]" title="Lançar pedido manual com este carrinho">
                            <Link to="/admin/pedidos/whatsapp" search={{ carrinho: c.id } as any}>
                              <FilePenLine size={14} />
                              Lançar pedido
                            </Link>
                          </Button>
                        )}
                        {waUrl && (
                          <a href={waUrl} target="_blank" rel="noopener noreferrer">
                            <Button
                              size="icon"
                              className="h-8 w-8 bg-green-500 hover:bg-green-600 text-white"
                              title="Enviar mensagem no WhatsApp"
                              onClick={() => {
                                if (c.status === "abandonado") {
                                  markRecuperadoMutation.mutate(c.id);
                                }
                              }}
                            >
                              <MessageCircle size={15} />
                            </Button>
                          </a>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Detalhes administrativos compactos; os 20+ itens completos vão no PNG. */}
      {selectedCarrinho && typeof document !== "undefined" && createPortal(
        <div
          role="presentation"
          className="fixed inset-0 z-[100010] flex items-stretch justify-end bg-black/55"
          onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedCarrinho(null); }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="carrinho-detalhes-titulo"
            className="flex h-[100dvh] min-h-0 w-full max-w-xl flex-col bg-white shadow-2xl animate-in slide-in-from-right duration-300"
          >
            <div className="z-30 flex min-h-14 shrink-0 items-center justify-between gap-2 border-b border-gray-200 bg-white px-3 py-2 pt-[max(8px,env(safe-area-inset-top))] sm:px-5">
              <div className="min-w-0">
                <h2 id="carrinho-detalhes-titulo" className="text-base font-extrabold text-[#064D2F] sm:text-lg">
                  Carrinho #{String(selectedCarrinho.id).slice(0, 8).toUpperCase()}
                </h2>
                <p className="text-[11px] text-gray-500">Pedido ainda não finalizado</p>
              </div>
              <button
                type="button"
                aria-label="Fechar detalhes do carrinho"
                title="Fechar detalhes"
                onClick={() => setSelectedCarrinho(null)}
                className="grid size-10 shrink-0 place-items-center rounded-full border border-gray-200 bg-white text-[#064D2F] shadow-sm hover:bg-green-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#075d3a]"
              >
                <X size={21} aria-hidden="true" />
              </button>
            </div>

            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto overscroll-contain p-3 pb-4 sm:p-4">
              <div className="space-y-0.5 rounded-xl bg-gray-50 px-3 py-2.5">
                <p className="text-sm font-bold leading-5 text-gray-900">{selectedCarrinho.nome ?? "Anônimo"}</p>
                {selectedCarrinho.telefone && (
                  <p className="text-xs text-gray-600">📞 {selectedCarrinho.telefone}</p>
                )}
                {selectedCarrinho.email && (
                  <p className="break-all text-xs text-gray-500">✉️ {selectedCarrinho.email}</p>
                )}
                <p className="pt-1 text-[11px] text-gray-400">
                  Última atividade: {format(new Date(selectedCarrinho.updated_at ?? selectedCarrinho.created_at), "dd/MM/yyyy 'às' HH:mm", {locale: ptBR})}
                </p>
              </div>

              <section aria-label="Itens do carrinho">
                <div className="mb-2 flex items-center justify-between gap-3">
                  <h3 className="text-xs font-extrabold uppercase tracking-wide text-[#064D2F]">Itens escolhidos</h3>
                  <span className="shrink-0 text-[11px] font-medium text-gray-500">
                    {Array.isArray(selectedCarrinho.itens) ? selectedCarrinho.itens.length : 0} linhas · {
                      (Array.isArray(selectedCarrinho.itens) ? selectedCarrinho.itens : []).reduce((sum:number, item:any) => sum + itemQuantidade(item), 0)
                    } unidades
                  </span>
                </div>
                <div className="space-y-1.5">
                  {(Array.isArray(selectedCarrinho.itens) ? selectedCarrinho.itens : []).map((item: any, i: number) => (
                    <div key={i} className="flex items-center gap-2 rounded-lg border border-[#e0e8df] bg-white px-2.5 py-2">
                      {item.imagem && (
                        <img src={item.imagem} className="size-8 shrink-0 rounded-md border object-cover" alt="" loading="lazy" />
                      )}
                      <div className="min-w-0 flex-1">
                        <p className="break-words text-[12px] font-semibold leading-4 text-gray-900">
                          {item.nome ?? item.productId}
                        </p>
                        <p className="mt-0.5 text-[11px] leading-4 text-gray-500">
                          {itemQuantidade(item)}×{itemTamanho(item) ? ` · ${itemTamanho(item)}` : ""} · {moeda(itemPrecoUnitario(item))} cada
                        </p>
                      </div>
                      <p className="shrink-0 text-xs font-bold text-[#064D2F]">{moeda(itemSubtotal(item))}</p>
                    </div>
                  ))}
                </div>
              </section>

              {!bfActive && selectedCarrinho.cupom_oferta && (
                <div className="rounded-lg bg-[#064D2F]/5 px-3 py-2 text-center text-xs text-gray-600">
                  Cupom do carrinho: <strong className="text-[#064D2F]">{selectedCarrinho.cupom_oferta}</strong>
                </div>
              )}

              {selectedCarrinho.status === "abandonado" && selectedCarrinho.recuperacao_whatsapp_consentimento && buildWhatsAppUrl(selectedCarrinho) && (
                <a href={buildWhatsAppUrl(selectedCarrinho)!} target="_blank" rel="noopener noreferrer">
                  <Button className="mt-1 w-full gap-2 bg-green-600 text-white hover:bg-green-700"
                    onClick={() => { if (selectedCarrinho.status === "abandonado") markRecuperadoMutation.mutate(selectedCarrinho.id); }}>
                    <MessageCircle size={16} /> Entrar em contato via WhatsApp
                  </Button>
                </a>
              )}
              {selectedCarrinho.status === "abandonado" && (
                <Button variant="outline" className="w-full gap-2" onClick={() => markRecuperadoMutation.mutate(selectedCarrinho.id)}>
                  <CheckCircle2 size={16} className="text-yellow-500" /> Marcar como recuperado (sem WA)
                </Button>
              )}
              {selectedCarrinho.status === "recuperado" && (
                <Button asChild className="w-full gap-2 bg-[#075d3a] text-white hover:bg-[#064c30]">
                  <Link to="/admin/pedidos/whatsapp" search={{ carrinho: selectedCarrinho.id } as any}>
                    <FilePenLine size={16} /> Lançar pedido manual
                  </Link>
                </Button>
              )}
            </div>

            <div className="shrink-0 space-y-2 border-t border-[#dbe7de] bg-white px-3 py-2.5 pb-[max(12px,env(safe-area-inset-bottom))] sm:px-4">
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm font-bold text-gray-700">Total</p>
                <p className="text-lg font-extrabold text-[#064D2F]">{moeda(selectedCarrinho.valor_total)}</p>
              </div>
              <Button
                type="button"
                disabled={gerandoImagem || !Array.isArray(selectedCarrinho.itens) || selectedCarrinho.itens.length === 0}
                onClick={() => void prepararPrintCarrinho()}
                className="h-11 w-full gap-2 bg-[#064D2F] font-bold text-white hover:bg-[#003923]"
              >
                {gerandoImagem ? <Loader2 size={18} className="animate-spin" /> : <ImageDown size={18} />}
                {gerandoImagem ? "Preparando imagem..." : "Gerar imagem completa para o cliente"}
              </Button>
              <p className="text-center text-[10px] text-gray-500">Todos os itens e o total em uma única imagem, mesmo acima de 20 linhas.</p>
            </div>
          </div>
        </div>,
        document.body,
      )}

      {/* Prévia exata da imagem que será compartilhada com o cliente. */}
      {imagemCliente && typeof document !== "undefined" && createPortal(
        <div className="fixed inset-0 z-[100020] flex items-center justify-center bg-black/75 p-0 sm:p-4">
          <div role="dialog" aria-modal="true" aria-label="Imagem completa do carrinho para o cliente"
            className="flex h-[100dvh] w-full max-w-2xl flex-col overflow-hidden bg-white shadow-2xl sm:h-[95dvh] sm:rounded-2xl">
            <div className="flex shrink-0 items-center justify-between gap-2 border-b px-4 py-3">
              <div className="min-w-0">
                <h2 className="text-sm font-bold text-[#064D2F]">Imagem pronta para o cliente</h2>
                <p className="text-[11px] text-gray-500">A imagem inclui a lista inteira, não apenas a área visível.</p>
              </div>
              <button type="button" aria-label="Fechar imagem" onClick={() => setImagemCliente(null)}
                className="grid size-10 shrink-0 place-items-center rounded-full border text-[#064D2F]">
                <X size={19} />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto bg-[#F8F7EF] p-2 sm:p-4">
              <img src={imagemCliente.url} alt="Imagem completa da seleção de refeições com todos os itens e total"
                className="mx-auto block h-auto w-full max-w-[540px] shadow-md" />
            </div>
            <div className="flex shrink-0 flex-wrap gap-2 border-t bg-white p-3 pb-[max(12px,env(safe-area-inset-bottom))]">
              <Button type="button" className="h-11 flex-1 gap-2 bg-[#064D2F] text-white hover:bg-[#003923]"
                onClick={() => void compartilharImagemCarrinho()}>
                <Share2 size={17} /> Compartilhar imagem
              </Button>
              <Button type="button" variant="outline" className="h-11 flex-1 gap-2"
                onClick={baixarImagemCarrinho}>
                <Download size={17} /> Baixar PNG
              </Button>
            </div>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
}
