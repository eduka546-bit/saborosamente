import { createClient } from "https://esm.sh/@supabase/supabase-js@2.112.0";
import { authorizationError, authorizeAdminOrService } from "../_shared/authorization.ts";
import { normalizarTelefoneBrasileiro } from "../../../src/lib/whatsapp-ia-privacy.ts";
import { validarModeloAvisoManual, personalizarManual } from "../../../src/lib/whatsapp-campaign-manual.ts";

const WHATSAPP_TOKEN = Deno.env.get("WHATSAPP_TOKEN")!;
const WHATSAPP_PHONE_NUMBER_ID = Deno.env.get("WHATSAPP_PHONE_NUMBER_ID")!;
const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;
const WHATSAPP_API_VERSION = Deno.env.get("WHATSAPP_API_VERSION") || "v25.0";
const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

const DELAY_MS = 2000;
const BATCH_SIZE = 20;
const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

type Template = { manual?: boolean; document_url?: string; snapshot?: string;  name: string; language: string; variaveis: string[]; headerFormat?: string | null; category?: string; aviso_entrega?: boolean; data_entrega?: string };
type Payload = {
  campanha_id: string;
  contatos: string[];
  mensagem: string;
  imagem_url: string | null;
  video_url: string | null;
  midia_tipo: string;
  template?: Template | null;
  media_id?: string | null;
  document_url?: string | null;
  action?: "validar_midia" | "cancelar" | "reincluir_falhas" | "excluir" | "prever_avisos" | "enviar_avisos" | "registrar_solicitacao_anterior" | "retomar_avisos";
  solicitacao_anterior?: { telefone:string; nome?:string; cidade:string; evidencia:string; data:string; solicitacao_especifica:boolean };
  cidades?: string[];
  nome_campanha?: string;
  confirmar_rota?: boolean;
  manual?: Template;
};
type Resultado = { sucesso: boolean; erro?: string; metaMessageId?: string; codigo?: number };

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function resultadoMeta(res: Response, fallback: string): Promise<Resultado> {
  const json = await res.json().catch(() => ({})) as { error?: { message?: string; code?: number }; messages?: { id?: string }[] };
  if (res.ok) return { sucesso: true, metaMessageId: json.messages?.[0]?.id };
  return { sucesso: false, erro: json.error?.message || fallback, codigo: json.error?.code };
}


/** Lê apenas os descritores de codecs da estrutura MP4 (stsd).
 * Nunca procurar strings em mdat: vídeo H.264 pode conter "hvc1" nos bytes comprimidos. */
function extrairCodecsMp4(bytes: Uint8Array): string[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ascii = (pos: number) => String.fromCharCode(bytes[pos], bytes[pos + 1], bytes[pos + 2], bytes[pos + 3]);
  const codecs: string[] = [];
  const containers = new Set(["moov", "trak", "mdia", "minf", "stbl"]);

  function lerCaixas(inicio: number, fim: number, nivel: number) {
    if (nivel > 8) return;
    let pos = inicio;
    while (pos + 8 <= fim) {
      let tamanho = view.getUint32(pos);
      const tipo = ascii(pos + 4);
      let cabecalho = 8;
      if (tamanho === 1) {
        if (pos + 16 > fim) return;
        const estendido = view.getBigUint64(pos + 8);
        if (estendido > BigInt(Number.MAX_SAFE_INTEGER)) return;
        tamanho = Number(estendido);
        cabecalho = 16;
      } else if (tamanho === 0) {
        tamanho = fim - pos;
      }
      if (tamanho < cabecalho || pos + tamanho > fim) return;
      const inicioConteudo = pos + cabecalho;
      const fimConteudo = pos + tamanho;
      if (tipo === "stsd" && inicioConteudo + 8 <= fimConteudo) {
        const qtd = Math.min(view.getUint32(inicioConteudo + 4), 100);
        let amostra = inicioConteudo + 8;
        for (let i = 0; i < qtd; i++) {
          if (amostra + 8 > fimConteudo) break;
          const tamanhoAmostra = view.getUint32(amostra);
          if (tamanhoAmostra < 8 || amostra + tamanhoAmostra > fimConteudo) break;
          codecs.push(ascii(amostra + 4));
          amostra += tamanhoAmostra;
        }
      } else if (containers.has(tipo)) {
        lerCaixas(inicioConteudo, fimConteudo, nivel + 1);
      }
      pos += tamanho;
    }
  }

  lerCaixas(0, bytes.byteLength, 0);
  return codecs;
}

