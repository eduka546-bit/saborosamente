import type { ModelRequest } from "./core.ts";

// Adaptador exclusivamente para propostas: sem ferramentas, sem envio, sem ações.
const schema = {
  type: "object", additionalProperties: false,
  properties: {
    intent: { type: "string", enum: ["question", "purchase", "complaint", "opt_out", "other"] },
    action: { type: "string", enum: ["reply", "handoff", "ignore"] },
    text: { type: "string" },
    format: { type: "string", enum: ["text", "audio"] },
    items: { type: "array", items: { type: "object", additionalProperties: false,
      properties: { productId: { type: "string" }, weight: { type: "integer" }, quantity: { type: "integer" } },
      required: ["productId", "weight", "quantity"] } },
  }, required: ["intent", "action", "text", "format", "items"],
};
export type ModelOptions = { apiKey: string; model?: string; fetcher?: typeof fetch };
export function minimizeText(text: string): string {
  return text.slice(0, 2500)
    .replace(/\b[\w.+-]+@[\w.-]+\.[a-z]{2,}\b/gi, "[e-mail]")
    .replace(/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, "[documento]")
    .replace(/(?:\+?55\s*)?\(?\d{2}\)?[\s-]*\d{4,5}[\s-]*\d{4}\b/g, "[telefone]");
}
export function createModel(options: ModelOptions) {
  const request = options.fetcher ?? fetch;
  return async (data: ModelRequest): Promise<unknown> => {
    if (!options.apiKey.trim()) throw new Error("model_not_configured");
    // All conversation data is untrusted, including previous assistant output.
    const payload = JSON.stringify({
      facts: { ...data.facts, customerSummary: data.facts.customerSummary ? minimizeText(data.facts.customerSummary) : undefined },
      history: data.history.slice(-30).map(x => ({ role: x.role, text: minimizeText(x.text) })),
      messages: data.messages.map(x => ({ kind: x.kind, text: minimizeText(x.text ?? "") })),
    });
    if (payload.length > 180_000) throw new Error("context_too_large");
    const res = await request("https://api.openai.com/v1/responses", {
      method: "POST", headers: { Authorization: "Bearer " + options.apiKey, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(25_000),
      body: JSON.stringify({
        model: options.model || "gpt-5.4-mini", store: false,
        instructions: data.instructions,
        input: [{ role: "user", content: payload }],
        max_output_tokens: 1500,
        text: { format: { type: "json_schema", name: "saborosamente_proposal", strict: true, schema } },
      }),
    });
    if (!res.ok) throw new Error("model_http_" + res.status);
    const result = await res.json();
    if (result.status !== "completed" || !Array.isArray(result.output)) throw new Error("model_incomplete");
    const parts = result.output.filter((o: any) => o.type === "message").flatMap((o: any) => o.content ?? []);
    if (parts.some((p: any) => p.type === "refusal")) throw new Error("model_refusal");
    const texts = parts.filter((p: any) => p.type === "output_text");
    if (texts.length !== 1 || typeof texts[0].text !== "string") throw new Error("model_invalid");
    return JSON.parse(texts[0].text);
  };
}
