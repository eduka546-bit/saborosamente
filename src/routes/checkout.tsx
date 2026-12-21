import { BlackFridayBadge } from "@/components/black-friday-badge";
import { isBlackFridayActive, useBlackFridayActive, blackFridayPrice } from "@/lib/black-friday";
import { createFileRoute, Link, useNavigate, useSearch } from "@tanstack/react-router";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useState, useEffect, useMemo, useRef } from "react";
import { toast } from "sonner";
import {
  CheckCircle2,
  MessageCircle,
  MapPin,
  ChevronDown,
  Gift,
  ShieldCheck,
  Store,
  CreditCard,
  Clock,
} from "lucide-react";
import { useCart } from "@/lib/cart";
import { sortOrderItems } from "@/lib/order-item-order";
import { formatBRL } from "@/lib/products";
import {
  configEntregaParaCidade,
  gerarDatasEntrega,
  horariosDisponiveisParaData,
  entregaSemanalFechadaHoje,
} from "@/lib/entrega-config";
import { cn } from "@/lib/utils";
import { supabase } from "@/integrations/supabase/client";
import { getPublicSiteSettings } from "@/lib/site-settings";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { createOrder } from "@/lib/orders.functions";
import {
  getCashbackConfig,
  getSaldo,
  calcularCashbackUtilizavel,
} from "@/lib/cashback";
import {
  defaultPaymentMethods,
  defaultCardFlags,
  defaultMealFlags,
  enabledOrDefault,
} from "@/lib/payment-options";
import { checkoutSchema, type CheckoutForm } from "@/lib/checkout-validation";
import { trackEvent } from "@/lib/analytics";
import { calcularRegraCupom } from "@/lib/coupon-rules";
import { recoverFromStaleServerFunction } from "@/lib/server-function-recovery";
import { getAbandonedCartSessionId, resetAbandonedCartSessionId } from "@/lib/abandoned-cart-session";
import { lerLeadPreCadastro } from "@/lib/lead-pre-cadastro";
import { lerTelefonePreCadastroWhatsApp } from "@/lib/whatsapp-pre-cadastro";
import { vincularLeadPreCadastroAutenticado } from "@/lib/lead-account-link";
import { getPublicProducts } from "@/lib/products.functions";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

export const Route = createFileRoute("/checkout")({
  validateSearch: (search: Record<string, unknown>) => ({
    cupom: typeof search.cupom === "string" ? search.cupom : undefined,
  }),
  head: () => ({
    meta: [
      { title: "Checkout | Saborosamente" },
      {
        name: "description",
        content:
          "Informe os dados de entrega e a forma de pagamento para concluir seu pedido de marmitas.",
      },
      { property: "og:title", content: "Checkout | Saborosamente" },
      {
        property: "og:description",
        content: "Finalize seu pedido de marmitas congeladas.",
      },
      { name: "robots", content: "noindex, follow" },
    ],
  }),
  component: Checkout,
});

type PaymentValue = CheckoutForm["pagamento"];

type AvailableCoupon = {
  codigo: string;
  tipo: string;
  valor: number;
  regra?: string | null;
  validade?: string | null;
  apenas_primeira_compra: boolean;
  substitui_desconto_progressivo: boolean;
  excluir_combo_pronto: boolean;
  personalizado: boolean;
  origem: "recuperacao" | "campanha";
};

// mapeamento entre a chave interna e o label exibido ao admin
const PAYMENT_VALUE_MAP: Record<string, PaymentValue> = {
  PIX: "pix",
  Cartão: "cartao",
  Alimentação: "alimentacao",
  "Mercado Pago": "mercadopago",
  Dinheiro: "dinheiro",
};

const fieldClass =
  "mt-1.5 w-full rounded-2xl border border-input bg-background px-4 py-3 text-base outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring";

const CHECKOUT_DRAFT_KEY = "saborosamente.checkout.draft.v1";
const TEXTO_RETIRADA = "Retirada na loja: separação em até 20 minutos";

function estoqueDaLinha(product: any, weight?: string) {
  const raw =
    weight === "200g"
      ? product?.estoque_200g
      : weight === "300g"
        ? product?.estoque_300g
        : weight === "400g"
          ? product?.estoque_400g
          : product?.estoque ?? product?.estoque_200g;
  if (raw === null || raw === undefined || raw === "") return null;
  const value = Number(raw);
  return Number.isFinite(value) ? Math.max(0, value) : null;
}

// ─── componente principal ─────────────────────────────────────────────────────

