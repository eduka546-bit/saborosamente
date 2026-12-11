import { createClient } from "https://esm.sh/@supabase/supabase-js@2.117.2";
import { previewV2, type Incoming, type Turn } from "../../../src/lib/whatsapp-ia-v2/core.ts";
import { loadV2Facts } from "../_shared/whatsapp-ia-v2-facts.ts";
import { createModel } from "../../../src/lib/whatsapp-ia-v2/model.ts";
import { fictionalPurchaseMemory, purchaseMemoryContext } from "../../../src/lib/whatsapp-ia-v2/purchase-memory.ts";
import { transcribeRecording } from "../../../src/lib/whatsapp-ia-v2/transcription.ts";
import { parsePilotConfig, maskPilotNumber } from "../../../src/lib/whatsapp-ia-v2/pilot-config.ts";
import { startPossession, authorizedHistorySender } from "../../../src/lib/whatsapp-ia-v2/pilot-possession-flow.ts";
import { isChallengeText } from "../../../src/lib/whatsapp-ia-v2/pilot-possession.ts";
import { createPossessionStore } from "../_shared/whatsapp-ia-v2-possession-store.ts";
import { loadVerifiedPurchaseHistory } from "../_shared/whatsapp-ia-v2-purchase-history.ts";

// Isolated ADMIN-ONLY simulator. No real customer lookup, WhatsApp API,
// order creation, persistence, or automatic deployment.
const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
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
  try {
    const token = req.headers.get("Authorization")?.match(/^Bearer (.+)$/i)?.[1];
    if (!token) return json({ error: "Sessão necessária." }, 401);
    const url = Deno.env.get("SUPABASE_URL");
    const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    const modelKey = Deno.env.get("OPENAI_API_KEY");
    if (!url || !key) return json({ error: "Simulador não configurado." }, 503);
    const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: auth, error: authError } = await db.auth.getUser(token);
    if (authError || !auth.user) return json({ error: "Sessão inválida." }, 401);
    const { data: role, error: roleError } = await db.from("user_roles").select("role")
      .eq("user_id", auth.user.id).eq("role", "admin").maybeSingle();
    if (roleError || !role) return json({ error: "Acesso administrativo necessário." }, 403);
    // Bounded JSON intake, including base64 for short fictional audio tests.
    const maxBody = 2_810_000;
    if (Number(req.headers.get("Content-Length") || 0) > maxBody) return json({ error: "Entrada muito grande." }, 413);
    const reader = req.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (reader) {
      while (true) {
        const next = await reader.read();
        if (next.done) break;
        size += next.value.byteLength;
        if (size > maxBody) { await reader.cancel(); return json({error:"Entrada muito grande."},413); }
        chunks.push(next.value);
      }
    }
    const bytes = new Uint8Array(size);
    let offset=0;
    for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.byteLength;}
    const raw = new TextDecoder().decode(bytes);
    let body: any;
    try { body = JSON.parse(raw); } catch { return json({ error: "JSON inválido." }, 400); }
    if (body?.mode === "transcribe") {
      if (Deno.env.get("WHATSAPP_IA_V2_SIMULATOR_ENABLED") === "false" || !modelKey?.trim())
        return json({error:"Laboratório ou modelo indisponível."},503);
      if (body.syntheticOnly !== true || typeof body.audio !== "string" ||
          body.audio.length > 2_796_204 || !/^[A-Za-z0-9+/]+={0,2}$/.test(body.audio) ||
          typeof body.mime !== "string" || body.mime.length > 100)
        return json({error:"Selecione uma gravação de teste de até 2 MB, sem dados pessoais."},400);
      try {
        const binary=atob(body.audio);
        if(binary.length>2*1024*1024) return json({error:"Áudio maior que 2 MB."},413);
        const data=Uint8Array.from(binary,c=>c.charCodeAt(0));
        const transcript=await transcribeRecording(new Blob([data],{type:body.mime}),{
          apiKey:modelKey,model:Deno.env.get("WHATSAPP_IA_V2_TRANSCRIPTION_MODEL")
        });
        return json({simulation:true,sent:false,createdOrder:false,transcript});
      } catch { return json({error:"Não foi possível transcrever a gravação de teste. Confira o formato e tente novamente."},422); }
    }
    if (size > 64_000) return json({error:"Entrada muito grande."},413);
    // Proof feature remains disabled until the migration and signed capture are validated.
    const possessionEnabled = Deno.env.get("WHATSAPP_IA_V2_POSSESSION_ENABLED") === "true";
    if (["pilot_challenge","pilot_proof_status"].includes(body?.mode)) {
      if (!possessionEnabled) return json({error:"Verificação de posse ainda indisponível."},503);
      if (body.ownNumberConfirmed !== true || body.historyConsent !== true)
        return json({error:"Confirme seu número e autorize a consulta ao histórico de compras."},400);
      const store=createPossessionStore(db);
      if(body.mode==="pilot_challenge"){
        const challenge=await startPossession(auth.user.id,true,store);
        return json({challenge,sent:false,createdOrder:false});
      }
      const verified=await authorizedHistorySender(auth.user.id,true,store);
      return json({verified:!!verified,sent:false,createdOrder:false});
    }
    // Separate, explicitly opted-in test of the administrator's own number.
    // No WhatsApp sending, no order creation, no webhook changes.
    if (["pilot_status","pilot_config","pilot_preview"].includes(body?.mode)) {
      const { data: current, error: readError } = await db.from("whatsapp_ia_v2_pilot_settings")
        .select("mode,number,expires_at").eq("id",1).single();
      if (readError || !current) return json({error:"Configuração do piloto indisponível."},503);
      if (body.mode === "pilot_config") {
        const parsed = parsePilotConfig(body.config);
        if (!parsed || (parsed.mode === "shadow" && body.ownNumberConfirmed !== true))
          return json({error:"Confirme que é seu próprio número e informe DDI 55, DDD e número."},400);
        if (parsed.mode === "shadow") {
          const {data:conv,error} = await db.from("whatsapp_conversas").select("id").eq("telefone",parsed.number).maybeSingle();
          if (error || !conv) return json({error:"Envie antes uma mensagem ao WhatsApp da loja a partir desse número."},400);
        }
        const expires_at = parsed.mode === "shadow" ? new Date(Date.now()+24*60*60_000).toISOString() : null;
        const {error} = await db.from("whatsapp_ia_v2_pilot_settings").update({
          mode:parsed.mode,number:parsed.number,expires_at,updated_at:new Date().toISOString()
        }).eq("id",1);
        if(error) return json({error:"Não foi possível salvar o piloto."},503);
        return json({pilot:{mode:parsed.mode,maskedNumber:maskPilotNumber(parsed.number),expiresAt:expires_at},sent:false});
      }
      const active = current.mode === "shadow" && !!current.number &&
        Date.parse(String(current.expires_at)) > Date.now();
      if (body.mode === "pilot_status") return json({pilot:{
        mode:active?"shadow":"off",maskedNumber:active?maskPilotNumber(current.number):null,
        expiresAt:active?current.expires_at:null},sent:false});
      if (!active || body.ownNumberConfirmed !== true) return json({error:"Autorize seu número para este teste."},403);
      if (!modelKey?.trim() || Deno.env.get("WHATSAPP_IA_V2_SIMULATOR_ENABLED") === "false")
        return json({error:"Modelo ou laboratório indisponível."},503);
      const {data:global,error:globalError} = await db.from("agente_config").select("ativo").maybeSingle();
      if (globalError || global?.ativo !== false) return json({error:"Mantenha a IA geral desligada durante o piloto."},409);
      const {data:conv,error:convError} = await db.from("whatsapp_conversas")
        .select("id,mensagens,modo").eq("telefone",current.number).maybeSingle();
      if (convError || !conv || !Array.isArray(conv.mensagens))
        return json({error:"Conversa de teste indisponível."},503);
      // Manual preview does not require changing the conversation from human mode.
      // No actual message is sent; the current mode remains untouched.
      const last = conv.mensagens.at(-1);
      const age = Date.now()-Date.parse(String(last?.timestamp));
      if (last?.role !== "user" || last.automatica_externa === true || last.media_type ||
          last.media_path || last.whatsapp_media_id || typeof last.whatsapp_message_id !== "string" ||
          !last.whatsapp_message_id.startsWith("wamid.") || !validText(last.content) || isChallengeText(last.content) ||
          !Number.isFinite(age) || age < 0 || age > 5*60_000)
        return json({error:"Envie uma nova mensagem de texto fictícia pelo seu WhatsApp e tente novamente em até 5 minutos."},409);
      let historySender:string|null=null;
      if(body.historyConsent===true){
        if(!possessionEnabled)return json({error:"Histórico real ainda indisponível."},503);
        historySender=await authorizedHistorySender(auth.user.id,true,createPossessionStore(db));
        if(historySender!==current.number)return json({error:"Verifique a posse do seu número primeiro."},403);
      }
      const result = await previewV2({conversationId:"own-number-preview",
        messages:[{id:"own-test",kind:"text",text:last.content}],history:[],
        humanActive:false,automaticExternal:false,marketingOptOut:true,voiceEnabled:false,preference:"text"
      }, {now:Date.now,loadFacts:async()=>{
          const facts=await loadV2Facts(db);
          if(historySender){
            const confirmedSender=await authorizedHistorySender(auth.user.id,true,createPossessionStore(db));
            if(confirmedSender!==historySender)throw Error("proof_changed");
            const memory=await loadVerifiedPurchaseHistory(db,historySender,facts.products,Date.now());
            const stillAuthorized=await authorizedHistorySender(auth.user.id,true,createPossessionStore(db));
            if(stillAuthorized!==historySender)throw Error("proof_changed");
            facts.customerSummary=purchaseMemoryContext(memory);
          }
          return facts;
        },propose:createModel({
        apiKey:modelKey,model:Deno.env.get("WHATSAPP_IA_V2_MODEL")
      })});
      const {data:check,error:checkError} = await db.from("whatsapp_ia_v2_pilot_settings")
        .select("mode,number,expires_at").eq("id",1).single();
      if(checkError || check?.mode !== "shadow" || check.number !== current.number ||
        check.expires_at !== current.expires_at || Date.parse(String(check.expires_at))<=Date.now())
        return json({error:"Autorização alterada; prévia descartada."},409);
      const [latest, latestGlobal] = await Promise.all([
        db.from("whatsapp_conversas").select("modo,mensagens").eq("id",conv.id).maybeSingle(),
        db.from("agente_config").select("ativo").maybeSingle(),
      ]);
      if(latest.error || latestGlobal.error || latestGlobal.data?.ativo !== false || latest.data?.modo !== conv.modo ||
        JSON.stringify(latest.data?.mensagens) !== JSON.stringify(conv.mensagens))
        return json({error:"A conversa mudou durante o teste; prévia descartada."},409);
      if(historySender && await authorizedHistorySender(auth.user.id,true,createPossessionStore(db))!==historySender)
        return json({error:"Verificação alterada; prévia descartada."},409);
      return json({pilotPreview:true,sent:false,createdOrder:false,result});
    }
    // Administrative diagnostics never calls the model or exposes raw records.
    if (body?.mode === "diagnostics") {
      try {
        const facts = await loadV2Facts(db);
        return json({ simulation: true, sent: false, createdOrder: false, diagnostics: {
          catalogReady: true, availableVariants: facts.products.length,
          priceSource: facts.business.origemTabelaPrecos, modelConfigured: Boolean(modelKey?.trim()),
          simulatorEnabled: Deno.env.get("WHATSAPP_IA_V2_SIMULATOR_ENABLED") !== "false",
        } });
      } catch { return json({ error: "Não foi possível validar o catálogo atual." }, 503); }
    }
    // Admin-only laboratory; explicit false is the emergency kill switch.
    // This flag is unrelated to the global agent and live pilot.
    if (Deno.env.get("WHATSAPP_IA_V2_SIMULATOR_ENABLED") === "false")
      return json({ error: "Simulador V2 desativado." }, 503);
    if (!modelKey?.trim()) return json({ error: "Modelo não configurado." }, 503);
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
        const facts = await loadV2Facts(db);
        if (body.fictionalReturningCustomer === true) facts.customerSummary = purchaseMemoryContext(fictionalPurchaseMemory(facts.products));
        return facts;
      },
    });
    return json({ simulation: true, sent: false, createdOrder: false, result });
  } catch {
    return json({ error: "Não foi possível executar a simulação." }, 503);
  }
});
