/**
 * Independent pilot policy. Never activates V2 globally.
 * Both the server flag and a single exact Meta sender number are required.
 * Deliberately rejects shortened numbers and suffix matches.
 */
export type PilotState = {
  enabled: boolean;
  allowedNumber: string | undefined;
  sender: unknown;
  globalActive: boolean;
  conversationMode: unknown;
  type: unknown;
  messageId: unknown;
  dedupeConfirmed: boolean;
  automaticExternal: boolean;
  batchSenders: unknown[];
};
export function eligiblePilot(s: PilotState): boolean {
  const allowed = s.allowedNumber?.trim() ?? "";
  if (!/^55\d{10,11}$/.test(allowed)) return false;
  if (s.enabled !== true || s.globalActive !== false || s.conversationMode !== "ia" ||
      !["text","audio","voice","image"].includes(String(s.type)) || s.dedupeConfirmed !== true || s.automaticExternal !== false ||
      typeof s.messageId !== "string" || !s.messageId.startsWith("wamid.") ||
      s.sender !== allowed || !s.batchSenders.length) return false;
  return s.batchSenders.every(sender => sender === allowed);
}
// A second read at dispatch time is required. A newer inbound or staff message
// invalidates the preview; no automatic retry on uncertain delivery.
export function pilotStillCurrent(before: PilotState, after: PilotState,
  expectedRevision: string, currentRevision: string): boolean {
  return eligiblePilot(before) && eligiblePilot(after) &&
    before.sender === after.sender && before.messageId === after.messageId &&
    !!expectedRevision && expectedRevision === currentRevision;
}
