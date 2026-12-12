import { describe, expect, it } from "vitest";
import { calcularCustoPreparacao, custoComMargemReceita, linhasCustoReceita } from "./cozinha-custos";

describe("diagnóstico de custos da gestão", () => {
  it("não duplica ingrediente já identificado na montagem", () => {
    const ing = { id: "i1", nome: "Arroz", unidade_medida: "g", custo_por_kg: 10 };
    const montagem = [{ id: "m1", nome: "Arroz", gramas_200: 70 }];
    const antigas = [{ id: "r1", ingrediente_id: "i1", gramas_200: 70 }];
    const linhas = linhasCustoReceita({ preparacoes: [] }, antigas, montagem, [], new Map(), [ing]);
    expect(linhas).toHaveLength(1);
    expect(linhas[0].id).toBe("m1");
  });

  it("mantém a linha antiga se parte da montagem não tiver vínculo", () => {
    const ing = { id: "i1", nome: "Arroz", unidade_medida: "g", custo_por_kg: 10 };
    const montagem = [{ id: "m1", nome: "Arroz", gramas_200: 70 }, { id: "m2", nome: "Componente desconhecido", gramas_200: 130 }];
    const antigas = [{ id: "r2", ingrediente_id: "i2", gramas_200: 130 }];
    const linhas = linhasCustoReceita({ preparacoes: [] }, antigas, montagem, [], new Map(), [ing]);
    expect(linhas.map(l => l.id)).toEqual(["m1", "r2"]);
  });

  it("sinaliza ingrediente sem preço e preparação sem rendimento", () => {
    const preps = new Map([["p1", { nome: "Molho", rendimento_final_g: 0 }]]);
    const items = new Map([["p1", [{ ingrediente_id: "i1", quantidade: 100 }]]]);
    const ings = new Map([["i1", { nome: "Tomate", custo_por_kg: 0 }]]);
    const result = calcularCustoPreparacao("p1", preps, items, ings);
    expect(result.pendencias).toContain("Molho: rendimento pronto não cadastrado");
    expect(result.pendencias).toContain("Tomate: preço não cadastrado");
  });

  it("detecta vínculos circulares em preparações", () => {
    const preps = new Map([["p1", { nome: "Molho", rendimento_final_g: 100 }]]);
    const items = new Map([["p1", [{ preparacao_componente_id: "p1", quantidade: 100 }]]]);
    expect(calcularCustoPreparacao("p1", preps, items, new Map()).pendencias).toContain("Molho: vínculo circular");
  });

  it("aplica a margem de segurança uma única vez", () => {
    expect(custoComMargemReceita(10, 20)).toEqual({ base: 10, margem: 2, total: 12 });
  });
});
