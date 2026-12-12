import { linhasCustoReceita, custoLinhaReceita, custoComMargemReceita, calcularCustoPreparacao, custoUnitarioIngrediente } from "@/lib/cozinha-custos";
import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { nomesCozinhaCorrespondem, quantidadeBrutaPorRendimento } from "@/lib/cozinha-planejamento";
import { ArrowDownToLine, Plus, Printer, RotateCcw, WalletCards } from "lucide-react";
import { toast } from "sonner";

export const Route = createFileRoute("/admin/custos")({ component: CustosMargensPage, ssr: false });

const n = (v: unknown) => Number(v || 0);
const brl = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const pct = (v: number) => `${n(v).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
const input = "w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm outline-none focus:border-[#5850ec]";

type AbaFinanceiro = "operacional" | "produtos";

type Faixa = {
  chave: string;
  nome: string;
  percentual: number;
  quantidade: number;
  custoReal: number;
  custoIdeal: number;
  vendaReal: number;
  vendaIdeal: number;
  custoTotalReal: number;
  custoTotalIdeal: number;
  receitaReal: number;
  receitaIdeal: number;
  contribuicaoReal: number;
  contribuicaoIdeal: number;
};

type ResumoCenario = {
  custoVariavel: number;
  receita: number;
  contribuicao: number;
  fixo: number;
  gastoTotal: number;
  resultado: number;
  custoMedio: number;
  vendaMedia: number;
  contribuicaoMedia: number;
  pontoEquilibrio: number;
  faturamentoEquilibrio: number;
};

function CustosMargensPage() {
  const qc = useQueryClient();
  const [aba, setAba] = useState<AbaFinanceiro>("operacional");
  const [productFilter, setProductFilter] = useState("todos");
  const [productSort, setProductSort] = useState("nome");
  const [volume, setVolume] = useState(3000);
  const [extraRate, setExtraRate] = useState("");
  const [extraFixed, setExtraFixed] = useState("");
  const extraRateValue = Number(extraRate.replace(",", "."));
  const extraFixedValue = Number(extraFixed.replace(",", "."));
  const extrasValid = extraRate.trim() !== "" && extraFixed.trim() !== "" &&
    Number.isFinite(extraRateValue) && extraRateValue >= 0 && extraRateValue <= 100 &&
    Number.isFinite(extraFixedValue) && extraFixedValue >= 0;
  const [edicoesDespesas, setEdicoesDespesas] = useState<Record<string, any>>({});
  const [edicoesMix, setEdicoesMix] = useState<Record<string, any>>({});
  const [margemSegurancaGeralEditada, setMargemSegurancaGeralEditada] = useState<string | null>(null);
  const [salvando, setSalvando] = useState<string | null>(null);
  const [novoGasto, setNovoGasto] = useState({
    nome: "",
    categoria: "Operacional",
    valor_mensal: "",
    valor_ideal: "",
  });
  const { data: modoSimulacao = false } = useQuery({
    queryKey: ["acesso-custos-simulacao"],
    queryFn: async () => {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) return false;
      const { data: roles } = await supabase
        .from("user_roles")
        .select("role")
        .eq("user_id", user.id)
        .eq("role", "custos" as any);
      return Boolean(roles?.length);
    },
  });

  const { data, isLoading, error } = useQuery({
    queryKey: ["admin-financeiro-operacional"],
    queryFn: async () => {
      const [prod, rec, itens, montagem, ings, preps, prepItens, embalagens, despesas, mix] = await Promise.all([
        supabase
          .from("produtos")
          .select("id,nome,tipo_produto,preco,preco_300g,preco_400g,ativo")
          .in("tipo_produto", ["marmita", "sopa", "complemento"])
          .order("nome"),
        supabase.from("cozinha_receitas").select("id,produto_id,preparacoes,margem_custo_percentual,margem_custo_ideal_percentual"),
        supabase
          .from("cozinha_receita_itens")
          .select("id,receita_id,ingrediente_id,preparacao_id,gramas_personalizada,gramas_200,gramas_300,gramas_400,operacao_producao,fator_producao"),
        supabase
          .from("cozinha_receita_montagem_itens")
          .select("id,receita_id,nome,gramas_150,gramas_200,gramas_300,gramas_400"),
        supabase.from("cozinha_ingredientes").select("id,nome,unidade_medida,custo_por_kg,custo_por_unidade,tipo_rendimento,quebra_percentual,fator_rendimento"),
        supabase.from("cozinha_preparacoes").select("id,nome,rendimento_final_g"),
        supabase
          .from("cozinha_preparacao_itens")
          .select("preparacao_id,ingrediente_id,preparacao_componente_id,quantidade"),
        supabase.from("cozinha_embalagens").select("categoria,custo_unitario,ativo"),
        supabase.from("financeiro_despesas_operacionais").select("*").order("ordem"),
        supabase.from("financeiro_mix_operacional").select("*").order("ordem"),
      ]);
      for (const r of [prod, rec, itens, montagem, ings, preps, prepItens, embalagens, despesas, mix]) {
        if (r.error) throw r.error;
      }

      const ingMap = new Map((ings.data ?? []).map((x: any) => [x.id, x]));
      const prepMap = new Map((preps.data ?? []).map((x: any) => [x.id, x]));
      const recByProduct = new Map((rec.data ?? []).map((x: any) => [x.produto_id, x]));
      const itensByRec = new Map<string, any[]>();
      (itens.data ?? []).forEach((x: any) =>
        itensByRec.set(x.receita_id, [...(itensByRec.get(x.receita_id) || []), x]),
      );
      const montagemByRec = new Map<string, any[]>();
      (montagem.data ?? []).forEach((x: any) =>
        montagemByRec.set(x.receita_id, [...(montagemByRec.get(x.receita_id) || []), x]),
      );
      const prepItensByPrep = new Map<string, any[]>();
      (prepItens.data ?? []).forEach((x: any) =>
        prepItensByPrep.set(x.preparacao_id, [...(prepItensByPrep.get(x.preparacao_id) || []), x]),
      );

      const custoIng = (id: string) => {
        const x: any = ingMap.get(id);
        if (!x) return 0;
        return x.unidade_medida === "un" || x.unidade_medida === "L"
          ? n(x.custo_por_unidade)
          : n(x.custo_por_kg) / 1000;
      };

      const custoPrepG = (id: string, visitados = new Set<string>()): number => {
        if (!id || visitados.has(id)) return 0;
        const p: any = prepMap.get(id);
        const rendimento = n(p?.rendimento_final_g);
        if (!(rendimento > 0)) return 0;
        const proximos = new Set(visitados);
        proximos.add(id);
        const total = (prepItensByPrep.get(id) || []).reduce((s: number, x: any) => {
          const qtd = n(x.quantidade);
          if (!(qtd > 0)) return s;
          if (x.preparacao_componente_id) {
            return s + qtd * custoPrepG(x.preparacao_componente_id, proximos);
          }
          return s + qtd * custoIng(x.ingrediente_id);
        }, 0);
        return total / rendimento;
      };

      const idsIngredientesPrep = (id: string, visitados = new Set<string>()): Set<string> => {
        if (!id || visitados.has(id)) return new Set();
        const proximos = new Set(visitados);
        proximos.add(id);
        const ids = new Set<string>();
        (prepItensByPrep.get(id) || []).forEach((x: any) => {
          if (x.ingrediente_id) ids.add(x.ingrediente_id);
          if (x.preparacao_componente_id) {
            idsIngredientesPrep(x.preparacao_componente_id, proximos).forEach((ingId) => ids.add(ingId));
          }
        });
        return ids;
      };

      const embalagem = (tipo: string, tam: string) => {
        const categoria =
          tipo === "sopa"
            ? "sopa"
            : tipo === "complemento"
              ? "marmita_200"
              : `marmita_${tam}`;
        const emb: any = (embalagens.data ?? []).find(
          (x: any) => x.categoria === categoria && x.ativo !== false,
        );
        const etq: any = (embalagens.data ?? []).find(
          (x: any) => x.categoria === "etiqueta" && x.ativo !== false,
        );
        return {
          embalagem: n(emb?.custo_unitario),
          etiqueta: n(etq?.custo_unitario),
          total: n(emb?.custo_unitario) + n(etq?.custo_unitario),
        };
      };

      const quantidadeLinha = (x: any, tam: string) => {
        const campo = tam === "150" ? "gramas_personalizada" : `gramas_${tam}`;
        const base = n(x[campo]);
        const fator = n(x.fator_producao || 1);
        if (x.operacao_producao === "acrescentar") return base * (1 + fator);
        if (x.operacao_producao === "dividir" && fator) return base / fator;
        return base;
      };

      const custoIngredientesProduto = (produto:any,tam:string) => {
        const receita=recByProduct.get(produto.id);
        if(!receita) return 0;
        const linhas=linhasCustoReceita(receita,itensByRec.get(receita.id)||[],montagemByRec.get(receita.id)||[],[...prepMap.values()],prepItensByPrep,[...ingMap.values()]);
        return linhas.reduce((total,linha)=>total+custoLinhaReceita(linha,Number(tam),prepMap,prepItensByPrep,ingMap),0);
      };

      const verificarCustoProduto = (produto: any, tam: string): string[] => {
        const receita = recByProduct.get(produto.id);
        if (!receita) return ["Receita não vinculada"];
        const montagem = montagemByRec.get(receita.id) || [];
        const linhas = linhasCustoReceita(receita, itensByRec.get(receita.id) || [], montagem, [...prepMap.values()], prepItensByPrep, [...ingMap.values()]);
        const campo = tam === "150" ? "gramas_personalizada" : "gramas_" + tam;
        const pendencias: string[] = [];
        const positivas = linhas.filter(l => Number(l[campo]) > 0);
        if (!positivas.length) pendencias.push("Sem componentes com quantidade positiva");
        for (const m of montagem) {
          if (Number(m["gramas_" + tam]) > 0 && !linhas.some(l => m.id != null && l.id === m.id)) {
            pendencias.push("Montagem sem vínculo de custo confirmado: " + m.nome);
          }
        }
        for (const l of positivas) {
          if (l.preparacao_id) {
            const result = calcularCustoPreparacao(l.preparacao_id, prepMap, prepItensByPrep, ingMap);
            pendencias.push(...result.pendencias);
            if (!Number.isFinite(result.porGrama) || result.porGrama < 0) pendencias.push("Custo inválido de preparação");
          } else {
            const ing = ingMap.get(l.ingrediente_id);
            if (!ing) pendencias.push("Ingrediente ausente");
            else {
              const unit = custoUnitarioIngrediente(ing);
              if (!Number.isFinite(unit) || unit < 0 || (unit === 0 && !/^água$/i.test(String(ing.nome).trim()))) pendencias.push(ing.nome + ": preço ausente ou inválido");
            }
          }
          const lineCost = custoLinhaReceita(l, Number(tam), prepMap, prepItensByPrep, ingMap);
          if (!Number.isFinite(lineCost) || lineCost < 0) pendencias.push("Custo de componente inválido");
        }
        return [...new Set(pendencias)];
      };

      const produtosCalculados = (prod.data ?? []).map((p: any) => {
        const tamanhos =
          p.tipo_produto === "sopa"
            ? ["400"]
            : p.tipo_produto === "complemento"
              ? ["150"]
              : ["200", "300", "400"];
        return {
          ...p,
          tamanhos: tamanhos.map((tam) => {
            const custoIngredientes = custoIngredientesProduto(p, tam);
            const custoEmbalagem = embalagem(p.tipo_produto, tam);
            const custo = custoComMargemReceita(custoIngredientes + custoEmbalagem.total, recByProduct.get(p.id)?.margem_custo_percentual ?? 10).total;
            const preco =
              p.tipo_produto === "complemento" || tam === "200"
                ? n(p.preco)
                : tam === "300"
                  ? n(p.preco_300g || p.preco)
                  : n(p.preco_400g || p.preco);
            const lucro = preco - custo;
            const margem = preco > 0 ? (lucro / preco) * 100 : 0;
            return {
              tam,
              custo,
              custoBase: custoIngredientes + custoEmbalagem.total,
              custoIngredientes,
              pendenciasCusto: verificarCustoProduto(p, tam),
              custoEmbalagem,
              preco,
              margem,
              lucro,
            };
          }),
        };
      });

      return {
        produtos: produtosCalculados,
        receitas: rec.data ?? [],
        despesas: despesas.data ?? [],
        mix: mix.data ?? [],
      };
    },
  });

  const produtosAtivos = useMemo(
    () => (data?.produtos ?? []).filter((p: any) => p.ativo !== false),
    [data?.produtos],
  );

  const custoTecnicoValido = (x: any) =>
    Array.isArray(x.pendenciasCusto) && x.pendenciasCusto.length === 0 &&
    [x.custoIngredientes, x.custoEmbalagem?.embalagem, x.custoEmbalagem?.etiqueta, x.custo, x.preco]
      .every(v => typeof v === "number" && Number.isFinite(v) && v > 0);

  const mediaSegmento = (chave: string) => {
    let candidatos: any[] = [];
    if (chave.startsWith("marmita_")) {
      const tam = chave.split("_")[1];
      candidatos = produtosAtivos
        .filter((p: any) => p.tipo_produto === "marmita")
        .map((p: any) => p.tamanhos.find((t: any) => t.tam === tam))
        .filter(Boolean);
    } else if (chave === "sopa") {
      candidatos = produtosAtivos
        .filter((p: any) => p.tipo_produto === "sopa")
        .map((p: any) => p.tamanhos[0])
        .filter(Boolean);
    } else if (chave === "complemento_150") {
      candidatos = produtosAtivos
        .filter((p: any) => p.tipo_produto === "complemento")
        .map((p: any) => p.tamanhos[0])
        .filter(Boolean);
    }
    const margemSimulada = margemSegurancaGeralEditada !== null && margemSegurancaGeralEditada.trim() !== ""
      ? Math.max(0, n(margemSegurancaGeralEditada))
      : null;
    const custos = candidatos
      .map((x) => margemSimulada === null ? n(x.custo) : custoComMargemReceita(n(x.custoBase), margemSimulada).total)
      .filter((x) => x > 0);
    const vendas = candidatos.map((x) => n(x.preco)).filter((x) => x > 0);
    return {
      custo: custos.length ? custos.reduce((a, b) => a + b, 0) / custos.length : 0,
      venda: vendas.length ? vendas.reduce((a, b) => a + b, 0) / vendas.length : 0,
      produtos: candidatos.length,
      pendencias: candidatos.filter(x => !custoTecnicoValido(x)).length,
    };
  };

  const editarMix = (chave: string, campo: string, valor: any) =>
    setEdicoesMix((atual) => ({
      ...atual,
      [chave]: { ...(atual[chave] || {}), [campo]: valor },
    }));

  const valorMix = (item: any, campo: string) =>
    edicoesMix[item.chave]?.[campo] ?? item[campo];

  const mixAtual = (data?.mix ?? []).filter((x: any) => x.ativo !== false);
  const somaMix = mixAtual.reduce(
    (s: number, x: any) => s + n(valorMix(x, "percentual")),
    0,
  );
  const pesosMix = mixAtual.map((x: any) => ({
    ...x,
    percentualAtual: n(valorMix(x, "percentual")),
  }));
  const volumeSeguro = Math.max(0, Math.round(n(volume)));

  const alocarUnidades = () => {
    if (!pesosMix.length || !(somaMix > 0) || volumeSeguro <= 0) return new Map<string, number>();
    const bases = pesosMix.map((x: any) => {
      const exato = (volumeSeguro * x.percentualAtual) / somaMix;
      return { chave: x.chave, base: Math.floor(exato), resto: exato - Math.floor(exato) };
    });
    let faltam = volumeSeguro - bases.reduce((s, x) => s + x.base, 0);
    bases.sort((a, b) => b.resto - a.resto);
    for (let i = 0; i < bases.length && faltam > 0; i++, faltam--) bases[i].base += 1;
    return new Map(bases.map((x) => [x.chave, x.base]));
  };

  const unidadesPorMix = alocarUnidades();

  const faixas: Faixa[] = pesosMix.map((x: any) => {
    const media = mediaSegmento(x.chave);
    const quantidade = unidadesPorMix.get(x.chave) || 0;
    const custoRaw = valorMix(x, "custo_planejado");
    const vendaRaw = valorMix(x, "venda_planejada");
    const custoIdeal =
      custoRaw === null || custoRaw === undefined || String(custoRaw).trim() === ""
        ? media.custo
        : Math.max(0, n(custoRaw));
    const vendaIdeal =
      vendaRaw === null || vendaRaw === undefined || String(vendaRaw).trim() === ""
        ? media.venda
        : Math.max(0, n(vendaRaw));

    const custoTotalReal = quantidade * media.custo;
    const custoTotalIdeal = quantidade * custoIdeal;
    const receitaReal = quantidade * media.venda;
    const receitaIdeal = quantidade * vendaIdeal;

    return {
      chave: x.chave,
      nome: x.nome,
      percentual: x.percentualAtual,
      quantidade,
      custoReal: media.custo,
      custoIdeal,
      vendaReal: media.venda,
      vendaIdeal,
      custoTotalReal,
      custoTotalIdeal,
      receitaReal,
      receitaIdeal,
      contribuicaoReal: receitaReal - custoTotalReal,
      contribuicaoIdeal: receitaIdeal - custoTotalIdeal,
    };
  });

  const editarDespesa = (id: string, campo: string, valor: any) =>
    setEdicoesDespesas((atual) => ({
      ...atual,
      [id]: { ...(atual[id] || {}), [campo]: valor },
    }));

  const valorDespesa = (item: any, campo: string) =>
    edicoesDespesas[item.id]?.[campo] ?? item[campo];

  const despesasAtivas = (data?.despesas ?? []).filter(
    (x: any) => Boolean(valorDespesa(x, "ativo")),
  );
  const totalFixoAtual = despesasAtivas.reduce(
    (s: number, x: any) => s + Math.max(0, n(valorDespesa(x, "valor_mensal"))),
    0,
  );
  const totalFixoIdeal = despesasAtivas.reduce(
    (s: number, x: any) => {
      const ideal = valorDespesa(x, "valor_ideal");
      return s + Math.max(0, ideal == null || String(ideal).trim() === "" ? n(valorDespesa(x, "valor_mensal")) : n(ideal));
    },
    0,
  );

  const montarResumo = (ideal: boolean): ResumoCenario => {
    const custoVariavel = faixas.reduce(
      (s, x) => s + (ideal ? x.custoTotalIdeal : x.custoTotalReal),
      0,
    );
    const receita = faixas.reduce(
      (s, x) => s + (ideal ? x.receitaIdeal : x.receitaReal),
      0,
    );
    const fixo = ideal ? totalFixoIdeal : totalFixoAtual;
    const contribuicao = receita - custoVariavel;
    const resultado = contribuicao - fixo;
    const custoMedio = volumeSeguro > 0 ? custoVariavel / volumeSeguro : 0;
    const vendaMedia = volumeSeguro > 0 ? receita / volumeSeguro : 0;
    const contribuicaoMedia = vendaMedia - custoMedio;
    const pontoEquilibrio = contribuicaoMedia > 0 ? Math.ceil(fixo / contribuicaoMedia) : 0;
    return {
      custoVariavel,
      receita,
      contribuicao,
      fixo,
      gastoTotal: custoVariavel + fixo,
      resultado,
      custoMedio,
      vendaMedia,
      contribuicaoMedia,
      pontoEquilibrio,
      faturamentoEquilibrio: pontoEquilibrio * vendaMedia,
    };
  };

  const atual = montarResumo(false);
  const ideal = montarResumo(true);
  const deltaResultado = ideal.resultado - atual.resultado;

  const linhasProdutos = (data?.produtos ?? []).flatMap((p: any) =>
    p.tamanhos.map((t: any) => ({ id: p.id, nome: p.nome, tipo: p.tipo_produto, ativo: p.ativo, ...t })),
  );
  

  // Somente diagnóstico visual: não altera o cálculo operacional existente.
  const recipeProductIds = new Set((data?.receitas ?? []).map(r => r.produto_id));
  const technicalRows = linhasProdutos.map(x => ({
    ...x,
    basicCostValid: recipeProductIds.has(x.id) && x.pendenciasCusto.length === 0 &&
      Number.isFinite(x.custoIngredientes) && x.custoIngredientes > 0 &&
      Number.isFinite(x.custoEmbalagem.embalagem) && x.custoEmbalagem.embalagem > 0 &&
      Number.isFinite(x.custoEmbalagem.etiqueta) && x.custoEmbalagem.etiqueta > 0 &&
      Number.isFinite(x.custo) && x.custo > 0 &&
      Number.isFinite(x.preco) && x.preco > 0,
  }));
  const visibleTechnicalRows = technicalRows.filter(x =>
    productFilter === "todos" ||
    (productFilter === "conferir" ? !x.basicCostValid :
      productFilter === "negativa" ? x.basicCostValid && x.lucro < 0 :
      productFilter === "baixa" ? x.basicCostValid && x.margem < 30 : x.tipo === productFilter)
  ).sort((a, b) =>
    Number(b.basicCostValid) - Number(a.basicCostValid) ||
    (productSort === "margem" ? a.margem - b.margem :
      productSort === "contribuicao" ? b.lucro - a.lucro :
      String(a.nome).localeCompare(String(b.nome), "pt-BR"))
  );
  const basicValidCount = technicalRows.filter(x => x.basicCostValid).length;
  const basicMean = basicValidCount ? technicalRows.filter(x => x.basicCostValid).reduce((sum, x) => sum + x.margem, 0) / basicValidCount : null;
  // A DRE nova não pode usar uma média aparentemente válida se houver
  // produtos ativos sem custo confiável em qualquer faixa do mix utilizado.
  const dreCostIssues = faixas.filter(f => f.quantidade > 0).map(f => ({
    nome: f.nome, ...mediaSegmento(f.chave),
  })).filter(f => f.produtos === 0 || f.pendencias > 0);
  const dreMixValid = Number.isSafeInteger(volumeSeguro) && volumeSeguro > 0 &&
    pesosMix.every(x => Number.isFinite(x.percentualAtual) && x.percentualAtual >= 0) &&
    faixas.every(f => Number.isSafeInteger(f.quantidade) && f.quantidade >= 0) &&
    faixas.reduce((sum, f) => sum + f.quantidade, 0) === volumeSeguro;
  const dreExpensesValid = despesasAtivas.length > 0 && despesasAtivas.every(x => {
    const current = valorDespesa(x, "valor_mensal");
    const planned = valorDespesa(x, "valor_ideal");
    const valid = (v: unknown) => v != null && String(v).trim() !== "" && Number.isFinite(Number(v)) && Number(v) >= 0;
    return valid(current) && (planned == null || String(planned).trim() === "" || valid(planned));
  });


  const salvarDespesa = async (item: any) => {
    const patch = edicoesDespesas[item.id];
    if (!patch || !Object.keys(patch).length) return;
    if (modoSimulacao) return toast.info("Alteração usada somente nesta simulação. Ao atualizar, os valores do administrador voltam.");
    setSalvando(item.id);
    const atualValor = Math.max(0, n(patch.valor_mensal ?? item.valor_mensal));
    const idealRaw = patch.valor_ideal ?? item.valor_ideal;
    const idealValor =
      idealRaw === null || idealRaw === undefined || String(idealRaw).trim() === ""
        ? atualValor
        : Math.max(0, n(idealRaw));
    const { error } = await supabase
      .from("financeiro_despesas_operacionais")
      .update({
        nome: String(patch.nome ?? item.nome).trim(),
        categoria: String(patch.categoria ?? item.categoria).trim() || "Operacional",
        valor_mensal: atualValor,
        valor_ideal: idealValor,
        ativo: patch.ativo ?? item.ativo,
        observacao: String(patch.observacao ?? item.observacao ?? "").trim() || null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.id);
    setSalvando(null);
    if (error) return toast.error(error.message);
    setEdicoesDespesas((atualEdicoes) => {
      const proximo = { ...atualEdicoes };
      delete proximo[item.id];
      return proximo;
    });
    await qc.invalidateQueries({ queryKey: ["admin-financeiro-operacional"] });
    toast.success("Gasto atual e valor ideal atualizados.");
  };

  const adicionarGasto = async () => {
    if (modoSimulacao) return toast.info("Acesso de custos não cria novos gastos.");
    if (!novoGasto.nome.trim()) return toast.error("Informe o nome do gasto.");
    setSalvando("novo");
    const proximaOrdem = Math.max(0, ...(data?.despesas ?? []).map((x: any) => n(x.ordem))) + 10;
    const valorAtual = Math.max(0, n(novoGasto.valor_mensal));
    const valorIdeal =
      String(novoGasto.valor_ideal).trim() === ""
        ? valorAtual
        : Math.max(0, n(novoGasto.valor_ideal));
    const { error } = await supabase.from("financeiro_despesas_operacionais").insert({
      nome: novoGasto.nome.trim(),
      categoria: novoGasto.categoria.trim() || "Operacional",
      valor_mensal: valorAtual,
      valor_ideal: valorIdeal,
      ativo: true,
      ordem: proximaOrdem,
      origem: "manual",
    });
    setSalvando(null);
    if (error) return toast.error(error.message);
    setNovoGasto({ nome: "", categoria: "Operacional", valor_mensal: "", valor_ideal: "" });
    await qc.invalidateQueries({ queryKey: ["admin-financeiro-operacional"] });
    toast.success("Gasto operacional adicionado.");
  };

  const salvarMix = async (item: any) => {
    const patch = edicoesMix[item.chave];
    if (!patch || !Object.keys(patch).length) return;
    if (modoSimulacao) return toast.info("Alteração usada somente nesta simulação. Ao atualizar, os valores do administrador voltam.");
    const percentual = Math.max(0, Math.min(100, n(valorMix(item, "percentual"))));
    const custoRaw = valorMix(item, "custo_planejado");
    const vendaRaw = valorMix(item, "venda_planejada");
    const custoPlanejado =
      custoRaw === null || custoRaw === undefined || String(custoRaw).trim() === ""
        ? null
        : Math.max(0, n(custoRaw));
    const vendaPlanejada =
      vendaRaw === null || vendaRaw === undefined || String(vendaRaw).trim() === ""
        ? null
        : Math.max(0, n(vendaRaw));
    setSalvando("mix-" + item.chave);
    const { error } = await supabase
      .from("financeiro_mix_operacional")
      .update({
        percentual,
        custo_planejado: custoPlanejado,
        venda_planejada: vendaPlanejada,
        updated_at: new Date().toISOString(),
      })
      .eq("chave", item.chave);
    setSalvando(null);
    if (error) return toast.error(error.message);
    setEdicoesMix((atualEdicoes) => {
      const proximo = { ...atualEdicoes };
      delete proximo[item.chave];
      return proximo;
    });
    await qc.invalidateQueries({ queryKey: ["admin-financeiro-operacional"] });
    toast.success("Cenário de " + item.nome + " atualizado.");
  };

  const persistirCampoMix = async (
    item: any,
    campo: "custo_planejado" | "venda_planejada",
    valor: number | null,
  ) => {
    editarMix(item.chave, campo, valor == null ? "" : valor.toFixed(2));
    if (modoSimulacao) return toast.info("Alteração usada somente nesta simulação. Ao atualizar, os valores do administrador voltam.");
    const { error } = await supabase
      .from("financeiro_mix_operacional")
      .update({ [campo]: valor, updated_at: new Date().toISOString() })
      .eq("chave", item.chave);
    if (error) return toast.error(error.message);
    await qc.invalidateQueries({ queryKey: ["admin-financeiro-operacional"] });
  };

  const usarRealNoMix = (item: any, campo: "custo_planejado" | "venda_planejada", valor: number) => {
    void persistirCampoMix(item, campo, Math.max(0, valor));
  };

  const voltarAutomaticoMix = (item: any, campo: "custo_planejado" | "venda_planejada") => {
    void persistirCampoMix(item, campo, null);
  };

  const margensAtuais = (data?.receitas ?? []).map((receita: any) => n(receita.margem_custo_percentual));
  const margemGeralAtual = margensAtuais.length && margensAtuais.every((margem: number) => margem === margensAtuais[0])
    ? String(margensAtuais[0])
    : "";

  const salvarMargemSegurancaGeral = async () => {
    if (margemSegurancaGeralEditada === null) return;
    if (margemSegurancaGeralEditada.trim() === "") {
      setMargemSegurancaGeralEditada(null);
      return;
    }
    if (modoSimulacao) return toast.info("A margem foi alterada apenas para a simulação desta sessão.");
    const valor = Math.max(0, n(margemSegurancaGeralEditada));
    const { error } = await supabase
      .from("cozinha_receitas")
      .update({ margem_custo_percentual: valor, updated_at: new Date().toISOString() })
      .in("id", (data?.receitas ?? []).map((receita: any) => receita.id));
    if (error) return toast.error(error.message);
    setMargemSegurancaGeralEditada(null);
    await qc.invalidateQueries({ queryKey: ["admin-financeiro-operacional"] });
    await qc.invalidateQueries({ queryKey: ["coz-rec"] });
    toast.success("Margem de segurança aplicada a todas as receitas.");
  };

  if (isLoading) return <div className="p-8 text-gray-500">Calculando financeiro e custos...</div>;
  if (error) return <div className="p-8 text-red-600">Não foi possível carregar o financeiro.</div>;

  const cardsCenario = (r: ResumoCenario, idealCenario: boolean) => [
    ["Receita estimada", brl(r.receita), idealCenario ? "venda planejada" : "venda praticada"],
    ["Insumos", brl(r.custoVariavel), idealCenario ? "custos negociados/planejados" : "custos técnicos reais"],
    ["Despesas fixas", brl(r.fixo), idealCenario ? "valor ideal" : "valor atual"],
    ["Gasto total", brl(r.gastoTotal), "variável + fixo"],
    ["Resultado", brl(r.resultado), r.resultado >= 0 ? "superávit" : "déficit"],
    ["Zero a zero", r.pontoEquilibrio ? `${r.pontoEquilibrio.toLocaleString("pt-BR")} un` : "—", "ponto de equilíbrio"],
    ["Faturamento 0 a 0", r.pontoEquilibrio ? brl(r.faturamentoEquilibrio) : "—", "estimado"],
  ];

  return (
    <div className="mx-auto max-w-[1760px] space-y-6 px-4 py-8">
      <style>{`
        .pdf-only { display: none; }
        @media print {
          @page { size: A4 landscape; margin: 7mm; }
          html, body { width: 100%; background: #fff !important; }
          .pdf-only { display: none !important; }
          .screen-only {
            display: block !important;
            width: 185% !important;
            zoom: .54;
          }
          .print-hide { display: none !important; }
          .screen-only > section:not(:first-of-type) { display: none !important; }
          .screen-only input { color: #111827 !important; -webkit-text-fill-color: #111827 !important; opacity: 1 !important; }
        }
      `}</style>
      <div className="screen-only space-y-6">
      {modoSimulacao && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm font-semibold text-amber-800">
          Modo simulação: você pode editar os valores para analisar cenários, mas nada será salvo. Ao atualizar a página, os dados definidos pelo administrador voltam automaticamente.
        </div>
      )}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="flex items-center gap-2 text-3xl font-black text-[#5850ec]">
            <WalletCards /> Financeiro
          </h1>
          <p className="mt-1 text-sm text-gray-500">
            Controle operacional com comparação entre realidade atual e cenário ideal/planejado.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="print-hide inline-flex items-center gap-2 rounded-xl border border-[#5850ec] bg-white px-4 py-2 text-sm font-black text-[#5850ec]"
          >
            <Printer size={16} /> Gerar PDF A4
          </button>
        <div className="flex rounded-xl border bg-white p-1">
          <button
            onClick={() => setAba("operacional")}
            className={`rounded-lg px-4 py-2 text-sm font-bold ${aba === "operacional" ? "bg-[#5850ec] text-white" : "text-gray-500"}`}
          >
            Controle operacional
          </button>
          <button
            onClick={() => setAba("produtos")}
            className={`rounded-lg px-4 py-2 text-sm font-bold ${aba === "produtos" ? "bg-[#5850ec] text-white" : "text-gray-500"}`}
          >
            Custos por produto
          </button>
        </div>
        </div>
      </div>

      {aba === "operacional" ? (
        <>
          <section className="rounded-2xl border bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <p className="text-xs font-black uppercase tracking-wide text-[#5850ec]">Simulador mensal</p>
                <h2 className="mt-1 text-xl font-black text-gray-900">Atual × Ideal</h2>
                <p className="mt-1 max-w-4xl text-sm text-gray-500">
                  O cenário Atual usa custos reais do cardápio, preços praticados e despesas atuais. O cenário Ideal usa os valores de negociação/planejamento que você cadastrar abaixo.
                </p>
              </div>
              <div className="flex flex-wrap gap-3">
                <label className="min-w-[230px] text-xs font-bold uppercase text-gray-500">
                  Total de unidades
                  <input
                    className={input + " mt-1 text-lg font-black"}
                    type="number"
                    min="0"
                    step="1"
                    value={volume}
                    onChange={(e) => setVolume(Math.max(0, n(e.target.value)))}
                  />
                </label>
                <label className="min-w-[230px] text-xs font-bold uppercase text-[#5850ec]">
                  Margem de segurança geral
                  <div className="mt-1 flex items-center gap-2">
                    <input
                      aria-label="Margem de segurança geral"
                      className={input + " text-lg font-black text-right text-[#5850ec]"}
                      type="number"
                      min="0"
                      step="0.1"
                      placeholder="Variável"
                      value={margemSegurancaGeralEditada ?? margemGeralAtual}
                      onChange={(e) => setMargemSegurancaGeralEditada(e.target.value)}
                      onBlur={() => void salvarMargemSegurancaGeral()}
                    />
                    <span className="text-lg font-black">%</span>
                  </div>
                  <span className="mt-1 block normal-case text-[10px] font-medium text-gray-500">Aplica a todas as receitas e atualiza todo o resumo.</span>
                </label>
              </div>
            </div>

            <div className="mt-5 rounded-2xl border border-gray-200 bg-gray-50 p-4">
              <div className="mb-3 flex items-center justify-between">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-wider text-gray-400">Cenário atual</p>
                  <h3 className="font-black text-gray-900">Valores praticados hoje</h3>
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
                {cardsCenario(atual, false).map(([label, valor, sub]) => (
                  <article key={label} className="rounded-xl border bg-white p-3">
                    <p className="text-[10px] font-black uppercase tracking-wide text-gray-400">{label}</p>
                    <p className={`mt-1 text-lg font-black ${label === "Resultado" ? (atual.resultado >= 0 ? "text-emerald-600" : "text-red-600") : "text-gray-900"}`}>
                      {valor}
                    </p>
                    <p className="text-[10px] text-gray-400">{sub}</p>
                  </article>
                ))}
              </div>
            </div>

            <div className="mt-4 rounded-2xl border border-[#cfcafb] bg-[#f8f7ff] p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="text-[10px] font-black uppercase tracking-wider text-[#5850ec]">Cenário ideal / planejado</p>
                  <h3 className="font-black text-gray-900">Operação com metas de custo e despesas</h3>
                </div>
                <div className={`rounded-full px-3 py-1 text-xs font-black ${deltaResultado >= 0 ? "bg-emerald-100 text-emerald-700" : "bg-red-100 text-red-700"}`}>
                  Diferença no resultado: {deltaResultado >= 0 ? "+" : ""}{brl(deltaResultado)}
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
                {cardsCenario(ideal, true).map(([label, valor, sub]) => (
                  <article key={label} className="rounded-xl border border-[#ddd9ff] bg-white p-3">
                    <p className="text-[10px] font-black uppercase tracking-wide text-[#7770c9]">{label}</p>
                    <p className={`mt-1 text-lg font-black ${label === "Resultado" ? (ideal.resultado >= 0 ? "text-emerald-600" : "text-red-600") : "text-gray-900"}`}>
                      {valor}
                    </p>
                    <p className="text-[10px] text-gray-400">{sub}</p>
                  </article>
                ))}
              </div>
            </div>

            <div className="mt-4 grid gap-3 md:grid-cols-3 lg:grid-cols-6">
              {[
                ["Venda média atual", atual.vendaMedia],
                ["Venda média ideal", ideal.vendaMedia],
                ["Custo médio atual", atual.custoMedio],
                ["Custo médio ideal", ideal.custoMedio],
                ["Contribuição atual", atual.contribuicaoMedia],
                ["Contribuição ideal", ideal.contribuicaoMedia],
              ].map(([label, valor]) => (
                <div key={String(label)} className="rounded-xl border bg-white p-3">
                  <p className="text-[10px] font-black uppercase text-gray-400">{label}</p>
                  <p className="mt-1 text-lg font-black">{brl(Number(valor))}</p>
                </div>
              ))}
            </div>
          </section>

          <section className="rounded-2xl border bg-white p-5 shadow-sm">
            <h2 className="text-xl font-black text-gray-900">DRE gerencial projetada</h2>
            <p className="mt-1 text-sm text-gray-500">Comparação mensal dos cenários do simulador acima. Não é uma DRE contábil nem apuração de resultados realizados.</p>
            <div className="mt-4 grid gap-3 sm:grid-cols-2 print-hide">
              <label className="text-sm font-semibold">Deduções adicionais sobre receita (%)
                <input className={input + " mt-1"} type="number" min="0" max="100" step="0.1" value={extraRate} onChange={e => setExtraRate(e.target.value)} placeholder="Informe a taxa ou 0" />
              </label>
              <label className="text-sm font-semibold">Outras despesas mensais (R$)
                <input className={input + " mt-1"} type="number" min="0" step="0.01" value={extraFixed} onChange={e => setExtraFixed(e.target.value)} placeholder="Informe o valor ou 0" />
              </label>
            </div>
            <p className="mt-2 text-xs text-gray-500">Inclua somente impostos, taxas e despesas ainda não contabilizados no cenário original. Campos locais de simulação, não gravados no banco. Informe zero se não houver valores adicionais.</p>
            {isLoading || error || !data || !mixAtual.length || !Number.isFinite(somaMix) || somaMix <= 0 || !dreMixValid || !dreExpensesValid || dreCostIssues.length > 0 ||
              faixas.some(f => f.quantidade > 0 && (![f.custoReal, f.custoIdeal, f.vendaReal, f.vendaIdeal].every(v => Number.isFinite(v) && v > 0))) ? (
              <div role="status" className="mt-4 text-sm text-amber-800">
                <p>Resultado projetado suspenso até conferir os dados necessários.</p>
                {dreCostIssues.length > 0 && <ul className="mt-2 list-disc pl-5">{dreCostIssues.map(f => <li key={f.nome}>{f.nome}: {f.produtos === 0 ? "sem produtos ativos" : f.pendencias + " de " + f.produtos + " variações com custo ou preço pendente"}</li>)}</ul>}
                {!dreMixValid && <p>Confira o volume e os percentuais do mix.</p>}
                {!dreExpensesValid && <p>Confira as despesas fixas cadastradas.</p>}
                <p>Consulte a aba Custos por produto para revisar as fichas.</p>
              </div>
            ) : (
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead><tr className="border-b"><th className="p-3">Descrição</th><th className="p-3 text-right">Cenário atual</th><th className="p-3 text-right">Cenário ideal</th></tr></thead>
                  <tbody>
                    {[
                      { label: "Receita estimada", a: atual.receita, b: ideal.receita },
                      { label: "(-) Custos variáveis técnicos", a: -atual.custoVariavel, b: -ideal.custoVariavel },
                      { label: "(=) Contribuição antes de deduções adicionais", a: atual.contribuicao, b: ideal.contribuicao },
                      { label: "(-) Despesas fixas cadastradas", a: -atual.fixo, b: -ideal.fixo },
                      { label: "(-) Deduções adicionais sobre receita", a: extrasValid ? -atual.receita * extraRateValue / 100 : null, b: extrasValid ? -ideal.receita * extraRateValue / 100 : null },
                      { label: "(-) Outras despesas", a: extrasValid ? -extraFixedValue : null, b: extrasValid ? -extraFixedValue : null },
                      { label: "(=) Resultado operacional projetado", a: extrasValid ? atual.resultado - atual.receita * extraRateValue / 100 - extraFixedValue : null, b: extrasValid ? ideal.resultado - ideal.receita * extraRateValue / 100 - extraFixedValue : null },
                    ].map(row => <tr key={row.label} className="border-b"><td className="p-3 font-medium">{row.label}</td><td className="p-3 text-right tabular-nums">{row.a === null ? "—" : brl(row.a)}</td><td className="p-3 text-right tabular-nums">{row.b === null ? "—" : brl(row.b)}</td></tr>)}
                  </tbody>
                </table>
              </div>
            )}
            <p className="mt-3 text-xs text-amber-800">Estimativa baseada nos custos e preços atuais e no mix escolhido. Custos individuais incompletos podem distorcer as médias; confira as fichas antes de tomar decisões. Não inclui despesas não informadas nem substitui a conciliação financeira.</p>
          </section>

          <section className="rounded-2xl border bg-white p-5 shadow-sm">
            <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
              <div>
                <p className="text-xs font-black uppercase tracking-wide text-[#5850ec]">Mix operacional</p>
                <h2 className="mt-1 text-xl font-black">Distribuição das vendas — real × ideal</h2>
                <p className="mt-1 text-sm text-gray-500">
                  O valor real continua visível e vem automaticamente do cardápio. No campo Ideal você pode simular negociações de custos ou novos preços sem alterar os cadastros reais. Os resultados mudam enquanto você digita e o valor é salvo automaticamente ao sair do campo.
                </p>
              </div>
              <div className={`rounded-xl px-3 py-2 text-sm font-black ${Math.abs(somaMix - 100) < 0.001 ? "bg-emerald-50 text-emerald-700" : "bg-amber-50 text-amber-700"}`}>
                Soma do mix: {pct(somaMix)}
              </div>
            </div>

            <div className="overflow-x-auto rounded-xl border">
              <table className="w-full min-w-[1750px] text-sm">
                <thead className="bg-gray-50 text-left text-xs uppercase text-gray-500">
                  <tr>
                    <th rowSpan={2} className="px-3 py-3">Tipo</th>
                    <th rowSpan={2} className="px-3 py-3">Mix</th>
                    <th rowSpan={2} className="px-3 py-3 text-right">Qtd.</th>
                    <th colSpan={2} className="border-l px-3 py-2 text-center">Custo médio</th>
                    <th colSpan={2} className="border-l px-3 py-2 text-center">Venda média</th>
                    <th colSpan={3} className="border-l px-3 py-2 text-center">Cenário atual</th>
                    <th colSpan={3} className="border-l px-3 py-2 text-center text-[#5850ec]">Cenário ideal</th>
                  </tr>
                  <tr className="border-t">
                    <th className="border-l px-3 py-2 text-right">Real</th>
                    <th className="px-3 py-2 text-right">Ideal/manual</th>
                    <th className="border-l px-3 py-2 text-right">Atual</th>
                    <th className="px-3 py-2 text-right">Ideal/manual</th>
                    <th className="border-l px-3 py-2 text-right">Gasto</th>
                    <th className="px-3 py-2 text-right">Receita</th>
                    <th className="px-3 py-2 text-right">Contribuição</th>
                    <th className="border-l px-3 py-2 text-right">Gasto</th>
                    <th className="px-3 py-2 text-right">Receita</th>
                    <th className="px-3 py-2 text-right">Contribuição</th>
                  </tr>
                </thead>
                <tbody>
                  {faixas.map((f) => {
                    const original = mixAtual.find((x: any) => x.chave === f.chave);
                    const custoEdit = valorMix(original, "custo_planejado");
                    const vendaEdit = valorMix(original, "venda_planejada");
                    return (
                      <tr key={f.chave} className="border-t align-middle">
                        <td className="px-3 py-3 font-bold">{f.nome}</td>
                        <td className="px-3 py-3">
                          <div className="flex items-center gap-1">
                            <input
                              className="w-20 rounded-lg border px-2 py-1.5 text-right font-bold"
                              type="number"
                              min="0"
                              max="100"
                              step="0.1"
                              value={valorMix(original, "percentual")}
                              onChange={(e) => editarMix(f.chave, "percentual", e.target.value)}
                              onBlur={() => original && salvarMix(original)}
                            />
                            <span>%</span>
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right font-bold">{f.quantidade.toLocaleString("pt-BR")}</td>

                        <td className="border-l px-3 py-3 text-right">
                          <div className="font-black text-gray-900">{brl(f.custoReal)}</div>
                          <div className="text-[10px] text-gray-400">cardápio/fichas</div>
                        </td>
                        <td className="px-3 py-3">
                          <div className="ml-auto w-[150px]">
                            <input
                              className={input + " text-right font-black text-[#5850ec]"}
                              type="number"
                              min="0"
                              step="0.01"
                              value={custoEdit ?? ""}
                              placeholder={f.custoReal.toFixed(2)}
                              onChange={(e) => editarMix(f.chave, "custo_planejado", e.target.value)}
                              onBlur={() => original && salvarMix(original)}
                            />
                            <div className="mt-1 flex justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => usarRealNoMix(original, "custo_planejado", f.custoReal)}
                                className="inline-flex items-center gap-1 rounded border px-1.5 py-1 text-[9px] font-bold text-[#5850ec]"
                              >
                                <ArrowDownToLine size={10}/> Puxar real
                              </button>
                              <button
                                type="button"
                                onClick={() => voltarAutomaticoMix(original, "custo_planejado")}
                                className="rounded border px-1.5 py-1 text-[9px] font-bold text-gray-500"
                              >
                                Auto
                              </button>
                            </div>
                          </div>
                        </td>

                        <td className="border-l px-3 py-3 text-right">
                          <div className="font-black text-gray-900">{brl(f.vendaReal)}</div>
                          <div className="text-[10px] text-gray-400">praticado hoje</div>
                        </td>
                        <td className="px-3 py-3">
                          <div className="ml-auto w-[150px]">
                            <input
                              className={input + " text-right font-black text-[#5850ec]"}
                              type="number"
                              min="0"
                              step="0.01"
                              value={vendaEdit ?? ""}
                              placeholder={f.vendaReal.toFixed(2)}
                              onChange={(e) => editarMix(f.chave, "venda_planejada", e.target.value)}
                              onBlur={() => original && salvarMix(original)}
                            />
                            <div className="mt-1 flex justify-end gap-1">
                              <button
                                type="button"
                                onClick={() => usarRealNoMix(original, "venda_planejada", f.vendaReal)}
                                className="inline-flex items-center gap-1 rounded border px-1.5 py-1 text-[9px] font-bold text-[#5850ec]"
                              >
                                <ArrowDownToLine size={10}/> Puxar atual
                              </button>
                              <button
                                type="button"
                                onClick={() => voltarAutomaticoMix(original, "venda_planejada")}
                                className="rounded border px-1.5 py-1 text-[9px] font-bold text-gray-500"
                              >
                                Auto
                              </button>
                            </div>
                          </div>
                        </td>

                        <td className="border-l px-3 py-3 text-right">{brl(f.custoTotalReal)}</td>
                        <td className="px-3 py-3 text-right">{brl(f.receitaReal)}</td>
                        <td className={`px-3 py-3 text-right font-black ${f.contribuicaoReal >= 0 ? "text-emerald-600" : "text-red-600"}`}>
                          {brl(f.contribuicaoReal)}
                        </td>

                        <td className="border-l bg-[#fbfaff] px-3 py-3 text-right">{brl(f.custoTotalIdeal)}</td>
                        <td className="bg-[#fbfaff] px-3 py-3 text-right">{brl(f.receitaIdeal)}</td>
                        <td className={`bg-[#fbfaff] px-3 py-3 text-right font-black ${f.contribuicaoIdeal >= 0 ? "text-emerald-600" : "text-red-600"}`}>
                          {brl(f.contribuicaoIdeal)}
                        </td>

                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <p className="mt-3 text-xs text-gray-500">
              Campo Ideal vazio = acompanha automaticamente o valor real. Se você preencher, o cenário ideal usa o valor manual. “Puxar real/atual” copia o valor correto e “Auto” volta a acompanhar o cadastro real. Não há botão Salvar: os resultados atualizam na hora e os dados são persistidos automaticamente ao sair do campo.
            </p>
            {Math.abs(somaMix - 100) >= 0.001 && (
              <p className="mt-3 rounded-lg bg-amber-50 p-3 text-xs font-bold text-amber-700">
                O mix não soma 100%. Enquanto isso, a simulação distribui o total proporcionalmente aos percentuais informados, sem perder unidades.
              </p>
            )}
          </section>

          <section className="rounded-2xl border bg-white p-5 shadow-sm">
            <div className="mb-4">
              <p className="text-xs font-black uppercase tracking-wide text-[#5850ec]">Despesas operacionais</p>
              <h2 className="mt-1 text-xl font-black">Gastos mensais — atual × ideal</h2>
              <p className="mt-1 text-sm text-gray-500">
                O valor Atual representa o que é praticado hoje. O valor Ideal é a meta que você quer atingir e alimenta automaticamente o cenário ideal do simulador. Os resultados mudam imediatamente e as alterações são salvas automaticamente ao sair do campo.
              </p>
            </div>

            <div className="overflow-x-auto rounded-xl border">
              <table className="w-full min-w-[1280px] text-sm">
                <thead className="bg-gray-50 text-left text-xs uppercase text-gray-500">
                  <tr>
                    <th className="px-3 py-3">Gasto</th>
                    <th className="px-3 py-3">Categoria</th>
                    <th className="px-3 py-3 text-right">Valor atual</th>
                    <th className="px-3 py-3 text-right text-[#5850ec]">Valor ideal</th>
                    <th className="px-3 py-3 text-right">Diferença</th>
                    <th className="px-3 py-3">Observação</th>
                    <th className="px-3 py-3">Ativo</th>
                    <th className="px-3 py-3">Vínculo</th>
                  </tr>
                </thead>
                <tbody>
                  {(data?.despesas ?? []).map((item: any) => {
                    const valorAtual = Math.max(0, n(valorDespesa(item, "valor_mensal")));
                    const idealRaw = valorDespesa(item, "valor_ideal");
                    const valorIdeal = idealRaw == null || String(idealRaw).trim() === "" ? valorAtual : Math.max(0, n(idealRaw));
                    const diferenca = valorAtual - valorIdeal;
                    return (
                      <tr key={item.id} className="border-t align-top">
                        <td className="px-3 py-2">
                          <input className={input} value={valorDespesa(item, "nome")} onChange={(e) => editarDespesa(item.id, "nome", e.target.value)} onBlur={() => salvarDespesa(item)} />
                        </td>
                        <td className="px-3 py-2">
                          <input className={input} value={valorDespesa(item, "categoria")} onChange={(e) => editarDespesa(item.id, "categoria", e.target.value)} onBlur={() => salvarDespesa(item)} />
                        </td>
                        <td className="px-3 py-2">
                          <input className={input + " text-right font-bold"} type="number" min="0" step="0.01" value={valorDespesa(item, "valor_mensal")} onChange={(e) => editarDespesa(item.id, "valor_mensal", e.target.value)} onBlur={() => salvarDespesa(item)} />
                        </td>
                        <td className="px-3 py-2">
                          <div className="min-w-[150px]">
                            <input className={input + " text-right font-black text-[#5850ec]"} type="number" min="0" step="0.01" value={valorDespesa(item, "valor_ideal") ?? ""} onChange={(e) => editarDespesa(item.id, "valor_ideal", e.target.value)} onBlur={() => salvarDespesa(item)} />
                            <button
                              type="button"
                              onClick={async () => {
                                editarDespesa(item.id, "valor_ideal", String(valorAtual));
                                const { error } = await supabase
                                  .from("financeiro_despesas_operacionais")
                                  .update({ valor_ideal: valorAtual, updated_at: new Date().toISOString() })
                                  .eq("id", item.id);
                                if (error) return toast.error(error.message);
                                await qc.invalidateQueries({ queryKey: ["admin-financeiro-operacional"] });
                              }}
                              className="mt-1 inline-flex w-full items-center justify-center gap-1 rounded border px-2 py-1 text-[10px] font-bold text-[#5850ec]"
                            >
                              <ArrowDownToLine size={11}/> Usar valor atual
                            </button>
                          </div>
                        </td>
                        <td className={`px-3 py-3 text-right font-black ${diferenca > 0 ? "text-emerald-600" : diferenca < 0 ? "text-red-600" : "text-gray-400"}`}>
                          {diferenca === 0 ? "—" : `${diferenca > 0 ? "Economia " : "Aumento "}${brl(Math.abs(diferenca))}`}
                        </td>
                        <td className="px-3 py-2">
                          <input className={input} value={valorDespesa(item, "observacao") || ""} onChange={(e) => editarDespesa(item.id, "observacao", e.target.value)} onBlur={() => salvarDespesa(item)} />
                        </td>
                        <td className="px-3 py-3 text-center">
                          <input type="checkbox" checked={Boolean(valorDespesa(item, "ativo"))} onChange={(e) => editarDespesa(item.id, "ativo", e.target.checked)} onBlur={() => salvarDespesa(item)} />
                        </td>
                        <td className="px-3 py-3">
                          <span className="rounded-full bg-gray-100 px-2 py-1 text-[10px] font-bold text-gray-500">
                            {item.financeiro_lancamento_id ? "Vinculado" : "Manual · pronto para vincular"}
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="border-t bg-[#f8f7ff] font-black">
                    <td className="px-3 py-3" colSpan={2}>TOTAL FIXO ATIVO</td>
                    <td className="px-3 py-3 text-right text-lg">{brl(totalFixoAtual)}</td>
                    <td className="px-3 py-3 text-right text-lg text-[#5850ec]">{brl(totalFixoIdeal)}</td>
                    <td className={`px-3 py-3 text-right ${totalFixoAtual - totalFixoIdeal >= 0 ? "text-emerald-600" : "text-red-600"}`}>
                      {totalFixoAtual === totalFixoIdeal ? "—" : brl(Math.abs(totalFixoAtual - totalFixoIdeal))}
                    </td>
                    <td colSpan={3}></td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {!modoSimulacao && <div className="mt-4 grid gap-2 rounded-xl border border-dashed p-3 md:grid-cols-[1fr_190px_160px_160px_auto]">
              <input className={input} placeholder="Novo gasto" value={novoGasto.nome} onChange={(e) => setNovoGasto({ ...novoGasto, nome: e.target.value })} />
              <input className={input} placeholder="Categoria" value={novoGasto.categoria} onChange={(e) => setNovoGasto({ ...novoGasto, categoria: e.target.value })} />
              <input className={input} type="number" min="0" step="0.01" placeholder="Valor atual" value={novoGasto.valor_mensal} onChange={(e) => setNovoGasto({ ...novoGasto, valor_mensal: e.target.value })} />
              <input className={input} type="number" min="0" step="0.01" placeholder="Valor ideal" value={novoGasto.valor_ideal} onChange={(e) => setNovoGasto({ ...novoGasto, valor_ideal: e.target.value })} />
              <button onClick={adicionarGasto} disabled={salvando === "novo"} className="inline-flex items-center justify-center gap-2 rounded-lg bg-[#5850ec] px-4 py-2 text-sm font-bold text-white disabled:opacity-50">
                <Plus size={16} /> Adicionar
              </button>
            </div>}
          </section>
        </>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="rounded-2xl border bg-white p-5">
              <p className="text-xs font-bold uppercase text-gray-400">Produtos analisados</p>
              <p className="mt-1 text-2xl font-black">{data?.produtos?.length ?? 0}</p>
            </div>
            <div className="rounded-2xl border bg-white p-5">
              <p className="text-xs font-bold uppercase text-gray-400">Variações calculadas</p>
              <p className="mt-1 text-2xl font-black">{linhasProdutos.length}</p>
            </div>
            <div className="rounded-2xl border bg-white p-5">
              <p className="text-xs font-bold uppercase text-gray-400">Margem técnica média estimada</p>
              <p className="mt-1 text-2xl font-black text-emerald-600">{basicMean === null ? "—" : pct(basicMean)}</p>
              <p className="text-xs text-gray-500">{basicValidCount} variações sem pendências detectadas</p>
            </div>
          </div>

          <div className="rounded-2xl border bg-white p-4">
            <div className="flex flex-wrap items-center gap-3">
              <div className="mr-auto"><h3 className="font-black">Análise técnica de rentabilidade</h3><p className="text-xs text-gray-500">{technicalRows.length-basicValidCount} variações precisam de conferência de custos. Não representa lucro líquido.</p></div>
              <select aria-label="Filtrar rentabilidade" className="rounded-lg border p-2 text-sm" value={productFilter} onChange={e=>setProductFilter(e.target.value)}>
                <option value="todos">Todos</option><option value="conferir">Conferir custos</option><option value="negativa">Margem negativa</option><option value="baixa">Margem abaixo de 30%</option><option value="marmita">Marmitas</option><option value="sopa">Sopas</option><option value="complemento">Complementos</option>
              </select>
              <select aria-label="Ordenar rentabilidade" className="rounded-lg border p-2 text-sm" value={productSort} onChange={e=>setProductSort(e.target.value)}>
                <option value="nome">Nome</option><option value="margem">Menor margem primeiro</option><option value="contribuicao">Maior diferença preço-custo</option>
              </select>
            </div>
            <p className="mt-3 text-xs text-amber-800">Validação verifica vínculos de montagem, custos de ingredientes e preparações, embalagem, etiqueta e preço. Não substitui a revisão física das fichas. Valores de tabela não consideram descontos, taxas, tributos ou despesas fixas.</p>
          </div>

          <div className="overflow-hidden rounded-2xl border bg-white shadow-sm">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] text-sm">
                <thead className="bg-gray-50 text-left text-xs uppercase text-gray-500">
                  <tr>
                    <th className="px-4 py-3">Produto</th>
                    <th className="px-4 py-3">Tipo</th>
                    <th className="px-4 py-3">Tamanho</th>
                    <th className="px-4 py-3 text-right">Custo</th>
                    <th className="px-4 py-3 text-right">Venda</th>
                    <th className="px-4 py-3 text-right">Diferença preço − custo</th>
                    <th className="px-4 py-3 text-right">Margem</th>
                  </tr>
                </thead>
                <tbody>
                  {visibleTechnicalRows.map((x: any) => (
                    <tr key={`${x.id}-${x.tam}`} className="border-t">
                      <td className="px-4 py-3 font-semibold">{x.nome}{!x.basicCostValid && <ul className="mt-1 list-disc pl-4 text-xs font-normal text-amber-800">{(x.pendenciasCusto.length ? x.pendenciasCusto : ["Confira receita, custo, embalagem, etiqueta e preço"]).map((p: string) => <li key={p}>{p}</li>)}</ul>}</td>
                      <td className="px-4 py-3 capitalize">{x.tipo}</td>
                      <td className="px-4 py-3">{x.tam} g</td>
                      <td className="px-4 py-3 text-right">{x.basicCostValid ? brl(x.custo) : "Conferir"}</td>
                      <td className="px-4 py-3 text-right">{brl(x.preco)}</td>
                      <td className={`px-4 py-3 text-right font-bold ${x.lucro < 0 ? "text-red-600" : "text-emerald-600"}`}>
                        {x.basicCostValid ? brl(x.lucro) : "—"}
                      </td>
                      <td className={`px-4 py-3 text-right font-black ${x.margem < 30 ? "text-red-600" : x.margem < 45 ? "text-amber-600" : "text-emerald-600"}`}>
                        {x.basicCostValid ? pct(x.margem) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <p className="text-xs text-gray-400">
            Custos técnicos usam ingredientes, preparações compartilhadas, embalagens e etiqueta. Complementos de 150 g usam a mesma embalagem de 250 ml das marmitas de 200 g.
          </p>
        </>
      )}
      </div>

      <section id="operational-pdf" className="pdf-only">
        <div style={{ borderBottom: "2px solid #5850ec", paddingBottom: 8, marginBottom: 12 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline" }}>
            <h1 style={{ margin: 0, color: "#5850ec", fontSize: 20 }}>SaborosaMente - Controle Operacional</h1>
            <span>Relatório gerado em {new Date().toLocaleString("pt-BR")}</span>
          </div>
          <p style={{ margin: "5px 0 0", color: "#4b5563" }}>Simulação mensal para {volume.toLocaleString("pt-BR")} unidades · Margem de segurança: {margemGeralAtual || "variável"}%</p>
        </div>

        <div className="pdf-no-break" style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
          {[{ titulo: "Cenário atual", resumo: atual, ideal: false }, { titulo: "Cenário ideal / planejado", resumo: ideal, ideal: true }].map(({ titulo, resumo, ideal: ehIdeal }) => (
            <div key={titulo} style={{ border: `1px solid ${ehIdeal ? "#cfcafb" : "#d1d5db"}`, borderRadius: 6, padding: 8, background: ehIdeal ? "#faf9ff" : "#fff" }}>
              <h2 style={{ margin: "0 0 6px", color: ehIdeal ? "#5850ec" : "#111827", fontSize: 12 }}>{titulo}</h2>
              <table style={{ width: "100%", borderCollapse: "collapse" }}>
                <tbody>
                  {cardsCenario(resumo, ehIdeal).map(([label, valor, sub]) => (
                    <tr key={String(label)} style={{ borderTop: "1px solid #e5e7eb" }}>
                      <td style={{ padding: "4px 2px", fontWeight: 700 }}>{label}<span style={{ color: "#6b7280", fontWeight: 400 }}> · {sub}</span></td>
                      <td style={{ padding: "4px 2px", textAlign: "right", fontWeight: 800 }}>{valor}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>

        <div className="pdf-no-break" style={{ marginTop: 12, border: "1px solid #d1d5db", borderRadius: 6, padding: 8 }}>
          <h2 style={{ margin: "0 0 6px", fontSize: 12 }}>Indicadores médios por unidade</h2>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(6, 1fr)", gap: 6 }}>
            {[["Venda atual", atual.vendaMedia], ["Venda ideal", ideal.vendaMedia], ["Custo atual", atual.custoMedio], ["Custo ideal", ideal.custoMedio], ["Contribuição atual", atual.contribuicaoMedia], ["Contribuição ideal", ideal.contribuicaoMedia]].map(([label, valor]) => (
              <div key={String(label)} style={{ borderLeft: "2px solid #5850ec", paddingLeft: 6 }}><div style={{ color: "#6b7280" }}>{label}</div><strong>{brl(Number(valor))}</strong></div>
            ))}
          </div>
        </div>

        <div className="pdf-no-break" style={{ marginTop: 12 }}>
          <h2 style={{ margin: "0 0 6px", fontSize: 12 }}>Mix operacional</h2>
          <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 7.5 }}>
            <thead><tr style={{ background: "#f3f4f6" }}>{["Tipo", "Mix", "Qtd.", "Custo real", "Venda real", "Resultado real", "Custo ideal", "Venda ideal", "Resultado ideal"].map((x) => <th key={x} style={{ border: "1px solid #d1d5db", padding: 4, textAlign: x === "Tipo" ? "left" : "right" }}>{x}</th>)}</tr></thead>
            <tbody>{faixas.map((f) => <tr key={f.chave}>{[f.nome, pct(f.percentual), f.quantidade.toLocaleString("pt-BR"), brl(f.custoReal), brl(f.vendaReal), brl(f.contribuicaoReal), brl(f.custoIdeal), brl(f.vendaIdeal), brl(f.contribuicaoIdeal)].map((v, i) => <td key={i} style={{ border: "1px solid #d1d5db", padding: 4, textAlign: i === 0 ? "left" : "right" }}>{v}</td>)}</tr>)}</tbody>
          </table>
        </div>

        <div className="pdf-page-break" style={{ marginTop: 12 }}>
          <h2 style={{ margin: "0 0 6px", fontSize: 14, color: "#5850ec" }}>Despesas operacionais</h2>
          <table style={{ width: "100%", borderCollapse: "collapse" }}>
            <thead><tr style={{ background: "#f3f4f6" }}>{["Gasto", "Categoria", "Atual", "Ideal", "Diferença", "Observação", "Status"].map((x) => <th key={x} style={{ border: "1px solid #d1d5db", padding: 5, textAlign: ["Atual", "Ideal", "Diferença"].includes(x) ? "right" : "left" }}>{x}</th>)}</tr></thead>
            <tbody>{(data?.despesas ?? []).filter((item: any) => Boolean(valorDespesa(item, "ativo"))).map((item: any) => {
              const atualDespesa = Math.max(0, n(valorDespesa(item, "valor_mensal")));
              const idealRaw = valorDespesa(item, "valor_ideal");
              const idealDespesa = idealRaw == null || String(idealRaw).trim() === "" ? atualDespesa : Math.max(0, n(idealRaw));
              const diferenca = atualDespesa - idealDespesa;
              return <tr key={item.id}><td style={{ border: "1px solid #d1d5db", padding: 5, fontWeight: 700 }}>{valorDespesa(item, "nome")}</td><td style={{ border: "1px solid #d1d5db", padding: 5 }}>{valorDespesa(item, "categoria")}</td><td style={{ border: "1px solid #d1d5db", padding: 5, textAlign: "right" }}>{brl(atualDespesa)}</td><td style={{ border: "1px solid #d1d5db", padding: 5, textAlign: "right" }}>{brl(idealDespesa)}</td><td style={{ border: "1px solid #d1d5db", padding: 5, textAlign: "right" }}>{diferenca === 0 ? "-" : brl(diferenca)}</td><td style={{ border: "1px solid #d1d5db", padding: 5 }}>{valorDespesa(item, "observacao") || "-"}</td><td style={{ border: "1px solid #d1d5db", padding: 5 }}>Ativo</td></tr>;
            })}</tbody>
            <tfoot><tr style={{ background: "#f8f7ff", fontWeight: 800 }}><td colSpan={2} style={{ border: "1px solid #d1d5db", padding: 5 }}>TOTAL FIXO ATIVO</td><td style={{ border: "1px solid #d1d5db", padding: 5, textAlign: "right" }}>{brl(totalFixoAtual)}</td><td style={{ border: "1px solid #d1d5db", padding: 5, textAlign: "right" }}>{brl(totalFixoIdeal)}</td><td colSpan={3} style={{ border: "1px solid #d1d5db", padding: 5 }}></td></tr></tfoot>
          </table>
        </div>
      </section>
    </div>
  );
}
