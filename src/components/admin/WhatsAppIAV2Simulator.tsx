import { useRef, useState } from "react";
import { Bot, Loader2, RotateCcw, Send, ShieldCheck } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import type { Result, Turn } from "@/lib/whatsapp-ia-v2/core";

type Entry = { role: "customer" | "assistant" | "system"; text: string; meta?: string };
const examples = [
  "Oii, tudo bem?\nTem marmita de 300g pra hoje?",
  "Queria 5 marmitas de 300g, quais de frango tem?",
  "Vocês entregam em Rio Negrinho?",
  "Meu pedido veio errado, queria falar com alguém.",
];
const reasons: Record<string, string> = {
  human_active: "Atendimento humano ativo; não responder.",
  external_automation: "Mensagem automática ignorada.",
  model_ignore: "A IA decidiu não responder.",
  human_review: "Encaminhar à equipe.",
  unavailable_variant: "Produto ou tamanho indisponível.",
  insufficient_stock: "Estoque insuficiente.",
  stale_facts: "Dados precisam ser atualizados.",
  dependency_failure: "Não foi possível consultar dados ou modelo.",
  opt_out_requires_persistence: "Pedido de cancelamento; registrar no sistema antes de confirmar.",
  invalid_model_output: "Resposta inválida; revisar.",
  media_not_interpreted: "Mídia não interpretada.",
};
export function WhatsAppIAV2Simulator({ dark }: { dark: boolean }) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [message, setMessage] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const [voice, setVoice] = useState(false);
  const [returning, setReturning] = useState(false);
  const [kind, setKind] = useState<"text" | "audio" | "image">("text");
  const [human, setHuman] = useState(false);
  const [automatic, setAutomatic] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [diagnostics, setDiagnostics] = useState<{ availableVariants: number; priceSource: string; modelConfigured: boolean; simulatorEnabled: boolean } | null>(null);
  const [checking, setChecking] = useState(false);
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const audioInput = useRef<HTMLInputElement>(null);
  const running = useRef(false);
  const seq = useRef(0);
  const border = dark ? "border-white/15" : "border-slate-200";
  const muted = dark ? "text-slate-300" : "text-slate-600";
  const reset = () => { setEntries([]); setMessage(""); setError(""); };
  async function check() {
    if (checking || busy) return;
    setChecking(true); setError(""); setDiagnostics(null);
    try {
      const { data, error } = await supabase.functions.invoke("whatsapp-ia-v2-simulador", { body: { mode: "diagnostics" } });
      if (error || !data?.diagnostics?.catalogReady) throw new Error("Não foi possível verificar as conexões do laboratório.");
      setDiagnostics(data.diagnostics);
    } catch (e) { setError(e instanceof Error ? e.message : "Falha no diagnóstico."); }
    finally { setChecking(false); }
  }
  async function transcribe() {
    if (running.current || checking || !confirmed || !audioFile) return;
    if (!audioFile.type.startsWith("audio/") || audioFile.size === 0 || audioFile.size > 2 * 1024 * 1024) {
      setError("Selecione um áudio de até 2 MB (MP3, OGG, M4A, WAV ou WebM)."); return;
    }
    running.current = true; setBusy(true); setError("");
    try {
      const bytes = new Uint8Array(await audioFile.arrayBuffer());
      let binary = "";
      for (let i=0;i<bytes.length;i+=16384) binary += String.fromCharCode(...bytes.subarray(i,i+16384));
      const {data,error:invokeError} = await supabase.functions.invoke("whatsapp-ia-v2-simulador",{
        body:{mode:"transcribe",syntheticOnly:true,audio:btoa(binary),mime:audioFile.type}
      });
      if(invokeError || data?.sent!==false || data?.simulation!==true || typeof data.transcript!=="string" || !data.transcript.trim()){
        const details=await (invokeError as any)?.context?.json?.().catch(()=>null);
        throw new Error(details?.error||"Não foi possível transcrever o áudio de teste.");
      }
      if(data.transcript.length>1500) throw new Error("A transcrição excedeu 1.500 caracteres. Use uma gravação mais curta.");
      setMessage(data.transcript.replace(/\s*\n\s*/g," "));setKind("audio");
      setAudioFile(null);if(audioInput.current)audioInput.current.value="";
    }catch(e){setError(e instanceof Error?e.message:"Falha na transcrição.");}
    finally{running.current=false;setBusy(false);}
  }
  async function run() {
    if (running.current || !confirmed || !message.trim()) return;
    const parts = message.split(/\n/).map(x => x.trim()).filter(Boolean);
    if (parts.length > 10 || parts.some(x => x.length > 1500)) {
      setError("Use até 10 mensagens de 1.500 caracteres."); return;
    }
    const history: Turn[] = entries.filter(x => x.role !== "system").slice(-30)
      .map(x => ({ role: x.role as Turn["role"], text: x.text.slice(0, 1500) }));
    running.current = true; setBusy(true); setError("");
    const submitted = parts.map(text => ({ role: "customer" as const, text }));
    try {
      const { data, error: invokeError } = await supabase.functions.invoke("whatsapp-ia-v2-simulador", {
        body: { syntheticOnly: true, messages: parts.map(text => ({ id: "sim-" + (++seq.current), kind, text })),
          history, humanActive: human, automaticExternal: automatic, voiceEnabled: voice, fictionalReturningCustomer: returning },
      });
      if (invokeError || !data?.simulation || data.sent !== false || !data.result) {
        const details = await (invokeError as any)?.context?.json?.().catch(() => null);
        throw new Error(details?.error || "Simulador V2 indisponível ou ainda não publicado.");
      }
      const result = data.result as Result;
      let next: Entry;
      if (result.status === "preview") {
        next = { role: "assistant", text: result.proposal.text,
          meta: "Prévia • " + (result.proposal.format === "audio" ? "resposta por voz sugerida (sem gerar áudio)" : "texto") +
            " • intenção: " + result.proposal.intent + " • itens propostos: " + result.proposal.items.length };
      } else {
        next = { role: "system", text: reasons[result.reason] || "Turno não respondido.", meta: result.status };
      }
      setEntries(old => [...old, ...submitted, next]); setMessage("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível simular.");
    } finally {
      running.current = false; setBusy(false);
    }
  }
  return (
    <section className={"wa-v2-panel rounded-xl border p-4 sm:p-5 space-y-4 max-w-4xl mx-auto "+(dark?"wa-v2-dark ":"")+border}>
      <div className="flex items-center gap-2">
        <Bot className="text-[#00a884]" size={24}/>
        <div><h3 className="text-lg font-semibold">Simulador de conversas · IA 2.0</h3>
          <p className={"text-xs " + muted}>Teste respostas, memória fictícia e interpretação de mensagens</p></div>
      </div>
      <div className={"rounded-lg border p-3 flex gap-2 text-xs " + border}>
        <ShieldCheck size={18} className="shrink-0 text-[#00a884]"/>
        <p>Ambiente de simulação. Não envia WhatsApp, não cria pedidos, não ativa a IA global e não consulta históricos reais de clientes.</p>
      </div>
      <details className={"rounded-lg border p-3 space-y-2 " + border}>
        <summary className="cursor-pointer text-sm font-semibold">Diagnóstico das conexões</summary>
        <button type="button" onClick={check} disabled={checking || busy} className="wa-link text-sm font-medium text-[#00a884] disabled:opacity-50">{checking ? "Verificando..." : "Verificar conexões do laboratório"}</button>
        {diagnostics && <div className="text-xs space-y-1"><p>Catálogo conectado: {diagnostics.availableVariants} variantes disponíveis</p><p>Preços: {diagnostics.priceSource}</p><p>Chave do modelo: {diagnostics.modelConfigured ? "configurada (respostas ainda precisam de teste)" : "não configurada"}</p><p>Laboratório: {diagnostics.simulatorEnabled ? "habilitado" : "pausado"}</p></div>}
      </details>
      <label className="flex gap-2 items-start text-sm">
        <input type="checkbox" checked={confirmed} onChange={e => setConfirmed(e.target.checked)} disabled={busy}/>
        Utilizarei apenas mensagens fictícias, sem dados pessoais.
      </label>
      <details className={"rounded-lg border p-3 space-y-2 "+border}>
        <summary className="cursor-pointer text-sm font-semibold">Transcrever uma gravação para simular conversa</summary>
        <p className="wa-muted text-xs leading-relaxed">Envie somente um áudio fictício seu, sem informações pessoais. A gravação é transcrita pela OpenAI e não é enviada ao WhatsApp. Revise o texto antes de simular uma resposta.</p>
        <input ref={audioInput} type="file" accept="audio/ogg,audio/mpeg,audio/mp4,audio/wav,audio/webm,audio/flac,.m4a,.mp3,.ogg,.wav,.webm" disabled={busy||!confirmed}
          onChange={e=>setAudioFile(e.target.files?.[0]??null)} className="block w-full text-sm"/>
        <button type="button" disabled={busy||checking||!confirmed||!audioFile} onClick={transcribe}
          className="wa-primary rounded-lg bg-[#007c66] text-white px-3 py-2 text-sm disabled:opacity-50">Transcrever áudio de teste</button>
      </details>
      <div className="flex flex-wrap gap-2">
        {examples.map((x,i) => <button key={i} type="button" disabled={busy} onClick={() => setMessage(x)}
          className={"rounded-full border px-3 py-1 text-xs disabled:opacity-50 " + border}>{x.split("\n").join(" ").slice(0,52)}{x.length > 52 ? "…" : ""}</button>)}
      </div>
      <div aria-live="polite" className={"min-h-[120px] max-h-[420px] overflow-y-auto space-y-2 rounded-xl border p-3 " + border}>
        {entries.length === 0 && <p className={"text-center text-sm py-6 " + muted}>Comece uma conversa de teste. Cada linha representa uma mensagem consecutiva.</p>}
        {entries.map((e,i) => <div key={i} className={"max-w-[90%] rounded-lg p-2 text-sm whitespace-pre-wrap " +
          (e.role === "customer" ? (dark ? "mr-auto bg-white/10" : "mr-auto bg-slate-100") :
            e.role === "assistant" ? (dark ? "ml-auto bg-emerald-900/50" : "ml-auto bg-emerald-50") :
            "mx-auto border border-amber-500/40")}>
          <span className="block text-[10px] opacity-70 mb-1">{e.role === "customer" ? "Cliente fictício" : e.role === "assistant" ? "IA 2.0" : "Proteção"}</span>
          {e.text}{e.meta && <span className="block mt-1 text-[10px] opacity-70">{e.meta}</span>}
        </div>)}
      </div>
      <textarea value={message} onChange={e => setMessage(e.target.value)} disabled={busy}
        maxLength={15010} rows={4} placeholder="Digite mensagens de teste, uma por linha..."
        className={"w-full rounded-lg border bg-transparent p-3 text-sm " + border}/>
      <details className={"rounded-lg border p-3 space-y-3 "+border}>
        <summary className="cursor-pointer text-sm font-semibold">Cenários e condições de teste</summary>
        <div className="flex flex-wrap gap-3 items-center text-xs">
        <label>Entrada: <select value={kind} onChange={e => setKind(e.target.value as typeof kind)} disabled={busy}
          className={"rounded border p-1 " + (dark ? "bg-slate-800 " : "bg-white ") + border}>
          <option value="text">Texto</option><option value="audio">Áudio transcrito (simulado)</option><option value="image">Imagem descrita (simulada)</option>
        </select></label>
        <label title="Simula compras anteriores usando produtos atualmente disponíveis, sem consultar clientes reais."><input type="checkbox" checked={returning} onChange={e => setReturning(e.target.checked)} disabled={busy}/> Cliente recorrente fictício</label>
        <label><input type="checkbox" checked={voice} onChange={e => setVoice(e.target.checked)} disabled={busy}/> Voz sugerida</label>
        <label><input type="checkbox" checked={human} onChange={e => setHuman(e.target.checked)} disabled={busy}/> Humano ativo</label>
        <label><input type="checkbox" checked={automatic} onChange={e => setAutomatic(e.target.checked)} disabled={busy}/> Mensagem automática</label>
        </div>
      </details>
      {error && <p role="alert" className="text-sm text-red-500">{error}</p>}
      <div className="flex gap-2">
        <button type="button" onClick={reset} disabled={busy} className={"rounded-lg border px-3 py-2 flex items-center gap-2 text-sm " + border}><RotateCcw size={16}/> Reiniciar</button>
        <button type="button" onClick={run} disabled={busy || !confirmed || !message.trim()}
          className="wa-primary rounded-lg bg-[#007c66] text-white px-4 py-2 flex items-center gap-2 text-sm disabled:opacity-50">
          {busy ? <Loader2 className="animate-spin" size={16}/> : <Send size={16}/>} Simular resposta
        </button>
      </div>
    </section>
  );
}
