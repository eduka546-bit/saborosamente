import { isBlackFridayActive, isStockClearanceActive, blackFridayPrice } from "@/lib/black-friday";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { createServerClient } from "@/integrations/supabase/server";
import {
  calcularFrete,
  isMarmita,
  isNoDiscount,
  normalizarPrecosMarmita,
  precoCheioMarmita,
  precoMarmitaPorFaixa,
  unidadesDoItem,
} from "@/lib/combo-rules";
import {
  limiteProteina,
  normalizarMarmitaConfig,
  tamanhoPorPeso,
} from "@/lib/marmita-personalizada-config";
import { validarEntregaProgramada } from "@/lib/entrega-config";
import { calcularRegraCupom } from "@/lib/coupon-rules";
import { sendOrderReceivedEmail, sendOrderStatusEmail } from "@/lib/resend-email";

const roundMoney = (value: number) => Math.round((Number(value) + Number.EPSILON) * 100) / 100;

function adicionarDiasDataBR(dataBr: string, dias: number) {
  const [dd, mm, yyyy] = String(dataBr || "").split("/").map(Number);
  if (!dd || !mm || !yyyy) return null;
  const d = new Date(Date.UTC(yyyy, mm - 1, dd));
  if (
    d.getUTCFullYear() !== yyyy ||
    d.getUTCMonth() !== mm - 1 ||
    d.getUTCDate() !== dd
  ) {
    return null;
  }
  d.setUTCDate(d.getUTCDate() + dias);
  return [
    String(d.getUTCDate()).padStart(2, "0"),
    String(d.getUTCMonth() + 1).padStart(2, "0"),
    d.getUTCFullYear(),
  ].join("/");
}

const orderItemSchema = z.object({
  productId: z.string().uuid().nullable().optional(),
  quantity: z.number().int().positive().max(200),
  weight: z.string().max(20).optional(),
  // Mantido por compatibilidade com o cliente, mas nunca é confiado pelo servidor.
  price: z.number().nonnegative(),
  opcoes: z
    .object({
      consumo: z.enum(["pronta", "congelada"]),
      garfoEFaca: z.boolean().optional(),
      blackFriday: z.boolean().optional(),
    })
    .optional(),
  comboPronto: z
    .object({
      totalUnits: z.number().int().positive().max(100),
      sabores: z
        .array(
          z.object({
            productId: z.string().uuid(),
            quantity: z.number().int().positive().max(100),
          }),
        )
        .min(1)
        .max(50),
    })
    .optional(),
  custom: z
    .object({
      label: z.string().max(120),
      tamanhoSigla: z.string().max(10),
      pesoTotal: z.number().positive().max(1000),
      itens: z
        .array(
          z.object({
            grupo: z.string().max(80),
            nome: z.string().max(120),
            modoPreparo: z.string().max(80).optional(),
            gramatura: z.number().min(0).max(1000),
          }),
        )
        .min(1)
        .max(30),
    })
    .optional(),
});

const createOrderSchema = z.object({
  nome: z.string().trim().min(3).max(80),
  email: z.string().trim().email().max(120),
  telefone: z.string().trim().min(10).max(20),
  metodoEntrega: z.enum(["entrega", "retirada"]),
  horarioEntrega: z.string().trim().min(3).max(120),
  dataProgramada: z.string().trim().min(10).max(10),
  faixaHorario: z.string().trim().min(3).max(80),
  cidade: z.string().trim().max(80).optional(),
  bairro: z.string().trim().max(120).optional(),
  savedAddressId: z.string().uuid().optional(),
  endereco: z.string().trim().max(160).optional(),
  numero: z.string().trim().max(20).optional(),
  referencia: z.string().trim().max(160).optional(),
  complemento: z.string().trim().max(80).optional(),
  cep: z.string().trim().max(20).refine((cep) => !cep || /^\d{5}-?\d{3}$/.test(cep), "CEP inválido. Informe 8 números.").optional(),
  pagamento: z.string().trim().min(2).max(50),
  observacoes: z.string().trim().max(300).optional(),
  // Valores abaixo chegam do navegador apenas para compatibilidade. O servidor recalcula tudo.
  valorTotal: z.number().nonnegative(),
  taxaEntrega: z.number().nonnegative(),
  desconto: z.number().nonnegative(),
  userId: z.string().uuid().optional(),
  accessToken: z.string().min(20),
  cashbackUsado: z.number().nonnegative().optional().default(0),
  cupom: z.string().trim().max(80).optional(),
  items: z.array(orderItemSchema).min(1).max(100),
  troco: z.string().trim().max(30).optional(),
  tipoCartao: z.string().trim().max(80).optional(),
});

interface PedidoInsert {
  user_id: string | null;
  nome_cliente: string;
  telefone_cliente: string;
  email_cliente: string;
  metodo_entrega: string;
  horario_recebimento: string;
  metodo_pagamento: string;
  observacao: string;
  valor_total: number;
  taxa_entrega: number;
  desconto_aplicado: number;
  cashback_usado: number;
  desconto_indicacao: number;
  cupom_codigo: string | null;
  troco: string | null;
  tipo_cartao: string | null;
  status: string;
  endereco_cidade?: string;
  endereco_bairro?: string;
  endereco_rua?: string;
  endereco_numero?: string;
  endereco_referencia?: string;
  endereco_complemento?: string;
  endereco_cep?: string;
}

