import {loadPurchaseMemory,type OrderRow,type LineRow} from "../../../src/lib/whatsapp-ia-v2/purchase-history.ts";
import type {Product} from "../../../src/lib/whatsapp-ia-v2/core.ts";

// Internal, read-only adapter. Caller must verify administrator authorization,
// pilot expiry and possession of the exact sender before invoking. Not yet wired
// to any public endpoint, webhook or background job.
export async function loadVerifiedPurchaseHistory(db:any,verifiedSender:string,products:Product[],now:number){
  return loadPurchaseMemory(verifiedSender,products,now,{
    async readOrders(phones,since){
      const columns="id,status,created_at,telefone_cliente,cliente_telefone";
      const results=await Promise.all(["telefone_cliente","cliente_telefone"].map(column=>
        db.from("pedidos").select(columns).in(column,phones).eq("status","entregue")
          .gte("created_at",since).order("created_at",{ascending:false}).limit(101)
      ));
      const byId=new Map<string,OrderRow>();
      for(const r of results){
        if(r.error||!Array.isArray(r.data)||r.data.length>=101)throw Error("history_unavailable");
        for(const row of r.data as OrderRow[]){
          const prior=byId.get(row.id);
          if(prior&&JSON.stringify(prior)!==JSON.stringify(row))throw Error("history_changed");
          byId.set(row.id,row);
        }
      }
      return [...byId.values()];
    },
    async readLines(ids){
      if(!ids.length||ids.length>30)throw Error("invalid_order_selection");
      const {data,error}=await db.from("pedido_itens").select("id,pedido_id,produto_id,quantidade,observacao")
        .in("pedido_id",ids).order("id").limit(2001);
      if(error||!Array.isArray(data)||data.length>=2001)throw Error("history_items_unavailable");
      return data as LineRow[];
    },
  });
}
