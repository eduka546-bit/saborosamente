import { createClient } from "https://esm.sh/@supabase/supabase-js@2.117.2";
import WebSocket from "npm:ws@8.23.2";
import { VOICE_MODEL, VoiceCollector, voiceSession, voiceRequest, validVoice, validVoiceText, validVoiceProfile, type Voice, type VoiceProfile } from "../../../src/lib/whatsapp-ia-v2/voice.ts";

const cors = {
  "Access-Control-Allow-Origin":"*",
  "Access-Control-Allow-Headers":"authorization, apikey, content-type, x-client-info, x-supabase-client-platform, x-supabase-client-platform-version, x-supabase-client-runtime, x-supabase-client-runtime-version",
  "Access-Control-Allow-Methods":"POST, OPTIONS",
};
const json=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{...cors,"Content-Type":"application/json","Cache-Control":"no-store"}});
function synthesize(text:string,voice:Voice,key:string,profile:VoiceProfile):Promise<{wav:Uint8Array;transcript:string}>{
  return new Promise((resolve,reject)=>{
    const collector=new VoiceCollector(text);
    const ws=new WebSocket("wss://api.openai.com/v1/realtime?model="+encodeURIComponent(VOICE_MODEL),{
      headers:{Authorization:"Bearer "+key},handshakeTimeout:10000,maxPayload:2_100_000,perMessageDeflate:false,
    });
    let settled=false,phase:"connecting"|"configuring"|"generating"="connecting";
    const timer=setTimeout(()=>finish(Error("voice_timeout")),35000);
    function finish(error?:Error){
      if(settled)return;settled=true;clearTimeout(timer);
      try{ws.terminate();}catch{/* already closed */}
      if(error)reject(error);
      else {try{resolve(collector.result());}catch(e){reject(e);}}
    }
    ws.on("error",()=>finish(Error("voice_connection_failed")));
    ws.on("close",()=>finish(Error("voice_connection_closed")));
    ws.on("open",()=>{
      try{phase="configuring";ws.send(JSON.stringify(voiceSession(voice,profile)));}
      catch{finish(Error("voice_session_failed"));}
    });
    ws.on("message",raw=>{
      if(settled)return;
      try{
        const event=JSON.parse(raw.toString());
        if(event.type==="error")return finish(Error("voice_api_error"));
        if(event.type==="session.updated"&&phase==="configuring"){
          if(event.session?.audio?.output?.format?.type!=="audio/pcm" ||
             event.session?.audio?.output?.format?.rate!==24000 ||
             event.session?.audio?.output?.voice!==voice)
            return finish(Error("voice_format_unconfirmed"));
          phase="generating";for(const request of voiceRequest(text))ws.send(JSON.stringify(request));return;
        }
        if(phase==="generating"&&collector.add(event))finish();
      }catch{finish(Error("voice_invalid_output"));}
    });
  });
}
Deno.serve(async req=>{
  if(req.method==="OPTIONS")return new Response(null,{headers:cors});
  if(req.method!=="POST")return json({error:"Método não permitido."},405);
  try{
    const token=req.headers.get("Authorization")?.match(/^Bearer (.+)$/i)?.[1];
    if(!token)return json({error:"Sessão necessária."},401);
    const url=Deno.env.get("SUPABASE_URL"),key=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY"),openai=Deno.env.get("OPENAI_API_KEY");
    if(!url||!key)return json({error:"Laboratório não configurado."},503);
    const db=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
    const {data:auth,error:authError}=await db.auth.getUser(token);
    if(authError||!auth.user)return json({error:"Sessão inválida."},401);
    const {data:role,error:roleError}=await db.from("user_roles").select("role").eq("user_id",auth.user.id).eq("role","admin").maybeSingle();
    if(roleError||!role)return json({error:"Acesso administrativo necessário."},403);
    if(Deno.env.get("WHATSAPP_IA_V2_SIMULATOR_ENABLED")==="false"||Deno.env.get("WHATSAPP_IA_V2_VOICE_ENABLED")==="false"||!openai?.trim())
      return json({error:"Voz de teste indisponível."},503);
    if(Number(req.headers.get("Content-Length")||0)>4096)return json({error:"Entrada muito grande."},413);
    const reader=req.body?.getReader();const decoder=new TextDecoder();let raw="",size=0;
    if(reader){while(true){const x=await reader.read();if(x.done)break;size+=x.value.length;
      if(size>4096){await reader.cancel();return json({error:"Entrada muito grande."},413);}
      raw+=decoder.decode(x.value,{stream:true});
    }raw+=decoder.decode();}
    let body:any;try{body=JSON.parse(raw);}catch{return json({error:"JSON inválido."},400);}
    if(body?.syntheticOnly!==true||!validVoiceText(body.text)||!validVoice(body.voice))
      return json({error:"Use apenas texto fictício de até 450 caracteres e uma voz de teste."},400);
    // No customer records, instructions, credentials or database content in the audio input.
    const profile=body.profile===undefined?"conversa":body.profile;
    if(!validVoiceProfile(profile))return json({error:"Perfil de voz inválido."},400);
    const result=await synthesize(body.text.trim(),body.voice,openai,profile);
    // Audio stays in memory and is returned only to the authenticated administrator.
    // The transcript comparison is a conservative heuristic, not independent ASR.
    let binary="";for(let i=0;i<result.wav.length;i+=16384)binary+=String.fromCharCode(...result.wav.subarray(i,i+16384));
    return json({simulation:true,sent:false,createdOrder:false,mime:"audio/wav",
      audio:btoa(binary),transcript:result.transcript,voice:body.voice,profile,aiGenerated:true});
  }catch{return json({error:"Não foi possível gerar uma narração fiel. Tente um texto curto ou outra voz."},422);}
});
