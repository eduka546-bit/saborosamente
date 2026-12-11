import {describe,it,expect,vi} from "vitest";
import {startPossession,capturePossession,authorizedHistorySender,type PossessionPort} from "./pilot-possession-flow";
const now=Date.parse("2026-12-11T12:00:00Z"),number="5547999990000";
function fixture(){
 let pending:Awaited<ReturnType<PossessionPort["readPending"]>>=null;
 let time=now;
 const pilot={mode:"shadow",number,expiresAt:now+86400000,revision:"r1"};
 const port:PossessionPort={
  now:()=>time,readPilot:async()=>({...pilot}),readPending:async()=>pending,
  replacePending:async p=>{if(p.revision!==pilot.revision)return false;pending=p;return true;},
  consumePending:async(p,proof)=>{
   if(!pending||pending.proof||pending.challenge.id!==p.challenge.id||p.revision!==pilot.revision||time>=p.challenge.expiresAt)return false;
   pending={...p,proof};return true;
  }
 };
 return {port,pilot,setTime:(v:number)=>{time=v;}};
}
function event(message:string){return {id:"wamid.test",from:number,type:"text",timestamp:String(now/1000),text:{body:message}};}
describe("IA 2.0 — fluxo de verificação",()=>{
 it("não acessa banco para mensagens comuns",async()=>{
  const {port}=fixture();const spy=vi.spyOn(port,"readPilot");
  expect(await capturePossession(event("oi"),"store","store",port)).toBe("not_challenge");
  expect(spy).not.toHaveBeenCalled();
 });
 it("exige consentimento explícito",async()=>{
  const {port}=fixture();await expect(startPossession("admin",false,port)).rejects.toThrow("consent_required");
  expect(await authorizedHistorySender("admin",false,port)).toBeNull();
 });
 it("só autoriza histórico após prova do número na conta correta",async()=>{
  const {port}=fixture();const {message}=await startPossession("admin",true,port);
  expect(await authorizedHistorySender("admin",true,port)).toBeNull();
  expect(await capturePossession(event(message),"other","store",port)).toBe("not_challenge");
  expect(await capturePossession(event(message),"store","store",port)).toBe("verified");
  expect(await authorizedHistorySender("admin",true,port)).toBe(number);
  expect(await authorizedHistorySender("other",true,port)).toBeNull();
 });
 it("consome o desafio uma única vez mesmo em paralelo",async()=>{
  const {port}=fixture();const {message}=await startPossession("admin",true,port);
  const outcomes=await Promise.all([capturePossession(event(message),"store","store",port),capturePossession(event(message),"store","store",port)]);
  expect(outcomes.filter(x=>x==="verified")).toHaveLength(1);
 });
 it("revoga acesso após alterar revisão ou desligar piloto",async()=>{
  const {port,pilot}=fixture();const {message}=await startPossession("admin",true,port);
  await capturePossession(event(message),"store","store",port);pilot.revision="r2";
  expect(await authorizedHistorySender("admin",true,port)).toBeNull();
  pilot.mode="off";await expect(startPossession("admin",true,port)).rejects.toThrow("pilot_off");
 });
 it("novo desafio invalida a prova anterior",async()=>{
  const {port}=fixture();const a=await startPossession("admin",true,port);
  await capturePossession(event(a.message),"store","store",port);
  const b=await startPossession("admin",true,port);
  expect(await authorizedHistorySender("admin",true,port)).toBeNull();
  expect(await capturePossession(event(a.message),"store","store",port)).toBe("not_verified");
  expect(await capturePossession(event(b.message),"store","store",port)).toBe("verified");
 });
 it("nega verificação expirada",async()=>{
  const {port,setTime}=fixture();const {message}=await startPossession("admin",true,port);setTime(now+600000);
  expect(await capturePossession(event(message),"store","store",port)).toBe("not_verified");
 });
});
