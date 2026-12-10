/** Pure planning policy: no scheduling, database writes or message sending.
 * Times are measured from the last verified inbound customer message.
 * A new inbound message stops the old sequence; it never automatically
 * authorizes a new one. Use persisted consent and server-verified signals.
 */
export type FollowupIntent = "cart" | "selected_products" | "price_interest" | "catalog" | "general" | "none";
export type FollowupTouch = 1 | 2 | 3;
export type FollowupState = {
  now: number;
  lastInboundAt: number;
  anchorId: string;
  currentInboundId: string;
  lastBusinessReplyAt: number;
  intent: FollowupIntent;
  enabled: boolean;
  consent: boolean;
  optedOut: boolean;
  humanActive: boolean;
  complaint: boolean;
  orderCompleted: boolean;
  declined: boolean;
  automaticExternal: boolean;
  campaignConflict: boolean;
  deliveryUncertain: boolean;
  // Confirmed touches of this sequence; any pending send must block.
  sent: { touch: FollowupTouch; at: number }[];
  sendPending: boolean;
  // Includes campaign and follow-up promotional contacts in rolling 24h.
  proactiveCount24h: number;
};
export type FollowupDecision =
  | { action: "stop"; reason: string }
  | { action: "wait"; reason: string }
  | { action: "propose"; touch: FollowupTouch; objective: string; expiresAt: number };
const minute = 60_000, hour = 60 * minute;
const offsets = [45 * minute, 6 * hour, 22 * hour];
const ends = [2 * hour, 9 * hour, 23 * hour];
const maxTouches: Record<FollowupIntent, number> = {
  cart: 3, selected_products: 3, price_interest: 2, catalog: 1, general: 0, none: 0,
};
const objectives = [
  "Retome o assunto em aberto com uma pergunta breve e útil. Não repita a saudação nem invente urgência.",
  "Traga informação nova, relevante e confirmada que ajude a decidir. Se não existir novidade útil, não envie.",
  "Última tentativa breve com convite claro e sem pressão. Não invente desconto, escassez ou prazo. Encerre a sequência.",
];
// Deliberate quiet hours: 09:00–19:00 BRT every day; the final touch
// is skipped if the window expires before a suitable time.
export function allowedLocalTime(now: number): boolean {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone: "America/Sao_Paulo",
    hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(now));
  const h = Number(parts.find(x => x.type === "hour")?.value);
  return h >= 9 && h < 19;
}
export function planFollowup(s: FollowupState): FollowupDecision {
  const stop = (reason: string): FollowupDecision => ({ action: "stop", reason });
  const wait = (reason: string): FollowupDecision => ({ action: "wait", reason });
  if (![s.now, s.lastInboundAt, s.lastBusinessReplyAt].every(Number.isFinite) ||
      !s.anchorId || s.anchorId !== s.currentInboundId ||
      s.lastInboundAt > s.now || s.lastBusinessReplyAt < s.lastInboundAt ||
      s.lastBusinessReplyAt > s.now) return stop("invalid_or_changed_anchor");
  const age = s.now - s.lastInboundAt;
  if (age >= 23 * hour) return stop("window_safety_limit");
  if (s.enabled !== true || s.consent !== true || s.optedOut !== false ||
      s.humanActive !== false || s.complaint !== false || s.orderCompleted !== false ||
      s.declined !== false || s.automaticExternal !== false || s.deliveryUncertain !== false)
    return stop("blocked");
  const max = maxTouches[s.intent] ?? 0;
  if (!max) return stop("no_purchase_intent");
  if (s.sendPending !== false || s.campaignConflict !== false) return wait("other_contact_pending");
  if (!Number.isSafeInteger(s.proactiveCount24h) || s.proactiveCount24h < 0 ||
      s.proactiveCount24h >= max) return stop("frequency_cap");
  const seen = new Set<number>();
  for (const x of s.sent) {
    if (![1, 2, 3].includes(x.touch) || seen.has(x.touch) ||
        !Number.isFinite(x.at) || x.at < s.lastInboundAt || x.at > s.now)
      return stop("invalid_send_history");
    seen.add(x.touch);
  }
  if (seen.size >= max) return stop("sequence_complete");
  if (s.now - s.lastBusinessReplyAt < 30 * minute) return wait("recent_business_reply");
  const latestSent = Math.max(0, ...s.sent.map(x => x.at));
  if (latestSent && s.now - latestSent < 4 * hour) return wait("minimum_spacing");
  if (!allowedLocalTime(s.now)) return wait("quiet_hours");
  // Do not catch up on missed touches or send multiple overdue contacts.
  for (let i = 0; i < max; i++) {
    const touch = (i + 1) as FollowupTouch;
    if (seen.has(touch) || age >= ends[i]) continue;
    if (age < offsets[i]) return wait("not_due");
    return { action: "propose", touch, objective: objectives[i], expiresAt: s.lastInboundAt + ends[i] };
  }
  return stop("no_remaining_touch");
}
