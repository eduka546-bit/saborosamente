import WebSocket from "npm:ws@8.23.2";
import { Mp3Encoder } from "npm:@breezystack/lamejs@1.2.7";
import { VOICE_MODEL, VoiceCollector, voiceSession, voiceRequest, type Voice, type VoiceProfile } from "../../../src/lib/whatsapp-ia-v2/voice.ts";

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

// Use 24 kHz mono PCM from the existing voice laboratory. WhatsApp accepts
// MPEG audio; this is a playable audio attachment, not a native Opus voice note.
export async function synthesizePilotMp3(text:string,key:string):Promise<Uint8Array>{
  const {wav}=await synthesize(text,"marin",key,"conversa");
  const v=new DataView(wav.buffer,wav.byteOffset,wav.byteLength);
  if(wav.length<46||v.getUint32(24,true)!==24000||v.getUint16(22,true)!==1||
     v.getUint16(34,true)!==16||v.getUint32(40,true)!==wav.length-44)throw Error("invalid_wav");
  const count=(wav.length-44)/2;
  if(!Number.isInteger(count)||count>720000)throw Error("invalid_pcm");
  const samples=new Int16Array(count);
  for(let i=0;i<count;i++)samples[i]=v.getInt16(44+i*2,true);
  const encoder=new Mp3Encoder(1,24000,64);
  const parts:Uint8Array[]=[];
  let size=0;
  for(let i=0;i<count;i+=1152){
    const part=Uint8Array.from(encoder.encodeBuffer(samples.subarray(i,i+1152)));
    if(part.length){parts.push(part);size+=part.length;}
  }
  const tail=Uint8Array.from(encoder.flush());parts.push(tail);size+=tail.length;
  if(size<100||size>512000)throw Error("invalid_mp3");
  const out=new Uint8Array(size);let offset=0;
  for(const part of parts){out.set(part,offset);offset+=part.length;}
  return out;
}
