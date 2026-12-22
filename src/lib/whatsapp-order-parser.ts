import { interpretarComprovanteP10 } from "./pedidos10-whatsapp-parser";
import { codigoComboPronto } from "./combo-pronto-codigo";

/**
 * Interpreta resumos recebidos pelo WhatsApp, sem registrar nem modificar pedidos.
 * Cada seção pode ter tamanhos, produtos e preços próprios.
 */
export type PesoPedido = "200g" | "300g" | "400g";
export type ItemInterpretado = { codigo: string; quantidade: number };
export type ItemDetalhado = ItemInterpretado & {
  peso: PesoPedido;
  precoUnitario: number | null;
  pesoExibicao: string;
  /** Nome informado para produto vegano fora do catálogo; uso manual explícito. */
  nomeItemManual?: string;
};
export type BlocoPedido = {
  descricao: string;
  tipo: "refeicoes" | "combo" | "complemento";
  quantidadeDeclarada: number;
  unidadesEsperadas: number;
  peso: PesoPedido;
  subtotalDeclarado: number | null;
  itens: ItemDetalhado[];
  avisos: string[];
};
export type PedidoInterpretado = {
  nome: string | null;
  telefone: string | null;
  complemento: string | null;
  tipoCartao: string | null;
  observacoesAdicionais: string | null;
  cidadeSigla: string | null;
  peso: PesoPedido;
  precoUnitario: number | null;
  itens: ItemInterpretado[];
  itensDetalhados: ItemDetalhado[];
  blocos: BlocoPedido[];
  avisos: string[];
  quantidadeDeclarada: number | null;
  subtotalDeclarado: number | null;
  taxaEntrega: number | null;
  metodoEntrega: "entrega" | "retirada" | null;
  endereco: { rua: string; numero: string; bairro: string; cidade: string } | null;
  referencia: string | null;
  horario: string | null;
  pagamento: "pix" | "alimentacao" | "mercadopago" | "dinheiro" | "cartao" | "link" | "online_pago" | "pagamento_parcial" | null;
  valorPago?: number | null;
  valorAPagar?: number | null;
  pagamentoOriginal?: string | null;
  descontoPercentual: number | null;
  descontoValor: number;
  cashbackUsado: number;
  totalPedido: number | null;
  saldoAnterior: number | null;
  totalAcumulado: number | null;
};

const valor = (texto?: string | null): number | null => {
  const limpo = String(texto ?? "").replace(/\s/g, "").replace(/[^\d,.-]/g, "");
  if (!limpo) return null;
  const normalizado = limpo.includes(",")
    ? limpo.replace(/\./g, "").replace(",", ".") : limpo;
  const n = Number(normalizado);
  return Number.isFinite(n) ? n : null;
};
const centavos = (v: number) => Math.round((v + Number.EPSILON) * 100) / 100;
const codigo = (prefixo: string, numero: string) => {
  // Nos resumos manuais, "SP" é usado com frequência para sopa. No catálogo
  // e no estoque, contudo, as sopas usam o prefixo oficial "SO".
  const prefixoNormalizado = prefixo.toUpperCase() === "SP" ? "SO" : prefixo.toUpperCase();
  return prefixoNormalizado + String(Number(numero)).padStart(2, "0");
};

/** Aceita listas compactas (1xTD(1-9-11), 1xTD 1-9-11) e códigos unitários. */
export function lerCodigos(texto: string): ItemInterpretado[] {
  const itens: ItemInterpretado[] = [];
  const agrupados = /(\d+)\s*x\s*([A-Z]{2})\s*(?:\(\s*(\d{1,2}(?:\s*[-,;\/]\s*\d{1,2})+)\s*\)|\s+(\d{1,2}(?:\s*[-,;\/]\s*\d{1,2})+))/gi;
  const resto = texto.replace(agrupados, (_match, qt: string, prefixo: string, parenteses: string | undefined, semParenteses: string | undefined) => {
    const lista = parenteses ?? semParenteses ?? "";
    for (const num of lista.split(/\s*[-,;\/]\s*/)) {
      if (Number(qt) > 0 && Number(num) > 0)
        itens.push({ codigo: codigo(prefixo, num), quantidade: Number(qt) });
    }
    return " ";
  });
  const individuais = /(\d+)\s*x\s*([A-Z]{2})\s*\(?\s*(\d{1,2})\s*\)?(?!\d)/gi;
  let encontrado: RegExpExecArray | null;
  while ((encontrado = individuais.exec(resto)) !== null) {
    if (Number(encontrado[1]) > 0 && Number(encontrado[3]) > 0)
      itens.push({ codigo: codigo(encontrado[2], encontrado[3]), quantidade: Number(encontrado[1]) });
  }
  return itens;
}