export const createOrder = createServerFn({ method: "POST" })
  .validator((data: z.infer<typeof createOrderSchema>) => createOrderSchema.parse(data))
  .handler(async ({ data }) => {
    const supabase = createServerClient();

    // Autenticação obrigatória e verificada no servidor.
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser(data.accessToken);
    if (authError || !user) throw new Error("Sua sessão expirou. Entre novamente para finalizar.");
    if (data.userId && data.userId !== user.id) throw new Error("Sessão inválida.");

    const { data: settings, error: settingsError } = await supabase
      .from("site_settings")
      .select("parametros_loja, payment_methods, cashback_ativo, cashback_minimo_uso, cashback_limite_desconto_pct")
      .maybeSingle();
    if (settingsError) throw new Error("Não foi possível carregar as configurações da loja.");

    const tabelaPrecos = normalizarPrecosMarmita((settings as any)?.parametros_loja?.precos_marmita);
    const personalizadaCfg = normalizarMarmitaConfig(
      (settings as any)?.parametros_loja?.marmita_personalizada,
    );
    const acrescimos = (settings as any)?.parametros_loja?.acrescimos ?? {};
    const adicionalPronta = Number(acrescimos?.pronta) || 1;
    const adicionalGarfo = Number(acrescimos?.garfoEFaca) || 1;

    // Confirma que a forma de pagamento escolhida está habilitada.
    const paymentMap: Record<string, string> = {
      PIX: "pix",
      "Cartão": "cartao",
      "Alimentação": "alimentacao",
      "Mercado Pago": "mercadopago",
      Dinheiro: "dinheiro",
    };
    const configuredPayments = Array.isArray((settings as any)?.payment_methods)
      ? (settings as any).payment_methods.filter((p: any) => p?.enabled !== false)
      : [];
    if (configuredPayments.length > 0) {
      const allowed = new Set(
        configuredPayments.map((p: any) => paymentMap[String(p?.label ?? "")]).filter(Boolean),
      );
      if (!allowed.has(data.pagamento)) throw new Error("Forma de pagamento indisponível.");
    }
    if ((data.pagamento === "cartao" || data.pagamento === "alimentacao") && !data.tipoCartao) {
      throw new Error("Selecione o cartão ou benefício utilizado.");
    }

    const productIds = [
      ...new Set(
        data.items
          .filter((item) => !item.custom && item.productId)
          .map((item) => item.productId as string),
      ),
    ];

    const { data: products, error: productsError } = productIds.length
      ? await supabase
          .from("produtos")
          .select(
            "id, nome, preco, preco_300g, preco_400g, tipo_produto, controle_estoque, estoque_200g, estoque_300g, estoque_400g, ativo, visivel_online, categorias(nome)",
          )
          .in("id", productIds)
          .eq("ativo", true)
          .eq("visivel_online", true)
      : { data: [], error: null };

    if (productsError) throw new Error("Não foi possível validar os produtos do pedido.");
    if ((products ?? []).length !== productIds.length) {
      throw new Error("Um ou mais produtos não estão mais disponíveis.");
    }

    const productMap = new Map((products ?? []).map((p: any) => [p.id, p]));

    const comboIds = [
      ...new Set(
        data.items
          .filter((item) => item.comboPronto && item.productId)
          .map((item) => item.productId as string),
      ),
    ];
    const comboFlavorIds = [
      ...new Set(
        data.items.flatMap((item) =>
          item.comboPronto?.sabores.map((s) => s.productId) ?? [],
        ),
      ),
    ];

    const { data: comboLinks, error: comboLinksError } = comboIds.length
      ? await supabase
          .from("combo_sabores")
          .select("combo_id, produto_id")
          .in("combo_id", comboIds)
          .eq("ativo", true)
      : { data: [], error: null };
    if (comboLinksError) throw new Error("Não foi possível validar os sabores do combo.");

    const { data: comboFlavorProducts, error: comboFlavorError } = comboFlavorIds.length
      ? await supabase
          .from("produtos")
          .select(
            "id, nome, tipo_produto, controle_estoque, estoque_200g, estoque_300g, estoque_400g, ativo, visivel_online",
          )
          .in("id", comboFlavorIds)
          .eq("ativo", true)
          .eq("visivel_online", true)
      : { data: [], error: null };
    if (comboFlavorError) throw new Error("Não foi possível validar o estoque dos sabores.");

    const comboAllowed = new Set(
      (comboLinks ?? []).map((row: any) => `${row.combo_id}:${row.produto_id}`),
    );
    const comboFlavorMap = new Map(
      (comboFlavorProducts ?? []).map((p: any) => [p.id, p]),
    );

    // Quantidade real usada nas faixas de preço e frete.
    const totalUnidades = data.items.reduce((acc, item) => {
      if (item.custom) return acc + item.quantity;
      const p: any = item.productId ? productMap.get(item.productId) : null;
      if (!p) return acc;
      const categoria = Array.isArray(p.categorias) ? p.categorias[0]?.nome : p.categorias?.nome;
      return acc + item.quantity * unidadesDoItem(p.nome, categoria);
    }, 0);

    // O frete promocional de São Bento do Sul é liberado por quantidade de marmitas,
    // sem contar sopas, complementos ou bebidas.
    const totalMarmitasFreteSBS = data.items.reduce((acc, item) => {
      if (item.custom) return acc + item.quantity;
      const p: any = item.productId ? productMap.get(item.productId) : null;
      if (!p) return acc;
      const categoria = Array.isArray(p.categorias) ? p.categorias[0]?.nome : p.categorias?.nome;
      if (item.comboPronto) return acc + item.quantity * item.comboPronto.totalUnits;
      return isMarmita(p.nome, categoria) ? acc + item.quantity : acc;
    }, 0);

    const bfActive = isBlackFridayActive();
    const bfEligibleCount = data.items.reduce((sum,item)=>{ if(item.custom)return sum; const p:any=item.productId?productMap.get(item.productId):null; if(!p)return sum; if(item.comboPronto)return sum+item.quantity*item.comboPronto.totalUnits; const tipo=String(p.tipo_produto??"marmita").toLowerCase(); return sum+(blackFridayPrice(tipo,tipo==="sopa"?"400g":item.weight||"200g")!==null?item.quantity:0); },0);
    const bfUnlocked = bfActive && bfEligibleCount >= 5;
    const bfItems = bfUnlocked ? data.items.filter(i=>i.opcoes?.blackFriday) : [];
    if(bfItems.some(i=>i.custom||i.comboPronto||i.opcoes?.consumo!=="congelada"||i.opcoes?.garfoEFaca)) throw new Error("Item da promoção inválido.");
    if(bfActive && (data.cupom || data.cashbackUsado > 0)) throw new Error("Descontos não cumulativos durante a Queima de Estoque.");
    const authoritativeItems = data.items.map((item) => {
      if (item.custom) {
        if (!personalizadaCfg.ativo) throw new Error("Marmitas personalizadas estão indisponíveis.");
        if (item.quantity < personalizadaCfg.minUnidades) {
          throw new Error(`Marmitas personalizadas exigem no mínimo ${personalizadaCfg.minUnidades} unidades por combinação.`);
        }

        const itensComPeso = item.custom.itens.filter((i) => i.gramatura > 0);
        const pesoCalculado = itensComPeso.reduce((sum, i) => sum + i.gramatura, 0);
        if (pesoCalculado <= 0 || pesoCalculado > personalizadaCfg.pesoMaximo) {
          throw new Error("Gramatura inválida na marmita personalizada.");
        }

        const tamanho = tamanhoPorPeso(pesoCalculado, personalizadaCfg);
        if (!tamanho || tamanho.sigla !== item.custom.tamanhoSigla) {
          throw new Error("Tamanho inválido na marmita personalizada.");
        }

        const pesoProteina = itensComPeso
          .filter((i) => i.grupo.toLowerCase().includes("prote"))
          .reduce((sum, i) => sum + i.gramatura, 0);
        const excedente = Math.max(0, pesoProteina - limiteProteina(tamanho, personalizadaCfg));
        const unitPrice = roundMoney(
          tamanho.preco + excedente * personalizadaCfg.adicionalProteinaPorGrama,
        );

        return {
          item,
          product: null,
          fullUnitPrice: unitPrice,
          effectiveUnitPrice: unitPrice,
        };
      }

      if (!item.productId) throw new Error("Produto inválido no pedido.");
      const p: any = productMap.get(item.productId);
      if (!p) throw new Error("Produto não disponível.");

      const categoria = String(
        Array.isArray(p.categorias) ? p.categorias[0]?.nome ?? "" : p.categorias?.nome ?? "",
      );
      const tipo = String(p.tipo_produto ?? "marmita").toLowerCase();
      const isSopa = tipo === "sopa" || categoria.toLowerCase().includes("sopa");
      const precoCatalogo =
        item.weight === "300g" && p.preco_300g
          ? Number(p.preco_300g)
          : item.weight === "400g" && p.preco_400g
            ? Number(p.preco_400g)
            : Number(p.preco);

      if (item.comboPronto) {
        if (tipo !== "combo") throw new Error("Combo inválido.");
        if (!["200g", "300g", "400g"].includes(item.weight ?? "")) {
          throw new Error("Tamanho inválido para o combo.");
        }

        const esperado = unidadesDoItem(p.nome, categoria);
        if (esperado <= 1 || item.comboPronto.totalUnits !== esperado) {
          throw new Error("Quantidade do combo inválida.");
        }

        const agrupados = new Map<string, number>();
        for (const sabor of item.comboPronto.sabores) {
          agrupados.set(sabor.productId, (agrupados.get(sabor.productId) ?? 0) + sabor.quantity);
        }
        const totalSelecionado = [...agrupados.values()].reduce((sum, qty) => sum + qty, 0);
        if (totalSelecionado !== esperado) {
          throw new Error(`Escolha exatamente ${esperado} sabores para este combo.`);
        }

        const comboComponents = [...agrupados.entries()].map(([productId, quantity]) => {
          if (!comboAllowed.has(`${p.id}:${productId}`)) {
            throw new Error("Um dos sabores não pertence a este combo.");
          }
          const sabor: any = comboFlavorMap.get(productId);
          if (!sabor) throw new Error("Um dos sabores do combo não está disponível.");

          return {
            productId,
            nome: sabor.nome,
            quantity,
          };
        });

        return {
          item,
          product: p,
          fullUnitPrice: roundMoney(bfActive ? (blackFridayPrice("marmita",item.weight) ?? 0)*esperado : precoCatalogo),
          effectiveUnitPrice: roundMoney(bfActive ? (blackFridayPrice("marmita",item.weight) ?? 0)*esperado : precoCatalogo),
          comboComponents,
        };
      }

      if(bfUnlocked && item.opcoes?.blackFriday) {
        const price=blackFridayPrice(tipo,item.weight);
        if(price===null) throw new Error("Produto ou tamanho inválido para a promoção.");
        return {item,product:p,fullUnitPrice:price,effectiveUnitPrice:price};
      }
      const campaignPrice = bfUnlocked ? blackFridayPrice(tipo,isSopa ? "400g" : (item.weight || "200g")) : null;
      const fixedPrice = tipo !== "marmita" || isNoDiscount(categoria);
      const fullBase = campaignPrice ?? (
        tipo === "marmita" && !fixedPrice
          ? precoCheioMarmita(item.weight, tabelaPrecos) || precoCatalogo
          : isSopa ? 18 : precoCatalogo);
      const effectiveBase = campaignPrice ?? (
        tipo === "marmita" && !fixedPrice
          ? precoMarmitaPorFaixa(item.weight, bfActive ? 1 : totalUnidades, fullBase, tabelaPrecos)
          : fullBase);

      const optionExtra =
        tipo === "marmita"
          ? (item.opcoes?.consumo === "pronta" ? adicionalPronta : 0) +
            (item.opcoes?.consumo === "pronta" && item.opcoes?.garfoEFaca ? adicionalGarfo : 0)
          : 0;

      return {
        item,
        product: p,
        fullUnitPrice: roundMoney(fullBase + optionExtra),
        effectiveUnitPrice: roundMoney(effectiveBase + optionExtra),
      };
    });

    const subtotalCheio = roundMoney(
      authoritativeItems.reduce((sum, row) => sum + row.fullUnitPrice * row.item.quantity, 0),
    );
    const subtotalEfetivo = roundMoney(
      authoritativeItems.reduce((sum, row) => sum + row.effectiveUnitPrice * row.item.quantity, 0),
    );
    const descontoProgressivo = roundMoney(Math.max(0, subtotalCheio - subtotalEfetivo));
    const subtotalComboPronto = roundMoney(
      authoritativeItems.reduce(
        (sum, row) =>
          sum + (row.item.comboPronto ? row.fullUnitPrice * row.item.quantity : 0),
        0,
      ),
    );

    // Indique e Ganhe: 5% para o amigo apenas na primeira compra, com vínculo
    // capturado no cadastro e válido por até 30 dias.
    let referralEligible = false;
    let referralCode: string | null = null;
    let referrer: any = null;

    const { data: profile } = await supabase
      .from("profiles")
      .select("id, telefone, cpf, indicado_por, indicado_por_em")
      .eq("id", user.id)
      .maybeSingle();

    if (!bfActive && profile?.indicado_por && profile?.indicado_por_em) {
      const referralAgeMs = Date.now() - new Date(profile.indicado_por_em).getTime();
      const referralWithin30Days =
        referralAgeMs >= 0 && referralAgeMs <= 30 * 24 * 60 * 60 * 1000;

      if (referralWithin30Days) {
        const { count: previousOrders } = await supabase
          .from("pedidos")
          .select("id", { count: "exact", head: true })
          .eq("user_id", user.id)
          .not("status", "in", '("cancelado","Cancelado")');

        const { count: previousIdentityOrders } = await supabase
          .from("pedidos")
          .select("id", { count: "exact", head: true })
          .or(`email_cliente.eq.${data.email},telefone_cliente.eq.${data.telefone}`)
          .not("status", "in", '("cancelado","Cancelado")');

        const { data: refProfile } = await supabase
          .from("profiles")
          .select("id, telefone, codigo_indicacao")
          .eq("codigo_indicacao", String(profile.indicado_por).toUpperCase())
          .neq("id", user.id)
          .maybeSingle();

        let duplicatedIdentity = false;
        if (profile.cpf) {
          const { count } = await supabase
            .from("profiles")
            .select("id", { count: "exact", head: true })
            .eq("cpf", profile.cpf)
            .neq("id", user.id);
          duplicatedIdentity = duplicatedIdentity || (count ?? 0) > 0;
        }
        if (profile.telefone) {
          const { count } = await supabase
            .from("profiles")
            .select("id", { count: "exact", head: true })
            .eq("telefone", profile.telefone)
            .neq("id", user.id);
          duplicatedIdentity = duplicatedIdentity || (count ?? 0) > 0;
        }

        if (
          (previousOrders ?? 0) === 0 &&
          (previousIdentityOrders ?? 0) === 0 &&
          refProfile &&
          !duplicatedIdentity
        ) {
          referralEligible = true;
          referralCode = String(profile.indicado_por).toUpperCase();
          referrer = refProfile;
        }
      }
    }

    const descontoIndicacao = referralEligible ? roundMoney(subtotalEfetivo * 0.05) : 0;

    // A agenda de entregas NÃO se aplica aos pedidos para retirada.
    // Para retirar, o pedido é separado em até 15 min e aguarda o cliente
    // durante o atendimento. Data e faixa são normalizadas no servidor.
    const dataProgramadaEfetiva = data.metodoEntrega === "retirada"
      ? new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })
      : data.dataProgramada;
    const faixaHorarioEfetiva = data.metodoEntrega === "retirada"
      ? "Retirada na loja: separação em até 20 minutos"
      : data.faixaHorario;

    if (data.metodoEntrega === "entrega") {
      const validacaoAgenda = validarEntregaProgramada({
        cidade: data.cidade,
        data: dataProgramadaEfetiva,
        horario: faixaHorarioEfetiva,
        rawConfig: (settings as any)?.parametros_loja?.entrega,
        totalUnidades,
      });
      if (!validacaoAgenda.ok) throw new Error(validacaoAgenda.erro);
    }

    let taxaEntrega = 0;
    if (data.metodoEntrega === "entrega") {
      if (!data.cidade?.trim() || !data.bairro?.trim() || !data.endereco?.trim() || !/[0-9]/.test(data.numero ?? "") || !data.referencia?.trim()) {
        throw new Error("Informe cidade, bairro, rua, número e ponto de referência para entrega.");
      }

      const { data: rateRows, error: rateError } = await supabase
        .from("delivery_rates")
        .select("valor")
        .eq("ativo", true)
        .eq("cidade", data.cidade)
        .eq("bairro", data.bairro)
        .limit(1);
      if (rateError || !rateRows?.length) {
        throw new Error("Não encontramos uma taxa de entrega válida para este bairro.");
      }

      taxaEntrega = roundMoney(
        calcularFrete({
          subtotal: subtotalCheio,
          totalUnidades: totalMarmitasFreteSBS,
          taxaBase: Number(rateRows[0].valor ?? 0),
          cidade: data.cidade,
          freteGratisAPartirDe: 999999,
          minQuantidadeSBS: 5,
          fretePromoSBS: 5,
        }),
      );
    }

    let cupomAplicado: string | null = null;
    let cupomTipo: string | null = null;
    let cupomValor = 0;
    let cupomSubstituiProgressivo = false;
    let cupomExcluiComboPronto = false;

    if (data.cupom) {
      const codigo = data.cupom.trim().toUpperCase();
      const { data: cupom, error: cupomError } = await supabase
        .from("cupons")
        .select("codigo, tipo, valor, ativo, validade, uso, max_uso, apenas_primeira_compra, substitui_desconto_progressivo, excluir_combo_pronto")
        .eq("codigo", codigo)
        .maybeSingle();

      if (cupomError) throw new Error("Erro ao validar o cupom.");
      if (!cupom || cupom.ativo === false) throw new Error("Cupom inválido ou inativo.");
      if (cupom.validade && new Date(`${cupom.validade}T23:59:59`) < new Date()) {
        throw new Error("Este cupom expirou.");
      }
      if (
        cupom.max_uso !== null &&
        cupom.max_uso !== undefined &&
        (cupom.uso ?? 0) >= cupom.max_uso
      ) {
        throw new Error("Este cupom já atingiu o limite de usos.");
      }

      if (cupom.apenas_primeira_compra) {
        const { count, error: countError } = await supabase
          .from("pedidos")
          .select("id", { count: "exact", head: true })
          .or(
            `user_id.eq.${user.id},email_cliente.eq.${data.email},telefone_cliente.eq.${data.telefone}`,
          )
          .neq("status", "cancelado")
          .neq("status", "Cancelado");
        if (countError) throw new Error("Não foi possível validar a regra do cupom.");
        if ((count ?? 0) > 0) throw new Error("Este cupom é exclusivo para a primeira compra.");
      }

      cupomTipo = String(cupom.tipo ?? "");
      cupomValor = Number(cupom.valor ?? 0);
      cupomSubstituiProgressivo = Boolean(cupom.substitui_desconto_progressivo);
      cupomExcluiComboPronto = Boolean(cupom.excluir_combo_pronto);
      cupomAplicado = cupom.codigo;
    }

    const cupomCalc = calcularRegraCupom({
      tipo: cupomTipo,
      valor: cupomValor,
      subtotalCheio,
      subtotalEfetivo,
      subtotalComboPronto,
      taxaEntrega,
      substituiDescontoProgressivo: cupomSubstituiProgressivo,
      excluirComboPronto: cupomExcluiComboPronto,
    });
    const descontoProgressivoAplicado = cupomCalc.descontoProgressivoAplicado;
    const descontoCupom = cupomAplicado ? cupomCalc.descontoCupom : 0;
    const descontoCupomProdutos = cupomAplicado ? cupomCalc.descontoCupomProdutos : 0;
    const subtotalBaseProdutos = cupomCalc.subtotalBaseProdutos;
    const produtosLiquidos = roundMoney(
      Math.max(0, subtotalBaseProdutos - descontoIndicacao - descontoCupomProdutos),
    );

    let cashbackUsado = roundMoney(Number(data.cashbackUsado ?? 0));
    if (cashbackUsado > 0) {
      if (!(settings as any)?.cashback_ativo) {
        throw new Error("Cashback indisponível no momento.");
      }

      const { data: saldoAtual, error: saldoError } = await supabase.rpc(
        "cashback_saldo_disponivel",
        { p_user_id: user.id },
      );
      if (saldoError) throw new Error("Não foi possível validar seu cashback.");

      const saldo = Number(saldoAtual ?? 0);
      const minimoUso = Number((settings as any)?.cashback_minimo_uso ?? 3);
      const limitePct = Number((settings as any)?.cashback_limite_desconto_pct ?? 15) / 100;
      if (saldo < minimoUso) {
        throw new Error(`O saldo mínimo para usar cashback é R$ ${minimoUso.toFixed(2)}.`);
      }

      const cashbackMaximo = roundMoney(Math.min(saldo, produtosLiquidos * limitePct));
      if (cashbackUsado > cashbackMaximo + 0.01) {
        throw new Error(
          `Você pode usar até R$ ${cashbackMaximo.toFixed(2)} de cashback neste pedido.`,
        );
      }
      cashbackUsado = Math.min(cashbackUsado, cashbackMaximo);
    }

    const valorTotal = roundMoney(
      Math.max(
        0,
        subtotalBaseProdutos + taxaEntrega - descontoCupom - descontoIndicacao - cashbackUsado,
      ),
    );

    if (data.pagamento === "dinheiro" && data.troco) {
      const valorTroco = Number(String(data.troco).replace(",", "."));
      if (!Number.isFinite(valorTroco) || valorTroco < valorTotal) {
        throw new Error(`O valor para troco precisa ser de pelo menos R$ ${valorTotal.toFixed(2)}.`);
      }
    }

    const descontoTotal = roundMoney(
      descontoProgressivoAplicado + descontoCupom + descontoIndicacao + cashbackUsado,
    );

    const insertData: PedidoInsert = {
      user_id: user.id,
      nome_cliente: data.nome,
      telefone_cliente: data.telefone,
      email_cliente: data.email,
      metodo_entrega: data.metodoEntrega,
      horario_recebimento: `${dataProgramadaEfetiva} • ${faixaHorarioEfetiva}`,
      metodo_pagamento: data.pagamento,
      observacao: [
        bfUnlocked ? (isStockClearanceActive() ? "[QUEIMA_ESTOQUE_2026]" : "[BLACK_FRIDAY_2026]") : null,
        data.observacoes,
        data.troco ? `Troco para: ${data.troco}` : null,
        data.tipoCartao ? `Cartão: ${data.tipoCartao}` : null,
      ]
        .filter(Boolean)
        .join(" | "),
      valor_total: valorTotal,
      taxa_entrega: taxaEntrega,
      desconto_aplicado: descontoTotal,
      cashback_usado: cashbackUsado,
      desconto_indicacao: descontoIndicacao,
      cupom_codigo: cupomAplicado,
      troco: data.troco || null,
      tipo_cartao: data.tipoCartao || null,
      status: "pendente",
    };

    if (data.metodoEntrega === "entrega") {
      insertData.endereco_cidade = data.cidade!;
      insertData.endereco_bairro = data.bairro!;
      insertData.endereco_rua = data.endereco!;
      insertData.endereco_numero = data.numero!;
      insertData.endereco_referencia = data.referencia!;
      if (data.complemento) insertData.endereco_complemento = data.complemento;
      if (data.cep) insertData.endereco_cep = data.cep;
    }

    const itemsToInsert = authoritativeItems.flatMap((row: any) => {
      const { item, effectiveUnitPrice, fullUnitPrice, product, comboComponents } = row;
      const precoBasePedido = cupomSubstituiProgressivo ? fullUnitPrice : effectiveUnitPrice;

      if (item.comboPronto && comboComponents?.length) {
        const precoPorMarmita = roundMoney(
          precoBasePedido / Math.max(1, item.comboPronto.totalUnits),
        );
        return comboComponents.map((component: any) => ({
          produto_id: component.productId,
          nome_item: null,
          quantidade: component.quantity * item.quantity,
          preco_unitario: precoPorMarmita,
          observacao: [
            item.weight ? `Peso: ${item.weight}` : null,
            product?.nome ? `Combo: ${product.nome}` : "Combo pronto",
          ]
            .filter(Boolean)
            .join(" | "),
        }));
      }

      const partes: string[] = [];
      if (bfUnlocked && item.opcoes?.blackFriday) partes.push(isStockClearanceActive() ? "Combo Queima de Estoque" : "Combo Black Friday");
      if (item.weight) partes.push(`Peso: ${item.weight}`);
      if (item.opcoes) {
        partes.push(item.opcoes.consumo === "pronta" ? "Pronta p/ consumo" : "Congelada");
        if (item.opcoes.consumo === "pronta" && item.opcoes.garfoEFaca) {
          partes.push("Garfo e faca");
        }
      }
      if (item.custom) {
        const comp = item.custom.itens
          .map((i: any) => {
            const g = i.gramatura > 0 ? `${i.gramatura}g ` : "";
            return `${g}${i.nome}${i.modoPreparo ? ` (${i.modoPreparo})` : ""}`;
          })
          .join(" + ");
        partes.push(`PERSONALIZADA ${item.custom.tamanhoSigla} (${item.custom.pesoTotal}g)`);
        const dataPersonalizada = adicionarDiasDataBR(dataProgramadaEfetiva, 7);
        if (dataPersonalizada) {
          partes.push(`Personalizada prevista para: ${dataPersonalizada} • ${faixaHorarioEfetiva}`);
        }
        if (comp) partes.push(comp);
      }

      return [
        {
          produto_id: item.custom ? null : (item.productId ?? null),
          nome_item: item.custom ? item.custom.label : null,
          quantidade: item.quantity,
          preco_unitario: precoBasePedido,
          observacao: partes.length > 0 ? partes.join(" | ") : null,
        },
      ];
    });

    // Consolida as baixas para que a validação considere a quantidade TOTAL do mesmo
    // produto/tamanho antes de alterar qualquer saldo.
    const stockMap = new Map<string, { productId: string; quantity: number; weight: string }>();
    for (const row of authoritativeItems as any[]) {
      const item = row.item;
      const tipo = String(row.product?.tipo_produto ?? "marmita").toLowerCase();
      // O banco controla sopa, complemento e bebida nas respectivas colunas,
      // independentemente da gramatura exibida para o cliente.
      const weight = tipo === "sopa" ? "400g" : (tipo === "complemento" || tipo === "bebida") ? "200g" : (item.weight || "300g");

      const adicionarEstoque = (productId: string, quantity: number) => {
        const key = `${productId}:${weight}`;
        const atual = stockMap.get(key);
        stockMap.set(key, {
          productId,
          weight,
          quantity: (atual?.quantity ?? 0) + quantity,
        });
      };

      if (item.comboPronto && row.comboComponents?.length) {
        for (const component of row.comboComponents) {
          adicionarEstoque(component.productId, component.quantity * item.quantity);
        }
      } else if (item.productId && !item.custom) {
        adicionarEstoque(item.productId, item.quantity);
      }
    }

    const referralPayload =
      referralEligible && referralCode && referrer?.id
        ? {
            indicador_user_id: referrer.id,
            indicador_telefone: referrer.telefone ?? null,
            codigo: referralCode,
          }
        : null;

    // O pedido não pode ser bloqueado por saldo. A baixa acontece depois de a
    // compra ser registrada e pode deixar o saldo negativo para sinalizar a
    // necessidade de substituição à equipe.
    const { data: order, error: orderError } = await supabase.rpc("criar_pedido_atomico", {
      p_order: {
        ...insertData,
        saved_address_id: data.savedAddressId,
        origem: "site",
      },
      p_items: itemsToInsert,
      p_stock_ops: bfItems.length ? [...stockMap.values()].sort((a,b)=>a.productId.localeCompare(b.productId)||a.weight.localeCompare(b.weight)) : [],
      p_referral: referralPayload,
    });

    if (orderError || !order) {
      throw new Error(orderError?.message || "Não foi possível registrar o pedido.");
    }

    // A confirmação ao cliente depende apenas da transação que gravou o pedido.
    // Estoque e avisos operacionais são executados depois, sem atrasar nem impedir a compra.
    void (async () => {
      try {
        if (!bfItems.length) {
        const { error: stockError } = await supabase.rpc("baixar_estoque_pedido_sem_bloqueio", {
          p_order_id: order.id,
          p_stock_ops: [...stockMap.values()],
        });
        if (stockError) console.error("Não foi possível registrar a baixa de estoque do pedido", stockError);
        }
      } catch (stockError) {
        console.error("Não foi possível registrar a baixa de estoque do pedido", stockError);
      }

      try {
        const supabaseUrl = process.env.SUPABASE_URL ?? import.meta.env.VITE_SUPABASE_URL;
        const serviceKey =
          process.env.SUPABASE_SERVICE_ROLE_KEY ?? import.meta.env.SUPABASE_SERVICE_ROLE_KEY;
        const protocolo = String(order.id).slice(0, 8).toUpperCase();
        const valor = Number(valorTotal).toLocaleString("pt-BR", {
          style: "currency",
          currency: "BRL",
        });
        await fetch(`${supabaseUrl}/functions/v1/send-push`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${serviceKey}`,
            apikey: serviceKey ?? "",
          },
          body: JSON.stringify({
            title: "🛒 Novo pedido!",
            body: `${data.nome || "Cliente"} — ${valor} · #${protocolo}`,
            url: "/admin/pedidos",
            tag: `pedido-${order.id}`,
          }),
        });
      } catch (pushError) {
        console.error("Falha ao disparar push de novo pedido:", pushError);
      }

      try {
        await sendOrderReceivedEmail({
          orderId: String(order.id),
          email: data.email,
          nome: data.nome,
          valorTotal,
          metodoEntrega: data.metodoEntrega,
          dataProgramada: dataProgramadaEfetiva,
          faixaHorario: faixaHorarioEfetiva,
        });
      } catch (emailError) {
        console.error("Falha ao disparar e-mail de novo pedido:", emailError);
      }
    })();

    return {
      ...order,
      valor_total: valorTotal,
      taxa_entrega: taxaEntrega,
      desconto_aplicado: descontoTotal,
      cashback_usado: cashbackUsado,
      desconto_indicacao: descontoIndicacao,
    };
  });


