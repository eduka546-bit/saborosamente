import { useState, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { Result } from "@/lib/whatsapp-ia-v2/core";

type PilotStatus = { mode:"off"|"shadow"; maskedNumber:string|null; expiresAt:string|null };
export function WhatsAppIAV2Pilot({dark}:{dark:boolean}) {
  const [number,setNumber] = useState("");
  const [confirmed,setConfirmed] = useState(false);
  const [status,setStatus] = useState<PilotStatus|null>(null);
  const [result,setResult] = useState<Result|null>(null);
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const [historyConsent,setHistoryConsent] = useState(false);
  const [verified,setVerified] = useState(false);
  const [challenge,setChallenge] = useState<{message:string;expiresAt:number}|null>(null);
  const pending = useRef(false);
  const border = dark ? "border-white/15" : "border-slate-200";
  async function action(mode:"pilot_status"|"pilot_config"|"pilot_preview"|"pilot_challenge"|"pilot_proof_status", off=false) {
    if(pending.current) return;
    pending.current=true;setBusy(true);setError("");setResult(null);
    if(mode==="pilot_config"||mode==="pilot_challenge"){setVerified(false);setChallenge(null);}
    if(mode==="pilot_proof_status")setVerified(false);
    try {
      const body = mode==="pilot_config" ? {mode,ownNumberConfirmed:confirmed,
        config:off?{mode:"off"}:{mode:"shadow",number:number.replace(/\D/g,"")}}
        : {mode,ownNumberConfirmed:confirmed,historyConsent:historyConsent&&(mode!=="pilot_preview"||verified)};
      const {data,error} = await supabase.functions.invoke("whatsapp-ia-v2-simulador",{body});
      if(error || data?.sent!==false) {
        const details=await (error as any)?.context?.json?.().catch(()=>null);
        throw new Error(details?.error || "Não foi possível concluir o teste individual.");
      }
      if(data.pilot) {setStatus(data.pilot);setNumber("");if(mode==="pilot_config"||data.pilot.mode!=="shadow"){setVerified(false);setChallenge(null);}}
      if(mode==="pilot_challenge"&&typeof data.challenge?.message==="string"&&Number.isFinite(data.challenge.expiresAt))setChallenge(data.challenge);
      if(mode==="pilot_proof_status"){setVerified(data.verified===true);if(data.verified===true)setChallenge(null);else setError("Verificação ainda não confirmada. Envie o código pelo número autorizado.");}
      if(data.pilotPreview && data.result) setResult(data.result);
    } catch(e) {setError(e instanceof Error?e.message:"Erro no piloto.");}
    finally{pending.current=false;setBusy(false);}
  }
  return <section className={"wa-v2-panel rounded-xl border p-4 sm:p-5 space-y-3 max-w-4xl mx-auto "+(dark?"wa-v2-dark ":"")+border}>
    <h3 className="text-lg font-semibold">Teste com meu número</h3>
    <p className="wa-muted text-xs leading-relaxed">Selecione apenas seu próprio WhatsApp. A autorização dura 24 horas. Nesta etapa, a IA lê somente a última mensagem de teste e mostra a prévia aqui; não responde no WhatsApp.</p>
    <button type="button" disabled={busy} onClick={()=>action("pilot_status")} className="wa-link text-sm font-semibold text-[#00a884]">Consultar autorização</button>
    {status && <p className="text-sm">{status.mode==="shadow" ? "Número autorizado: "+status.maskedNumber+" • modo silencioso" : "Piloto desligado"}</p>}
    <input value={number} type="tel" inputMode="tel" autoComplete="off" maxLength={22} disabled={busy}
      onChange={e=>setNumber(e.target.value)} placeholder="55 + DDD + seu número"
      className={"w-full rounded-lg border bg-transparent p-2 text-sm "+border}/>
    <label className="flex gap-2 items-start text-sm"><input type="checkbox" disabled={busy} checked={confirmed}
      onChange={e=>setConfirmed(e.target.checked)}/> Confirmo que o número é meu e vou enviar apenas mensagens de teste, sem dados pessoais.</label>
    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={busy||!confirmed||!/^55[1-9]\d{9,10}$/.test(number.replace(/\D/g,""))}
        onClick={()=>action("pilot_config")} className="wa-primary rounded-lg bg-[#007c66] text-white px-3 py-2 text-sm disabled:opacity-50">Autorizar meu número</button>
      <button type="button" disabled={busy} onClick={()=>action("pilot_config",true)} className={"rounded-lg border px-3 py-2 text-sm "+border}>Desligar piloto</button>
    </div>
    <p className="wa-muted text-xs leading-relaxed">Depois de autorizar, mantenha a IA geral desligada e envie uma mensagem fictícia à loja. Confira a prévia em até 5 minutos.</p>
    {status?.mode==="shadow"&&<details className={"rounded-lg border p-3 space-y-3 "+border}>
      <summary className="cursor-pointer font-semibold text-sm">Histórico de compras (verificação individual)</summary>
      <label className="flex gap-2 items-start text-sm"><input type="checkbox" checked={historyConsent} disabled={busy||!confirmed} onChange={e=>{setHistoryConsent(e.target.checked);setVerified(false);setChallenge(null);}}/> Autorizo consultar minhas compras anteriores apenas nesta prévia.</label>
      {historyConsent&&<><div className="flex flex-wrap gap-2">
        <button type="button" disabled={busy||!confirmed} onClick={()=>action("pilot_challenge")} className="wa-primary rounded-lg bg-[#007c66] text-white px-3 py-2 text-sm disabled:opacity-50">Gerar código de verificação</button>
        <button type="button" disabled={busy||!confirmed} onClick={()=>action("pilot_proof_status")} className={"rounded-lg border px-3 py-2 text-sm "+border}>Confirmar verificação</button>
      </div>
      {challenge&&<div className={"rounded-lg border p-3 space-y-2 "+border}><p className="text-sm">Copie e envie esta mensagem ao WhatsApp da loja pelo número autorizado. O código vale por até 10 minutos.</p><code className="block break-all select-all text-sm">{challenge.message}</code></div>}
      {verified&&<p className="text-sm">Número verificado. Envie outra mensagem de teste para simular com histórico.</p>}</>}
    </details>}
    <button type="button" disabled={busy||!confirmed||status?.mode!=="shadow"||(historyConsent&&!verified)} onClick={()=>action("pilot_preview")}
      className="wa-primary rounded-lg bg-[#007c66] text-white px-3 py-2 text-sm disabled:opacity-50">Simular última mensagem do meu WhatsApp</button>
    {error&&<p role="alert" className="text-sm text-red-500">{error}</p>}
    {result&&<div aria-live="polite" className={"rounded-lg border p-3 text-sm whitespace-pre-wrap "+border}>
      <p className="text-xs opacity-70 mb-2">Prévia — nada enviado</p>
      {result.status==="preview"?result.proposal.text:"Turno não respondido: "+result.reason}
    </div>}
  </section>;
}
