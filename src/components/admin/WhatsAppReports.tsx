import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { BarChart3, X } from "lucide-react";
import type { AtendimentoEstado, Etiqueta } from "./WhatsAppBusinessTools";
import { respostaAutomaticaExterna } from "@/lib/whatsapp-resposta-automatica";

export type RelatorioWhatsApp = {
  total: number;
  finalizadas: number;
  vencendo: number;
  prepedidos: number;
  lembretesVencidos: number;
  aguardando: number;
  humanos: number;
  respostaIA: number;
  arquivadas: number;
  fixadas: number;
  comResponsavel: number;
  tempoMedioMin: number | null;
  amostraTempos: number;
  etiquetas: { nome: string; cor: string; quantidade: number }[];
};

export function criarRelatorioWhatsApp(
  conversas: any[], estados: AtendimentoEstado[], etiquetas: Etiqueta[],
): RelatorioWhatsApp {
  const porId = new Map(estados.map((estado) => [estado.conversa_id, estado]));
  const tempos: number[] = [];
  let aguardando = 0, humanos = 0, respostaIA = 0, arquivadas = 0, fixadas = 0, comResponsavel = 0;

  let finalizadas = 0, vencendo = 0, prepedidos = 0, lembretesVencidos = 0;
  const agora = Date.now();
  for (const conversa of conversas) {
    const state = porId.get(conversa.id);
    if (state?.arquivada) arquivadas++;
    if (state?.fixada) fixadas++;
    if (state?.responsavel_id) comResponsavel++;
    if (conversa.modo === "humano") humanos++;
    const mensagens = (Array.isArray(conversa.mensagens) ? conversa.mensagens : [])
      .filter((msg: any) => (msg?.role === "assistant" || msg?.role === "user") && !respostaAutomaticaExterna(msg) && !msg?.campaign_id);
    const ultimo = mensagens.at(-1);
    const fim = Date.parse(state?.resolvida_em || "");
    const ultima = Date.parse(conversa.ultima_msg || "");
    const finalizada = Number.isFinite(fim) && (!Number.isFinite(ultima) || ultima <= fim);
    if (finalizada && !state?.arquivada) finalizadas++;
    if (ultimo?.role === "user" && !finalizada && !state?.arquivada) aguardando++;
    if (ultimo?.role === "assistant" && !ultimo?.manual && !ultimo?.campaign_id && mensagens.some((m: any) => m.role === "user")) respostaIA++;
    const tsCliente = Math.max(0, ...mensagens.filter((m: any) => m.role === "user").map((m: any) => Date.parse(String(m.timestamp || ""))).filter(Number.isFinite));
    const restante = tsCliente + 86400000 - agora;
    if (!finalizada && !state?.arquivada && tsCliente > 0 && restante > 0 && restante <= 3600000) vencendo++;
    if (!state?.arquivada && conversa.pedido_em_andamento && typeof conversa.pedido_em_andamento === "object" && Object.keys(conversa.pedido_em_andamento).length) prepedidos++;
    if (state?.lembrete_em && Date.parse(state.lembrete_em) <= agora) lembretesVencidos++;
    let esperandoDesde: number | null = null;
    for (const msg of mensagens) {
      const ts = Date.parse(String(msg?.timestamp ?? ""));
      if (!Number.isFinite(ts)) continue;
      if (msg.role === "user") {
        if (esperandoDesde === null) esperandoDesde = ts;
      } else if (msg.role === "assistant" && !msg.campaign_id && esperandoDesde !== null) {
        const minutos = (ts - esperandoDesde) / 60000;
        if (minutos >= 0 && minutos <= 1440) tempos.push(minutos);
        esperandoDesde = null;
      }
    }
  }
  return {
    total: conversas.length, aguardando, humanos, respostaIA, arquivadas, fixadas, finalizadas, vencendo, prepedidos, lembretesVencidos,
    comResponsavel,
    tempoMedioMin: tempos.length ? tempos.reduce((a,b) => a+b, 0) / tempos.length : null,
    amostraTempos: tempos.length,
    etiquetas: etiquetas.map((e) => ({
      nome: e.nome, cor: e.cor,
      quantidade: estados.filter((s) => s.etiquetas.includes(e.id)).length,
    })).sort((a,b) => b.quantidade - a.quantidade),
  };
}

