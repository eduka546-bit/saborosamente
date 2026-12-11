import {describe,it,expect} from "vitest";
import {purchaseMemory,purchaseMemoryContext,fictionalPurchaseMemory,canonicalPhone,type CompletedPurchase,type PurchaseLine} from "./purchase-memory";
const now=Date.parse("2026-12-11T12:00:00Z"), phone="5547999990000";
const p={id:"frango",name:"Frango grelhado",weight:300,available:5,priceCents:2090};
const o:CompletedPurchase={id:"a",status:"entregue",phone,at:"2026-12-10T12:00:00Z"};
const line:PurchaseLine={orderId:"a",productId:p.id,weight:300,quantity:2};
describe("IA 2.0 — memória de compras",()=>{
  it("normaliza DDI e máscara, mas não inventa nono dígito",()=>{
    expect(canonicalPhone("(47) 99999-0000")).toBe(phone);
    expect(canonicalPhone("4799990000")).not.toBe(phone);
    expect(canonicalPhone("cliente "+phone)).toBeNull();
  });
  it("usa apenas compras entregues, recentes e do número exato",()=>{
    const m=purchaseMemory(phone,[o,{...o,id:"b",phone:"5547999990001"},{...o,id:"c",status:"cancelado"},{...o,id:"d",status:"pendente"},{...o,id:"e",at:"2025-01-01"},{...o,id:"f",at:"2027-01-01"}],[line],[p],now);
    expect(m.completedOrders).toBe(1);expect(m.lastPurchase).toEqual([{productId:p.id,weight:300,quantity:2}]);
  });
  it("rejeita telefones conflitantes no mesmo pedido",()=>{
    expect(purchaseMemory(phone,[{...o,alternatePhone:"5547999990001"}],[line],[p],now).completedOrders).toBe(0);
  });
  it("não mistura itens de outros pedidos",()=>{
    const m=purchaseMemory(phone,[o],[line,{...line,orderId:"other",quantity:4}],[p],now);
    expect(m.lastPurchase[0].quantity).toBe(2);
  });
  it("soma itens da mesma variante e confere estoque",()=>{
    const m=purchaseMemory(phone,[o],[line,{...line,quantity:4}],[p],now);
    expect(m.lastPurchaseComplete).toBe(false);expect(m.lastPurchase).toEqual([]);
  });
  it("não permite recompra parcial silenciosa",()=>{
    const m=purchaseMemory(phone,[o],[line,{...line,productId:"unavailable"}],[p],now);
    expect(m.lastPurchaseComplete).toBe(false);expect(m.lastPurchase).toEqual([]);
  });
  it("ignora sabores indisponíveis entre favoritos",()=>{
    expect(purchaseMemory(phone,[o],[line],[{...p,available:0}],now).favorites).toEqual([]);
  });
  it("rejeita quantidades inválidas e pesos desconhecidos",()=>{
    for(const l of [{...line,quantity:0},{...line,quantity:1.5},{...line,weight:150}]){
      const m=purchaseMemory(phone,[o],[l],[p],now);expect(m.lastPurchaseComplete).toBe(false);
    }
  });
  it("não conta pedido duplicado",()=>{
    expect(purchaseMemory(phone,[o,o],[line],[p],now).completedOrders).toBe(1);
  });
  it("resumo não inclui telefone ou identificador de pedido",()=>{
    const s=purchaseMemoryContext(purchaseMemory(phone,[o],[line],[p],now));
    expect(s).not.toContain(phone);expect(s).not.toContain('"orderId"');expect(s).not.toContain('"at"');
  });
  it("memória fictícia usa apenas variantes disponíveis",()=>{
    expect(fictionalPurchaseMemory([{...p,available:0}]).lastPurchase).toEqual([]);
    expect(fictionalPurchaseMemory([p]).lastPurchase[0]).toEqual({productId:p.id,weight:300,quantity:1});
  });
});