/**
 * Cabeçalhos de gramatura soltos, sem bloco comercial:
 * 200g
 * 1xTD 2-4-10-18-25
 * 300g
 * 2xTD 2-4-10-18-25 + 4xTD 2-4-6-8
 *
 * Agrupa cada código dentro da própria gramatura. Jamais soma TD02
 * de 200g com TD02 de 300g, pois usam saldos de estoque distintos.
 */
export function lerCodigosPorGramatura(linhas: string[]): {
  itens: ItemDetalhado[];
  avisos: string[];
} | null {
  const cabecalho = /^(?:(?:tamanho|peso|gramatura)\s*:\s*)?(200|300|400)\s*g(?:\s*\([PMG]\))?\s*:?$/i;
  // Atalhos: "200g - 1-2-3" = 1 de cada TD; "2x 300 - 1-2" = 2 de cada TD.
  // A linha inteira deve ser uma lista de códigos, nunca um preço ou endereço.
  const listaInline = /^(?:(\d+)\s*[x×]\s*)?(200|300|400)\s*g?\s*[-–:]\s*(\d{1,2}(?:\s*[-–]\s*\d{1,2})*)\s*$/i;
  const existeCabecalho = linhas.some(l => cabecalho.test(l.trim()) || listaInline.test(l.trim()));
  if (!existeCabecalho) return null;

  let pesoAtual: PesoPedido | null = null;
  const itens = new Map<string, ItemDetalhado>();
  const avisos: string[] = [];

  for (const linha of linhas) {
    const titulo = linha.trim().match(cabecalho);
    if (titulo) {
      pesoAtual = (titulo[1] + "g") as PesoPedido;
      continue;
    }
    const inline = linha.trim().match(listaInline);
    if (inline) pesoAtual = (inline[2] + "g") as PesoPedido;
    const quantidadeInline = inline ? Number(inline[1] ?? 1) : 1;
    const numerosInline = inline ? inline[3].split(/\s*[-–]\s*/) : [];
    if (inline && (!Number.isSafeInteger(quantidadeInline) || quantidadeInline <= 0 || numerosInline.some(num => Number(num) <= 0))) {
      avisos.push("Lista de sabores inválida: confira as quantidades e os códigos TD.");
      continue;
    }
    const codigosDaLinha = inline
      ? numerosInline.map(num => ({ codigo: codigo("TD", num), quantidade: quantidadeInline }))
      : lerCodigos(linha);
    if (!codigosDaLinha.length) continue;
    if (!pesoAtual) {
      avisos.push("Há códigos antes do primeiro cabeçalho de gramatura. Informe o tamanho desses itens.");
      continue;
    }
    for (const item of codigosDaLinha) {
      const tipo = item.codigo.slice(0, 2);
      const peso = tipo === "SO" ? "400g" : tipo === "CO" ? "200g" : pesoAtual;
      const pesoExibicao = tipo === "CO" ? "150g" : peso;
      const chave = peso + ":" + item.codigo;
      const anterior = itens.get(chave);
      if (anterior) anterior.quantidade += item.quantidade;
      else itens.set(chave, {
        codigo: item.codigo,
        quantidade: item.quantidade,
        peso,
        pesoExibicao,
        precoUnitario: null,
      });
    }
  }
  return { itens: [...itens.values()], avisos };
}

const cabecalhoBloco = /^(\d+)\s*[-–]\s*((?:Refei(?:ç|c)(?:[õo]es|[ãa]o)|Sopas?|Combo|Complementos?|Personalizadas?)\b.*?)\s+[-–]\s*(?:R\$\s*)?([\d.,]+)(?:\s*\([^)]*\))?\s*$/i;
// O sufixo "un" é opcional: resumos manuais às vezes escrevem
// "2 x 8,90un - 2 x 18,00".
const precoLinha = /(?:^|[\s-])(\d+)\s*x\s*(?:R\$\s*)?([\d.,]+)(?:\s*(?:\/\s*)?un(?:idades?)?)?(?=\s|$)/i;

