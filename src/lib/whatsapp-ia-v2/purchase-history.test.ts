import {describe,it,expect,vi} from "vitest";
import {loadPurchaseMemory,phoneRepresentations,knownPurchaseWeight,type OrderRow,type LineRow} from "./purchase-history";
const phone="5547999990000",now=Date.parse("2026-12-11T12:00:00Z");
const row:OrderRow={id:"own",status:"entregue",created_at:"2026-12-10T12:00:00Z",telefone_cliente:"(47) 99999-0000",cliente_telefone:null};
const line:LineRow={id:"line",pedido_id:"own",produto_id:"chicken",quantidade:2,observacao:"300g"};
const p={id:"chicken",name:"Frango grelhado",weight:300,available:5,priceCents:2090};
function port(rows:OrderRow[],lines:LineRow[]=[line]){
 return {readOrders:vi.fn(async(_phones:string[],_since:string)=>rows),readLines:vi.fn(async(_ids:string[])=>lines)};
}
describe("IA 2.0 — leitura segura de histórico",()=>{
 it("não busca sufixos nem números aproximados",()=>{
   expect(phoneRepresentations(phone)).toContain("(47) 99999-0000");
   expect(phoneRepresentations(phone)).not.toContain("4799990000");
   expect(()=>phoneRepresentations("0000")).toThrow("unverified_phone");
 });
 it("consulta itens somente de pedidos previamente validados",async()=>{
   const db=port([row,{...row,id:"other",telefone_cliente:"5547999990001"},{...row,id:"conflict",cliente_telefone:"5547999990001"},{...row,id:"invalid",cliente_telefone:"desconhecido"},{...row,id:"pending",status:"pendente"}]);
   const m=await loadPurchaseMemory(phone,[p],now,db);
   expect(db.readLines).toHaveBeenCalledExactlyOnceWith(["own"]);
   expect(m.lastPurchase).toEqual([{productId:"chicken",weight:300,quantity:2}]);
 });
 it("não consulta itens se não existe pedido autorizado",async()=>{
   const db=port([{...row,telefone_cliente:"5547999990001"}]);
   expect((await loadPurchaseMemory(phone,[p],now,db)).completedOrders).toBe(0);
   expect(db.readLines).not.toHaveBeenCalled();
 });
 it("não usa itens de pedidos não autorizados",async()=>{
   const db=port([row],[line,{...line,id:"other",pedido_id:"other",quantidade:100}]);
   expect((await loadPurchaseMemory(phone,[p],now,db)).lastPurchase[0].quantity).toBe(2);
 });
 it("não presume gramatura ausente ou ambígua",()=>{
   expect(knownPurchaseWeight("Tamanho: 300g")).toBe(300);
   expect(knownPurchaseWeight("200g ou 300g")).toBe(0);
   expect(knownPurchaseWeight(null)).toBe(0);
 });
 it("bloqueia recompra quando há item não reconhecido",async()=>{
   const db=port([row],[line,{...line,id:"unknown",observacao:"sem tamanho"}]);
   expect((await loadPurchaseMemory(phone,[p],now,db)).lastPurchaseComplete).toBe(false);
 });
 it("bloqueia recompra se uma linha se repetir",async()=>{
   const db=port([row],[line,line]);
   expect((await loadPurchaseMemory(phone,[p],now,db)).lastPurchaseComplete).toBe(false);
 });
 it("rejeita histórico truncado",async()=>{
   const db=port(Array.from({length:101},(_,i)=>({...row,id:String(i)})));
   await expect(loadPurchaseMemory(phone,[p],now,db)).rejects.toThrow("history_truncated");
   expect(db.readLines).not.toHaveBeenCalled();
 });
 it("propaga falha de leitura em vez de inventar compras",async()=>{
   const db=port([row]);db.readLines.mockRejectedValueOnce(Error("offline"));
   await expect(loadPurchaseMemory(phone,[p],now,db)).rejects.toThrow("offline");
 });
});
