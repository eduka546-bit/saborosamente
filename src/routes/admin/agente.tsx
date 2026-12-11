import { createFileRoute } from "@tanstack/react-router";
import { useState, useRef, useEffect } from "react";
import { useQuery, useMutation, useQueryClient, useInfiniteQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import {
  Loader2,
  Save,
  Bot,
  MessageCircle,
  Clock,
  User,
  Zap,
  Send,
  Settings,
  AlertTriangle,
  Info,
  Upload,
  Trash2,
  FileText,
  Image,
  File,
  Eye,
  EyeOff,
  Search,
  Sun,
  Moon,
  ChevronLeft,
  CheckCheck,
  Paperclip,
  ShoppingCart,
  Store,
  Heart,
  Smile,
  Plus,
  Pin,
  Archive,
  Reply,
  ToggleLeft,
  ToggleRight,
  GripVertical,
  Pencil,
  X,
} from "lucide-react";
import { Switch } from "@/components/ui/switch";
import { toast } from "sonner";
import { format, isToday, isYesterday } from "date-fns";
import { ptBR } from "date-fns/locale";
import { juntarHistoricoWhatsApp, type InteracaoWhatsApp } from "@/lib/whatsapp-chat-history";
import { WhatsAppComposer } from "@/components/admin/WhatsAppComposer";
import { WhatsAppVoiceRecorder, AUDIO_TIPOS_META } from "@/components/admin/WhatsAppVoiceRecorder";
import { WhatsAppReports } from "@/components/admin/WhatsAppReports";
import { respostaAutomaticaExterna } from "@/lib/whatsapp-resposta-automatica";
import { WhatsAppOrderDialog } from "@/components/admin/WhatsAppOrderDialog";
import { WhatsAppHistoricoImport } from "@/components/admin/WhatsAppHistoricoImport";
import { WhatsAppIAAssistant } from "@/components/admin/WhatsAppIAAssistant";
import { WhatsAppIAV2Simulator } from "@/components/admin/WhatsAppIAV2Simulator";
import { WhatsAppIAV2Voice } from "@/components/admin/WhatsAppIAV2Voice";
import { WhatsAppIAV2Pilot } from "@/components/admin/WhatsAppIAV2Pilot";
import "@/components/admin/whatsapp-ia-v2-panel.css";
import { WhatsAppIAAudit } from "@/components/admin/WhatsAppIAAudit";
import { WhatsAppCampaignActions, WhatsAppTrainingCenter } from "@/components/admin/WhatsAppIASettings";
import type { CatalogOrderItem } from "@/lib/whatsapp-catalog";
import { BotaoNotificacoes, WhatsAppBusinessDetails, estadoPadrao, useWhatsAppAlerts, useWhatsAppBusiness } from "@/components/admin/WhatsAppBusinessTools";

export const Route = createFileRoute("/admin/agente")({
  component: AdminAgentePage,
});

// ── helpers ───────────────────────────────────────────────────────────────────
type AnexoSaida = {
  url: string;
  tipo: "image" | "video" | "document" | "audio";
  nome: string;
  mime: string;
};

async function sendManualMessage(
  to: string,
  text: string,
  anexo?: AnexoSaida | null,
  replyToId?: string | null,
): Promise<{ ok: boolean; errorMsg?: string; messageId?: string }> {
  try {
    const { data, error } = await supabase.functions.invoke("whatsapp-send", {
      body: {
        to,
        text,
        ...(replyToId ? { reply_to_message_id: replyToId } : {}),
        ...(anexo ? {
          media_url: anexo.url,
          media_type: anexo.tipo,
          filename: anexo.nome,
          caption: text,
        } : {}),
      },
    });
    if (error) return { ok: false, errorMsg: error.message };
    if (data?.error) return { ok: false, errorMsg: data.error };
    return { ok: true, messageId: data?.message_id || undefined };
  } catch (e: any) {
    return { ok: false, errorMsg: e.message };
  }
}

function formatMsgTime(iso: string) {
  const d = new Date(iso);
  if (isToday(d)) return format(d, "HH:mm");
  if (isYesterday(d)) return "Ontem";
  return format(d, "dd/MM", { locale: ptBR });
}

function getInitials(name: string) {
  return (
    name
      ?.split(" ")
      .slice(0, 2)
      .map((n) => n[0])
      .join("")
      .toUpperCase() || "?"
  );
}

// ── Tema ──────────────────────────────────────────────────────────────────────
const DARK = {
  app: "bg-[#111b21]",
  sidebar: "bg-[#111b21]",
  sidebarHeader: "bg-[#202c33]",
  sidebarSearch: "bg-[#111b21]",
  sidebarSearchInput: "bg-[#2a3942] text-[#d1d7db]",
  chatBg: "bg-[#0b141a]",
  chatPattern: "opacity-[0.03]",
  chatHeader: "bg-[#202c33]",
  chatInput: "bg-[#202c33]",
  chatInputField: "bg-[#2a3942] text-[#d1d7db]",
  contactItem: "hover:bg-[#202c33]",
  contactItemActive: "bg-[#2a3942]",
  contactDivider: "bg-[#2a3942]",
  text: "text-[#e9edef]",
  textSub: "text-[#8696a0]",
  textTime: "text-[#8696a0]",
  bubbleOut: "bg-[#005c4b] text-[#e9edef]",
  bubbleIn: "bg-[#202c33] text-[#e9edef]",
  bubbleManual: "bg-[#005c4b] text-[#e9edef]",
  settingsPanel: "bg-[#111b21]",
  settingsCard: "bg-[#202c33] border-[#2a3942]",
  settingsInput: "bg-[#2a3942] border-[#3b4a54] text-[#e9edef]",
  settingsLabel: "text-[#8696a0]",
  badge: "bg-[#00a884] text-white",
  badgeHumano: "bg-[#f0a202] text-white",
  divider: "border-[#2a3942]",
};

const LIGHT = {
  app: "bg-[#f0f2f5]",
  sidebar: "bg-white",
  sidebarHeader: "bg-[#f0f2f5]",
  sidebarSearch: "bg-white",
  sidebarSearchInput: "bg-white text-[#3b4a54]",
  chatBg: "bg-[#efeae2]",
  chatPattern: "opacity-[0.06]",
  chatHeader: "bg-[#f0f2f5]",
  chatInput: "bg-[#f0f2f5]",
  chatInputField: "bg-white text-[#3b4a54]",
  contactItem: "hover:bg-[#f5f6f6]",
  contactItemActive: "bg-[#f0f2f5]",
  contactDivider: "bg-[#e9edef]",
  text: "text-[#111b21]",
  textSub: "text-[#667781]",
  textTime: "text-[#667781]",
  bubbleOut: "bg-[#d9fdd3] text-[#111b21]",
  bubbleIn: "bg-white text-[#111b21]",
  bubbleManual: "bg-[#d9fdd3] text-[#111b21]",
  settingsPanel: "bg-[#f0f2f5]",
  settingsCard: "bg-white border-[#e9edef]",
  settingsInput: "bg-white border-[#e9edef] text-[#111b21]",
  settingsLabel: "text-[#667781]",
  badge: "bg-[#25d366] text-white",
  badgeHumano: "bg-[#f0a202] text-white",
  divider: "border-[#e9edef]",
};

// ── Aba de Módulos do Prompt ─────────────────────────────────────────────────
const CATEGORIAS: Record<string, { label: string; cor: string }> = {
  identidade: { label: "Identidade", cor: "bg-purple-100 text-purple-700 border-purple-200" },
  cardapio: { label: "Cardápio", cor: "bg-green-100 text-green-700 border-green-200" },
  pedidos: { label: "Pedidos", cor: "bg-blue-100 text-blue-700 border-blue-200" },
  entregas: { label: "Entregas", cor: "bg-orange-100 text-orange-700 border-orange-200" },
  comportamento: { label: "Comportamento", cor: "bg-gray-100 text-gray-700 border-gray-200" },
};

function AbaModulos({ dark }: { dark: boolean }) {
  const t = dark ? DARK : LIGHT;
  const queryClient = useQueryClient();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({ nome: "", categoria: "comportamento", conteudo: "" });
  const [criando, setCriando] = useState(false);
  const [novoForm, setNovoForm] = useState({ nome: "", categoria: "comportamento", conteudo: "" });
  const [filtroCategoria, setFiltroCategoria] = useState<string>("todos");

  const { data: modulos = [], isLoading } = useQuery({
    queryKey: ["agente-modulos"],
    queryFn: async () => {
      const { data, error } = await supabase.from("agente_modulos").select("*").order("ordem");
      if (error) throw error;
      return data ?? [];
    },
    staleTime: 1000 * 60 * 5, // Cache por 5 minutos para reduzir egress
    gcTime: 5 * 60 * 1000, // Mantém cache por 5min
  });

  const updateMutation = useMutation({
    mutationFn: async ({ id, values }: { id: string; values: any }) => {
      const { error } = await supabase
        .from("agente_modulos")
        .update({ ...values, updated_at: new Date().toISOString() })
        .eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      // Força refetch completo dos dados
      queryClient.invalidateQueries({
        queryKey: ["agente-modulos"],
        exact: true,
      });
      setEditingId(null);
      toast.success("Módulo salvo!");
    },
    onError: (e: any) => {
      console.error("Erro ao salvar módulo:", e);
      toast.error(e.message || "Erro ao salvar");
    },
  });

  const toggleMutation = useMutation({
    mutationFn: async ({ id, ativo }: { id: string; ativo: boolean }) => {
      const { error } = await supabase.from("agente_modulos").update({ ativo }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () =>
      queryClient.invalidateQueries({
        queryKey: ["agente-modulos"],
        exact: true,
      }),
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("agente_modulos").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["agente-modulos"],
        exact: true,
      });
      toast.success("Módulo removido.");
    },
    onError: (e: any) => {
      console.error("Erro ao remover módulo:", e);
      toast.error(e.message || "Erro ao remover");
    },
  });

  const criarMutation = useMutation({
    mutationFn: async (values: any) => {
      const maxOrdem = (modulos as any[]).reduce(
        (m: number, mod: any) => Math.max(m, mod.ordem ?? 0),
        0,
      );
      const { error } = await supabase.from("agente_modulos").insert({
        ...values,
        ativo: true,
        ordem: maxOrdem + 1,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({
        queryKey: ["agente-modulos"],
        exact: true,
      });
      setCriando(false);
      setNovoForm({ nome: "", categoria: "comportamento", conteudo: "" });
      toast.success("Módulo criado!");
    },
    onError: (e: any) => {
      console.error("Erro ao criar módulo:", e);
      toast.error(e.message || "Erro ao criar");
    },
  });

  const modulosFiltrados =
    filtroCategoria === "todos"
      ? (modulos as any[])
      : (modulos as any[]).filter((m: any) => m.categoria === filtroCategoria);

  const ativosCount = (modulos as any[]).filter((m: any) => m.ativo).length;

  return (
    <div className="space-y-4">
      {/* Header */}
      <div className={`rounded-xl border p-4 flex items-center justify-between ${t.settingsCard}`}>
        <div>
          <p className={`text-sm font-semibold ${t.text}`}>Módulos do Prompt</p>
          <p className={`text-xs ${t.textSub}`}>
            {ativosCount} de {(modulos as any[]).length} ativos · A IA usa apenas os módulos
            ativados
          </p>
        </div>
        <button
          onClick={() => setCriando(true)}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-[#00a884] text-white text-xs font-semibold hover:bg-[#008f72] transition-all"
        >
          <Plus size={13} /> Novo módulo
        </button>
      </div>

      {/* Filtros de categoria */}
      <div className="flex flex-wrap gap-2">
        <button
          onClick={() => setFiltroCategoria("todos")}
          className={`px-3 py-1 rounded-full text-xs font-semibold border transition-all ${
            filtroCategoria === "todos"
              ? "bg-[#00a884] text-white border-[#00a884]"
              : `${t.settingsCard} ${t.textSub}`
          }`}
        >
          Todos ({(modulos as any[]).length})
        </button>
        {Object.entries(CATEGORIAS).map(([key, cat]) => {
          const count = (modulos as any[]).filter((m: any) => m.categoria === key).length;
          return (
            <button
              key={key}
              onClick={() => setFiltroCategoria(key)}
              className={`px-3 py-1 rounded-full text-xs font-semibold border transition-all ${
                filtroCategoria === key ? cat.cor + " font-bold" : `${t.settingsCard} ${t.textSub}`
              }`}
            >
              {cat.label} ({count})
            </button>
          );
        })}
      </div>

      {/* Formulário novo módulo */}
      {criando && (
        <div className={`rounded-xl border p-4 space-y-3 ${t.settingsCard}`}>
          <p className={`text-sm font-bold ${t.text}`}>Novo módulo</p>
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className={`text-[10px] font-bold uppercase ${t.settingsLabel}`}>Nome</label>
              <input
                value={novoForm.nome}
                onChange={(e) => setNovoForm((p) => ({ ...p, nome: e.target.value }))}
                placeholder="Ex: Promoções especiais"
                className={`mt-1 w-full rounded-lg border px-3 py-2 text-xs outline-none focus:ring-1 focus:ring-[#00a884] ${t.settingsInput}`}
              />
            </div>
            <div>
              <label className={`text-[10px] font-bold uppercase ${t.settingsLabel}`}>
                Categoria
              </label>
              <select
                value={novoForm.categoria}
                onChange={(e) => setNovoForm((p) => ({ ...p, categoria: e.target.value }))}
                className={`mt-1 w-full rounded-lg border px-3 py-2 text-xs outline-none focus:ring-1 focus:ring-[#00a884] ${t.settingsInput}`}
              >
                {Object.entries(CATEGORIAS).map(([key, cat]) => (
                  <option key={key} value={key}>
                    {cat.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className={`text-[10px] font-bold uppercase ${t.settingsLabel}`}>Conteúdo</label>
            <textarea
              value={novoForm.conteudo}
              onChange={(e) => setNovoForm((p) => ({ ...p, conteudo: e.target.value }))}
              placeholder="Escreva as instruções deste módulo..."
              rows={5}
              className={`mt-1 w-full rounded-lg border px-3 py-2 text-xs outline-none focus:ring-1 focus:ring-[#00a884] resize-none leading-relaxed ${t.settingsInput}`}
            />
          </div>
          <div className="flex gap-2">
            <button
              onClick={() => criarMutation.mutate(novoForm)}
              disabled={
                !novoForm.nome.trim() || !novoForm.conteudo.trim() || criarMutation.isPending
              }
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#00a884] text-white text-xs font-semibold disabled:opacity-50"
            >
              {criarMutation.isPending ? (
                <Loader2 size={12} className="animate-spin" />
              ) : (
                <Save size={12} />
              )}{" "}
              Criar
            </button>
            <button
              onClick={() => {
                setCriando(false);
                setNovoForm({ nome: "", categoria: "comportamento", conteudo: "" });
              }}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${t.textSub}`}
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {/* Lista de módulos */}
      {isLoading ? (
        <div className="flex justify-center py-8">
          <Loader2 className="animate-spin text-[#00a884]" size={20} />
        </div>
      ) : (
        <div className="space-y-2">
          {modulosFiltrados.map((mod: any) => {
            const cat = CATEGORIAS[mod.categoria] ?? CATEGORIAS.comportamento;
            const isEditing = editingId === mod.id;

            return (
              <div
                key={mod.id}
                className={`rounded-xl border transition-all ${t.settingsCard} ${!mod.ativo ? "opacity-50" : ""}`}
              >
                {isEditing ? (
                  /* ── Modo edição ── */
                  <div className="p-4 space-y-3">
                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className={`text-[10px] font-bold uppercase ${t.settingsLabel}`}>
                          Nome
                        </label>
                        <input
                          value={editForm.nome}
                          onChange={(e) => setEditForm((p) => ({ ...p, nome: e.target.value }))}
                          className={`mt-1 w-full rounded-lg border px-3 py-2 text-xs outline-none focus:ring-1 focus:ring-[#00a884] ${t.settingsInput}`}
                        />
                      </div>
                      <div>
                        <label className={`text-[10px] font-bold uppercase ${t.settingsLabel}`}>
                          Categoria
                        </label>
                        <select
                          value={editForm.categoria}
                          onChange={(e) =>
                            setEditForm((p) => ({ ...p, categoria: e.target.value }))
                          }
                          className={`mt-1 w-full rounded-lg border px-3 py-2 text-xs outline-none focus:ring-1 focus:ring-[#00a884] ${t.settingsInput}`}
                        >
                          {Object.entries(CATEGORIAS).map(([key, c]) => (
                            <option key={key} value={key}>
                              {c.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <div>
                      <div className="flex justify-between items-center mb-1">
                        <label className={`text-[10px] font-bold uppercase ${t.settingsLabel}`}>
                          Conteúdo
                        </label>
                        <span className={`text-[10px] ${t.textSub}`}>
                          {editForm.conteudo.length} chars
                        </span>
                      </div>
                      <textarea
                        value={editForm.conteudo}
                        onChange={(e) => setEditForm((p) => ({ ...p, conteudo: e.target.value }))}
                        rows={8}
                        className={`w-full rounded-lg border px-3 py-2 text-xs outline-none focus:ring-1 focus:ring-[#00a884] resize-none leading-relaxed font-mono ${t.settingsInput}`}
                      />
                    </div>
                    <div className="flex gap-2">
                      <button
                        onClick={() => updateMutation.mutate({ id: mod.id, values: editForm })}
                        disabled={updateMutation.isPending}
                        className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#00a884] text-white text-xs font-semibold"
                      >
                        {updateMutation.isPending ? (
                          <Loader2 size={12} className="animate-spin" />
                        ) : (
                          <Save size={12} />
                        )}{" "}
                        Salvar
                      </button>
                      <button
                        onClick={() => setEditingId(null)}
                        className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${t.textSub}`}
                      >
                        Cancelar
                      </button>
                    </div>
                  </div>
                ) : (
                  /* ── Modo visualização ── */
                  <div className="p-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`text-xs font-bold px-2 py-0.5 rounded-full border ${cat.cor}`}
                        >
                          {cat.label}
                        </span>
                        <span className={`text-sm font-semibold ${t.text}`}>{mod.nome}</span>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {/* Toggle ativo */}
                        <button
                          onClick={() => toggleMutation.mutate({ id: mod.id, ativo: !mod.ativo })}
                          title={mod.ativo ? "Desativar" : "Ativar"}
                          className={`p-1.5 rounded-lg transition-all ${mod.ativo ? "text-[#00a884]" : t.textSub}`}
                        >
                          {mod.ativo ? <ToggleRight size={18} /> : <ToggleLeft size={18} />}
                        </button>
                        {/* Editar */}
                        <button
                          onClick={() => {
                            setEditingId(mod.id);
                            setEditForm({
                              nome: mod.nome,
                              categoria: mod.categoria,
                              conteudo: mod.conteudo,
                            });
                          }}
                          className={`p-1.5 rounded-lg hover:text-[#00a884] transition-all ${t.textSub}`}
                        >
                          <Pencil size={14} />
                        </button>
                        {/* Excluir */}
                        <button
                          onClick={() =>
                            confirm(`Remover o módulo "${mod.nome}"?`) &&
                            deleteMutation.mutate(mod.id)
                          }
                          className="p-1.5 rounded-lg text-red-400 hover:text-red-600 transition-all"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                    {/* Preview do conteúdo */}
                    <p className={`text-[11px] mt-2 leading-relaxed line-clamp-2 ${t.textSub}`}>
                      {mod.conteudo}
                    </p>
                    <p className={`text-[10px] mt-1 ${t.textSub} opacity-60`}>
                      {mod.conteudo.length} chars
                    </p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ── Painel de Configurações ───────────────────────────────────────────────────
function PainelConfig({ dark, config, setConfig, saveConfig, saving, onClose, onToggleIA, togglingIA }: any) {
  const t = dark ? DARK : LIGHT;
  const queryClient = useQueryClient();
  const fileInputRef = useRef<HTMLInputElement>(null);
  type SettingsTab = "instrucoes" | "modulos" | "arquivos" | "webhook" | "simulador" | "simulador-v2" | "auditoria" | "treinamento" | "botoes" | "voz-v2" | "piloto-v2";
  const [tab, setTab] = useState<SettingsTab>("simulador-v2");
  const advancedTabs: SettingsTab[] = ["instrucoes","modulos","arquivos","webhook","simulador","auditoria"];
  const advanced = advancedTabs.includes(tab);
  const [uploading, setUploading] = useState(false);
  const [novoArquivo, setNovoArquivo] = useState({ nome: "", descricao: "", tipo: "imagem" });
  const [arquivoSelecionado, setArquivoSelecionado] = useState<File | null>(null);

  const { data: arquivos = [], isLoading: loadingArquivos } = useQuery({
    queryKey: ["agente-arquivos"],
    queryFn: async () => {
      const { data } = await supabase
        .from("agente_arquivos")
        .select("*")
        .order("ordem")
        .order("created_at");
      return data ?? [];
    },
  });

  const {
    data: coexistencia,
    isLoading: carregandoCoexistencia,
    refetch: atualizarCoexistencia,
  } = useQuery({
    queryKey: ["whatsapp-coexistencia-status"],
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke("whatsapp-send", {
        body: { action: "coexistence_status" },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      return data;
    },
    retry: false,
    staleTime: 30_000,
  });

  const [sincronizandoCoexistencia, setSincronizandoCoexistencia] = useState<string | null>(null);
  const { data: ultimaSincronizacaoHistorico } = useQuery({
    queryKey: ["whatsapp-coexistencia-historico-progresso"],
    queryFn: async () => {
      const { data, error } = await supabase.from("agente_eventos")
        .select("tipo,detalhe,created_at")
        .in("tipo", ["coexistencia_history_sync", "coexistencia_history_sync_erro"])
        .order("created_at", { ascending: false })
        .limit(1).maybeSingle();
      if (error) throw error;
      return data as { tipo: string; detalhe: any; created_at: string } | null;
    },
    enabled: tab === "webhook",
    refetchInterval: 15000,
    retry: false,
  });


  const iniciarSyncCoexistencia = async (syncType: "history" | "smb_app_state_sync") => {
    setSincronizandoCoexistencia(syncType);
    try {
      const { data, error } = await supabase.functions.invoke("whatsapp-send", {
        body: { action: "coexistence_sync", sync_type: syncType },
      });
      if (error) throw error;
      if (data?.error) throw new Error(data.error);
      toast.success(
        syncType === "history"
          ? "Solicitação enviada à Meta. O histórico só será importado se a Meta disponibilizar os dados; acompanhe o recebimento abaixo."
          : "Solicitação de sincronização dos contatos enviada à Meta.",
      );
    } catch (error: any) {
      toast.error(error?.message || "Não foi possível iniciar a sincronização.");
    } finally {
      setSincronizandoCoexistencia(null);
    }
  };

  const toggleAtivoMutation = useMutation({
    mutationFn: async ({ id, ativo }: { id: string; ativo: boolean }) => {
      const { error } = await supabase.from("agente_arquivos").update({ ativo }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["agente-arquivos"] }),
  });

  const deleteMutation = useMutation({
    mutationFn: async ({ id, storagePath }: { id: string; storagePath: string }) => {
      if (storagePath) await supabase.storage.from("agente-arquivos").remove([storagePath]);
      const { error } = await supabase.from("agente_arquivos").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["agente-arquivos"] });
      toast.success("Removido!");
    },
  });

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setArquivoSelecionado(file);
    if (!novoArquivo.nome)
      setNovoArquivo((p) => ({ ...p, nome: file.name.replace(/\.[^/.]+$/, "") }));
    if (file.type.startsWith("image/")) setNovoArquivo((p) => ({ ...p, tipo: "imagem" }));
    else if (file.type === "application/pdf") setNovoArquivo((p) => ({ ...p, tipo: "pdf" }));
    else setNovoArquivo((p) => ({ ...p, tipo: "documento" }));
  };

  const handleUpload = async () => {
    if (!arquivoSelecionado) {
      toast.error("Selecione um arquivo");
      return;
    }
    if (!novoArquivo.nome.trim()) {
      toast.error("Informe um nome");
      return;
    }
    if (!novoArquivo.descricao.trim()) {
      toast.error("Informe a descrição para a IA");
      return;
    }
    setUploading(true);
    try {
      const ext = arquivoSelecionado.name.split(".").pop();
      const path = `${Date.now()}-${Math.random().toString(36).slice(2)}.${ext}`;
      console.log("Iniciando upload para:", path, "Tamanho:", arquivoSelecionado.size);

      const { error: upErr, data } = await supabase.storage
        .from("agente-arquivos")
        .upload(path, arquivoSelecionado);
      console.log("Resposta upload:", { upErr, data });

      if (upErr) {
        console.error("Erro detalhado:", upErr);
        throw new Error(`Erro ao fazer upload: ${upErr.message}`);
      }

      const {
        data: { publicUrl },
      } = supabase.storage.from("agente-arquivos").getPublicUrl(path);
      console.log("URL pública:", publicUrl);

      const { error: insErr } = await supabase.from("agente_arquivos").insert({
        nome: novoArquivo.nome.trim(),
        descricao: novoArquivo.descricao.trim(),
        tipo: novoArquivo.tipo,
        url: publicUrl,
        storage_path: path,
        ativo: true,
        ordem: arquivos.length,
      });
      if (insErr) throw new Error(`Erro ao salvar no banco: ${insErr.message}`);

      toast.success("Arquivo adicionado!");
      setNovoArquivo({ nome: "", descricao: "", tipo: "imagem" });
      setArquivoSelecionado(null);
      if (fileInputRef.current) fileInputRef.current.value = "";
      queryClient.invalidateQueries({ queryKey: ["agente-arquivos"] });
    } catch (e: any) {
      console.error("Erro completo:", e);
      toast.error(e.message);
    } finally {
      setUploading(false);
    }
  };

  const tabs = [
    { id: "simulador-v2", label: "Conversas" },
    { id: "voz-v2", label: "Voz e áudio" },
    { id: "piloto-v2", label: "Teste individual" },
    { id: "treinamento", label: "Treinamento" },
    { id: "botoes", label: "Campanhas" },
    { id: "instrucoes", label: "Avançado" },
  ] as const;
  const legacyTabs = [
    {id:"instrucoes",label:"Agente atual"},
    {id:"modulos",label:"Conhecimento atual"},
    {id:"arquivos",label:"Arquivos"},
    {id:"webhook",label:"Conexão Meta"},
    {id:"simulador",label:"Teste anterior"},
    {id:"auditoria",label:"Auditoria anterior"},
  ] as const;

  return (
    <div className={`flex flex-col h-full ${t.settingsPanel}`}>
      {/* Header */}
      <div className={`flex items-center gap-4 px-4 py-4 ${t.sidebarHeader}`}>
        <button onClick={onClose} className={`p-1.5 rounded-full hover:bg-black/10 ${t.text}`}>
          <ChevronLeft size={20} />
        </button>
        <div className="flex-1 min-w-0"><div className={`font-semibold text-base ${t.text}`}>Configurações do WhatsApp</div><div className={`text-xs ${t.textSub}`}>IA 2.0 · testes e atendimento</div></div>
        <span className={`shrink-0 rounded-full px-2.5 py-1 text-xs font-medium ${config?.ativo===true?(dark?"bg-emerald-900 text-emerald-200":"bg-emerald-100 text-emerald-800"):config?.ativo===false?(dark?"bg-[#34434c] text-[#e9edef]":"bg-slate-200 text-slate-800"):t.textSub}`}>{config?.ativo===true?"IA atual ativa":config?.ativo===false?"IA geral pausada":"Status indisponível"}</span>
      </div>

      {/* Tabs */}
      <div className={`shrink-0 border-b px-3 py-2 ${t.divider}`}>
        <div className="flex flex-wrap gap-1.5" aria-label="Configurações do WhatsApp">
          {tabs.map(tb => {
            const selected = tb.id === "instrucoes" ? advanced : tab === tb.id;
            return <button key={tb.id} type="button" aria-pressed={selected} onClick={() => setTab(tb.id)}
              className={`rounded-lg px-3 py-2.5 text-sm font-semibold transition-colors ${selected ? "bg-[#007c66] text-white" : dark ? "text-[#d1d7db] hover:bg-[#202c33]" : "text-[#42545c] hover:bg-white"}`}>{tb.label}</button>;
          })}
        </div>
      </div>
      <div className="flex-1 min-h-0 overflow-y-auto p-3 sm:p-5 space-y-4">
        {advanced && <div className={`rounded-xl border p-3 space-y-3 ${t.settingsCard}`}>
          <div className={`text-sm font-semibold ${t.text}`}>Configurações do atendimento atual e ferramentas anteriores</div>
          <p className={`text-xs ${t.textSub}`}>Mantidas para compatibilidade, suporte e histórico. Não configuram diretamente a IA 2.0.</p>
          <div className="flex flex-wrap gap-2">
            {legacyTabs.map(tb=><button key={tb.id} type="button" aria-pressed={tab===tb.id} onClick={()=>setTab(tb.id)}
              className={`rounded-lg border px-3 py-2 text-xs font-medium ${tab===tb.id?"bg-[#007c66] border-[#007c66] text-white":t.settingsInput}`}>{tb.label}</button>)}
          </div>
        </div>}
        {tab === "simulador" && <WhatsAppIAAssistant dark={dark}/>}
        {tab === "simulador-v2" && <WhatsAppIAV2Simulator dark={dark}/>}
        {tab === "voz-v2" && <WhatsAppIAV2Voice dark={dark}/>}
        {tab === "piloto-v2" && <WhatsAppIAV2Pilot dark={dark}/>}
        {tab === "auditoria" && <WhatsAppIAAudit dark={dark}/>}
        {tab === "treinamento" && <><div className={`rounded-lg border p-3 text-sm ${t.settingsCard} ${t.text}`}>Central de treinamento existente — as correções ainda não treinam automaticamente a IA 2.0.</div><WhatsAppTrainingCenter/></>}
        {tab === "botoes" && <WhatsAppCampaignActions/>}
        {/* ── Instruções ── */}
        {tab === "instrucoes" && config && (
          <>
            {/* Toggle ativo */}
            <div
              className={`flex items-center justify-between p-4 rounded-xl border ${t.settingsCard}`}
            >
              <div>
                <p className={`text-sm font-semibold ${t.text}`}>Agente ativo</p>
                <p className={`text-xs ${t.textSub}`}>Saborosa responde automaticamente</p>
              </div>
              <Switch
                checked={config.ativo}
                disabled={togglingIA}
                onCheckedChange={onToggleIA}
                className="data-[state=checked]:bg-[#00a884]"
              />
            </div>

            {/* Modo Treino */}
            <div
              className={`rounded-xl border p-4 space-y-3 ${config.modo_treino ? (dark ? "border-yellow-600 bg-yellow-900/20" : "border-yellow-300 bg-yellow-50") : t.settingsCard}`}
            >
              <div className="flex items-center justify-between">
                <div>
                  <p
                    className={`text-sm font-semibold flex items-center gap-1.5 ${config.modo_treino ? "text-yellow-500" : t.text}`}
                  >
                    🎓 Modo Treino
                    {config.modo_treino && (
                      <span className="text-[10px] bg-yellow-500 text-white px-1.5 py-0.5 rounded-full font-bold animate-pulse">
                        ATIVO
                      </span>
                    )}
                  </p>
                  <p className={`text-xs ${t.textSub}`}>Ensine a IA conversando pelo WhatsApp</p>
                </div>
                <Switch
                  checked={!!config.modo_treino}
                  onCheckedChange={(v) => setConfig({ ...config, modo_treino: v })}
                  className="data-[state=checked]:bg-yellow-500"
                />
              </div>

              {config.modo_treino && (
                <div className="space-y-2 animate-in fade-in duration-200">
                  <div
                    className={`text-[11px] rounded-lg px-3 py-2.5 leading-relaxed ${dark ? "bg-yellow-900/30 text-yellow-300" : "bg-yellow-50 text-yellow-800"} border ${dark ? "border-yellow-700" : "border-yellow-200"}`}
                  >
                    <p className="font-bold mb-1">Como funciona:</p>
                    <p>1. Informe seu número abaixo e salve</p>
                    <p>2. No WhatsApp, converse normalmente com a Saborosa</p>
                    <p>3. Envie qualquer instrução e ela salva como módulo</p>
                    <p className="mt-1.5 font-bold">Comandos especiais:</p>
                    <p>
                      <code className="bg-black/10 px-1 rounded">#ver</code> — ver módulos recentes
                    </p>
                    <p>
                      <code className="bg-black/10 px-1 rounded">#testar</code> — ela responde como
                      cliente
                    </p>
                    <p>
                      <code className="bg-black/10 px-1 rounded">#sair</code> — desativa o modo
                      treino
                    </p>
                  </div>
                  <div>
                    <label className={`text-[10px] font-bold uppercase ${t.settingsLabel}`}>
                      Seu número (com DDI, sem +)
                    </label>
                    <input
                      value={config.treinador_telefone ?? ""}
                      onChange={(e) =>
                        setConfig({
                          ...config,
                          treinador_telefone: e.target.value.replace(/\D/g, ""),
                        })
                      }
                      placeholder="Ex: 5547997391514"
                      className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm outline-none focus:ring-1 focus:ring-yellow-500 ${t.settingsInput}`}
                    />
                  </div>
                </div>
              )}
            </div>

            <div className={`rounded-xl border p-4 space-y-3 ${t.settingsCard}`}>
              <div>
                <label
                  className={`text-[10px] font-bold uppercase tracking-wider ${t.settingsLabel}`}
                >
                  Nome da assistente
                </label>
                <input
                  value={config.nome_agente}
                  onChange={(e) => setConfig({ ...config, nome_agente: e.target.value })}
                  className={`mt-1 w-full rounded-lg border px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-[#00a884]/40 ${t.settingsInput}`}
                />
              </div>
              <div>
                <div className="flex justify-between items-center mb-1">
                  <label
                    className={`text-[10px] font-bold uppercase tracking-wider ${t.settingsLabel}`}
                  >
                    System Prompt
                  </label>
                  <span className={`text-[10px] ${t.textSub}`}>
                    {config.system_prompt?.length ?? 0} chars
                  </span>
                </div>
                <div
                  className={`text-[10px] rounded-lg px-3 py-2 mb-2 flex gap-1.5 items-start ${dark ? "bg-[#1b3a2d] text-[#5cad8a]" : "bg-[#f0fff8] text-[#128c7e]"}`}
                >
                  <Info size={11} className="shrink-0 mt-0.5" />
                  Cardápio, bairros, formas de pagamento e arquivos são injetados automaticamente.
                </div>
                <textarea
                  value={config.system_prompt}
                  onChange={(e) => setConfig({ ...config, system_prompt: e.target.value })}
                  rows={14}
                  className={`w-full rounded-lg border px-3 py-2 text-xs font-mono outline-none focus:ring-2 focus:ring-[#00a884]/40 resize-none leading-relaxed ${t.settingsInput}`}
                />
              </div>
              <button
                onClick={saveConfig}
                disabled={saving}
                className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[#00a884] text-white text-sm font-semibold hover:bg-[#008f72] transition-all disabled:opacity-60"
              >
                {saving ? <Loader2 size={15} className="animate-spin" /> : <Save size={15} />}
                Salvar
              </button>
            </div>
          </>
        )}

        {/* ── Módulos ── */}
        {tab === "modulos" && <AbaModulos dark={dark} />}

        {/* ── Arquivos ── */}
        {tab === "arquivos" && (
          <>
            <div className={`rounded-xl border p-4 space-y-3 ${t.settingsCard}`}>
              <p className={`text-sm font-semibold ${t.text}`}>Adicionar arquivo</p>
              <p className={`text-xs ${t.textSub}`}>
                A <strong>descrição</strong> é usada pela IA para decidir quando enviar o arquivo.
              </p>

              <div
                onClick={() => fileInputRef.current?.click()}
                className={`border-2 border-dashed rounded-xl p-5 text-center cursor-pointer transition-all hover:border-[#00a884] ${dark ? "border-[#2a3942]" : "border-[#e9edef]"}`}
              >
                {arquivoSelecionado ? (
                  <p className={`text-sm ${t.text}`}>{arquivoSelecionado.name}</p>
                ) : (
                  <>
                    <Upload size={22} className={`mx-auto mb-1 ${t.textSub}`} />
                    <p className={`text-xs ${t.textSub}`}>
                      Clique para selecionar imagem, PDF ou documento
                    </p>
                  </>
                )}
              </div>
              <input
                ref={fileInputRef}
                type="file"
                className="hidden"
                accept="image/*,.pdf,.doc,.docx"
                onChange={handleFileChange}
              />

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className={`text-[10px] font-bold uppercase ${t.settingsLabel}`}>
                    Nome
                  </label>
                  <input
                    value={novoArquivo.nome}
                    onChange={(e) => setNovoArquivo((p) => ({ ...p, nome: e.target.value }))}
                    placeholder="Ex: Cardápio PDF"
                    className={`mt-1 w-full rounded-lg border px-3 py-2 text-xs outline-none focus:ring-1 focus:ring-[#00a884] ${t.settingsInput}`}
                  />
                </div>
                <div>
                  <label className={`text-[10px] font-bold uppercase ${t.settingsLabel}`}>
                    Tipo
                  </label>
                  <select
                    value={novoArquivo.tipo}
                    onChange={(e) => setNovoArquivo((p) => ({ ...p, tipo: e.target.value }))}
                    className={`mt-1 w-full rounded-lg border px-3 py-2 text-xs outline-none focus:ring-1 focus:ring-[#00a884] ${t.settingsInput}`}
                  >
                    <option value="imagem">🖼️ Imagem</option>
                    <option value="pdf">📄 PDF</option>
                    <option value="documento">📎 Documento</option>
                  </select>
                </div>
              </div>
              <textarea
                value={novoArquivo.descricao}
                onChange={(e) => setNovoArquivo((p) => ({ ...p, descricao: e.target.value }))}
                placeholder="Quando a IA deve enviar este arquivo? Ex: Cardápio completo em PDF. Enviar quando cliente pedir o cardápio."
                rows={2}
                className={`w-full rounded-lg border px-3 py-2 text-xs outline-none focus:ring-1 focus:ring-[#00a884] resize-none ${t.settingsInput}`}
              />
              <button
                onClick={handleUpload}
                disabled={uploading || !arquivoSelecionado}
                className="w-full flex items-center justify-center gap-2 py-2.5 rounded-xl bg-[#00a884] text-white text-sm font-semibold hover:bg-[#008f72] transition-all disabled:opacity-60"
              >
                {uploading ? <Loader2 size={14} className="animate-spin" /> : <Upload size={14} />}{" "}
                Enviar arquivo
              </button>
            </div>

            {/* Lista */}
            {loadingArquivos ? (
              <div className="flex justify-center py-6">
                <Loader2 className="animate-spin text-[#00a884]" size={20} />
              </div>
            ) : arquivos.length === 0 ? (
              <p className={`text-center text-sm py-8 ${t.textSub}`}>Nenhum arquivo ainda.</p>
            ) : (
              <div className={`rounded-xl border overflow-hidden ${t.settingsCard}`}>
                {(arquivos as any[]).map((arq, i) => (
                  <div
                    key={arq.id}
                    className={`flex items-center gap-3 px-4 py-3 ${i > 0 ? `border-t ${t.divider}` : ""} ${!arq.ativo ? "opacity-40" : ""}`}
                  >
                    <div
                      className={`h-10 w-10 rounded-xl flex items-center justify-center shrink-0 ${dark ? "bg-[#2a3942]" : "bg-[#f0f2f5]"} overflow-hidden`}
                    >
                      {arq.tipo === "imagem" ? (
                        <img src={arq.url} className="h-full w-full object-cover" alt="" />
                      ) : arq.tipo === "pdf" ? (
                        <FileText size={18} className="text-red-400" />
                      ) : (
                        <File size={18} className={t.textSub} />
                      )}
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className={`text-xs font-semibold truncate ${t.text}`}>{arq.nome}</p>
                      <p className={`text-[10px] truncate ${t.textSub}`}>{arq.descricao}</p>
                    </div>
                    <div className="flex gap-1.5">
                      <button
                        onClick={() =>
                          toggleAtivoMutation.mutate({ id: arq.id, ativo: !arq.ativo })
                        }
                        className={`p-1.5 rounded-lg ${arq.ativo ? "text-[#00a884]" : t.textSub}`}
                      >
                        {arq.ativo ? <Eye size={14} /> : <EyeOff size={14} />}
                      </button>
                      <button
                        onClick={() =>
                          confirm(`Remover "${arq.nome}"?`) &&
                          deleteMutation.mutate({ id: arq.id, storagePath: arq.storage_path })
                        }
                        className="p-1.5 rounded-lg text-red-400"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </>
        )}

        {/* ── Técnico / Webhook ── */}
        {tab === "webhook" && (
          <>
            <div className={`rounded-xl border p-4 space-y-3 ${t.settingsCard}`}>
              <p className={`text-sm font-semibold ${t.text}`}>Webhook Meta</p>
              {[
                {
                  label: "URL de Callback",
                  val: `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/whatsapp-agent`,
                },
                { label: "Verify Token", val: "saborosamente-webhook-2026" },
                {
                  label: "Campos assinados",
                  val: "messages, history, smb_app_state_sync, smb_message_echoes",
                },
              ].map((row) => (
                <div key={row.label}>
                  <label className={`text-[10px] font-bold uppercase ${t.settingsLabel}`}>
                    {row.label}
                  </label>
                  <div
                    className={`mt-1 font-mono text-[11px] rounded-lg border px-3 py-2 break-all select-all ${t.settingsInput}`}
                  >
                    {row.val}
                  </div>
                </div>
              ))}
            </div>
            <div className={`rounded-xl border p-4 space-y-3 ${t.settingsCard}`}>
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className={`text-sm font-semibold ${t.text}`}>WhatsApp Coexistence</p>
                  <p className={`text-xs ${t.textSub}`}>
                    Business App + Cloud API no mesmo número
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => atualizarCoexistencia()}
                  className={`rounded-lg border px-3 py-1.5 text-xs font-semibold ${t.settingsInput}`}
                >
                  Atualizar
                </button>
              </div>

              {carregandoCoexistencia ? (
                <div className={`flex items-center gap-2 text-xs ${t.textSub}`}>
                  <Loader2 size={14} className="animate-spin" /> Consultando Meta…
                </div>
              ) : coexistencia?.success ? (
                <>
                  <div
                    className={`rounded-lg border px-3 py-2 text-xs ${
                      coexistencia?.is_on_biz_app
                        ? dark
                          ? "border-green-700 bg-green-900/20 text-green-300"
                          : "border-green-200 bg-green-50 text-green-700"
                        : dark
                          ? "border-amber-700 bg-amber-900/20 text-amber-300"
                          : "border-amber-200 bg-amber-50 text-amber-700"
                    }`}
                  >
                    <strong>
                      {coexistencia?.is_on_biz_app
                        ? "✓ WhatsApp Business conectado"
                        : "Ainda não está em Coexistence"}
                    </strong>
                    <div className="mt-1 opacity-80">
                      {coexistencia?.display_phone_number || "Número não informado"}
                      {coexistencia?.platform_type ? ` · ${coexistencia.platform_type}` : ""}
                    </div>
                  </div>

                  {coexistencia?.is_on_biz_app && (
                    <div className="rounded-lg border border-current/15 px-3 py-2 text-[11px] leading-relaxed">
                      {ultimaSincronizacaoHistorico?.tipo === "coexistencia_history_sync"
                        ? <p>
                            <strong>Histórico recebido da Meta:</strong>{" "}
                            {new Date(ultimaSincronizacaoHistorico.created_at).toLocaleString("pt-BR")}.
                            {Number.isFinite(Number(ultimaSincronizacaoHistorico.detalhe?.progress))
                              ? " Progresso informado: "+ultimaSincronizacaoHistorico.detalhe.progress+"%." : ""}
                            {Number(ultimaSincronizacaoHistorico.detalhe?.mensagens)>0
                              ? " Mensagens no último lote: "+ultimaSincronizacaoHistorico.detalhe.mensagens+"." : ""}
                          </p>
                        : ultimaSincronizacaoHistorico?.tipo === "coexistencia_history_sync_erro"
                        ? <p className="text-amber-500"><strong>A Meta recusou a sincronização:</strong> confira
                            a autorização de compartilhamento do histórico no WhatsApp Business e as limitações de prazo.</p>
                        : <p><strong>Nenhum lote de histórico antigo recebido da Meta neste site.</strong>{" "}
                            A conexão com a API não importa automaticamente conversas anteriores sem uma sincronização autorizada.
                          </p>}
                      <p className="mt-1 opacity-75">Se a sincronização não estiver disponível, abra a conversa
                        na central e use <strong>Histórico antigo</strong> para importar a exportação .txt sem mídia.</p>
                    </div>
                  )}

                  {coexistencia?.is_on_biz_app && (
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <button
                        type="button"
                        disabled={!!sincronizandoCoexistencia}
                        onClick={() => iniciarSyncCoexistencia("smb_app_state_sync")}
                        className="rounded-lg bg-[#00a884] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
                      >
                        {sincronizandoCoexistencia === "smb_app_state_sync"
                          ? "Sincronizando…"
                          : "Sincronizar contatos"}
                      </button>
                      <button
                        type="button"
                        disabled={!!sincronizandoCoexistencia}
                        onClick={() => iniciarSyncCoexistencia("history")}
                        className="rounded-lg bg-[#00a884] px-3 py-2 text-xs font-semibold text-white disabled:opacity-50"
                      >
                        {sincronizandoCoexistencia === "history"
                          ? "Sincronizando…"
                          : "Sincronizar histórico"}
                      </button>
                    </div>
                  )}
                </>
              ) : (
                <p className={`text-xs leading-relaxed ${t.textSub}`}>
                  Não foi possível consultar o status agora. Depois que concluirmos o onboarding
                  na Meta, use “Atualizar” para confirmar a conexão.
                </p>
              )}

              <p className={`text-[11px] leading-relaxed ${t.textSub}`}>
                Mensagens enviadas pelo WhatsApp Business/Web serão espelhadas aqui e a conversa
                será colocada automaticamente em modo humano para a IA não responder por cima.
              </p>
            </div>
            <div className={`rounded-xl border p-4 space-y-2 ${t.settingsCard}`}>
              <p className={`text-sm font-semibold flex items-center gap-1.5 text-red-400`}>
                <AlertTriangle size={14} /> Segurança
              </p>
              <p className={`text-[11px] leading-relaxed ${t.textSub}`}>
                Nunca compartilhe o WHATSAPP_TOKEN publicamente. Se exposto, revogue imediatamente
                em Meta for Developers e gere um novo token permanente.
              </p>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

// Renderiza mídia recebida do WhatsApp usando URL assinada do bucket privado.
function MidiaRecebida({ msg, dark }: { msg: any; dark: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  const [erro, setErro] = useState(false);

  useEffect(() => {
    let ativo = true;
    const path = msg?.media_path;
    if (!path) return () => { ativo = false; };

    supabase.storage
      .from("whatsapp-midias")
      .createSignedUrl(path, 60 * 60)
      .then(({ data, error }) => {
        if (!ativo) return;
        if (error || !data?.signedUrl) setErro(true);
        else setUrl(data.signedUrl);
      });

    return () => { ativo = false; };
  }, [msg?.media_path]);

  if (!msg?.media_path) return null;
  if (erro) {
    return <div className={`text-xs opacity-60 mt-1 ${dark ? "text-[#8696a0]" : "text-[#667781]"}`}>Mídia indisponível</div>;
  }
  if (!url) {
    return <div className={`text-xs opacity-60 mt-1 ${dark ? "text-[#8696a0]" : "text-[#667781]"}`}>Carregando mídia…</div>;
  }

  const tipo = String(msg.media_type || "").toLowerCase();
  const mime = String(msg.mime_type || "").toLowerCase();

  if (tipo === "image" || mime.startsWith("image/")) {
    return (
      <a href={url} target="_blank" rel="noreferrer" className="block mt-1">
        <img src={url} alt="Imagem recebida" className="max-w-full max-h-[360px] rounded-xl object-contain cursor-pointer" loading="lazy" />
      </a>
    );
  }

  if (tipo === "audio" || tipo === "voice" || mime.startsWith("audio/")) {
    return <audio className="w-full min-w-[240px] mt-1" controls preload="metadata" src={url} />;
  }

  return (
    <a href={url} target="_blank" rel="noreferrer" className="flex items-center gap-2 mt-1 rounded-lg px-3 py-2 bg-black/10 hover:bg-black/15 transition-colors">
      <FileText size={18} />
      <span className="text-xs font-semibold">Abrir documento</span>
    </a>
  );
}

function MidiaEnviada({ msg }: { msg: any }) {
  const url = String(msg?.media_url || "");
  if (!url) return null;
  const tipo = String(msg?.media_type || "").toLowerCase();
  const mime = String(msg?.mime_type || "").toLowerCase();
  if (tipo === "image" || mime.startsWith("image/")) {
    return <a href={url} target="_blank" rel="noreferrer" className="block mt-1"><img src={url} alt={msg.media_name || "Imagem enviada"} className="max-w-full max-h-[360px] rounded-xl object-contain" /></a>;
  }
  if (tipo === "video" || mime.startsWith("video/")) {
    return <video src={url} controls preload="metadata" className="max-w-full max-h-[360px] rounded-xl mt-1" />;
  }
  if (tipo === "audio" || mime.startsWith("audio/")) {
    return <audio src={url} controls preload="metadata" className="max-w-full mt-1" />;
  }
  return <a href={url} target="_blank" rel="noreferrer" className="flex items-center gap-2 mt-1 rounded-lg px-3 py-2 bg-black/10 hover:bg-black/15"><FileText size={18}/><span className="text-xs font-semibold truncate">{msg.media_name || "Abrir arquivo"}</span></a>;
}

const EMOJIS_RAPIDOS = [
  "😊","😍","🥰","😋","😄","😂","😉","🤩","😅","🙏",
  "👍","👏","🙌","💚","❤️","✨","🎉","🔥","✅","👀",
  "🍽️","🥗","🍲","🥘","🍝","🥩","🍗","🥔","🥦","🧊",
  "🚚","📦","🛒","💳","💰","📍","📅","⏰","📲","💬",
];

// Session storage is scoped to the browser tab; keep unsent drafts across remounts.
function lerEstadoWhatsApp<T>(key: string, fallback: T): T {
  try { const raw = sessionStorage.getItem(key); return raw === null ? fallback : JSON.parse(raw) as T; } catch { return fallback; }
}
function salvarEstadoWhatsApp(key: string, value: unknown) {
  try { if (value === null || value === "") sessionStorage.removeItem(key); else sessionStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ }
}

// ── Tela de chat de uma conversa ──────────────────────────────────────────────
function ChatView({ conversa, dark, onBack, onToggleModo, iaAtiva, business }: any) {
  const t = dark ? DARK : LIGHT;
  const queryClient = useQueryClient();
  const estado = business.mapa.get(conversa.id) ?? estadoPadrao(conversa.id);
  const { data: usuarioLogado } = useQuery({
    queryKey: ["wa-business-usuario-logado"],
    queryFn: async () => {
      const { data, error } = await supabase.auth.getUser();
      if (error) throw error;
      return data.user;
    },
    staleTime: 5 * 60_000,
  });
  const responsavelOutro = !!estado.responsavel_id && estado.responsavel_id !== usuarioLogado?.id;
  const nomeResponsavel = business.equipe.find((item: any) => item.id === estado.responsavel_id)?.nome || "Outro atendente";
  const draftChatKey = "sm:wa:chat:" + conversa.id;
  const [msgText, setMsgTextState] = useState<string>(()=>lerEstadoWhatsApp(draftChatKey,""));
  const setMsgText = (value: string | ((previous: string)=>string)) => {
    setMsgTextState(previous => { const next = typeof value === "function" ? value(previous) : value; salvarEstadoWhatsApp(draftChatKey,next); return next; });
  };
  const [assistenteAberto, setAssistenteAberto] = useState(false);
  type SalesDialogState = { mode: "catalog" | "order"; item?: CatalogOrderItem; items?: CatalogOrderItem[] } | null;
  const salesKey = "sm:wa:sales:" + conversa.id;
  const [salesDialog, setSalesDialogState] = useState<SalesDialogState>(()=>lerEstadoWhatsApp(salesKey,null));
  const setSalesDialog = (value: SalesDialogState) => { salvarEstadoWhatsApp(salesKey,value?.mode==="order"?{mode:"order"}:null);setSalesDialogState(value); };
  const [modeloSelecionado, setModeloSelecionado] = useState("");
  const [confirmouAutorizacao, setConfirmouAutorizacao] = useState(false);
  const [enviandoModelo, setEnviandoModelo] = useState(false);
  const [buscaMsg, setBuscaMsg] = useState("");
  const [mostrarBuscaMsg, setMostrarBuscaMsg] = useState(false);
  const [sending, setSending] = useState(false);
  const [emojiAberto, setEmojiAberto] = useState(false);
  const [anexoFile, setAnexoFile] = useState<File | null>(null);
  const [anexoPreview, setAnexoPreview] = useState<string | null>(null);
  const [replyTo, setReplyTo] = useState<{ id: string; preview: string } | null>(null);
  const [transcrevendoPath, setTranscrevendoPath] = useState<string | null>(null);
  const [reagirEm, setReagirEm] = useState<string | null>(null);
  const [enviandoReacao, setEnviandoReacao] = useState(false);
  const [gravando, setGravando] = useState(false);
  const gravadorRef = useRef<MediaRecorder | null>(null);
  const gravacaoChunks = useRef<Blob[]>([]);
  const streamGravacaoRef = useRef<MediaStream | null>(null);
  const anexoInputRef = useRef<HTMLInputElement>(null);
  const [editandoNome, setEditandoNome] = useState(false);
  const [nomeEditado, setNomeEditado] = useState(conversa.nome || "");
  const [salvandoNome, setSalvandoNome] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const mensagensDaConversa: any[] = conversa.mensagens ?? [];
  // IA usa a janela curta; a interface recupera mensagens anteriores por ID.
  const { data: paginasHistorico, hasNextPage, fetchNextPage, isFetchingNextPage } = useInfiniteQuery({
    queryKey: ["whatsapp-historico", conversa.id],
    initialPageParam: null as number | null,
    queryFn: async ({ pageParam }) => {
      let query = (supabase as any).from("whatsapp_mensagens_historico")
        .select("id,mensagem").eq("conversa_id", conversa.id)
        .order("id", { ascending: false }).limit(100);
      if (pageParam !== null) query = query.lt("id", pageParam);
      const { data, error } = await query;
      if (error?.code === "42P01" || error?.code === "PGRST205") return [];
      if (error) throw error;
      return (data ?? []) as { id: number; mensagem: any }[];
    },
    getNextPageParam: (ultima) => ultima.length === 100 ? ultima[ultima.length - 1].id : undefined,
    enabled: !!conversa.id && !conversa.somenteCampanha,
    staleTime: 15_000,
  });
  const { data: interacoes = [] } = useQuery({
    queryKey: ["whatsapp-interacoes", conversa.id],
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("whatsapp_interacoes")
        .select("whatsapp_message_id,tipo,titulo,identificador,mensagem_origem_id,recebido_em")
        .eq("conversa_id", conversa.id).order("recebido_em", { ascending: true }).limit(1000);
      if (error?.code === "42P01" || error?.code === "PGRST205") return [];
      if (error) throw error;
      return (data ?? []) as InteracaoWhatsApp[];
    },
    enabled: !!conversa.id && !conversa.somenteCampanha,
    refetchInterval: 8000,
  });
  const { data: transcricoes = [] } = useQuery({
    queryKey: ["wa-transcricoes", conversa.id],
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("whatsapp_transcricoes")
        .select("media_path,transcricao").eq("conversa_id", conversa.id);
      if (error) throw error;
      return (data ?? []) as { media_path: string; transcricao: string }[];
    },
    enabled: !conversa.somenteCampanha && !!conversa.id,
    staleTime: 60000,
  });
  const transcricoesPorPath = new Map(transcricoes.map((r) => [r.media_path, r.transcricao]));
  const transcreverAudioRecebido = async (path: string) => {
    if (transcrevendoPath) return;
    setTranscrevendoPath(path);
    try {
      const { data, error } = await supabase.functions.invoke("whatsapp-transcrever", {
        body: { conversa_id: conversa.id, media_path: path },
      });
      if (error || data?.error || !data?.transcricao) {
        throw new Error(data?.error || error?.message || "Não foi possível transcrever.");
      }
      await queryClient.invalidateQueries({ queryKey: ["wa-transcricoes", conversa.id] });
      toast.success("Áudio transcrito e salvo na ficha de atendimento.");
    } catch (error: any) {
      toast.error(error.message || "Falha na transcrição.");
    } finally {
      setTranscrevendoPath(null);
    }
  };

  const { data: reacoes = [] } = useQuery({
    queryKey: ["whatsapp-reacoes", conversa.id],
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("whatsapp_reacoes")
        .select("mensagem_destino_id,emoji,remetente").eq("conversa_id", conversa.id);
      if (error?.code === "42P01" || error?.code === "PGRST205") return [];
      if (error) throw error;
      return (data ?? []) as { mensagem_destino_id: string; emoji: string; remetente: string }[];
    },
    enabled: !!conversa.id && !conversa.somenteCampanha,
    refetchInterval: 8000,
  });
  const arquivadas = (paginasHistorico?.pages ?? []).flat()
    .sort((a,b) => a.id - b.id).map((item) => item.mensagem);
  const mensagensCompletas = juntarHistoricoWhatsApp(arquivadas, mensagensDaConversa, interacoes);
  const idsRecibos = [...new Set(mensagensCompletas
    .map((msg) => String(msg.whatsapp_message_id ?? "")).filter((id) => id.startsWith("wamid.")))].slice(-100);
  const { data: recibos = [] } = useQuery({
    queryKey: ["whatsapp-recibos", conversa.id, idsRecibos.join("|")],
    queryFn: async () => {
      const { data, error } = await (supabase as any).from("whatsapp_recibos")
        .select("whatsapp_message_id,status,error_code,error_message").in("whatsapp_message_id", idsRecibos);
      if (error?.code === "42P01" || error?.code === "PGRST205") return [];
      if (error) throw error;
      return (data ?? []) as { whatsapp_message_id: string; status: string; error_code?: number; error_message?: string }[];
    },
    enabled: idsRecibos.length > 0 && !conversa.somenteCampanha,
    refetchInterval: 8000,
  });
  const recibosPorId = new Map(
    (recibos as { whatsapp_message_id: string; status: string; error_code?: number; error_message?: string }[])
      .map((r) => [r.whatsapp_message_id, r]),
  );
  const reacoesPorMensagem = new Map<string,string[]>();
  for (const reacao of reacoes) {
    reacoesPorMensagem.set(reacao.mensagem_destino_id, [
      ...(reacoesPorMensagem.get(reacao.mensagem_destino_id) ?? []), reacao.emoji,
    ]);
  }
  useEffect(() => {
    void queryClient.invalidateQueries({ queryKey: ["whatsapp-historico", conversa.id] });
  }, [conversa.id, conversa.ultima_msg, queryClient]);
  const telefoneNormalizado = String(conversa.telefone ?? "").replace(/\D/g, "");
  const telefoneBusca = telefoneNormalizado.startsWith("55") ? telefoneNormalizado.slice(2) : telefoneNormalizado;
  const somenteCampanha = conversa.somenteCampanha === true;
  const isHumano = !iaAtiva || conversa.modo === "humano";
  const ultimaRespostaCliente = mensagensCompletas
    .filter((msg) => msg.role === "user" && msg.timestamp)
    .map((msg) => Date.parse(String(msg.timestamp)))
    .filter(Number.isFinite)
    .reduce((ultima, instante) => Math.max(ultima, instante), 0);
  const [relogioJanela, setRelogioJanela] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setRelogioJanela(Date.now()), 15000);
    const atualizar = () => setRelogioJanela(Date.now());
    window.addEventListener("focus", atualizar);
    return () => { window.clearInterval(timer); window.removeEventListener("focus", atualizar); };
  }, []);
  const restanteJanela = ultimaRespostaCliente ? Math.max(0, ultimaRespostaCliente + 86400000 - Math.max(relogioJanela, Date.now())) : 0;
  const janela24hEncerrada = restanteJanela <= 0;
  const minutosJanela = Math.ceil(restanteJanela / 60000);
  const { data: modelosDisponiveis = [], isLoading: carregandoModelos } = useQuery({
    queryKey: ["whatsapp-modelos-simples"],
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke("whatsapp-templates");
      if (error) throw error;
      if (data?.error) throw new Error(String(data.error));
      return ((data?.templates ?? []) as any[]).filter((modelo) =>
        modelo.status === "APPROVED" && modelo.language === "pt_BR"
        && ["MARKETING", "UTILITY"].includes(modelo.category)
        && Number(modelo.numVars) === 0
        && (!modelo.headerFormat || modelo.headerFormat === "TEXT")
        && Array.isArray(modelo.buttons)
        && !modelo.buttons.some((botao: any) => /\{\{\d+\}\}/.test(String(botao.url ?? "")))
      );
    },
    enabled: isHumano && janela24hEncerrada && !somenteCampanha,
    staleTime: 60_000,
    retry: false,
  });
  const modeloAtual = (modelosDisponiveis as any[]).find((modelo) =>
    `${modelo.name}:${modelo.language}` === modeloSelecionado
  );
  useEffect(() => {
    setModeloSelecionado("");
    setConfirmouAutorizacao(false);
  }, [conversa.id]);

  // Contexto comercial do cliente: ajuda quem assume a conversa sem precisar
  // abrir outra tela para descobrir se é cliente recorrente, quanto já comprou
  // e qual foi o último pedido.
  const { data: pedidosCliente = [] } = useQuery({
    queryKey: ["whatsapp-contexto-cliente", telefoneBusca],
    queryFn: async () => {
      if (!telefoneBusca) return [];
      const { data, error } = await supabase
        .from("pedidos")
        .select("id,status,valor_total,total,created_at,nome_cliente,cliente_nome,endereco,endereco_cidade,endereco_bairro,endereco_rua,endereco_numero")
        .or(`cliente_telefone.ilike.%${telefoneBusca}%,telefone_cliente.ilike.%${telefoneBusca}%`)
        .order("created_at", { ascending: false })
        .limit(50);
      if (error) throw error;
      return data ?? [];
    },
    enabled: !!telefoneBusca && !somenteCampanha,
    staleTime: 30_000,
  });

  const pedidosValidos = (pedidosCliente as any[]).filter(
    (p: any) => String(p.status ?? "").toLowerCase() !== "cancelado",
  );
  const totalGastoCliente = pedidosValidos.reduce(
    (soma: number, p: any) => soma + Number(p.valor_total ?? p.total ?? 0),
    0,
  );
  const ultimoPedidoCliente = pedidosValidos[0] ?? null;

  // Contexto de recuperação: se o cliente deixou um carrinho recentemente,
  // quem assumir o atendimento já enxerga isso sem sair da conversa.
  const { data: carrinhosCliente = [] } = useQuery({
    queryKey: ["whatsapp-carrinhos-cliente", telefoneNormalizado],
    queryFn: async () => {
      if (!telefoneNormalizado) return [];
      const semPais = telefoneNormalizado.startsWith("55") ? telefoneNormalizado.slice(2) : telefoneNormalizado;
      const comPais = telefoneNormalizado.startsWith("55") ? telefoneNormalizado : `55${telefoneNormalizado}`;
      const telefones = [...new Set([telefoneNormalizado, semPais, comPais])].filter(Boolean);
      const { data, error } = await supabase
        .from("carrinhos_abandonados")
        .select("id,status,itens,valor_total,created_at,updated_at,convertido_em,cupom_oferta")
        .in("telefone", telefones)
        .order("updated_at", { ascending: false })
        .limit(10);
      if (error) throw error;
      return data ?? [];
    },
    enabled: !!telefoneNormalizado && !somenteCampanha,
    staleTime: 30_000,
  });

  const carrinhoAtivo = (carrinhosCliente as any[]).find(
    (c: any) => !c.convertido_em && String(c.status ?? "").toLowerCase() === "abandonado",
  ) ?? null;
  const carrinhoItensQtd = Array.isArray(carrinhoAtivo?.itens) ? carrinhoAtivo.itens.length : 0;

  const pedidoEmAndamento =
    conversa.pedido_em_andamento &&
    typeof conversa.pedido_em_andamento === "object" &&
    Object.keys(conversa.pedido_em_andamento).length > 0
      ? conversa.pedido_em_andamento
      : null;

  // Quando a IA transfere para uma pessoa, ela já grava um resumo como mensagem
  // de sistema. Reaproveitamos esse texto como briefing fixo para a equipe.
  const resumoEquipeRaw = [...mensagensCompletas]
    .reverse()
    .find((m: any) => m?.role === "system" && String(m?.content ?? "").startsWith("[Resumo para equipe]"));
  const resumoEquipe = resumoEquipeRaw
    ? String(resumoEquipeRaw.content).replace(/^\[Resumo para equipe\]\s*/, "").trim()
    : "";

  // As campanhas são guardadas em tabelas próprias. Ao trazer os envios para a
  // conversa, o atendimento passa a exibir também o que a empresa enviou antes
  // de o cliente responder — inclusive campanhas disparadas antes desta tela.
  const { data: enviosDeCampanha = [] } = useQuery({
    queryKey: ["whatsapp-campanhas-do-contato", telefoneNormalizado],
    queryFn: async () => {
      const telefones = [...new Set([String(conversa.telefone ?? ""), telefoneNormalizado])].filter(Boolean);
      const { data, error } = await supabase
        .from("campanhas_whatsapp_envios")
        .select("campanha_id, status, enviado_em, created_at, mensagem_personalizada, meta_message_id, botoes_personalizados")
        .in("telefone", [...new Set(telefones.flatMap(t=>{const d=t.replace(/\D/g,"");const local=d.startsWith("55")&&[12,13].includes(d.length)?d.slice(2):d;return [t,d,local,"55"+local].filter(Boolean)}))])
        .order("enviado_em", { ascending: true });
      if (error) throw error;
      return data ?? [];
    },
    enabled: !!telefoneNormalizado,
    staleTime: 15_000,
  });

  const idsCampanhas = [...new Set(enviosDeCampanha.map((envio: any) => envio.campanha_id))];
  const { data: campanhas = [] } = useQuery({
    queryKey: ["whatsapp-campanhas-detalhes", idsCampanhas],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("campanhas_whatsapp")
        .select("id, nome, mensagem, template_config")
        .in("id", idsCampanhas);
      if (error) throw error;
      return data ?? [];
    },
    enabled: idsCampanhas.length > 0,
    staleTime: 60_000,
  });

  const campanhasPorId = new Map((campanhas as any[]).map((campanha) => [campanha.id, campanha]));
  // A campanha pode estar gravada no historico; mostra uma so vez.
  const enviosValidos = (enviosDeCampanha as any[]).filter((envio) =>
    ["enviado", "entregue", "lido"].includes(envio.status),
  );
  const statusPorCampanha = new Map(enviosValidos.map((envio) => [envio.campanha_id, envio.status]));
  const campanhasJaGravadas = new Set(
    mensagensCompletas.map((msg: any) => String(msg?.campaign_id ?? "")).filter(Boolean),
  );
  const historicoNormalizado = mensagensCompletas.map((msg: any) => {
    if (!msg?.campaign_id) return msg;
    const campanha = campanhasPorId.get(msg.campaign_id);
    const envio = enviosValidos.find(e=>e.meta_message_id && e.meta_message_id===msg.whatsapp_message_id) ?? enviosValidos.find(e=>e.campanha_id===msg.campaign_id);
    return {
      ...msg,
      content: envio?.mensagem_personalizada || (String(msg.content||"").startsWith("Aviso de entrega solicitado pelo cliente —")?"Aviso de entrega — consultando conteúdo individual…":msg.content),
      botoes_personalizados: envio?.botoes_personalizados ?? msg.botoes_personalizados,
      whatsapp_message_id: envio?.meta_message_id || msg.whatsapp_message_id,
      campaignName: campanha?.nome ?? msg.campaign_name ?? "Campanha",
      deliveryStatus: statusPorCampanha.get(msg.campaign_id) ?? msg.deliveryStatus ?? "enviado",
    };
  });
  const mensagensDeCampanha = enviosValidos
    .filter((envio) => !campanhasJaGravadas.has(String(envio.campanha_id)))
    .map((envio) => {
      const campanha = campanhasPorId.get(envio.campanha_id);
      if (!campanha) return null;
      return {
        role: "assistant",
        content: envio.mensagem_personalizada || (campanha.template_config?.aviso_entrega ? "Aviso de entrega — texto individual não registrado nesta tentativa antiga." : campanha.mensagem),
        whatsapp_message_id: envio.meta_message_id || undefined,
        campaign_id: envio.campanha_id,
        botoes_personalizados: envio.botoes_personalizados,
        timestamp: envio.enviado_em ?? envio.created_at,
        campaignName: campanha.nome || "Campanha",
        deliveryStatus: envio.status,
      };
    })
    .filter(Boolean);
  // A ordem gravada em whatsapp_conversas.mensagens é a sequência real da conversa.
  // Mensagens antigas do webhook não tinham timestamp; ordenar tudo por timestamp
  // jogava essas mensagens para 1970 e fazia todas as falas do cliente aparecerem
  // acima das nossas respostas. Preservamos a ordem do histórico e só usamos
  // ordenação cronológica quando todas as mensagens já possuem timestamp válido.
  const historicoTemTimestamps = mensagensCompletas.every((msg: any) => {
    const ts = msg?.timestamp ? new Date(msg.timestamp).getTime() : NaN;
    return Number.isFinite(ts);
  });
  const campanhasOrdenadas = [...mensagensDeCampanha].sort(
    (a: any, b: any) =>
      new Date(a?.timestamp ?? 0).getTime() - new Date(b?.timestamp ?? 0).getTime(),
  );
  const mensagens: any[] = historicoTemTimestamps
    ? [...historicoNormalizado, ...campanhasOrdenadas].sort(
        (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
      )
    : [...campanhasOrdenadas, ...historicoNormalizado];

  const ultimaMensagem = mensagens.at(-1);
  const idUltimaMensagem = ultimaMensagem?.whatsapp_message_id || ultimaMensagem?.timestamp || mensagens.length;
  useEffect(() => {
    const scroller = bottomRef.current?.parentElement;
    if (scroller) scroller.scrollTo({ top: scroller.scrollHeight, behavior: "instant" });
  }, [conversa.id, idUltimaMensagem]);

  useEffect(() => {
    setNomeEditado(conversa.nome || "");
    setEditandoNome(false);
  }, [conversa.id, conversa.nome]);

  const salvarNome = async () => {
    const nome = nomeEditado.trim();
    if (!nome) return toast.error("Informe o nome do contato.");
    if (nome === conversa.nome) return setEditandoNome(false);

    setSalvandoNome(true);
    try {
      const telefones = [...new Set([String(conversa.telefone ?? ""), telefoneNormalizado])].filter(Boolean);
      const { error: contatoError } = await supabase
        .from("contatos_lista")
        .update({ nome })
        .in("telefone", telefones);
      if (contatoError) throw contatoError;

      // Conversas criadas manualmente também guardam o nome próprio, para que
      // ele mude imediatamente na lista de chats.
      if (!somenteCampanha) {
        const { error: conversaError } = await supabase
          .from("whatsapp_conversas")
          .update({ nome })
          .eq("id", conversa.id);
        if (conversaError) throw conversaError;
      }

      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["whatsapp-conversas"] }),
        queryClient.invalidateQueries({ queryKey: ["whatsapp-contatos-das-listas"] }),
      ]);
      setEditandoNome(false);
      toast.success("Nome do contato atualizado.");
    } catch (error: any) {
      toast.error(error.message || "Não foi possível atualizar o nome.");
    } finally {
      setSalvandoNome(false);
    }
  };

  const selecionarAnexo = (file?: File) => {
    if (!file) return;
    const ehImagem = file.type.startsWith("image/");
    const ehVideo = file.type.startsWith("video/");
    const ehAudio = file.type.startsWith("audio/");
    if (ehAudio && !AUDIO_TIPOS_META.includes(file.type.split(";")[0])) {
      toast.error("Formato não suportado pela Meta. Use MP3, M4A ou OGG/Opus.");
      return;
    }
    const permitidos = ehImagem || ehVideo || ehAudio || [
      "application/pdf",
      "application/msword",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "application/vnd.ms-excel",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "text/plain",
    ].includes(file.type);
    if (!permitidos) return toast.error("Envie imagem, vídeo, PDF ou documento.");
    const limite = ehImagem ? 5 : ehVideo || ehAudio ? 16 : 20;
    if (file.size > limite * 1024 * 1024) return toast.error(`Arquivo muito grande. Limite: ${limite} MB.`);
    setAnexoFile(file);
    if (anexoPreview) URL.revokeObjectURL(anexoPreview);
    setAnexoPreview(ehImagem || ehVideo || ehAudio ? URL.createObjectURL(file) : null);
    setEmojiAberto(false);
  };

  const limparAnexo = () => {
    if (anexoPreview) URL.revokeObjectURL(anexoPreview);
    setAnexoPreview(null);
    setAnexoFile(null);
    if (anexoInputRef.current) anexoInputRef.current.value = "";
  };

  const prepararProduto = (text: string, photo?: File) => {
    if (!isHumano || janela24hEncerrada || responsavelOutro || sending) return false;
    if (anexoFile || msgText.trim()) {
      toast.info("Envie ou limpe a mensagem em edição antes de preparar um produto.");
      return false;
    }
    if (photo) selecionarAnexo(photo);
    setMsgText(text);
    return true;
  };

  const enviarModeloAprovado = async () => {
    if (enviandoModelo || responsavelOutro || !modeloAtual || !confirmouAutorizacao) return;
    setEnviandoModelo(true);
    try {
      const { data, error } = await supabase.functions.invoke("whatsapp-send", {
        body: {
          action: "send_template", to: conversa.telefone,
          template_name: modeloAtual.name, template_language: modeloAtual.language,
        },
      });
      if (error || data?.error || !data?.message_id) {
        throw new Error(data?.error || error?.message || "A Meta não aceitou o modelo.");
      }
      const { error: salvarErro } = await (supabase as any).rpc("whatsapp_append_mensagem", {
        p_conversa_id: conversa.id,
        p_mensagem: {
          role: "assistant", manual: true, content: String(modeloAtual.body || ""),
          template_name: modeloAtual.name, template_category: modeloAtual.category,
          whatsapp_message_id: data.message_id,
          deliveryStatus: "enviado", timestamp: new Date().toISOString(),
        },
      });
      if (salvarErro) throw new Error("A Meta aceitou o modelo, mas não foi possível salvar no histórico. Verifique antes de reenviar.");
      toast.success("Modelo aceito pela Meta. Aguarde confirmação de entrega.");
      setModeloSelecionado("");
      setConfirmouAutorizacao(false);
      await queryClient.invalidateQueries({ queryKey: ["whatsapp-conversas"] });
      await queryClient.invalidateQueries({ queryKey: ["whatsapp-historico", conversa.id] });
    } catch (e: any) {
      toast.error(e.message || "Falha ao enviar modelo aprovado");
    } finally {
      setEnviandoModelo(false);
    }
  };

  const enviarReacao = async (mensagemId: string, emoji: string) => {
    if (enviandoReacao || somenteCampanha || responsavelOutro) return;
    if (janela24hEncerrada) {
      toast.error("Não é possível reagir fora da janela de atendimento de 24 horas.");
      return;
    }
    setEnviandoReacao(true);
    try {
      const { data, error } = await supabase.functions.invoke("whatsapp-send", {
        body: { action: "reaction", to: conversa.telefone, reaction_to_message_id: mensagemId, reaction_emoji: emoji },
      });
      if (error || data?.error || !data?.message_id) {
        throw new Error(data?.error || error?.message || "A Meta não confirmou a reação.");
      }
      const { error: salvarErro } = await (supabase as any).from("whatsapp_reacoes").upsert({
        conversa_id: conversa.id, mensagem_destino_id: mensagemId, remetente: "empresa",
        emoji, atualizado_em: new Date().toISOString(),
      }, { onConflict: "conversa_id,mensagem_destino_id,remetente" });
      if (salvarErro) throw new Error("Reação enviada na Meta, mas não salva no painel. Atualize antes de repetir.");
      setReagirEm(null);
      await queryClient.invalidateQueries({ queryKey: ["whatsapp-reacoes", conversa.id] });
      toast.success("Reação enviada.");
    } catch (error: any) {
      toast.error(error.message || "Não foi possível reagir à mensagem.");
    } finally {
      setEnviandoReacao(false);
    }
  };

  const handleSend = async () => {
    const texto = msgText.trim();
    if (responsavelOutro) {
      toast.error("Conversa atribuída a " + nomeResponsavel + ". Transfira o atendimento antes de responder.");
      return;
    }
    if ((!texto && !anexoFile) || sending) return;
    setSending(true);
    try {
      let anexo: AnexoSaida | null = null;
      if (anexoFile?.type.startsWith("audio/") && texto) {
        throw new Error("Envie o áudio e o texto separadamente: a Meta não aceita legenda em áudio.");
      }
      if (anexoFile) {
        const tipo: AnexoSaida["tipo"] = anexoFile.type.startsWith("image/")
          ? "image"
          : anexoFile.type.startsWith("video/")
            ? "video"
            : anexoFile.type.startsWith("audio/")
              ? "audio"
              : "document";
        const nomeSeguro = anexoFile.name.replace(/[^a-zA-Z0-9._-]+/g, "-");
        const path = `whatsapp-saida/${telefoneNormalizado}/${Date.now()}-${crypto.randomUUID()}-${nomeSeguro}`;
        const { error: uploadError } = await supabase.storage
          .from("agente-arquivos")
          .upload(path, anexoFile, { contentType: anexoFile.type || "application/octet-stream", upsert: false });
        if (uploadError) throw uploadError;
        const url = supabase.storage.from("agente-arquivos").getPublicUrl(path).data.publicUrl;
        anexo = { url, tipo, nome: anexoFile.name, mime: anexoFile.type || "application/octet-stream" };
      }

      const { ok, errorMsg, messageId } = await sendManualMessage(conversa.telefone, texto, anexo, replyTo?.id);
      if (!ok) throw new Error(errorMsg || "Falha ao enviar");

      const agora = new Date().toISOString();
      const novaMensagem: any = {
        role: "assistant",
        content: texto,
        manual: true,
        timestamp: agora,
        deliveryStatus: "enviado",
        ...(messageId ? { whatsapp_message_id: messageId } : {}),
        ...(replyTo ? { reply_to_message_id: replyTo.id, reply_to_preview: replyTo.preview } : {}),
        ...(anexo ? { media_url: anexo.url, media_type: anexo.tipo, mime_type: anexo.mime, media_name: anexo.nome } : {}),
      };
      // A gravação atômica também é usada pelos webhooks: uma resposta manual
      // não pode sobrescrever mensagens que chegaram no mesmo instante.
      const { error: persistError } = await (supabase as any)
        .rpc("whatsapp_append_mensagem", {
          p_conversa_id: conversa.id,
          p_mensagem: novaMensagem,
        });
      if (persistError) {
        throw new Error("A mensagem foi aceita pela Meta, mas não foi salva no histórico. Atualize a conversa e procure o envio antes de tentar novamente.");
      }

      toast.success("Solicitação aceita pela Meta. Aguarde confirmação de entrega.");
      setMsgText("");
      setReplyTo(null);
      limparAnexo();
      setEmojiAberto(false);
      await queryClient.invalidateQueries({ queryKey: ["whatsapp-conversas"] });
    } catch (e: any) {
      toast.error(e.message || "Falha ao enviar");
    } finally {
      setSending(false);
    }
  };

  const mensagensFiltradas = buscaMsg.trim()
    ? mensagens.filter((msg) => [msg.content, msg.titulo_interacao]
        .some((campo) => String(campo ?? "").toLocaleLowerCase("pt-BR")
          .includes(buscaMsg.trim().toLocaleLowerCase("pt-BR"))))
    : mensagens;
  const mensagensVisiveisId = new Set(mensagens.map((msg) => String(msg.whatsapp_message_id ?? "")));
  const reacoesAntigas = reacoes.filter((r) => !mensagensVisiveisId.has(r.mensagem_destino_id));

  // Agrupa mensagens por data
  const grupos: { date: string; msgs: any[] }[] = [];
  for (const msg of mensagens) {
    const d = msg.timestamp ? format(new Date(msg.timestamp), "dd/MM/yyyy") : "Hoje";
    const last = grupos[grupos.length - 1];
    if (last?.date === d) last.msgs.push(msg);
    else grupos.push({ date: d, msgs: [msg] });
  }

  const avatarColor = "bg-[#6a7175]";

  return (
    <div
      className={`flex flex-col h-full min-h-0 overflow-hidden ${t.chatBg}`}
      style={{
        backgroundImage: dark
          ? "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160' viewBox='0 0 160 160'%3E%3Cg fill='none' stroke='%238696a0' stroke-opacity='.055' stroke-width='1.4'%3E%3Cpath d='M18 23c8-9 19-6 21 2 2 8-5 15-16 20M117 19l9 9-9 9M72 17c8 0 14 6 14 14s-6 14-14 14-14-6-14-14 6-14 14-14Z'/%3E%3Cpath d='M19 92c9-8 21-5 25 5s-3 20-15 24M102 82l22 0M113 71l0 22M54 105c0-10 8-18 18-18s18 8 18 18-8 18-18 18-18-8-18-18Z'/%3E%3Cpath d='M132 123c5-6 14-4 16 2 2 7-4 12-12 17M13 143l10-10 10 10'/%3E%3C/g%3E%3C/svg%3E\")"
          : "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160' viewBox='0 0 160 160'%3E%3Cg fill='none' stroke='%23667781' stroke-opacity='.085' stroke-width='1.4'%3E%3Cpath d='M18 23c8-9 19-6 21 2 2 8-5 15-16 20M117 19l9 9-9 9M72 17c8 0 14 6 14 14s-6 14-14 14-14-6-14-14 6-14 14-14Z'/%3E%3Cpath d='M19 92c9-8 21-5 25 5s-3 20-15 24M102 82l22 0M113 71l0 22M54 105c0-10 8-18 18-18s18 8 18 18-8 18-18 18-18-8-18-18Z'/%3E%3Cpath d='M132 123c5-6 14-4 16 2 2 7-4 12-12 17M13 143l10-10 10 10'/%3E%3C/g%3E%3C/svg%3E\")",
        backgroundSize: "160px 160px",
      }}
    >
      {/* Chat header */}
      <div className={`h-[60px] flex items-center gap-3 px-4 shrink-0 ${t.chatHeader}`}>
        <button onClick={onBack} className={`p-1 rounded-full md:hidden ${t.textSub}`}>
          <ChevronLeft size={20} />
        </button>
        <div
          className={`h-10 w-10 rounded-full ${avatarColor} flex items-center justify-center text-white font-bold text-sm shrink-0`}
        >
          {getInitials(conversa.nome || conversa.telefone)}
        </div>
        <div className="flex-1 min-w-0">
          {editandoNome ? (
            <div className="flex items-center gap-1.5">
              <input
                autoFocus
                value={nomeEditado}
                onChange={(event) => setNomeEditado(event.target.value)}
                onKeyDown={(event) => event.key === "Enter" && salvarNome()}
                className={`h-7 max-w-[210px] rounded-md border px-2 text-sm font-semibold outline-none ${dark ? "border-[#54656f] bg-[#111b21] text-white" : "border-[#d1d7db] bg-white text-[#111b21]"}`}
                placeholder="Nome do contato"
              />
              <button
                onClick={salvarNome}
                disabled={salvandoNome}
                className="p-1 rounded-full text-[#00a884] disabled:opacity-50"
                title="Salvar nome"
              >
                {salvandoNome ? <Loader2 size={16} className="animate-spin" /> : <Save size={16} />}
              </button>
              <button
                onClick={() => {
                  setNomeEditado(conversa.nome || "");
                  setEditandoNome(false);
                }}
                className={`p-1 rounded-full ${t.textSub}`}
                title="Cancelar"
              >
                <X size={16} />
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-1">
              <p className={`font-semibold text-sm leading-tight truncate ${t.text}`}>
                {conversa.nome || "Desconhecido"}
              </p>
              <button
                onClick={() => setEditandoNome(true)}
                className={`p-1 rounded-full hover:bg-black/5 ${t.textSub}`}
                title="Editar nome do contato"
              >
                <Pencil size={13} />
              </button>
            </div>
          )}
          {(!pedidosValidos.length || somenteCampanha) && (
            <p className={`text-xs ${t.textSub}`}>{conversa.telefone}</p>
          )}
          {!somenteCampanha && pedidosValidos.length > 0 && (
            <p
              className={`text-[11px] truncate ${t.textSub}`}
              title={`${pedidosValidos.length} ${pedidosValidos.length === 1 ? "pedido" : "pedidos"} · R$ ${totalGastoCliente.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}${ultimoPedidoCliente ? ` · último em ${new Date(ultimoPedidoCliente.created_at).toLocaleDateString("pt-BR")}` : ""}`}
            >
              {conversa.telefone}
            </p>
          )}
        </div>
        {!somenteCampanha && (
          <button
            onClick={() => onToggleModo(conversa.id, conversa.modo)}
            disabled={!iaAtiva}
            title={!iaAtiva ? "IA pausada: atendimento exclusivamente manual." : undefined}
            className={`flex items-center gap-1.5 h-9 px-3 rounded-lg text-[12px] font-semibold transition-all disabled:cursor-default disabled:opacity-70 ${
              isHumano
                ? dark ? "text-[#00a884] hover:bg-white/5" : "text-[#008069] hover:bg-black/5"
                : dark ? "text-[#e9edef] hover:bg-white/5" : "text-[#3b4a54] hover:bg-black/5"
            }`}
          >
            {isHumano ? (
              <>
                <Zap size={11} /> {iaAtiva ? "IA responder" : "IA pausada · Manual"}
              </>
            ) : (
              <>
                <User size={11} /> Assumir
              </>
            )}
          </button>
        )}
      </div>

      {!somenteCampanha && (
        <div className={`mx-4 mt-2 shrink-0 flex items-center gap-2 rounded-lg border px-3 py-2 text-xs ${janela24hEncerrada ? "border-amber-500/50 text-amber-600" : restanteJanela <= 3600000 ? "border-orange-500/50 text-orange-500" : "border-[#00a884]/30 text-[#00a884]"}`}>
          <Clock size={15}/>
          <span className="font-semibold">{janela24hEncerrada ? "Janela de atendimento encerrada ou sem horário confirmado" : `Janela de atendimento: ${Math.floor(minutosJanela / 60)}h ${minutosJanela % 60}min restantes`}</span>
          {!janela24hEncerrada && restanteJanela <= 3600000 && <span className="ml-auto font-semibold">Vence em breve</span>}
        </div>
      )}
      {!somenteCampanha && (
        <div className="shrink-0 px-4 pt-2 flex flex-wrap items-center gap-2 justify-end">
          <button type="button" disabled={responsavelOutro} onClick={() => business.atualizar.mutate({ id: conversa.id, mudancas: { resolvida_em: estado.resolvida_em && Date.parse(estado.resolvida_em) >= Date.parse(conversa.ultima_msg || "1970-01-01") ? null : new Date().toISOString() } })} className={`flex gap-1 items-center rounded-lg px-2 py-1.5 text-xs font-semibold ${t.text} hover:bg-black/10 disabled:opacity-50`}><CheckCheck size={15}/> {estado.resolvida_em && Date.parse(estado.resolvida_em) >= Date.parse(conversa.ultima_msg || "1970-01-01") ? "Reabrir" : "Finalizar atendimento"}</button>
          <button onClick={() => setSalesDialog({mode: "catalog"})} className={`flex gap-1 items-center rounded-lg px-2 py-1.5 text-xs font-semibold ${t.text} hover:bg-black/10`}><Store size={15}/> Catálogo</button>
          <WhatsAppHistoricoImport key={conversa.id} conversaId={conversa.id}
            contato={conversa.nome || "Contato"} telefone={String(conversa.telefone || "")} dark={dark}/>
          <button type="button" onClick={() => setAssistenteAberto(v=>!v)}
            className={`flex gap-1 items-center rounded-lg px-2 py-1.5 text-xs font-semibold ${assistenteAberto?"bg-[#00a884] text-white":t.text+" hover:bg-black/10"}`}>
            <Heart size={15}/> {assistenteAberto ? "Fechar memória" : "Memória e recompra"}
          </button>
          <button onClick={() => setSalesDialog({mode: "order"})} disabled={responsavelOutro} className="flex gap-1 items-center rounded-lg bg-[#008069] text-white px-2 py-1.5 text-xs font-semibold disabled:opacity-50"><ShoppingCart size={15}/> Lançar pedido</button>
          <WhatsAppBusinessDetails key={conversa.id} conversa={conversa} estado={estado}
            etiquetas={business.etiquetas} equipe={business.equipe} dark={dark}
            onPatch={(mudancas) => business.atualizar.mutate({ id: conversa.id, mudancas })}
            salvarEtiqueta={(dados) => business.salvarEtiqueta.mutate(dados)}
            apagarEtiqueta={(id) => business.apagarEtiqueta.mutate(id)}
            resumoCliente={{
              pedidos: pedidosValidos.length, total: totalGastoCliente,
              ultimo: ultimoPedidoCliente?.created_at,
              endereco: ultimoPedidoCliente
                ? [ultimoPedidoCliente.endereco_rua || ultimoPedidoCliente.endereco,
                    ultimoPedidoCliente.endereco_numero, ultimoPedidoCliente.endereco_bairro,
                    ultimoPedidoCliente.endereco_cidade].filter(Boolean).join(", ")
                : "",
            }}
          />
        </div>
      )}
      {!somenteCampanha && assistenteAberto && <div className="shrink-0 mx-4 mt-2 max-h-[45dvh] overflow-y-auto">
        <WhatsAppIAAssistant key={conversa.id} dark={dark}
          initialQuestion={String([...mensagensCompletas].reverse().find(m => m.role === "user")?.content ?? "")}
          conversationId={conversa.id}
          onApply={isHumano && !janela24hEncerrada && !responsavelOutro
            ? texto => { setMsgText(atual=>atual.trim() ? atual+"\n\n"+texto : texto);setAssistenteAberto(false); }
            : undefined}
          onOrder={isHumano && !responsavelOutro ? items => {
            setSalesDialog({mode:"order",items});
            setAssistenteAberto(false);
          } : undefined}/>
      </div>}
      {salesDialog && <WhatsAppOrderDialog mode={salesDialog.mode} conversation={{ id: conversa.id, nome: conversa.nome || "", telefone: String(conversa.telefone || "") }} catalogItem={salesDialog.item} catalogItems={salesDialog.items} canShare={isHumano && !janela24hEncerrada && !responsavelOutro && !sending} onClose={() => setSalesDialog(null)} onShare={prepararProduto} onOrder={(item) => {
        if (responsavelOutro) { toast.error("Transfira o atendimento antes de lançar o pedido."); return; }
        setSalesDialog({mode: "order", item});
      }} onSaved={() => {
        setSalesDialog(null);
        void queryClient.invalidateQueries({ queryKey: ["whatsapp-contexto-cliente", telefoneBusca] });
        void queryClient.invalidateQueries({ queryKey: ["wa-ia-memoria-cliente", conversa.id] });
        void queryClient.invalidateQueries({ queryKey: ["admin-orders"] });
        void queryClient.invalidateQueries({ queryKey: ["whatsapp-public-catalog"] });
        void queryClient.invalidateQueries({ queryKey: ["whatsapp-admin-products"] });
      }}/>}
      {!somenteCampanha && (isHumano || pedidoEmAndamento || carrinhoAtivo || resumoEquipe) && (
        <div className={`mx-4 mt-2 rounded-lg border px-3 py-2 ${dark ? "border-[#25343c] bg-[#111b21]/90" : "border-[#dfe3e5] bg-white/95"}`}>
          <div className="flex flex-wrap items-center gap-1.5">
            {isHumano && (
              <span className="rounded-full bg-[#f0a202] px-2 py-0.5 text-[10px] font-bold text-white">👤 Atendimento humano</span>
            )}
            {pedidoEmAndamento && (
              <span title={JSON.stringify(pedidoEmAndamento)} className="rounded-full bg-[#00a884] px-2 py-0.5 text-[10px] font-bold text-white">🛒 Pedido em andamento</span>
            )}
            {carrinhoAtivo && (
              <span className="rounded-full bg-[#6c5ce7] px-2 py-0.5 text-[10px] font-bold text-white">
                🧺 Carrinho abandonado · R$ {Number(carrinhoAtivo.valor_total || 0).toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
              </span>
            )}
          </div>
          {resumoEquipe && (
            <p className={`mt-1.5 text-[11px] leading-relaxed ${t.text}`}><strong>Resumo da IA:</strong> {resumoEquipe}</p>
          )}
          {pedidoEmAndamento && !resumoEquipe && (
            <p className={`mt-1.5 text-[11px] ${t.textSub}`}>A IA já coletou dados deste pedido. Passe o mouse sobre “Pedido em andamento” para consultar o estado salvo e continue de onde ela parou.</p>
          )}
          {carrinhoAtivo && (
            <p className={`mt-1 text-[11px] ${t.textSub}`}>
              Carrinho de {new Date(carrinhoAtivo.updated_at || carrinhoAtivo.created_at).toLocaleDateString("pt-BR")}
              {carrinhoItensQtd > 0 ? ` · ${carrinhoItensQtd} ${carrinhoItensQtd === 1 ? "item" : "itens"}` : ""}
              {carrinhoAtivo.cupom_oferta ? ` · cupom ${carrinhoAtivo.cupom_oferta}` : ""}.
            </p>
          )}
        </div>
      )}

      {mostrarBuscaMsg && (
        <div className={`shrink-0 flex items-center gap-2 px-3 py-2 ${t.chatHeader}`}>
          <Search size={16}/>
          <input aria-label="Pesquisar mensagens nesta conversa" placeholder="Pesquisar mensagens nesta conversa"
            className={`flex-1 min-w-0 rounded px-2 py-2 text-sm outline-none ${t.chatInputField}`}
            autoFocus value={buscaMsg} onChange={(e) => setBuscaMsg(e.target.value)}/>
          <span className="text-xs opacity-70">{mensagensFiltradas.length}</span>
          <button type="button" title="Fechar busca" onClick={() => { setMostrarBuscaMsg(false); setBuscaMsg(""); }}><X size={17}/></button>
        </div>
      )}
      {/* Mensagens */}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain px-3 sm:px-[6%] py-3 space-y-0.5">
        {!hasNextPage && !buscaMsg && !somenteCampanha && paginasHistorico &&
          mensagensCompletas.length>0 && mensagensCompletas.length<=30 && (
          <p className={`mx-auto mb-3 max-w-xl rounded-lg border px-3 py-2 text-center text-[11px] ${t.textSub}`}
            title="Histórico do site; mensagens do WhatsApp Business anteriores à conexão dependem de sincronização ou importação">
            Estas são as mensagens arquivadas neste site. Se havia conversas anteriores no WhatsApp Business
            e elas não aparecem, use <strong>Histórico antigo</strong> acima para importar o arquivo exportado.
          </p>
        )}
        {hasNextPage && !buscaMsg && (
          <div className="flex justify-center py-2">
            <button type="button" onClick={() => void fetchNextPage()} disabled={isFetchingNextPage}
              className={`rounded-full border px-4 py-2 text-xs font-semibold ${t.settingsInput}`}>
              {isFetchingNextPage ? "Carregando..." : "Carregar mensagens anteriores"}
            </button>
          </div>
        )}
        {mensagensFiltradas.length === 0 && (
          <div className="flex justify-center mt-10">
            <div
              className={`px-4 py-2 rounded-lg text-xs ${dark ? "bg-[#182229] text-[#8696a0]" : "bg-[#e2ffc7] text-[#667781]"}`}
            >
              {buscaMsg ? "Nenhuma mensagem encontrada" : "Nenhuma mensagem ainda"}
            </div>
          </div>
        )}

        {mensagensFiltradas.map((msg: any, i: number) => {
          const reciboDetalhado = recibosPorId.get(String(msg.whatsapp_message_id ?? ""));
          const recibo = reciboDetalhado?.status || msg.deliveryStatus;
          const isOut = msg.role === "assistant";
          const isManual = msg.manual === true;
          const bubbleClass = isOut ? (isManual ? t.bubbleManual : t.bubbleOut) : t.bubbleIn;

          return (
            <div key={i} className={`flex ${isOut ? "justify-end" : "justify-start"} mb-0.5`}>
              <div
                className={`relative max-w-[88%] sm:max-w-[65%] rounded-lg px-2.5 py-1.5 shadow-sm text-[13.5px] leading-[1.4] ${bubbleClass} ${
                  isOut ? "rounded-tr-[3px]" : "rounded-tl-[3px]"
                }`}
              >
                <p className="text-[9px] font-bold opacity-60 mb-0.5">
                  {isOut
                    ? msg.campaignName
                      ? `SaborosaMente · Campanha: ${msg.campaignName}`
                      : "SaborosaMente"
                    : conversa.nome || "Cliente"}
                </p>
                {respostaAutomaticaExterna(msg) && <div className="mb-1 text-[10px] font-semibold opacity-70">Resposta automática externa · não contabilizada</div>}
                {msg.tipo_interacao && (
                  <div className="mb-1 rounded-md border-l-[3px] border-[#00a884] bg-black/10 px-2 py-1">
                    <span className="text-[11px] font-bold">Opção escolhida: {msg.tipo_interacao === "lista" ? "lista" : "botão"}</span>
                    <p className="text-xs">{msg.titulo_interacao}</p>
                    {msg.identificador_interacao && <span className="text-[10px] opacity-60 break-all">Identificador: {msg.identificador_interacao}</span>}
                  </div>
                )}
                {msg.reply_to_message_id && (
                  <div className="mb-1 rounded-md border-l-[3px] border-[#00a884] bg-black/10 px-2 py-1 text-[11px]">
                    <p className="font-bold opacity-70">↩ Em resposta a</p>
                    <p className="line-clamp-2 break-words opacity-80">{msg.reply_to_preview || "Mensagem anterior"}</p>
                  </div>
                )}
                {msg.content && !msg.media_path && !msg.tipo_interacao && (
                  <span className="whitespace-pre-wrap break-words">{msg.content}</span>
                )}
                {msg.media_path && <MidiaRecebida msg={msg} dark={dark} />}
                {msg.media_path && ["audio","voice"].includes(String(msg.media_type ?? "").toLowerCase()) && (
                  <div className="mt-1 text-xs">
                    {transcricoesPorPath.get(String(msg.media_path)) ? (
                      <div className="whitespace-pre-wrap break-words rounded-md border-l-2 border-[#00a884] bg-black/10 px-2 py-1.5">
                        <strong>Transcrição:</strong> {transcricoesPorPath.get(String(msg.media_path))}
                      </div>
                    ) : msg.content && !String(msg.content).startsWith("[") ? (
                      <div className="rounded-md bg-black/10 p-2 text-xs">
                        <strong>Texto do áudio:</strong> {msg.content}
                      </div>
                    ) : (
                      <button type="button" disabled={Boolean(transcrevendoPath)}
                        onClick={() => void transcreverAudioRecebido(String(msg.media_path))}
                        className="rounded bg-black/10 px-2 py-1 text-[#00a884] disabled:opacity-50">
                        {transcrevendoPath === msg.media_path ? "Transcrevendo..." : "Transcrever áudio"}
                      </button>
                    )}
                  </div>
                )}
                {msg.media_url && <MidiaEnviada msg={msg} />}
                {isOut && Array.isArray(msg.botoes_personalizados) && msg.botoes_personalizados.map((b:any,k:number)=><div key={k} className="mt-1 rounded-md border border-current/15 px-2 py-1.5 text-center text-xs font-semibold opacity-90">{b.text}</div>)}
                {isHumano && !janela24hEncerrada && !somenteCampanha && String(msg.whatsapp_message_id || "").startsWith("wamid.") && (
                  <div className="flex flex-wrap items-center justify-end gap-2 mt-1">
                    <button type="button" title="Responder mensagem específica"
                      onClick={() => setReplyTo({ id: msg.whatsapp_message_id, preview: String(msg.content || msg.titulo_interacao || (msg.media_path ? "Mídia recebida" : "Anexo")).slice(0, 180) })}
                      className="rounded bg-black/10 px-1.5 py-0.5 text-[10px] opacity-70 hover:opacity-100">
                      <Reply size={13} className="inline"/> Responder
                    </button>
                    <button type="button" title="Reagir à mensagem"
                      onClick={() => setReagirEm(reagirEm === msg.whatsapp_message_id ? null : msg.whatsapp_message_id)}
                      className="rounded bg-black/10 px-1.5 py-0.5 text-[10px] opacity-70 hover:opacity-100">😊 Reagir</button>
                  </div>
                )}
                {reagirEm === msg.whatsapp_message_id && (
                  <div className="mt-1 flex flex-wrap gap-1 rounded-lg bg-black/10 p-1">
                    {["👍","❤️","😂","😮","😢","🙏"].map((emoji) => (
                      <button type="button" disabled={enviandoReacao} key={emoji}
                        onClick={() => void enviarReacao(String(msg.whatsapp_message_id), emoji)}
                        title={"Reagir com " + emoji} className="rounded px-1 py-0.5 text-lg hover:bg-black/10 disabled:opacity-50">{emoji}</button>
                    ))}
                  </div>
                )}
                {msg.whatsapp_message_id && reacoesPorMensagem.has(String(msg.whatsapp_message_id)) && (
                  <div className="flex flex-wrap gap-1 mt-1" aria-label="Reações à mensagem">
                    {reacoesPorMensagem.get(String(msg.whatsapp_message_id))?.map((emoji,i) => (
                      <span key={i} className="rounded-full bg-black/10 px-2 py-0.5 text-sm">{emoji}</span>
                    ))}
                  </div>
                )}
                <div className={`flex items-center justify-end gap-1 mt-0.5`}>
                  <span className="text-[10px] opacity-50">
                    {msg.timestamp ? format(new Date(msg.timestamp), "HH:mm") : ""}
                  </span>
                  {isOut && (
                    <CheckCheck
                      size={14}
                      aria-label={
                        recibo === "lido"
                          ? "Lida"
                          : recibo === "entregue"
                            ? "Entregue"
                            : recibo === "falhou"
                              ? (reciboDetalhado?.error_code === 131047
                                ? "Não entregue: fora da janela de 24 horas"
                                : reciboDetalhado?.error_message || "Não entregue: falha informada pela Meta")
                              : "Aceita pela Meta; aguardando confirmação"
                      }
                      className={recibo === "lido" ? "text-[#53bdeb]" : recibo === "falhou" ? "text-red-500" : "opacity-50"}
                    />
                  )}
                </div>
                {isOut && recibo === "falhou" && (
                  <p role="alert" className="mt-1 text-[11px] font-semibold text-red-500">
                    {reciboDetalhado?.error_code === 131047
                      ? "Não entregue · janela de 24h encerrada. Use um modelo aprovado."
                      : "Mensagem não entregue · a Meta informou uma falha."}
                  </p>
                )}
              </div>
            </div>
          );
        })}
        {reacoesAntigas.length > 0 && (
          <div className="mx-auto my-3 max-w-sm rounded-lg bg-black/10 px-3 py-2 text-center text-xs">
            {reacoesAntigas.map((r,i) => <span key={i} className="mr-2">{r.emoji}</span>)}
            Reações recebidas em mensagens anteriores ainda não carregadas.
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Input */}
      <div className={`px-3 py-2.5 shrink-0 ${t.chatInput}`} style={{paddingBottom:"max(10px,env(safe-area-inset-bottom))"}}>
        <div className="flex justify-end pb-1">
          <button type="button" onClick={() => setMostrarBuscaMsg((v) => !v)}
            className={`flex items-center gap-1 rounded px-2 py-1 text-[11px] ${t.textSub}`}
            title="Buscar dentro desta conversa"><Search size={14}/> Buscar mensagens</button>
        </div>
        {somenteCampanha ? (
          <div
            className={`flex items-center gap-2 px-4 py-3 rounded-xl text-sm ${dark ? "bg-[#182229] text-[#8696a0]" : "bg-[#f0f2f5] text-[#667781]"}`}
          >
            <MessageCircle size={16} />
            <span>Campanha enviada. Este contato ainda não respondeu.</span>
          </div>
        ) : responsavelOutro ? (
          <div className={`flex items-center gap-2 px-4 py-3 rounded-xl text-sm ${dark ? "bg-[#182229] text-[#f8e1a6]" : "bg-amber-50 text-amber-900"}`}>
            <User size={16}/>
            <span className="flex-1">Atendimento atribuído a {nomeResponsavel}.</span>
            <button type="button" className="font-bold text-[#00a884] text-xs"
              onClick={() => {
                if (!usuarioLogado?.id || !window.confirm("Transferir este atendimento para você?")) return;
                business.atualizar.mutate({ id: conversa.id, mudancas: { responsavel_id: usuarioLogado.id } });
              }}>
              Assumir
            </button>
          </div>
        ) : !isHumano ? (
          <div
            className={`flex items-center gap-2 px-4 py-3 rounded-xl text-sm ${dark ? "bg-[#182229] text-[#8696a0]" : "bg-[#f0f2f5] text-[#667781]"}`}
          >
            <Bot size={16} />
            <span>Saborosa está respondendo automaticamente.</span>
            <button
              onClick={() => onToggleModo(conversa.id, conversa.modo)}
              className="ml-auto text-[#00a884] font-semibold text-xs hover:underline"
            >
              Assumir conversa
            </button>
          </div>
        ) : (
          <div className="relative">
            {!janela24hEncerrada && (
              <div className="mb-2">
                <button type="button" onClick={() => setAssistenteAberto(v => !v)} className="flex items-center gap-1 text-xs font-semibold text-[#00a884]">
                  <Bot size={15}/> {assistenteAberto ? "Fechar memória e IA" : "Memória e IA · Repetir pedido"}
                </button>
              </div>
            )}
            {janela24hEncerrada && (
              <div className={`mb-2 rounded-lg border px-3 py-2 text-xs ${dark ? "border-[#62512f] bg-[#2b271e] text-[#f8e1a6]" : "border-amber-300 bg-amber-50 text-amber-900"}`}>
                <p className="font-bold">Janela de 24 horas encerrada</p>
                <p className="mt-1">A Meta normalmente não entrega textos livres até a cliente responder.
                  Para retomar o contato, use um modelo aprovado, respeitando consentimento e cobranças.</p>
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <select aria-label="Selecionar modelo aprovado" value={modeloSelecionado}
                    onChange={(event) => { setModeloSelecionado(event.target.value); setConfirmouAutorizacao(false); }}
                    className="min-w-0 flex-1 rounded border border-current/20 bg-transparent px-2 py-2 text-xs">
                    <option value="">{carregandoModelos ? "Carregando modelos..." : "Escolha um modelo aprovado"}</option>
                    {(modelosDisponiveis as any[]).map((m) =>
                      <option key={`${m.name}:${m.language}`} value={`${m.name}:${m.language}`} className="text-black">
                        {m.name} · {m.category === "MARKETING" ? "Marketing" : "Utilidade"}
                      </option>)}
                  </select>
                  <a href="/admin/campanhas" className="underline font-semibold">Gerenciar modelos</a>
                </div>
                {modeloAtual && (
                  <>
                    <p className="mt-2 rounded-md bg-black/10 p-2 whitespace-pre-wrap">{modeloAtual.body}</p>
                    <label className="mt-2 flex items-start gap-2">
                      <input type="checkbox" checked={confirmouAutorizacao}
                        onChange={(event) => setConfirmouAutorizacao(event.target.checked)} />
                      <span>Confirmo que o contato autorizou este tipo de mensagem e que o conteúdo corresponde à categoria do modelo.</span>
                    </label>
                    <button type="button" onClick={enviarModeloAprovado}
                      disabled={!confirmouAutorizacao || enviandoModelo}
                      className="mt-2 rounded-lg bg-[#00a884] px-3 py-2 font-bold text-white disabled:opacity-50">
                      {enviandoModelo ? "Enviando..." : "Enviar modelo aprovado"}
                    </button>
                  </>
                )}
              </div>
            )}
            {replyTo && (
              <div className={`mb-2 flex items-center gap-3 rounded-lg border-l-4 border-[#00a884] px-3 py-2 text-xs ${dark ? "bg-[#182229] text-white" : "bg-white text-[#111b21]"}`}>
                <div className="min-w-0 flex-1">
                  <p className="font-bold text-[#00a884]">Respondendo a uma mensagem</p>
                  <p className="truncate opacity-70">{replyTo.preview}</p>
                </div>
                <button type="button" title="Cancelar resposta" onClick={() => setReplyTo(null)}><X size={17}/></button>
              </div>
            )}
            {anexoFile && (
              <div className={`mb-2 flex items-center gap-3 rounded-xl border px-3 py-2 ${dark ? "border-[#3b4a54] bg-[#182229]" : "border-[#dfe3e5] bg-white"}`}>
                {anexoPreview && anexoFile.type.startsWith("image/") ? <img src={anexoPreview} className="h-14 w-14 rounded-lg object-cover" alt="Prévia" /> : anexoPreview && anexoFile.type.startsWith("video/") ? <video src={anexoPreview} className="h-14 w-14 rounded-lg object-cover" /> : anexoPreview && anexoFile.type.startsWith("audio/") ? <audio controls src={anexoPreview} className="max-w-[180px] sm:max-w-[250px]" /> : <div className="grid h-12 w-12 place-items-center rounded-lg bg-black/10"><FileText size={22}/></div>}
                <div className="min-w-0 flex-1"><p className={`truncate text-xs font-semibold ${t.text}`}>{anexoFile.name}</p><p className={`text-[10px] ${t.textSub}`}>{(anexoFile.size / 1024 / 1024).toFixed(2)} MB</p></div>
                <button onClick={limparAnexo} className={`rounded-full p-1.5 ${t.textSub}`} title="Remover anexo"><X size={16}/></button>
              </div>
            )}
            {emojiAberto && (
              <div className={`absolute bottom-14 left-0 z-30 w-[300px] rounded-2xl border p-3 shadow-2xl ${dark ? "border-[#3b4a54] bg-[#202c33]" : "border-[#dfe3e5] bg-white"}`}>
                <div className="grid grid-cols-8 gap-1">{EMOJIS_RAPIDOS.map((emoji) => <button key={emoji} onClick={() => setMsgText((atual) => atual + emoji)} className="grid h-8 w-8 place-items-center rounded-lg text-lg hover:bg-black/10">{emoji}</button>)}</div>
              </div>
            )}
            <input ref={anexoInputRef} type="file" className="hidden" accept="image/*,video/*,audio/mpeg,audio/mp4,audio/ogg,audio/aac,.mp3,.m4a,.ogg,.pdf,.doc,.docx,.xls,.xlsx,.txt,application/pdf" onChange={(e) => selecionarAnexo(e.target.files?.[0])} />
            <div className="flex items-center gap-2">
              <div className={`flex-1 min-h-[42px] flex items-center gap-2 rounded-lg px-3 ${t.chatInputField}`}>
                <button onClick={() => setEmojiAberto((v) => !v)} className={`rounded-full p-1 ${t.textSub}`} title="Emojis"><Smile size={19}/></button>
                <WhatsAppComposer value={msgText} onChange={setMsgText} onSend={handleSend} disabled={sending} dark={dark} placeholder={anexoFile ? "Adicionar legenda..." : "Digite uma mensagem"} />
                <WhatsAppVoiceRecorder onRecorded={selecionarAnexo} disabled={sending} dark={dark}/>
                <button onClick={() => anexoInputRef.current?.click()} className={`rounded-full p-1 ${t.textSub}`} title="Enviar foto, vídeo, áudio, PDF ou arquivo"><Paperclip size={19}/></button>
              </div>
              <button onClick={handleSend} disabled={(!msgText.trim() && !anexoFile) || sending} className="h-11 w-11 rounded-full bg-[#00a884] flex items-center justify-center text-white hover:bg-[#008f72] transition-all disabled:opacity-50 shrink-0">
                {sending ? <Loader2 size={18} className="animate-spin" /> : <Send size={18} />}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Página principal ──────────────────────────────────────────────────────────
function AdminAgentePage() {
  const queryClient = useQueryClient();
  const [dark, setDark] = useState(true);
  const [config, setConfig] = useState<any>(null);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState("");
  const [relogioFila, setRelogioFila] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setRelogioFila(Date.now()), 30000);
    return () => window.clearInterval(timer);
  }, []);
  const [activeId, setActiveIdState] = useState<string | null>(()=>lerEstadoWhatsApp("sm:wa:active",null));
  const setActiveId = (id: string | null) => { salvarEstadoWhatsApp("sm:wa:active",id);setActiveIdState(id); };
  const [showConfig, setShowConfig] = useState(false);
  const [filterModo, setFilterModo] = useState<"todos" | "pendentes" | "respondidas" | "ia" | "humano" | "campanhas" | "nao_lidas" | "arquivadas" | "finalizadas" | "vencendo" | "lembretes" | "prepedidos" | "acompanhamento">("todos");
  const [etiquetaFiltro, setEtiquetaFiltro] = useState("");
  const [cidadeFiltro, setCidadeFiltro] = useState("todas");
  const [showNovaConversa, setShowNovaConversa] = useState(false);
  const [novoContato, setNovoContato] = useState({ nome: "", telefone: "", listaId: "" });
  const [salvandoNovaConversa, setSalvandoNovaConversa] = useState(false);

  const t = dark ? DARK : LIGHT;
  const business = useWhatsAppBusiness();
  const integridade = useQuery({
    queryKey: ["whatsapp-integridade-painel"],
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke("whatsapp-send", { body: { action: "coexistence_status" } });
      if (error || !data?.success) throw new Error("Não foi possível consultar a Meta");
      return data;
    },
    refetchInterval: 120000,
    refetchIntervalInBackground: false,
    retry: 1,
  });

  useQuery({
    queryKey: ["agente-config"],
    queryFn: async () => {
      const { data, error } = await supabase.from("agente_config").select("*").single();
      if (error) throw error;
      if (data) setConfig((current: any) => current ?? data);
      return data;
    },
    refetchInterval: 60_000,
  });

  const { data: conversas = [], isLoading } = useQuery({
    queryKey: ["whatsapp-conversas"],
    queryFn: async () => {
      // A lista de atendimento não pode depender só das primeiras 100 linhas:
      // disparos de campanha podem ocupar os primeiros lugares e esconder chats reais.
      const tamanhoPagina = 500;
      const todasConversas: any[] = [];
      for (let inicio = 0; ; inicio += tamanhoPagina) {
        const { data, error } = await supabase
          .from("whatsapp_conversas")
          .select("*")
          .order("ultima_msg", { ascending: false, nullsFirst: false })
          .order("id", { ascending: false })
          .range(inicio, inicio + tamanhoPagina - 1);
        if (error) throw error;
        todasConversas.push(...(data ?? []));
        if (!data || data.length < tamanhoPagina) break;
      }
      return todasConversas;
    },
    // Realtime atualiza imediatamente; polling menos frequente evita egress alto.
    refetchInterval: 30_000,
  });

  // Atualizacao imediata de mensagens e status, com polling como fallback.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    let conversaMudou = false;
    let campanhaMudou = false;
    const agendar = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        if (conversaMudou) void queryClient.invalidateQueries({ queryKey: ["whatsapp-conversas"] });
        if (campanhaMudou) {
          void queryClient.invalidateQueries({ queryKey: ["whatsapp-envios-campanhas-painel"] });
          void queryClient.invalidateQueries({ queryKey: ["whatsapp-campanhas-do-contato"] });
        }
        conversaMudou = false;
        campanhaMudou = false;
      }, 350);
    };
    const channel = supabase.channel("admin-whatsapp-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "whatsapp_conversas" }, () => { conversaMudou = true; agendar(); })
      .on("postgres_changes", { event: "*", schema: "public", table: "campanhas_whatsapp_envios" }, () => { campanhaMudou = true; agendar(); })
      .subscribe();
    return () => { if (timer) clearTimeout(timer); void supabase.removeChannel(channel); };
  }, [queryClient]);

  // A maioria dos destinatários de campanha ainda não tem uma conversa criada,
  // pois não respondeu. Esta consulta os apresenta no painel sem criar dados
  // artificiais nem mudar o histórico do WhatsApp.
  const { data: enviosDeCampanha = [], isLoading: carregandoCampanhas } = useQuery({
    queryKey: ["whatsapp-envios-campanhas-painel"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("campanhas_whatsapp_envios")
        .select("id, campanha_id, telefone, status, enviado_em, created_at, cidade_utilidade, nome_utilidade")
        .in("status",["enviado","entregue","lido"])
        .order("enviado_em", { ascending: false, nullsFirst:false })
        .limit(2000);
      if (error) throw error;
      return data ?? [];
    },
    refetchInterval: 15_000,
  });

  const idsCampanhasPainel = [...new Set((enviosDeCampanha as any[]).map((envio) => envio.campanha_id))];
  const { data: campanhasDoPainel = [] } = useQuery({
    queryKey: ["whatsapp-campanhas-painel", idsCampanhasPainel],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("campanhas_whatsapp")
        .select("id, nome, mensagem")
        .in("id", idsCampanhasPainel);
      if (error) throw error;
      return data ?? [];
    },
    enabled: idsCampanhasPainel.length > 0,
    staleTime: 60_000,
  });

  const { data: contatosDasListas = [] } = useQuery({
    queryKey: ["whatsapp-contatos-das-listas"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("contatos_lista")
        .select("id, telefone, nome, lista_id")
        .limit(5000);
      if (error) throw error;
      return data ?? [];
    },
    staleTime: 5 * 60_000,
  });

  const { data: listasDeContatos = [] } = useQuery({
    queryKey: ["whatsapp-listas-de-contatos"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("listas_contatos")
        .select("id, nome")
        .order("nome");
      if (error) throw error;
      return data ?? [];
    },
    staleTime: 5 * 60_000,
  });

  const toggleAgenteMutation = useMutation({
    mutationFn: async (ativo: boolean) => {
      if (!config?.id) throw new Error("Configuração da IA não encontrada.");
      const { data, error } = await supabase
        .from("agente_config")
        .update({ ativo, updated_at: new Date().toISOString() })
        .eq("id", config.id).select("ativo").single();
      if (error) throw error;
      return data.ativo === true;
    },
    onSuccess: (ativo) => {
      setConfig((atual: any) => ({ ...atual, ativo }));
      queryClient.invalidateQueries({ queryKey: ["agente-config"] });
      toast.success(ativo ? "IA ligada: respostas automáticas ativadas." : "IA desligada: mensagens continuam no painel, sem resposta automática.");
    },
    onError: (error: Error) => toast.error(error.message),
  });

  const alterarAtivacaoIA = (ativo: boolean) => {
    if (ativo && !window.confirm("Ativar respostas automáticas? Faça isso somente após validar o simulador. Conversas em modo humano continuarão com a equipe.")) return;
    toggleAgenteMutation.mutate(ativo);
  };

  const toggleModoMutation = useMutation({
    mutationFn: async ({ id, modoAtual }: { id: string; modoAtual: string }) => {
      const novoModo = modoAtual === "humano" ? "ia" : "humano";
      const { error } = await supabase
        .from("whatsapp_conversas")
        .update({ modo: novoModo })
        .eq("id", id);
      if (error) throw error;
      return novoModo;
    },
    onSuccess: (novoModo) => {
      queryClient.invalidateQueries({ queryKey: ["whatsapp-conversas"] });
      toast.success(novoModo === "humano" ? "Você assumiu a conversa!" : "IA voltou a responder!");
    },
  });

  const saveConfig = async () => {
    if (!config) return;
    setSaving(true);
    const { error } = await supabase
      .from("agente_config")
      .update({
        nome_agente: config.nome_agente,
        system_prompt: config.system_prompt,
        modo_treino: config.modo_treino ?? false,
        treinador_telefone: config.treinador_telefone ?? null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", config.id).select("id").single();
    setSaving(false);
    if (error) toast.error(error.message);
    else {
      queryClient.invalidateQueries({ queryKey: ["agente-config"] });
      toast.success("Salvo!");
    }
  };

  const precisaResponder = (conversa: any) => {
    const msgs = Array.isArray(conversa?.mensagens) ? conversa.mensagens : [];
    const ultima = [...msgs].reverse().find((m: any) => (m?.role==="user"||m?.role==="assistant")&&!m?.campaign_id&&!respostaAutomaticaExterna(m));
    return ultima?.role === "user";
  };
  const foiRespondida = (conversa: any) => {
    const msgs = Array.isArray(conversa?.mensagens) ? conversa.mensagens : [];
    const uteis = msgs.filter((m: any) => (m?.role==="user"||m?.role==="assistant")&&!m?.campaign_id&&!respostaAutomaticaExterna(m));
    const ultimoCliente = uteis.map((m: any) => m?.role).lastIndexOf("user");
    if (ultimoCliente < 0) return false;
    const ultima = uteis.at(-1);
    // So entra em Respondidas quando o cliente falou e houve uma resposta depois.
    // Isso tambem cobre conversas iniciadas por campanha depois que o cliente responde.
    // Mensagem/campanha enviada por nos sem resposta do cliente nao conta.
    return ultima?.role === "assistant" && ultimoCliente < uteis.length - 1;
  };
  // Conversas criadas somente por disparo de marketing não representam
  // solicitações de atendimento. Elas ficam na aba Campanhas até o cliente responder.
  const temMensagemDoCliente = (conversa: any) =>
    Array.isArray(conversa?.mensagens) && conversa.mensagens.some((m: any) => m?.role === "user" && !respostaAutomaticaExterna(m));
  const conversaSomenteMarketing = (conversa: any) => {
    const msgs = Array.isArray(conversa?.mensagens) ? conversa.mensagens : [];
    return msgs.length > 0 && msgs.every((m: any) => Boolean(m?.campaign_id) || m?.role === "system" || respostaAutomaticaExterna(m));
  };
  const conversasAtendimento = (conversas as any[]).filter((c) => !conversaSomenteMarketing(c));
  const finalizada = (c: any) => { const fim = Date.parse(business.mapa.get(c.id)?.resolvida_em || ""); const ultima = Date.parse(c.ultima_msg || ""); return Number.isFinite(fim) && (!Number.isFinite(ultima) || ultima <= fim); };
  const vencendo = (c: any) => { const msgs = Array.isArray(c.mensagens) ? c.mensagens : []; const ts = Math.max(0, ...msgs.filter((m: any) => m?.role === "user").map((m: any) => Date.parse(String(m.timestamp || ""))).filter(Number.isFinite)); const restante = ts + 86400000 - relogioFila; return ts > 0 && restante > 0 && restante <= 3600000; };
  const lembretePendente = (c: any) => Boolean(business.mapa.get(c.id)?.lembrete_em);
  const temPrepedido = (c: any) => !!c.pedido_em_andamento && typeof c.pedido_em_andamento === "object" && Object.keys(c.pedido_em_andamento).length > 0;
  // Fila interna: não cria nem envia mensagens automaticamente.
  const acompanhamento = (c:any) => {
    if (c.somenteCampanha || business.mapa.get(c.id)?.arquivada || finalizada(c)) return null;
    const msgs=(Array.isArray(c.mensagens)?c.mensagens:[]).filter((m:any)=>(m?.role==="user"||m?.role==="assistant")&&!m?.campaign_id&&!respostaAutomaticaExterna(m));
    if(!msgs.some((m:any)=>m.role==="user")) return null;
    const ultimo=msgs.at(-1);
    const esperaEquipe=ultimo?.role==="user";
    if(!esperaEquipe && !temPrepedido(c)) return null;
    const ultimaResposta=msgs.map((m:any)=>m.role).lastIndexOf("assistant");
    const origem=esperaEquipe?msgs.slice(ultimaResposta+1).find((m:any)=>m.role==="user"):ultimo;
    const inicio=Date.parse(String(origem?.timestamp??""));
    if(!Number.isFinite(inicio)) return null;
    const minutos=Math.floor((relogioFila-inicio)/60000);
    if(minutos<30) return null;
    return {minutos,prioridade:minutos>=1080?3:minutos>=120?2:1,esperaEquipe};
  };
  const acompanhamentosCount=conversasAtendimento.filter(c=>acompanhamento(c)!==null).length;
  const humanasCount = conversasAtendimento.filter((c) => (!config?.ativo || c.modo === "humano") && temMensagemDoCliente(c)).length;
  const pendentesCount = conversasAtendimento.filter(c => !business.mapa.get(c.id)?.arquivada && !finalizada(c) && precisaResponder(c)).length;
  const respondidasCount = (conversas as any[]).filter(foiRespondida).length;
  const naoLida = (c: any) => {
    const estado = business.mapa.get(c.id);
    if (estado?.marcada_nao_lida) return true;
    const msgs = Array.isArray(c.mensagens) ? c.mensagens : [];
    const ultima = [...msgs].reverse().find((m: any) => m?.role !== "system" && !m?.campaign_id && !respostaAutomaticaExterna(m));
    if (ultima?.role !== "user") return false;
    if (!estado?.ultima_leitura) return true;
    return new Date(c.ultima_msg || 0).getTime() > new Date(estado.ultima_leitura).getTime();
  };
  const naoLidasCount = conversasAtendimento.filter((c) =>
    !business.mapa.get(c.id)?.arquivada && naoLida(c)).length;
  const arquivadasCount = conversasAtendimento.filter((c) => business.mapa.get(c.id)?.arquivada).length;
  const alertas = useWhatsAppAlerts(conversasAtendimento, business.estados);

  const telefonesComConversa = new Set(
    conversasAtendimento.map((conversa) => String(conversa.telefone ?? "").replace(/\D/g, "")),
  );
  const campanhasPorIdPainel = new Map(
    (campanhasDoPainel as any[]).map((campanha) => [campanha.id, campanha]),
  );
  const nomesPorTelefone = new Map(
    (contatosDasListas as any[])
      .filter((contato) => contato.nome?.trim())
      .map((contato) => [String(contato.telefone ?? "").replace(/\D/g, ""), contato.nome.trim()]),
  );
  const cidadesPorTelefone = new Map(
    (contatosDasListas as any[]).map((contato) => [
      String(contato.telefone ?? "").replace(/\D/g, ""),
      (listasDeContatos as any[]).find((lista) => lista.id === contato.lista_id)?.nome || "Sem cidade",
    ]),
  );
  const enviosUnicosPorTelefone = new Map<string, any>();
  for (const envio of enviosDeCampanha as any[]) {
    const telefone = String(envio.telefone ?? "").replace(/\D/g, "");
    if (telefone && !enviosUnicosPorTelefone.has(telefone)) enviosUnicosPorTelefone.set(telefone, envio);
  }
  const campanhasSemResposta = [...enviosUnicosPorTelefone.values()]
    .filter((envio) => !telefonesComConversa.has(String(envio.telefone ?? "").replace(/\D/g, "")))
    .map((envio) => ({
      id: `campanha-${envio.id}`,
      telefone: envio.telefone,
      nome: envio.nome_utilidade || nomesPorTelefone.get(String(envio.telefone ?? "").replace(/\D/g, "")) || envio.telefone,
      mensagens: [],
      ultima_msg: envio.enviado_em ?? envio.created_at,
      modo: "campanha",
      somenteCampanha: true,
      statusCampanha: envio.status,
      cidade: envio.cidade_utilidade || cidadesPorTelefone.get(String(envio.telefone ?? "").replace(/\D/g, "")) || "Sem cidade",
    }));

  const itensDaLista = filterModo === "campanhas" ? campanhasSemResposta : conversasAtendimento;
  const termoBusca = search.trim().toLocaleLowerCase("pt-BR");
  const digitosBusca = search.replace(/\D/g, "");
  const filtered = itensDaLista.filter((c: any) => {
    const estado = business.mapa.get(c.id);
    const matchModo = (filterModo === "arquivadas" ? !!estado?.arquivada : !estado?.arquivada) &&
      (filterModo === "todos" || filterModo === "campanhas" || filterModo === "arquivadas" ||
      (filterModo === "nao_lidas" ? naoLida(c) :
       filterModo === "finalizadas" ? finalizada(c) :
       filterModo === "vencendo" ? !finalizada(c) && vencendo(c) :
       filterModo === "lembretes" ? lembretePendente(c) :
       filterModo === "acompanhamento" ? acompanhamento(c)!==null :
       filterModo === "prepedidos" ? temPrepedido(c) :
       filterModo === "pendentes" ? !finalizada(c) && precisaResponder(c) :
       filterModo === "respondidas" ? foiRespondida(c) :
       filterModo === "humano" ? (!config?.ativo || c.modo === "humano") && temMensagemDoCliente(c) :
       c.modo === filterModo));
    const telefoneLimpo = String(c.telefone ?? "").replace(/\D/g, "");
    const nomeContato = nomesPorTelefone.get(telefoneLimpo) ?? "";
    const matchSearch =
      !termoBusca ||
      String(c.nome ?? "").toLocaleLowerCase("pt-BR").includes(termoBusca) ||
      nomeContato.toLocaleLowerCase("pt-BR").includes(termoBusca) ||
      String(c.telefone ?? "").toLocaleLowerCase("pt-BR").includes(termoBusca) ||
      (digitosBusca.length >= 3 && telefoneLimpo.includes(digitosBusca));
    const cidade = c.cidade || cidadesPorTelefone.get(telefoneLimpo) || "Sem cidade";
    return matchModo && matchSearch && (cidadeFiltro === "todas" || cidade === cidadeFiltro)
      && (!etiquetaFiltro || !!estado?.etiquetas?.includes(etiquetaFiltro));
  }).sort((a: any, b: any) => {
    const aPin = business.mapa.get(a.id)?.fixada ? 1 : 0;
    const bPin = business.mapa.get(b.id)?.fixada ? 1 : 0;
    if(filterModo==="acompanhamento") return (acompanhamento(b)?.minutos??0)-(acompanhamento(a)?.minutos??0);
    if (aPin !== bPin) return bPin - aPin;
    return new Date(b.ultima_msg || 0).getTime() - new Date(a.ultima_msg || 0).getTime();
  });

  const iniciarConversa = async () => {
    const telefone = novoContato.telefone.replace(/\D/g, "");
    if (!telefone || telefone.length < 10) return toast.error("Informe um WhatsApp válido com DDD.");
    if (!novoContato.listaId) return toast.error("Escolha a cidade/lista deste contato.");
    setSalvandoNovaConversa(true);
    try {
      const contatoExistente = (contatosDasListas as any[]).find(
        (contato) => String(contato.telefone ?? "").replace(/\D/g, "") === telefone,
      );
      if (contatoExistente) {
        const { error } = await supabase
          .from("contatos_lista")
          .update({ nome: novoContato.nome.trim() || contatoExistente.nome, lista_id: novoContato.listaId })
          .eq("id", contatoExistente.id);
        if (error) throw error;
      } else {
        const { error } = await supabase
          .from("contatos_lista")
          .insert({ telefone, nome: novoContato.nome.trim() || null, lista_id: novoContato.listaId });
        if (error) throw error;
      }

      // Busca no banco, não só nas primeiras 100 conversas exibidas. Isso
      // evita recriar conversas antigas quando se inicia um atendimento.
      const { data: existente, error: buscaErro } = await supabase
        .from("whatsapp_conversas")
        .select("id")
        .eq("telefone", telefone)
        .limit(1)
        .maybeSingle();
      if (buscaErro) throw buscaErro;
      let conversaId = existente?.id;
      if (!conversaId) {
        const { data, error } = await supabase
          .from("whatsapp_conversas")
          .insert({ telefone, nome: novoContato.nome.trim() || null, mensagens: [], modo: "humano", ultima_msg: new Date().toISOString() })
          .select("id")
          .single();
        if (error?.code === "23505") {
          const { data: criadaEmParalelo, error: buscaParalela } = await supabase
            .from("whatsapp_conversas").select("id").eq("telefone", telefone).single();
          if (buscaParalela) throw buscaParalela;
          conversaId = criadaEmParalelo?.id;
        } else if (error) {
          throw error;
        } else {
          conversaId = data.id;
        }
      }
      await queryClient.invalidateQueries({ queryKey: ["whatsapp-conversas"] });
      await queryClient.invalidateQueries({ queryKey: ["whatsapp-contatos-das-listas"] });
      setActiveId(conversaId);
      setShowNovaConversa(false);
      setNovoContato({ nome: "", telefone: "", listaId: "" });
      toast.success("Contato salvo. Você já pode escrever a primeira mensagem.");
    } catch (error: any) {
      toast.error(error.message || "Não foi possível salvar o contato.");
    } finally {
      setSalvandoNovaConversa(false);
    }
  };

  const activeConversa = [...(conversas as any[]), ...campanhasSemResposta].find((c) => c.id === activeId);
  useEffect(() => {
    if (!activeId || activeId.startsWith("campanha-")) return;
    business.atualizar.mutate({ id: activeId, mudancas: {
      marcada_nao_lida: false, ultima_leitura: new Date().toISOString(),
    } });
  }, [activeId]);

  return (
    <div data-whatsapp-workspace className={`relative flex h-full min-h-0 overflow-hidden ${t.app}`}>
      {/* ── Sidebar esquerda ── */}
      <div
        className={`flex flex-col min-h-0 w-full md:w-[380px] shrink-0 border-r ${t.sidebar} ${t.divider} ${activeId && !showConfig ? "hidden md:flex" : "flex"}`}
      >
        {/* Header sidebar */}
        <div className={`h-[60px] flex items-center justify-between px-4 shrink-0 ${t.sidebarHeader}`}>
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-10 w-10 rounded-full bg-[#6a7175] flex items-center justify-center text-white font-bold text-sm shrink-0">
              <Bot size={18} />
            </div>
            <div className="min-w-0">
              <p className={`font-semibold text-[15px] leading-tight truncate ${t.text}`}>SaborosaMente</p>
              <p className={`text-[11px] leading-tight mt-0.5 ${config?.ativo ? "text-[#00a884]" : t.textSub}`}>
                {config?.ativo ? "IA ativa" : "IA pausada"}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={() => alterarAtivacaoIA(!config?.ativo)}
              disabled={!config || toggleAgenteMutation.isPending}
              className={`h-9 w-9 rounded-full grid place-items-center transition-all disabled:opacity-50 hover:bg-black/10 ${config?.ativo ? "text-[#00a884]" : "text-[#f0a202]"}`}
              title={config?.ativo ? "Pausar respostas da IA" : "Ativar respostas da IA"}
            >
              {toggleAgenteMutation.isPending ? <Loader2 size={17} className="animate-spin" /> : <Bot size={18} />}
            </button>
            {humanasCount > 0 && (
              <span className={`text-xs font-bold px-2 py-0.5 rounded-full ${t.badgeHumano}`}>
                {humanasCount}
              </span>
            )}
            <button
              onClick={() => setShowNovaConversa(true)}
              className={`p-2 rounded-full hover:bg-black/10 ${t.textSub}`}
              title="Nova conversa"
            >
              <Plus size={19} />
            </button>
            <WhatsAppReports conversas={conversasAtendimento} estados={business.estados}
              etiquetas={business.etiquetas} dark={dark}/>
            <BotaoNotificacoes alertas={alertas} dark={dark} />
            <button
              onClick={() => setDark(!dark)}
              className={`p-2 rounded-full hover:bg-black/10 ${t.textSub}`}
              title="Alternar tema"
            >
              {dark ? <Sun size={18} /> : <Moon size={18} />}
            </button>
            <button
              onClick={() => {
                setShowConfig(!showConfig);
                setActiveId(null);
              }}
              className={`p-2 rounded-full hover:bg-black/10 ${t.textSub}`}
              title="Configurações"
            >
              <Settings size={18} />
            </button>
          </div>
        </div>

        <div className={`flex items-center gap-2 px-3 py-2 shrink-0 border-b text-[11px] ${t.divider} ${t.textSub}`}>
          <span className={`h-2 w-2 rounded-full shrink-0 ${integridade.isError ? "bg-red-500" : integridade.data?.success ? "bg-[#00a884]" : "bg-amber-500"}`}/>
          <span className="min-w-0 flex-1" title="Consulta de leitura à API; não comprova a entrega de mensagens nem o funcionamento do webhook.">
            {integridade.isError ? "Falha ao consultar a Meta" : integridade.data?.success ? "API Meta acessível" : "Consultando API Meta"}
            {integridade.dataUpdatedAt > 0 && <span className="ml-1 opacity-70">· {new Date(integridade.dataUpdatedAt).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}</span>}
          </span>
          <button type="button" onClick={() => void integridade.refetch()} disabled={integridade.isFetching} className="font-semibold text-[#00a884] disabled:opacity-50">Verificar</button>
        </div>

        {/* Busca */}
        <div className={`px-3 py-2 shrink-0 ${t.sidebarSearch}`}>
          <div className={`h-9 flex items-center gap-3 rounded-lg px-3 ${t.sidebarSearchInput}`}>
            <Search size={16} className={t.textSub} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Pesquisar ou iniciar nova conversa"
              className="flex-1 bg-transparent text-[13px] outline-none min-w-0"
            />
          </div>
        </div>

        {/* Filtros */}
        <div className="flex gap-1.5 px-3 py-1.5 shrink-0 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {(["todos", "nao_lidas", "pendentes", "respondidas", "acompanhamento", "vencendo", "prepedidos", "lembretes", "finalizadas", "humano", "ia", "campanhas", "arquivadas"] as const).map((f) => (
            <button
              key={f}
              onClick={() => setFilterModo(f)}
              className={`whitespace-nowrap px-3 py-1.5 rounded-full text-[12px] font-medium border transition-all ${
                filterModo === f
                  ? dark
                    ? "bg-[#0a332c] border-[#0a332c] text-[#00a884]"
                    : "bg-[#e7fce8] border-[#e7fce8] text-[#008069]"
                  : dark
                    ? "bg-transparent border-[#2a3942] text-[#8696a0] hover:bg-[#202c33]"
                    : "bg-white border-[#e9edef] text-[#667781] hover:bg-[#f5f6f6]"
              }`}
            >
              {f === "acompanhamento" ? `Acompanhar (${acompanhamentosCount})` : f === "finalizadas" ? "Finalizadas" : f === "vencendo" ? "Vencendo em 1h" : f === "prepedidos" ? "Pré-pedidos" : f === "lembretes" ? "Lembretes" : f === "nao_lidas"
                ? "Não lidas (" + naoLidasCount + ")"
                : f === "arquivadas"
                  ? "Arquivadas (" + arquivadasCount + ")"
                  : f === "pendentes"
                ? `Não respondidas ${pendentesCount ? `(${pendentesCount})` : ""}`
                : f === "respondidas"
                  ? `Respondidas ${respondidasCount ? `(${respondidasCount})` : ""}`
                  : f === "todos"
                    ? `Todas (${conversasAtendimento.length})`
                    : f === "humano"
                      ? "Humano"
                      : f === "ia"
                        ? "IA"
                        : `Campanhas${carregandoCampanhas ? "" : campanhasSemResposta.length ? ` (${campanhasSemResposta.length})` : ""}`}
            </button>
          ))}
        </div>

        <div className={`px-3 pt-1 pb-2 shrink-0`}>
          <select
            value={cidadeFiltro}
            onChange={(event) => setCidadeFiltro(event.target.value)}
            className={`w-full h-8 rounded-lg border px-3 text-[12px] outline-none ${t.sidebarSearchInput} ${t.divider}`}
          >
            <option value="todas">Todas as cidades</option>
            {(listasDeContatos as any[]).map((lista) => (
              <option key={lista.id} value={lista.nome}>{lista.nome}</option>
            ))}
            <option value="Sem cidade">Sem cidade</option>
          </select>
        </div>

        <div className="px-3 pb-2 shrink-0">
          <select value={etiquetaFiltro} onChange={(e) => setEtiquetaFiltro(e.target.value)}
            aria-label="Filtrar por etiqueta"
            className={`w-full h-8 rounded-lg border px-3 text-[12px] outline-none ${t.sidebarSearchInput} ${t.divider}`}>
            <option value="">Todas as etiquetas</option>
            {business.etiquetas.map((e) => <option key={e.id} value={e.id}>{e.nome}</option>)}
          </select>
        </div>

        {/* Lista de conversas */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-y-contain">
          {isLoading ? (
            <div className="flex justify-center py-12">
              <Loader2 className="animate-spin text-[#00a884]" size={22} />
            </div>
          ) : filtered.length === 0 ? (
            <div className={`py-16 text-center ${t.textSub} text-sm`}>Nenhuma conversa</div>
          ) : (
            filtered.map((c: any) => {
              const isActive = activeId === c.id;
              const isHumano = !config?.ativo || c.modo === "humano";
              const isCampanha = c.somenteCampanha === true;
              const lastMsg = c.mensagens?.at(-1);
              const pendente = !isCampanha && !finalizada(c) && precisaResponder(c);
              const prioridadeFila=acompanhamento(c);
              const uteisFila = (Array.isArray(c.mensagens) ? c.mensagens : []).filter((m: any) => (m?.role === "user" || m?.role === "assistant")&&!m?.campaign_id&&!respostaAutomaticaExterna(m));
              const ultimoClienteFila = [...uteisFila].reverse().find((m: any) => m.role === "user");
              const timestampFila = Date.parse(String(ultimoClienteFila?.timestamp ?? ""));
              const janelaFila = Number.isFinite(timestampFila) ? timestampFila + 86400000 - relogioFila : null;
              const ultimoAtendenteFila = uteisFila.map((m: any) => m.role).lastIndexOf("assistant");
              const primeiroPendenteFila = uteisFila.slice(ultimoAtendenteFila + 1).find((m: any) => m.role === "user");
              const inicioEsperaFila = Date.parse(String(primeiroPendenteFila?.timestamp ?? ""));
              const esperaFila = Number.isFinite(inicioEsperaFila) ? Math.max(0, Math.floor((relogioFila - inicioEsperaFila) / 60000)) : null;
              const naoRespondidas = pendente ? [...(c.mensagens || [])].reverse().findIndex((m: any) => m?.role === "assistant") : 0;
              const avatarColor = "bg-[#6a7175]";
              const estado = business.mapa.get(c.id) ?? estadoPadrao(c.id);
              const aindaNaoLida = !isCampanha && naoLida(c);
              const etiquetasConversa = business.etiquetas.filter((e) => estado.etiquetas.includes(e.id));

              return (
                <div
                  key={c.id}
                  onClick={() => {
                    setActiveId(c.id);
                    setShowConfig(false);
                  }}
                  className={`flex items-center gap-3 px-3 py-2.5 min-h-[72px] cursor-pointer transition-all border-b ${t.divider} ${isActive ? t.contactItemActive : t.contactItem}`}
                >
                  <div
                    className={`h-[49px] w-[49px] rounded-full ${avatarColor} flex items-center justify-center text-white font-semibold text-sm shrink-0`}
                  >
                    {getInitials(c.nome || c.telefone)}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between mb-0.5">
                      <p className={`font-semibold text-sm truncate ${t.text}`}>
                        {estado.fixada && <Pin size={12} className="mr-1 inline text-[#00a884]" />}
                        {c.nome || c.telefone}
                      </p>
                      <span
                        className={`text-[11px] shrink-0 ml-2 ${isHumano ? "text-[#f0a202]" : t.textTime}`}
                      >
                        {formatMsgTime(c.ultima_msg)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <p className={`text-xs truncate ${t.textSub}`}>
                        {isCampanha
                          ? `📣 ${c.statusCampanha === "enviado" ? "Enviado à Meta" : c.statusCampanha === "entregue" ? "Entregue" : c.statusCampanha === "lido" ? "Lido" : c.statusCampanha}`
                          : pendente
                            ? <>💬 <b>Cliente respondeu:</b> {lastMsg?.content?.slice(0, 34) || (lastMsg?.media_path ? "anexo recebido" : "nova mensagem")}</>
                            : <>{lastMsg?.role === "assistant" ? (lastMsg?.manual ? "👤 " : "🤖 ") : ""}{lastMsg?.content?.slice(0, 45) || (lastMsg?.media_url ? "📎 Arquivo enviado" : "")}</>}
                      </p>
                      {aindaNaoLida ? (
                        <span className="ml-2 min-w-5 h-5 px-1.5 rounded-full text-[10px] font-black flex items-center justify-center shrink-0 bg-[#00a884] text-white" title="Não lida">●</span>
                      ) : pendente ? (
                        <span className="ml-2 min-w-5 h-5 px-1.5 rounded-full text-[10px] font-black flex items-center justify-center shrink-0 bg-red-500 text-white" title="Aguardando sua resposta">{Math.max(1, naoRespondidas)}</span>
                      ) : isHumano ? (
                        <span className={`ml-2 px-1.5 h-5 rounded-full text-[9px] font-bold flex items-center justify-center shrink-0 ${t.badgeHumano}`}>VOCÊ</span>
                      ) : null}
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-1">
                      {!isCampanha && finalizada(c) && <span className="text-[10px] font-semibold text-[#00a884]">Finalizada</span>}
                      {!isCampanha && lembretePendente(c) && <span className="text-[10px] font-semibold text-amber-600">Lembrete</span>}
                      {prioridadeFila && <span title={prioridadeFila.esperaEquipe?"Cliente aguardando atendimento":"Pré-pedido aguardando cliente; revisar antes de enviar qualquer mensagem"} className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${prioridadeFila.prioridade===3?"bg-red-500/15 text-red-500":prioridadeFila.prioridade===2?"bg-orange-500/15 text-orange-500":"bg-amber-500/15 text-amber-600"}`}>{prioridadeFila.esperaEquipe?"Responder":"Revisar pré-pedido"} · {prioridadeFila.prioridade===3?"18h+":prioridadeFila.prioridade===2?"2h+":"30min+"}</span>}
                      {pendente && esperaFila !== null && <span className="text-[10px] font-semibold text-orange-500">Espera: {esperaFila >= 60 ? Math.floor(esperaFila / 60) + "h " + esperaFila % 60 + "min" : esperaFila + "min"}</span>}
                      {!isCampanha && janelaFila !== null && janelaFila > 0 && janelaFila <= 3600000 && <span className="rounded bg-orange-500/15 px-1 text-[10px] font-semibold text-orange-500">Janela: {Math.ceil(janelaFila / 60000)}min</span>}
                      {pendente && janelaFila !== null && janelaFila <= 0 && <span className="text-[10px] text-amber-600">Janela encerrada</span>}
                      {etiquetasConversa.slice(0, 2).map((e) => (
                        <span key={e.id} className="rounded-full px-1.5 py-0.5 text-[9px] font-semibold text-white"
                          style={{ backgroundColor: e.cor }}>{e.nome}</span>
                      ))}
                      {!isCampanha && (
                        <div className="ml-auto flex items-center gap-0.5">
                          <button type="button" title={estado.fixada ? "Desafixar" : "Fixar conversa"}
                            onClick={(event) => { event.stopPropagation(); business.atualizar.mutate({ id: c.id, mudancas: { fixada: !estado.fixada } }); }}
                            className="rounded p-1 opacity-70 hover:bg-[#00a884]/15"><Pin size={13}/></button>
                          <button type="button" title={aindaNaoLida ? "Marcar lida" : "Marcar não lida"}
                            onClick={(event) => { event.stopPropagation(); business.atualizar.mutate({ id: c.id, mudancas: {
                              marcada_nao_lida: !aindaNaoLida,
                              ...(aindaNaoLida ? { ultima_leitura: new Date().toISOString() } : {}),
                            } }); }}
                            className="rounded p-1 opacity-70 hover:bg-[#00a884]/15"><CheckCheck size={13}/></button>
                          <button type="button" title={estado.arquivada ? "Desarquivar" : "Arquivar"}
                            onClick={(event) => {
                              event.stopPropagation();
                              business.atualizar.mutate({ id: c.id, mudancas: { arquivada: !estado.arquivada } });
                              if (activeId === c.id) setActiveId(null);
                            }}
                            className="rounded p-1 opacity-70 hover:bg-[#00a884]/15"><Archive size={13}/></button>
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </div>

      {/* ── Área principal (chat ou config) ── */}
      <div className="flex-1 min-h-0 min-w-0 hidden md:flex flex-col overflow-hidden">
        {showConfig ? (
          <PainelConfig
            dark={dark}
            config={config}
            setConfig={setConfig}
            saveConfig={saveConfig}
            saving={saving}
            onClose={() => setShowConfig(false)}
            onToggleIA={alterarAtivacaoIA}
            togglingIA={toggleAgenteMutation.isPending}
          />
        ) : activeConversa ? (
          <ChatView
            key={activeConversa.id}
            conversa={activeConversa}
             business={business}
             iaAtiva={config?.ativo === true}
            dark={dark}
            onBack={() => setActiveId(null)}
            onToggleModo={(id: string, modo: string) =>
              toggleModoMutation.mutate({ id, modoAtual: modo })
            }
          />
        ) : (
          <div className={`flex flex-col items-center justify-center h-full gap-4 ${t.chatBg}`}>
            <div
              className={`h-20 w-20 rounded-full ${dark ? "bg-[#202c33]" : "bg-[#f0f2f5]"} flex items-center justify-center`}
            >
              <MessageCircle size={36} className={t.textSub} />
            </div>
            <div className="text-center">
              <p className={`text-[20px] font-light ${t.text}`}>SaborosaMente • WhatsApp</p>
              <p className={`text-sm mt-1 ${t.textSub}`}>Selecione uma conversa para visualizar as mensagens</p>
            </div>
            <div className={`flex gap-6 text-center mt-2`}>
              {[
                { label: "Contatos", val: (conversas as any[]).length },
                { label: "Falta responder", val: pendentesCount },
                {
                  label: "Com IA",
                  val: config?.ativo ? (conversas as any[]).filter((c: any) => c.modo === "ia").length : 0,
                },
              ].map((s) => (
                <div key={s.label}>
                  <p
                    className={`text-2xl font-black ${dark ? "text-[#00a884]" : "text-[#128c7e]"}`}
                  >
                    {s.val}
                  </p>
                  <p className={`text-xs ${t.textSub}`}>{s.label}</p>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Mobile: simulador/configurações em fullscreen */}
      {showConfig && (
        <div className="md:hidden fixed inset-0 z-50 flex flex-col">
          <PainelConfig dark={dark} config={config} setConfig={setConfig} saveConfig={saveConfig}
            saving={saving} onClose={() => setShowConfig(false)} onToggleIA={alterarAtivacaoIA}
            togglingIA={toggleAgenteMutation.isPending}/>
        </div>
      )}
      {/* Mobile: chat em fullscreen */}
      {activeId && !showConfig && (
        <div className="md:hidden fixed inset-0 z-50 flex flex-col">
          {activeConversa && (
            <ChatView
              key={activeConversa.id}
              conversa={activeConversa}
             business={business}
             iaAtiva={config?.ativo === true}
              dark={dark}
              onBack={() => setActiveId(null)}
              onToggleModo={(id: string, modo: string) =>
                toggleModoMutation.mutate({ id, modoAtual: modo })
              }
            />
          )}
        </div>
      )}

      {showNovaConversa && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4">
          <div className={`w-full max-w-md rounded-2xl border p-5 shadow-2xl ${t.sidebar} ${t.divider}`}>
            <div className="flex items-center justify-between mb-4">
              <div>
                <p className={`font-bold ${t.text}`}>Nova conversa</p>
                <p className={`text-xs mt-0.5 ${t.textSub}`}>Salve o contato e comece o atendimento.</p>
              </div>
              <button onClick={() => setShowNovaConversa(false)} className={`p-1 ${t.textSub}`}><X size={20} /></button>
            </div>
            <div className="space-y-3">
              <input
                value={novoContato.nome}
                onChange={(event) => setNovoContato((atual) => ({ ...atual, nome: event.target.value }))}
                placeholder="Nome do contato"
                className={`w-full rounded-lg border px-3 py-2.5 text-sm outline-none ${t.sidebarSearchInput} ${t.divider}`}
              />
              <input
                value={novoContato.telefone}
                onChange={(event) => setNovoContato((atual) => ({ ...atual, telefone: event.target.value }))}
                placeholder="WhatsApp com DDD"
                inputMode="tel"
                className={`w-full rounded-lg border px-3 py-2.5 text-sm outline-none ${t.sidebarSearchInput} ${t.divider}`}
              />
              <select
                value={novoContato.listaId}
                onChange={(event) => setNovoContato((atual) => ({ ...atual, listaId: event.target.value }))}
                className={`w-full rounded-lg border px-3 py-2.5 text-sm outline-none ${t.sidebarSearchInput} ${t.divider}`}
              >
                <option value="">Selecione a cidade</option>
                {(listasDeContatos as any[]).map((lista) => <option key={lista.id} value={lista.id}>{lista.nome}</option>)}
              </select>
            </div>
            <div className="flex justify-end gap-2 mt-5">
              <button onClick={() => setShowNovaConversa(false)} className={`px-3 py-2 text-sm ${t.textSub}`}>Cancelar</button>
              <button
                onClick={iniciarConversa}
                disabled={salvandoNovaConversa}
                className="rounded-lg bg-[#00a884] px-4 py-2 text-sm font-bold text-white disabled:opacity-60"
              >
                {salvandoNovaConversa ? "Salvando..." : "Salvar e conversar"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