export function WhatsAppReports({ conversas, estados, etiquetas, dark }: {
  conversas: any[]; estados: AtendimentoEstado[]; etiquetas: Etiqueta[]; dark: boolean;
}) {
  const [aberto, setAberto] = useState(false);
  const resumo = criarRelatorioWhatsApp(conversas, estados, etiquetas);
  const recibos = useQuery({
    queryKey: ["whatsapp-relatorio-recibos-24h"],
    enabled: aberto,
    refetchInterval: aberto ? 60000 : false,
    queryFn: async () => {
      const desde = new Date(Date.now() - 86400000).toISOString();
      const contagem = async (status: string) => {
        const { count, error } = await (supabase as any).from("whatsapp_recibos").select("whatsapp_message_id", { count: "exact", head: true }).eq("status", status).gte("atualizado_em", desde);
        if (error) throw error;
        return count ?? 0;
      };
      const [enviadas, entregues, lidas, falhas] = await Promise.all(["enviado", "entregue", "lido", "falhou"].map(contagem));
      return { enviadas, entregues, lidas, falhas };
    },
  });
  const painel = dark ? "border-[#3b4a54] bg-[#202c33] text-[#e9edef]" : "border-[#dfe3e5] bg-white text-[#111b21]";
  const campos: { nome: string; valor: string | number; detalhe?: string }[] = [
    { nome: "Conversas", valor: resumo.total },
    { nome: "Aguardando resposta", valor: resumo.aguardando },
    { nome: "Atendimento humano", valor: resumo.humanos },
    { nome: "Última resposta da IA", valor: resumo.respostaIA },
    { nome: "Finalizadas", valor: resumo.finalizadas },
    { nome: "Janela vence em 1h", valor: resumo.vencendo },
    { nome: "Pré-pedidos", valor: resumo.prepedidos },
    { nome: "Lembretes vencidos", valor: resumo.lembretesVencidos },
    { nome: "Arquivadas", valor: resumo.arquivadas },
    { nome: "Fixadas", valor: resumo.fixadas },
    { nome: "Atribuídas à equipe", valor: resumo.comResponsavel },
    { nome: "Tempo médio para resposta", valor: resumo.tempoMedioMin === null ? "—" : resumo.tempoMedioMin.toFixed(1) + " min",
      detalhe: resumo.amostraTempos + " respostas com horário disponível" },
  ];
  return (
    <>
      <button type="button" onClick={() => setAberto(true)} title="Relatório do atendimento"
        className={"rounded-full p-2 hover:bg-black/10 " + (dark ? "text-[#8696a0]" : "text-[#667781]")}>
        <BarChart3 size={18}/>
      </button>
      {aberto && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/65 p-3" role="dialog"
          aria-modal="true" aria-label="Relatório de atendimento">
          <section className={"flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border shadow-2xl " + painel}>
            <div className="flex items-start justify-between border-b border-current/15 p-4">
              <div>
                <h2 className="font-bold">Relatório do WhatsApp</h2>
                <p className="mt-1 text-xs opacity-70">Indicadores calculados das conversas e estados atuais do painel.</p>
              </div>
              <button type="button" onClick={() => setAberto(false)} title="Fechar"><X size={19}/></button>
            </div>
            <div className="overflow-y-auto p-4">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {campos.map((item) => (
                  <div key={item.nome} className="rounded-xl border border-current/15 p-3">
                    <p className="text-[11px] opacity-70">{item.nome}</p>
                    <p className="mt-1 text-xl font-bold tabular-nums text-[#00a884]">{item.valor}</p>
                    {item.detalhe && <p className="mt-1 text-[10px] opacity-60">{item.detalhe}</p>}
                  </div>
                ))}
              </div>
              <h3 className="mt-4 text-sm font-bold">Recibos atualizados nas últimas 24h</h3>
              {recibos.isError ? <p className="mt-2 text-xs text-amber-600">Não foi possível consultar os recibos.</p> : !recibos.data ? <p className="mt-2 text-xs opacity-70">Consultando recibos...</p> : (
                <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {([{nome:"Enviadas", valor:recibos.data.enviadas},{nome:"Entregues", valor:recibos.data.entregues},{nome:"Lidas", valor:recibos.data.lidas},{nome:"Falhas", valor:recibos.data.falhas}]).map(item => (
                    <div key={item.nome} className="rounded-xl border border-current/15 p-3">
                      <p className="text-xs opacity-70">{item.nome}</p>
                      <p className={"mt-1 text-xl font-bold " + (item.nome === "Falhas" && item.valor > 0 ? "text-red-500" : "text-[#00a884]")}>{item.valor}</p>
                    </div>
                  ))}
                </div>
              )}
              <p className="mt-2 text-[11px] opacity-65">Último estado registrado de cada mensagem; não é o total de disparos nem o faturamento da Meta. Ausência de recibos não comprova ausência de falhas.</p>
              <h3 className="mt-4 text-sm font-bold">Conversas por etiqueta</h3>
              <div className="mt-2 space-y-2">
                {resumo.etiquetas.map((e) => (
                  <div key={e.nome} className="flex items-center gap-2 text-xs">
                    <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: e.cor }}/>
                    <span className="min-w-0 flex-1">{e.nome}</span>
                    <strong className="tabular-nums">{e.quantidade}</strong>
                    <div className="h-2 w-28 overflow-hidden rounded-full bg-black/10">
                      <div className="h-full rounded-full" style={{ backgroundColor: e.cor,
                        width: (resumo.total ? Math.min(100, e.quantidade / resumo.total * 100) : 0) + "%" }}/>
                    </div>
                  </div>
                ))}
              </div>
              <p className="mt-4 text-[11px] opacity-65">
                Os indicadores não são dados oficiais da Meta: refletem as conversas salvas neste painel.
                O tempo médio usa apenas respostas com data válida no histórico recente disponível;
                registros antigos sem horário não entram na média. Resposta da IA não equivale necessariamente a venda ou atendimento resolvido.
              </p>
            </div>
          </section>
        </div>
      )}
    </>
  );
}
