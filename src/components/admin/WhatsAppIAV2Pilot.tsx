import { useState, useRef } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { Result } from "@/lib/whatsapp-ia-v2/core";

type PilotStatus = { mode:"off"|"shadow"; maskedNumber:string|null; expiresAt:string|null; live?:boolean; renewable?:boolean; previousMaskedNumber?:string|null };
export function WhatsAppIAV2Pilot({dark}:{dark:boolean}) {
  const [number,setNumber] = useState("");
  const [confirmed,setConfirmed] = useState(false);
  const [renewConfirmed,setRenewConfirmed] = useState(false);
  const [status,setStatus] = useState<PilotStatus|null>(null);
  const [result,setResult] = useState<Result|null>(null);
  const [error,setError] = useState("");
  const [busy,setBusy] = useState(false);
  const pending = useRef(false);
  const border = dark ? "border-white/15" : "border-slate-200";
  async function action(mode:"pilot_status"|"pilot_config"|"pilot_preview"|"pilot_renew_live", off=false) {
    if(pending.current) return;
    pending.current=true;setBusy(true);setError("");setResult(null);
    try {
      const body = mode==="pilot_config" ? {mode,ownNumberConfirmed:confirmed,
        config:off?{mode:"off"}:{mode:"shadow",number:number.replace(/\D/g,"")}}
        : {mode,ownNumberConfirmed:confirmed,renewLiveConfirmed:mode==="pilot_renew_live"&&renewConfirmed};
      const {data,error} = await supabase.functions.invoke("whatsapp-ia-v2-simulador",{body});
      if(error || data?.sent!==false) {
        const details=await (error as any)?.context?.json?.().catch(()=>null);
        throw new Error(details?.error || "Não foi possível concluir o teste individual.");
      }
      if(data.pilot) {setStatus(data.pilot);setNumber("");setRenewConfirmed(false);}
      if(data.pilotPreview && data.result) setResult(data.result);
    } catch(e) {setError(e instanceof Error?e.message:"Erro no piloto.");}
    finally{pending.current=false;setBusy(false);}
  }
  return <section className={"wa-v2-panel rounded-xl border p-4 sm:p-5 space-y-3 max-w-4xl mx-auto "+(dark?"wa-v2-dark ":"")+border}>
    <h3 className="text-lg font-semibold">Teste com meu número</h3>
    <p className="wa-muted text-xs leading-relaxed">Selecione apenas seu próprio WhatsApp. A autorização dura 24 horas. No modo silencioso, a resposta fica no painel. No modo real autorizado, a IA responde exclusivamente ao número selecionado.</p>
    <button type="button" disabled={busy} onClick={()=>action("pilot_status")} className="wa-link text-sm font-semibold text-[#00a884]">Consultar autorização</button>
    {status && <p className="text-sm">{status.mode==="shadow" ? "Número autorizado: "+status.maskedNumber+(status.live?" • teste real ativo":" • modo silencioso") : status.renewable?"Autorização real expirada • "+status.previousMaskedNumber:"Piloto desligado"}</p>}
    <input value={number} type="tel" inputMode="tel" autoComplete="off" maxLength={22} disabled={busy}
      onChange={e=>setNumber(e.target.value)} placeholder="55 + DDD + seu número"
      className={"w-full rounded-lg border bg-transparent p-2 text-sm "+border}/>
    <label className="flex gap-2 items-start text-sm"><input type="checkbox" disabled={busy} checked={confirmed}
      onChange={e=>setConfirmed(e.target.checked)}/> Confirmo que o número é meu e vou enviar apenas mensagens de teste, sem dados pessoais.</label>
    {status?.renewable&&<div className={"rounded-lg border p-3 space-y-3 "+border}>
      <h4 className="font-semibold text-sm">Renovar teste real por 24 horas</h4>
      <p className="wa-muted text-xs">Somente o número previamente aprovado. A IA geral permanece desligada. Não altere o cadastro do número para renovar.</p>
      <label className="flex gap-2 items-start text-sm"><input type="checkbox" checked={renewConfirmed} disabled={busy||!confirmed} onChange={e=>setRenewConfirmed(e.target.checked)}/> Autorizo respostas reais por texto, áudio e imagem exclusivamente neste número durante as próximas 24 horas.</label>
      <button type="button" disabled={busy||!confirmed||!renewConfirmed} onClick={()=>action("pilot_renew_live")} className="wa-primary rounded-lg bg-[#007c66] text-white px-3 py-2 text-sm disabled:opacity-50">Renovar teste real</button>
    </div>}
    <div className="flex flex-wrap gap-2">
      <button type="button" disabled={busy||!confirmed||!/^55[1-9]\d{9,10}$/.test(number.replace(/\D/g,""))}
        onClick={()=>action("pilot_config")} className="wa-primary rounded-lg bg-[#007c66] text-white px-3 py-2 text-sm disabled:opacity-50">Autorizar meu número</button>
      <button type="button" disabled={busy} onClick={()=>action("pilot_config",true)} className={"rounded-lg border px-3 py-2 text-sm "+border}>Desligar piloto</button>
    </div>
    <p className="wa-muted text-xs leading-relaxed">Mantenha a IA geral desligada. No teste real, envie uma mensagem de texto, áudio ou imagem pelo seu WhatsApp. No modo silencioso, confira a prévia em até 5 minutos.</p>
    <button type="button" disabled={busy||!confirmed||status?.mode!=="shadow"||status?.live===true} onClick={()=>action("pilot_preview")}
      className="wa-primary rounded-lg bg-[#007c66] text-white px-3 py-2 text-sm disabled:opacity-50">Simular última mensagem do meu WhatsApp</button>
    {error&&<p role="alert" className="text-sm text-red-500">{error}</p>}
    {result&&<div aria-live="polite" className={"rounded-lg border p-3 text-sm whitespace-pre-wrap "+border}>
      <p className="text-xs opacity-70 mb-2">Prévia — nada enviado</p>
      {result.status==="preview"?result.proposal.text:"Turno não respondido: "+result.reason}
    </div>}
  </section>;
}
