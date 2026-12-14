import { eligiblePilot, pilotStillCurrent, type PilotState } from "./pilot.ts";
import { previewV2, type Ports, type Turn } from "./core.ts";

export const PILOT_PREFIX = "[Teste IA 2.0] ";
export type PilotMessage = { role?: string; content?: unknown; timestamp?: unknown; whatsapp_message_id?: unknown; automatica_externa?: boolean; media_type?: string; pilot_transcribed?: boolean; pilot_image_interpreted?: boolean };
export type PilotSnapshot = { state: PilotState; messages: PilotMessage[]; conversationId: string };
export type PilotOutcome = "not_eligible" | "stale" | "ignored" | "handoff" | "shadow" | "accepted" | "uncertain" | "failed";
export type PilotPorts = Ports & {
  reload(): Promise<PilotSnapshot>;
  // Accepts only the already authorized sender and text. No retry on failure.
  send(sender: string, text: string): Promise<boolean>;
  // Records accepted messages only; never retry a send if recording fails.
  record(text: string): Promise<void>;
  sendAudio?(sender:string,text:string,deadline:number):Promise<"accepted"|"not_sent"|"uncertain">;
  sendingEnabled(): boolean;
};
function current(s: PilotSnapshot, now: number): boolean {
  const last = s.messages.at(-1);
  const age = now - Date.parse(String(last?.timestamp ?? ""));
  const audio=s.state.type==="audio"||s.state.type==="voice";
  return eligiblePilot(s.state) && last?.role === "user" &&
    (!audio || (last.pilot_transcribed===true && last.media_type===s.state.type)) &&
    (s.state.type!=="image" || (last.pilot_image_interpreted===true && last.media_type==="image")) &&
    last.whatsapp_message_id === s.state.messageId && last.automatica_externa !== true &&
    typeof last.content === "string" && last.content.trim().length > 0 &&
    last.content.length <= 1500 && Number.isFinite(age) && age >= 0 && age < 5 * 60_000;
}
// Only retain the consecutive pilot exchange, never import old human chats.
export function pilotHistory(messages: PilotMessage[], now: number): Turn[] {
  const prior = messages.slice(0, -1);
  const result: Turn[] = [];
  let expectingAssistant = true;
  for (let i = prior.length - 1; i >= 0 && result.length < 20; i--) {
    const m = prior[i];
    const age = now - Date.parse(String(m.timestamp ?? ""));
    if (!Number.isFinite(age) || age < 0 || age > 30 * 60_000 ||
      typeof m.content !== "string" || m.automatica_externa) break;
    if (expectingAssistant && m.role === "assistant" && m.content.startsWith(PILOT_PREFIX)) {
      expectingAssistant = false;
      result.unshift({ role: "assistant", text: m.content.slice(PILOT_PREFIX.length, 1500) });
    } else if (!expectingAssistant && m.role === "user") {
      expectingAssistant = true;
      result.unshift({ role: "customer", text: m.content.slice(0, 1500) });
    } else break;
  }
  // Drop an unmatched oldest assistant; only completed pilot pairs enter context.
  if (result[0]?.role === "assistant") result.shift();
  return result;
}
function revision(s: PilotSnapshot): string {
  return JSON.stringify([s.conversationId, s.messages]);
}
export async function runPilot(s: PilotSnapshot, ports: PilotPorts): Promise<PilotOutcome> {
  if (!current(s, ports.now())) return "not_eligible";
  try {
    const last = s.messages.at(-1)!;
    const result = await previewV2({
      conversationId: s.conversationId, messages: [{ id: String(last.whatsapp_message_id), kind: s.state.type==="image"?"image":s.state.type==="text"?"text":"audio", text: String(last.content) }],
      history: pilotHistory(s.messages, ports.now()),
      humanActive: false, automaticExternal: false, marketingOptOut: true, voiceEnabled: !!ports.sendAudio, preference: s.state.type==="audio"||s.state.type==="voice"?"audio":"text",
    }, {...ports,propose:request=>ports.propose({ ...request, instructions:request.instructions+((s.state.type==="audio"||s.state.type==="voice")&&ports.sendAudio?" Se a mensagem veio por áudio, prefira responder com format audio para uma conversa natural; mantenha as regras de texto para preços, listas, pedidos e pagamentos.":"") })});
    if (result.status === "ignored") return "ignored";
    if (result.status === "handoff") return "handoff";
    // Pilot only: no autonomous order, promotions, media, or follow-up.
    if (!ports.sendingEnabled()) return "shadow";
    const after = await ports.reload();
    if (!current(after, ports.now()) ||
        !pilotStillCurrent(s.state, after.state, revision(s), revision(after)) ||
        !ports.sendingEnabled()) return "stale";
    const age = ports.now() - result.checkedAt;
    if (!Number.isFinite(age) || age < 0 || age > 60_000) return "stale";
    const text = PILOT_PREFIX + result.proposal.text.trim();
    // Test response only. Marked as such, even if model text is flawed.
    // No tool/action is connected. Do not send URLs, payment details or
    // apparent order confirmation during the first restricted pilot.
    if (/https?:\/\/|www\.|(?:chave|codigo|código)\s+pix|\bpedido\s+(?:confirmado|criado|finalizado|registrado|reservado|pago)\b/iu.test(text)) return "handoff";
    let accepted: boolean;
    if(result.proposal.format==="audio" && ports.sendAudio){
      let outcome:"accepted"|"not_sent"|"uncertain";
      try{outcome=await ports.sendAudio(String(s.state.sender),result.proposal.text.trim(),result.checkedAt+60_000);}catch{return "uncertain";}
      if(outcome==="uncertain")return "uncertain";
      if(outcome==="accepted"){
        try{await ports.record(text);}catch{return "uncertain";}
        return "accepted";
      }
      const latest=await ports.reload();
      if(!current(latest,ports.now())||!pilotStillCurrent(s.state,latest.state,revision(s),revision(latest))||!ports.sendingEnabled()||ports.now()-result.checkedAt>60_000)return "stale";
    }
    try { accepted = await ports.send(String(s.state.sender), text); }
    catch { return "uncertain"; }
    if (!accepted) return "uncertain";
    try { await ports.record(text); } catch { return "uncertain"; }
    return "accepted";
  } catch {
    return "failed";
  }
}
