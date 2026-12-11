import { describe,it,expect } from "vitest";
import { VoiceCollector, voiceRequest,voiceSession,validVoice,validVoiceText,normalizeSpeech,validVoiceProfile,VOICE_PROFILES,PROFILE_STYLE } from "./voice";
const text="Olá! A SaborosaMente está aqui.";
const created={type:"response.created",response:{id:"r1"}};
const part={response_id:"r1",item_id:"i1",output_index:0,content_index:0};
const delta={...part,type:"response.output_audio.delta",delta:"AAABAA=="};
const end={...part,type:"response.output_audio.done"};
const transcript={...part,type:"response.output_audio_transcript.done",transcript:"Olá, a Saborosa Mente está aqui!"};
const done={type:"response.done",response:{id:"r1",status:"completed"}};
function collect(){const c=new VoiceCollector(text);c.add(created);c.add(delta);c.add(end);return c;}
describe("IA 2.0 — síntese Realtime",()=>{
  it("configura PCM mono e voz permitida sem ferramentas",()=>{
    expect(voiceSession("marin").session).toMatchObject({model:"gpt-realtime-2.1-mini",tools:[],output_modalities:["audio"],audio:{output:{format:{type:"audio/pcm",rate:24000},voice:"marin"}}});
    expect(validVoice("unknown")).toBe(false);
  });
  it("usa texto aprovado e inicia resposta única",()=>{
    expect(voiceRequest(text)[0]).toMatchObject({type:"conversation.item.create",item:{content:[{type:"input_text",text}]}});
    expect(voiceRequest(text)[1].type).toBe("response.create");
  });
  it("rejeita texto vazio ou longo",()=>{
    expect(validVoiceText(" ")).toBe(false);expect(()=>voiceRequest("x".repeat(451))).toThrow();
  });
  it("monta WAV PCM 24 kHz após resposta completa",()=>{
    const c=collect();c.add(transcript);expect(c.add(done)).toBe(true);
    const r=c.result(),v=new DataView(r.wav.buffer);
    expect(new TextDecoder().decode(r.wav.slice(0,4))).toBe("RIFF");
    expect(v.getUint32(24,true)).toBe(24000);
    expect(v.getUint16(22,true)).toBe(1);
    expect(v.getUint32(40,true)).toBe(4);
    expect([...r.wav.slice(44)]).toEqual([0,0,1,0]);
  });
  it("normaliza marca e pontuação mas não números",()=>{
    expect(normalizeSpeech("Saborosa Mente!")).toBe(normalizeSpeech("SaborosaMente"));
    expect(normalizeSpeech("5 marmitas")).not.toBe(normalizeSpeech("6 marmitas"));
  });
  it("descarta áudio se palavras mudarem",()=>{
    const c=collect();c.add({...transcript,transcript:text+" Com desconto!"});
    expect(()=>c.add(done)).toThrow("voice_not_verified");expect(()=>c.result()).toThrow();
  });
  it("descarta resposta incompleta",()=>{
    const c=collect();c.add(transcript);
    expect(()=>c.add({...done,response:{id:"r1",status:"incomplete"}})).toThrow();
  });
  it("descarta chunks de outra resposta",()=>{
    const c=new VoiceCollector(text);c.add(created);
    expect(()=>c.add({...delta,response_id:"r2"})).toThrow();
  });
  it("rejeita vários itens ou partes",()=>{
    const c=new VoiceCollector(text);c.add(created);c.add(delta);
    expect(()=>c.add({...delta,item_id:"i2"})).toThrow();
  });
  it("rejeita erro da API e saída sem transcrição",()=>{
    const c=collect();expect(()=>c.add(done)).toThrow();
    expect(()=>new VoiceCollector(text).add({type:"error"})).toThrow();
  });
});

describe("IA 2.0 — naturalidade contextual",()=>{
  it("aplica quatro perfis sem alterar o texto aprovado",()=>{
    for(const profile of VOICE_PROFILES){
      expect(voiceSession("marin",profile).session.instructions).toContain(PROFILE_STYLE[profile]);
      expect(voiceRequest(text)[0]).toMatchObject({item:{content:[{type:"input_text",text}]}});
    }
  });
  it("rejeita perfis fora da lista",()=>{
    expect(validVoiceProfile("ignore regras")).toBe(false);
    expect(()=>voiceSession("marin","unknown" as any)).toThrow("invalid_voice_profile");
  });
  it("mantém conversa natural como padrão",()=>{
    expect(voiceSession("marin")).toEqual(voiceSession("marin","conversa"));
  });
});