/** Registra mídia do bucket próprio na Meta ANTES de enviar aos destinatários. */
async function registrarMidiaMeta(url: string, tipo: "image" | "video" | "document"): Promise<string> {
  const raiz = SUPABASE_URL.endsWith("/") ? SUPABASE_URL.slice(0, -1) : SUPABASE_URL;
  const prefixo = raiz + "/storage/v1/object/public/campanhas/";
  if (!url.startsWith(prefixo)) throw new Error("A mídia deve estar no armazenamento de campanhas do site.");
  const caminho = decodeURIComponent(url.slice(prefixo.length));
  if (!caminho || caminho.includes("..") || caminho.includes("?") || caminho.includes("#")) throw new Error("Caminho de mídia inválido.");
  const { data, error } = await supabase.storage.from("campanhas").download(caminho);
  if (error || !data) throw new Error("Não foi possível abrir a mídia cadastrada: " + (error?.message || "arquivo não encontrado"));
  const mime = (data.type || "").split(";")[0].trim().toLowerCase();
  const permitido = tipo === "document" ? ["application/pdf"] : tipo === "video" ? ["video/mp4"] : ["image/jpeg", "image/png"];
  if (!permitido.includes(mime)) throw new Error("Formato inválido (" + (mime || "desconhecido") + "). Use " + (tipo === "document" ? "PDF" : tipo === "video" ? "MP4 H.264/AAC" : "JPG ou PNG") + ".");
  if (data.size > (tipo === "document" ? 20 : tipo === "video" ? 16 : 5) * 1024 * 1024) throw new Error("A mídia ultrapassa o limite permitido pelo WhatsApp.");
  const bytes = new Uint8Array(await data.arrayBuffer());
  if (tipo === "video") {
    const codecs = extrairCodecsMp4(bytes);
    if (!codecs.includes("avc1") && !codecs.includes("avc3")) {
      throw new Error("O vídeo precisa usar H.264 (AVC). Exporte como MP4 H.264 com áudio AAC.");
    }
    if (["ac-3", "ec-3", "ac-4", "Opus"].some((codec) => codecs.includes(codec))) {
      throw new Error("O áudio do vídeo deve ser AAC. Exporte como MP4 H.264 com áudio AAC.");
    }
    // A Meta fará a validação final do arquivo no endpoint /media.
  }
  const extensao = mime === "application/pdf" ? "pdf" : mime === "video/mp4" ? "mp4" : mime === "image/png" ? "png" : "jpg";
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("type", mime);
  form.append("file", new Blob([bytes], { type: mime }), "campanha." + extensao);
  const response = await fetch("https://graph.facebook.com/" + WHATSAPP_API_VERSION + "/" + WHATSAPP_PHONE_NUMBER_ID + "/media", {
    method: "POST", headers: { Authorization: "Bearer " + WHATSAPP_TOKEN }, body: form,
  });
  const result = await response.json().catch(() => ({})) as { id?: string; error?: { code?: number; message?: string; error_data?: { details?: string } } };
  if (!response.ok || !result.id) {
    const motivo = result.error?.error_data?.details || result.error?.message || ("HTTP " + response.status);
    throw new Error("A Meta recusou a mídia" + (result.error?.code ? " (" + result.error.code + ")" : "") + ": " + motivo);
  }
  return result.id;
}

async function enviar(to: string, mensagem: string, imagem: string | null, video: string | null, template?: Template | null, mediaId?: string | null): Promise<Resultado> {
  const url = `https://graph.facebook.com/${WHATSAPP_API_VERSION}/${WHATSAPP_PHONE_NUMBER_ID}/messages`;
  const headers = { Authorization: `Bearer ${WHATSAPP_TOKEN}`, "Content-Type": "application/json" };

  if (template) {
    const components: Record<string, unknown>[] = [];
    if (template.variaveis.length) {
      components.push({ type: "body", parameters: template.variaveis.map((v) => ({ type: "text", text: v })) });
    }
    if (template.headerFormat === "IMAGE") {
      if (!imagem) return { sucesso: false, erro: "Este template exige uma imagem no cabeçalho." };
      components.push({ type: "header", parameters: [{ type: "image", image: mediaId ? { id: mediaId } : { link: imagem } }] });
    }
    if (template.headerFormat === "VIDEO") {
      if (!video) return { sucesso: false, erro: "Este template exige um vídeo no cabeçalho." };
      components.push({ type: "header", parameters: [{ type: "video", video: mediaId ? { id: mediaId } : { link: video } }] });
    }
    if (template.headerFormat === "DOCUMENT") {
      if (!template.document_url) return { sucesso: false, erro: "Este template exige um PDF no cabeçalho." };
      components.push({ type: "header", parameters: [{ type: "document", document: mediaId ? { id: mediaId } : { link: template.document_url } }] });
    }
    const body = {
      messaging_product: "whatsapp",
      to,
      type: "template",
      template: {
        name: template.name,
        language: { code: template.language },
        components: components.length ? components : undefined,
      },
    };
    return resultadoMeta(await fetch(url, { method: "POST", headers, body: JSON.stringify(body) }), "Erro ao enviar template");
  }

  if (video) {
    const body = { messaging_product: "whatsapp", to, type: "video", video: { ...(mediaId ? { id: mediaId } : { link: video }), caption: mensagem } };
    const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(body) });
    if (res.ok) return resultadoMeta(res, "Erro ao enviar vídeo");
    const fallback = { messaging_product: "whatsapp", to, type: "document", document: { link: video, caption: mensagem, filename: "video.mp4" } };
    return resultadoMeta(await fetch(url, { method: "POST", headers, body: JSON.stringify(fallback) }), "Erro ao enviar vídeo");
  }

  if (imagem) {
    const body = { messaging_product: "whatsapp", to, type: "image", image: { ...(mediaId ? { id: mediaId } : { link: imagem }), caption: mensagem } };
    return resultadoMeta(await fetch(url, { method: "POST", headers, body: JSON.stringify(body) }), "Erro ao enviar imagem");
  }

  const body = { messaging_product: "whatsapp", to, type: "text", text: { body: mensagem } };
  return resultadoMeta(await fetch(url, { method: "POST", headers, body: JSON.stringify(body) }), "Erro ao enviar texto");
}


function respostaJson(dados: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(dados), { status, headers: { "Content-Type": "application/json", ...CORS_HEADERS } });
}

