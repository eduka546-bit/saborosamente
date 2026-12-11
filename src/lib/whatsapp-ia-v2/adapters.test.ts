import { describe, it, expect, vi } from "vitest";
import { createModel, minimizeText } from "./model";
import { buildFacts } from "./facts";
import { normalizarPrecosMarmita } from "../combo-rules";
import { transcribeRecording } from "./transcription";

const request = {
  instructions: "test", facts: { checkedAt: 1, products: [], business: {} },
  history: [], messages: [{ id: "local-only", kind: "text" as const, text: "Oi, meu e-mail é teste@example.com" }],
};
const proposal = { intent: "question", action: "reply", text: "Oi!", format: "text", items: [] };
describe("IA V2 — adaptadores sem rede real", () => {
  it("usa resposta estruturada, desativa armazenamento e minimiza identificadores", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({
      status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: JSON.stringify(proposal) }] }],
    }));
    expect(await createModel({ apiKey: "test-key", fetcher })(request)).toEqual(proposal);
    const [url, init] = fetcher.mock.calls[0];
    const body = JSON.parse(String(init?.body));
    expect(url).toBe("https://api.openai.com/v1/responses");
    expect(body.store).toBe(false);
    expect(body.text.format.strict).toBe(true);
    expect(body.input[0].content).not.toContain("teste@example.com");
    expect(body.input[0].content).not.toContain("local-only");
    expect(body.tools).toBeUndefined();
    expect(minimizeText("CPF 123.456.789-01")).toContain("[documento]");
  });
  it("rejeita saída incompleta", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ status: "incomplete" }));
    await expect(createModel({ apiKey: "test-key", fetcher })(request)).rejects.toThrow("model_incomplete");
  });
  it("rejeita recusa em vez de tentar fabricar resposta", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({
      status: "completed", output: [{ type: "message", content: [{ type: "refusal", refusal: "no" }] }],
    }));
    await expect(createModel({ apiKey: "test-key", fetcher })(request)).rejects.toThrow("model_refusal");
  });
  it("não consulta modelo sem configuração", async () => {
    const fetcher = vi.fn<typeof fetch>();
    await expect(createModel({ apiKey: "", fetcher })(request)).rejects.toThrow("model_not_configured");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("usa exatamente a tabela padrão do checkout se não há configuração própria", () => {
    const facts = buildFacts({ checkedAt: 1, products: [], rates: [], settings: { parametros_loja: {} }, groups: [], ingredients: [] });
    expect(facts.business.tabelaPrecosMarmitas).toEqual(normalizarPrecosMarmita(undefined));
    expect(facts.business.origemTabelaPrecos).toBe("tabela padrão do checkout");
  });
  it("bloqueia uma tabela personalizada incompleta em vez de misturar valores", () => {
    expect(() => buildFacts({ checkedAt: 1, products: [], rates: [], settings: { parametros_loja: { precos_marmita: { "200g": {unit: 16} } } }, groups: [], ingredients: [] })).toThrow("unverified_price_table");
  });
  it("filtra produtos ocultos, esgotados e com estoque incerto", () => {
    const price = { unit: 20, t5: 19, t10: 18, t20: 17 };
    const item = { nome: "Frango grelhado", tipo_produto: "marmita", categoria: "Marmitas",
      ativo: true, visivel_online: true, controle_estoque: true, preco: 20,
      preco_300g: 20, preco_400g: 20, estoque_200g: 0, estoque_300g: 4, estoque_400g: null };
    const facts = buildFacts({ checkedAt: 1,
      products: [{ ...item, id: "a" }, { ...item, id: "hidden", visivel_online: false },
        { ...item, id: "soup", tipo_produto: "sopa" }],
      rates: [], settings: { parametros_loja: { precos_marmita: { "200g": price, "300g": price, "400g": price } } },
      groups: [], ingredients: [] });
    expect(facts.products).toEqual([{ id: "a", name: "Frango grelhado", weight: 300, available: 4, priceCents: 2000 }]);
    expect(JSON.stringify(facts)).not.toContain("hidden");
  });
  it("transcreve gravação permitida com modelo atual", async () => {
    const fetcher = vi.fn<typeof fetch>(async () => Response.json({ text: " Quero três marmitas. " }));
    expect(await transcribeRecording(new Blob(["fake"], { type: "audio/ogg" }), { apiKey: "test", fetcher })).toBe("Quero três marmitas.");
    const form = fetcher.mock.calls[0][1]?.body as FormData;
    expect(form.get("model")).toBe("gpt-transcribe");
    expect(form.get("language")).toBeNull();
    expect(form.getAll("languages[]")).toEqual(["pt"]);
    expect(form.getAll("keywords[]")).toContain("SaborosaMente");
  });
  it("bloqueia arquivos de tipo indevido e vazios sem consumir API", async () => {
    const fetcher = vi.fn<typeof fetch>();
    for (const recording of [new Blob(["fake"], { type: "text/html" }), new Blob([], { type: "audio/ogg" })]) {
      await expect(transcribeRecording(recording, { apiKey: "test", fetcher })).rejects.toThrow("unsupported_recording");
    }
    expect(fetcher).not.toHaveBeenCalled();
  });
});
