import { describe, expect, it } from "vitest";
import { planFollowup, type FollowupState } from "./followup";
const hour = 3600000;
const anchor = Date.parse("2026-12-10T12:00:00Z"); // 09:00 Brasília
function state(age: number, patch: Partial<FollowupState> = {}): FollowupState {
  return { now: anchor + age * hour, lastInboundAt: anchor, anchorId: "a", currentInboundId: "a",
    lastBusinessReplyAt: anchor, intent: "cart", enabled: true, consent: true,
    optedOut: false, humanActive: false, complaint: false, orderCompleted: false,
    declined: false, automaticExternal: false, campaignConflict: false,
    deliveryUncertain: false, sent: [], sendPending: false, proactiveCount24h: 0, ...patch };
}
describe("IA V2 — cadência adaptativa", () => {
  it("aguarda 45 minutos", () => {
    expect(planFollowup(state(0.74)).action).toBe("wait");
    expect(planFollowup(state(0.75))).toMatchObject({ action: "propose", touch: 1 });
  });
  it("propõe segundo toque às 6h sem repetir primeiro", () => {
    expect(planFollowup(state(6, { sent: [{touch:1, at:anchor+0.75*hour}], proactiveCount24h:1 }))).toMatchObject({ action:"propose", touch:2 });
  });
  it("não recupera toques perdidos", () => {
    expect(planFollowup(state(6))).toMatchObject({action:"propose", touch:2});
  });
  it("terceiro toque só para intenção alta e dentro do horário", () => {
    const a = Date.parse("2026-12-10T15:00:00Z");
    const p = { now:a+22*hour, lastInboundAt:a, lastBusinessReplyAt:a };
    expect(planFollowup(state(22,p))).toMatchObject({action:"propose",touch:3});
    expect(planFollowup(state(22,{...p,intent:"price_interest"})).action).toBe("stop");
  });
  it("encerra antes de 23h, sem estender a janela", () => {
    expect(planFollowup(state(23))).toMatchObject({ action:"stop", reason:"window_safety_limit" });
    expect(planFollowup(state(24)).action).toBe("stop");
  });
  it("não envia de noite e não acumula mensagens", () => {
    const a = Date.parse("2026-12-10T21:30:00Z");
    expect(planFollowup(state(0.75,{now:a+0.75*hour,lastInboundAt:a,lastBusinessReplyAt:a}))).toMatchObject({action:"wait",reason:"quiet_hours"});
  });
  it("aguarda após resposta recente da empresa", () => {
    expect(planFollowup(state(0.75,{lastBusinessReplyAt:anchor+0.5*hour}))).toMatchObject({action:"wait",reason:"recent_business_reply"});
  });
  it("encerra quando o cliente responde", () => {
    expect(planFollowup(state(1,{currentInboundId:"b"}))).toMatchObject({action:"stop",reason:"invalid_or_changed_anchor"});
  });
  it.each([{enabled:false},{consent:false},{optedOut:true},{humanActive:true},{complaint:true},
    {orderCompleted:true},{declined:true},{automaticExternal:true},{deliveryUncertain:true}])
    ("bloqueia sinal %j", patch => expect(planFollowup(state(1,patch)).action).toBe("stop"));
  it.each(["general","none"] as const)("não retoma intenção %s", intent => {
    expect(planFollowup(state(1,{intent})).action).toBe("stop");
  });
  it("não manda segundo contato para solicitação de cardápio", () => {
    expect(planFollowup(state(6,{intent:"catalog",sent:[{touch:1,at:anchor+hour}],proactiveCount24h:1})).action).toBe("stop");
  });
  it("considera campanhas no limite total de contatos", () => {
    expect(planFollowup(state(6,{intent:"price_interest",proactiveCount24h:2}))).toMatchObject({action:"stop",reason:"frequency_cap"});
    expect(planFollowup(state(1,{campaignConflict:true})).action).toBe("wait");
    expect(planFollowup(state(1,{sendPending:true})).action).toBe("wait");
  });
  it("mantém espaçamento mínimo mesmo se o toque anterior atrasou", () => {
    expect(planFollowup(state(6,{sent:[{touch:1,at:anchor+2*hour+1}],proactiveCount24h:1}))).toMatchObject({action:"wait",reason:"minimum_spacing"});
  });
  it("bloqueia histórico duplicado ou desconhecido", () => {
    expect(planFollowup(state(6,{sent:[{touch:1,at:anchor+hour},{touch:1,at:anchor+hour}]}))).toMatchObject({action:"stop",reason:"invalid_send_history"});
  });
});
