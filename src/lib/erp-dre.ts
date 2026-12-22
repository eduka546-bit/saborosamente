import type {Movimento} from "./financeiro-real";

export const categoriasFinanceiras=[
 "Vendas","Outras receitas operacionais","Estorno de vendas","Ingredientes e insumos","Embalagens","Aluguel","Energia elétrica","Água","Gás","Funcionários","Encargos e benefícios","Marketing","Contabilidade","Internet e telefone","Sistemas e assinaturas","Manutenção","Limpeza e higiene","Entrega e combustível","Taxas de pagamento","Estorno de taxas","Impostos","Pró-labore","Equipamentos","Depreciação registrada","Juros e tarifas bancárias","Receitas financeiras","Receitas não operacionais","Despesas não operacionais","Aporte de capital","Empréstimo recebido","Amortização principal","Distribuição de lucros","Compra de imobilizado","Ajustes identificados","Outros"
] as const;
export const dreLabels={
 vendas:"Vendas registradas",estornoVendas:"Devoluções de vendas",outrasReceitas:"Outras receitas operacionais",tributos:"Tributos registrados",taxas:"Taxas de pagamento",estornoTaxas:"Taxas devolvidas",entrega:"Entrega e combustível",fixas:"Despesas operacionais fixas",variaveis:"Despesas operacionais variáveis",depreciacao:"Depreciação registrada",financeiro:"Resultado financeiro",naoOperacional:"Resultado não operacional identificado",revisar:"Lançamentos a classificar",compras:"Compras de insumos e embalagens",patrimonial:"Movimentos patrimoniais/financiamento"
} as const;
export type GrupoDre=keyof typeof dreLabels;
export type AtivoVinculado={movimento_id:string|null;custo_aquisicao:number};
const operacionais=new Set(["Aluguel","Energia elétrica","Água","Gás","Funcionários","Encargos e benefícios","Marketing","Contabilidade","Internet e telefone","Sistemas e assinaturas","Manutenção","Limpeza e higiene","Pró-labore"]);
const centavos=(v:number)=>Math.round(Number(v)*100);
function grupo(m:Movimento,ativos:AtivoVinculado[]):GrupoDre{
 const r=m.tipo==="Receita",d=m.tipo==="Despesa",c=m.categoria;
 if(c==="Vendas"&&r)return "vendas";
 if(c==="Estorno de vendas"&&d)return "estornoVendas";
 if(c==="Outras receitas operacionais"&&r)return "outrasReceitas";
 if(c==="Estorno de taxas"&&r)return "estornoTaxas";
 if(c==="Taxas de pagamento"&&d)return "taxas";
 if(c==="Impostos"&&d)return "tributos";
 if(c==="Entrega e combustível"&&d)return "entrega";
 if(c==="Depreciação registrada"&&d)return "depreciacao";
 if((c==="Juros e tarifas bancárias"&&d)||(c==="Receitas financeiras"&&r))return "financeiro";
 if((c==="Receitas não operacionais"&&r)||(c==="Despesas não operacionais"&&d))return "naoOperacional";
 if(d&&["Ingredientes e insumos","Embalagens"].includes(c))return "compras";
 if((r&&["Aporte de capital","Empréstimo recebido"].includes(c))||(d&&["Amortização principal","Distribuição de lucros","Compra de imobilizado"].includes(c)))return "patrimonial";
 if(d&&c==="Equipamentos"&&ativos.some(a=>a.movimento_id===m.id&&centavos(a.custo_aquisicao)===centavos(m.valor)))return "patrimonial";
 if(d&&operacionais.has(c)&&m.natureza!=="Não operacional")return m.natureza==="Fixa"?"fixas":m.natureza==="Variável"?"variaveis":"revisar";
 return "revisar"; // Never infer the type of ambiguous entries, even if marked non-operational.
}
export function calcularDre(movs:Movimento[],mes:string,cmvMaterial:number,ativos:AtivoVinculado[]){
 const grupos=Object.fromEntries(Object.keys(dreLabels).map(g=>[g,0])) as Record<GrupoDre,number>;
 const detalhes:Record<GrupoDre,Record<string,{valor:number;quantidade:number}>>=Object.fromEntries(Object.keys(dreLabels).map(g=>[g,Object.create(null)])) as Record<GrupoDre,Record<string,{valor:number;quantidade:number}>>;
 let saldoLancado=0,revisarQtd=0;
 for(const m of movs){
  if(!m.competencia.startsWith(mes)||m.status==="Cancelado"||!["Receita","Despesa"].includes(m.tipo))continue;
  const v=centavos(m.valor)*(m.tipo==="Receita"?1:-1),g=grupo(m,ativos);
  grupos[g]+=v;saldoLancado+=v;
  const chave=m.categoria+" · "+m.tipo;
  const det=detalhes[g][chave]??{valor:0,quantidade:0};det.valor+=v;det.quantidade++;detalhes[g][chave]=det;
  if(g==="revisar")revisarQtd++;
 }
 const cmv=-centavos(cmvMaterial);
 const receitaLiquidaVendas=grupos.vendas+grupos.estornoVendas;
 // Since the current tax category doesn't distinguish tax incidence, keep it a separate expense.
 const margemBruta=receitaLiquidaVendas+cmv;
 const contrib= margemBruta+grupos.outrasReceitas+grupos.tributos+grupos.taxas+grupos.estornoTaxas+grupos.entrega;
 const operacional=contrib+grupos.fixas+grupos.variaveis+grupos.depreciacao;
 const identificado=operacional+grupos.financeiro+grupos.naoOperacional;
 const parcial=identificado+grupos.revisar;
 return {grupos,detalhes,cmv,receitaLiquidaVendas,margemBruta,contrib,operacional,identificado,parcial,saldoLancado,revisarQtd,
   conciliacao:saldoLancado-grupos.compras-grupos.patrimonial+cmv};
}
