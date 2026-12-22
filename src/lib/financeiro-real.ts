export type Conta = { id: string; nome: string; tipo: string; saldo_inicial: number; data_saldo: string; ativo: boolean };
export type Movimento = { id: string; descricao: string; tipo: string; categoria: string; natureza: string; centro: string; valor: number; competencia: string; vencimento: string; liquidacao: string | null; status: string; conta_id: string | null; destino_id: string | null; documento: string | null; observacao: string | null };
export type Taxa = { id: string; operadora: string; modalidade: string; parcelas: number; percentual: number; tarifa_fixa: number; dias_repasse: number; vigencia: string; ativo: boolean };
export const brl = (n: number) => n.toLocaleString("pt-BR", {style: "currency",currency: "BRL"});
export const hoje = () => new Intl.DateTimeFormat("en-CA",{timeZone:"America/Sao_Paulo",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
const cents = (n: number) => Math.round(Number(n)*100);
export function saldoConta(c: Conta, movimentos: Movimento[]) {
  return (cents(c.saldo_inicial)+movimentos.filter(m=>m.status==="Liquidado" && m.liquidacao && m.liquidacao>=c.data_saldo).reduce((s,m)=>{
    const v=cents(m.valor);
    return s+(m.conta_id===c.id?(m.tipo==="Receita"?v:-v):0)+(m.tipo==="Transferência" && m.destino_id===c.id?v:0);
  },0))/100;
}
export function resumo(movimentos: Movimento[], inicio: string, fim: string, dataHoje: string) {
  const ativos=movimentos.filter(m=>m.status!=="Cancelado" && m.tipo!=="Transferência");
  const regime=(campo:"competencia"|"liquidacao")=>ativos.filter(m=>{const d=m[campo];return d && d>=inicio && d<=fim && (campo==="competencia"||m.status==="Liquidado");});
  const total=(rows:Movimento[],tipo:string)=>rows.filter(m=>m.tipo===tipo).reduce((s,m)=>s+cents(m.valor),0)/100;
  const caixa=regime("liquidacao"), competencia=regime("competencia");
  const pendentes=ativos.filter(m=>m.status==="Pendente");
  return {recebido:total(caixa,"Receita"),pago:total(caixa,"Despesa"),receitaCompetencia:total(competencia,"Receita"),despesaCompetencia:total(competencia,"Despesa"),
    receber:total(pendentes,"Receita"),pagar:total(pendentes,"Despesa"),vencido:total(pendentes.filter(m=>m.vencimento<dataHoje),"Despesa"),
    fixo:total(competencia.filter(m=>m.natureza==="Fixa"),"Despesa"),variavel:total(competencia.filter(m=>m.natureza==="Variável"),"Despesa")};
}
export function taxaSimulada(valor:number,taxa:Taxa){const custo=Math.round((valor*Number(taxa.percentual)/100+Number(taxa.tarifa_fixa))*100)/100; return {custo,liquido:Math.round((valor-custo)*100)/100};}