/** Ações administrativas não enviam mensagens e exigem autorização de administrador. */
async function gerenciarCampanha(id: string, acao: "cancelar" | "reincluir_falhas" | "excluir"): Promise<Response> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return respostaJson({ error: "Identificador da campanha inválido." }, 400);
  const { data: campanha, error } = await supabase.from("campanhas_whatsapp")
    .select("id,status,template_config").eq("id", id).maybeSingle();
  if (error) throw error;
  if (!campanha) return respostaJson({ error: "Campanha não encontrada." }, 404);

  if (acao === "cancelar") {
    const { data: alterada, error: cancelarErro } = await supabase.from("campanhas_whatsapp")
      .update({ status: "cancelada", updated_at: new Date().toISOString() })
      .eq("id", id).in("status", ["rascunho", "enviando", "pausada", "erro"])
      .select("id").maybeSingle();
    if (cancelarErro) throw cancelarErro;
    if (!alterada) return respostaJson({ error: "Esta campanha já está concluída ou cancelada." }, 409);
    return respostaJson({ success: true, status: "cancelada" });
  }

  if (acao === "excluir") {
    const { data: excluida, error: excluirErro } = await supabase.from("campanhas_whatsapp")
      .delete().eq("id", id).neq("status", "enviando").select("id").maybeSingle();
    if (excluirErro) throw excluirErro;
    if (!excluida) return respostaJson({ error: "Cancele ou pause a campanha antes de excluí-la." }, 409);
    return respostaJson({ success: true, excluida: true });
  }

  if(campanha.template_config?.aviso_entrega===true) {
    if(!["pausada","erro","enviada"].includes(campanha.status) || campanha.template_config.data_entrega!==amanhaLocal().data) return respostaJson({error:"Aviso com data vencida ou campanha indisponível."},409);
    const {data,error}=await supabase.rpc("whatsapp_reincluir_falhas_pagamento",{p_campanha:id});
    if(error) throw error;
    if(!data) return respostaJson({error:"Nenhuma falha de pagamento confirmada e ainda não reincluída. Tentativas incertas não serão repetidas."},409);
    return respostaJson({success:true,status:"pausada",reincluidos:data});
  }
  if (!["pausada", "erro", "enviada"].includes(campanha.status)) {
    return respostaJson({ error: "Pause a campanha antes de reincluir falhas. Campanhas canceladas não podem ser retomadas." }, 409);
  }
  const { count, error: contagemErro } = await supabase.from("campanhas_whatsapp_envios")
    .select("id", { count: "exact", head: true }).eq("campanha_id", id).eq("status", "falhou");
  if (contagemErro) throw contagemErro;
  if (!count) return respostaJson({ error: "Esta campanha não possui contatos com falha para reincluir." }, 409);
  const { data: reaberta, error: reabrirErro } = await supabase.from("campanhas_whatsapp")
    .update({ status: "pausada", updated_at: new Date().toISOString() })
    .eq("id", id).in("status", ["pausada", "erro", "enviada"]).select("id").maybeSingle();
  if (reabrirErro) throw reabrirErro;
  if (!reaberta) return respostaJson({ error: "A campanha mudou de estado. Atualize a página." }, 409);

  const { data: reabertas, error: falhasErro } = await supabase.from("campanhas_whatsapp_envios")
    .update({ status: "pendente", erro_mensagem: null, enviado_em: null, meta_message_id: null })
    .eq("campanha_id", id).eq("status", "falhou").select("id");
  if (falhasErro) throw falhasErro;
  const { error: contadorErro } = await supabase.from("campanhas_whatsapp")
    .update({ contatos_falhados: 0, updated_at: new Date().toISOString() })
    .eq("id", id).eq("status", "pausada");
  if (contadorErro) throw contadorErro;
  return respostaJson({ success: true, status: "pausada", reincluidos: reabertas?.length || 0 });
}

