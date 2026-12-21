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
