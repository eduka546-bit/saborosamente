import { describe, expect, it, vi } from "vitest";
import { runPilot, pilotHistory, PILOT_PREFIX, type PilotSnapshot, type PilotPorts } from "./pilot-runner";

const now = Date.parse("2026-12-10T20:00:00Z");
const timestamp = new Date(now - 1000).toISOString();
const snapshot: PilotSnapshot = {
  conversationId:"test", messages:[{role:"user",content:"Oi, tudo bem?",timestamp,whatsapp_message_id:"wamid.synthetic"}],
  state:{enabled:true,allowedNumber:"5547999990000",sender:"5547999990000",globalActive:false,
    conversationMode:"ia",type:"text",messageId:"wamid.synthetic",dedupeConfirmed:true,
    automaticExternal:false,batchSenders:["5547999990000"]},
};
const proposal = {intent:"question",action:"reply",text:"Tudo bem! Como posso ajudar?",format:"text",items:[]};
function setup(patch:Partial<PilotPorts> = {}) {
  return { now:()=>now, loadFacts:vi.fn(async()=>({checkedAt:now,products:[],business:{}})),
    propose:vi.fn(async()=>proposal), reload:vi.fn(async()=>snapshot),
    send:vi.fn(async(_sender:string,_text:string)=>true), record:vi.fn(async(_text:string)=>{}),
    sendingEnabled:()=>true, ...patch };
}
describe("IA V2 — execução do piloto",()=>{
  it("não envia sem permissão específica",async()=>{
    const p=setup({sendingEnabled:()=>false});
    expect(await runPilot(snapshot,p)).toBe("shadow");
    expect(p.send).not.toHaveBeenCalled();
  });
  it("envia apenas ao número autorizado, com identificação de teste",async()=>{
    const p=setup();
    expect(await runPilot(snapshot,p)).toBe("accepted");
    expect(p.send).toHaveBeenCalledExactlyOnceWith("5547999990000",PILOT_PREFIX+proposal.text);
    expect(p.record).toHaveBeenCalledExactlyOnceWith(PILOT_PREFIX+proposal.text);
  });
  it("não envia para outro número",async()=>{
    const p=setup();
    expect(await runPilot({...snapshot,state:{...snapshot.state,sender:"5547999990001"}},p)).toBe("not_eligible");
    expect(p.propose).not.toHaveBeenCalled();
  });
  it("não envia quando humano assume durante geração",async()=>{
    const p=setup({reload:async()=>({...snapshot,state:{...snapshot.state,conversationMode:"humano"}})});
    expect(await runPilot(snapshot,p)).toBe("stale");
    expect(p.send).not.toHaveBeenCalled();
  });
  it("não envia após ativação global ou revogação do piloto",async()=>{
    for(const state of [{...snapshot.state,globalActive:true},{...snapshot.state,enabled:false}]) {
      const p=setup({reload:async()=>({...snapshot,state})});
      expect(await runPilot(snapshot,p)).toBe("stale");
      expect(p.send).not.toHaveBeenCalled();
    }
  });
  it("descarta proposta se outra mensagem chegar",async()=>{
    const p=setup({reload:async()=>({...snapshot,messages:[...snapshot.messages,{role:"user",content:"Outra",timestamp,whatsapp_message_id:"wamid.new"}]})});
    expect(await runPilot(snapshot,p)).toBe("stale");
    expect(p.send).not.toHaveBeenCalled();
  });
  it("descarta mensagem com timestamp antigo",async()=>{
    const p=setup();
    expect(await runPilot({...snapshot,messages:[{...snapshot.messages[0],timestamp:new Date(now-300001).toISOString()}]},p)).toBe("not_eligible");
  });
  it("não repete tentativa de envio com resultado incerto",async()=>{
    const send=vi.fn(async()=>false);
    const p=setup({send});
    expect(await runPilot(snapshot,p)).toBe("uncertain");
    expect(send).toHaveBeenCalledTimes(1);
    expect(p.record).not.toHaveBeenCalled();
  });
  it("não repete envio se gravação falhar",async()=>{
    const p=setup({record:async()=>{throw Error("offline");}});
    expect(await runPilot(snapshot,p)).toBe("uncertain");
    expect(p.send).toHaveBeenCalledTimes(1);
  });
  it("bloqueia promessa de pedido e links nesta fase",async()=>{
    for(const text of ["Pedido confirmado!", "Acesse https://example.com"]) {
      const p=setup({propose:async()=>({...proposal,text})});
      expect(await runPilot(snapshot,p)).toBe("handoff");
      expect(p.send).not.toHaveBeenCalled();
    }
  });
  it("não reutiliza conversas antigas sem resposta marcada de piloto",()=>{
    expect(pilotHistory([{role:"user",content:"dados antigos",timestamp},...snapshot.messages],now)).toEqual([]);
  });
  it("preserva diálogo recente do piloto",()=>{
    expect(pilotHistory([{role:"user",content:"Oi",timestamp},{role:"assistant",content:PILOT_PREFIX+"Olá",timestamp},...snapshot.messages],now))
      .toEqual([{role:"customer",text:"Oi"},{role:"assistant",text:"Olá"}]);
  });
});

