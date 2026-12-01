/**
 * Imagem completa do carrinho para o cliente. Não inclui informações internas
 * (consentimento, atividade, status ou controles do administrativo).
 * O desenho é feito em Canvas para exportar TODOS os itens mesmo quando
 * a lista é maior do que a área visível do celular.
 */
export interface ItemImagemCarrinho {
  nome: string;
  quantidade: number;
  tamanho: string;
  precoUnitario: number;
  subtotal: number;
  detalhes: string[];
}

export interface ResumoImagemCarrinho {
  identificador: string;
  cliente: string;
  itens: ItemImagemCarrinho[];
  quantidadeUnidades: number;
  total: number;
}

const numero = (v: unknown) => {
  const n = Number(v ?? 0);
  return Number.isFinite(n) ? n : 0;
};

export const moedaImagemCarrinho = (n: number) =>
  n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });

export function prepararImagemCarrinho(carrinho: any, catalogo: Array<{ id: string; nome: string }> = []): ResumoImagemCarrinho {
  const produtos = new Map(catalogo.map(p => [String(p.id), p.nome]));
  const entradas = Array.isArray(carrinho?.itens) ? carrinho.itens : [];
  const itens: ItemImagemCarrinho[] = entradas.map((item: any) => {
    const quantidade = Math.max(1, Math.floor(numero(item.quantity ?? item.quantidade ?? 1) || 1));
    const preco = numero(item.preco ?? item.preco_unitario);
    const subtotal = item.subtotal != null
      ? numero(item.subtotal)
      : item.total != null ? numero(item.total) : preco * quantidade;
    const precoUnitario = subtotal > 0 ? subtotal / quantidade : preco;
    const tamanho = String(item.weight ?? item.tamanho ?? item.gramatura ?? item.peso ?? "").trim();
    const detalhes: string[] = [];

    // Dados dos ingredientes ficam disponíveis nos snapshots novos; nos
    // anteriores o campo custom era apenas true e não inventamos montagens.
    if (Array.isArray(item.customItens)) {
      for (const ingrediente of item.customItens) {
        const nome = String(ingrediente?.nome ?? "").trim();
        if (!nome) continue;
        const gramas = numero(ingrediente?.gramatura);
        const preparo = String(ingrediente?.modoPreparo ?? "").trim();
        detalhes.push([nome + (gramas > 0 ? ` (${gramas} g)` : ""), preparo].filter(Boolean).join(" · "));
      }
    }
    const sabores = item.comboPronto?.sabores;
    if (Array.isArray(sabores)) {
      for (const sabor of sabores) {
        const id = String(sabor?.productId ?? "");
        const nome = produtos.get(id) ?? id;
        const qtd = Math.max(1, Math.floor(numero(sabor?.quantity) || 1));
        if (nome) detalhes.push(`${qtd}× ${nome}`);
      }
    }
    return {
      nome: String(item.nome ?? item.productId ?? "Item do carrinho").trim(),
      quantidade, tamanho, precoUnitario, subtotal, detalhes,
    };
  });

  return {
    identificador: String(carrinho?.id ?? "").slice(0, 8).toUpperCase(),
    cliente: String(carrinho?.nome ?? "Cliente").trim() || "Cliente",
    itens,
    quantidadeUnidades: itens.reduce((n, item) => n + item.quantidade, 0),
    total: numero(carrinho?.valor_total),
  };
}

function linhasTexto(ctx: CanvasRenderingContext2D, texto: string, largura: number): string[] {
  const palavras = String(texto).trim().split(/\s+/).filter(Boolean);
  if (!palavras.length) return [""];
  const linhas: string[] = [];
  let atual = "";
  for (const palavra of palavras) {
    const candidata = atual ? atual + " " + palavra : palavra;
    if (ctx.measureText(candidata).width <= largura) {
      atual = candidata;
      continue;
    }
    if (atual) linhas.push(atual);
    if (ctx.measureText(palavra).width <= largura) {
      atual = palavra;
      continue;
    }
    // Evita cortar nomes sem espaço, códigos e referências muito compridas.
    let pedaco = "";
    for (const letra of palavra) {
      if (pedaco && ctx.measureText(pedaco + letra).width > largura) {
        linhas.push(pedaco);
        pedaco = letra;
      } else pedaco += letra;
    }
    atual = pedaco;
  }
  if (atual) linhas.push(atual);
  return linhas;
}

function arredondar(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r);
  ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

