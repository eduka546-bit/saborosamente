import { describe, expect, it } from "vitest";
import { prepararImagemCarrinho } from "./carrinho-imagem-cliente";

describe("imagem completa de carrinhos para confirmação pelo cliente", () => {
  it("preserva todas as 20 linhas sem ocultar nenhuma e total do carrinho", () => {
    const carrinho = {
      id: "eb37ad9d-1234",
      nome: "Cliente Exemplo",
      valor_total: 458,
      itens: Array.from({length:20},(_,i)=>({
        nome: `Refeição escolhida ${i+1}`,
        productId: `produto:${i+1}`,
        quantity: 1,
        weight: i%2===0?"200g":"300g",
        subtotal: 22.9,
      })),
      email: "nao-copiar@example.org",
      telefone: "(47) 99999-0000",
      recuperacao_whatsapp_consentimento: false,
      status: "abandonado",
      updated_at: "2026-12-01",
    };
    const resumo = prepararImagemCarrinho(carrinho);
    expect(resumo.itens).toHaveLength(20);
    expect(resumo.itens[0].nome).toBe("Refeição escolhida 1");
    expect(resumo.itens[19].nome).toBe("Refeição escolhida 20");
    expect(resumo.quantidadeUnidades).toBe(20);
    expect(resumo.total).toBe(458);
    expect(Object.keys(resumo).sort()).toEqual(["cliente","identificador","itens","quantidadeUnidades","total"]);
    expect(JSON.stringify(resumo)).not.toContain("nao-copiar@example.org");
    expect(JSON.stringify(resumo)).not.toContain("recuperacao_whatsapp_consentimento");
  });

  it("reproduz dois itens personalizados iguais sem mesclar suas quantidades", () => {
    const r = prepararImagemCarrinho({
      id:"eb37ad9d",
      nome:"Cliente Teste",
      valor_total:137.4,
      itens:[
        {nome:"Marmita Personalizada (M)",quantity:3,subtotal:68.7,custom:true},
        {nome:"Marmita Personalizada (M)",quantity:3,subtotal:68.7,custom:true},
      ],
    });
    expect(r.itens).toHaveLength(2);
    expect(r.itens.map(i=>[i.quantidade,i.precoUnitario,i.subtotal])).toEqual([[3,22.900000000000002,68.7],[3,22.900000000000002,68.7]]);
    expect(r.quantidadeUnidades).toBe(6);
    expect(r.total).toBe(137.4);
    expect(r.itens[0].detalhes).toEqual([]);
  });

  it("exibe ingredientes personalizados quando snapshot contém montagem detalhada", () => {
    const r = prepararImagemCarrinho({
      id:"a", nome:"Cliente", valor_total:23,
      itens:[{nome:"Marmita Personalizada (M)",quantity:1,subtotal:23,custom:true,
        customItens:[
          {nome:"Arroz branco",gramatura:100,modoPreparo:""},
          {nome:"Frango",gramatura:120,modoPreparo:"Grelhado"},
        ]}],
    });
    expect(r.itens[0].detalhes).toEqual(["Arroz branco (100 g)", "Frango (120 g) · Grelhado"]);
  });

  it("detalha todos os sabores dos combos quando disponíveis no snapshot", () => {
    const r = prepararImagemCarrinho({
      nome:"Cliente", valor_total:140,
      itens:[{nome:"Combo Pratos Mais Vendidos - 10un",quantity:1,subtotal:140,
        comboPronto:{sabores:[{productId:"td01",quantity:2},{productId:"td02",quantity:8}]}}],
    },[{id:"td01",nome:"TD01 - Alcatra"},{id:"td02",nome:"TD02 - Almôndegas"}]);
    expect(r.itens[0].detalhes).toEqual(["2× TD01 - Alcatra", "8× TD02 - Almôndegas"]);
    expect(r.itens[0].quantidade).toBe(1);
  });

  it("usa subtotal salvo e lida com itens antigos e valores ausentes sem inventar montagem", () => {
    const r = prepararImagemCarrinho({
      itens:[{nome:"Prato G",quantidade:2,tamanho:"400g",preco:20},
        {nome:"Prato P",quantity:1,subtotal:14}],
      valor_total:54,
    });
    expect(r.itens.map(i=>[i.quantidade,i.tamanho,i.subtotal,i.precoUnitario]))
      .toEqual([[2,"400g",40,20],[1,"",14,14]]);
    expect(r.itens.every(i=>i.detalhes.length===0)).toBe(true);
  });
});