const adminStatusSchema = z.object({
  id: z.string().uuid(),
  status: z.enum([
    "pendente",
    "preparando",
    "saiu para entrega",
    "pronto para retirada",
    "entregue",
    "cancelado",
  ]),
  accessToken: z.string().min(20),
});

export const updateAdminOrderStatus = createServerFn({ method: "POST" })
  .validator((data: z.infer<typeof adminStatusSchema>) => adminStatusSchema.parse(data))
  .handler(async ({ data }) => {
    const supabase = createServerClient();

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser(data.accessToken);
    if (authError || !user) throw new Error("Sessão expirada.");

    const { data: roleRow, error: roleError } = await supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", user.id)
      .eq("role", "admin")
      .maybeSingle();
    if (roleError || !roleRow) throw new Error("Acesso administrativo necessário.");

    const { data: pedido, error: pedidoError } = await supabase
      .from("pedidos")
      .select("id,status,metodo_entrega,email_cliente,nome_cliente")
      .eq("id", data.id)
      .maybeSingle();
    if (pedidoError || !pedido) throw new Error("Pedido não encontrado.");

    if (pedido.status === "cancelado" && data.status !== "cancelado") {
      throw new Error("Pedido cancelado não pode voltar para um status ativo.");
    }

    if (data.status === "cancelado") {
      const { data: result, error } = await supabase.rpc("cancelar_pedido_atomico", {
        p_pedido_id: data.id,
      });
      if (error) throw new Error(error.message);

      try {
        await sendOrderStatusEmail({
          orderId: data.id,
          email: String(pedido.email_cliente ?? ""),
          nome: String(pedido.nome_cliente ?? "cliente"),
          status: "cancelado",
          metodoEntrega: String(pedido.metodo_entrega ?? ""),
        });
      } catch (emailError) {
        console.error("Falha ao disparar e-mail de cancelamento:", emailError);
      }

      return result;
    }

    const statusEfetivo =
      data.status === "saiu para entrega" &&
      String(pedido.metodo_entrega ?? "").toLowerCase() === "retirada"
        ? "pronto para retirada"
        : data.status;

    const { data: atualizado, error } = await supabase
      .from("pedidos")
      .update({ status: statusEfetivo, updated_at: new Date().toISOString() })
      .eq("id", data.id)
      .select("id,status")
      .single();

    if (error) throw new Error(error.message);

    try {
      await sendOrderStatusEmail({
        orderId: data.id,
        email: String(pedido.email_cliente ?? ""),
        nome: String(pedido.nome_cliente ?? "cliente"),
        status: statusEfetivo,
        metodoEntrega: String(pedido.metodo_entrega ?? ""),
      });
    } catch (emailError) {
      console.error("Falha ao disparar e-mail de status:", emailError);
    }

    return atualizado;
  });

