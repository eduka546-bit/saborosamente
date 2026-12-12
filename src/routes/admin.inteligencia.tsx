import { distribuirComboSugerido } from "@/lib/gestao-combos";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import {
  Activity,
  BellRing,
  FlaskConical,
  PackageSearch,
  Users,
  ArrowLeft,
  Copy,
  Megaphone,
} from "lucide-react";
import { toast } from "sonner";
import { useState } from "react";

export const Route = createFileRoute("/admin/inteligencia")({
  component: InteligenciaPage,
  ssr: false,
});

function InteligenciaPage() {
  const [stockFilter, setStockFilter] = useState("alertas");
  const [marketSnapshot, setMarketSnapshot] = useState("");
  const [channelPeriod, setChannelPeriod] = useState(30);
  const channelQuery = useQuery({
    queryKey: ["intel-pedidos-entregues-canais", channelPeriod],
    queryFn: async () => {
      const until = new Date();
      const since = new Date(until.getTime() - channelPeriod * 86400000);
      const rows = new Map<string, { id: string; origem: string | null; user_id: string | null; valor_total: number | null; total: number | null; desconto_aplicado: number | null; cashback_usado: number | null }>();
      for (let offset = 0; ; offset += 500) {
        const { data, error } = await supabase.from("pedidos")
          .select("id,origem,user_id,valor_total,total,desconto_aplicado,cashback_usado")
          .eq("status", "entregue").gte("created_at", since.toISOString())
          .lt("created_at", until.toISOString()).order("id").range(offset, offset + 499);
        if (error) throw error;
        for (const row of data ?? []) rows.set(row.id, row);
        if (!data || data.length < 500) break;
      }
      return Array.from(rows.values());
    },
  });
  const channelStats = new Map<string, { orders: number; linked: number; value: number; valid: number }>();
  for (const order of channelQuery.data ?? []) {
    const key = order.origem?.trim().toLowerCase() || "não informada";
    const stat = channelStats.get(key) ?? { orders: 0, linked: 0, value: 0, valid: 0 };
    stat.orders++;
    if (order.user_id) stat.linked++;
    const value = order.valor_total ?? order.total;
    if (value != null && Number.isFinite(Number(value)) && Number(value) >= 0) {
      stat.value += Number(value);
      stat.valid++;
    }
    channelStats.set(key, stat);
  }
  const channelRows = [...channelStats.entries()].sort((a, b) => b[1].orders - a[1].orders);
  const delivered = channelRows.reduce((sum, [, s]) => sum + s.orders, 0);
  const linked = channelRows.reduce((sum, [, s]) => sum + s.linked, 0);
  const brl = (value: number) => value.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

  const projectionQuery = useQuery({
    queryKey: ["intel-projecao-mensal"],
    queryFn: async () => {
      // São Paulo: UTC-03:00; use somente dias completos para não subestimar o ritmo.
      const localNow = new Date(Date.now() - 3 * 3600000);
      const year = localNow.getUTCFullYear();
      const month = localNow.getUTCMonth();
      const elapsed = localNow.getUTCDate() - 1;
      const monthDays = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
      const start = new Date(Date.UTC(year, month, 1, 3)).toISOString();
      const end = new Date(Date.UTC(year, month, elapsed + 1, 3)).toISOString();
      const rows = new Map<string, { id: string; valor_total: number | null; total: number | null }>();
      for (let offset = 0; ; offset += 500) {
        const { data, error } = await supabase.from("pedidos").select("id,valor_total,total")
          .eq("status", "entregue").gte("created_at", start).lt("created_at", end)
          .order("id").range(offset, offset + 499);
        if (error) throw error;
        for (const row of data ?? []) rows.set(row.id, row);
        if (!data || data.length < 500) break;
      }
      const values = [...rows.values()].map(row => row.valor_total ?? row.total);
      const valid = values.every(v => v != null && Number.isFinite(Number(v)) && Number(v) >= 0);
      const amount = values.reduce<number>((sum,v) => sum + Number(v ?? 0), 0);
      return { elapsed, monthDays, amount, valid, orders: rows.size };
    },
    staleTime: 60000,
  });
  const forecast = projectionQuery.data;
  const forecastReady = projectionQuery.isSuccess && !projectionQuery.isError && forecast && forecast.valid && forecast.elapsed >= 7 && forecast.orders > 0;

  const expensesQuery = useQuery({
    queryKey: ["intel-despesas-planejadas"],
    queryFn: async () => {
      const { data, error } = await supabase.from("financeiro_despesas_operacionais")
        .select("id,valor_mensal").eq("ativo", true).order("id");
      if (error) throw error;
      return data ?? [];
    },
  });
  const expenses = expensesQuery.data ?? [];
  const expenseValid = expenses.length > 0 && expenses.every(e => e.valor_mensal != null && Number.isFinite(Number(e.valor_mensal)) && Number(e.valor_mensal) >= 0);
  const expenseTotal = expenses.reduce((sum,e) => sum + Number(e.valor_mensal ?? 0), 0);
  const deliveredOrders = channelQuery.data ?? [];
  const promo = (field: "desconto_aplicado" | "cashback_usado") => {
    const values = deliveredOrders.map(o => o[field]);
    const valid = values.every(v => v != null && Number.isFinite(Number(v)) && Number(v) >= 0);
    const total = values.reduce<number>((sum,v) => sum + Number(v ?? 0), 0);
    const orders = values.filter(v => Number(v) > 0).length;
    return { total, orders, valid };
  };
  const discountStats = promo("desconto_aplicado");
  const cashbackStats = promo("cashback_usado");

  const stockSizesQuery = useQuery({
    queryKey: ["intel-estoque-por-tamanho"],
    queryFn: async () => {
      const { data, error } = await supabase.from("produtos")
        .select("id,nome,tipo_produto,estoque_200g,estoque_300g,estoque_400g")
        .eq("ativo", true).eq("controle_estoque", true).order("nome");
      if (error) throw error;
      return data ?? [];
    },
  });
  const [coverage, setCoverage] = useState(10);
  const salesSizesQuery = useQuery({
    queryKey: ["intel-vendas-diretas-30d"],
    queryFn: async () => {
      const since = new Date(Date.now() - 30 * 86400000).toISOString();
      const rows = [];
      for (let offset = 0; ; offset += 500) {
        const { data, error } = await supabase.from("pedido_itens")
          .select("id,produto_id,quantidade,observacao,pedidos!inner(created_at,status)")
          .gte("pedidos.created_at", since).neq("pedidos.status", "cancelado")
          .order("id").range(offset, offset + 499);
        if (error) throw error;
        rows.push(...(data ?? []));
        if (!data || data.length < 500) break;
      }
      return rows;
    },
  });
  const stockSizes = (stockSizesQuery.data ?? []).flatMap((p) => {
    const tipo = p.tipo_produto ?? "marmita";
    const sizes = tipo === "marmita"
      ? [{ size: "200g", stock: p.estoque_200g, low: 4, urgent: 3 }, { size: "300g", stock: p.estoque_300g, low: 7, urgent: 5 }, { size: "400g", stock: p.estoque_400g, low: 7, urgent: 5 }]
      : tipo === "sopa" ? [{ size: "400g", stock: p.estoque_400g, low: 7, urgent: 5 }]
      : tipo === "complemento" || tipo === "bebida" ? [{ size: tipo === "complemento" ? "150g" : "UN", stock: p.estoque_200g, low: 7, urgent: 5 }] : [];
    return sizes.map(s => ({ ...s, id: p.id + ":" + s.size, name: p.nome, type: tipo, status: !Number.isInteger(s.stock) || Number(s.stock) < 0 ? "Conferir" : s.stock === 0 ? "Zerado" : s.stock <= s.urgent ? "Urgente" : s.stock <= s.low ? "Baixo" : "Normal" }));
  });
  // Comparação de uma fotografia manual; nunca escreve no marketplace.
  const stockByCode = new Map<string, typeof stockSizes>();
  for (const s of stockSizes) {
    const code = s.name.match(/^\s*((?:TD|SO|CO)\d{2})\b/i)?.[1]?.toUpperCase();
    if (!code || !Number.isInteger(s.stock) || Number(s.stock) < 0) continue;
    const key = code + ";" + s.size;
    stockByCode.set(key, [...(stockByCode.get(key) ?? []), s]);
  }
  const observed = new Map<string, Set<string>>();
  const invalidMarketLines: number[] = [];
  marketSnapshot.split(/\r?\n/).forEach((line, index) => {
    if (!line.trim()) return;
    const match = line.trim().match(/^((?:TD|SO|CO)\d{2})\s*;\s*(150g|200g|300g|400g|UN)\s*;\s*(disponivel|disponível|indisponivel|indisponível)$/i);
    if (!match) { invalidMarketLines.push(index + 1); return; }
    const key = match[1].toUpperCase() + ";" + (match[2].toUpperCase() === "UN" ? "UN" : match[2].toLowerCase());
    const state = match[3].toLowerCase().startsWith("ind") ? "indisponível" : "disponível";
    observed.set(key, new Set([...(observed.get(key) ?? []), state]));
  });
  const marketRows = [...observed.entries()].map(([key, states]) => {
    const candidates = stockByCode.get(key) ?? [];
    const row = candidates.length === 1 ? candidates[0] : null;
    const external = states.size === 1 ? [...states][0] : "conflito";
    const expected = row ? Number(row.stock) > 0 ? "disponível" : "indisponível" : null;
    return { key, name: row?.name, stock: row?.stock, external, expected,
      result: !row || states.size !== 1 ? "Conferir" : expected === external ? "Compatível" : "Divergência" };
  });
  const marketMissing = [...stockByCode.entries()].filter(([key, rows]) => rows.length === 1 && !observed.has(key)).length;
  const marketExcluded = stockSizes.length - [...stockByCode.values()].filter(rows=>rows.length===1).length;

  const knownSizes = new Set(stockSizes.map(s => s.id));
  const salesBySize = new Map<string, number>();
  let unidentifiedRows = 0;
  for (const item of salesSizesQuery.data ?? []) {
    const size = item.observacao?.match(/Peso:\s*(150|200|300|400)\s*g\b/i)?.[1];
    const key = item.produto_id + ":" + size + "g";
    if (!size || !knownSizes.has(key) || !Number.isInteger(item.quantidade) || Number(item.quantidade) <= 0) { unidentifiedRows++; continue; }
    salesBySize.set(key, (salesBySize.get(key) ?? 0) + Number(item.quantidade));
  }
  const production = stockSizes.filter(s => s.stock != null && Number.isInteger(s.stock) && s.stock >= 0 && (salesBySize.get(s.id) ?? 0) > 0).map(s => {
    const sold = salesBySize.get(s.id) ?? 0;
    const daily = sold / 30;
    return { ...s, sold, days: Number(s.stock) / daily, suggested: Math.max(0, Math.ceil(daily * coverage - Number(s.stock))) };
  }).sort((a,b) => a.days - b.days);
  const visibleStock = stockSizes.filter(s => stockFilter === "todos" || (stockFilter === "alertas" ? s.status !== "Normal" : s.status === stockFilter));

  const [selectedBuyer, setSelectedBuyer] = useState("");
  const [comboSize, setComboSize] = useState("300g");
  const [comboQuantity, setComboQuantity] = useState(5);
  const buyerHistoryQuery = useQuery({
    queryKey: ["intel-historico-conta-90d", selectedBuyer],
    enabled: Boolean(selectedBuyer),
    queryFn: async () => {
      const since = new Date(Date.now() - 90 * 86400000).toISOString();
      const orders = new Map<string, string>();
      for (let offset = 0; ; offset += 500) {
        const { data, error } = await supabase.from("pedidos").select("id,created_at")
          .eq("user_id", selectedBuyer).eq("status", "entregue").gte("created_at", since)
          .order("id").range(offset, offset + 499);
        if (error) throw error;
        for (const row of data ?? []) orders.set(row.id, row.created_at);
        if (!data || data.length < 500) break;
      }
      const items = new Map<string, { produto_id: string | null; quantidade: number; observacao: string | null }>();
      const ids = [...orders.keys()];
      for (let start = 0; start < ids.length; start += 50) {
        for (let offset = 0; ; offset += 500) {
          const { data, error } = await supabase.from("pedido_itens").select("id,produto_id,quantidade,observacao")
            .in("pedido_id", ids.slice(start, start + 50)).order("id").range(offset, offset + 499);
          if (error) throw error;
          for (const row of data ?? []) items.set(row.id, row);
          if (!data || data.length < 500) break;
        }
      }
      return { dates: [...orders.values()], items: [...items.values()] };
    },
  });
  const possibleHistoryQuery = useQuery({
    queryKey: ["intel-possiveis-pedidos-sem-conta", selectedBuyer],
    enabled: Boolean(selectedBuyer),
    queryFn: async () => {
      const normalizePhone = (value: unknown) => {
        const raw = String(value ?? "").replace(/\D/g, "");
        const digits = (raw.length === 12 || raw.length === 13) && raw.startsWith("55") ? raw.slice(2) : raw;
        return /^[1-9]\d(?:[2-5]\d{7}|9\d{8})$/.test(digits) ? digits : "";
      };
      const profiles = new Map<string, string>();
      for (let offset = 0; ; offset += 500) {
        const { data, error } = await supabase.from("profiles").select("id,telefone")
          .order("id").range(offset, offset + 499);
        if (error) throw error;
        for (const row of data ?? []) profiles.set(row.id, normalizePhone(row.telefone));
        if (!data || data.length < 500) break;
      }
      const phone = profiles.get(selectedBuyer);
      if (!phone) return { state: "sem-telefone", rows: [] as { id: string; created_at: string; origem: string | null }[] };
      if ([...profiles.entries()].some(([id, value]) => id !== selectedBuyer && value === phone))
        return { state: "ambiguo", rows: [] as { id: string; created_at: string; origem: string | null }[] };
      const since = new Date(Date.now() - 90 * 86400000).toISOString();
      const matches = new Map<string, { id: string; created_at: string; origem: string | null }>();
      let conflict = false;
      for (let offset = 0; ; offset += 500) {
        const { data, error } = await supabase.from("pedidos")
          .select("id,user_id,telefone_cliente,cliente_telefone,created_at,origem")
          .eq("status", "entregue").gte("created_at", since)
          .order("id").range(offset, offset + 499);
        if (error) throw error;
        for (const row of data ?? []) {
          const phones = [...new Set([normalizePhone(row.telefone_cliente), normalizePhone(row.cliente_telefone)].filter(Boolean))];
          if (!phones.includes(phone)) continue;
          if (phones.length > 1 || (row.user_id && row.user_id !== selectedBuyer)) { conflict = true; continue; }
          if (!row.user_id) matches.set(row.id, { id: row.id, created_at: row.created_at, origem: row.origem });
        }
        if (!data || data.length < 500) break;
      }
      return { state: conflict ? "ambiguo" : "ok", rows: conflict ? [] : [...matches.values()].sort((a,b)=>Date.parse(b.created_at)-Date.parse(a.created_at)) };
    },
  });

  const history = buyerHistoryQuery.data;
  const purchaseDays = [...new Set((history?.dates ?? []).filter(d => Number.isFinite(Date.parse(d))).map(d =>
    new Date(Date.parse(d) - 3 * 3600000).toISOString().slice(0,10)
  ))].sort();
  const purchaseInterval = purchaseDays.length >= 3 ? (Date.parse(purchaseDays[purchaseDays.length-1]) - Date.parse(purchaseDays[0])) / 86400000 / (purchaseDays.length-1) : null;
  const favorites = new Map<string, number>();
  let omittedHistory = 0;
  for (const item of history?.items ?? []) {
    const size = item.observacao?.match(/Peso:\s*(200|300|400)\s*g\b/i)?.[1];
    const key = item.produto_id + ":" + size + "g";
    if (!size || !knownSizes.has(key) || !Number.isInteger(item.quantidade) || item.quantidade <= 0) { omittedHistory++; continue; }
    favorites.set(key, (favorites.get(key) ?? 0) + item.quantidade);
  }
  const favoriteRows = stockSizes.filter(s => favorites.has(s.id)).map(s => ({ ...s, bought: favorites.get(s.id) ?? 0 })).sort((a,b)=>b.bought-a.bought);
  const availableFavorites = favoriteRows.filter(s => s.stock != null && Number.isInteger(s.stock) && s.stock > 0).slice(0,5);
  const comboCandidates = favoriteRows.filter(s => s.type === "marmita" && s.size === comboSize && Number.isInteger(s.stock) && Number(s.stock) > 0);
  const { allocation: comboAllocation, remaining: comboRemaining } = distribuirComboSugerido(comboCandidates, comboQuantity);
  const comboRows = comboCandidates.filter(s => comboAllocation.has(s.id));


  const funilQuery = useQuery({
    queryKey: ["intel-funil-30d"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("funil_analytics", { p_dias: 30 });
      if (error) throw error;
      return data ?? [];
    },
  });

  const estoqueQuery = useQuery({
    queryKey: ["intel-estoque"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("inteligencia_estoque");
      if (error) throw error;
      return data ?? [];
    },
  });

  const segmentosQuery = useQuery({
    queryKey: ["intel-segmentos"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("segmentos_clientes");
      if (error) throw error;
      return data ?? [];
    },
  });

  const reposicaoQuery = useQuery({
    queryKey: ["intel-reposicao"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("demanda_reposicao");
      if (error) throw error;
      return data ?? [];
    },
  });

  const abQuery = useQuery({
    queryKey: ["intel-ab-product-cta"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("ab_test_resultados", {
        p_experimento: "product_modal_cta_v1",
        p_dias: 30,
      });
      if (error) throw error;
      return data ?? [];
    },
  });

  const { data: funil = [] } = funilQuery;
  const { data: estoque = [] } = estoqueQuery;
  const { data: segmentos = [] } = segmentosQuery;
  const { data: reposicao = [] } = reposicaoQuery;
  const { data: ab = [] } = abQuery;
  const sources = [
    { label: "Funil", query: funilQuery },
    { label: "Estoque", query: estoqueQuery },
    { label: "Estoque por tamanho", query: stockSizesQuery },
    { label: "Vendas identificadas", query: salesSizesQuery },
    { label: "Clientes", query: segmentosQuery },
    { label: "Pedidos por canal", query: channelQuery },
    { label: "Despesas planejadas", query: expensesQuery },
    { label: "Projeção mensal", query: projectionQuery },
    { label: "Reposição", query: reposicaoQuery },
    { label: "Teste A/B", query: abQuery },
  ];
  const counts = (segmentos as any[]).filter(item => Number(item.pedidos) > 0).reduce((acc: Record<string, number>, item: any) => {
    acc[item.segmento] = (acc[item.segmento] || 0) + 1;
    return acc;
  }, {});

  const registeredBuyers = (segmentos as any[]).filter(item =>
    Number(item.pedidos) > 0 && item.ultima_compra &&
    Number.isFinite(Date.parse(item.ultima_compra)) &&
    item.dias_sem_comprar != null &&
    Number.isFinite(Number(item.dias_sem_comprar)) &&
    Number(item.dias_sem_comprar) >= 0
  );
  const recencyGroups = [
    { label: "Até 14 dias", min: 0, max: 14 },
    { label: "15–29 dias", min: 15, max: 29 },
    { label: "30–59 dias", min: 30, max: 59 },
    { label: "60–89 dias", min: 60, max: 89 },
    { label: "90 dias ou mais", min: 90, max: Infinity },
  ].map(group => ({
    ...group,
    buyers: registeredBuyers.filter(item =>
      Number(item.dias_sem_comprar) >= group.min && Number(item.dias_sem_comprar) <= group.max
    ),
  }));

  const copySegment = async (segmento: string) => {
    if (!segmentosQuery.isSuccess || segmentosQuery.isError || segmentosQuery.isFetching) return toast.error("Consulta de clientes indisponível.");
    const phones = [...new Set((segmentos as any[])
      .filter((item) => item.segmento === segmento && Number(item.pedidos) > 0 && item.telefone)
      .map(item => String(item.telefone).replace(/\D/g, ""))
      .map(raw => (raw.length === 12 || raw.length === 13) && raw.startsWith("55") ? raw.slice(2) : raw)
      .filter(raw => /^[1-9]\d(?:[2-5]\d{7}|9\d{8})$/.test(raw)))];
    if (!phones.length) return toast.info("Nenhum telefone neste segmento.");
    try {
      await navigator.clipboard.writeText(phones.join("\n"));
      toast.success(`${phones.length} contatos distintos copiados. Confira autorização antes de utilizar.`);
    } catch { toast.error("Não foi possível copiar os contatos."); }
  };

  return (
    <div className="mx-auto max-w-[1500px] space-y-8 px-4 py-8">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link to="/admin" className="mb-3 inline-flex items-center gap-1 text-sm font-bold text-primary">
            <ArrowLeft className="size-4" /> Voltar ao painel
          </Link>
          <h1 className="text-3xl font-black text-[#173a2d]">Inteligência comercial</h1>
          <p className="mt-1 text-sm text-[#62766b]">
            Funil, demanda, clientes e previsão de estoque em um só lugar.
          </p>
        </div>
        <Link
          to="/admin/campanhas"
          className="inline-flex items-center gap-2 rounded-xl bg-primary px-4 py-3 text-sm font-black text-white"
        >
          <Megaphone className="size-4" /> Abrir campanhas
        </Link>
      </div>

      <section className="rounded-2xl border bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-black text-[#173a2d]">Central de inteligência SaborosaMente</h2>
            <p className="text-sm text-[#62766b]">Diagnóstico somente leitura. Nenhuma ação automática é executada.</p>
          </div>
          <button type="button" className="rounded-xl border px-4 py-2 text-sm font-bold text-primary"
            disabled={sources.some(({ query }) => query.isFetching)}
            onClick={() => { void Promise.all(sources.map(({ query }) => query.refetch())); }}>
            Atualizar indicadores
          </button>
        </div>
        <div className="mt-4 grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
          {sources.map(({ label, query }) => (
            <div key={label} className="rounded-xl border p-3">
              <p className="text-xs font-bold">{label}</p>
              <p className={query.isError ? "text-sm text-red-700" : "text-sm text-[#62766b]"}>
                {query.isError ? "Falha na consulta" : query.isFetching ? "Atualizando…" : query.isSuccess ? "Consulta concluída" : "Aguardando"}
              </p>
            </div>
          ))}
        </div>
        {sources.some(({ query }) => query.isError || query.isPending) && (
          <p role="status" className="mt-3 text-sm text-amber-800">Indicadores abaixo podem estar incompletos. Não interprete ausência de dados como zero.</p>
        )}
      </section>

      <section>
        <div className="mb-3 flex items-center gap-2">
          <Activity className="size-5 text-primary" />
          <h2 className="text-lg font-black">Funil dos últimos 30 dias</h2>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
          {funilQuery.isError ? <p role="status" className="text-sm text-red-700">Falha na consulta do funil.</p> : funilQuery.isFetching ? <p role="status" className="text-sm">Atualizando funil…</p> : !(funil as any[]).length ? <p className="text-sm text-gray-500">Nenhum evento retornado no período.</p> : (funil as any[]).map((item) => (
            <article key={item.evento} className="rounded-2xl border bg-white p-4">
              <p className="text-[10px] font-black uppercase tracking-wider text-[#62766b]">
                {item.evento.replaceAll("_", " ")}
              </p>
              <p className="mt-2 text-2xl font-black text-[#087443]">{item.sessoes}</p>
              <p className="text-xs text-[#62766b]">{item.eventos} eventos</p>
            </article>
          ))}
        </div>
      </section>

      <section className="rounded-2xl border bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="text-lg font-black">Disponibilidade por tamanho</h2>
          <p className="text-sm text-[#62766b]">Estoque da loja • produtos ativos com controle de estoque • sem alterações automáticas.</p></div>
          <select aria-label="Filtrar estoque" value={stockFilter} onChange={e => setStockFilter(e.target.value)} className="rounded-lg border p-2 text-sm">
            <option value="alertas">Todos os alertas</option><option value="todos">Todos os tamanhos</option><option value="Zerado">Zerados</option><option value="Urgente">Urgentes</option><option value="Baixo">Baixos</option><option value="Conferir">Conferir dados</option>
          </select>
        </div>
        {stockSizesQuery.isPending || stockSizesQuery.isError ? <p role="status" className="mt-4 text-sm">Estoque indisponível ou em carregamento.</p> : <>
          <div className="my-4 grid grid-cols-2 gap-2 sm:grid-cols-4">
            {["Zerado","Urgente","Baixo","Conferir"].map(status => <div key={status} className="rounded-xl border p-3"><p className="text-xs">{status}</p><b className="text-xl">{stockSizes.filter(s => s.status === status).length}</b></div>)}
          </div>
          <div className="max-h-96 overflow-auto">
            <table className="w-full text-left text-sm"><thead><tr className="border-b"><th className="p-2">Produto</th><th className="p-2">Tamanho</th><th className="p-2">Saldo</th><th className="p-2">Situação</th></tr></thead>
            <tbody>{visibleStock.map(s => <tr key={s.id} className="border-b"><td className="p-2">{s.name}</td><td className="p-2">{s.size}</td><td className="p-2">{s.stock ?? "—"}</td><td className="p-2 font-bold">{s.status}</td></tr>)}</tbody></table>
            {!visibleStock.length && <p className="p-3 text-sm">Nenhum item neste filtro.</p>}
          </div>
        </>}
      </section>

      <section className="rounded-2xl border bg-white p-5">
        <h2 className="text-lg font-black">Conferência manual de disponibilidade • Pedidos10</h2>
        <p className="text-sm text-[#62766b]">Compare uma lista conferida no marketplace com o saldo atual dos produtos ativos da loja. Não existe conexão externa nesta ferramenta.</p>
        <label className="mt-3 block text-xs font-bold" htmlFor="market-snapshot">Cole uma linha por código, tamanho e situação observada</label>
        <textarea id="market-snapshot" className="mt-1 w-full rounded-lg border p-3 font-mono text-sm" rows={4} value={marketSnapshot} onChange={e=>setMarketSnapshot(e.target.value)} placeholder={"TD01;300g;disponível\nTD11;200g;indisponível\nSO01;400g;disponível"} />
        {stockSizesQuery.isSuccess && !stockSizesQuery.isError ? <>
          {invalidMarketLines.length > 0 && <p className="mt-2 text-sm text-amber-800">Linhas com formato inválido: {invalidMarketLines.join(", ")}. Não comparadas.</p>}
          <div className="my-3 grid gap-2 sm:grid-cols-3">
            {["Compatível","Divergência","Conferir"].map(state=><div key={state} className="rounded-xl border p-3"><p className="text-xs">{state}</p><b className="text-xl">{marketRows.filter(r=>r.result===state).length}</b></div>)}
          </div>
          {marketRows.length > 0 && <div className="max-h-80 overflow-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b">{["Código / tamanho","Saldo site","Situação informada P10","Esperado pelo saldo","Conferência"].map(h=><th key={h} className="p-2">{h}</th>)}</tr></thead><tbody>{marketRows.map(r=><tr key={r.key} className="border-b"><td className="p-2">{r.key.replace(";", " · ")}<p className="text-xs text-gray-500">{r.name}</p></td><td className="p-2">{r.stock ?? "—"}</td><td className="p-2">{r.external}</td><td className="p-2">{r.expected ?? "—"}</td><td className="p-2 font-bold">{r.result}</td></tr>)}</tbody></table></div>}
          <p className="mt-3 text-xs text-[#62766b]">{marketMissing} variações identificadas no site ainda sem observação P10; {marketExcluded} variações excluídas por código ausente, ambíguo ou saldo inválido. Ausência de uma linha não significa produto indisponível.</p>
        </> : <p role="status" className="mt-3 text-sm">Estoque do site indisponível ou em carregamento. Comparação suspensa.</p>}
        <p className="mt-3 text-xs text-amber-800">O saldo positivo não garante disponibilidade comercial: confira regras de publicação, combos, adicionais e variações no marketplace. Não gera comandos nem modifica estoque ou cadastro.</p>
      </section>

      <section className="rounded-2xl border bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="text-lg font-black">Simulação de produção por tamanho</h2>
          <p className="text-sm text-[#62766b]">Estimativa parcial baseada em vendas identificadas nos últimos 30 dias. Não gera produção nem movimenta estoque.</p></div>
          <select aria-label="Dias de cobertura" value={coverage} onChange={e => setCoverage(Number(e.target.value))} className="rounded-lg border p-2 text-sm">
            {[3,7,10,14].map(days => <option key={days} value={days}>{days} dias de cobertura</option>)}
          </select>
        </div>
        {salesSizesQuery.isSuccess && !salesSizesQuery.isError && stockSizesQuery.isSuccess && !stockSizesQuery.isError ? <>
          <p className="my-3 text-sm text-amber-800">{unidentifiedRows} linhas não atribuídas a tamanhos monitorados. Combos não desmembrados, bebidas sem gramatura e itens sem vínculo podem estar excluídos. A demanda real pode ser maior. Não usar como ordem de produção.</p>
          <div className="max-h-96 overflow-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b">
            {["Produto","Tamanho","Saldo","Vendas 30d","Dias estimados","Sugestão (un.)"].map(h => <th key={h} className="p-2">{h}</th>)}
          </tr></thead><tbody>{production.map(s => <tr key={s.id} className="border-b"><td className="p-2">{s.name}</td><td className="p-2">{s.size}</td><td className="p-2">{s.stock}</td><td className="p-2">{s.sold}</td><td className="p-2">{s.days.toFixed(1)}</td><td className="p-2 font-bold">{s.suggested}</td></tr>)}</tbody></table>
          {!production.length && <p className="p-3 text-sm">Histórico identificado insuficiente.</p>}</div>
        </> : <p role="status" className="mt-3 text-sm">Aguardando consultas válidas de vendas e estoque.</p>}
      </section>

      <section className="grid gap-6 xl:grid-cols-2">
        <div>
          <div className="mb-3 flex items-center gap-2">
            <PackageSearch className="size-5 text-primary" />
            <h2 className="text-lg font-black">Estoque e sugestão de produção</h2>
          </div>
          <div className="overflow-hidden rounded-2xl border bg-white">
            <div className="grid grid-cols-[minmax(180px,1fr)_90px_90px_110px] bg-[#edf5e6] px-3 py-2 text-[10px] font-black uppercase text-[#527164]">
              <span>Produto</span><span>Dias</span><span>Estoque</span><span>Sugestão</span>
            </div>
            {estoqueQuery.isError ? <p role="status" className="p-4 text-sm text-red-700">Falha na consulta de produção.</p> : estoqueQuery.isFetching ? <p role="status" className="p-4 text-sm">Atualizando dados…</p> : !(estoque as any[]).length ? <p className="p-4 text-sm">Nenhum resultado retornado.</p> : (estoque as any[]).slice(0, 15).map((item) => (
              <div
                key={item.produto_id}
                className="grid grid-cols-[minmax(180px,1fr)_90px_90px_110px] items-center border-t px-3 py-3 text-sm"
              >
                <div>
                  <b>{item.nome}</b>
                  <span className={
                    "ml-2 rounded-full px-2 py-0.5 text-[9px] font-black uppercase " +
                    (item.prioridade === "urgente"
                      ? "bg-red-100 text-red-700"
                      : item.prioridade === "atencao"
                        ? "bg-amber-100 text-amber-700"
                        : "bg-green-100 text-green-700")
                  }>
                    {item.prioridade}
                  </span>
                </div>
                <span>{item.dias_restantes ?? "—"}</span>
                <span>{item.estoque_total}</span>
                <b className="text-primary">{item.sugestao_producao} un</b>
              </div>
            ))}
          </div>
        </div>

        <div>
          <div className="mb-3 flex items-center gap-2">
            <BellRing className="size-5 text-primary" />
            <h2 className="text-lg font-black">Procura por itens esgotados</h2>
          </div>
          <div className="overflow-hidden rounded-2xl border bg-white">
            {reposicaoQuery.isError ? <p role="status" className="p-6 text-sm text-red-700">Falha na consulta de alertas de reposição.</p> : reposicaoQuery.isFetching ? <p role="status" className="p-6 text-sm">Atualizando alertas…</p> : (reposicao as any[]).length === 0 ? (
              <p className="p-6 text-sm text-[#62766b]">Nenhum alerta de reposição aguardando.</p>
            ) : (
              (reposicao as any[]).slice(0, 15).map((item) => (
                <div key={`${item.produto_id}:${item.gramatura}`} className="flex items-center justify-between border-b p-4 last:border-b-0">
                  <div>
                    <p className="text-sm font-bold">{item.nome}</p>
                    <p className="text-xs text-[#62766b]">{item.gramatura || "geral"}</p>
                  </div>
                  <span className="rounded-full bg-[#edf5e6] px-3 py-1 text-xs font-black text-primary">
                    {item.interessados} interessados
                  </span>
                </div>
              ))
            )}
          </div>
        </div>
      </section>

      <section className="rounded-2xl border bg-white p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div><h2 className="text-lg font-black text-[#173a2d]">Desempenho por canal</h2>
          <p className="text-sm text-[#62766b]">Pedidos entregues, por data de criação. Valores registrados, não recebimentos financeiros.</p></div>
          <select aria-label="Período dos canais" className="rounded-lg border p-2 text-sm" value={channelPeriod} onChange={e => setChannelPeriod(Number(e.target.value))}>
            {[7,30,90].map(days => <option key={days} value={days}>{days} dias</option>)}
          </select>
        </div>
        {channelQuery.isSuccess && !channelQuery.isError ? <>
          <div className="my-4 grid gap-3 sm:grid-cols-3">
            {[["Pedidos entregues", delivered], ["Com conta vinculada", linked], ["Sem conta vinculada", delivered-linked]].map(([label,value]) => <div key={label} className="rounded-xl border p-3"><p className="text-xs">{label}</p><b className="text-2xl">{value}</b></div>)}
          </div>
          <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b">
            {["Canal","Pedidos","Participação","Valor registrado","Ticket médio","Sem vínculo"].map(h => <th key={h} className="p-2">{h}</th>)}
          </tr></thead><tbody>{channelRows.map(([name,s]) => <tr key={name} className="border-b"><td className="p-2 font-bold capitalize">{name}</td><td className="p-2">{s.orders}</td><td className="p-2">{(s.orders / delivered * 100).toFixed(1)}%</td><td className="p-2">{s.valid === s.orders ? brl(s.value) : "Incompleto"}</td><td className="p-2">{s.valid === s.orders ? brl(s.value / s.orders) : "—"}</td><td className="p-2">{s.orders-s.linked}</td></tr>)}</tbody></table></div>
          {!channelRows.length && <p className="mt-3 text-sm">Nenhum pedido entregue no período.</p>}
          <p className="mt-3 text-xs text-[#62766b]">Cada ID de pedido é contado uma vez. Duplicidades entre registros de canais diferentes ainda não foram conciliadas. Sem vínculo significa pedido, não cliente único.</p>
        </> : <p role="status" className="mt-3 text-sm">Dados indisponíveis ou em carregamento.</p>}
      </section>

      <section className="rounded-2xl border bg-white p-5">
        <h2 className="text-lg font-black text-[#173a2d]">Projeção de fechamento do mês</h2>
        <p className="text-sm text-[#62766b]">Ritmo dos pedidos entregues, pela data de criação, desde o início do mês até ontem (horário de Brasília).</p>
        {projectionQuery.isSuccess && !projectionQuery.isError && forecast?.valid ? <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <article className="rounded-xl border p-4"><p className="text-xs font-bold">Valor registrado até ontem</p><p className="text-2xl font-black text-primary">{brl(forecast.amount)}</p><p className="text-xs">{forecast.orders} pedidos • {forecast.elapsed} dias completos</p></article>
          <article className="rounded-xl border p-4"><p className="text-xs font-bold">Média diária</p><p className="text-2xl font-black text-primary">{forecast.elapsed > 0 ? brl(forecast.amount/forecast.elapsed) : "—"}</p></article>
          <article className="rounded-xl border p-4"><p className="text-xs font-bold">Projeção linear do mês</p><p className="text-2xl font-black text-primary">{forecastReady ? brl(forecast.amount/forecast.elapsed*forecast.monthDays) : "—"}</p><p className="text-xs">{forecastReady ? forecast.monthDays + " dias corridos" : "Histórico insuficiente (mínimo 7 dias completos e 1 pedido)"}</p></article>
        </div> : <p role="status" className="mt-3 text-sm">Dados incompletos, indisponíveis ou em carregamento.</p>}
        <p className="mt-3 text-xs text-[#62766b]">Estimativa linear, não promessa de faturamento. Não corrige feriados, sazonalidade, pedidos não registrados, duplicidades entre canais ou vendas ainda não entregues. Não representa caixa nem lucro.</p>
      </section>

      <section className="rounded-2xl border bg-white p-5">
        <h2 className="text-lg font-black text-[#173a2d]">Descontos, cashback e planejamento financeiro</h2>
        <p className="text-sm text-[#62766b]">Benefícios dos pedidos entregues no período selecionado acima ({channelPeriod} dias). Despesas são metas mensais cadastradas.</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-3">
          <article className="rounded-xl border p-4">
            <p className="text-xs font-bold">Descontos registrados</p>
            <p className="text-2xl font-black text-primary">{channelQuery.isSuccess && !channelQuery.isError && discountStats.valid ? brl(discountStats.total) : "—"}</p>
            <p className="text-xs">{channelQuery.isSuccess && !channelQuery.isError && discountStats.valid ? discountStats.orders + " pedidos" : "Dados incompletos ou indisponíveis"}</p>
          </article>
          <article className="rounded-xl border p-4">
            <p className="text-xs font-bold">Cashback utilizado</p>
            <p className="text-2xl font-black text-primary">{channelQuery.isSuccess && !channelQuery.isError && cashbackStats.valid ? brl(cashbackStats.total) : "—"}</p>
            <p className="text-xs">{channelQuery.isSuccess && !channelQuery.isError && cashbackStats.valid ? cashbackStats.orders + " pedidos" : "Dados incompletos ou indisponíveis"}</p>
          </article>
          <article className="rounded-xl border p-4">
            <p className="text-xs font-bold">Despesas mensais cadastradas</p>
            <p className="text-2xl font-black text-primary">{expensesQuery.isSuccess && !expensesQuery.isError && expenseValid ? brl(expenseTotal) : "—"}</p>
            <p className="text-xs">{expensesQuery.isSuccess && !expensesQuery.isError && expenseValid ? expenses.length + " despesas ativas" : "Dados incompletos ou indisponíveis"}</p>
          </article>
        </div>
        <p className="mt-3 text-xs text-[#62766b]">Não é uma DRE. Benefícios são exibidos separadamente, sem nova dedução no valor dos pedidos. Despesas cadastradas não comprovam pagamentos. Não calcula lucro nem causalidade das promoções.</p>
      </section>

      <section className="rounded-2xl border bg-white p-5">
        <h2 className="text-lg font-black text-[#173a2d]">Histórico individual e sugestões de recompra</h2>
        <p className="text-sm text-[#62766b]">Últimos 90 dias de pedidos entregues vinculados à conta selecionada. Sem associação por nome ou telefone.</p>
        <select aria-label="Selecionar cliente" value={selectedBuyer} onChange={e=>setSelectedBuyer(e.target.value)} disabled={!segmentosQuery.isSuccess || segmentosQuery.isError} className="mt-3 max-w-full rounded-lg border p-2 text-sm">
          <option value="">Selecione uma conta</option>
          {registeredBuyers.filter(b=>b.user_id).map(b=><option key={b.user_id} value={b.user_id}>{b.nome || "Cliente"} · {String(b.user_id).slice(0,8)}</option>)}
        </select>
        {selectedBuyer && (buyerHistoryQuery.isSuccess && !buyerHistoryQuery.isError && history ? <>
          <div className="my-4 grid gap-3 sm:grid-cols-3">
            <article className="rounded-xl border p-3"><p className="text-xs">Pedidos entregues</p><b className="text-xl">{history.dates.length}</b></article>
            <article className="rounded-xl border p-3"><p className="text-xs">Dias distintos de compra</p><b className="text-xl">{purchaseDays.length}</b></article>
            <article className="rounded-xl border p-3"><p className="text-xs">Intervalo médio entre dias de compra</p><b className="text-xl">{purchaseInterval === null ? "Histórico insuficiente" : purchaseInterval.toFixed(1) + " dias"}</b></article>
          </div>
          <div className="mb-4 rounded-xl border p-4">
            <h3 className="font-bold">Possíveis compras sem conta vinculada</h3>
            <p className="text-xs text-[#62766b]">Correspondência exata do telefone brasileiro normalizado, com bloqueio de conflitos entre contas e telefones divergentes. Últimos 90 dias, pedidos entregues.</p>
            {possibleHistoryQuery.isSuccess && !possibleHistoryQuery.isError ? (
              possibleHistoryQuery.data.state === "ok" ? <>
                <p className="mt-2 font-bold">{possibleHistoryQuery.data.rows.length} possíveis pedidos adicionais</p>
                <div className="max-h-48 overflow-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b"><th className="p-2">Pedido</th><th className="p-2">Data</th><th className="p-2">Canal</th></tr></thead><tbody>
                  {possibleHistoryQuery.data.rows.map(row=><tr key={row.id} className="border-b"><td className="p-2">{row.id.slice(0,8)}</td><td className="p-2">{new Date(row.created_at).toLocaleDateString("pt-BR",{timeZone:"America/Sao_Paulo"})}</td><td className="p-2">{row.origem || "Não informado"}</td></tr>)}
                </tbody></table></div>
              </> : <p className="mt-2 text-sm text-amber-800">{possibleHistoryQuery.data.state === "ambiguo" ? "Correspondência ambígua; nenhuma sugestão exibida." : "Conta sem telefone válido para comparação."}</p>
            ) : <p role="status" className="mt-2 text-sm">Consulta indisponível ou em carregamento.</p>}
            <p className="mt-2 text-xs text-amber-800">Possíveis vínculos não entram nos totais, preferências ou combos até confirmação. Nenhum cadastro ou pedido é modificado.</p>
          </div>
          {stockSizesQuery.isSuccess && !stockSizesQuery.isError ? <>
            <h3 className="font-bold">Preferências identificadas</h3>
            <div className="max-h-64 overflow-auto"><table className="w-full text-sm text-left"><thead><tr className="border-b"><th className="p-2">Sabor</th><th className="p-2">Tamanho</th><th className="p-2">Comprados</th><th className="p-2">Saldo</th></tr></thead><tbody>
            {favoriteRows.map(s=><tr key={s.id} className="border-b"><td className="p-2">{s.name}</td><td className="p-2">{s.size}</td><td className="p-2">{s.bought}</td><td className="p-2">{s.stock ?? "—"}</td></tr>)}</tbody></table></div>
            <h3 className="mt-4 font-bold">Sugestões disponíveis no estoque consultado</h3>
            {availableFavorites.length ? <ul className="mt-2 list-disc pl-5 text-sm">{availableFavorites.map(s=><li key={s.id}>{s.name} · {s.size} · {s.stock} un.</li>)}</ul> : <p className="text-sm text-gray-500">Nenhuma preferência identificada com saldo positivo.</p>}
            <div className="mt-5 rounded-xl border p-4">
              <h3 className="font-black">Montar sugestão de combo personalizado</h3>
              <p className="text-xs text-[#62766b]">Simulação de refeições preferidas com saldo positivo; sem preços, reserva ou criação de pedido.</p>
              <div className="my-3 flex flex-wrap gap-3">
                <select aria-label="Gramatura do combo" value={comboSize} onChange={e=>setComboSize(e.target.value)} className="rounded-lg border p-2 text-sm">
                  {["200g","300g","400g"].map(size=><option key={size} value={size}>{size}</option>)}
                </select>
                <select aria-label="Quantidade de refeições" value={comboQuantity} onChange={e=>setComboQuantity(Number(e.target.value))} className="rounded-lg border p-2 text-sm">
                  {[5,10,20].map(q=><option key={q} value={q}>{q} refeições</option>)}
                </select>
              </div>
              <p role="status" className="text-sm font-bold">{comboRemaining === 0 ? "Sugestão completa" : "Sugestão incompleta: faltam " + comboRemaining + " refeições entre as preferências disponíveis"}</p>
              <ul className="mt-2 space-y-1 text-sm">{comboRows.map(s=><li key={s.id}>{comboAllocation.get(s.id)} × {s.name} · {s.size}</li>)}</ul>
              <p className="mt-3 text-xs text-amber-800">Distribuição alternada por ordem de preferência. Confira disponibilidade comercial e regras de preço antes de oferecer. Não substitui o Monte seu Combo.</p>
            </div>
            <p className="mt-3 text-xs text-amber-800">{omittedHistory} linhas excluídas por ausência de vínculo, tamanho ou controle de estoque. Combos não desmembrados não entram nas sugestões. Saldo não é reserva; confira antes de ofertar. Nenhum envio automático.</p>
          </> : <p className="text-sm">Estoque indisponível; sugestões suspensas.</p>}
        </> : <p role="status" className="mt-3 text-sm">Histórico indisponível ou em carregamento.</p>)}
      </section>

      <section className="rounded-2xl border bg-white p-5">
        <h2 className="text-lg font-black text-[#173a2d]">Oportunidades de recompra</h2>
        <p className="mt-1 text-sm text-[#62766b]">Recência dos clientes vinculados a contas do site, considerando pedidos não cancelados. Grupos exclusivos, sem envio de mensagens.</p>
        {segmentosQuery.isSuccess && !segmentosQuery.isError ? <>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            {recencyGroups.map(group => (
              <article key={group.label} className="rounded-xl border p-4">
                <p className="text-xs font-bold text-[#62766b]">{group.label}</p>
                <p className="mt-2 text-2xl font-black text-primary">{group.buyers.length}</p>
                <p className="text-xs text-[#62766b]">clientes vinculados</p>
              </article>
            ))}
          </div>
          <p className="mt-3 text-sm text-amber-800">Cobertura parcial: compras sem conta vinculada não entram neste indicador. Não utilizar os totais como base completa de clientes nem como autorização de marketing.</p>
        </> : <p role="status" className="mt-3 text-sm">Dados de clientes indisponíveis ou em carregamento.</p>}
      </section>

      <section>
        <div className="mb-3 flex items-center gap-2">
          <Users className="size-5 text-primary" />
          <h2 className="text-lg font-black">Segmentos de clientes</h2>
        </div>
        <p className="mb-3 text-xs text-amber-800">Somente contas com pedidos não cancelados. A segmentação não representa consentimento para campanhas.</p>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {["vip","recorrente","novo","ativo","inativo"].map((segmento) => (
            <article key={segmento} className="rounded-2xl border bg-white p-4">
              <p className="text-xs font-black uppercase text-[#527164]">{segmento}</p>
              <p className="mt-2 text-2xl font-black text-primary">{segmentosQuery.isSuccess && !segmentosQuery.isError ? counts[segmento] || 0 : "—"}</p>
              <button
                type="button"
                disabled={!segmentosQuery.isSuccess || segmentosQuery.isError || segmentosQuery.isFetching}
                onClick={() => copySegment(segmento)}
                className="mt-3 inline-flex items-center gap-1 text-[11px] font-bold text-primary hover:underline"
              >
                <Copy className="size-3" /> Copiar telefones
              </button>
            </article>
          ))}
        </div>
      </section>

      <section>
        <div className="mb-3 flex items-center gap-2">
          <FlaskConical className="size-5 text-primary" />
          <h2 className="text-lg font-black">Teste A/B do CTA do produto</h2>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {abQuery.isError ? <p role="status" className="text-sm text-red-700">Falha na consulta do teste A/B.</p> : abQuery.isFetching ? <p role="status" className="text-sm">Atualizando resultados…</p> : !(ab as any[]).length ? <p className="text-sm text-gray-500">Nenhuma variante retornada.</p> : (ab as any[]).map((item) => {
            const rate = (v: unknown) => item.exposicoes != null && v != null &&
              Number.isFinite(Number(item.exposicoes)) && Number(item.exposicoes) > 0 &&
              Number.isFinite(Number(v)) && Number(v) >= 0 ? (Number(v) / Number(item.exposicoes)) * 100 : null;
            const addRate = rate(item.adicoes);
            const buyRate = rate(item.compras);
            return (
              <article key={item.variante} className="rounded-2xl border bg-white p-4">
                <p className="text-xs font-black uppercase text-[#527164]">Variante {item.variante}</p>
                <div className="mt-3 grid grid-cols-3 gap-3 text-center">
                  <div><b className="text-lg">{item.exposicoes}</b><p className="text-[10px] text-[#62766b]">Exposições</p></div>
                  <div><b className="text-lg">{addRate === null ? "—" : addRate.toFixed(1) + "%"}</b><p className="text-[10px] text-[#62766b]">Adicionaram</p></div>
                  <div><b className="text-lg">{buyRate === null ? "—" : buyRate.toFixed(1) + "%"}</b><p className="text-[10px] text-[#62766b]">Compraram</p></div>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
