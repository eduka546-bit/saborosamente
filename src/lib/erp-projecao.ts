import {saldoConta,type Conta,type Movimento} from "./financeiro-real";
const cent=(n:number)=>Math.round(Number(n)*100);
export function projetarCaixa(contas:Conta[],movs:Movimento[],hoje:string,dias:number) {
 const fimDate=new Date(hoje+"T12:00:00Z");fimDate.setUTCDate(fimDate.getUTCDate()+dias);
 const fim=fimDate.toISOString().slice(0,10);
 const ids=new Set(contas.filter(c=>c.data_saldo<=hoje).map(c=>c.id));
 const saldo=contas.filter(c=>ids.has(c.id)).reduce((n,c)=>n+cent(saldoConta(c,movs)),0);
 // All pending receipts/payables, not only those assigned to a bank; transfers
 // within included accounts net to zero, and unassigned items are shown apart.
 const pend=movs.filter(m=>m.status==="Pendente"&&m.tipo!=="Transferência"&&m.vencimento<=fim);
 const meses=new Map<string,{receber:number;pagar:number;naoAlocado:number}>();
 for(const m of pend){const chave=(m.vencimento<hoje?hoje:m.vencimento).slice(0,7),x=meses.get(chave)??{receber:0,pagar:0,naoAlocado:0};const v=cent(m.valor);if(m.tipo==="Receita")x.receber+=v;else if(m.tipo==="Despesa")x.pagar+=v;if(!m.conta_id||!ids.has(m.conta_id))x.naoAlocado+=v;meses.set(chave,x);}
 let proj=saldo;
 const rows=Array.from(meses.entries()).sort(([a],[b])=>a.localeCompare(b)).map(([mes,x])=>{proj+=x.receber-x.pagar;return{mes,receber:x.receber/100,pagar:x.pagar/100,naoAlocado:x.naoAlocado/100,saldo:proj/100}});
 return {saldo:saldo/100,fim,rows,final:proj/100,vencidoReceber:pend.filter(m=>m.vencimento<hoje&&m.tipo==="Receita").reduce((n,m)=>n+cent(m.valor),0)/100,vencidoPagar:pend.filter(m=>m.vencimento<hoje&&m.tipo==="Despesa").reduce((n,m)=>n+cent(m.valor),0)/100,contasFuturas:contas.length-ids.size};
}