const adminOrderEditSchema = z.object({
  id: z.string().uuid(),
  accessToken: z.string().min(20),
  nome_cliente: z.string().trim().min(2).max(120),
  telefone_cliente: z.string().trim().min(8).max(30),
  email_cliente: z.string().trim().email().max(160).optional().or(z.literal("")),
  metodo_entrega: z.enum(["entrega", "retirada"]),
  endereco_rua: z.string().trim().max(160).optional(),
  endereco_numero: z.string().trim().max(30).optional(),
  endereco_bairro: z.string().trim().max(120).optional(),
  endereco_cidade: z.string().trim().max(120).optional(),
  endereco_referencia: z.string().trim().max(180).optional(),
  endereco_complemento: z.string().trim().max(100).optional(),
  horario_recebimento: z.string().trim().max(160).optional(),
  metodo_pagamento: z.string().trim().max(80).optional(),
  taxa_entrega: z.number().min(0).max(10000),
  desconto_adicional: z.number().min(0).max(100000).default(0),
  observacao: z.string().trim().max(1000).optional(),
  itens: z.array(z.object({
    produto_id: z.string().uuid().nullable().optional(),
    nome_item: z.string().trim().max(180).optional(),
    quantidade: z.number().int().min(1).max(500),
    preco_unitario: z.number().min(0).max(100000),
    observacao: z.string().trim().max(10000).optional(),
  })).min(1).max(100),
});

