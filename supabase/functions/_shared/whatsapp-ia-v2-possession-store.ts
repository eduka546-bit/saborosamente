import type {PossessionPort} from "../../../src/lib/whatsapp-ia-v2/pilot-possession-flow.ts";
import type {Challenge,VerifiedProof} from "../../../src/lib/whatsapp-ia-v2/pilot-possession.ts";

// Requires the reviewed possession migration. Server service role only.
// No webhook calls or background actions; caller authenticates before using.
const TABLE="whatsapp_ia_v2_pilot_settings";
function date(value:unknown):number{return Date.parse(String(value??""));}
export function createPossessionStore(db:any,now:()=>number=Date.now):PossessionPort{
  async function read(){
    const {data,error}=await db.from(TABLE).select(
      "mode,number,expires_at,updated_at,possession_challenge_id,possession_challenge,possession_revision,possession_expires_at,possession_proof"
    ).eq("id",1).single();
    if(error||!data)throw Error("possession_store_unavailable");
    return data;
  }
  return {
    now,
    async readPilot(){
      const row=await read();
      return {mode:row.mode,number:row.number,expiresAt:date(row.expires_at),revision:String(row.updated_at??"")};
    },
    async readPending(){
      const row=await read();
      if(!row.possession_challenge_id||!row.possession_challenge||!row.possession_revision)return null;
      const challenge=row.possession_challenge as Challenge;
      if(challenge.id!==row.possession_challenge_id||challenge.expiresAt!==date(row.possession_expires_at))return null;
      return {challenge,revision:row.possession_revision,proof:(row.possession_proof??null) as VerifiedProof|null};
    },
    async replacePending(pending){
      const {challenge,revision}=pending;
      const timestamp=now();
      if(!Number.isFinite(timestamp)||timestamp>=challenge.expiresAt||pending.proof)return false;
      const {data,error}=await db.from(TABLE).update({
        possession_challenge_id:challenge.id,possession_challenge:challenge,
        possession_revision:revision,possession_expires_at:new Date(challenge.expiresAt).toISOString(),
        possession_proof:null
      }).eq("id",1).eq("mode","shadow").eq("number",challenge.number)
        .eq("updated_at",revision).eq("expires_at",new Date(challenge.pilotExpiresAt).toISOString())
        .gt("expires_at",new Date(timestamp).toISOString()).select("id");
      if(error)throw Error("possession_write_failed");
      return Array.isArray(data)&&data.length===1;
    },
    async consumePending(pending,proof){
      const {challenge,revision}=pending;
      const timestamp=now();
      if(!Number.isFinite(timestamp)||timestamp>=challenge.expiresAt||pending.proof||
        proof.challengeId!==challenge.id||proof.number!==challenge.number||proof.adminId!==challenge.adminId)return false;
      const {data,error}=await db.from(TABLE).update({possession_proof:proof})
        .eq("id",1).eq("mode","shadow").eq("number",challenge.number).eq("updated_at",revision)
        .eq("expires_at",new Date(challenge.pilotExpiresAt).toISOString())
        .gt("expires_at",new Date(timestamp).toISOString()).eq("possession_revision",revision)
        .eq("possession_challenge_id",challenge.id)
        .gt("possession_expires_at",new Date(timestamp).toISOString()).is("possession_proof",null).select("id");
      if(error)throw Error("possession_write_failed");
      return Array.isArray(data)&&data.length===1;
    }
  };
}
