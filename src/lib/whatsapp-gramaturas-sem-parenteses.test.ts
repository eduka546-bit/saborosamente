import { describe, expect, it } from "vitest";
import { interpretarResumoWhatsapp, lerCodigos, lerCodigosPorGramatura } from "./whatsapp-order-parser";

describe("resumos de marmitas com códigos TD sem parênteses e blocos por gramatura", () => {
  const mensagem = [
    "200g",
    "1xTD 2-4-10-18-25",
    "",
    "300g",
    "2xTD 2-4-10-18-25 + 4xTD 2-4-6-8",
  ].join("\n");

  it("divide corretamente as 31 marmitas por tamanho e consolida repetidos sem misturar estoques", () => {
    const resultado = interpretarResumoWhatsapp(mensagem);
    expect(resultado.avisos).toEqual([]);
    expect(resultado.itensDetalhados).toEqual([
      ...["TD02", "TD04", "TD10", "TD18", "TD25"].map(codigo => ({
        codigo, quantidade: 1, peso: "200g", pesoExibicao: "200g", precoUnitario: null,
      })),
      ...[["TD02", 6], ["TD04", 6], ["TD10", 2], ["TD18", 2], ["TD25", 2],
        ["TD06", 4], ["TD08", 4]].map(([codigo, quantidade]) => ({
        codigo, quantidade, peso: "300g", pesoExibicao: "300g", precoUnitario: null,
      })),
    ]);
    expect(resultado.itensDetalhados.filter(i => i.peso === "200g")
      .reduce((sum, i) => sum + i.quantidade, 0)).toBe(5);
    expect(resultado.itensDetalhados.filter(i => i.peso === "300g")
      .reduce((sum, i) => sum + i.quantidade, 0)).toBe(26);
    expect(resultado.itensDetalhados.reduce((sum, i) => sum + i.quantidade, 0)).toBe(31);
    expect(resultado.nome).toBeNull();
    expect(resultado.precoUnitario).toBeNull();
    expect(resultado.totalPedido).toBeNull();
    expect(resultado.taxaEntrega).toBeNull();
  });

  it("funciona com 400g, espaços, lista simples e lista entre parênteses", () => {
    const r = interpretarResumoWhatsapp(
      "Tamanho: 400g\n3xTD 01 - 09 - 11 + 2xTD(28)\n1xTD16",
    );
    expect(r.itensDetalhados).toEqual([
      ...["TD01", "TD09", "TD11"].map(codigo => ({
        codigo, quantidade: 3, peso: "400g", pesoExibicao: "400g", precoUnitario: null,
      })),
      {codigo: "TD28", quantidade: 2, peso: "400g", pesoExibicao: "400g", precoUnitario: null},
      {codigo: "TD16", quantidade: 1, peso: "400g", pesoExibicao: "400g", precoUnitario: null},
    ]);
    expect(r.itensDetalhados.reduce((sum,i)=>sum+i.quantidade,0)).toBe(12);
  });

  it("associa códigos repetidos entre linhas ao mesmo tamanho, mas não entre tamanhos", () => {
    const r = lerCodigosPorGramatura([
      "200g:", "1xTD 02-04", "2xTD02",
      "300g:", "2xTD 02-04", "1xTD(04)",
    ]);
    expect(r?.itens.map(i => [i.codigo, i.peso, i.quantidade])).toEqual([
      ["TD02", "200g", 3], ["TD04", "200g", 1],
      ["TD02", "300g", 2], ["TD04", "300g", 3],
    ]);
  });

  it("não confunde quantidades de uma lista sem parênteses com números de preços", () => {
    expect(lerCodigos("2xTD 2-4-10-18-25 + 4xTD 2-4-6-8")).toEqual([
      ...[2,4,10,18,25].map(n=>({codigo:"TD"+String(n).padStart(2,"0"),quantidade:2})),
      ...[2,4,6,8].map(n=>({codigo:"TD"+String(n).padStart(2,"0"),quantidade:4})),
    ]);
    expect(lerCodigos("20x14,00")).toEqual([]);
  });

  it("mantém compatibilidade com os códigos tradicionais TD/SO/CO", () => {
    expect(lerCodigos("1xTD(1-9-11)")).toEqual([
      { codigo: "TD01", quantidade: 1 },
      { codigo: "TD09", quantidade: 1 },
      { codigo: "TD11", quantidade: 1 },
    ]);
    expect(lerCodigos("2xTD(8)")).toEqual([{codigo:"TD08",quantidade:2}]);
    expect(lerCodigos("3xSO(06)")).toEqual([{codigo:"SO06",quantidade:3}]);
    expect(lerCodigos("2xCO 01-03")).toEqual([
      {codigo:"CO01",quantidade:2},
      {codigo:"CO03",quantidade:2},
    ]);
  });

  it("não atribui tamanho inventado se houver códigos antes do primeiro cabeçalho", () => {
    const r = lerCodigosPorGramatura(["2xTD01","300g","2xTD 02-04"]);
    expect(r?.itens.map(i=>i.codigo)).toEqual(["TD02","TD04"]);
    expect(r?.avisos.some(a=>a.includes("antes do primeiro cabeçalho"))).toBe(true);
  });
});
