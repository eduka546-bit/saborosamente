import { canonicalPhone, purchaseMemory, type CompletedPurchase, type PurchaseLine, type PurchaseMemory } from "./purchase-memory.ts";
import type { Product } from "./core.ts";

export type OrderRow = { id:string; status:string|null; created_at:string|null; telefone_cliente:string|null; cliente_telefone:string|null };
export type LineRow = { id:string; pedido_id:string; produto_id:string|null; quantidade:number|null; observacao:string|null };
export type HistoryPort = {
  readOrders(phones:string[],since:string):Promise<OrderRow[]>;
  readLines(orderIds:string[]):Promise<LineRow[]>;
};
// Exact common representations only; never suffix or fuzzy matching.
// Unrecognized storage formats are omitted rather than risk a false match.
export function phoneRepresentations(phone:string):string[] {
  const n=canonicalPhone(phone);
  if(!n || n!==phone)throw Error("unverified_phone");
  const ddd=n.slice(2,4),local=n.slice(4),prefix=local.slice(0,-4),end=local.slice(-4);
  return [...new Set([n,"+"+n,n.slice(2),ddd+" "+local,ddd+" "+prefix+"-"+end,
    "("+ddd+") "+prefix+"-"+end,"("+ddd+")"+prefix+"-"+end,
    "55 "+ddd+" "+prefix+"-"+end,"+55 "+ddd+" "+prefix+"-"+end,
    "+55 ("+ddd+") "+prefix+"-"+end])];
}
export function knownPurchaseWeight(obs:unknown):number {
  if(typeof obs!=="string")return 0;
  // Only unambiguous explicit size. Do not infer from product name or price.
  const matches=[...obs.matchAll(/\b(200|300|400)\s*g\b/gi)].map(m=>Number(m[1]));
  const unique=[...new Set(matches)];
  return unique.length===1?unique[0]:0;
}
export async function loadPurchaseMemory(sender:string,products:Product[],now:number,port:HistoryPort):Promise<PurchaseMemory> {
  const forms=phoneRepresentations(sender);
  if(!Number.isFinite(now))throw Error("invalid_clock");
  const since=new Date(now-180*86400000).toISOString();
  const rows=await port.readOrders(forms,since);
  if(rows.length>100)throw Error("history_truncated");
  const counts=new Map<string,number>();
  for(const row of rows)counts.set(row.id,(counts.get(row.id)??0)+1);
  const owned=rows.filter(r=>{
    const primary=canonicalPhone(r.telefone_cliente),alternate=canonicalPhone(r.cliente_telefone);
    const at=Date.parse(r.created_at??"");
    const hasPrimary=!!r.telefone_cliente?.trim(),hasAlternate=!!r.cliente_telefone?.trim();
    return !!r.id && counts.get(r.id)===1 && r.status?.trim().toLowerCase()==="entregue" &&
      (primary===sender||alternate===sender) &&
      (!hasPrimary||primary===sender)&&(!hasAlternate||alternate===sender) &&
      Number.isFinite(at)&&at>=Date.parse(since)&&at<=now;
  }).sort((a,b)=>Date.parse(b.created_at!)-Date.parse(a.created_at!)).slice(0,30);
  const orders:CompletedPurchase[]=owned.map(r=>({id:r.id,status:"entregue",phone:r.telefone_cliente,
    alternatePhone:r.cliente_telefone,at:r.created_at!}));
  if(!orders.length)return purchaseMemory(sender,[],[],products,now);
  const ids=orders.map(o=>o.id), allowed=new Set(ids);
  const raw=await port.readLines(ids);
  if(raw.length>2000)throw Error("history_items_truncated");
  const seen=new Set<string>();
  const lines:PurchaseLine[]=raw.filter(r=>allowed.has(r.pedido_id)).map(r=>{
    const duplicate=!r.id||seen.has(r.id);seen.add(r.id);
    return {orderId:r.pedido_id,productId:r.produto_id??"",weight:duplicate?0:knownPurchaseWeight(r.observacao),
      quantity:duplicate?0:r.quantidade??0};
  });
  return purchaseMemory(sender,orders,lines,products,now);
}