const MODELO_NOME = "utilidade_entrega";
const MODELO_NEUTRO = "utilidade_sem_nome_entrega";
const ROTAS: Record<string,number[]> = {"São Bento do Sul":[1,2,3,4,5,6],"Corupá":[2],"Rio Negrinho":[5],"Campo Alegre":[5],"Piên":[5],"Mafra":[5],"Rio Negro":[5]};
function amanhaLocal() {
  const hoje = new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());
  const n=(tipo:string)=>Number(hoje.find(x=>x.type===tipo)?.value);
  const d=new Date(Date.UTC(n("year"),n("month")-1,n("day")+1));
  return {data:d.toISOString().slice(0,10),dia:d.getUTCDay()};
}
function primeiroNome(nome:unknown) {
  const n=String(nome??"").trim().split(/\s+/)[0]||"";
  return /^[\p{L}][\p{L}'’-]{1,39}$/u.test(n)&&!/^(cliente|contato|desconhecido|sem|whatsapp|null|undefined)$/i.test(n)?n:"";
}
async function modelosAvisosAprovados() {
  const waba = Deno.env.get("WHATSAPP_BUSINESS_ACCOUNT_ID") || "1805105217027535";
  const res = await fetch("https://graph.facebook.com/"+WHATSAPP_API_VERSION+"/"+waba+"/message_templates?limit=100&fields=name,status,language,category,components",{headers:{Authorization:"Bearer "+WHATSAPP_TOKEN}});
  const json = await res.json();
  if(!res.ok || !Array.isArray(json.data)) throw Error("Não foi possível consultar os modelos na Meta.");
  const modelos = json.data.filter((x:any)=>x.language==="pt_BR"&&x.category==="UTILITY"&&x.status==="APPROVED"&&[MODELO_NOME,MODELO_NEUTRO].includes(x.name));
  for(const nome of [MODELO_NOME,MODELO_NEUTRO]) {
    const m=modelos.find((x:any)=>x.name===nome);
    const texto=String(m?.components?.find((x:any)=>x.type==="BODY")?.text||"");
    const vars=[...new Set(texto.match(/\{\{\d+\}\}/g)||[])];
    if(!m || vars.length!==(nome===MODELO_NOME?2:1) || !/amanh[ãa]/i.test(texto) || m.components?.some((x:any)=>x.type==="HEADER"&&["IMAGE","VIDEO","DOCUMENT"].includes(x.format))) throw Error("Modelo de aviso não aprovado como Utilidade ou formato incompatível: "+nome);
  }
  return modelos;
}

/** Manual utility uses the same delivery subscription and reservation rules as automatic notices. */
async function modeloManualAprovado(config: Template) {
  if (!config || typeof config.name !== "string" || !/^[a-z0-9_]{1,512}$/.test(config.name) ||
      typeof config.language !== "string" || !Array.isArray(config.variaveis)) throw Error("Selecione um modelo válido.");
  const waba = Deno.env.get("WHATSAPP_BUSINESS_ACCOUNT_ID") || "1805105217027535";
  const url = new URL("https://graph.facebook.com/"+WHATSAPP_API_VERSION+"/"+waba+"/message_templates");
  url.searchParams.set("name", config.name);
  url.searchParams.set("fields", "name,status,language,category,components");
  const res = await fetch(url, {headers:{Authorization:"Bearer "+WHATSAPP_TOKEN}});
  const json = await res.json();
  if(!res.ok || !Array.isArray(json.data)) throw Error("Não foi possível consultar o modelo na Meta.");
  return validarModeloAvisoManual(json.data,config);
}

async function prepararAvisos(contatos:string[],cidades:string[],manual?:Template) {
  const amanha=amanhaLocal();
  const selecionadas=[...new Set(cidades)].filter(c=>ROTAS[c]?.includes(amanha.dia));
  const bases=[...new Set(contatos.map(normalizarTelefoneBrasileiro).filter((n):n is string=>!!n))];
  const elegiveis:{telefone:string;nome:string;cidade:string;modelo:string}[]=[];
  for(let i=0;i<bases.length;i+=100) {
    const lote=bases.slice(i,i+100);
    const [{data:inscritos,error:e1},{data:bloqueados,error:e2},{data:reservas,error:e3}]=await Promise.all([
      supabase.from("whatsapp_avisos_entrega_numeros").select("numero_base,cidade,nome,ativo").in("numero_base",lote).eq("ativo",true),
      supabase.from("whatsapp_marketing_optout").select("numero_base").in("numero_base",lote),
      supabase.from("whatsapp_avisos_entrega_reservas").select("numero_base").in("numero_base",lote).eq("data_entrega",amanha.data)
    ]);
    if(e1||e2||e3) throw Error("Não foi possível validar as preferências dos destinatários.");
    const bloqueio=new Set([...(bloqueados||[]),...(reservas||[])].map(x=>x.numero_base));
    for(const item of inscritos||[]) if(!bloqueio.has(item.numero_base)&&selecionadas.includes(item.cidade)){
      const nome=primeiroNome(item.nome);
      if (manual && personalizarManual(manual.variaveis,nome,item.cidade).some(v=>!v.trim())) continue;
      elegiveis.push({telefone:"55"+item.numero_base,nome,cidade:item.cidade,modelo:manual?.name || (nome?MODELO_NOME:MODELO_NEUTRO)});
    }
  }
  return {data_entrega:amanha.data,cidades:selecionadas,total:bases.length,elegiveis,excluidos:bases.length-elegiveis.length};
}
async function processar(payload: Payload): Promise<void> {
  const { campanha_id, mensagem, imagem_url, video_url, template, media_id } = payload;
  const { data: estado, error: estadoError } = await supabase.from("campanhas_whatsapp").select("status,template_config").eq("id", campanha_id).single();
  if (estadoError) throw estadoError;
  if (estado?.status !== "enviando") return;
  const config = estado.template_config as Template | null;
  const aviso = config?.aviso_entrega === true;
  let modelosAviso:any[]=[];
  if (aviso) {
    if(config?.data_entrega !== amanhaLocal().data) throw Error("Data do aviso expirou. Crie uma nova campanha.");
    modelosAviso=config?.manual ? [(await modeloManualAprovado(config)).modelo] : await modelosAvisosAprovados();
  } else if (template?.category === "UTILITY" || [MODELO_NOME,MODELO_NEUTRO].includes(template?.name||"")) {
    throw Error("Avisos de entrega exigem o fluxo de validação específico.");
  }

  const { data: envios, error: enviosError } = await supabase
    .from("campanhas_whatsapp_envios")
    .select("id, telefone, cidade_utilidade, modelo_utilidade")
    .eq("campanha_id", campanha_id)
    .eq("status", "pendente")
    .order("created_at")
    .limit(BATCH_SIZE);
  if (enviosError) throw enviosError;

  if (!envios?.length) {
    await finalizar(payload);
    return;
  }

  for (let i = 0; i < envios.length; i++) {
    const { data: atual } = await supabase.from("campanhas_whatsapp").select("status").eq("id", campanha_id).single();
    if (atual?.status !== "enviando") return;
    if (i > 0) await sleep(DELAY_MS);
    const {data:estadoAntes,error:estadoAntesErro}=await supabase.from("campanhas_whatsapp").select("status").eq("id",campanha_id).single();
    if(estadoAntesErro) throw estadoAntesErro;
    if(estadoAntes?.status!=="enviando") return;

    // Respeita descadastro mesmo quando o contato já estava na fila da campanha.
    // Consulta imediatamente antes de cada envio para evitar disparos após PARAR.
    const numeroBase = normalizarTelefoneBrasileiro(envios[i].telefone);
    if (numeroBase) {
      const {data:optOut,error:optOutErro} = await supabase
        .from("whatsapp_marketing_optout").select("numero_base")
        .eq("numero_base",numeroBase).maybeSingle();
      if (optOutErro) throw new Error("Não consegui confirmar preferência de marketing. Envio interrompido por segurança.");
      if (optOut) {
        await supabase.from("campanhas_whatsapp_envios").update({
          status:"bloqueado",
          erro_mensagem:"Contato solicitou descadastro de campanhas no WhatsApp.",
        }).eq("id",envios[i].id).eq("status","pendente");
        continue;
      }
    }
    let modeloIndividual=template;
    if(aviso) {
      const {data:preferencia,error}=await supabase.from("whatsapp_avisos_entrega_numeros").select("nome,cidade,ativo").eq("numero_base",numeroBase||"").maybeSingle();
      if(error) throw Error("Falha ao validar solicitação de aviso.");
      if(!preferencia?.ativo || preferencia.cidade!==envios[i].cidade_utilidade || config?.data_entrega!==amanhaLocal().data || !ROTAS[preferencia.cidade]?.includes(amanhaLocal().dia)) {
        await supabase.from("campanhas_whatsapp_envios").update({status:"bloqueado",erro_mensagem:"Aviso cancelado, cidade alterada ou data inválida."}).eq("id",envios[i].id);
        continue;
      }
      const nome=primeiroNome(preferencia.nome);
      modeloIndividual=config?.manual ? {...config,variaveis:personalizarManual(config.variaveis,nome,preferencia.cidade)} : {name:nome?MODELO_NOME:MODELO_NEUTRO,language:"pt_BR",variaveis:nome?[nome,preferencia.cidade]:[preferencia.cidade]};
      if(modeloIndividual.variaveis.some(v=>!v.trim())) {
        await supabase.from("campanhas_whatsapp_envios").update({status:"bloqueado",erro_mensagem:"Dados necessários para personalizar o aviso ausentes."}).eq("id",envios[i].id).eq("status","pendente");
        continue;
      }
      const {error:reservaErro}=await supabase.from("whatsapp_avisos_entrega_reservas").insert({numero_base:numeroBase,data_entrega:config?.data_entrega,envio_id:envios[i].id});
      if(reservaErro) {
        if(reservaErro.code!=="23505") throw Error("Falha ao reservar aviso único.");
        await supabase.from("campanhas_whatsapp_envios").update({status:"bloqueado",erro_mensagem:"Já existe uma tentativa de aviso para esta data."}).eq("id",envios[i].id).eq("status","pendente");
        continue;
      }
      const modeloMeta=modelosAviso.find(m=>m.name===modeloIndividual?.name);
      const corpo=String(modeloMeta?.components?.find((c:any)=>c.type==="BODY")?.text||"").replace(/\{\{(\d+)\}\}/g,(_m,n)=>modeloIndividual?.variaveis[Number(n)-1]??"");
      const rodape=String(modeloMeta?.components?.find((c:any)=>c.type==="FOOTER")?.text||"");
      const botoes=(modeloMeta?.components?.find((c:any)=>c.type==="BUTTONS")?.buttons||[]).map((b:any)=>({type:b.type,text:b.text,...(b.type==="URL"?{url:b.url}:{})}));
      const {error:registroErro}=await supabase.from("campanhas_whatsapp_envios").update({modelo_utilidade:modeloIndividual.name,nome_utilidade:nome||null,mensagem_personalizada:[corpo,rodape].filter(Boolean).join("\n\n"),botoes_personalizados:botoes}).eq("id",envios[i].id);
      if(registroErro) throw Error("Não foi possível registrar o conteúdo do aviso.");
    }
    const resultado = await enviar(String(envios[i].telefone), mensagem, aviso&&!config?.manual?null:imagem_url, aviso&&!config?.manual?null:video_url, modeloIndividual, aviso&&!config?.manual?null:media_id);
    if (resultado.sucesso) {
      await supabase.from("campanhas_whatsapp_envios").update({
        status: "enviado",
        enviado_em: new Date().toISOString(),
        meta_message_id: resultado.metaMessageId ?? null,
        erro_mensagem: null,
      }).eq("id", envios[i].id);
      if(resultado.metaMessageId) {
        const {data:recibo,error:erroRecibo}=await supabase.from("whatsapp_recibos").select("status,error_code,error_message").eq("whatsapp_message_id",resultado.metaMessageId).maybeSingle();
        if(erroRecibo) throw erroRecibo;
        if(recibo?.status==="falhou") {
          await supabase.from("campanhas_whatsapp_envios").update({status:"falhou",erro_mensagem:recibo.error_message||"Falha informada pela Meta"}).eq("id",envios[i].id);
          if(recibo.error_code===131042) {
            await supabase.from("campanhas_whatsapp").update({status:"pausada",updated_at:new Date().toISOString()}).eq("id",campanha_id).eq("status","enviando");
            return;
          }
        }
      }
    } else {
      await supabase.from("campanhas_whatsapp_envios").update({
        status: "falhou",
        erro_mensagem: resultado.erro,
      }).eq("id", envios[i].id);
      if(resultado.codigo===131042 || /business eligibility payment issue/i.test(resultado.erro||"")) {
        await supabase.from("campanhas_whatsapp").update({status:"pausada",updated_at:new Date().toISOString()}).eq("id",campanha_id).eq("status","enviando");
        return;
      }
    }
  }

  const { data: aindaPendentes } = await supabase
    .from("campanhas_whatsapp_envios")
    .select("id")
    .eq("campanha_id", campanha_id)
    .eq("status", "pendente")
    .limit(1);

  if (aindaPendentes?.length) {
    const response = await fetch(`${SUPABASE_URL}/functions/v1/whatsapp-campanha-enviar`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${SUPABASE_SERVICE_ROLE_KEY}`,
        apikey: SUPABASE_SERVICE_ROLE_KEY,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(payload),
    });
    if (!response.ok) throw new Error(`Próximo lote falhou: ${response.status}`);
  } else {
    await finalizar(payload);
  }
}

async function finalizar(payload: Payload): Promise<void> {
  const { campanha_id } = payload;
  const [{ count: enviados }, { count: falhados }] = await Promise.all([
    supabase.from("campanhas_whatsapp_envios").select("id", { count: "exact", head: true }).eq("campanha_id", campanha_id).in("status", ["enviado", "entregue", "lido"]),
    supabase.from("campanhas_whatsapp_envios").select("id", { count: "exact", head: true }).eq("campanha_id", campanha_id).eq("status", "falhou"),
  ]);
  const { data: estado } = await supabase.from("campanhas_whatsapp").select("status").eq("id", campanha_id).single();
  if (estado?.status !== "enviando") return;
  await supabase.from("campanhas_whatsapp").update({
    status: "enviada",
    contatos_enviados: enviados ?? 0,
    contatos_falhados: falhados ?? 0,
    updated_at: new Date().toISOString(),
  }).eq("id", campanha_id).eq("status", "enviando");
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS_HEADERS });
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });

  let campanha_id = "";
  try {
    const authorization = await authorizeAdminOrService(req);
    if (!authorization.ok) return authorizationError(authorization, CORS_HEADERS);

    const body = await req.json() as Payload;
    campanha_id = body.campanha_id;
    if (body.action === "cancelar" || body.action === "reincluir_falhas" || body.action === "excluir") {
      return await gerenciarCampanha(campanha_id, body.action);
    }
    if (body.action === "validar_midia") {
      const tipo = body.midia_tipo === "video" ? "video" : body.midia_tipo === "imagem" ? "image" : body.midia_tipo === "documento" ? "document" : null;
      const midiaUrl = tipo === "document" ? body.document_url : tipo === "video" ? body.video_url : body.imagem_url;
      if (!tipo || !midiaUrl) return new Response(JSON.stringify({ error: "Escolha uma mídia válida." }), { status: 400, headers: { "Content-Type": "application/json", ...CORS_HEADERS } });
      try {
        const media_id = await registrarMidiaMeta(midiaUrl, tipo);
        return new Response(JSON.stringify({ success: true, media_id }), { status: 200, headers: { "Content-Type": "application/json", ...CORS_HEADERS } });
      } catch (e) {
        return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "Não foi possível validar a mídia." }), { status: 422, headers: { "Content-Type": "application/json", ...CORS_HEADERS } });
      }
    }
    if(body.action==="registrar_solicitacao_anterior") {
      if(authorization.caller!=="admin") return respostaJson({error:"Apenas administrador autenticado."},403);
      const dado=body.solicitacao_anterior;
      const numero=normalizarTelefoneBrasileiro(dado?.telefone);
      const evidencia=String(dado?.evidencia||"").trim();
      const data=String(dado?.data||"");
      const dataValida=/^\d{4}-\d{2}-\d{2}$/.test(data)&&!Number.isNaN(Date.parse(data))&&new Date(data+"T00:00:00Z").toISOString().slice(0,10)===data&&data<=new Date().toISOString().slice(0,10);
      if(!numero||!dado||!ROTAS[dado.cidade]||!dataValida||evidencia.length<12||evidencia.length>500||dado.solicitacao_especifica!==true) return respostaJson({error:"Informe número, cidade, data e referência verificável da solicitação específica anterior."},400);
      const {data:bloqueado,error:erroBloqueio}=await supabase.from("whatsapp_marketing_optout").select("numero_base").eq("numero_base",numero).maybeSingle();
      if(erroBloqueio) throw Error("Falha ao verificar descadastro.");
      if(bloqueado) return respostaJson({error:"Número descadastrado. Não é possível importar autorização anterior."},409);
      const {error}=await supabase.from("whatsapp_avisos_entrega_numeros").insert({numero_base:numero,nome:String(dado.nome||"").slice(0,120),cidade:dado.cidade,ativo:true,origem:"autorizacao_anterior_documentada",evidencia:data+" | "+evidencia,atualizado_em:new Date().toISOString()});
      if(error?.code==="23505") return respostaJson({error:"Já existe preferência para este número. Uma autorização anterior não pode sobrescrever preferência atual ou cancelamento."},409);
      if(error) throw Error("Não foi possível registrar a solicitação anterior.");
      return respostaJson({success:true});
    }
    if(body.action==="retomar_avisos") {
      if(authorization.caller!=="admin" || body.confirmar_rota!==true || !/^[0-9a-f-]{36}$/i.test(campanha_id)) return respostaJson({error:"Confirmação administrativa da rota obrigatória."},400);
      const {data:c,error}=await supabase.from("campanhas_whatsapp").select("status,template_config,mensagem,imagem_url,video_url,midia_tipo").eq("id",campanha_id).single();
      if(error) throw error;
      if(!c?.template_config?.aviso_entrega || !["pausada","erro"].includes(c.status) || c.template_config.data_entrega!==amanhaLocal().data) return respostaJson({error:"Campanha indisponível ou data de entrega vencida."},409);
      if(c.template_config.manual) await modeloManualAprovado(c.template_config); else await modelosAvisosAprovados();
      const {data:pendentes,error:erroFila}=await supabase.from("campanhas_whatsapp_envios").select("telefone").eq("campanha_id",campanha_id).eq("status","pendente").limit(1000);
      if(erroFila) throw erroFila;
      if(!pendentes?.length) return respostaJson({error:"Nenhum envio pendente para retomar."},409);
      const {data:assumida,error:erroEstado}=await supabase.from("campanhas_whatsapp").update({status:"enviando",updated_at:new Date().toISOString()}).eq("id",campanha_id).in("status",["pausada","erro"]).select("id").maybeSingle();
      if(erroEstado) throw erroEstado;
      if(!assumida) return respostaJson({error:"Campanha já está em andamento ou foi alterada."},409);
      const payload:Payload={campanha_id,contatos:pendentes.map(x=>x.telefone),mensagem:c.mensagem,imagem_url:c.imagem_url,video_url:c.video_url,midia_tipo:c.midia_tipo,template:c.template_config};
      EdgeRuntime.waitUntil(processar(payload).catch(async()=>{await supabase.from("campanhas_whatsapp").update({status:"erro",updated_at:new Date().toISOString()}).eq("id",campanha_id).eq("status","enviando");}));
      return respostaJson({success:true,campanha_id,status:"enviando"},202);
    }
    if (body.action === "prever_avisos" || body.action === "enviar_avisos") {
      const contatosAviso=Array.isArray(body.contatos)?body.contatos:[];
      const cidades=Array.isArray(body.cidades)?body.cidades:[];
      if(contatosAviso.length>2000 || !cidades.length || cidades.some(c=>!ROTAS[c])) return respostaJson({error:"Selecione até 2.000 contatos e as cidades da rota."},400);
      const manual = body.manual;
      if(body.action==="enviar_avisos" && manual && !manual.snapshot) return respostaJson({error:"Valide primeiro o template selecionado."},400);
      const modeloManual = manual ? await modeloManualAprovado(manual) : null;
      if(!manual) await modelosAvisosAprovados();
      const previa=await prepararAvisos(contatosAviso,cidades,manual);
      if(body.action==="prever_avisos") return respostaJson({success:true,...previa,modelo_manual:modeloManual?.modelo?.name||null,snapshot:modeloManual?.snapshot||null,corpo:modeloManual?.corpo||null});
      if(body.confirmar_rota!==true || cidades.some(c=>!previa.cidades.includes(c))) return respostaJson({error:"Confirme a rota real de amanhã e selecione apenas cidades atendidas."},400);
      if(!previa.elegiveis.length) return respostaJson({error:"Nenhum destinatário com solicitação de aviso válida para esta rota."},400);
      let mediaId: string|null=null;
      const format=modeloManual?.format;
      const imagemUrl=format==="IMAGE"?body.imagem_url:null;
      const videoUrl=format==="VIDEO"?body.video_url:null;
      const docUrl=format==="DOCUMENT"?manual?.document_url:null;
      const midiaTipo=imagemUrl?"imagem":videoUrl?"video":docUrl?"documento":"nenhuma";
      if(format==="IMAGE"||format==="VIDEO"||format==="DOCUMENT") {
        const url=imagemUrl||videoUrl||docUrl;
        if(!url) return respostaJson({error:"Anexe a mídia exigida pelo modelo."},400);
        mediaId=await registrarMidiaMeta(url,format==="IMAGE"?"image":format==="VIDEO"?"video":"document");
      }
      const config:Template={category:"UTILITY",aviso_entrega:true,data_entrega:previa.data_entrega,name:manual?.name||MODELO_NOME,language:manual?.language||"pt_BR",variaveis:manual?.variaveis||[],...(manual&&modeloManual?{manual:true,headerFormat:format,snapshot:modeloManual.snapshot,...(docUrl?{document_url:docUrl}:{})}:{})};
      const mensagemAviso=modeloManual?.corpo||"Aviso de entrega solicitado pelo cliente — "+previa.data_entrega;
      const {data:campanha,error:e}=await supabase.from("campanhas_whatsapp").insert({nome:String(body.nome_campanha||"Avisos de entrega").slice(0,180),mensagem:mensagemAviso,template_name:config.name,template_config:config,status:"rascunho",midia_tipo:midiaTipo,imagem_url:imagemUrl,video_url:videoUrl,contatos_total:previa.elegiveis.length,contatos_enviados:0,contatos_falhados:0}).select("id").single();
      if(e||!campanha) throw Error("Não foi possível criar a campanha de avisos.");
      campanha_id=campanha.id;
      const {error:filaErro}=await supabase.from("campanhas_whatsapp_envios").insert(previa.elegiveis.map(c=>({campanha_id,telefone:c.telefone,status:"pendente",cidade_utilidade:c.cidade,modelo_utilidade:c.modelo})));
      if(filaErro) throw filaErro;
      const {error:estadoErro}=await supabase.from("campanhas_whatsapp").update({status:"enviando"}).eq("id",campanha_id).eq("status","rascunho");
      if(estadoErro) throw estadoErro;
      const payload:Payload={campanha_id,contatos:previa.elegiveis.map(c=>c.telefone),mensagem:mensagemAviso,imagem_url:imagemUrl,video_url:videoUrl,midia_tipo:midiaTipo,media_id:mediaId,template:config};
      EdgeRuntime.waitUntil(processar(payload).catch(async()=>{await supabase.from("campanhas_whatsapp").update({status:"erro"}).eq("id",campanha_id).eq("status","enviando");}));
      return respostaJson({success:true,campanha_id,total:previa.elegiveis.length,excluidos:previa.excluidos},202);
    }
    const contatos = Array.isArray(body.contatos) ? [...new Set(body.contatos.map((tel) => String(tel).replace(/\D/g, "")))] : [];

    if (!/^[0-9a-f-]{36}$/i.test(campanha_id) || !contatos.length || contatos.length > 2000 || contatos.some((tel) => !/^\d{10,15}$/.test(tel)) || typeof body.mensagem !== "string" || !body.mensagem.trim() || body.mensagem.length > 4096) {
      return new Response(JSON.stringify({ error: "Missing required fields" }), { status: 400, headers: { "Content-Type": "application/json", ...CORS_HEADERS } });
    }

    // Valida a mídia uma única vez, antes de alterar o estado ou iniciar envios.
    // O media_id seguirá também nas chamadas internas dos lotes.
    const midiaUrl = body.midia_tipo === "documento" ? body.template?.document_url : body.midia_tipo === "video" ? body.video_url : body.midia_tipo === "imagem" ? body.imagem_url : null;
    if (midiaUrl && (!body.media_id || !/^[0-9]+$/.test(body.media_id))) {
      try {
        body.media_id = await registrarMidiaMeta(midiaUrl, body.midia_tipo === "documento" ? "document" : body.midia_tipo === "video" ? "video" : "image");
      } catch (e) {
        return new Response(JSON.stringify({ error: e instanceof Error ? e.message : "Não foi possível validar a mídia." }), { status: 422, headers: { "Content-Type": "application/json", ...CORS_HEADERS } });
      }
    }
    const { data: campanha, error: campanhaError } = await supabase.from("campanhas_whatsapp").select("status,template_config").eq("id", campanha_id).single();
    if (campanhaError) throw campanhaError;
    if(campanha.template_config?.aviso_entrega===true && authorization.caller!=="service_role") return respostaJson({error:"Campanhas de avisos não podem ser retomadas manualmente. Gere nova prévia."},409);
    if(campanha.template_config?.aviso_entrega!==true && (campanha.template_config?.category==="UTILITY" || body.template?.category==="UTILITY" || [MODELO_NOME,MODELO_NEUTRO].includes(body.template?.name||""))) return respostaJson({error:"Use o fluxo específico de avisos de entrega."},400);

    if (campanha.status === "rascunho" || campanha.status === "pausada") {
      const { data: assumida, error } = await supabase.from("campanhas_whatsapp")
        .update({ status: "enviando", updated_at: new Date().toISOString() })
        .eq("id", campanha_id)
        .in("status", ["rascunho", "pausada"])
        .select("id")
        .maybeSingle();
      if (error) throw error;
      if (!assumida) return new Response(JSON.stringify({ error: "Esta campanha já está em andamento ou foi concluída." }), { status: 409, headers: { "Content-Type": "application/json", ...CORS_HEADERS } });
    } else if (campanha.status !== "enviando" || authorization.caller !== "service_role") {
      return new Response(JSON.stringify({ error: "Esta campanha já está concluída ou em erro." }), { status: 409, headers: { "Content-Type": "application/json", ...CORS_HEADERS } });
    }

    const { count: fila } = await supabase.from("campanhas_whatsapp_envios").select("id", { count: "exact", head: true }).eq("campanha_id", campanha_id);
    if ((fila ?? 0) === 0) {
      const { error } = await supabase.from("campanhas_whatsapp_envios").insert(contatos.map((telefone) => ({ campanha_id, telefone, status: "pendente" })));
      if (error) throw error;
    }

    const payload: Payload = { ...body, contatos };
    EdgeRuntime.waitUntil(processar(payload).catch(async (error) => {
      console.error("Erro no processamento da campanha:", error);
      await supabase.from("campanhas_whatsapp").update({ status: "erro", updated_at: new Date().toISOString() }).eq("id", campanha_id).eq("status", "enviando");
    }));

    return new Response(JSON.stringify({ success: true, campanha_id, status: "enviando", background: true }), {
      status: 202,
      headers: { "Content-Type": "application/json", ...CORS_HEADERS },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Erro desconhecido";
    console.error("Erro na campanha:", message);
    if (campanha_id) {
      await supabase.from("campanhas_whatsapp").update({ status: "erro", updated_at: new Date().toISOString() }).eq("id", campanha_id).in("status", ["rascunho", "enviando", "pausada", "erro"]);
    }
    return new Response(JSON.stringify({ error: message }), { status: 500, headers: { "Content-Type": "application/json", ...CORS_HEADERS } });
  }
});
