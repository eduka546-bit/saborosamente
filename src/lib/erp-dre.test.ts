import {describe,it,expect} from "vitest";
import {calcularDre} from "./erp-dre";
import type {Movimento} from "./financeiro-real";
const base:Movimento={id:"1",descricao:"teste",tipo:"Receita",categoria:"Vendas",natureza:"Variável",centro:"Loja",valor:1000,competencia:"2026-01-01",vencimento:"2026-01-02",status:"Pendente",liquidacao:null,conta_id:null,destino_id:null,documento:null,observacao:null};
const linha=(categoria:string,valor:number,tipo="Despesa",extra:Partial<Movimento>={}):Movimento=>({...base,categoria,valor,tipo,...extra});
describe("DRE gerencial por competência",()=>{
 it("separa devoluções, taxas, compras, patrimônio, CMV e concilia o saldo dos lançamentos",()=>{
  const r=calcularDre([base,linha("Estorno de vendas",100),linha("Taxas de pagamento",30),linha("Estorno de taxas",5,"Receita"),linha("Ingredientes e insumos",400),linha("Embalagens",50),linha("Aluguel",150,"Despesa",{natureza:"Fixa"}),linha("Impostos",20),linha("Equipamentos",300,"Despesa",{id:"bem"}),linha("Empréstimo recebido",500,"Receita"),linha("Amortização principal",100),linha("Depreciação registrada",10),linha("Juros e tarifas bancárias",20),linha("Outros",15),linha("Vendas",300,"Receita",{competencia:"2026-02-01"}),linha("Vendas",300,"Receita",{status:"Cancelado"}),linha("Ajustes identificados",50,"Transferência")],"2026-01",300,[{movimento_id:"bem",custo_aquisicao:300}]);
  expect(r.grupos).toMatchObject({vendas:100000,estornoVendas:-10000,taxas:-3000,estornoTaxas:500,compras:-45000,patrimonial:10000,fixas:-15000,tributos:-2000,depreciacao:-1000,financeiro:-2000,revisar:-1500});
  expect(r.margemBruta).toBe(60000);
  expect(r.parcial).toBe(36000);
  expect(r.conciliacao).toBe(r.parcial);
 });
 it("não assume custo de equipamento sem vínculo nem classifica sinais incompatíveis",()=>{
  const r=calcularDre([linha("Equipamentos",20,"Despesa",{id:"bem"}),linha("Estorno de vendas",10,"Receita"),linha("Vendas",5),linha("Funcionários",10,"Despesa",{natureza:"Não operacional"}),linha("Compra de imobilizado",1.01),linha("Outros",0.01,"Receita")],"2026-01",0,[{movimento_id:"bem",custo_aquisicao:30}]);
  expect(r.grupos.revisar).toBe(-2499);expect(r.revisarQtd).toBe(5);expect(r.grupos.patrimonial).toBe(-101);expect(r.conciliacao).toBe(r.parcial);
 });
});
