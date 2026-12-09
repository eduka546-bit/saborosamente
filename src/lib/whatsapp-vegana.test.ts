import { describe, expect, it } from "vitest";
import { interpretarResumoWhatsapp } from "./whatsapp-order-parser";

describe("pedido por código com descrição e gramatura", () => {
  const item = "3x VG04 - Estrogonofe de Palmito com Arroz e Batata Rústica (300g)";
  it("interpreta pedido vegano já pago, sem classificar como P10", () => {
    const p = interpretarResumoWhatsapp(["Pedido Cliente Exemplo", "", "Vegana:", item, "", "Valor: R$ 66,00 - Pagamento Efetuado"].join("\n"));
    expect(p.nome).toBe("Cliente Exemplo");
    expect(p.itensDetalhados).toEqual([{codigo:"VG04", quantidade:3, peso:"300g", pesoExibicao:"300g", precoUnitario:22, nomeItemManual:"VG04 - Estrogonofe de Palmito com Arroz e Batata Rústica"}]);
    expect(p.totalPedido).toBe(66);
    expect(p.pagamento).toBe("online_pago");
    expect(p.valorPago).toBeUndefined();
    expect(p.telefone).toBeNull();
    expect(p.metodoEntrega).toBeNull();
  });
  it("interpreta encomenda vegana com retirada, telefone e sem pagamento informado", () => {
    const p = interpretarResumoWhatsapp(["Pedido Cliente Exemplo", "Telefone: (47) 9999-0000", "Retirada na Loja", "", "Vegana:", item, "", "Valor: R$ 66,00"].join("\n"));
    expect(p.nome).toBe("Cliente Exemplo");
    expect(p.telefone).toBe("(47) 9999-0000");
    expect(p.metodoEntrega).toBe("retirada");
    expect(p.itensDetalhados).toEqual([{codigo:"VG04", quantidade:3, peso:"300g", pesoExibicao:"300g", precoUnitario:22, nomeItemManual:"VG04 - Estrogonofe de Palmito com Arroz e Batata Rústica"}]);
    expect(p.totalPedido).toBe(66);
    expect(p.pagamento).toBeNull();
  });
  it("não inventa valor pago ou forma de pagamento", () => {
    const p = interpretarResumoWhatsapp(item+"\nValor: R$ 66,00 - Pagamento Pendente");
    expect(p.pagamento).toBeNull();
    expect(p.totalPedido).toBe(66);
  });
  it("preserva tamanhos diferentes e não rateia preços sem base", () => {
    const p = interpretarResumoWhatsapp("1x VG04 - Prato (200g)\n2x TD08 - Parmegiana (400g)\nValor: R$ 66,00");
    expect(p.itensDetalhados.map(i=>[i.codigo,i.peso,i.precoUnitario,i.nomeItemManual])).toEqual([["VG04","200g",null,undefined],["TD08","400g",null,undefined]]);
    expect(p.avisos.length).toBeGreaterThan(0);
  });
  it("não transforma um TD inexistente em registro manual", () => {
    const p = interpretarResumoWhatsapp("3x TD99 - Prato (400g)\nValor: R$ 66,00");
    expect(p.itensDetalhados[0].nomeItemManual).toBeUndefined();
    expect(p.itensDetalhados[0].peso).toBe("400g");
  });
});
