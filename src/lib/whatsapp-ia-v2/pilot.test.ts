import { describe, expect, it } from "vitest";
import { eligiblePilot, pilotStillCurrent, type PilotState } from "./pilot";

const valid: PilotState = {
  enabled: true, allowedNumber: "5547999990000", sender: "5547999990000",
  globalActive: false, conversationMode: "ia", type: "text",
  messageId: "wamid.synthetic", dedupeConfirmed: true, automaticExternal: false,
  batchSenders: ["5547999990000"],
};
describe("IA V2 — piloto restrito", () => {
  it("permite apenas combinação explícita de todas as proteções", () => {
    expect(eligiblePilot(valid)).toBe(true);
    expect(eligiblePilot({...valid,type:"audio"})).toBe(true);
    expect(eligiblePilot({...valid,type:"voice"})).toBe(true);
    expect(eligiblePilot({...valid,type:"image"})).toBe(true);
  });
  it.each([
    { enabled: false }, { allowedNumber: undefined }, { allowedNumber: "" },
    { allowedNumber: "47999990000" }, { sender: "47999990000" },
    { sender: "5547999990001" }, { globalActive: true },
    { conversationMode: "humano" }, { conversationMode: undefined },
    { type: "document" }, { messageId: "" }, { dedupeConfirmed: false },
    { automaticExternal: true }, { batchSenders: [] },
    { batchSenders: ["5547999990000", "5547999990001"] },
  ])("bloqueia cenário inseguro %j", (patch) => {
    expect(eligiblePilot({ ...valid, ...patch })).toBe(false);
  });
  it("revalida o modo humano, número e pausa antes de enviar", () => {
    expect(pilotStillCurrent(valid, valid, "r1", "r1")).toBe(true);
    expect(pilotStillCurrent(valid, { ...valid, conversationMode: "humano" }, "r1", "r1")).toBe(false);
    expect(pilotStillCurrent(valid, { ...valid, enabled: false }, "r1", "r1")).toBe(false);
    expect(pilotStillCurrent(valid, valid, "r1", "r2")).toBe(false);
    expect(pilotStillCurrent(valid, valid, "", "")).toBe(false);
    expect(pilotStillCurrent(valid, { ...valid, messageId: "wamid.new" }, "r1", "r1")).toBe(false);
  });
});