export function interpretarResumoWhatsapp(
  texto: string,
  opcoes: { blackFridayAtiva?: boolean } = {},
): PedidoInterpretado {
  // Comprovantes da Pedidos10 exigem tratamento distinto para combo fechado,
  // endereços estruturados e sabores com gramaturas mistas.
  const p10 = interpretarComprovanteP10(texto);
  if (p10) return p10;
  const linhas = texto.split(/\r?\n/).map((l) => l.replace(/[*_]/g, "").trim());
  const linha = (regex: RegExp) => linhas.find((l) => regex.test(l)) ?? "";
  const cabecalho = linha(/^Pedido\s+/i);
  const nome = cabecalho
    ? cabecalho.replace(/^Pedido\s+/i, "").replace(/:\s*$/, "")
        .replace(/\s+-\s+[A-Z]{2,5}$/i, "").trim() || null
    : null;
  const cidadeSigla = cabecalho.match(/\s+-\s+([A-Z]{2,5})\s*:?\s*$/i)?.[1]?.toUpperCase() ?? null;
  const telefone = linha(/^(?:Telefone|Fone|Celular|WhatsApp)\s*:/i)
    .replace(/^(?:Telefone|Fone|Celular|WhatsApp)\s*:\s*/i, "").trim() || null;

  // Comprovante/recibo de pedidos: lista livre com código, produto em
  // múltiplas linhas e valores no rodapé (sem blocos com tamanhos).
  const subtotalRecibo = valor(linha(/^SUBTOTAL\s*:/i).match(/:\s*(?:R\$\s*)?([\d.,]+)/i)?.[1]);
  const taxaRecibo = valor(linha(/^TAXA\s+DE\s+ENTREGA\s*:/i).match(/:\s*(?:R\$\s*)?([\d.,]+)/i)?.[1]);
  const totalRecibo = valor(linha(/^TOTAL\s*:/i).match(/:\s*(?:R\$\s*)?([\d.,]+)/i)?.[1]);
  const totalAPagar = valor(linha(/^TOTAL\s+A\s+SER\s+PAGO\s*:/i).match(/:\s*(?:R\$\s*)?([\d.,]+)/i)?.[1]);
  const cashbackRecibo = valor(linha(/^PAGO\s+COM\s+CASHBACK\s*:/i).match(/:\s*(?:R\$\s*)?([\d.,]+)/i)?.[1]) ?? 0;
  const temRecibo = subtotalRecibo !== null && totalRecibo !== null;

  const blocos: BlocoPedido[] = [];
  let blocoAtual: { titulo: string; quantidade: number; subtotal: number | null; linhas: string[] } | null = null;
  for (const l of linhas) {
    const m = l.match(cabecalhoBloco);
    if (m) {
      if (blocoAtual) blocos.push(interpretarBloco(blocoAtual));
      blocoAtual = { titulo: m[2], quantidade: Number(m[1]), subtotal: valor(m[3]), linhas: [] };
    } else if (blocoAtual) {
      if (/^(?:Entrega|Taxa de Entrega|Local de Entrega|Horário de|Forma de Pagamento|Total)\s*[:\/]/i.test(l) || /^Retirada\b/i.test(l)) {
        blocos.push(interpretarBloco(blocoAtual));
        blocoAtual = null;
      } else {
        blocoAtual.linhas.push(l);
      }
    }
  }
  if (blocoAtual) blocos.push(interpretarBloco(blocoAtual));

  const secoesPorPeso = !blocos.length && !temRecibo ? lerCodigosPorGramatura(linhas) : null;
  // Linhas com código, descrição e tamanho explícito, inclusive VG.
  // Só adota este formato quando todos os códigos do resumo estão em linhas
  // completas: não ignora silenciosamente itens de uma lista mista.
  const linhasDetalhadas = !blocos.length && !temRecibo && !secoesPorPeso
    ? linhas.map(l => l.match(/^(\d+)\s*x\s*([A-Z]{2})\s*(\d{1,2})\s*[-–]\s*(.+?)\s*\((200|300|400)\s*g\)\s*$/i))
        .filter((m): m is RegExpMatchArray => m !== null)
    : [];
  const codigosLivres = lerCodigos(texto);
  const formatoDetalhado = linhasDetalhadas.length > 0 &&
    linhasDetalhadas.length === codigosLivres.length &&
    linhasDetalhadas.every((m, i) => codigo(m[2],m[3]) === codigosLivres[i].codigo && Number(m[1]) === codigosLivres[i].quantidade);
  // Encomendas veganas fora do catálogo: cada linha precisa declarar
  // sabor, tamanho e preço unitário. Nunca rateia um total entre sabores.
  // A gramatura interna usa o slot legado; o tamanho comercial fica no nome.
  const linhasVeganas = !blocos.length && !temRecibo && !secoesPorPeso
    ? linhas.map(l => l.match(/^(\d+)\s*x\s*VG\s*(\d{1,2})\s*[-–]\s*(.+?)\s*\((P|M|G|GG)\)\s*[-–]\s*R\$\s*(\d+(?:[.,]\d{1,2})?)\s*\/\s*un\.?\s*$/i))
        .filter((m): m is RegExpMatchArray => m !== null)
    : [];
  const formatoVegano = linhasVeganas.length > 0 && linhasVeganas.length === codigosLivres.length &&
    linhasVeganas.every((m,i) => codigo("VG",m[2]) === codigosLivres[i].codigo &&
      Number(m[1]) === codigosLivres[i].quantidade && (valor(m[5]) ?? 0) > 0);
  const pesoVegano = (tamanho: string): PesoPedido =>
    tamanho.toUpperCase() === "P" ? "200g" : tamanho.toUpperCase() === "M" ? "300g" : "400g";
  const valorLinha = linha(/^Valor\s*:/i);
  const valorInformado = valor(valorLinha.match(/^Valor\s*:\s*(?:R\$\s*)?([\d.,]+)(?=\s|$)/i)?.[1]);
  // Só calcula valor unitário de uma linha completa e inequívoca. Não
  // distribui arbitrariamente um total entre sabores ou tamanhos distintos.
  const valorDetalhado = formatoDetalhado && linhasDetalhadas.length === 1 &&
    valorInformado !== null && valorInformado > 0 &&
    !linha(/^(?:Taxa de )?Entrega\s*:/i) && !linha(/^Total\s*:/i)
    ? valorInformado : null;
  const qtdDetalhada = valorDetalhado !== null ? Number(linhasDetalhadas[0][1]) : 0;

  // Pedido curto da equipe: "20x14,00" seguido de "12xTD(8) + 8xTD(23)".
  // Exige linha isolada de quantidade x preço; nunca confunde "12xTD08" com preço.
  const faixaCompacta = !blocos.length && !temRecibo
    ? linhas.map(l => l.match(/^(\d{1,3})\s*x\s*(?:R\$\s*)?(\d+(?:[.,]\d{1,2}))(?:\s*(?:\/\s*)?un(?:idades?)?)?\s*$/i))
        .find((m): m is RegExpMatchArray => m !== null) ?? null
    : null;
  const qtdCompacta = faixaCompacta ? Number(faixaCompacta[1]) : null;
  const precoCompacto = faixaCompacta ? valor(faixaCompacta[2]) : null;
  // Não usar um preço antigo para presumir gramatura fora da Black; nesse caso
  // o atendente precisa especificar P/M/G e recebe um aviso visível.
  const pesoDeclarado = !blocos.length
    ? linha(/^(?:tamanho|peso|gramatura)\s*:/i).match(/\b(200|300|400)\s*g\b/i)?.[1] ??
      ({P:"200", M:"300", G:"400"} as Record<string,string>)[linha(/^(?:tamanho|peso|gramatura)\s*:/i).match(/\b([PMG])\b/i)?.[1]?.toUpperCase() ?? ""]
    : undefined;
  const precoBlack = opcoes.blackFridayAtiva && precoCompacto !== null
    ? ({14:"200g",17:"300g",20:"400g"} as Record<number, PesoPedido>)[precoCompacto]
    : undefined;
  const blocoPrincipal = blocos.find((b) => b.tipo !== "complemento") ?? blocos[0];
  const peso = blocoPrincipal?.peso ?? secoesPorPeso?.itens[0]?.peso ??
    (formatoVegano ? pesoVegano(linhasVeganas[0][4]) : undefined) ??
    (formatoDetalhado ? (linhasDetalhadas[0][5] + "g") as PesoPedido : undefined) ??
    (pesoDeclarado ? (pesoDeclarado + "g") as PesoPedido : undefined) ?? precoBlack ?? "300g";
  const precoUnitario = blocoPrincipal?.itens[0]?.precoUnitario ??
    (qtdDetalhada > 0 && valorDetalhado !== null ? centavos(valorDetalhado / qtdDetalhada) : null) ?? precoCompacto ??
    valor(texto.replace(/[_*]/g, "").match(/\b\d+\s*x\s*(?:R\$\s*)?([\d.,]+)\s*(?:\/\s*)?un(?:idades?)?\b/i)?.[1]);
  const itensDetalhados: ItemDetalhado[] = blocos.length
    ? blocos.flatMap((b) => b.itens)
    : temRecibo
      ? ratearItensRecibo(lerCodigos(texto), subtotalRecibo ?? 0)
      : secoesPorPeso
        ? secoesPorPeso.itens.map(item => ({ ...item, precoUnitario }))
        : formatoVegano
          ? linhasVeganas.map(m => ({
              codigo: codigo("VG", m[2]), quantidade: Number(m[1]),
              peso: pesoVegano(m[4]), pesoExibicao: m[4].toUpperCase(),
              precoUnitario: valor(m[5]),
              nomeItemManual: codigo("VG", m[2]) + " - " + m[3].trim() +
                " (" + m[4].toUpperCase() + ") — Sob encomenda",
            }))
        : formatoDetalhado
          ? linhasDetalhadas.map(m => {
              const cod = codigo(m[2],m[3]);
              const pesoItem = (m[5] + "g") as PesoPedido;
              return {
                codigo: cod, quantidade: Number(m[1]), peso: pesoItem, pesoExibicao: pesoItem, precoUnitario,
                // Apenas VG com descrição completa e preço explícito pode
                // virar registro manual se o catálogo não contiver o código.
                ...(cod.startsWith("VG") && valorDetalhado !== null && precoUnitario !== null
                  ? { nomeItemManual: cod + " - " + m[4].trim() } : {}),
              };
            })
          : codigosLivres.map((item) => ({
              ...item, peso, pesoExibicao: peso, precoUnitario,
            }));

  const itens = itensDetalhados.map(({ codigo, quantidade }) => ({ codigo, quantidade }));
  const refeicoes = blocos.find((b) => b.tipo === "refeicoes");
  const quantidadeDeclarada = refeicoes?.quantidadeDeclarada ?? qtdCompacta;
  const subtotalDeclarado = refeicoes?.subtotalDeclarado ??
    (qtdCompacta !== null && precoCompacto !== null ? centavos(qtdCompacta * precoCompacto) : null);

  const entrega = linha(/^(?:Taxa de )?Entrega(?:\s*\/\s*Retirada)?\s*:/i);
  const local = linha(/^Local\s+de\s+Entrega(?:\s*\/\s*Retirada)?\s*:/i);
  const localTexto = local.replace(/^Local\s+de\s+Entrega(?:\s*\/\s*Retirada)?\s*:\s*/i, "").trim()
    || linha(/^Endere[cç]o\s*:/i).replace(/^Endere[cç]o\s*:\s*/i, "").trim();
  // A indicação de retirada prevalece sobre um endereço cadastral informado
  // no mesmo resumo (esse endereço não é o destino da entrega).
  const retiradaExplicita = linhas.some((l) =>
    /^Retirada(?:\s+(?:na|pela)\s+Loja|\s+no\s+Local)?\s*[.!]?$/i.test(l)
    || /^Retirada\s*:\s*(?:na\s+loja|no\s+local|sim)\b/i.test(l));
  const metodoEntrega = retiradaExplicita || /:\s*retirada\b/i.test(entrega) || /^retirada\b/i.test(localTexto)
    ? "retirada"
    : localTexto || /:\s*(?:R\$\s*)?[\d.,]+/i.test(entrega) || (temRecibo && taxaRecibo !== null) ? "entrega" : null;
  const taxaEntrega = metodoEntrega === "retirada" ? 0 : temRecibo
    ? taxaRecibo : valor(entrega.match(/:\s*(?:R\$\s*)?([\d.,]+)/i)?.[1]);
  let endereco: PedidoInterpretado["endereco"] = null;
  let complemento: string | null = null;
  let referencia: string | null = null;
  if (localTexto) {
    // Aceita tanto o padrão antigo com hífens quanto o endereço comum vindo
    // do WhatsApp: "Rua X, nº 123, Centro, São Bento do Sul (Ap. 404)".
    const enderecoComVirgulas = localTexto.match(
      /^(.*?),\s*(?:n[º°o.]?\s*)?(\d+[\w/-]*)\s*,\s*(?:bairro\s+)?([^,]+)\s*,\s*(.+?)(?:\s*\(([^)]+)\))?\s*$/i,
    );
    if (enderecoComVirgulas) {
      const cidadeInformada = enderecoComVirgulas[4].trim();
      endereco = {
        rua: enderecoComVirgulas[1].trim(),
        numero: enderecoComVirgulas[2].trim(),
        bairro: enderecoComVirgulas[3].trim(),
        cidade: cidadeInformada.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase() === "sao bento do sul"
          ? "São Bento do Sul" : cidadeInformada,
      };
      complemento = enderecoComVirgulas[5]?.trim() || null;
    } else {
      const partes = localTexto.split(/\s+-\s+/).map((p) => p.trim());
      const ruaNumero = partes[0].match(/^(.*?),\s*([^,]+)$/);
      const cidadeInformada = partes[2] ?? "";
      endereco = {
        rua: ruaNumero ? ruaNumero[1].trim() : partes[0],
        numero: ruaNumero ? ruaNumero[2].trim() : "",
        bairro: (partes[1] ?? "").replace(/^bairro\s+/i, "").trim(),
        cidade: cidadeInformada.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase() === "sao bento do sul"
          ? "São Bento do Sul" : cidadeInformada,
      };
      referencia = partes.slice(3).join(" - ") || null;
    }
  }
  referencia = referencia || linha(/^Refer[eê]ncia\s*:/i).replace(/^Refer[eê]ncia\s*:\s*/i, "").trim() || null;
  const horarioTexto = linha(/^Hor[aá]rio\s+de\s+(?:Entrega|Retirada)\s*:/i)
    .replace(/^Hor[aá]rio\s+de\s+(?:Entrega|Retirada)\s*:\s*/i, "").trim();
  const horario = horarioTexto && horarioTexto !== "?" ? horarioTexto : null;
  const pagamentoTexto = linha(/^Forma\s+de\s+Pagamento\s*:/i)
    .replace(/^Forma\s+de\s+Pagamento\s*:\s*/i, "").trim().toLowerCase();
  const pagoDeclarado = /\bpagamento\s+(?:efetuado|realizado|confirmado)\b/i.test(valorLinha) ||
    linhas.some(l => /^pagamento\s+(?:efetuado|realizado|confirmado)\s*[.!]?$/i.test(l));
  const pagamento = pagoDeclarado ? "online_pago" : !pagamentoTexto || pagamentoTexto === "?" ? null :
    pagamentoTexto.includes("pix") || pagamentoTexto.includes("transferência") ? "pix" :
    pagamentoTexto.includes("alimenta") || pagamentoTexto.includes("refei") ? "alimentacao" :
    pagamentoTexto.includes("mercado") ? "mercadopago" :
    pagamentoTexto.includes("link") ? "link" :
    pagamentoTexto.includes("dinheiro") ? "dinheiro" : "cartao";

  const totalLinha = linha(/^Total\s*:/i);
  const igualdades = [...totalLinha.matchAll(/=\s*(?:R\$\s*)?([\d.,]+)/gi)]
    .map((m) => valor(m[1])).filter((v): v is number => v !== null);
  const saldoAnterior = valor(totalLinha.match(/\+\s*(?:R\$\s*)?([\d.,]+)\s*(?:anterior|saldo\s+anterior)/i)?.[1]);
  const totalAcumulado = saldoAnterior !== null && igualdades.length > 1
    ? igualdades[igualdades.length - 1] : null;
  const descontoPercentual = valor(totalLinha.match(/-\s*([\d.,]+)\s*%/i)?.[1]);
  // Resumos também trazem desconto em reais, sem o símbolo de porcentagem.
  const descontoFixo = descontoPercentual === null
    ? valor(totalLinha.match(/-\s*(?:R\$\s*)?([\d.,]+)(?!\s*%)/i)?.[1])
    : null;
  const totalPedido = temRecibo
    ? (totalAPagar ?? centavos(totalRecibo! - cashbackRecibo))
    : saldoAnterior !== null
      ? (igualdades[0] ?? null)
      : (igualdades.at(-1) ?? valor(totalLinha.match(/^Total\s*:\s*(?:R\$\s*)?([\d.,]+)/i)?.[1]) ?? valorDetalhado ?? (formatoVegano ? valorInformado : null));
  const bruto = centavos(itensDetalhados.reduce(
    (s, item) => s + item.quantidade * (item.precoUnitario ?? 0), 0,
  ) + (metodoEntrega === "retirada" ? 0 : taxaEntrega ?? 0));
  const descontoValor = descontoPercentual !== null
    ? centavos(bruto * descontoPercentual / 100) : (descontoFixo ?? 0);
  const avisos = [...blocos.flatMap((b) => b.avisos), ...(secoesPorPeso?.avisos ?? [])];
  if (formatoVegano && valorInformado !== null && Math.abs(bruto - valorInformado) > 0.009)
    avisos.push("O total das encomendas veganas não corresponde ao valor informado. Confira antes de salvar.");
  if (valorDetalhado !== null && Math.abs(centavos(qtdDetalhada * (precoUnitario ?? 0)) - valorDetalhado) > 0.009)
    avisos.push("O preço unitário arredondado não fecha o valor informado. Confira antes de salvar.");
  if (formatoDetalhado && valorInformado !== null && valorDetalhado === null)
    avisos.push("Valor informado sem preço individual inequívoco: confira os itens e a entrega antes de salvar.");
  if (faixaCompacta) {
    const unidadesCodificadas = itens.reduce((sum, item) => sum + item.quantidade, 0);
    if (qtdCompacta !== unidadesCodificadas)
      avisos.push(`Resumo compacto: preço para ${qtdCompacta} unidades, mas os códigos representam ${unidadesCodificadas}. Confira antes de salvar.`);
    if (!pesoDeclarado && !precoBlack)
      avisos.push("Tamanho não informado: confirme 200g (P), 300g (M) ou 400g (G) antes de salvar.");
  }
  if (temRecibo && itens.length) {
    avisos.push("Comprovante sem preços individuais: o subtotal foi dividido entre as unidades. Confira os valores antes de salvar.");
    const subtotalCalculado = centavos(itensDetalhados.reduce((sum, item) => sum + item.quantidade * (item.precoUnitario ?? 0), 0));
    if (Math.abs(subtotalCalculado - subtotalRecibo!) > 0.009) avisos.push("Subtotal calculado não corresponde ao comprovante.");
    if (taxaRecibo !== null && Math.abs((subtotalRecibo! + taxaRecibo) - totalRecibo!) > 0.009)
      avisos.push("Subtotal e taxa não correspondem ao total do comprovante.");
    if (totalAPagar !== null && Math.abs(centavos(totalRecibo! - cashbackRecibo) - totalAPagar) > 0.009)
      avisos.push("Total a pagar não corresponde ao desconto do cashback informado.");
  }
  if (descontoPercentual !== null && (descontoPercentual < 0 || descontoPercentual > 100)) {
    avisos.push("Desconto percentual inválido.");
  }
  return {
    nome, telefone, complemento, tipoCartao: null, observacoesAdicionais: null,
    cidadeSigla, peso, precoUnitario, itens, itensDetalhados, blocos, avisos,
    quantidadeDeclarada, subtotalDeclarado, taxaEntrega, metodoEntrega,
    endereco, referencia, horario, pagamento, descontoPercentual, descontoValor,
    cashbackUsado: cashbackRecibo, totalPedido, saldoAnterior, totalAcumulado,
  };
}

