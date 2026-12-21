import {describe,it,expect} from "vitest";
import {limiteMei2026,receitaRegistrada} from "./erp-mei";
describe("controle de referência MEI",()=>{
 it("proporcionaliza somente o ano de abertura",()=>{
  expect(limiteMei2026("2026-12-21",2026)).toBe(6750);
  expect(limiteMei2026("2026-01-01",2026)).toBe(81000);
  expect(limiteMei2026("2024-07-01",2026)).toBe(81000);
  expect(limiteMei2026("2026-01-01",2027)).toBeNull();
 });
 it("não trata competências sem registro como receita zero",()=>{
  const r=receitaRegistrada([{mes:"2026-10-01",receita_bruta:2000},{mes:"2026-12-01",receita_bruta:0}],2026,"2026-10-10","2026-12-21");
  expect(r).toEqual({total:2000,ausentes:["2026-11"],registrados:2});
 });
});
