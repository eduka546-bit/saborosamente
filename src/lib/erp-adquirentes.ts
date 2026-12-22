import {csvRows} from "./erp-conciliacao";
export const tiposEvento=["Venda","Liquidação","Cancelamento","Chargeback","Antecipação","Ajuste"] as const;
export type EventoAdquirente={referencia_externa:string;tipo:typeof tiposEvento[number];data:string;transacao_externa:string;parcela_externa:number;bruto:number;taxas:number;liquido:number};
export const cabecalhoAdquirente="referencia_externa;tipo;data;transacao_externa;parcela_externa;bruto;taxas;liquido";
const money=(s:string)=>{
 const x=s.trim();
 if(!/^-?\d+(?:[.,]\d{1,2})?$/.test(x))throw Error("Use valores decimais sem separador de milhares.");
 const n=Number(x.replace(",","."));
 if(!Number.isFinite(n)||Math.abs(n)>=1e12)throw Error("Valor fora do limite.");return n;
};
export function parseEventosAdquirente(text:string):EventoAdquirente[]{
 if(text.length>2_000_000)throw Error("Arquivo acima de 2 MB.");
 const rows=csvRows(text.replace(/^\uFEFF/,""),";");
 if(rows.shift()?.map(x=>x.trim()).join(";")!==cabecalhoAdquirente)throw Error("O cabeçalho deve seguir o modelo CSV do ERP.");
 if(!rows.length||rows.length>1000)throw Error("Importe 1 a 1000 eventos.");
 const seen=new Map<string,string>();
 return rows.map((row,i)=>{
  if(row.length!==8)throw Error("Linha "+(i+2)+": quantidade de colunas inválida.");
  const [ref,tipo,data,tx,p,br,ta,li]=row.map(v=>v.trim());
  if(!ref||ref.length>200||!tiposEvento.includes(tipo as EventoAdquirente["tipo"])||!/^\d{4}-\d{2}-\d{2}$/.test(data)||!Number.isFinite(Date.parse(data+"T00:00:00Z"))||new Date(data+"T00:00:00Z").toISOString().slice(0,10)!==data||!/^[A-Za-z0-9_-]{1,128}$/.test(tx)||!/^\d{1,2}$/.test(p)||Number(p)<1||Number(p)>48)throw Error("Linha "+(i+2)+": referência, tipo, data, transação ou parcela inválida.");
  const bruto=money(br),taxas=money(ta),liquido=money(li);
  if(bruto<0||taxas<0||(tipo==="Liquidação"&&(bruto<=0||taxas>=bruto||Math.round(bruto*100)-Math.round(taxas*100)!==Math.round(liquido*100))))throw Error("Linha "+(i+2)+": valores não conciliam.");
  const item={referencia_externa:ref,tipo:tipo as EventoAdquirente["tipo"],data,transacao_externa:tx,parcela_externa:Number(p),bruto,taxas,liquido};
  const prev=seen.get(ref);if(prev&&prev!==JSON.stringify(item))throw Error("Referência repetida com informações divergentes.");seen.set(ref,JSON.stringify(item));
  return item;
 });
}