function interpretarBloco(raw: {
  titulo: string;
  quantidade: number;
  subtotal: number | null;
  linhas: string[];
}): BlocoPedido {
  const tipo: BlocoPedido["tipo"] = /^Combo\b/i.test(raw.titulo) ? "combo"
    : /^Complementos?\b/i.test(raw.titulo) ? "complemento" : "refeicoes";
  const ehSopa = /^Sopas?\b/i.test(raw.titulo);
  const ehPersonalizada = /^Personalizadas?\b/i.test(raw.titulo);
  const codigoCombo = codigoComboPronto(raw.titulo);
  const semSaborParaBaixa = ehPersonalizada || raw.linhas.some((linha) => /\bsortidas?\b/i.test(linha));
  const tamanhoLetra = raw.titulo.match(/\(([PMG])\)/i)?.[1]?.toUpperCase();
  const pesoTitulo = raw.titulo.match(/(200|300|400)\s*g/i)?.[1] ??
    (tamanhoLetra === "P" ? "200" : tamanhoLetra === "G" ? "400" : "300");
  const pesoExibicao = tipo === "complemento" ? "150g" : ehSopa ? "400g" : pesoTitulo + "g";
  // Complementos 150g usam o estoque_200g no banco de dados.
  const peso = (tipo === "complemento" ? "200g" : pesoExibicao) as PesoPedido;
  const codigoLinhas = raw.linhas.filter((l) => /^\d+\s*x\s*[A-Z]{2}\s*\(?\s*\d/i.test(l));
  const codigos = codigoLinhas.flatMap(lerCodigos);
  const avisos: string[] = [];
  const unidadeCombo = tipo === "combo"
    ? Number(raw.titulo.match(/\b(5|10|20)\s*un(?:idades?)?\b/i)?.[1] ??
      raw.linhas.join(" ").match(/Combo\s*(\d+)\s*un/i)?.[1] ?? 0)
    : 0;
  const esperado = tipo === "combo" && unidadeCombo > 0
    ? raw.quantidade * unidadeCombo : raw.quantidade;
  const quantidadeReal = codigos.reduce((sum, item) => sum + item.quantidade, 0);
  if (codigos.length && quantidadeReal !== esperado) {
    avisos.push(raw.titulo + ": declara " + esperado + " unidades, mas os códigos representam " + quantidadeReal + ".");
  }
  if (!codigos.length && !semSaborParaBaixa && !codigoCombo)
    avisos.push(raw.titulo + ": não foram encontrados sabores válidos.");

  const faixasPrecos = raw.linhas
    .flatMap((l) => [...l.matchAll(new RegExp(precoLinha.source, "gi"))])
    .map((m) => ({ quantidade: Number(m[1]), preco: valor(m[2]) ?? 0 }));

  const itens: ItemDetalhado[] = [];
  if (!codigos.length && codigoCombo) {
    // Combo pronto fechado: 1 item comercial com 10 refeições, sem sabores TD.
    // O estoque de combos não baixa marmitas individuais.
    const preco = raw.subtotal !== null && raw.quantidade > 0
      ? centavos(raw.subtotal / raw.quantidade) : null;
    itens.push({
      codigo: codigoCombo,
      quantidade: raw.quantidade,
      precoUnitario: preco,
      peso,
      pesoExibicao,
    });
  } else if (!codigos.length && semSaborParaBaixa) {
    // Itens sortidos e personalizados não informam sabores. Eles são lançados
    // somente como registro comercial, sem produto vinculado ou baixa de estoque.
    const preco = raw.subtotal !== null && raw.quantidade > 0
      ? centavos(raw.subtotal / raw.quantidade) : null;
    itens.push({
      codigo: ehPersonalizada ? "__PERSONALIZADA" : "__SORTIDA",
      quantidade: raw.quantidade,
      precoUnitario: preco,
      peso,
      pesoExibicao,
    });
  } else if (faixasPrecos.length) {
    // Alguns resumos manuais carregam uma faixa antiga e a faixa corrigida na
    // mesma linha (ex.: "2 x 8,90 - 2 x 18,00"). Quando somente uma delas
    // fecha exatamente o subtotal declarado, ela é a fonte confiável.
    const faixaQueFechaSubtotal = raw.subtotal !== null
      ? [...faixasPrecos].reverse().find((faixa) =>
        faixa.quantidade === quantidadeReal && Math.abs(faixa.quantidade * faixa.preco - raw.subtotal!) < 0.009)
      : undefined;
    const faixasAplicadas = faixaQueFechaSubtotal ? [faixaQueFechaSubtotal] : faixasPrecos;
    const filas = faixasAplicadas.flatMap((faixa) =>
      Array.from({ length: Math.min(200, faixa.quantidade) }, () => faixa.preco));
    let posicao = 0;
    for (const item of codigos) {
      let segmento = 0;
      let ultimoPreco: number | null = null;
      for (let i = 0; i < item.quantidade; i++) {
        const preco = filas[posicao++];
        if (preco === undefined) {
          avisos.push(raw.titulo + ": faltam preços unitários para alguns itens.");
          break;
        }
        if (ultimoPreco !== null && ultimoPreco !== preco) {
          itens.push({ codigo: item.codigo, quantidade: segmento, precoUnitario: ultimoPreco, peso, pesoExibicao });
          segmento = 0;
        }
        ultimoPreco = preco;
        segmento++;
      }
      if (segmento && ultimoPreco !== null)
        itens.push({ codigo: item.codigo, quantidade: segmento, precoUnitario: ultimoPreco, peso, pesoExibicao });
    }
    if (filas.length !== quantidadeReal)
      avisos.push(raw.titulo + ": as quantidades nas faixas de preço não coincidem com os sabores.");
  } else {
    const preco = raw.subtotal !== null && quantidadeReal > 0
      ? centavos(raw.subtotal / quantidadeReal) : null;
    for (const item of codigos)
      itens.push({ ...item, precoUnitario: preco, peso, pesoExibicao });
  }
  if (raw.subtotal !== null) {
    const calculado = centavos(itens.reduce((sum, item) =>
      sum + item.quantidade * (item.precoUnitario ?? 0), 0));
    if (Math.abs(calculado - raw.subtotal) >= 0.009)
      avisos.push(raw.titulo + ": itens somam R$ " + calculado.toFixed(2).replace(".", ",") +
        ", mas o bloco informa R$ " + raw.subtotal.toFixed(2).replace(".", ",") + ".");
  }
  return {
    descricao: raw.titulo, tipo, quantidadeDeclarada: raw.quantidade, unidadesEsperadas: esperado,
    peso, subtotalDeclarado: raw.subtotal, itens, avisos,
  };
}

/** Quando o comprovante não traz preços por sopa, preserva cada centavo do
 * subtotal ao distribuir unidades: nenhuma diferença artificial de arredondamento.
 * O valor será editável e explicitamente marcado como estimativa no admin. */
function ratearItensRecibo(itens: ItemInterpretado[], subtotal: number): ItemDetalhado[] {
  const quantidade = itens.reduce((sum, item) => sum + item.quantidade, 0);
  if (quantidade <= 0 || subtotal < 0) return [];
  const centavosSubtotal = Math.round(subtotal * 100);
  const base = Math.floor(centavosSubtotal / quantidade);
  let extra = centavosSubtotal - base * quantidade;
  const detalhados: ItemDetalhado[] = [];
  for (const item of itens) {
    for (let i = 0; i < item.quantidade; i++) {
      const precoCentavos = base + (extra > 0 ? 1 : 0);
      if (extra > 0) extra--;
      const unitPrice = precoCentavos / 100;
      const peso: PesoPedido = item.codigo.startsWith("SO") ? "400g" : "300g";
      const ultimo = detalhados[detalhados.length - 1];
      if (ultimo && ultimo.codigo === item.codigo && ultimo.peso === peso && ultimo.precoUnitario === unitPrice) {
        ultimo.quantidade += 1;
      } else {
        detalhados.push({ codigo: item.codigo, quantidade: 1, peso, pesoExibicao: peso, precoUnitario: unitPrice });
      }
    }
  }
  return detalhados;
}
