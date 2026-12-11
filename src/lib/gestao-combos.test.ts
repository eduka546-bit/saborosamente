import { describe, expect, it } from "vitest";
import { distribuirComboSugerido } from "./gestao-combos";

describe("combos sugeridos", () => {
  it("distribui na ordem das preferências, privilegiando variedade", () => {
    const r = distribuirComboSugerido([{id:"a",stock:8},{id:"b",stock:8},{id:"c",stock:8}],5);
    expect([...r.allocation]).toEqual([["a",2],["b",2],["c",1]]);
    expect(r.remaining).toBe(0);
  });
  it("respeita o saldo individual e informa unidades faltantes", () => {
    const r = distribuirComboSugerido([{id:"a",stock:2},{id:"b",stock:1}],10);
    expect([...r.allocation]).toEqual([["a",2],["b",1]]);
    expect(r.remaining).toBe(7);
  });
  it("ignora estoque zerado, negativo, nulo e fracionário", () => {
    const r = distribuirComboSugerido([{id:"a",stock:0},{id:"b",stock:-1},{id:"c",stock:null},{id:"d",stock:2.5}],20);
    expect(r.allocation.size).toBe(0);
    expect(r.remaining).toBe(20);
  });
  it("não soma saldos duplicados do mesmo identificador", () => {
    const r = distribuirComboSugerido([{id:"a",stock:4},{id:"a",stock:2}],5);
    expect(r.allocation.get("a")).toBe(2);
    expect(r.remaining).toBe(3);
  });
  it("completa vinte unidades quando houver estoque suficiente", () => {
    const r = distribuirComboSugerido([{id:"a",stock:20}],20);
    expect(r.allocation.get("a")).toBe(20);
    expect(r.remaining).toBe(0);
  });
});