function Checkout() {
  const {
    lines,
    count,
    subtotal,
    shipping,
    total,
    discount,
    clear,
    add,
    remove,
    selectedCity,
    setSelectedCity,
    selectedBairro,
    setSelectedBairro,
    taxas,
  } = useCart();

  const navigate = useNavigate();
  const search = useSearch({ from: "/checkout" });
  const createOrderFn = useServerFn(createOrder);
  const [orderId, setOrderId] = useState<string | null>(null);
  const checkoutTracked = useRef(false);
  const restoringCheckoutDraft = useRef(false);
  const checkoutDraftRestored = useRef(false);
  const [feedbackNota, setFeedbackNota] = useState(0);
  const [feedbackComentario, setFeedbackComentario] = useState("");
  const [feedbackEnviado, setFeedbackEnviado] = useState(false);
  const checkoutIdentitySignatureRef = useRef("");
  const [selectedPayment, setSelectedPayment] = useState<PaymentValue>("pix");
  const [selectedFlag, setSelectedFlag] = useState<string>("");
  const [session, setSession] = useState<any>(null);
  const [addresses, setAddresses] = useState<any[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState<string>("");
  const [metodoEntrega, setMetodoEntrega] = useState<"entrega" | "retirada">(
    selectedCity || selectedBairro ? "entrega" : "retirada",
  );

  // ── data e horário de entrega (entrega programada) ─────────────────────────
  const [dataEntrega, setDataEntrega] = useState<string>("");
  const [horarioEntrega, setHorarioEntrega] = useState<string>("");
  const [tipoRetirada, setTipoRetirada] = useState<"agora" | "agendada">("agora");
  const [horariosModalOpen, setHorariosModalOpen] = useState(false);
  const [agendaTick, setAgendaTick] = useState(0);
  const [itemSemEstoque, setItemSemEstoque] = useState<any>(null);

  const { data: catalogoAtual = [], refetch: atualizarCatalogo } = useQuery({
    queryKey: ["checkout-public-products"],
    queryFn: getPublicProducts,
    staleTime: 0,
  });

  // Mantém a agenda do mesmo dia atualizada se o cliente deixar o checkout aberto.
  useEffect(() => {
    const timer = window.setInterval(() => setAgendaTick((value) => value + 1), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  // ── cashback ──────────────────────────────────────────────────────────────
  const [cashbackSaldo, setCashbackSaldo] = useState(0);
  const [cashbackConfig, setCashbackConfig] = useState<any>(null);
  const [cashbackAtivado, setCashbackAtivado] = useState(false);
  const [indicacaoElegivel, setIndicacaoElegivel] = useState(false);

  const { data: referralProfile } = useQuery({
    queryKey: ["checkout-referral-profile", session?.user?.id],
    enabled: Boolean(session?.user?.id),
    queryFn: async () => {
      const { data } = await supabase
        .from("profiles")
        .select("codigo_indicacao")
        .eq("id", session!.user.id)
        .maybeSingle();
      return data;
    },
    staleTime: 1000 * 60 * 10,
  });

  useEffect(() => {
    if (checkoutTracked.current || lines.length === 0) return;
    checkoutTracked.current = true;
    trackEvent("checkout_start", {
      valor: finalTotal,
      metadata: { itens: lines.length, unidades: lines.reduce((s, l) => s + Number(l.quantity || 0), 0) },
    });
  }, [lines.length]);

  useEffect(() => {
    if (!session?.user) return;
    getCashbackConfig().then((cfg) => setCashbackConfig(cfg));
    getSaldo(session.user.id).then((s) => setCashbackSaldo(s));
  }, [session]);

  // ── cupom de desconto ─────────────────────────────────────────────────────
  const [couponInput, setCouponInput] = useState(search.cupom ?? "");
  const bfActive = useBlackFridayActive();
  const [appliedCoupon, setAppliedCoupon] = useState<{
    codigo: string;
    tipo: string;
    valor: number;
    substitui_desconto_progressivo: boolean;
    excluir_combo_pronto: boolean;
    apenas_primeira_compra: boolean;
  } | null>(null);
  const [couponError, setCouponError] = useState("");
  const [couponLoading, setCouponLoading] = useState(false);

  const { data: availableCoupons = [] } = useQuery({
    queryKey: ["checkout-available-coupons", session?.user?.id ?? "visitante"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("cupons_disponiveis_checkout");
      if (error) throw error;
      return (Array.isArray(data) ? data : []) as AvailableCoupon[];
    },
    staleTime: 15_000,
    refetchOnMount: "always",
  });

  // aplica cupom que vier da URL automaticamente
  useEffect(() => {
    if (search.cupom) {
      applyCoupon(search.cupom, true);
    }
  }, []);

  async function applyCoupon(code: string, viaLink = false) {
    if (bfActive) { setCouponError("Cupons indisponíveis durante a Queima de Estoque."); return; }
    const c = (code || couponInput).trim().toUpperCase();
    if (!c) return;
    setCouponLoading(true);
    setCouponError("");
    try {
      const { data, error } = await supabase.rpc("validar_cupom_publico", {
        p_codigo: c,
      });

      if (error || !data) {
        setCouponError("Cupom inválido ou expirado.");
        setAppliedCoupon(null);
        return;
      }
      // Cupons ocultos só podem ser aplicados quando o cliente digita o código.
      // Outros cupons continuam aceitando links de campanhas existentes.
      if (viaLink && data.oculto) {
        setAppliedCoupon(null);
        setCouponInput("");
        return;
      }
      if (data.validade && new Date(`${data.validade}T23:59:59`) < new Date()) {
        setCouponError("Este cupom expirou.");
        setAppliedCoupon(null);
        return;
      }
      // verifica limite de usos
      if (data.max_uso !== null && data.max_uso !== undefined && data.uso >= data.max_uso) {
        setCouponError("Este cupom já atingiu o limite de usos.");
        setAppliedCoupon(null);
        return;
      }
      // verifica restrição de primeira compra
      if (data.apenas_primeira_compra) {
        const {
          data: { session: s },
        } = await supabase.auth.getSession();
        if (s?.user) {
          // usuário logado — verifica pedidos pelo user_id
          const { count } = await supabase
            .from("pedidos")
            .select("id", { count: "exact", head: true })
            .eq("user_id", s.user.id)
            .neq("status", "Cancelado");
          if ((count ?? 0) > 0) {
            setCouponError("Este cupom é exclusivo para a primeira compra.");
            setAppliedCoupon(null);
            return;
          }
        }
        // visitante não logado — não bloqueia, mas o servidor pode checar e-mail/telefone no onSubmit
      }

      setAppliedCoupon({
        codigo: data.codigo,
        tipo: data.tipo,
        valor: Number(data.valor),
        substitui_desconto_progressivo: Boolean(data.substitui_desconto_progressivo),
        excluir_combo_pronto: Boolean(data.excluir_combo_pronto),
        apenas_primeira_compra: Boolean(data.apenas_primeira_compra),
      });
      setCouponInput(data.codigo);
      setCouponError("");
    } catch {
      setCouponError("Erro ao validar cupom. Tente novamente.");
    } finally {
      setCouponLoading(false);
    }
  }

  // Enquanto o endereço não está definido, o total parcial inclui apenas produtos.
  const entregaPendenteCalculo =
    metodoEntrega === "entrega" && (!selectedCity || !selectedBairro);
  const shippingCheckout = metodoEntrega === "retirada" || entregaPendenteCalculo ? 0 : shipping;
  const subtotalEfetivoCarrinho = Math.max(0, subtotal - discount);
  const subtotalComboPronto = lines.reduce(
    (sum, line) => sum + (line.comboPronto ? Number(line.subtotal || 0) : 0),
    0,
  );
  const couponCalc = calcularRegraCupom({
    tipo: appliedCoupon?.tipo,
    valor: appliedCoupon?.valor,
    subtotalCheio: subtotal,
    subtotalEfetivo: subtotalEfetivoCarrinho,
    subtotalComboPronto,
    taxaEntrega: shippingCheckout,
    substituiDescontoProgressivo: appliedCoupon?.substitui_desconto_progressivo,
    excluirComboPronto: appliedCoupon?.excluir_combo_pronto,
  });
  const descontoProgressivoAplicado = couponCalc.descontoProgressivoAplicado;
  const couponDiscount = !bfActive && appliedCoupon ? couponCalc.descontoCupom : 0;
  const totalCheckout = couponCalc.subtotalBaseProdutos + shippingCheckout;

  // Benefício de indicação: preserva a base que já era usada antes desta campanha.
  const baseIndicacao = subtotalEfetivoCarrinho;
  const descontoIndicacao = !bfActive && indicacaoElegivel ? baseIndicacao * 0.05 : 0;
  const couponProductDiscount = !bfActive && appliedCoupon ? couponCalc.descontoCupomProdutos : 0;
  const produtosLiquidos = Math.max(
    0,
    couponCalc.subtotalBaseProdutos - descontoIndicacao - couponProductDiscount,
  );

  // Máximo de cashback utilizável: saldo válido, mínimo e até 15% dos produtos.
  const cashbackMaxDesc = cashbackConfig
    ? calcularCashbackUtilizavel(cashbackSaldo, produtosLiquidos, cashbackConfig)
    : 0;
  const cashbackDesconto = !bfActive && cashbackAtivado ? cashbackMaxDesc : 0;
  const finalTotal = Math.max(
    0,
    totalCheckout - couponDiscount - descontoIndicacao - cashbackDesconto,
  );
  const entregaResumo =
    metodoEntrega === "retirada"
      ? "Sem taxa"
      : entregaPendenteCalculo
        ? "A calcular"
        : appliedCoupon?.tipo === "Entrega Grátis"
          ? "Grátis"
          : formatBRL(shippingCheckout);
  const totalResumoLabel = entregaPendenteCalculo ? "Total parcial" : "Total";

  // ── buscar configurações de pagamento do banco ────────────────────────────
  const { data: siteSettings } = useQuery({
    queryKey: ["site-settings"],
    queryFn: async () => {
      return getPublicSiteSettings();
    },
  });

  const horariosAtendimento = Array.isArray((siteSettings as any)?.horarios_funcionamento)
    ? (siteSettings as any).horarios_funcionamento as Array<{ dia?: string; aberto?: boolean; abertura?: string; fechamento?: string }>
    : [];

  const acrescimos = (siteSettings as any)?.parametros_loja?.acrescimos;
  const adicionalPronta = Number(acrescimos?.pronta ?? 1);
  const adicionalGarfo = Number(acrescimos?.garfoEFaca ?? 1);

  // ── Datas e horários de entrega — configuráveis na aba Parâmetros do admin ──
  const entregaCfg = configEntregaParaCidade(
    (siteSettings as any)?.parametros_loja?.entrega,
    metodoEntrega === "entrega" ? selectedCity : "São Bento do Sul",
  );
  const datasEntrega = gerarDatasEntrega(entregaCfg);
  const HORARIOS_ENTREGA = horariosDisponiveisParaData(entregaCfg, dataEntrega);
  const rotaSemanalFechada = metodoEntrega === "entrega" && entregaSemanalFechadaHoje(selectedCity);
  // agendaTick força novo cálculo a cada 30 s sem alterar a configuração.
  void agendaTick;
  const minimoEntrega = Number(entregaCfg.minUnidades ?? 0);
  const faltamParaMinimoEntrega = Math.max(0, minimoEntrega - count);
  const pedidoAbaixoMinimoEntrega =
    metodoEntrega === "entrega" && minimoEntrega > 0 && faltamParaMinimoEntrega > 0;

  useEffect(() => {
    if (restoringCheckoutDraft.current) return;
    setDataEntrega("");
    setHorarioEntrega("");
  }, [selectedCity, metodoEntrega]);

  useEffect(() => {
    const usaAgendamento = metodoEntrega === "entrega" || tipoRetirada === "agendada";
    if (!usaAgendamento || !horarioEntrega) return;
    // Cada item já define uma faixa completa de aproximadamente uma hora.
    if (!HORARIOS_ENTREGA.includes(horarioEntrega)) setHorarioEntrega("");
  }, [metodoEntrega, tipoRetirada, dataEntrega, horarioEntrega, agendaTick, entregaCfg.horarios.join("|")]);

  // Há marmita personalizada no carrinho? (para o aviso de prazo)
  const temMarmitaPersonalizada = lines.some((l) => l.custom);

  const paymentMethods = enabledOrDefault(siteSettings?.payment_methods, defaultPaymentMethods);
  const cardFlags = enabledOrDefault(siteSettings?.card_flags, defaultCardFlags);
  const mealFlags = enabledOrDefault(siteSettings?.meal_flags, defaultMealFlags);

  // Transforma somente métodos conhecidos/habilitados em opções do checkout.
  // Labels desconhecidos não podem cair silenciosamente em PIX.
  const PAYMENT_OPTIONS = paymentMethods.flatMap((m) => {
    const value = PAYMENT_VALUE_MAP[m.label ?? ""];
    if (!value) return [];
    return [{
      value,
      label: m.label ?? "",
      sublabel: (m as any).hint ?? (m as any).sublabel ?? "",
      icon: m.icon ?? "",
    }];
  });

  const {
    register,
    handleSubmit,
    getValues,
    setValue,
    reset,
    watch,
    formState: { errors, isSubmitting },
  } = useForm<CheckoutForm>({
    resolver: zodResolver(checkoutSchema),
    defaultValues: {
      pagamento: "pix",
      cidade: selectedCity,
    },
  });

  const recoveryNome = watch("nome");
  const recoveryEmail = watch("email");
  const recoveryTelefone = watch("telefone");
  const recoveryCep = watch("cep");

  // O registro do pedido em andamento é separado da autorização para contato.
  // Nunca marcar consentimento de WhatsApp ou marketing com este efeito.
  useEffect(() => {
    if (!lines.length) return;
    const email = String(recoveryEmail ?? "").trim().toLowerCase();
    const nome = String(recoveryNome ?? "").trim();
    const telefone = String(recoveryTelefone ?? "").replace(/\D/g, "");
    const contato = {
      p_session_id: getAbandonedCartSessionId(),
      p_email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null,
      p_nome: nome.length >= 3 ? nome : null,
      p_telefone: telefone.length >= 10 && telefone.length <= 13 ? telefone : null,
    };
    if (!contato.p_email && !contato.p_nome && !contato.p_telefone) return;
    const signature = JSON.stringify(contato);
    if (checkoutIdentitySignatureRef.current === signature) return;
    let canceled = false;
    const timer = window.setTimeout(async () => {
      for (let attempt = 0; attempt < 2 && !canceled; attempt++) {
        const { data, error } = await supabase.rpc("capture_checkout_identity", contato);
        if (error) {
          console.warn("[Checkout] não foi possível vincular dados digitados ao carrinho:", error);
          return;
        }
        if (data) {
          checkoutIdentitySignatureRef.current = signature;
          return;
        }
        // Um snapshot do carrinho pode estar sendo salvo em paralelo.
        if (!canceled && attempt === 0) await new Promise((resolve) => window.setTimeout(resolve, 1400));
      }
    }, 1100);
    return () => { canceled = true; window.clearTimeout(timer); };
  }, [recoveryEmail, recoveryNome, recoveryTelefone, lines.length]);
  const [cepFeedback, setCepFeedback] = useState("");
  const [cepPrecisaAjuda, setCepPrecisaAjuda] = useState(false);

  // Consulta de CEP é uma ajuda de preenchimento: a cidade e o bairro
  // continuam sujeitos à tabela real de áreas atendidas/frete.
  useEffect(() => {
    const cep = String(recoveryCep ?? "").replace(/\D/g, "");
    if (cep.length !== 8) {
      setCepFeedback(cep.length ? "Digite os 8 números do CEP." : "");
      setCepPrecisaAjuda(false);
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setCepFeedback("Consultando CEP...");
      try {
        const resposta = await fetch(`https://viacep.com.br/ws/${cep}/json/`, { signal: controller.signal });
        if (!resposta.ok) throw new Error("Consulta indisponível");
        const enderecoCep = await resposta.json();
        if (enderecoCep.erro) {
          setCepFeedback("CEP não encontrado. Selecione a cidade e o bairro manualmente ou fale conosco.");
          setCepPrecisaAjuda(true);
          return;
        }
        const normalizar = (valor: string) => String(valor || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
        const cidadeCadastrada = [...new Set(taxas.map((t) => t.cidade))].find((cidade) => normalizar(cidade) === normalizar(enderecoCep.localidade));
        if (!cidadeCadastrada || (enderecoCep.uf !== "SC" && enderecoCep.uf !== "PR")) {
          // Evita reutilizar um frete de cidade anteriormente selecionada.
          setValue("cidade", "", { shouldValidate: true });
          setSelectedCity("");
          setSelectedBairro("");
          setCepFeedback("Esta cidade não consta entre nossas áreas de entrega. Consulte nossa equipe pelo WhatsApp.");
          setCepPrecisaAjuda(true);
          return;
        }
        setValue("cidade", cidadeCadastrada, { shouldValidate: true });
        setSelectedCity(cidadeCadastrada);
        const bairroCadastrado = taxas.find((taxa) => taxa.cidade === cidadeCadastrada && normalizar(taxa.bairro) === normalizar(enderecoCep.bairro));
        setSelectedBairro(bairroCadastrado?.bairro ?? "");
        if (!String(getValues("endereco") ?? "").trim() && enderecoCep.logradouro) {
          setValue("endereco", enderecoCep.logradouro, { shouldValidate: false });
        }
        if (bairroCadastrado) {
          setCepFeedback("Cidade e bairro identificados. Confira o endereço e número.");
          setCepPrecisaAjuda(false);
        } else {
          setCepFeedback("Cidade identificada. Escolha seu bairro na lista; se não aparecer, chame nossa equipe no WhatsApp.");
          setCepPrecisaAjuda(true);
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        setCepFeedback("Não foi possível consultar o CEP. Selecione cidade e bairro manualmente ou fale conosco.");
        setCepPrecisaAjuda(true);
      }
    }, 600);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [recoveryCep, taxas, getValues, setValue, setSelectedCity, setSelectedBairro]);

  useEffect(() => {
    if (PAYMENT_OPTIONS.length === 0) return;
    if (PAYMENT_OPTIONS.some((option) => option.value === selectedPayment)) return;
    const nextPayment = PAYMENT_OPTIONS[0].value;
    setSelectedPayment(nextPayment);
    setSelectedFlag("");
    setValue("pagamento", nextPayment, { shouldValidate: false });
  }, [siteSettings, selectedPayment, setValue]);

  function saveCheckoutDraft(data: CheckoutForm) {
    if (typeof window === "undefined") return;
    sessionStorage.setItem(
      CHECKOUT_DRAFT_KEY,
      JSON.stringify({
        form: data,
        selectedAddressId,
        selectedCity,
        selectedBairro,
        metodoEntrega,
        dataEntrega,
        horarioEntrega,
        selectedPayment,
        selectedFlag,
        couponInput,
        savedAt: Date.now(),
      }),
    );
  }

  function restoreCheckoutDraft() {
    if (typeof window === "undefined") return false;
    try {
      const raw = sessionStorage.getItem(CHECKOUT_DRAFT_KEY);
      if (!raw) return false;
      const draft = JSON.parse(raw);
      // Rascunho de checkout só precisa sobreviver ao fluxo de login, não indefinidamente.
      if (!draft?.savedAt || Date.now() - Number(draft.savedAt) > 60 * 60 * 1000) {
        sessionStorage.removeItem(CHECKOUT_DRAFT_KEY);
        return false;
      }

      restoringCheckoutDraft.current = true;
      checkoutDraftRestored.current = true;
      reset({ pagamento: "pix", ...(draft.form || {}) });
      if (typeof draft.selectedAddressId === "string") setSelectedAddressId(draft.selectedAddressId);
      if (draft.selectedCity != null) setSelectedCity(draft.selectedCity);
      if (draft.selectedBairro != null) setSelectedBairro(draft.selectedBairro);
      if (draft.metodoEntrega === "entrega" || draft.metodoEntrega === "retirada") {
        setMetodoEntrega(draft.metodoEntrega);
      }
      if (draft.dataEntrega) setDataEntrega(draft.dataEntrega);
      if (draft.horarioEntrega) setHorarioEntrega(draft.horarioEntrega);
      if (draft.selectedPayment) setSelectedPayment(draft.selectedPayment);
      if (draft.selectedFlag != null) setSelectedFlag(draft.selectedFlag);
      if (draft.couponInput) {
        setCouponInput(draft.couponInput);
        void applyCoupon(draft.couponInput);
      }
      window.setTimeout(() => {
        restoringCheckoutDraft.current = false;
      }, 250);
      return true;
    } catch {
      sessionStorage.removeItem(CHECKOUT_DRAFT_KEY);
      restoringCheckoutDraft.current = false;
      return false;
    }
  }

  useEffect(() => {
    restoreCheckoutDraft();
  }, []);

  // ── buscar sessão e dados do usuário ──────────────────────────────────────
  useEffect(() => {
    supabase.auth.getSession().then(async ({ data: { session: s } }) => {
      if (!s) {
        // Pré-cadastro capturado pelo pop-up. Não cria conta e não sobrescreve
        // dados já digitados ou restaurados no rascunho do checkout.
        const preCadastro = lerLeadPreCadastro();
        if (preCadastro) {
          if (!String(getValues("nome") ?? "").trim()) {
            setValue("nome", preCadastro.nome, { shouldValidate: false });
          }
          if (!String(getValues("telefone") ?? "").trim()) {
            setValue("telefone", preCadastro.telefone, { shouldValidate: false });
          }
        } else if (!String(getValues("telefone") ?? "").trim()) {
          // Pré-cadastro de WhatsApp opcional, sem nome ou conta.
          const telefoneDoCarrinho = lerTelefonePreCadastroWhatsApp();
          if (telefoneDoCarrinho) {
            setValue("telefone", telefoneDoCarrinho, { shouldValidate: false });
          }
        }
        return;
      }
      setSession(s);

      // preenche email imediatamente do auth
      setValue("email", s.user.email ?? "", { shouldValidate: false });

      // busca perfil (nome, telefone)
      const { data: profile } = await supabase
        .from("profiles")
        .select("nome, telefone, indicado_por, indicado_por_em")
        .eq("id", s.user.id)
        .single();

      if (profile) {
        if (profile.nome) setValue("nome", profile.nome, { shouldValidate: false });
        if (profile.telefone) setValue("telefone", profile.telefone, { shouldValidate: false });
        // Complementa o vínculo do lead quando a conta exigiu confirmação de e-mail.
        // O usuário precisa estar logado; o banco ainda confere sessão + telefone.
        void vincularLeadPreCadastroAutenticado();

        if (profile.indicado_por && profile.indicado_por_em) {
          const capturadoEm = new Date(profile.indicado_por_em).getTime();
          const dentroDoPrazo =
            Date.now() >= capturadoEm &&
            Date.now() - capturadoEm <= 30 * 24 * 60 * 60 * 1000;
          if (dentroDoPrazo) {
            const { count } = await supabase
              .from("pedidos")
              .select("id", { count: "exact", head: true })
              .eq("user_id", s.user.id)
              .not("status", "in", '("cancelado","Cancelado")');
            setIndicacaoElegivel((count ?? 0) === 0);
          }
        }
      }

      // busca endereços salvos
      const { data: addrs } = await supabase
        .from("user_addresses")
        .select("*")
        .eq("user_id", s.user.id)
        .order("is_default", { ascending: false });

      if (addrs && addrs.length > 0) {
        setAddresses(addrs);
        // Só aplica automaticamente o endereço padrão quando o cliente ainda
        // não trouxe uma cidade da Home e não há rascunho restaurado do checkout.
        if (!checkoutDraftRestored.current && !selectedCity && !selectedBairro) {
          const defaultAddr = addrs.find((a) => a.is_default) ?? addrs[0];
          applyAddress(defaultAddr);
          setSelectedAddressId(defaultAddr.id);
        }
      }
    });
  }, []);

  function applyAddress(addr: any) {
    setMetodoEntrega("entrega");
    if (!/[0-9]/.test(addr.numero ?? "") || !addr.referencia?.trim()) {
      toast.info("Complete o número e o ponto de referência abaixo para atualizar o endereço salvo.");
    }
    if (addr.cidade) {
      setValue("cidade", addr.cidade, { shouldValidate: false });
      setSelectedCity(addr.cidade);
    }
    if (addr.bairro) setSelectedBairro(addr.bairro);
    if (addr.rua) setValue("endereco", addr.rua, { shouldValidate: false });
    setValue("numero", addr.numero ?? "", { shouldValidate: false });
    setValue("referencia", addr.referencia ?? addr.ponto_referencia ?? "", { shouldValidate: false });
    setValue("complemento", addr.complemento ?? "", { shouldValidate: false });
    setValue("cep", addr.cep ?? "", { shouldValidate: false });
  }

  function handleAddressSelect(id: string) {
    setSelectedAddressId(id);
    if (!id) return;
    const addr = addresses.find((a) => a.id === id);
    if (addr) applyAddress(addr);
  }

  function handlePaymentSelect(value: PaymentValue) {
    setSelectedPayment(value);
    setSelectedFlag(""); // limpa bandeira ao trocar método
    setValue("pagamento", value, { shouldValidate: true });
  }

  const sugestoesParaTroca = useMemo(() => {
    if (!itemSemEstoque) return [];
    const categoriaAtual = itemSemEstoque.line.product?.categorias?.nome ?? itemSemEstoque.line.product?.categoria;
    return (catalogoAtual as any[])
      .filter((product) => product.id !== itemSemEstoque.line.productId)
      .filter((product) => !product.tipo_produto || product.tipo_produto === "marmita")
      .filter((product) => {
        const categoria = product.categorias?.nome ?? product.categoria;
        return !categoriaAtual || categoria === categoriaAtual;
      })
      .filter((product) => {
        const saldo = estoqueDaLinha(product, itemSemEstoque.line.weight);
        return saldo === null || saldo > 0;
      })
      .slice(0, 8);
  }, [catalogoAtual, itemSemEstoque]);

  function conferirEstoqueAtual() {
    // A atualização remota serve para manter a tela atual, mas não pode segurar
    // a finalização. A checagem usa o catálogo já carregado e abre a troca apenas
    // se ele já indicar falta de saldo.
    void atualizarCatalogo().catch(() => undefined);
    const produtos = catalogoAtual as any[];
    const demandaPorProduto = new Map<string, number>();
    const indisponivel = lines.find((line) => {
      if (line.custom || line.comboPronto) return false;
      const produto = produtos.find((item) => item.id === line.productId);
      const saldo = estoqueDaLinha(produto, line.weight);
      const chave = `${line.productId}:${line.weight ?? ""}`;
      const demanda = (demandaPorProduto.get(chave) ?? 0) + line.quantity;
      demandaPorProduto.set(chave, demanda);
      return saldo !== null && demanda > saldo;
    });
    if (!indisponivel) return false;
    setItemSemEstoque({
      line: indisponivel,
      product: produtos.find((item) => item.id === indisponivel.productId) ?? indisponivel.product,
    });
    return true;
  }

  const onSubmit = async (data: CheckoutForm) => {
    if (conferirEstoqueAtual()) return;
    // Exige login antes de finalizar — leva para a página de login/registro,
    // que volta ao checkout depois de autenticar.
    // A sessão pode ter acabado de ser gravada pelo login. Confirma uma vez
    // antes de mandar a cliente de volta ao acesso e criar um ciclo de telas.
    let sessaoDoPedido = session;
    if (!sessaoDoPedido) {
      const { data: authData } = await supabase.auth.getSession();
      sessaoDoPedido = authData.session;
      if (sessaoDoPedido) {
        setSession(sessaoDoPedido);
      } else {
        saveCheckoutDraft(data);
        void trackEvent("checkout_auth_required", {
          valor: finalTotal,
          metadata: {
            itens: lines.length,
            unidades: lines.reduce((s, l) => s + Number(l.quantity || 0), 0),
            retorno: "/checkout",
          },
        });
        navigate({ to: "/auth", search: { redirect: "/checkout", mode: "login" } as any });
        return;
      }
    }

    if (metodoEntrega === "entrega") {
      if (!data.cidade || !selectedBairro || !data.endereco?.trim()) {
        toast.error("Informe cidade, bairro e rua para entrega.");
        return;
      }
    }

    if (metodoEntrega === "entrega" && (!/[0-9]/.test(data.numero ?? "") || !data.referencia?.trim())) {
      toast.error("Informe o número e o ponto de referência da entrega.");
      return;
    }

    if (pedidoAbaixoMinimoEntrega) {
      toast.error(`Para ${selectedCity}, o pedido mínimo é de ${minimoEntrega} unidades. Faltam ${faltamParaMinimoEntrega}.`);
      return;
    }

    const retiradaAgendada = metodoEntrega === "retirada" && tipoRetirada === "agendada";
    if (metodoEntrega === "entrega" || retiradaAgendada) {
      if (!dataEntrega) {
        toast.error(metodoEntrega === "entrega" ? "Escolha a data de entrega." : "Escolha a data para retirada.");
        return;
      }
      if (!horarioEntrega || !HORARIOS_ENTREGA.includes(horarioEntrega)) {
        toast.error(metodoEntrega === "entrega" ? "Escolha uma faixa de entrega disponível." : "Escolha um horário de retirada disponível.");
        return;
      }
    }

    if (selectedPayment === "cartao" && !selectedFlag) {
      toast.error("Selecione a bandeira do cartão.");
      return;
    }
    if (selectedPayment === "alimentacao" && !selectedFlag) {
      toast.error("Selecione o cartão de benefício.");
      return;
    }

    if (selectedPayment === "dinheiro" && data.troco) {
      const valorTroco = Number(String(data.troco).replace(",", "."));
      if (!Number.isFinite(valorTroco) || valorTroco < finalTotal) {
        toast.error(`O valor para troco precisa ser de pelo menos ${formatBRL(finalTotal)}.`);
        return;
      }
    }


    if (lines.some((l) => l.custom && l.quantity < 3)) {
      toast.error("Cada marmita personalizada precisa de no mínimo 3 unidades.");
      return;
    }

    try {
      // A validação do cupom (validade, limite de usos, primeira compra) e o
      // incremento de uso agora são feitos no servidor, dentro de createOrder —
      // de forma confiável e à prova de manipulação pelo cliente.

      const retiradaAgendada = metodoEntrega === "retirada" && tipoRetirada === "agendada";
      const dataPedido = retiradaAgendada
        ? dataEntrega
        : metodoEntrega === "retirada"
          ? new Date().toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })
          : dataEntrega;
      const faixaPedido = retiradaAgendada
        ? `Retirada agendada: ${horarioEntrega}`
        : metodoEntrega === "retirada"
          ? TEXTO_RETIRADA
          : horarioEntrega;

      // Marca a tentativa separadamente da compra concluída. Assim o painel
      // passa a mostrar se a pessoa parou no acesso, na confirmação ou em um erro.
      void trackEvent("checkout_submit", {
        valor: finalTotal,
        metadata: {
          itens: lines.length,
          unidades: lines.reduce((s, l) => s + Number(l.quantity || 0), 0),
          entrega: metodoEntrega,
          pagamento: data.pagamento,
        },
      });

      // cria o pedido real no banco
      const order = await createOrderFn({
        data: {
          nome: data.nome,
          email: data.email,
          telefone: data.telefone,
          metodoEntrega,
          horarioEntrega: `${dataPedido} • ${faixaPedido}`,
          dataProgramada: dataPedido,
          faixaHorario: faixaPedido,
          cidade: metodoEntrega === "entrega" ? data.cidade : undefined,
          bairro: metodoEntrega === "entrega" ? selectedBairro : undefined,
          endereco: metodoEntrega === "entrega" ? data.endereco : undefined,
          savedAddressId: metodoEntrega === "entrega" && selectedAddressId ? selectedAddressId : undefined,
          numero: metodoEntrega === "entrega" ? data.numero : undefined,
           referencia: metodoEntrega === "entrega" ? data.referencia : undefined,
          complemento: metodoEntrega === "entrega" ? data.complemento : undefined,
          cep: metodoEntrega === "entrega" ? data.cep : undefined,
          pagamento: data.pagamento,
          observacoes: data.observacoes,
          valorTotal: finalTotal,
          taxaEntrega: shippingCheckout,
          desconto: descontoProgressivoAplicado + couponDiscount,
          cupom: bfActive ? undefined : appliedCoupon?.codigo,
          troco: data.troco,
          tipoCartao: selectedFlag || undefined,
          userId: sessaoDoPedido.user.id,
          accessToken: sessaoDoPedido.access_token,
          cashbackUsado: cashbackDesconto,
          items: sortOrderItems(lines).map((l) => ({
            productId: l.custom ? null : (l.comboPronto?.comboId ?? l.product.id),
            quantity: l.quantity,
            weight: l.weight,
            price: l.subtotal / l.quantity,
            opcoes: l.opcoes,
            comboPronto: l.comboPronto
              ? {
                  totalUnits: l.comboPronto.totalUnits,
                  sabores: l.comboPronto.sabores,
                }
              : undefined,
            custom: l.custom
              ? {
                  label: l.custom.label,
                  tamanhoSigla: l.custom.tamanhoSigla,
                  pesoTotal: l.custom.pesoTotal,
                  itens: l.custom.itens,
                }
              : undefined,
          })),
        },
      });

      setOrderId(order.id);
      const valorConfirmado = Number(order.valor_total ?? finalTotal);
      trackEvent("purchase", {
        pedidoId: order.id,
        valor: valorConfirmado,
        metadata: {
          itens: lines.length,
          pagamento: data.pagamento,
          entrega: metodoEntrega,
          cidade: metodoEntrega === "entrega" ? data.cidade : "retirada",
        },
      });

      if (typeof window !== "undefined") {
        sessionStorage.removeItem(CHECKOUT_DRAFT_KEY);
      }
      // Guarda a sessão da compra antes de limpar. A próxima compra usará uma
      // sessão nova, evitando transformar o histórico do mesmo navegador em
      // carrinhos duplicados.
      const abandonedSessionId = getAbandonedCartSessionId();
      clear();
      resetAbandonedCartSessionId();

      // A confirmação não pode depender de rotinas auxiliares. Em especial, uma
      // lentidão ao atualizar o carrinho abandonado não deve deixar o cliente com
      // o pedido salvo, mas sem tela de sucesso e com o carrinho ainda preenchido.
      // Essa atualização é feita em segundo plano e é segura de repetir.
      void (async () => {
        try {
          if (!abandonedSessionId) return;

          const { error } = await supabase.rpc("update_abandoned_cart_state", {
            p_session_id: abandonedSessionId,
            p_status: "convertido",
          });
          if (error) throw error;
          localStorage.removeItem("saborosamente.abandon_coupon");
        } catch (err) {
          console.warn("[Checkout] não foi possível marcar carrinho como convertido:", err);
        }
      })();

      // Notifica o cliente de que o pedido foi recebido.
      // As instruções de PIX/Mercado Pago são enviadas manualmente via WhatsApp;
      // o site não gera QR Code, código PIX ou link de pagamento automaticamente.
      try {
        fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/whatsapp-notify`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            apikey: import.meta.env.VITE_SUPABASE_ANON_KEY,
            Authorization: `Bearer ${sessaoDoPedido.access_token}`,
          },
          body: JSON.stringify({
            pedido_id: order.id,
            status_novo: "novo_pedido",
            valor_total: valorConfirmado,
          }),
        });
      } catch (_) {
        /* falha ao notificar não deve bloquear a finalização do pedido */
      }

      // O uso do cashback é debitado no servidor junto à criação do pedido.

      toast.success("Pedido registrado!", {
        description: `Protocolo #${order.id.slice(0, 8).toUpperCase()}`,
      });
    } catch (error: any) {
      if (recoverFromStaleServerFunction(error)) return;
      console.error("[checkout] falha ao registrar pedido", error);
      void trackEvent("checkout_submit_error", {
        valor: finalTotal,
        metadata: {
          // Limita o texto e não envia os dados pessoais preenchidos no checkout.
          motivo: String(error?.message ?? "erro_desconhecido").slice(0, 160),
          entrega: metodoEntrega,
          pagamento: data.pagamento,
        },
      });
      toast.error("Não foi possível registrar o pedido: " + (error?.message ?? "Tente novamente."));
    }
  };

  // ── tela de confirmação ──────────────────────────────────────────────────────
  if (orderId) {
    return (
      <section className="mx-auto max-w-xl px-4 py-24 text-center">
        <CheckCircle2 className="mx-auto size-14 text-primary" aria-hidden="true" />
        <h1 className="mt-6 text-3xl font-semibold">Pedido recebido!</h1>
        <p className="mt-3 text-base text-muted-foreground">
          Protocolo{" "}
          <strong className="text-foreground">#{orderId.slice(0, 8).toUpperCase()}</strong>. Em
          breve entraremos em contato para confirmar.
        </p>

        {/* Acompanhar pedido pelo WhatsApp */}
        {(() => {
          const protocolo = orderId.slice(0, 8).toUpperCase();
          const whatsapp =
            (siteSettings as any)?.contato_whatsapp ||
            (siteSettings as any)?.footer_whatsapp ||
            "5547991607757";
          const msg = `Olá! Quero acompanhar meu pedido nº #${protocolo}`;
          const waUrl = `https://wa.me/${String(whatsapp).replace(/\D/g, "")}?text=${encodeURIComponent(msg)}`;
          return (
            <a
              href={waUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-6 inline-flex items-center justify-center gap-2 rounded-full bg-[#25D366] px-6 py-3 text-base font-semibold text-white shadow-lg transition-all hover:scale-[1.02] hover:bg-[#1ebe5b]"
            >
              <MessageCircle className="size-5" aria-hidden="true" />
              Acompanhar pedido no WhatsApp
            </a>
          );
        })()}

        <div className="mt-6 rounded-2xl border border-[#d9e6d2] bg-[#f4f8f1] p-4 text-left text-base text-[#315440]">
          <strong>Agora é com a gente.</strong>
          <p className="mt-1 text-base leading-relaxed text-[#5b7064]">
            Para acompanhar seu pedido, clique no botão “Acompanhar pedido no WhatsApp” acima. Por lá você poderá consultar as próximas atualizações. A avaliação será solicitada somente depois da entrega.
          </p>
        </div>

        <div className="mt-5">
              <div className="w-full rounded-[1.5rem] border border-[#dce7d5] bg-white p-5 shadow-sm">
                <img
                  src="/logo-saborosamente-oficial.png"
                  alt="SaborosaMente"
                  className="h-7 w-auto max-w-[180px] object-contain object-left"
                />
                <p className="mt-3 text-base font-semibold text-[#087443]">@saborosamente.sbs</p>
                <h4 className="mt-2 text-base font-semibold leading-tight text-[#173a2d]">
                  Mostre sua SaborosaMente
                </h4>
                <p className="mt-1.5 text-base leading-relaxed text-[#587064]">
                  Quando receber seu pedido, tire uma foto, marque a gente no Instagram e
                  <strong className="text-[#315440]"> concorra a um mimo</strong>.
                </p>
                <a
                  href="https://www.instagram.com/saborosamente.sbs/"
                  target="_blank"
                  rel="noreferrer"
                  className="mt-4 inline-flex items-center rounded-full bg-[#087443] px-4 py-2.5 text-base font-semibold text-white shadow-sm transition hover:-translate-y-0.5 hover:bg-[#075f3e]"
                >
                  Quero participar
                </a>
              </div>
            </div>
        {referralProfile?.codigo_indicacao && (
          <div className="mt-4 rounded-2xl border border-[#e3dfaf] bg-[#fffbea] p-5 text-left">
            <div className="flex items-start gap-3">
              <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-[#f5d94a]">
                <Gift className="size-5 text-[#315440]" />
              </div>
              <div>
                <p className="font-semibold text-[#315440]">Gostou da praticidade? Indique um amigo.</p>
                <p className="mt-1 text-base leading-relaxed text-[#66715f]">
                  Seu amigo ganha 5% na primeira compra e você recebe R$ 5 de cashback depois que o pedido dele for entregue.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Link
                    to="/indicar"
                    className="rounded-full bg-[#086e45] px-4 py-2 text-base font-semibold text-white"
                  >
                    Ver meu link
                  </Link>
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(
                      `Conheça a SaborosaMente! Use meu link e ganhe 5% na sua primeira compra: https://www.saborosamente.com/?ref=${referralProfile.codigo_indicacao}`,
                    )}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="rounded-full border border-[#086e45] px-4 py-2 text-base font-semibold text-[#086e45]"
                  >
                    Compartilhar no WhatsApp
                  </a>
                </div>
              </div>
            </div>
          </div>
        )}

        <Link
          to="/"
          className="mt-8 inline-flex rounded-full bg-primary px-7 py-3 text-base font-semibold text-primary-foreground"
        >
          Continuar comprando
        </Link>
      </section>
    );
  }

  // ── carrinho vazio ───────────────────────────────────────────────────────────
  if (lines.length === 0) {
    return (
      <section className="mx-auto max-w-xl px-4 py-24 text-center">
        <h1 className="text-3xl font-semibold">Checkout</h1>
        <p className="mt-3 text-base text-muted-foreground">
          Você ainda não escolheu nenhuma marmita.
        </p>
        <button
          type="button"
          onClick={() => navigate({ to: "/" })}
          className="mt-8 inline-flex rounded-full bg-primary px-7 py-3 text-base font-semibold text-primary-foreground"
        >
          Ver catálogo
        </button>
      </section>
    );
  }

  // ── formulário principal ─────────────────────────────────────────────────────
  return (
    <>
    <section className="mx-auto max-w-6xl px-3 py-4 sm:px-4 md:py-8">
      <Link
        to="/"
        hash="cardapio"
        className="mb-4 inline-flex text-base font-semibold text-[#087443] underline decoration-[#91b93a] decoration-2 underline-offset-4"
      >
        ← Voltar ao cardápio
      </Link>
      <h1 className="text-2xl font-semibold text-[#075d3a] sm:text-3xl">Finalizar pedido</h1>

      <details className="mt-4 overflow-hidden rounded-2xl border border-[#dce7d5] bg-white shadow-sm lg:hidden">
        <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3">
          <div>
            <p className="text-base font-semibold text-[#315440]">Resumo do pedido</p>
            <p className="text-base text-muted-foreground">{count} {count === 1 ? "item" : "itens"} no pedido</p>
          </div>
          <div className="flex items-center gap-2">
            <strong className="text-base text-primary">{formatBRL(finalTotal)}</strong>
            <ChevronDown className="size-4 text-primary" />
          </div>
        </summary>
        <div className="border-t border-border px-4 py-3">
          <ul className="space-y-2 text-base">
            {sortOrderItems(lines).map(({ product, quantity, weight, opcoes, subtotal: lineTotal }) => (
              <li
                key={`${product.id}|${weight ?? ""}|${opcoes?.consumo ?? ""}|${opcoes?.garfoEFaca ? "gf" : ""}`}
                className="flex justify-between gap-3"
              >
                <span className="min-w-0 text-muted-foreground">
                  {quantity}× {product.nome}
                  {weight && (
                    <span className="mt-0.5 block text-base font-medium text-[#315440]">
                      {weight}
                    </span>
                  )}
                </span>
                <span className="shrink-0 font-semibold">{formatBRL(lineTotal)} <BlackFridayBadge tipo={String(product.tipo_produto ?? "")} weight={weight || product.peso} /></span>
              </li>
            ))}
          </ul>
          <dl className="mt-3 space-y-2 border-t border-border pt-3 text-base">
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Subtotal</dt>
              <dd>{formatBRL(subtotal)}</dd>
            </div>
            {descontoProgressivoAplicado > 0 && (
              <div className="flex justify-between text-[#087443]">
                <dt className="font-semibold">Preço por quantidade</dt>
                <dd>− {formatBRL(descontoProgressivoAplicado)}</dd>
              </div>
            )}
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Entrega</dt>
              <dd className={cn(!entregaPendenteCalculo && entregaResumo === "Grátis" && "font-semibold text-green-600")}>
                {entregaResumo}
              </dd>
            </div>
            {(couponDiscount + descontoIndicacao + cashbackDesconto) > 0 && (
              <div className="flex justify-between text-green-600">
                <dt>Descontos</dt>
                <dd>− {formatBRL(couponDiscount + descontoIndicacao + cashbackDesconto)}</dd>
              </div>
            )}
            <div className="flex justify-between border-t border-border pt-2 text-base">
              <dt className="font-semibold">{totalResumoLabel}</dt>
              <dd className="font-semibold text-primary">{formatBRL(finalTotal)}</dd>
            </div>
          </dl>
        </div>
      </details>

      <div className="mt-4 grid gap-5 lg:grid-cols-[1.6fr_1fr] lg:gap-8">
        <form
          onSubmit={handleSubmit(onSubmit)}
          noValidate
          className="space-y-4 rounded-2xl border border-border bg-card p-4 shadow-soft sm:space-y-6 sm:rounded-3xl sm:p-6"
        >
          {/* ── dados pessoais ─────────────────────────────────────────────── */}
          <fieldset className="space-y-4">
            <legend className="text-base font-semibold text-foreground">
              1. Seus dados
            </legend>
            <div>
              <label htmlFor="nome" className="text-base font-medium">
                Nome completo
              </label>
              <input id="nome" autoComplete="name" required className={fieldClass} {...register("nome")} />
              {errors.nome && (
                <p className="mt-1 text-base text-destructive">{errors.nome.message}</p>
              )}
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="email" className="text-base font-medium">
                  E-mail
                </label>
                <input id="email" type="email" autoComplete="email" required className={fieldClass} {...register("email")} />
                {errors.email && (
                  <p className="mt-1 text-base text-destructive">{errors.email.message}</p>
                )}
              </div>
              <div>
                <label htmlFor="telefone" className="text-base font-medium">
                  Telefone / WhatsApp
                </label>
                <input id="telefone" type="tel" inputMode="tel" autoComplete="tel" required className={fieldClass} {...register("telefone")} />
                {errors.telefone && (
                  <p className="mt-1 text-base text-destructive">{errors.telefone.message}</p>
                )}
              </div>
            </div>

          </fieldset>

          {/* ── entrega ────────────────────────────────────────────────────── */}
          <fieldset className="space-y-4">
            <legend className="text-base font-semibold text-foreground">
              Entrega ou retirada
            </legend>

            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setMetodoEntrega("entrega")}
                className={cn(
                  "rounded-2xl border px-4 py-3 text-base font-semibold transition-colors",
                  metodoEntrega === "entrega"
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background hover:border-primary",
                )}
              >
                Entrega
              </button>
              <button
                type="button"
                onClick={() => {
                  setMetodoEntrega("retirada");
                  setSelectedBairro("");
                }}
                className={cn(
                  "rounded-2xl border px-4 py-3 text-base font-semibold transition-colors",
                  metodoEntrega === "retirada"
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-border bg-background hover:border-primary",
                )}
              >
                Retirada na loja
              </button>
            </div>

            {metodoEntrega === "retirada" && (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => {
                      setTipoRetirada("agora");
                      setDataEntrega("");
                      setHorarioEntrega("");
                    }}
                    className={cn(
                      "rounded-2xl border p-4 text-left transition-colors",
                      tipoRetirada === "agora"
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-background hover:border-primary",
                    )}
                  >
                    <span className="block text-base font-semibold">Retirar agora</span>
                    <span className={cn("mt-1 block text-sm", tipoRetirada === "agora" ? "text-primary-foreground/85" : "text-muted-foreground")}>
                      Pedido separado em até 20 minutos.
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setTipoRetirada("agendada")}
                    className={cn(
                      "rounded-2xl border p-4 text-left transition-colors",
                      tipoRetirada === "agendada"
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-background hover:border-primary",
                    )}
                  >
                    <span className="block text-base font-semibold">Escolher horário</span>
                    <span className={cn("mt-1 block text-sm", tipoRetirada === "agendada" ? "text-primary-foreground/85" : "text-muted-foreground")}>
                      Agende a data e o horário de retirada.
                    </span>
                  </button>
                </div>

                {tipoRetirada === "agora" ? (
                  <div className="rounded-2xl border border-primary/20 bg-primary/5 p-4 text-base leading-relaxed text-foreground">
                    <div className="flex items-start gap-2">
                      <Clock size={20} className="mt-0.5 shrink-0 text-[#086e45]" />
                      <p>
                        Seu pedido será separado em até <strong>20 minutos</strong> e estará pronto para retirada.
                        <button
                          type="button"
                          onClick={() => setHorariosModalOpen(true)}
                          className="mt-2 block font-bold text-[#075d3a] underline underline-offset-4 hover:text-primary focus-visible:outline focus-visible:outline-2"
                        >
                          Horário de funcionamento
                        </button>
                      </p>
                    </div>
                  </div>
                ) : (
                  <div className="grid gap-4 sm:grid-cols-2">
                    <div>
                      <label htmlFor="dataRetirada" className="text-base font-medium">Data para retirada</label>
                      <select
                        id="dataRetirada"
                        className={fieldClass}
                        value={dataEntrega}
                        onChange={(e) => { setDataEntrega(e.target.value); setHorarioEntrega(""); }}
                      >
                        <option value="">Selecione uma data</option>
                        {datasEntrega.map((d) => (
                          <option key={d.valor} value={d.valor}>{d.label}</option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label htmlFor="horarioRetirada" className="text-base font-medium">Horário para retirada</label>
                      <select
                        id="horarioRetirada"
                        className={fieldClass}
                        value={horarioEntrega}
                        onChange={(e) => setHorarioEntrega(e.target.value)}
                        disabled={!dataEntrega || HORARIOS_ENTREGA.length === 0}
                      >
                        <option value="">Selecione um horário</option>
                        {HORARIOS_ENTREGA.map((faixa) => (
                          <option key={faixa} value={faixa}>{faixa}</option>
                        ))}
                      </select>
                      <p className="mt-1.5 text-xs text-muted-foreground">Seu pedido ficará separado para o horário escolhido.</p>
                      {dataEntrega && HORARIOS_ENTREGA.length === 0 && (
                        <p className="mt-1.5 text-sm font-medium text-amber-700">Os horários desta data já encerraram. Escolha outra data.</p>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}

            {metodoEntrega === "entrega" && (
              <>
            {/* seletor de endereços salvos — só aparece quando logado */}
            {addresses.length > 0 && (
              <div>
                <label className="text-base font-medium flex items-center gap-1.5">
                  <MapPin size={14} className="text-primary" />
                  Meus endereços salvos
                </label>
                <div className="relative mt-1.5">
                  <select
                    className={cn(fieldClass, "pr-8 mt-0")}
                    value={selectedAddressId}
                    onChange={(e) => handleAddressSelect(e.target.value)}
                  >
                    <option value="">Selecione um endereço salvo...</option>
                    {addresses.map((addr) => (
                      <option key={addr.id} value={addr.id}>
                        {addr.label ? `${addr.label} — ` : ""}
                        {addr.rua}, {addr.numero} — {addr.bairro}, {addr.cidade}
                        {addr.is_default ? " ★" : ""}
                      </option>
                    ))}
                  </select>
                  <ChevronDown
                    size={14}
                    className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground"
                  />
                </div>
              </div>
            )}

            <div>
              <label htmlFor="cidade" className="text-base font-medium">
                Cidade
              </label>
              <select
                id="cidade"
                className={fieldClass}
                {...register("cidade")}
                onChange={(e) => {
                  setValue("cidade", e.target.value);
                  setSelectedCity(e.target.value);
                  setSelectedBairro("");
                  setSelectedAddressId("");
                }}
              >
                <option value="">Selecione...</option>
                {[...new Set(taxas.map((t) => t.cidade))].sort().map((city) => (
                  <option key={city} value={city}>
                    {city}
                  </option>
                ))}
              </select>
              {errors.cidade && (
                <p className="mt-1 text-base text-destructive">{errors.cidade.message}</p>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label htmlFor="bairro" className="text-base font-medium">
                  Bairro
                </label>
                <select
                  id="bairro"
                  className={cn(fieldClass, !selectedCity && "opacity-50")}
                  disabled={!selectedCity}
                  value={selectedBairro}
                  onChange={(e) => {
                    setSelectedBairro(e.target.value);
                    setSelectedAddressId("");
                  }}
                >
                  <option value="">Selecione...</option>
                  {taxas
                    .filter((t) => t.cidade === selectedCity)
                    .sort((a, b) => a.bairro.localeCompare(b.bairro))
                    .map((t) => (
                      <option key={t.id} value={t.bairro}>
                        {t.bairro}
                      </option>
                    ))}
                </select>
                <p className="mt-2 text-sm text-muted-foreground">
                  Não encontrou seu bairro? Verifique a cidade selecionada ou{" "}
                  <a
                    className="font-semibold text-primary underline underline-offset-2"
                    target="_blank"
                    rel="noopener noreferrer"
                    href={`https://wa.me/${String((siteSettings as any)?.contato_whatsapp || (siteSettings as any)?.footer_whatsapp || "5547991607757").replace(/\D/g, "")}?text=${encodeURIComponent(`Olá! Não encontrei meu bairro na lista de entrega da SaborosaMente. Cidade: ${selectedCity || "não selecionada"}. CEP: ${String(recoveryCep ?? "")}. Poderiam me ajudar?`)}`}
                  >fale conosco pelo WhatsApp</a>.
                </p>
              </div>
              <div>
                <label htmlFor="cep" className="text-base font-medium">
                  CEP (opcional)
                </label>
                <input
                  id="cep"
                  placeholder="00000-000"
                  className={fieldClass}
                  {...register("cep")}
                  inputMode="numeric"
                  maxLength={9}
                  autoComplete="postal-code"
                />
                {errors.cep && <p className="mt-2 text-sm text-destructive">{errors.cep.message}</p>}
                {cepFeedback && <p className="mt-2 text-sm text-muted-foreground" role="status">{cepFeedback}</p>}
                {cepPrecisaAjuda && (
                  <a
                    className="mt-2 inline-flex items-center gap-2 text-sm font-semibold text-primary underline underline-offset-2"
                    href={`https://wa.me/${String((siteSettings as any)?.contato_whatsapp || (siteSettings as any)?.footer_whatsapp || "5547991607757").replace(/\D/g, "")}?text=${encodeURIComponent(`Olá! Preciso de ajuda com a entrega. Meu CEP é ${String(recoveryCep ?? "")}.`)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <MessageCircle className="h-4 w-4" /> Pedir ajuda com meu CEP no WhatsApp
                  </a>
                )}
              </div>
            </div>

            {entregaPendenteCalculo && (
              <div className="rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-base font-semibold text-amber-800">
                Selecione a cidade e o bairro para calcular a taxa de entrega antes de confirmar.
              </div>
            )}

            <div>
              <label htmlFor="endereco" className="text-base font-medium">
                Rua *
              </label>
              <input id="endereco" className={fieldClass} placeholder="Nome da rua" {...register("endereco")} />
              {errors.endereco && (
                <p className="mt-1 text-base text-destructive">{errors.endereco.message}</p>
              )}
            </div>
            <div>
              <label htmlFor="numero" className="text-base font-medium">Número *</label>
              <input id="numero" className={fieldClass} placeholder="Ex.: 123 ou 123A" required {...register("numero")} />
              {errors.numero && <p className="mt-1 text-base text-destructive">{errors.numero.message}</p>}
            </div>
            <div>
              <label htmlFor="referencia" className="text-base font-medium">Ponto de referência *</label>
              <input id="referencia" className={fieldClass} placeholder="Ex.: Casa com portão preto, ao lado da farmácia" required {...register("referencia")} />
              {errors.referencia && <p className="mt-1 text-base text-destructive">{errors.referencia.message}</p>}
            </div>
            <div>
              <label htmlFor="complemento" className="text-base font-medium">
                Complemento (opcional)
              </label>
              <input id="complemento" className={fieldClass} {...register("complemento")} />
            </div>


              </>
            )}

            {/* Aviso de prazo — marmitas personalizadas */}
            {temMarmitaPersonalizada && (
              <div className="mb-3 flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-base text-amber-800">
                <span className="text-base leading-none">⏳</span>
                <span>
                  As <strong>marmitas personalizadas</strong> são preparadas após a compra e entregues <strong>na próxima semana</strong>. Os demais itens seguem a data e o horário escolhidos.
                </span>
              </div>
            )}

            {metodoEntrega === "entrega" && entregaCfg.descricao && (
              <div className="rounded-2xl border border-[#086e45]/20 bg-[#086e45]/5 px-4 py-3 text-base text-[#086e45]">
                {entregaCfg.descricao}
              </div>
            )}

            {pedidoAbaixoMinimoEntrega && (
              <div className="rounded-2xl border border-amber-300 bg-amber-50 p-4 text-base text-amber-900">
                <strong>Pedido mínimo para {selectedCity}: {minimoEntrega} unidades.</strong>
                <p className="mt-1 text-base leading-relaxed">Faltam {faltamParaMinimoEntrega} {faltamParaMinimoEntrega === 1 ? "unidade" : "unidades"} para liberar a entrega nessa cidade.</p>
                <Link to="/" hash="cardapio" className="mt-3 inline-flex rounded-full bg-[#087443] px-4 py-2 text-base font-semibold text-white">Adicionar mais itens</Link>
              </div>
            )}


            {/* Escolha de data e faixa exclusivamente para ENTREGA. */}
            {metodoEntrega === "entrega" && (
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor="dataEntrega" className="text-base font-medium">Data de entrega</label>
                  <select
                    id="dataEntrega"
                    className={fieldClass}
                    value={dataEntrega}
                    onChange={(e) => { setDataEntrega(e.target.value); setHorarioEntrega(""); }}
                    disabled={pedidoAbaixoMinimoEntrega}
                  >
                    <option value="">Selecione uma data</option>
                    {datasEntrega.map((d) => (
                      <option key={d.valor} value={d.valor}>{d.label}</option>
                    ))}
                  </select>
                  {rotaSemanalFechada && (
                    <p className="mt-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm font-medium leading-relaxed text-red-700">
                      Os pedidos de hoje já estão fechados porque nosso motorista já saiu para as entregas semanais. A próxima data disponível é na semana que vem.
                    </p>
                  )}
                </div>
                <div>
                  <label htmlFor="horarioEntrega" className="text-base font-medium">Faixa de entrega</label>
                  <select
                    id="horarioEntrega"
                    className={fieldClass}
                    value={horarioEntrega}
                    onChange={(e) => setHorarioEntrega(e.target.value)}
                    disabled={pedidoAbaixoMinimoEntrega || !dataEntrega || HORARIOS_ENTREGA.length === 0}
                  >
                    <option value="">Selecione uma faixa</option>
                    {HORARIOS_ENTREGA.map((faixa) => (
                      <option key={faixa} value={faixa}>{faixa}</option>
                    ))}
                  </select>
                  <p className="mt-1.5 text-xs text-muted-foreground">O pedido será entregue dentro da faixa escolhida (geralmente de 1 hora).</p>
                  {dataEntrega && HORARIOS_ENTREGA.length === 0 && (
                    <p className="mt-1.5 text-sm font-medium text-amber-700">Os horários de hoje já encerraram. Escolha outra data.</p>
                  )}
                </div>
              </div>
            )}
          </fieldset>

          {/* ── pagamento ──────────────────────────────────────────────────── */}
          <fieldset className="space-y-3">
            <legend className="text-base font-semibold text-foreground">
              2. Pagamento
            </legend>

            <input type="hidden" {...register("pagamento")} />

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
              {PAYMENT_OPTIONS.map((opt) => {
                const isSelected = selectedPayment === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => handlePaymentSelect(opt.value)}
                    aria-pressed={isSelected}
                    className={cn(
                      "flex flex-col items-center gap-1 rounded-2xl border p-4 text-center transition-colors",
                      isSelected
                        ? "border-primary bg-secondary font-semibold"
                        : "border-border hover:border-primary",
                    )}
                  >
                    {/* logo do banco ou emoji fallback */}
                    {opt.icon ? (
                      <img
                        src={opt.icon}
                        alt={opt.label}
                        className="size-7 object-contain"
                        aria-hidden="true"
                      />
                    ) : (
                      <span className="text-2xl" aria-hidden="true">
                        💳
                      </span>
                    )}
                    <span className="text-base font-semibold leading-tight">{opt.label}</span>
                    <span className="text-base text-muted-foreground">{opt.sublabel}</span>
                  </button>
                );
              })}
            </div>

            {/* ── conteúdo condicional por método ─────────────────────────── */}

            {(selectedPayment === "pix" || selectedPayment === "mercadopago") && (
              <div className="flex items-start gap-3 rounded-2xl border border-green-200 bg-green-50 p-4 text-base text-green-800">
                <MessageCircle
                  className="mt-0.5 size-5 shrink-0 text-green-600"
                  aria-hidden="true"
                />
                <p>
                  Após confirmar o pedido, nossa equipe envia pelo <strong>WhatsApp</strong> as
                  orientações para o pagamento. O site não gera código PIX, QR Code ou link
                  automaticamente.
                </p>
              </div>
            )}

            {selectedPayment === "cartao" && (
              <div className="rounded-2xl border border-border bg-muted/40 p-4 space-y-3">
                <p className="text-base font-semibold">💳 Selecione a bandeira do cartão</p>
                <div className="flex flex-wrap gap-2">
                  {cardFlags.map((flag) => {
                    const isSelected = selectedFlag === flag.name;
                    return (
                      <button
                        key={flag.name}
                        type="button"
                        onClick={() => setSelectedFlag(flag.name ?? "")}
                        className={cn(
                          "flex items-center gap-2 rounded-xl border px-3 py-2 text-base transition-all",
                          isSelected
                            ? "border-primary bg-primary/10 font-semibold shadow-sm"
                            : "border-border bg-background hover:border-primary",
                        )}
                      >
                        {flag.logo ? (
                          <img src={flag.logo} alt={flag.name} className="h-5 w-8 object-contain" />
                        ) : null}
                        <span className="text-base">{flag.name}</span>
                      </button>
                    );
                  })}
                </div>
                {!selectedFlag && (
                  <p className="text-base text-muted-foreground">
                    Selecione a bandeira para continuar
                  </p>
                )}
              </div>
            )}

            {selectedPayment === "alimentacao" && (
              <div className="rounded-2xl border border-border bg-muted/40 p-4 space-y-3">
                <p className="text-base font-semibold">🍴 Selecione o cartão de benefício</p>
                <div className="flex flex-wrap gap-2">
                  {mealFlags.map((flag) => {
                    const isSelected = selectedFlag === flag.name;
                    return (
                      <button
                        key={flag.name}
                        type="button"
                        onClick={() => setSelectedFlag(flag.name ?? "")}
                        className={cn(
                          "flex items-center gap-2 rounded-xl border px-3 py-2 text-base transition-all",
                          isSelected
                            ? "border-primary bg-primary/10 font-semibold shadow-sm"
                            : "border-border bg-background hover:border-primary",
                        )}
                      >
                        {flag.logo ? (
                          <img src={flag.logo} alt={flag.name} className="h-5 w-8 object-contain" />
                        ) : null}
                        <span className="text-base">{flag.name}</span>
                      </button>
                    );
                  })}
                </div>
                {!selectedFlag && (
                  <p className="text-base text-muted-foreground">Selecione o cartão para continuar</p>
                )}
              </div>
            )}

            {selectedPayment === "dinheiro" && (
              <div className="rounded-2xl border border-border bg-muted/40 p-4 space-y-2">
                <p className="text-base font-semibold">💵 Troco</p>
                <label htmlFor="troco" className="text-base text-muted-foreground">
                  Precisa de troco? Informe o valor que vai pagar (opcional)
                </label>
                <input
                  id="troco"
                  type="text"
                  inputMode="decimal"
                  placeholder="Ex: 50,00"
                  className={fieldClass}
                  {...register("troco")}
                />
                {errors.troco && (
                  <p className="mt-1 text-base text-destructive">{errors.troco.message}</p>
                )}
              </div>
            )}
          </fieldset>

          {!bfActive && indicacaoElegivel && (
            <div className="rounded-2xl border border-green-200 bg-green-50 p-4 text-base text-green-800">
              <strong>Indicação aplicada:</strong> você recebe 5% de desconto nesta primeira compra.
            </div>
          )}

          {/* ── cupom de desconto ─────────────────────────────────────── */}
          {!bfActive && <div>
            <label className="text-base font-medium">Cupom de desconto</label>
            <div className="mt-1.5 flex gap-2">
              <input
                value={couponInput}
                onChange={(e) => {
                  setCouponInput(e.target.value.toUpperCase());
                  setCouponError("");
                  setAppliedCoupon(null);
                }}
                onKeyDown={(e) =>
                  e.key === "Enter" && (e.preventDefault(), applyCoupon(couponInput))
                }
                placeholder="Digite seu cupom"
                className={cn(
                  fieldClass,
                  "flex-1 mt-0 uppercase tracking-normal font-semibold",
                  appliedCoupon ? "border-green-400 bg-green-50" : "",
                )}
                disabled={!!appliedCoupon}
              />
              {appliedCoupon ? (
                <button
                  type="button"
                  onClick={() => {
                    setAppliedCoupon(null);
                    setCouponInput("");
                  }}
                  className="rounded-2xl border border-red-200 bg-red-50 px-4 text-base font-semibold text-red-500 hover:bg-red-100 transition-colors"
                >
                  Remover
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => applyCoupon(couponInput)}
                  disabled={couponLoading || !couponInput.trim()}
                  className="rounded-2xl bg-primary px-4 text-base font-semibold text-primary-foreground hover:bg-brand-dark transition-colors disabled:opacity-50"
                >
                  {couponLoading ? "..." : "Aplicar"}
                </button>
              )}
            </div>
            {couponError && <p className="mt-1 text-base text-destructive">{couponError}</p>}

            {availableCoupons.length > 0 && (
              <div className="mt-3 rounded-2xl border border-green-100 bg-green-50/40 p-3">
                <div className="flex items-center gap-2 text-base font-semibold text-[#086e45]">
                  <Gift size={15} />
                  Cupons disponíveis para você
                </div>
                <div className="mt-2 space-y-2">
                  {availableCoupons.map((coupon) => {
                    const isApplied = appliedCoupon?.codigo === coupon.codigo;
                    const benefit =
                      coupon.tipo === "Percentual"
                        ? `${Number(coupon.valor)}% OFF`
                        : coupon.tipo === "Entrega Grátis"
                          ? "Frete grátis"
                          : `${formatBRL(Number(coupon.valor))} OFF`;

                    return (
                      <div
                        key={coupon.codigo}
                        className={cn(
                          "flex flex-col gap-2 rounded-xl border bg-white px-3 py-3 sm:flex-row sm:items-center sm:justify-between",
                          coupon.personalizado
                            ? "border-green-300 shadow-sm"
                            : "border-border",
                        )}
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <strong className="text-base text-foreground">{coupon.codigo}</strong>
                            <span className="rounded-full bg-[#edf5e6] px-2 py-0.5 text-base font-semibold text-[#315440]">
                              {benefit}
                            </span>
                            {coupon.personalizado && (
                              <span className="rounded-full bg-green-100 px-2 py-0.5 text-base font-semibold text-green-700">
                                Exclusivo para você
                              </span>
                            )}
                            {coupon.apenas_primeira_compra && (
                              <span className="rounded-full bg-blue-50 px-2 py-0.5 text-base font-semibold text-blue-700">
                                1ª compra
                              </span>
                            )}
                          </div>
                          {coupon.regra && (
                            <p className="mt-1 text-base leading-relaxed text-muted-foreground">
                              {coupon.regra}
                            </p>
                          )}
                          {coupon.validade && (
                            <p className="mt-1 text-base font-medium text-muted-foreground">
                              Válido até{" "}
                              {new Date(`${coupon.validade}T12:00:00`).toLocaleDateString("pt-BR")}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => applyCoupon(coupon.codigo)}
                          disabled={couponLoading || isApplied}
                          className={cn(
                            "shrink-0 rounded-xl px-3 py-2 text-base font-semibold transition-colors",
                            isApplied
                              ? "bg-green-100 text-green-700"
                              : "bg-primary text-primary-foreground hover:bg-brand-dark",
                          )}
                        >
                          {isApplied ? "✓ Aplicado" : "Aplicar"}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {appliedCoupon && (
              <div className="mt-2 space-y-2">
                <p className="text-base font-semibold text-green-600">
                  ✓ Cupom <strong>{appliedCoupon.codigo}</strong> aplicado —{" "}
                  {appliedCoupon.tipo === "Percentual"
                    ? `${appliedCoupon.valor}% de desconto nos itens elegíveis`
                    : appliedCoupon.tipo === "Entrega Grátis"
                      ? "frete grátis"
                      : `R$ ${appliedCoupon.valor.toFixed(2)} de desconto`}
                </p>
                {appliedCoupon.substitui_desconto_progressivo && (
                  <p className="rounded-xl bg-[#edf5e6] px-3 py-2 text-base font-semibold leading-relaxed text-[#315440]">
                    Este cupom substitui o desconto progressivo do pedido. Os descontos não são somados.
                  </p>
                )}
                {appliedCoupon.excluir_combo_pronto && (
                  <p className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-base font-semibold leading-relaxed text-amber-800">
                    Combos Prontos não participam desta promoção, pois já possuem preço promocional.
                  </p>
                )}
                {appliedCoupon.apenas_primeira_compra && (
                  <p className="rounded-xl border border-blue-200 bg-blue-50 px-3 py-2 text-base font-semibold leading-relaxed text-blue-800">
                    Exclusivo para primeira compra — 1 uso por cliente.
                  </p>
                )}
              </div>
            )}
          </div>}

          {/* ── cashback ───────────────────────────────────────────────── */}
          {!bfActive && session && cashbackSaldo > 0 && cashbackConfig?.ativo && (
            <div
              className={cn(
                "rounded-2xl border p-4 space-y-2 transition-all",
                cashbackAtivado ? "border-yellow-400 bg-yellow-50" : "border-border bg-muted/30",
              )}
            >
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Gift size={15} className="text-yellow-600" />
                  <span className="text-base font-semibold">
                    Cashback disponível:{" "}
                    <strong className="text-yellow-700">{formatBRL(cashbackSaldo)}</strong>
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setCashbackAtivado(!cashbackAtivado)}
                  className={cn(
                    "text-base font-semibold px-3 py-1.5 rounded-full transition-all",
                    cashbackAtivado
                      ? "bg-yellow-500 text-white"
                      : "bg-yellow-100 text-yellow-700 hover:bg-yellow-200",
                  )}
                >
                  {cashbackAtivado ? "✓ Usando" : "Usar"}
                </button>
              </div>
              {cashbackAtivado && cashbackDesconto > 0 && (
                <p className="text-base text-yellow-700">
                  Desconto de <strong>{formatBRL(cashbackDesconto)}</strong> aplicado.
                </p>
              )}
              {cashbackSaldo < (cashbackConfig?.minimo_uso ?? 5) && (
                <p className="text-base text-muted-foreground">
                  Saldo mínimo para usar: {formatBRL(cashbackConfig?.minimo_uso ?? 5)}
                </p>
              )}
            </div>
          )}

          <div className="border-t border-border pt-5">
            <p className="text-base font-semibold text-foreground">
              3. Revise e confirme
            </p>
            <p className="mt-1 text-base text-muted-foreground">
              Confira o resumo do pedido, deixe alguma observação se precisar e confirme.
            </p>
          </div>

          {/* ── observações ────────────────────────────────────────────────── */}
          <div>
            <label htmlFor="observacoes" className="text-base font-medium">
              Observações (opcional)
            </label>
            <textarea
              id="observacoes"
              rows={3}
              className={fieldClass}
              {...register("observacoes")}
            />
          </div>

          <button
            type="submit"
            disabled={isSubmitting || entregaPendenteCalculo || pedidoAbaixoMinimoEntrega}
            className="w-full rounded-full bg-primary px-6 py-3 text-base font-semibold text-primary-foreground transition-colors hover:bg-brand-dark disabled:cursor-not-allowed disabled:opacity-60"
          >
            {isSubmitting
              ? "Registrando pedido..."
              : entregaPendenteCalculo
                ? "Escolha o bairro para calcular a entrega"
                : pedidoAbaixoMinimoEntrega
                  ? `Adicione mais ${faltamParaMinimoEntrega} para liberar a entrega`
                  : session
                  ? `Confirmar pedido • ${formatBRL(finalTotal)}`
                  : `Entrar para confirmar • ${formatBRL(finalTotal)}`}
          </button>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-xl bg-[#f5f8f2] p-3 text-center">
              <ShieldCheck className="mx-auto size-5 text-[#086e45]" />
              <span className="mt-1 block text-base font-semibold text-[#315440]">Pedido protegido</span>
            </div>
            <div className="rounded-xl bg-[#f5f8f2] p-3 text-center">
              <CreditCard className="mx-auto size-5 text-[#086e45]" />
              <span className="mt-1 block text-base font-semibold text-[#315440]">Sem taxa no cartão</span>
            </div>
            <div className="rounded-xl bg-[#f5f8f2] p-3 text-center">
              <Store className="mx-auto size-5 text-[#086e45]" />
              <span className="mt-1 block text-base font-semibold text-[#315440]">Loja física em SBS</span>
            </div>
            <div className="rounded-xl bg-[#f5f8f2] p-3 text-center">
              <MessageCircle className="mx-auto size-5 text-[#086e45]" />
              <span className="mt-1 block text-base font-semibold text-[#315440]">Suporte no WhatsApp</span>
            </div>
          </div>

          {!session && (
            <p className="text-center text-base text-muted-foreground">
              <button
                type="button"
                onClick={() => navigate({ to: "/auth", search: { redirect: "/checkout" } as any })}
                className="text-primary font-semibold hover:underline"
              >
                Fazer login ou criar conta
              </button>{" "}
              para finalizar o pedido e acompanhar suas entregas.
            </p>
          )}
        </form>

        {/* ── resumo do pedido ──────────────────────────────────────────────── */}
        <aside className="hidden h-fit rounded-3xl border border-border bg-card p-6 shadow-soft lg:sticky lg:top-6 lg:block">
          <h2 className="text-lg font-semibold">Seu pedido</h2>
          <ul className="mt-4 space-y-3 text-base">
            {sortOrderItems(lines).map(({ product, quantity, weight, opcoes, subtotal: lineTotal }) => (
              <li
                key={`${product.id}|${weight ?? ""}|${opcoes?.consumo ?? ""}|${opcoes?.garfoEFaca ? "gf" : ""}`}
                className="flex justify-between gap-3"
              >
                <span className="text-muted-foreground">
                  {quantity}× {product.nome}
                  {weight && (
                    <span className="mt-0.5 block text-base font-medium text-[#315440]">
                      {weight}
                    </span>
                  )}
                </span>
                <span className="font-medium">{formatBRL(lineTotal)} <BlackFridayBadge tipo={String(product.tipo_produto ?? "")} weight={weight || product.peso} /></span>
              </li>
            ))}
          </ul>
          <dl className="mt-5 space-y-2 border-t border-border pt-4 text-base">
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Subtotal</dt>
              <dd>{formatBRL(subtotal)}</dd>
            </div>
            {descontoProgressivoAplicado > 0 && (
              <div className="flex justify-between text-[#087443]">
                <dt className="font-semibold">Preço por quantidade</dt>
                <dd>− {formatBRL(descontoProgressivoAplicado)}</dd>
              </div>
            )}
            <div className="flex justify-between">
              <dt className="text-muted-foreground">Entrega</dt>
              <dd className={cn(!entregaPendenteCalculo && entregaResumo === "Grátis" && "font-semibold text-green-600")}>
                {entregaResumo}
              </dd>
            </div>
            {couponDiscount > 0 && appliedCoupon?.tipo !== "Entrega Grátis" && (
              <div className="flex justify-between text-green-600">
                <dt className="font-semibold flex items-center gap-1">
                  🎟️ Cupom {appliedCoupon?.codigo}
                </dt>
                <dd>− {formatBRL(couponDiscount)}</dd>
              </div>
            )}
            {descontoIndicacao > 0 && (
              <div className="flex justify-between text-green-600">
                <dt className="font-semibold flex items-center gap-1">
                  🎁 Indique e Ganhe
                </dt>
                <dd>− {formatBRL(descontoIndicacao)}</dd>
              </div>
            )}
            {cashbackDesconto > 0 && (
              <div className="flex justify-between text-yellow-600">
                <dt className="font-semibold flex items-center gap-1">
                  <Gift size={12} /> Cashback
                </dt>
                <dd>− {formatBRL(cashbackDesconto)}</dd>
              </div>
            )}
            <div className="flex justify-between border-t border-border pt-2 text-base">
              <dt className="font-semibold">{totalResumoLabel}</dt>
              <dd className="font-semibold text-primary">{formatBRL(finalTotal)}</dd>
            </div>
            {entregaPendenteCalculo && (
              <p className="text-base leading-relaxed text-amber-700">
                O total final será atualizado assim que você selecionar o bairro de entrega.
              </p>
            )}
          </dl>
        </aside>
      </div>
    </section>
    <Dialog open={horariosModalOpen} onOpenChange={setHorariosModalOpen}>
      <DialogContent className="max-h-[85dvh] max-w-md overflow-y-auto rounded-2xl p-5 sm:p-6">
        <DialogHeader className="pr-8 text-left">
          <DialogTitle className="flex items-center gap-2 text-lg text-[#075d3a]">
            <Clock size={20} /> Horários de atendimento da loja
          </DialogTitle>
          <DialogDescription>
            Pedidos para retirada ficam prontos em até 20 minutos.
          </DialogDescription>
        </DialogHeader>
        {horariosAtendimento.length ? (
          <div className="divide-y divide-[#e4ede6] rounded-xl border border-[#dce7df]">
            {horariosAtendimento.map((dia, index) => (
              <div key={index} className="flex items-center justify-between gap-3 px-3 py-2.5 text-sm">
                <span className="font-medium">{dia.dia || ["Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado", "Domingo"][index] || "Dia"}</span>
                <span className={dia.aberto ? "font-bold text-[#075d3a]" : "font-medium text-gray-500"}>
                  {dia.aberto ? `${dia.abertura || "—"} às ${dia.fechamento || "—"}` : "Fechado"}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-sm leading-relaxed text-amber-900">
            Os horários de atendimento ainda não estão cadastrados nesta configuração.
            Confirme o funcionamento com a loja antes de se deslocar.
          </p>
        )}
      </DialogContent>
    </Dialog>
    <Dialog open={Boolean(itemSemEstoque)} onOpenChange={(open) => !open && setItemSemEstoque(null)}>
      <DialogContent className="max-h-[88vh] max-w-lg overflow-y-auto rounded-3xl border-[#dce7d5] p-5 sm:p-6">
        <DialogHeader className="pr-8 text-left">
          <DialogTitle className="text-2xl text-[#075d3a]">Ahhhh! Acabou :/ 😢</DialogTitle>
          <DialogDescription className="pt-2 text-base leading-relaxed text-[#4f6659]">
            Estamos sem estoque da: <strong className="text-[#075d3a]">{itemSemEstoque?.product?.nome}</strong>.
            <br />Quer trocá-la ou retirar do pedido?
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <p className="text-sm font-semibold text-[#315440]">Opções mais parecidas com a que você escolheu:</p>
          <div className="flex snap-x gap-3 overflow-x-auto pb-2">
            {sugestoesParaTroca.map((product: any) => (
              <button
                key={product.id}
                type="button"
                onClick={() => {
                  const line = itemSemEstoque?.line;
                  if (!line) return;
                  remove(line.productId, line.weight, line.opcoes);
                  add(product.id, line.quantity, line.weight, line.opcoes);
                  setItemSemEstoque(null);
                  toast.success("Item trocado no pedido.");
                }}
                className="w-44 shrink-0 snap-start rounded-2xl border border-[#dce7d5] bg-[#f8fbf6] p-3 text-left transition hover:border-[#086e45]"
              >
                <span className="line-clamp-2 block min-h-10 text-sm font-semibold text-[#075d3a]">{product.nome}</span>
                <span className="mt-2 block text-sm font-bold text-[#087443]">Trocar por este</span>
              </button>
            ))}
            {!sugestoesParaTroca.length && (
              <p className="rounded-xl bg-muted px-3 py-4 text-sm text-muted-foreground">Não há uma sugestão disponível agora. Você pode consultar o cardápio completo.</p>
            )}
          </div>
        </div>

        <Link
          to="/"
          hash="cardapio"
          onClick={() => setItemSemEstoque(null)}
          className="block w-full rounded-full bg-[#087443] px-4 py-3 text-center text-sm font-bold text-white"
        >
          Ver cardápio completo
        </Link>
        <button
          type="button"
          onClick={() => {
            const line = itemSemEstoque?.line;
            if (line) remove(line.productId, line.weight, line.opcoes);
            setItemSemEstoque(null);
            toast.success("Item retirado do pedido.");
          }}
          className="mx-auto block text-sm font-semibold text-[#597064] underline underline-offset-4"
        >
          Retirar do pedido
        </button>
      </DialogContent>
    </Dialog>
    </>
  );
}
