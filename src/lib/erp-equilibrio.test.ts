import {describe,it,expect} from "vitest";
import {pontoEquilibrio} from "./erp-equilibrio";
describe("ponto de equilíbrio",()=>{
 it("arredonda unidades para cima e calcula meta",()=>expect(pontoEquilibrio(100,20,8,50)).toMatchObject({contribuicao:12,margem:.6,unidades:9,receita:180,unidadesMeta:13,receitaMeta:260}));
 it("não inventa equilíbrio com contribuição negativa",()=>expect(pontoEquilibrio(100,10,11)).toBeNull());
});
