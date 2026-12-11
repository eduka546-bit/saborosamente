import { useEffect,useRef,useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { VOICES,VOICE_PROFILES,type Voice,type VoiceProfile,validVoiceText } from "@/lib/whatsapp-ia-v2/voice";

const samples:Record<VoiceProfile,string>={
  conversa:"Oii, tudo bem contigo? Aqui é a assistente virtual da SaborosaMente. Me conta, como posso te ajudar hoje?",
  venda:"Claro, te ajudo sim! Você prefere as marmitinhas de frango ou de carne? Se quiser, a gente pode variar os sabores pra sua semana.",
  duvida:"A gente pode conferir a disponibilidade das marmitinhas antes de montar seu pedido. Você prefere retirar na loja ou receber em casa?",
  reclamacao:"Poxa, entendi. Sinto muito por isso. Vou pedir ajuda à nossa equipe pra gente entender direitinho o que aconteceu."
};
const labels:Record<VoiceProfile,string>={conversa:"Conversa natural",venda:"Ajuda para escolher",duvida:"Dúvida do cliente",reclamacao:"Atendimento compreensivo"};
export function WhatsAppIAV2Voice({dark}:{dark:boolean}){
  const [text,setText]=useState(samples.conversa),[voice,setVoice]=useState<Voice>("marin");
  const [profile,setProfile]=useState<VoiceProfile>("conversa");
  const [rating,setRating]=useState(0);
  const [confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false);
  const [error,setError]=useState(""),[transcript,setTranscript]=useState(""),[audio,setAudio]=useState("");
  const running=useRef(false),objectUrl=useRef("");
  const border=dark?"border-white/15":"border-slate-200";
  useEffect(()=>()=>{if(objectUrl.current)URL.revokeObjectURL(objectUrl.current);},[]);
  function clearAudio(){
    if(objectUrl.current)URL.revokeObjectURL(objectUrl.current);
    objectUrl.current="";setAudio("");setTranscript("");setRating(0);
  }
  async function generate(){
    if(running.current||!confirmed||!validVoiceText(text))return;
    running.current=true;setBusy(true);setError("");clearAudio();
    try{
      const {data,error:invokeError}=await supabase.functions.invoke("whatsapp-ia-v2-voz",{
        body:{syntheticOnly:true,text:text.trim(),voice,profile}
      });
      if(invokeError||data?.sent!==false||data?.aiGenerated!==true||data?.simulation!==true||
        data?.mime!=="audio/wav"||typeof data.audio!=="string"||data.audio.length>2_000_000||
        typeof data.transcript!=="string"){
        const details=await (invokeError as any)?.context?.json?.().catch(()=>null);
        throw Error(details?.error||"Não foi possível gerar o áudio de teste.");
      }
      const raw=atob(data.audio),bytes=Uint8Array.from(raw,c=>c.charCodeAt(0));
      if(bytes.length<46||bytes.length>1_440_044)throw Error("Áudio inválido.");
      const url=URL.createObjectURL(new Blob([bytes],{type:"audio/wav"}));
      objectUrl.current=url;setAudio(url);setTranscript(data.transcript);
    }catch(e){setError(e instanceof Error?e.message:"Falha ao gerar voz.");}
    finally{running.current=false;setBusy(false);}
  }
  return <section className={"wa-v2-panel rounded-xl border p-4 sm:p-5 space-y-3 max-w-4xl mx-auto "+(dark?"wa-v2-dark ":"")+border}>
    <h3 className="text-lg font-semibold">Voz da SaborosaMente · IA 2.0</h3>
    <p className="wa-muted text-xs leading-relaxed">Ouça e compare vozes geradas por inteligência artificial. Este teste não envia áudio pelo WhatsApp nem utiliza dados de clientes.</p>
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
    <label className="block text-sm">Voz de teste
      <select value={voice} disabled={busy} onChange={e=>{setVoice(e.target.value as Voice);clearAudio();}}
        className={"block w-full rounded-lg border bg-transparent p-2 mt-1 "+border}>
        {VOICES.map(v=><option value={v} key={v}>{v==="marin"?"Marin — primeira candidata":v==="coral"?"Coral — alternativa":"Shimmer — alternativa"}</option>)}
      </select>
    </label>
    <label className="block text-sm">Situação de atendimento
      <select value={profile} disabled={busy} onChange={e=>{const p=e.target.value as VoiceProfile;setProfile(p);setText(samples[p]);clearAudio();}}
        className={"block w-full rounded-lg border bg-transparent p-2 mt-1 "+border}>
        {VOICE_PROFILES.map(p=><option value={p} key={p}>{labels[p]}</option>)}
      </select>
    </label>
    </div>
    <label className="block text-sm">Texto fictício de teste
      <textarea value={text} rows={4} maxLength={450} disabled={busy} onChange={e=>{setText(e.target.value);clearAudio();}}
        className={"block w-full rounded-lg border bg-transparent p-2 mt-1 "+border}/>
    </label>
    <p className="wa-muted text-xs">{text.length}/450 caracteres</p>
    <label className="flex gap-2 items-start text-sm">
      <input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/>
      Confirmo que o texto é fictício e autorizo a geração de áudio pela OpenAI.
    </label>
    <button type="button" disabled={busy||!confirmed||!validVoiceText(text)} onClick={generate}
      className="wa-primary rounded-lg bg-[#007c66] text-white px-3 py-2 text-sm disabled:opacity-50">{busy?"Gerando voz...":"Gerar áudio de teste"}</button>
    {error&&<p role="alert" className="text-sm text-red-500">{error}</p>}
    {audio&&<div className={"rounded-lg border p-3 space-y-2 "+border}>
      <audio controls src={audio} className="w-full" preload="none"/>
      <p className="wa-muted text-xs leading-relaxed">Voz sintética · {voice} · áudio não enviado</p>
      <p className="text-xs">Transcrição retornada: {transcript}</p>
      <p className="text-xs font-medium">Naturalidade percebida (avaliação local, não salva)</p>
      <div className="flex gap-2 flex-wrap">{[1,2,3,4,5].map(n=><button type="button" key={n} aria-pressed={rating===n} onClick={()=>setRating(n)} className={"rounded-md border px-3 py-1 text-sm "+border+(rating===n?" wa-primary bg-[#007c66] text-white":"")}>{n}</button>)}</div>
      <p className="wa-muted text-xs">1 = robotizada · 5 = muito natural</p>
    </div>}
  </section>;
}
