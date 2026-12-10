import { catalogVariants } from "../whatsapp-catalog.ts";
import { normalizarPrecosMarmita } from "../combo-rules.ts";
import { montarFatosIA } from "../whatsapp-ia-facts.ts";
import type { Facts, Product } from "./core.ts";

export type StoreSnapshot = {
  products: any[];
  rates: any[];
  settings: any;
  groups: any[];
  ingredients: any[];
  checkedAt: number;
};
// Match the checkout's canonical default when no override is configured.
// Reject malformed or incomplete overrides instead of blending uncertain values.
export function buildFacts(s: StoreSnapshot): Facts {
  if (!s.settings || !Number.isFinite(s.checkedAt)) throw new Error("missing_settings");
  const raw = s.settings.parametros_loja?.precos_marmita;
  const weights = ["200g", "300g", "400g"] as const;
  if (raw != null) for (const w of weights) for (const tier of ["unit", "t5", "t10", "t20"]) {
    const value = raw?.[w]?.[tier];
    if (value == null || !Number.isFinite(Number(value)) || Number(value) <= 0)
      throw new Error("unverified_price_table");
  }
  const table = normalizarPrecosMarmita(raw);
  const products = s.products.filter(p => p.ativo === true && p.visivel_online === true);
  const facts = montarFatosIA(products, s.rates, s.settings, s.groups, s.ingredients);
  const variants: Product[] = [];
  for (const p of products) {
    const type = String(p.tipo_produto ?? "").toLowerCase();
    // These require the checkout's special pricing or stock-key semantics.
    // For now the simulator may explain their existence, not quote or draft them.
    if (["sopa", "complemento", "bebida", "combo"].includes(type) ||
        /combo|sopa|caldo|complemento|bebida|personalizad/i.test(String(p.categorias?.nome ?? p.categoria ?? ""))) continue;
    for (const v of catalogVariants(p, table)) {
      if (!v.orderable || v.stock === null || !Number.isSafeInteger(v.stock) || v.stock <= 0 ||
          v.label !== v.weight || !Number.isFinite(v.price) || v.price <= 0) continue;
      variants.push({ id: p.id, name: p.nome, weight: parseInt(v.weight, 10), available: v.stock, priceCents: Math.round(v.price * 100) });
    }
  }
  const details = products.map((p, i) => {
    const fact = facts.catalogo[i];
    const known = variants.filter(v => v.id === p.id);
    return {
      id: p.id, nome: p.nome, tipo: p.tipo_produto, categoria: fact.categoria,
      descricao: fact.descricao, ingredientes: fact.ingredientes,
      tamanhos: fact.tamanhos.map(v => ({
        tamanho: v.tamanho, disponibilidade: v.disponibilidade === "esgotado" ? "esgotado" :
          known.some(k => k.weight + "g" === v.tamanho) ? "em estoque" : "confirmar com equipe",
        nutricao: v.nutricao,
      })),
    };
  });
  return {
    checkedAt: s.checkedAt, products: variants,
    business: {
      catalogo: details, tabelaPrecosMarmitas: table,
      origemTabelaPrecos: raw == null ? "tabela padrão do checkout" : "configuração da loja",
      regraPrecos: "Faixas de marmitas: 1–4 unit; 5–9 t5; 10–19 t10; 20+ t20. Não calcule total final; checkout deve confirmar.",
      cidadesComTaxaCadastrada: s.rates.map(t => ({ cidade: t.cidade, bairro: t.bairro, taxaBase: Number(t.valor) })),
      avisoEntrega: "Taxas base não são frete final. Confirme datas, mínimos, descontos e disponibilidade de entrega com equipe até integrar checkout.",
      pagamentos: facts.pagamentos, enderecoLoja: facts.endereco, horariosLoja: facts.horariosLoja,
      site: facts.site, cashback: facts.cashback,
      aviso: "Somente variantes da lista products podem ser recomendadas como disponíveis ou incluídas no rascunho. Demais produtos, personalizadas, promoções, cupons e valores finais exigem confirmação. Não invente.",
    },
  };
}