describe("IA V2 — piloto com áudio",()=>{
  const audio: PilotSnapshot={...snapshot,state:{...snapshot.state,type:"audio"},
    messages:[{...snapshot.messages[0],media_type:"audio",pilot_transcribed:true}]};
  const audioProposal={...proposal,format:"audio"};
  it("não interpreta placeholder de áudio sem transcrição",async()=>{
    const p=setup();
    expect(await runPilot({...audio,messages:[{...audio.messages[0],pilot_transcribed:false}]},p)).toBe("not_eligible");
    expect(p.propose).not.toHaveBeenCalled();
  });
  it("envia voz uma vez quando áudio é permitido",async()=>{
    const sendAudio=vi.fn(async()=>"accepted" as const);
    const p=setup({reload:async()=>audio,propose:async()=>audioProposal,sendAudio});
    expect(await runPilot(audio,p)).toBe("accepted");expect(sendAudio).toHaveBeenCalledOnce();expect(p.send).not.toHaveBeenCalled();
  });
  it("usa texto se voz não foi enviada",async()=>{
    const p=setup({reload:async()=>audio,propose:async()=>audioProposal,sendAudio:async()=>"not_sent"});
    expect(await runPilot(audio,p)).toBe("accepted");expect(p.send).toHaveBeenCalledOnce();
  });
  it("não duplica envio incerto",async()=>{
    const p=setup({reload:async()=>audio,propose:async()=>audioProposal,sendAudio:async()=>"uncertain"});
    expect(await runPilot(audio,p)).toBe("uncertain");expect(p.send).not.toHaveBeenCalled();
  });
  it("mantém preço por escrito",async()=>{
    const sendAudio=vi.fn(async()=>"accepted" as const);
    const p=setup({reload:async()=>audio,propose:async()=>({...audioProposal,text:"O preço é R$ 22,90."}),sendAudio});
    expect(await runPilot(audio,p)).toBe("accepted");expect(sendAudio).not.toHaveBeenCalled();expect(p.send).toHaveBeenCalledOnce();
  });
});

describe("IA 2.0 — piloto com imagem",()=>{
  const photo: PilotSnapshot={...snapshot,state:{...snapshot.state,type:"image"},
    messages:[{...snapshot.messages[0],media_type:"image",pilot_image_interpreted:true,content:"[Descrição visual não confirmada] Prato com arroz e frango"}]};
  it("não interpreta imagem que ainda não foi analisada",async()=>{
    const p=setup();
    expect(await runPilot({...photo,messages:[{...photo.messages[0],pilot_image_interpreted:false}]},p)).toBe("not_eligible");
    expect(p.propose).not.toHaveBeenCalled();
  });
  it("responde por escrito, mesmo se o modelo sugerir áudio",async()=>{
    const sendAudio=vi.fn(async()=>"accepted" as const);
    const p=setup({reload:async()=>photo,propose:async()=>({...proposal,format:"audio"}),sendAudio});
    expect(await runPilot(photo,p)).toBe("accepted");expect(sendAudio).not.toHaveBeenCalled();expect(p.send).toHaveBeenCalledOnce();
  });
});
