import { describe, expect, it } from "vitest";
import { saldoConta, resumo, taxaSimulada, type Movimento, type Conta, type Taxa } from "./financeiro-real";
const conta: Conta={id:"a",nome:"Banco",tipo:"Banco",saldo_inicial:100,data_saldo:"2026-12-01",ativo:true};
const base: Movimento={id:"1",descricao:"teste",tipo:"Receita",categoria:"Venda",natureza:"Variável",centro:"Loja",valor:50,competencia:"2026-12-10",vencimento:"2026-12-11",liquidacao:"2026-12-11",status:"Liquidado",conta_id:"a",destino_id:null,documento:null,observacao:null};
describe("financeiro real",()=>{
 it("separa transferências, cancelamentos e pendências do resultado",()=>{
  const rows=[base,{...base,id:"2",tipo:"Transferência",valor:20,destino_id:"b"},{...base,id:"3",tipo:"Despesa",status:"Pendente",liquidacao:null,valor:30},{...base,id:"4",status:"Cancelado",liquidacao:null}];
  expect(saldoConta(conta,rows)).toBe(130);
  expect(saldoConta({...conta,id:"b",saldo_inicial:0},rows)).toBe(20);
  expect(resumo(rows,"2026-12-01","2026-12-31","2026-12-21")).toMatchObject({recebido:50,pago:0,receitaCompetencia:50,despesaCompetencia:30,pagar:30,vencido:30});
 });
 it("calcula taxa percentual mais tarifa fixa",()=>expect(taxaSimulada(100,{percentual:2.5,tarifa_fixa:0.3} as Taxa)).toEqual({custo:2.8,liquido:97.2}));
});
import { projetarCaixa } from "./erp-projecao";
describe("projeção de caixa",()=>{
 it("agrega vencimentos atrasados, exclui cancelados e não duplica transferências",()=>{
  const rows:Movimento[]=[base,{...base,id:"p1",tipo:"Despesa",valor:30,status:"Pendente",liquidacao:null,vencimento:"2026-12-10",conta_id:null},{...base,id:"p2",valor:25,status:"Pendente",liquidacao:null,vencimento:"2027-01-02"},{...base,id:"p3",tipo:"Transferência",valor:20,status:"Pendente",liquidacao:null,destino_id:"b"},{...base,id:"p4",status:"Cancelado",liquidacao:null}];
  const p=projetarCaixa([conta,{...conta,id:"b",saldo_inicial:0},{...conta,id:"f",saldo_inicial:500,data_saldo:"2027-01-01"}],rows,"2026-12-21",30);
  expect(p).toMatchObject({saldo:150,final:145,vencidoPagar:30,contasFuturas:1});
  expect(p.rows).toEqual([{mes:"2026-12",receber:0,pagar:30,naoAlocado:30,saldo:120},{mes:"2027-01",receber:25,pagar:0,naoAlocado:0,saldo:145}]);
 });
});
