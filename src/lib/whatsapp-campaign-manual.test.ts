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
    expect(personalizarManual(config.variaveis,"Maria","Piên")).toEqual(["Maria"]);
    expect(personalizarManual(["{{nome}}","{{cidade}}","18/12"],"Maria","Piên")).toEqual(["Maria","Piên","18/12"]);
  });
  it("mantém o nome ausente vazio para a exclusão da fila", () => {
    expect(personalizarManual(config.variaveis,"","Piên").some(v=>!v.trim())).toBe(true);
  });
  it("recusa modelo pendente ou reclassificado", () => {
    expect(()=>validarModeloAvisoManual([{...modelo,status:"PENDING"}],config)).toThrow("não está aprovado");
    expect(()=>validarModeloAvisoManual([{...modelo,category:"MARKETING"}],config)).toThrow("não está aprovado");
  });
  it("recusa modelo de utilidade sem relação com a rota e variáveis incompletas", () => {
    expect(()=>validarModeloAvisoManual([{...modelo,components:[{type:"BODY",text:"Sua conta foi atualizada."}]}],config)).toThrow("entrega de amanhã");
    expect(()=>validarModeloAvisoManual([modelo],{...config,variaveis:[]})).toThrow("variáveis sequenciais");
  });
  it("recusa mudanças na Meta após a prévia", () => {
    const snapshot=validarModeloAvisoManual([modelo],config).snapshot;
    expect(()=>validarModeloAvisoManual([modelo],{...config,snapshot})).not.toThrow();
    expect(()=>validarModeloAvisoManual([{...modelo,components:[...modelo.components,{type:"FOOTER",text:"Novo"}]}],{...config,snapshot})).toThrow("alterado na Meta");
  });
  it("recusa placeholders não suportados no cabeçalho ou URLs", () => {
    expect(()=>validarModeloAvisoManual([{...modelo,components:[...modelo.components.filter(c=>c.type!=="HEADER"),{type:"HEADER",format:"TEXT",text:"{{1}}"}]}],config)).toThrow("componentes dinâmicos");
  });
});
