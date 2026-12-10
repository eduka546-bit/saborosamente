import { describe, expect, it } from "vitest";
import { planContextBatch, type ContextMessage } from "./context-batch";
const t = 10000000, sender = "5547999990000";
const customer = (id:string, offset:number, text:string):ContextMessage => ({
  id, sender, timestamp:t+offset, role:"customer",kind:"text",text,automatic:false,
});
describe("IA V2 — agrupamento e contexto",()=>{
  it("agrupa frases consecutivas e aguarda silêncio de 3,5 segundos",()=>{
    const batch=planContextBatch([customer("a",0,"Quero cinco"),customer("b",1000,"de frango"),customer("c",2500,"300g")],sender,t+2500);
    expect(batch?.messages.map(m=>m.text)).toEqual(["Quero cinco","de frango","300g"]);
    expect(batch?.readyAt).toBe(t+6000);
    expect(batch?.anchorId).toBe("c");
  });
  it("não mistura remetentes",()=>{
    const batch=planContextBatch([customer("a",0,"oi"),{...customer("b",1000,"outro cliente"),sender:"5547999990001"}],sender,t+2000);
    expect(batch?.messages.map(m=>m.id)).toEqual(["a"]);
  });
  it("ignora duplicatas",()=>{
    const m=customer("a",0,"oi");
    expect(planContextBatch([m,m],sender,t)?.messages).toHaveLength(1);
  });
  it("não responde a mensagem automática",()=>{
    expect(planContextBatch([{...customer("a",0,"robô"),automatic:true}],sender,t)).toBeNull();
  });
  it("não presume que mensagem sem classificação é genuína",()=>{
    expect(planContextBatch([{...customer("a",0,"oi"),automatic:undefined}],sender,t)).toBeNull();
  });
  it("interrompe lote após mensagem humana e não mistura com turno anterior",()=>{
    const events:ContextMessage[]=[customer("a",0,"pedido"),{...customer("b",1000,"Tudo certo"),role:"human"},customer("c",2000,"Obrigado")];
    const batch=planContextBatch(events,sender,t+2000);
    expect(batch?.messages.map(m=>m.id)).toEqual(["c"]);
    expect(batch?.history.map(m=>m.role)).toEqual(["customer","human"]);
    expect(planContextBatch(events.slice(0,2),sender,t+1000)).toBeNull();
  });
  it("limita a espera a 12 segundos no lote",()=>{
    const batch=planContextBatch([customer("a",0,"oi"),customer("b",10000,"quero pedir")],sender,t+10000);
    expect(batch?.readyAt).toBe(t+12000);
  });
  it("não perde fragmentos de lote muito grande",()=>{
    expect(planContextBatch(Array.from({length:11},(_,i)=>customer(String(i),i*100,"oi")),sender,t+1000)).toBeNull();
  });
  it("não utiliza mensagens futuras ou contexto expirado",()=>{
    expect(planContextBatch([customer("a",1,"futuro"),customer("b",-31*60000,"antiga")],sender,t)).toBeNull();
  });
  it("encaminha mídia sem interpretação em vez de fabricar conteúdo",()=>{
    expect(planContextBatch([{...customer("a",0,""),kind:"audio"}],sender,t)).toBeNull();
  });
});