/** Edição operacional: ajusta atendimento e itens sem bloquear por estoque. */
export const updateAdminOrder = createServerFn({ method: "POST" })
  .validator((data: z.infer<typeof adminOrderEditSchema>) => adminOrderEditSchema.parse(data))
  .handler(async ({ data }) => {
    const supabase = createServerClient();
    const { data: { user }, error: authError } = await supabase.auth.getUser(data.accessToken);
    if (authError || !user) throw new Error("Sessão expirada.");

    const { data: roleRow, error: roleError } = await supabase
      .from("user_roles").select("role").eq("user_id", user.id).eq("role", "admin").maybeSingle();
    if (roleError || !roleRow) throw new Error("Acesso administrativo necessário.");

    const { data: pedido, error: pedidoError } = await supabase
      .from("pedidos").select("id,status").eq("id", data.id).maybeSingle();
    if (pedidoError || !pedido) throw new Error("Pedido não encontrado.");
    if (String(pedido.status).toLowerCase() === "cancelado") {
      throw new Error("Pedidos cancelados não podem ser alterados.");
    }

    const { data: itensAnteriores, error: itensAnterioresError } = await supabase
      .from("pedido_itens")
      .select("produto_id,quantidade,observacao")
      .eq("pedido_id", data.id);
    if (itensAnterioresError) throw new Error("Não foi possível carregar os itens atuais do pedido.");

    const productIds = [...new Set(data.itens.map((item) => item.produto_id).filter(Boolean))] as string[];
    let productMap = new Map<string, any>();
    if (productIds.length) {
      const { data: products, error } = await supabase
        .from("produtos")
        .select("id,nome,preco,preco_300g,preco_400g,tipo_produto,categorias(nome)")
        .in("id", productIds);
      if (error || (products ?? []).length !== productIds.length) throw new Error("Um dos produtos escolhidos não existe mais.");
      productMap = new Map((products ?? []).map((product: any) => [product.id, product]));
    }

    const { data: settings, error: settingsError } = await supabase
      .from("site_settings")
      .select("parametros_loja")
      .maybeSingle();
    if (settingsError) throw new Error("Não foi possível carregar as regras de preço.");
    const tabelaPrecos = normalizarPrecosMarmita((settings as any)?.parametros_loja?.precos_marmita);
    const pesoDoItem = (observacao?: string | null) =>
      String(observacao ?? "").match(/peso:\s*(200g|300g|400g)/i)?.[1]?.toLowerCase() ?? "300g";
    const categoriaDoProduto = (product: any) => String(
      Array.isArray(product?.categorias) ? product.categorias[0]?.nome ?? "" : product?.categorias?.nome ?? "",
    );
    const totalUnidades = data.itens.reduce((sum, item) => {
      const product = item.produto_id ? productMap.get(item.produto_id) : null;
      return sum + item.quantidade * (product ? unidadesDoItem(product.nome, categoriaDoProduto(product)) : 1);
    }, 0);
    const itensComPreco = data.itens.map((item) => {
      const product = item.produto_id ? productMap.get(item.produto_id) : null;
      const categoria = categoriaDoProduto(product);
      const tipo = String(product?.tipo_produto ?? "").toLowerCase();
      const linhaDeCombo = /\bcombo\s*:/i.test(String(item.observacao ?? ""));
      const recebeProgressivo = Boolean(product) && tipo === "marmita" && !isNoDiscount(categoria) && !linhaDeCombo;
      if (!recebeProgressivo) return { ...item, precoEfetivo: roundMoney(item.preco_unitario), precoCheio: roundMoney(item.preco_unitario) };
      const peso = pesoDoItem(item.observacao);
      const precoCatalogo = peso === "400g" && product.preco_400g
        ? Number(product.preco_400g)
        : peso === "300g" && product.preco_300g
          ? Number(product.preco_300g)
          : Number(product.preco);
      const precoCheio = roundMoney(precoCheioMarmita(peso, tabelaPrecos) || precoCatalogo);
      return {
        ...item,
        precoCheio,
        precoEfetivo: roundMoney(precoMarmitaPorFaixa(peso, totalUnidades, precoCheio, tabelaPrecos)),
      };
    });
    const subtotalCheio = roundMoney(itensComPreco.reduce((sum, item) => sum + item.quantidade * item.precoCheio, 0));
    const subtotal = roundMoney(itensComPreco.reduce((sum, item) => sum + item.quantidade * item.precoEfetivo, 0));
    const descontoProgressivo = roundMoney(Math.max(0, subtotalCheio - subtotal));
    const descontoAdicional = roundMoney(data.desconto_adicional);
    const total = roundMoney(Math.max(0, subtotal + data.taxa_entrega - descontoAdicional));
    const metodoEntrega = data.metodo_entrega;
    if (metodoEntrega === "entrega" && (!data.endereco_rua || !data.endereco_numero || !data.endereco_bairro || !data.endereco_cidade)) {
      throw new Error("Informe rua, número, bairro e cidade para entrega.");
    }

    const { error: orderError } = await supabase.from("pedidos").update({
      nome_cliente: data.nome_cliente,
      telefone_cliente: data.telefone_cliente,
      email_cliente: data.email_cliente || null,
      metodo_entrega: metodoEntrega,
      endereco_rua: metodoEntrega === "entrega" ? data.endereco_rua || null : null,
      endereco_numero: metodoEntrega === "entrega" ? data.endereco_numero || null : null,
      endereco_bairro: metodoEntrega === "entrega" ? data.endereco_bairro || null : null,
      endereco_cidade: metodoEntrega === "entrega" ? data.endereco_cidade || null : null,
      endereco_referencia: metodoEntrega === "entrega" ? data.endereco_referencia || null : null,
      endereco_complemento: metodoEntrega === "entrega" ? data.endereco_complemento || null : null,
      horario_recebimento: data.horario_recebimento || null,
      metodo_pagamento: data.metodo_pagamento || null,
      taxa_entrega: metodoEntrega === "retirada" ? 0 : roundMoney(data.taxa_entrega),
      desconto_aplicado: roundMoney(descontoProgressivo + descontoAdicional),
      valor_total: metodoEntrega === "retirada" ? roundMoney(Math.max(0, subtotal - descontoAdicional)) : total,
      observacao: data.observacao || "",
      updated_at: new Date().toISOString(),
    }).eq("id", data.id);
    if (orderError) throw new Error(orderError.message);

    const { error: deleteError } = await supabase.from("pedido_itens").delete().eq("pedido_id", data.id);
    if (deleteError) throw new Error(deleteError.message);
    const { error: itemsError } = await supabase.from("pedido_itens").insert(itensComPreco.map((item) => ({
      pedido_id: data.id,
      produto_id: item.produto_id || null,
      nome_item: item.nome_item || null,
      quantidade: item.quantidade,
      preco_unitario: item.precoEfetivo,
      observacao: item.observacao || null,
    })));
    if (itemsError) throw new Error(itemsError.message);

    // A edição pode acrescentar, reduzir ou trocar itens. Concilia apenas a
    // diferença para manter o saldo operacional fiel, sem jamais bloquear o pedido.
    const extrairPeso = (observacao?: string | null) =>
      String(observacao ?? "").match(/peso:\s*(200g|300g|400g)/i)?.[1]?.toLowerCase() ?? "300g";
    const consumos = new Map<string, { productId: string; weight: string; quantity: number }>();
    const registrarConsumo = (productId: string | null | undefined, quantidade: number, observacao?: string | null) => {
      if (!productId) return;
      const weight = extrairPeso(observacao);
      const key = `${productId}:${weight}`;
      const atual = consumos.get(key);
      consumos.set(key, {
        productId,
        weight,
        quantity: (atual?.quantity ?? 0) + quantidade,
      });
    };
    for (const item of data.itens) registrarConsumo(item.produto_id, item.quantidade, item.observacao);
    for (const item of itensAnteriores ?? []) registrarConsumo(item.produto_id, -Number(item.quantidade ?? 0), item.observacao);

    const stockOps = [...consumos.values()].filter((item) => item.quantity !== 0);
    if (stockOps.length) {
      const { error: stockError } = await supabase.rpc("ajustar_estoque_edicao_pedido", {
        p_stock_ops: stockOps,
      });
      if (stockError) {
        console.error("Pedido atualizado, mas não foi possível conciliar o estoque", stockError);
      }
    }

    return {
      id: data.id,
      valor_total: metodoEntrega === "retirada" ? roundMoney(Math.max(0, subtotal - descontoAdicional)) : total,
      desconto_progressivo: descontoProgressivo,
      desconto_adicional: descontoAdicional,
      total_unidades: totalUnidades,
    };
  });
