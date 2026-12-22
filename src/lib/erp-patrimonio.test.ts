import {describe,it,expect} from "vitest";
import {depreciacaoAte} from "./erp-patrimonio";
const a={inicio_uso:"2026-01-10",baixa_em:null,custo_aquisicao:100,residual:10,vida_meses:7};
describe("depreciação gerencial",()=>{
 it("preserva centavos e valor residual",()=>{
 const meses=Array.from({length:7},(_,i)=>depreciacaoAte(a,"2026-"+String(i+1).padStart(2,"0")).mensal);
 expect(Math.round(meses.reduce((s,n)=>s+n,0)*100)).toBe(9000);
 expect(depreciacaoAte(a,"2026-08")).toMatchObject({mensal:0,acumulado:90,valorLiquido:10});
 });
 it("não deprecia antes do uso nem no mês de baixa",()=>{
 expect(depreciacaoAte(a,"2025-12").mensal).toBe(0);
 expect(depreciacaoAte({...a,baixa_em:"2026-03-10"},"2026-03")).toMatchObject({meses:2,mensal:0});
 });
});
