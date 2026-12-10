import { createClient } from "https://esm.sh/@supabase/supabase-js@2.117.2";
import { previewV2, type Incoming, type Turn } from "../../../src/lib/whatsapp-ia-v2/core.ts";
import { buildFacts } from "../../../src/lib/whatsapp-ia-v2/facts.ts";
import { createModel } from "../../../src/lib/whatsapp-ia-v2/model.ts";

// Isolated ADMIN-ONLY simulator. No real customer lookup, WhatsApp API,
// order creation, persistence, or automatic deployment.
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" },
});
const validText = (v: unknown): v is string => typeof v === "string" && v.trim().length > 0 && v.length <= 1500;
function validMessage(x: any): x is Incoming {
  return !!x && typeof x.id === "string" && x.id.length > 0 && x.id.length <= 100 &&
    ["text", "audio", "image"].includes(x.kind) && validText(x.text);
}
function validTurn(x: any): x is Turn {
  return !!x && ["customer", "assistant", "human"].includes(x.role) && validText(x.text);
}
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ error: "Método não permitido." }, 405);
  if (Deno.env.get("WHATSAPP_IA_V2_SIMULATOR_ENABLED") !== "true")
    return json({ error: "Simulador V2 desativado." }, 503);
  try {
    const token = req.headers.get("Authorization")?.match(/^Bearer (.+)$/i)?.[1];
    if (!token) return json({ error: "Sessão necessária." }, 401);
    const url = Deno.env.get("SUPABASE_URL");
    const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const modelKey = Deno.env.get("OPENAI_API_KEY");
    if (!url || !key || !modelKey) return json({ error: "Simulador não configurado." }, 503);
    const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: auth, error: authError } = await db.auth.getUser(token);
    if (authError || !auth.user) return json({ error: "Sessão inválida." }, 401);
    const { data: role, error: roleError } = await db.from("user_roles").select("role")
      .eq("user_id", auth.user.id).eq("role", "admin").maybeSingle();
    if (roleError || !role) return json({ error: "Acesso administrativo necessário." }, 403);
    if (Number(req.headers.get("Content-Length") || 0) > 64_000) return json({ error: "Entrada muito grande." }, 413);
    const raw = await req.text();
    if (raw.length > 64_000) return json({ error: "Entrada muito grande." }, 413);
    let body: any;
    try { body = JSON.parse(raw); } catch { return json({ error: "JSON inválido." }, 400); }
    if (body?.syntheticOnly !== true || !Array.isArray(body.messages) ||
        body.messages.length < 1 || body.messages.length > 10 || !body.messages.every(validMessage) ||
        !Array.isArray(body.history) || body.history.length > 30 || !body.history.every(validTurn))
      return json({ error: "Use apenas conversas fictícias, sem dados de clientes, com mensagens e histórico válidos." }, 400);
    const result = await previewV2({
      conversationId: "synthetic-simulation",
      messages: body.messages.map((m: Incoming) => ({ id: m.id, kind: m.kind, text: m.text })),
      history: body.history.map((t: Turn) => ({ role: t.role, text: t.text })),
      humanActive: body.humanActive === true, automaticExternal: body.automaticExternal === true,
      marketingOptOut: body.marketingOptOut === true, voiceEnabled: body.voiceEnabled === true,
      preference: body.preference === "audio" || body.preference === "text" ? body.preference : undefined,
    }, {
      now: Date.now,
      propose: createModel({ apiKey: modelKey, model: Deno.env.get("WHATSAPP_IA_V2_MODEL") }),
      loadFacts: async () => {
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
      },
    });
    return json({ simulation: true, sent: false, createdOrder: false, result });
  } catch {
    return json({ error: "Não foi possível executar a simulação." }, 503);
  }
});
