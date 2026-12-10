import type { Incoming, Turn } from "./core.ts";

export type ContextMessage = {
  id: string; sender: string; timestamp: number; role: "customer" | "assistant" | "human" | "system";
  text?: string; kind?: Incoming["kind"]; automatic?: boolean;
};
export type ContextBatch = { messages: Incoming[]; history: Turn[]; anchorId: string; readyAt: number };
const QUIET_MS = 3500;
const MAX_WAIT_MS = 12000;
// Pure grouping planner; no timers or side effects. Caller must persist the
// pending batch and atomically claim the anchor before any reply.
export function planContextBatch(events: ContextMessage[], sender: string, now: number): ContextBatch | null {
  if (!/^55\d{10,11}$/.test(sender) || !Number.isFinite(now)) return null;
  const seen = new Set<string>();
  const own = events.filter(e => e.sender === sender && !!e.id &&
    Number.isFinite(e.timestamp) && e.timestamp <= now && e.timestamp >= now - 30 * 60_000)
    .sort((a,b) => a.timestamp-b.timestamp).filter(e => {
      if (seen.has(e.id)) return false;
      seen.add(e.id); return true;
    });
  const last = own.at(-1);
  if (!last || last.role !== "customer" || last.automatic !== false || !last.text?.trim()) return null;
  const recent: ContextMessage[] = [];
  for (let i=own.length-1;i>=0;i--) {
    const e=own[i];
    if (e.role !== "customer" || e.automatic !== false || !e.text?.trim() ||
      last.timestamp-e.timestamp > MAX_WAIT_MS || recent.length >= 10) break;
    recent.unshift(e);
  }
  if (!recent.length || recent.some(e=>!e.kind || e.text!.length>1500)) return null;
  const first = recent[0];
  const readyAt = Math.min(last.timestamp + QUIET_MS, first.timestamp + MAX_WAIT_MS);
  // Never silently drop an older unprocessed fragment from the same burst.
  const preceding = own[own.length-recent.length-1];
  if (preceding?.role === "customer" && preceding.automatic === false &&
      first.timestamp-preceding.timestamp <= MAX_WAIT_MS) return null;
  const history: Turn[] = [];
  for (const e of own.slice(0,own.length-recent.length).slice(-30)) {
    if (e.role === "system" || e.automatic !== false || !e.text?.trim()) continue;
    history.push({role:e.role,text:e.text.slice(0,1500)});
  }
  return {messages:recent.map(e=>({id:e.id,kind:e.kind!,text:e.text!.trim()})),
    history,anchorId:last.id,readyAt};
}
