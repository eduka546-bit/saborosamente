import {describe,it,expect} from "vitest";
import {issueChallenge,verifyChallenge,proofCurrent,isChallengeText} from "./pilot-possession";

const now=Date.parse("2026-12-11T12:00:00Z"),number="5547999990000",admin="admin-test";
async function fixture(){
  const issued=await issueChallenge(number,admin,now+24*60*60_000,now);
  const event={id:"wamid.ficticio",from:number,type:"text",timestamp:String(now/1000+1),text:{body:issued.message}};
  return {...issued,event};
}
describe("IA 2.0 — prova de posse do número",()=>{
  it("emite desafio aleatório e guarda somente o hash",async()=>{
    const a=await fixture(),b=await fixture();
    expect(a.message).not.toBe(b.message);
    expect(a.challenge.digest).toHaveLength(64);
    expect(JSON.stringify(a.challenge)).not.toContain(a.message.slice(11));
    expect(isChallengeText(a.message)).toBe(true);
  });
  it("aceita evento original do número correto",async()=>{
    const {challenge,event}=await fixture();
    const proof=await verifyChallenge(challenge,event,now+1000);
    expect(proof).toMatchObject({number,adminId:admin,challengeId:challenge.id,messageId:event.id});
    expect(proofCurrent(proof,challenge,admin,number,challenge.pilotExpiresAt,now+2000)).toBe(true);
  });
  it("rejeita número diferente, tipo não textual e ID inválido",async()=>{
    const {challenge,event}=await fixture();
    for(const bad of [{...event,from:"5547999990001"},{...event,type:"interactive"},{...event,id:"manual"}]){
      expect(await verifyChallenge(challenge,bad,now+1000)).toBeNull();
    }
  });
  it("rejeita mensagem com código incorreto ou texto adicional",async()=>{
    const {challenge,event}=await fixture();
    for(const body of ["VALIDAR IA "+"0".repeat(32),event.text.body+" ok"," "+event.text.body]){
      expect(await verifyChallenge(challenge,{...event,text:{body}},now+1000)).toBeNull();
    }
  });
  it("rejeita evento anterior à emissão e timestamp futuro",async()=>{
    const {challenge,event}=await fixture();
    for(const timestamp of [String(now/1000-1),String(now/1000+10),"invalid"]){
      expect(await verifyChallenge(challenge,{...event,timestamp},now+1000)).toBeNull();
    }
  });
  it("expira em 10 minutos",async()=>{
    const {challenge,event}=await fixture();
    expect(await verifyChallenge(challenge,event,now+600000)).toBeNull();
  });
  it("respeita expiração do piloto mesmo antes dos 10 minutos",async()=>{
    const {challenge,message}=await issueChallenge(number,admin,now+3000,now);
    expect(challenge.expiresAt).toBe(now+3000);
    expect(await verifyChallenge(challenge,{id:"wamid.ficticio",from:number,type:"text",timestamp:String(now/1000+1),text:{body:message}},now+3000)).toBeNull();
  });
  it("não reaproveita prova após troca de administrador, número ou autorização",async()=>{
    const {challenge,event}=await fixture();
    const p=await verifyChallenge(challenge,event,now+1000);
    expect(proofCurrent(p,challenge,"other",number,challenge.pilotExpiresAt,now+2000)).toBe(false);
    expect(proofCurrent(p,challenge,admin,"5547999990001",challenge.pilotExpiresAt,now+2000)).toBe(false);
    expect(proofCurrent(p,challenge,admin,number,challenge.pilotExpiresAt+1,now+2000)).toBe(false);
    expect(proofCurrent(p,{...challenge,id:"new"},admin,number,challenge.pilotExpiresAt,now+2000)).toBe(false);
    expect(proofCurrent(p,challenge,admin,number,challenge.pilotExpiresAt,challenge.pilotExpiresAt)).toBe(false);
  });
});
