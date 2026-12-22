import { describe, expect, it } from "vitest";
import { gerarConteudoComanda } from "./qz-print";
const venda={id:"12345678-1234-1234-1234-123456789abc",created_at:"2026-12-21T17:00:00Z",nome_cliente:"Balcão",metodo_entrega:"retirada",metodo_pagamento:"Pix",valor_total:17,taxa_entrega:0,desconto_aplicado:2,itens:[{nome:"Marmita",quantidade:1,preco_unitario:20,observacao:"Peso: 300g"}]};
describe("comprovante comercial",()=>{
 it("identifica documento sem valor fiscal e exibe ajuste residual do pedido",()=>{
  const t=gerarConteudoComanda({...venda,comprovante_venda:true},32);
  expect(t).toContain("COMPROVANTE DE VENDA");
  expect(t).toContain("SEM VALOR FISCAL");
  expect(t).toContain("Outros ajustes:");
  expect(t).toContain("- R$ 1.00");
  expect(t).toContain("R$ 17.00");
 });
 it("preserva o modelo de comanda existente",()=>{
  const t=gerarConteudoComanda(venda,32);
  expect(t).toContain("PEDIDO #789ABC");
  expect(t).not.toContain("COMPROVANTE DE VENDA");
  expect(t).not.toContain("Outros ajustes:");
 });
});