/** Gera uma única imagem PNG com a lista inteira, não apenas o viewport. */
export async function gerarPngCarrinhoCliente(resumo: ResumoImagemCarrinho): Promise<Blob> {
  if (typeof document === "undefined") throw new Error("Imagem disponível apenas no navegador.");
  if (!resumo.itens.length) throw new Error("Este carrinho está sem itens para compartilhar.");

  const width = 1080;
  const areaTexto = 690;
  const measureCanvas = document.createElement("canvas");
  const measureCtx = measureCanvas.getContext("2d");
  if (!measureCtx) throw new Error("Seu navegador não conseguiu gerar a imagem.");

  const layouts = resumo.itens.map(item => {
    measureCtx.font = "bold 28px Arial, sans-serif";
    const nome = linhasTexto(measureCtx, item.nome, areaTexto);
    measureCtx.font = "21px Arial, sans-serif";
    const detalhes = item.detalhes.flatMap(texto => linhasTexto(measureCtx, "• " + texto, 850));
    return { item, nome, detalhes, height: Math.max(132, 56 + nome.length * 36 + 26 + detalhes.length * 28 + 23) };
  });

  const gap = 14;
  const top = 340;
  const footerHeight = 236;
  const height = top + layouts.reduce((n, item) => n + item.height + gap, 0) + footerHeight;
  if (height > 16000) throw new Error("Carrinho muito extenso para uma imagem única. Divida o compartilhamento.");
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Seu navegador não conseguiu criar a imagem.");
  ctx.textBaseline = "alphabetic";

  ctx.fillStyle = "#F8F7EF";
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = "#064D2F";
  ctx.fillRect(0, 0, width, 168);
  ctx.fillStyle = "#FFFFFF";
  ctx.font = "bold 46px Arial, sans-serif";
  ctx.fillText("SaborosaMente", 62, 82);
  ctx.font = "25px Arial, sans-serif";
  ctx.fillStyle = "#DDEBC7";
  ctx.fillText("Sua seleção de refeições", 64, 126);

  ctx.fillStyle = "#003923";
  ctx.font = "bold 33px Arial, sans-serif";
  for (const [i, t] of linhasTexto(ctx, resumo.cliente, 940).slice(0, 2).entries()) {
    ctx.fillText(t, 63, 211 + i * 37);
  }
  ctx.font = "21px Arial, sans-serif";
  ctx.fillStyle = "#607167";
  ctx.fillText(`${resumo.itens.length} itens na lista · ${resumo.quantidadeUnidades} unidades`, 63, 293);
  ctx.font = "bold 23px Arial, sans-serif";
  ctx.fillStyle = "#064D2F";
  ctx.fillText("ITENS ESCOLHIDOS", 63, 332);

  let y = top;
  for (const {item, nome, detalhes, height: h} of layouts) {
    ctx.fillStyle = "#FFFFFF";
    arredondar(ctx, 55, y, 970, h, 22);
    ctx.fill();
    ctx.strokeStyle = "#DCE7DD";
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = "#233C2C";
    ctx.font = "bold 28px Arial, sans-serif";
    let linhaY = y + 47;
    for (const n of nome) {
      ctx.fillText(n, 85, linhaY);
      linhaY += 36;
    }
    ctx.font = "21px Arial, sans-serif";
    ctx.fillStyle = "#596C60";
    const info = `${item.quantidade}×${item.tamanho ? " · " + item.tamanho : ""} · ${moedaImagemCarrinho(item.precoUnitario)} cada`;
    ctx.fillText(info, 85, linhaY + 5);
    linhaY += 35;
    ctx.font = "20px Arial, sans-serif";
    ctx.fillStyle = "#54675D";
    for (const d of detalhes) {
      ctx.fillText(d, 90, linhaY + 4);
      linhaY += 28;
    }
    ctx.textAlign = "right";
    ctx.font = "bold 27px Arial, sans-serif";
    ctx.fillStyle = "#064D2F";
    ctx.fillText(moedaImagemCarrinho(item.subtotal), 991, y + 47);
    ctx.textAlign = "left";
    y += h + gap;
  }

  ctx.fillStyle = "#064D2F";
  arredondar(ctx, 55, y + 10, 970, 116, 20);
  ctx.fill();
  ctx.fillStyle = "#FFFFFF";
  ctx.font = "bold 31px Arial, sans-serif";
  ctx.fillText("Total do carrinho", 84, y + 82);
  ctx.textAlign = "right";
  ctx.font = "bold 40px Arial, sans-serif";
  ctx.fillText(moedaImagemCarrinho(resumo.total), 992, y + 85);
  ctx.textAlign = "left";

  ctx.fillStyle = "#5B6A60";
  ctx.font = "22px Arial, sans-serif";
  ctx.fillText("Está tudo certo com sua seleção?", 64, y + 174);
  ctx.fillText("Responda para confirmar e finalizar seu pedido.", 64, y + 209);
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("Falha ao salvar a imagem.")), "image/png");
  });
}
