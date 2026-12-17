import { describe, expect, it } from "vitest";
import { personalizarManual, validarModeloAvisoManual } from "./whatsapp-campaign-manual";

const config = { name: "comunicado_recesso_entregas", language: "pt_BR", variaveis: ["{{nome}}"] };
const modelo = {
  name: config.name, language: config.language, status: "APPROVED", category: "UTILITY",
  components: [
    { type: "HEADER", format: "IMAGE" },
    { type: "BODY", text: "Olá, {{1}}! Amanhã será nossa última entrega antes do recesso." },
  ],
};

describe("seleção manual de aviso de entrega", () => {
  it("aceita o modelo aprovado, preserva mídia e personaliza o nome", () => {
    const result = validarModeloAvisoManual([modelo], config);
    expect(result.format).toBe("IMAGE");
    expect(result.modelo.name).toBe(config.name);
    expect(personalizarManual(config.variaveis, "Maria", "Piên")).toEqual(["Maria"]);
    expect(personalizarManual(["{{nome}}", "{{cidade}}", "18/12"], "Maria", "Piên")).toEqual(["Maria", "Piên", "18/12"]);
  });
  it("mantém o nome ausente vazio para a exclusão da fila", () => {
    expect(personalizarManual(config.variaveis, "", "Piên").some(v => !v.trim())).toBe(true);
  });
  it("recusa modelo pendente ou reclassificado", () => {
    expect(() => validarModeloAvisoManual([{ ...modelo, status: "PENDING" }], config)).toThrow("não está aprovado");
    expect(() => validarModeloAvisoManual([{ ...modelo, category: "MARKETING" }], config)).toThrow("não está aprovado");
  });
  it("recusa modelo de utilidade sem relação com a rota e variáveis incompletas", () => {
    expect(() => validarModeloAvisoManual([{ ...modelo, components: [{ type: "BODY", text: "Sua conta foi atualizada." }] }], config)).toThrow("entrega de amanhã");
    expect(() => validarModeloAvisoManual([modelo], { ...config, variaveis: [] })).toThrow("variáveis sequenciais");
  });
  it("recusa mudanças no conteúdo aprovado após a prévia", () => {
    const snapshot = validarModeloAvisoManual([modelo], config).snapshot;
    expect(() => validarModeloAvisoManual([modelo], { ...config, snapshot })).not.toThrow();
    expect(() => validarModeloAvisoManual([{ ...modelo, components: [...modelo.components, { type: "FOOTER", text: "Novo" }] }], { ...config, snapshot })).toThrow("alterado na Meta");
  });
  it("ignora alterações nos exemplos de mídia retornados pela Meta", () => {
    const modeloComExemplo = {
      ...modelo,
      components: [
        { type: "HEADER", format: "IMAGE", example: { header_handle: ["handle-antigo"] } },
        { type: "BODY", text: modelo.components[1].text, example: { body_text: [["Maria"]] } },
      ],
    };
    const snapshot = validarModeloAvisoManual([modeloComExemplo], config).snapshot;
    const metaAtualizada = {
      ...modeloComExemplo,
      components: [
        { type: "HEADER", format: "IMAGE", example: { header_handle: ["handle-novo"] } },
        { type: "BODY", text: modelo.components[1].text, example: { body_text: [["João"]] } },
      ],
    };
    expect(() => validarModeloAvisoManual([metaAtualizada], { ...config, snapshot })).not.toThrow();
  });
  it("continua bloqueando mudanças reais no texto, formato ou botão", () => {
    const snapshot = validarModeloAvisoManual([modelo], config).snapshot;
    const textoAlterado = { ...modelo, components: [
      { ...modelo.components[0] },
      { type: "BODY", text: "Olá, {{1}}! Amanhã a entrega foi alterada." },
    ] };
    const headerAlterado = { ...modelo, components: [{ type: "HEADER", format: "VIDEO" }, modelo.components[1]] };
    const botaoAlterado = { ...modelo, components: [...modelo.components, {
      type: "BUTTONS", buttons: [{ type: "QUICK_REPLY", text: "Confirmar agora" }],
    }] };
    expect(() => validarModeloAvisoManual([textoAlterado], { ...config, snapshot })).toThrow("alterado na Meta");
    expect(() => validarModeloAvisoManual([headerAlterado], { ...config, snapshot })).toThrow("alterado na Meta");
    expect(() => validarModeloAvisoManual([botaoAlterado], { ...config, snapshot })).toThrow("alterado na Meta");
  });
  it("mantém compatibilidade com snapshots antigos quando só os exemplos mudaram", () => {
    const legado = JSON.stringify([
      { type: "HEADER", format: "IMAGE", example: { header_handle: ["handle-antigo"] } },
      modelo.components[1],
    ]);
    const atual = {
      ...modelo,
      components: [
        { type: "HEADER", format: "IMAGE", example: { header_handle: ["handle-atual"] } },
        modelo.components[1],
      ],
    };
    expect(() => validarModeloAvisoManual([atual], { ...config, snapshot: legado })).not.toThrow();
  });
  it("recusa placeholders não suportados no cabeçalho ou URLs", () => {
    expect(() => validarModeloAvisoManual([{ ...modelo, components: [...modelo.components.filter(c => c.type !== "HEADER"), { type: "HEADER", format: "TEXT", text: "{{1}}" }] }], config)).toThrow("componentes dinâmicos");
  });
});
