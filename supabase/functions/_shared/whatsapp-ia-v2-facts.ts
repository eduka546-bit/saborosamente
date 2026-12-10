import { buildFacts } from "../../../src/lib/whatsapp-ia-v2/facts.ts";
import type { Facts } from "../../../src/lib/whatsapp-ia-v2/core.ts";

// Shared server-only, read-only commercial snapshot.
export async function loadV2Facts(db: any): Promise<Facts> {
  const checkedAt = Date.now();
  const [products, rates, settings, groups, ingredients] = await Promise.all([
    db.from("produtos").select("id,nome,descricao,ingredientes,tipo_produto,peso,categoria,preco,preco_300g,preco_400g,controle_estoque,estoque_200g,estoque_300g,estoque_400g,ativo,visivel_online,categorias(nome),tabela_nutricional_200g,tabela_nutricional_300g,tabela_nutricional_400g").eq("ativo", true).eq("visivel_online", true).order("nome").limit(1000),
    db.from("delivery_rates").select("cidade,bairro,valor").eq("ativo", true).limit(1000),
    db.from("site_settings").select("parametros_loja,endereco,horarios_funcionamento,payment_methods,meal_flags,card_flags,cashback_ativo,cashback_percentual,cashback_validade_dias,cashback_minimo_uso,cashback_limite_desconto_pct").single(),
    db.from("marmita_grupos").select("id,nome,ativo").eq("ativo", true).limit(1000),
    db.from("marmita_ingredientes").select("grupo_id,nome,modos_preparo,ativo").eq("ativo", true).limit(1000),
  ]);
  if ([products, rates, settings, groups, ingredients].some(r => r.error) ||
      !settings.data || [products, rates, groups, ingredients].some(r => !r.data || r.data.length >= 1000))
    throw new Error("store_data_unavailable");
  return buildFacts({ products: products.data ?? [], rates: rates.data ?? [], settings: settings.data,
    groups: groups.data ?? [], ingredients: ingredients.data ?? [], checkedAt });
}
