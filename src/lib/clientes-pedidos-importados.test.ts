import { describe, expect, it } from "vitest";
import { clientesDePedidosImportados, clienteCorrespondeBusca, rotuloOrigemCliente } from "./clientes-pedidos-importados";

const pedido = { id:"a", origem:"pedidos10", created_at:"2026-12-01T12:00:00Z", nome_cliente:"Cliente Exemplo",
  telefone_cliente:"(47) 99999-0000", email_cliente:"exemplo@example.com", endereco_cidade:"São Bento do Sul",
  endereco_bairro:"Centro", endereco_rua:"Rua Exemplo", endereco_numero:"12", endereco_complemento:"A",
  endereco_cep:"00000-000", endereco_referencia:"Portão verde" };

describe("busca comercial de clientes importados",()=>{
  it("recupera nome, contato e endereço de pedido P10 sem ID de conta",()=>{
    const [c]=clientesDePedidosImportados([pedido],"exemplo");
    expect(c).toMatchObject({id:"pedido:a",historico:true,origemHistorico:"pedidos10",nome:"Cliente Exemplo",
      telefone:"(47) 99999-0000",email:"exemplo@example.com",endereco:"Rua Exemplo",numero:"12",
      bairro:"Centro",cidade:"São Bento do Sul",complemento:"A",referencia:"Portão verde"});
    expect(rotuloOrigemCliente(c.origemHistorico)).toBe("Pedidos10");
  });
  it("reconhece telefone com DDI, parênteses e hífen",()=>{
    expect(clientesDePedidosImportados([pedido],"+55 47 99999-0000")).toHaveLength(1);
    expect(clienteCorrespondeBusca({nome:"José",telefone:""},"jose")).toBe(true);
    expect(clientesDePedidosImportados([pedido],"99999-1111")).toHaveLength(0);
  });
  it("recupera endereço anterior completo quando o último pedido foi retirada",()=>{
    const [c]=clientesDePedidosImportados([pedido,{...pedido,id:"b",created_at:"2026-12-02T12:00:00Z",endereco_rua:null,endereco_numero:null,endereco_bairro:null,endereco_referencia:null}],"exemplo");
    expect(c.id).toBe("pedido:b");
    expect(c.endereco).toBe("Rua Exemplo");
    expect(c.numero).toBe("12");
    expect(c.referencia).toBe("Portão verde");
  });
  it("mantém homônimos separados e não inventa dados ausentes",()=>{
    const r=clientesDePedidosImportados([pedido,{id:"b",origem:"pedidos10",cliente_nome:"Cliente Exemplo"},{id:"c",origem:"pedidos10",cliente_nome:"Cliente Exemplo"},{...pedido,id:"d",telefone_cliente:"47988881111"}],"exemplo");
    expect(r).toHaveLength(4);
    expect(r.find(c=>c.id==="pedido:b")).toMatchObject({telefone:null,endereco:null,numero:null,email:null});
  });
  it("aceita campos legados e manual, exclui dados de auditoria",()=>{
    const r=clientesDePedidosImportados([{id:"legacy",origem:"manual",cliente_nome:"Cliente Exemplo",cliente_telefone:"47999990000"},
      {...pedido,id:"w",origem:"whatsapp"},{...pedido,id:"t",origem:"auditoria_teste"}],"exemplo");
    expect(r.map(c=>c.origemHistorico).sort()).toEqual(["manual","whatsapp"]);
    expect(r.find(c=>c.origemHistorico==="manual")?.telefone).toBe("47999990000");
  });
});
