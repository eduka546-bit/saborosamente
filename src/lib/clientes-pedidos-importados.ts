/** Fichas administrativas extraídas de pedidos já importados, sem criar contas. */
export type OrigemClienteComercial = "whatsapp" | "manual" | "pedidos10";
export type ClientePedidoImportado = {
  id: string;
  historico: true;
  origemHistorico: OrigemClienteComercial;
  nome: string | null;
  telefone: string | null;
  email: string | null;
  cidade: string | null;
  bairro: string | null;
  endereco: string | null;
  numero: string | null;
  complemento: string | null;
  cep: string | null;
  referencia: string | null;
};
const primeiro = (...valores: unknown[]): string | null => {
  for (const v of valores) if (typeof v === "string" && v.trim()) return v.trim();
  return null;
};
export const normalizarTelefoneCliente = (v: unknown) => String(v ?? "").replace(/\D/g,"").replace(/^55(?=\d{10,11}$)/,"");
const normalizarNome = (v: unknown) => String(v ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();
export function clienteCorrespondeBusca(cliente: {nome?: string | null; telefone?: string | null}, busca: string): boolean {
  const termo = normalizarNome(busca);
  const numeros = normalizarTelefoneCliente(busca);
  return !!termo && (normalizarNome(cliente.nome).includes(termo) ||
    (numeros.length >= 4 && normalizarTelefoneCliente(cliente.telefone).includes(numeros)));
}
export function rotuloOrigemCliente(origem?: OrigemClienteComercial): string {
  return origem === "pedidos10" ? "Pedidos10" : origem === "manual" ? "Pedido manual" : "WhatsApp";
}
export function clientesDePedidosImportados(
  pedidos: Array<Record<string, unknown>>, busca: string,
): ClientePedidoImportado[] {
  const vistos = new Map<string, ClientePedidoImportado>();
  const ordenados = [...pedidos].sort((a,b)=>String(b.created_at ?? "").localeCompare(String(a.created_at ?? "")));
  for (const p of ordenados) {
    const origem = p.origem;
    if (origem !== "whatsapp" && origem !== "manual" && origem !== "pedidos10") continue;
    const id = String(p.id ?? "");
    if (!id) continue;
    const ficha: ClientePedidoImportado = {
      id: "pedido:" + id, historico: true, origemHistorico: origem,
      nome: primeiro(p.nome_cliente,p.cliente_nome),
      telefone: primeiro(p.telefone_cliente,p.cliente_telefone),
      email: primeiro(p.email_cliente,p.cliente_email),
      cidade: primeiro(p.endereco_cidade), bairro: primeiro(p.endereco_bairro),
      // Não interpretar automaticamente texto livre como rua/número.
      endereco: primeiro(p.endereco_rua), numero: primeiro(p.endereco_numero),
      complemento: primeiro(p.endereco_complemento), cep: primeiro(p.endereco_cep),
      referencia: primeiro(p.endereco_referencia),
    };
    if (!clienteCorrespondeBusca(ficha,busca)) continue;
    const telefone = normalizarTelefoneCliente(ficha.telefone);
    // Nunca juntar homônimos ou números incompletos. Preservar origem.
    const chave = /^\d{10,11}$/.test(telefone) ? origem + ":" + telefone + ":" + normalizarNome(ficha.nome) : ficha.id;
    const anterior = vistos.get(chave);
    if (!anterior) vistos.set(chave,ficha);
    // Se a compra mais recente foi retirada, pode haver endereço completo
    // em um pedido anterior da mesma pessoa. Recuperar um endereço inteiro,
    // sem juntar campos de endereços diferentes.
    else if (!anterior.endereco && ficha.endereco && ficha.numero) {
      vistos.set(chave,{...anterior,cidade:ficha.cidade,bairro:ficha.bairro,endereco:ficha.endereco,
        numero:ficha.numero,complemento:ficha.complemento,cep:ficha.cep,referencia:ficha.referencia});
    }
  }
  return [...vistos.values()];
}
