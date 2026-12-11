import type { Product, Draft } from "./core.ts";

export type CompletedPurchase = { id:string; status:string; phone:unknown; alternatePhone?:unknown; at:string };
export type PurchaseLine = { orderId:string; productId:string; weight:number; quantity:number };
export type PurchaseMemory = {
  completedOrders:number;
  favorites:Array<{productId:string;name:string;weight:number;timesOrdered:number;availableNow:number}>;
  lastPurchase:Draft[];
  lastPurchaseComplete:boolean;
};
// Exact normalized identity only. No matching by suffix, name or ninth-digit guesses.
export function canonicalPhone(value:unknown):string|null {
  if(typeof value!=="string" || !/^\+?[\d().\s-]+$/.test(value))return null;
  const n=value.replace(/\D/g,"");
  if(/^55[1-9]\d{9,10}$/.test(n))return n;
  if(/^[1-9]\d{9,10}$/.test(n))return "55"+n;
  return null;
}
export function purchaseMemory(sender:string,orders:CompletedPurchase[],lines:PurchaseLine[],products:Product[],now:number):PurchaseMemory {
  const empty:PurchaseMemory={completedOrders:0,favorites:[],lastPurchase:[],lastPurchaseComplete:false};
  const phone=canonicalPhone(sender);
  if(!phone||!Number.isFinite(now))return empty;
  const seen=new Set<string>();
  const owned=orders.filter(o=>{
    const p=canonicalPhone(o.phone),a=canonicalPhone(o.alternatePhone);
    const at=Date.parse(o.at);
    return o.status.trim().toLowerCase()==="entregue" &&
      (p===phone||a===phone) && (!p||p===phone)&&(!a||a===phone) &&
      Number.isFinite(at)&&at<=now&&at>=now-180*86400000&&!!o.id;
  }).sort((a,b)=>Date.parse(b.at)-Date.parse(a.at)).filter(o=>{
    if(seen.has(o.id))return false;seen.add(o.id);return true;
  }).slice(0,30);
  if(!owned.length)return empty;
  const available=new Map(products.filter(p=>Number.isSafeInteger(p.available)&&p.available>0).map(p=>[JSON.stringify([p.id,p.weight]),p]));
  const ranking=new Map<string,{p:Product;orders:Set<string>}>();
  const last:Draft[]=[];let complete=true;
  for(const order of owned){
    const items=lines.filter(l=>l.orderId===order.id);
    if(order.id===owned[0].id&&!items.length)complete=false;
    const sums=new Map<string,number>();
    for(const l of items){
      const key=JSON.stringify([l.productId,l.weight]);
      if(!Number.isSafeInteger(l.quantity)||l.quantity<1||l.quantity>100||![200,300,400].includes(l.weight)){
        if(order.id===owned[0].id)complete=false;continue;
      }
      sums.set(key,(sums.get(key)??0)+l.quantity);
    }
    for(const [key,quantity] of sums){
      const p=available.get(key);
      if(!p||quantity>100){
        if(order.id===owned[0].id)complete=false;continue;
      }
      const r=ranking.get(key)??{p,orders:new Set<string>()};r.orders.add(order.id);ranking.set(key,r);
      if(order.id===owned[0].id){
        if(quantity>p.available)complete=false;
        else last.push({productId:p.id,weight:p.weight,quantity});
      }
    }
  }
  return {completedOrders:owned.length,favorites:[...ranking.values()].sort((a,b)=>b.orders.size-a.orders.size||a.p.name.localeCompare(b.p.name,"pt-BR")).slice(0,5)
    .map(r=>({productId:r.p.id,name:r.p.name,weight:r.p.weight,timesOrdered:r.orders.size,availableNow:r.p.available})),
    lastPurchase:complete?last:[],lastPurchaseComplete:complete&&last.length>0};
}
export function purchaseMemoryContext(memory:PurchaseMemory):string {
  return JSON.stringify({
    completedOrders:memory.completedOrders,
    favorites:memory.favorites,
    lastPurchase:memory.lastPurchaseComplete?memory.lastPurchase:[],
    lastPurchaseComplete:memory.lastPurchaseComplete,
    rule:"Preferências são sugestões, não escolhas atuais. Não revele histórico sem pedido explícito. Não deduza condições de saúde ou restrições alimentares. Confirme sabores, quantidades, preços e estoque antes de repetir. Se o último pedido estiver incompleto, não ofereça repetição exata."
  });
}
// Demo fixture uses current available variants but fictional purchase frequencies.
export function fictionalPurchaseMemory(products:Product[]):PurchaseMemory {
  const chosen=products.filter(p=>p.available>0).slice(0,3);
  return {completedOrders:chosen.length?3:0,favorites:chosen.map((p,i)=>({productId:p.id,name:p.name,weight:p.weight,timesOrdered:3-i,availableNow:p.available})),
    lastPurchase:chosen.map(p=>({productId:p.id,weight:p.weight,quantity:1})),lastPurchaseComplete:chosen.length>0};
}
