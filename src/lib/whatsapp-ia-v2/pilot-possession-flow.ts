import {issueChallenge,isChallengeText,verifyChallenge,proofCurrent,type Challenge,type VerifiedProof} from "./pilot-possession.ts";
type Pilot = {mode:string;number:string|null;expiresAt:number;revision:string};
type Pending = {challenge:Challenge;revision:string;proof:VerifiedProof|null};
type OriginalEvent = Parameters<typeof verifyChallenge>[1];
// Store implementations must perform a compare-and-set against the current
// pilot revision, pending challenge ID, unexpired timestamps and no prior proof.
// A failed conditional write cannot authorize access.
export type PossessionPort = {
  now():number;
  readPilot():Promise<Pilot>;
  readPending():Promise<Pending|null>;
  replacePending(pending:Pending):Promise<boolean>;
  consumePending(pending:Pending,proof:VerifiedProof):Promise<boolean>;
};
function active(p:Pilot,now:number):p is Pilot & {number:string}{
  return p.mode==="shadow"&&typeof p.number==="string"&&!!p.revision&&
    Number.isFinite(now)&&Number.isFinite(p.expiresAt)&&p.expiresAt>now;
}
// Admin session and role are checked by the caller, not by browser input.
export async function startPossession(adminId:string,explicitConsent:boolean,port:PossessionPort){
  if(!adminId||explicitConsent!==true)throw Error("consent_required");
  const pilot=await port.readPilot(),now=port.now();
  if(!active(pilot,now))throw Error("pilot_off");
  const {challenge,message}=await issueChallenge(pilot.number,adminId,pilot.expiresAt,now);
  if(!await port.replacePending({challenge,revision:pilot.revision,proof:null}))
    throw Error("pilot_changed");
  return {message,expiresAt:challenge.expiresAt};
}
// Called ONLY after verifying the HMAC of the original Meta webhook body.
// Never invoke from an administrative preview or mutable conversation history.
export async function capturePossession(event:OriginalEvent,metadataPhoneId:unknown,expectedPhoneId:string,port:PossessionPort){
  if(!expectedPhoneId||metadataPhoneId!==expectedPhoneId||event.type!=="text"||!isChallengeText(event.text?.body))return "not_challenge";
  const [pilot,pending]=await Promise.all([port.readPilot(),port.readPending()]);
  const now=port.now();
  if(!active(pilot,now)||!pending||pending.proof||pending.revision!==pilot.revision||
    pending.challenge.number!==pilot.number||pending.challenge.pilotExpiresAt!==pilot.expiresAt)return "not_verified";
  const proof=await verifyChallenge(pending.challenge,event,now);
  if(!proof)return "not_verified";
  return await port.consumePending(pending,proof)?"verified":"not_verified";
}
// At the point of accessing purchases, require a verified proof bound to the
// authenticated admin and active pilot. Caller must revalidate before returning
// a preview, and must not send the code, phone or proof to the language model.
export async function authorizedHistorySender(adminId:string,explicitConsent:boolean,port:PossessionPort):Promise<string|null>{
  if(!adminId||explicitConsent!==true)return null;
  const [pilot,pending]=await Promise.all([port.readPilot(),port.readPending()]);
  const now=port.now();
  if(!active(pilot,now)||!pending||pending.revision!==pilot.revision)return null;
  return proofCurrent(pending.proof,pending.challenge,adminId,pilot.number,pilot.expiresAt,now)?pilot.number:null;
}
