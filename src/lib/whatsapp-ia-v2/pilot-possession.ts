// Proof of possession for a single pilot; must be fed original, authenticated
// Meta webhook events, not editable conversation history or client-side JSON.
export type Challenge = {
  id:string; number:string; adminId:string; digest:string;
  issuedAt:number; expiresAt:number; pilotExpiresAt:number;
};
export type VerifiedProof = { challengeId:string; adminId:string; number:string; messageId:string; verifiedAt:number };
const PREFIX="VALIDAR IA ";
const HEX=/^[a-f0-9]{32}$/;
const PHONE=/^55[1-9]\d{9,10}$/;
const TTL=10*60_000;
const hex=(bytes:Uint8Array)=>Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("");
async function hash(text:string):Promise<string>{
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(text))));
}
export async function issueChallenge(number:string,adminId:string,pilotExpiresAt:number,now:number) {
  if(!PHONE.test(number)||!adminId||!Number.isFinite(now)||!Number.isFinite(pilotExpiresAt)||pilotExpiresAt<=now)
    throw Error("invalid_pilot");
  const code=hex(crypto.getRandomValues(new Uint8Array(16)));
  const challenge:Challenge={id:crypto.randomUUID(),number,adminId,digest:await hash(code),issuedAt:now,
    expiresAt:Math.min(now+TTL,pilotExpiresAt),pilotExpiresAt};
  return {challenge,message:PREFIX+code};
}
export function isChallengeText(text:unknown):boolean{
  return typeof text==="string"&&text.startsWith(PREFIX)&&HEX.test(text.slice(PREFIX.length));
}
type Inbound = {id?:unknown;from?:unknown;type?:unknown;timestamp?:unknown;text?:{body?:unknown}};
// Caller must establish HMAC authenticity and match the store's phone_number_id
// before passing each original individual event. Never accept a synthetic event.
export async function verifyChallenge(challenge:Challenge,event:Inbound,now:number):Promise<VerifiedProof|null>{
  if(!Number.isFinite(now)||now<challenge.issuedAt||now>=challenge.expiresAt||
     now>=challenge.pilotExpiresAt||challenge.expiresAt-challenge.issuedAt>TTL||
     !PHONE.test(challenge.number)||!challenge.adminId||event.from!==challenge.number||
     event.type!=="text"||typeof event.id!=="string"||!event.id.startsWith("wamid.")||
     event.id.length>512||!isChallengeText(event.text?.body))return null;
  if(!/^\d{10}$/.test(String(event.timestamp)))return null;
  const receivedAt=Number(event.timestamp)*1000;
  // Meta timestamps have second precision; allow rounding by at most 999ms.
  if(receivedAt<Math.floor(challenge.issuedAt/1000)*1000||receivedAt>now||
    receivedAt>=challenge.expiresAt)return null;
  const digest=await hash((event.text!.body as string).slice(PREFIX.length));
  if(digest!==challenge.digest)return null;
  return {challengeId:challenge.id,adminId:challenge.adminId,number:challenge.number,messageId:event.id,verifiedAt:now};
}
export function proofCurrent(proof:VerifiedProof|null,challenge:Challenge,adminId:string,number:string,pilotExpiresAt:number,now:number):boolean{
  return !!proof&&Number.isFinite(now)&&proof.challengeId===challenge.id&&proof.adminId===adminId&&
    challenge.adminId===adminId&&proof.number===number&&challenge.number===number&&
    challenge.pilotExpiresAt===pilotExpiresAt&&proof.verifiedAt>=challenge.issuedAt&&
    proof.verifiedAt<challenge.expiresAt&&proof.verifiedAt<=now&&now<pilotExpiresAt;
}
