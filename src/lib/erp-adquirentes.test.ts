import {describe,it,expect} from "vitest";
import {cabecalhoAdquirente,parseEventosAdquirente} from "./erp-adquirentes";
const csv=(...rows:string[])=>[cabecalhoAdquirente,...rows].join("\n");
describe("importação normalizada de evidências de adquirentes",()=>{
 it("preserva zeros à esquerda, valores reais e eventos negativos",()=>{
  expect(parseEventosAdquirente(csv("rep1;Liquidação;2026-12-21;000789;1;100,00;3,25;96,75","cb1;Chargeback;2026-12-21;000789;1;100;0;-100"))).toEqual([{referencia_externa:"rep1",tipo:"Liquidação",data:"2026-12-21",transacao_externa:"000789",parcela_externa:1,bruto:100,taxas:3.25,liquido:96.75},{referencia_externa:"cb1",tipo:"Chargeback",data:"2026-12-21",transacao_externa:"000789",parcela_externa:1,bruto:100,taxas:0,liquido:-100}]);
 });
 it("rejeita liquidação divergente e referência conflitante",()=>{
  expect(()=>parseEventosAdquirente(csv("x;Liquidação;2026-12-21;abc;1;100;3;96"))).toThrow();
  expect(()=>parseEventosAdquirente(csv("x;Venda;2026-12-21;abc;1;100;0;100","x;Venda;2026-12-21;abc;1;90;0;90"))).toThrow();
 });
});
