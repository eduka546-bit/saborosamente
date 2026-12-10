import { describe, expect, it, vi } from "vitest";
import { previewV2, type Input, type Ports, type Proposal } from "./core";

const input: Input = {
  conversationId: "verified-contact", messages: [{ id: "1", kind: "text", text: "Oi, tem marmita?" }],
  history: [], humanActive: false, automaticExternal: false, marketingOptOut: false, voiceEnabled: true,
};
const reply: Proposal = { intent: "question", action: "reply", text: "Temos sim! Qual tamanho?", format: "text", items: [] };
function setup(output: unknown = reply) {
  const loadFacts = vi.fn(async () => ({ checkedAt: 1000, products: [
    { id: "a", name: "Frango", weight: 300, available: 4, priceCents: 1900 },
    { id: "b", name: "Carne", weight: 400, available: 0, priceCents: 2400 },
  ], business: {} }));
  const propose = vi.fn(async (_request: Parameters<Ports["propose"]>[0]) => output);
  return { now: () => 1000, loadFacts, propose };
}
describe("WhatsApp IA V2 — núcleo isolado", () => {
  it("não consulta nem responde quando o humano assumiu", async () => {
    const p = setup();
    expect(await previewV2({ ...input, humanActive: true }, p)).toEqual({ status: "ignored", reason: "human_active" });
    expect(p.loadFacts).not.toHaveBeenCalled();
  });
  it("ignora mensagens automáticas identificadas", async () => {
    const p = setup();
    expect((await previewV2({ ...input, automaticExternal: true }, p)).status).toBe("ignored");
    expect(p.propose).not.toHaveBeenCalled();
  });
  it("agrupa mensagens e remove IDs duplicados", async () => {
    const p = setup();
    await previewV2({ ...input, messages: [...input.messages, ...input.messages, { id: "2", kind: "text", text: "de 300g" }] }, p);
    expect(p.propose.mock.calls[0][0].messages.map(m => m.id)).toEqual(["1", "2"]);
  });
  it("não mostra variantes esgotadas ao modelo", async () => {
    const p = setup();
    await previewV2(input, p);
    expect(p.propose.mock.calls[0][0].facts.products.map(x => x.id)).toEqual(["a"]);
  });
  it("não inventa transcrição de áudio", async () => {
    const p = setup();
    expect(await previewV2({ ...input, messages: [{ id: "2", kind: "audio" }] }, p)).toEqual({ status: "handoff", reason: "media_not_interpreted" });
  });
  it("calcula subtotal a partir do catálogo, em centavos", async () => {
    const p = setup({ ...reply, intent: "purchase", items: [{ productId: "a", weight: 300, quantity: 3 }] });
    expect(await previewV2(input, p)).toMatchObject({ status: "preview", subtotalCents: 5700 });
  });
  it("rejeita variante indisponível", async () => {
    const p = setup({ ...reply, items: [{ productId: "b", weight: 400, quantity: 1 }] });
    expect(await previewV2(input, p)).toMatchObject({ status: "handoff", reason: "unavailable_variant" });
  });
  it("soma quantidades duplicadas antes de validar estoque", async () => {
    const p = setup({ ...reply, items: [{ productId: "a", weight: 300, quantity: 3 }, { productId: "a", weight: 300, quantity: 2 }] });
    expect(await previewV2(input, p)).toMatchObject({ status: "handoff", reason: "insufficient_stock" });
  });
  it("rejeita resposta inválida", async () => {
    expect(await previewV2(input, setup({ text: "oi" }))).toMatchObject({ status: "handoff", reason: "invalid_model_output" });
  });
  it("encaminha reclamação mesmo quando o modelo propõe responder", async () => {
    expect(await previewV2(input, setup({ ...reply, intent: "complaint" }))).toMatchObject({ status: "handoff", reason: "human_review" });
  });
  it("exige persistência de cancelamento antes de qualquer resposta", async () => {
    expect(await previewV2(input, setup({ ...reply, intent: "opt_out" }))).toMatchObject({ status: "handoff", reason: "opt_out_requires_persistence" });
  });
  it("bloqueia fatos desatualizados", async () => {
    const p = setup();
    expect(await previewV2(input, { ...p, now: () => 62000 })).toMatchObject({ status: "handoff", reason: "stale_facts" });
    expect(p.propose).not.toHaveBeenCalled();
  });
  it("encaminha se serviço de dados falhar", async () => {
    const p = setup();
    p.loadFacts.mockRejectedValueOnce(new Error("offline"));
    expect(await previewV2(input, p)).toMatchObject({ status: "handoff", reason: "dependency_failure" });
  });
  it("permite prévia de voz em resposta a áudio interpretado", async () => {
    const p = setup({ ...reply, format: "audio" });
    expect(await previewV2({ ...input, messages: [{ id: "2", kind: "audio", text: "Oi, tudo bem?" }] }, p)).toMatchObject({ status: "preview", proposal: { format: "audio" } });
  });
  it("respeita preferência por texto", async () => {
    expect(await previewV2({ ...input, preference: "text" }, setup({ ...reply, format: "audio" }))).toMatchObject({ status: "preview", proposal: { format: "text" } });
  });
  it("mantém valores e PIX em texto", async () => {
    expect(await previewV2({ ...input, preference: "audio" }, setup({ ...reply, format: "audio", text: "R$ 19,00 via PIX" }))).toMatchObject({ status: "preview", proposal: { format: "text" } });
  });
  it("não gera voz se desativada", async () => {
    expect(await previewV2({ ...input, preference: "audio", voiceEnabled: false }, setup({ ...reply, format: "audio" }))).toMatchObject({ status: "preview", proposal: { format: "text" } });
  });
});
