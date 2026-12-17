import { createFileRoute } from "@tanstack/react-router";
import { useState, useRef, useEffect } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import {
  Upload,
  Image as ImageIcon,
  Send,
  Zap,
  CheckCircle2,
  AlertCircle,
  X,
  Eye,
  Edit,
  Trash2,
  Clock,
  Users,
  CircleDollarSign,
  CheckCheck,
  MessageCircle,
  MousePointerClick,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { toast } from "sonner";
import { Textarea } from "@/components/ui/textarea";
import {
  readCampaignDraft, writeCampaignDraft, clearCampaignDraft,
  saveCampaignMediaDraft, loadCampaignMediaDraft, clearCampaignMediaDraft,
} from "@/lib/campaign-draft-storage";

export const Route = createFileRoute("/admin/campanhas")({
  component: AdminCampaignPage,
  ssr: false,
});

// Tarifa de lista da Meta para template de Marketing entregue a destinatários
// no Brasil. A cobrança efetiva continua sendo a apurada pela Meta.
const TARIFA_MARKETING_BR = 0.3217;
const TARIFA_UTILIDADE_BR = 0.035;
const tarifaCategoria = (categoria: unknown) => categoria === "UTILITY" ? TARIFA_UTILIDADE_BR : categoria === "MARKETING" ? TARIFA_MARKETING_BR : null;
const nomeCategoria = (categoria: unknown) => categoria === "UTILITY" ? "Utilidade" : categoria === "MARKETING" ? "Marketing" : "Categoria não registrada";
const custoCategoria = (quantidade: number, categoria: unknown) => { const tarifa = tarifaCategoria(categoria); return tarifa === null ? "Não disponível" : formatarMoeda(quantidade * tarifa); };
const WHATSAPP_DRAFT_KEY = "saborosamente:whatsapp-marketing:rascunho:v1";
const LIMITE_CAMPANHA = 2000;
const PAGINA_CONTATOS = 1000;

async function buscarContatosLista(listaId: string) {
  const registros = [];
  for (let inicio = 0; ; inicio += PAGINA_CONTATOS) {
    const { data, error } = await supabase.from("contatos_lista").select("*")
      .eq("lista_id", listaId).order("created_at").order("id")
      .range(inicio, inicio + PAGINA_CONTATOS - 1);
    if (error) throw error;
    registros.push(...(data ?? []));
    if ((data ?? []).length < PAGINA_CONTATOS) return registros;
  }
}

type WhatsAppDraft = {
  nome: string;
  mensagem: string;
  midiaTipo: "imagem" | "video" | "nenhuma";
  contatosEditaveis: string[];
  mostrarListaCompleta: boolean;
  listaCarregada: string | null;
  templateSelecionado: any;
  templateVariaveis: string[];
  usarTemplate: boolean;
  modoUtilidade?: "automatico" | "manual";
  categoriaCampanha?: "MARKETING" | "UTILITY";
};

const EMPTY_WHATSAPP_DRAFT: WhatsAppDraft = {
  nome: "", mensagem: "", midiaTipo: "nenhuma", contatosEditaveis: [],
  mostrarListaCompleta: false, listaCarregada: null,
  templateSelecionado: null, templateVariaveis: [], usarTemplate: false,
};

function telefoneCampanhaNormalizado(valor: unknown) {
  const d = String(valor ?? "").replace(/\D/g, "");
  return d.length === 10 || d.length === 11 ? "55" + d : d;
}
function cidadeAvisoEntrega(valor: unknown) {
  const normal = String(valor ?? "").trim().normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const cidades: Record<string,string> = {"sao bento do sul":"São Bento do Sul","sbs":"São Bento do Sul","rio negrinho":"Rio Negrinho","corupa":"Corupá","campo alegre":"Campo Alegre","pien":"Piên","mafra":"Mafra","rio negro":"Rio Negro"};
  return cidades[normal] || "";
}
function primeiroNomeAviso(valor: unknown) {
  const nome = String(valor ?? "").trim().split(/\s+/)[0] || "";
  if (!/^[\p{L}][\p{L}'’-]{1,39}$/u.test(nome) || /^(cliente|contato|desconhecido|sem|whatsapp|null|undefined)$/i.test(nome)) return "";
  return nome;
}
type DadosAviso = { telefone: string; nome: string; cidade: string };
function formatarMoeda(valor: number) {
  return valor.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
}

function AdminCampaignPage() {
  const draftInicial = useRef<WhatsAppDraft | null>(null);
  if (!draftInicial.current) {
    draftInicial.current = readCampaignDraft(WHATSAPP_DRAFT_KEY, EMPTY_WHATSAPP_DRAFT);
  }
  const midiaManipulada = useRef(false);
  const [rascunhoSalvo, setRascunhoSalvo] = useState(false);
  const [restaurandoMidia, setRestaurandoMidia] = useState(draftInicial.current.midiaTipo !== "nenhuma");
  const [tabAtivo, setTabAtivo] = useState<"criar" | "contatos" | "historico" | "templates">(
    "criar",
  );
  const [nomesCampanha, setNomesCampanha] = useState(draftInicial.current.nome);
  const [mensagem, setMensagem] = useState(draftInicial.current.mensagem);
  const [imagemPreview, setImagemPreview] = useState<string | null>(null);
  const [imagemFile, setImagemFile] = useState<File | null>(null);
  const [videoPreview, setVideoPreview] = useState<string | null>(null);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [midiaTipo, setMidiaTipo] = useState<"imagem" | "video" | "nenhuma">(draftInicial.current.midiaTipo);
  const [enviando, setEnviando] = useState(false);
  const [midiaTrocandoId, setMidiaTrocandoId] = useState<string | null>(null);
  const [campanhaAcaoId, setCampanhaAcaoId] = useState<string | null>(null);
  const [mostrarListaCompleta, setMostrarListaCompleta] = useState(draftInicial.current.mostrarListaCompleta);
  const [contatosEditaveis, setContatosEditaveis] = useState<string[]>(draftInicial.current.contatosEditaveis);
  const [campanhaDetalhes, setCampanhaDetalhes] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const templateImageInputRef = useRef<HTMLInputElement>(null);
  const templateVideoInputRef = useRef<HTMLInputElement>(null);
  const csvInputRef = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();

  const { data: segmentosClientes = [] } = useQuery({
    queryKey: ["campanhas-segmentos-clientes"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("segmentos_clientes");
      if (error) throw error;
      return data ?? [];
    },
    staleTime: 60_000,
  });

  const {
    data: filaRecompra = [],
    refetch: refetchFilaRecompra,
  } = useQuery({
    queryKey: ["campanhas-fila-recompra"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("campanhas_recompra_fila")
        .select("id,user_id,telefone,nome,dias_sem_comprar,segmento,status")
        .eq("status", "pendente")
        .order("dias_sem_comprar", { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
    staleTime: 30_000,
  });

  const {
    data: alertasReposicaoProntos = [],
    refetch: refetchAlertasReposicao,
  } = useQuery({
    queryKey: ["campanhas-alertas-reposicao-prontos"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("alertas_reposicao_prontos");
      if (error) throw error;
      return data ?? [];
    },
    staleTime: 30_000,
  });

  const carregarAlertasReposicao = () => {
    const contatos = (alertasReposicaoProntos as any[])
      .map((item) => String(item.telefone || "").replace(/\D/g, ""))
      .filter((telefone) => telefone.length >= 10);
    setListaCarregada(null);
    setContatosEditaveis(Array.from(new Set(contatos)));
    setMostrarListaCompleta(true);
    toast.success(`${contatos.length} contatos de reposição carregados.`);
  };

  const carregarSegmento = (segmento: string) => {
    const telefones = (segmentosClientes as any[])
      .filter((item) => item.segmento === segmento && item.telefone)
      .map((item) => String(item.telefone).replace(/\D/g, ""))
      .filter((telefone) => telefone.length >= 10);
    setListaCarregada(null);
    setContatosEditaveis(Array.from(new Set(telefones)));
    setMostrarListaCompleta(true);
    toast.success(`${telefones.length} contatos do segmento ${segmento} carregados.`);
  };

  const carregarFilaRecompra = async () => {
    const contatos = (filaRecompra as any[])
      .map((item) => String(item.telefone || "").replace(/\D/g, ""))
      .filter((telefone) => telefone.length >= 10);
    setListaCarregada(null);
    setContatosEditaveis(Array.from(new Set(contatos)));
    setMostrarListaCompleta(true);
    if ((filaRecompra as any[]).length) {
      await supabase
        .from("campanhas_recompra_fila")
        .update({ status: "carregado", updated_at: new Date().toISOString() })
        .in("id", (filaRecompra as any[]).map((item) => item.id));
      refetchFilaRecompra();
    }
    toast.success(`${contatos.length} clientes de recompra carregados.`);
  };

  const atualizarFilaRecompra = async () => {
    const { data, error } = await supabase.rpc("regerar_fila_recompra");
    if (error) return toast.error(error.message);
    await refetchFilaRecompra();
    toast.success(`Fila atualizada: ${Number(data || 0)} pendentes.`);
  };

  // Query para histórico de campanhas
  const { data: campanhas = [], isLoading: carregandoCampanhas, isError: erroHistoricoCampanhas } = useQuery({
    queryKey: ["campanhas-historico"],
    queryFn: async () => {
      // O painel antigo usava contadores persistidos que não acompanhavam
      // as mudanças de status recebidas depois do encerramento da campanha.
      // Esta visão agrega os próprios envios, respeitando as políticas RLS.
      const [{ data: campanhasBanco, error: campanhasErro }, { data: resumos, error: resumosErro }] =
        await Promise.all([
          supabase.from("campanhas_whatsapp").select("*").order("created_at", { ascending: false }),
          (supabase as any).from("campanhas_whatsapp_resumo").select("*"),
        ]);
      if (campanhasErro || resumosErro) throw campanhasErro || resumosErro;
      const porCampanha = new Map<string, any>(
        ((resumos ?? []) as any[]).map((resumo) => [String(resumo.campanha_id), resumo]),
      );
      return (campanhasBanco ?? []).map((campanha) => ({
        ...campanha,
        resumo: porCampanha.get(campanha.id) ?? null,
      }));
    },
    staleTime: 10_000,
    refetchInterval: tabAtivo === "historico" ? 10_000 : false,
  });

  // Query para listas de contatos
  const {
    data: listas = [],
    isLoading: carregandoListas,
    refetch: refetchListas,
  } = useQuery({
    queryKey: ["listas-contatos"],
    queryFn: async () => {
      const { data } = await supabase
        .from("listas_contatos")
        .select("*")
        .order("created_at", { ascending: false });

      console.log("Listas carregadas:", data); // Debug
      return data || [];
    },
    staleTime: 5000, // Reduzir para sempre carregar fresco
    refetchOnWindowFocus: false, // Refetch quando voltar à janela
    refetchOnMount: true, // Refetch ao montar
  });

  type ClienteDinamico = { nome: string; telefone: string; cidade: string | null; email: string | null; marketing_autorizado: boolean };
  const { data: clientesDinamicos = [], refetch: atualizarClientesDinamicos } = useQuery({
    queryKey: ["campanhas-clientes-por-cidade"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("clientes_campanhas_por_cidade");
      if (error) throw error;
      return (data ?? []) as ClienteDinamico[];
    },
    staleTime: 30_000,
    refetchInterval: 60_000,
    refetchOnWindowFocus: false,
  });
  const cidadesDinamicas = Array.from(new Set(clientesDinamicos.map(c => c.cidade?.trim()).filter(Boolean) as string[])).sort((a,b) => a.localeCompare(b, "pt-BR"));
  const carregarClientesCidade = (cidade: string) => {
    const grupo = clientesDinamicos.filter(c => cidade === "__TODAS__" || c.cidade === cidade);
    const autorizados = grupo.filter(c => c.marketing_autorizado);
    setContatosEditaveis(Array.from(new Set(autorizados.map(c => c.telefone))));
    setMostrarListaCompleta(true);
    toast.info(`${autorizados.length} de ${grupo.length} cadastros possuem autorizacao para campanhas.`);
  };

  // Estado para gerenciar listas
  const [novaListaNome, setNovaListaNome] = useState("");
  const [novaListaDescricao, setNovaListaDescricao] = useState("");
  const [listaEditando, setListaEditando] = useState<any>(null);
  const [contatosLista, setContatosLista] = useState<any[]>([]);
  const listaInputRef = useRef<HTMLInputElement>(null);
  const [listaCarregada, setListaCarregada] = useState<string | null>(draftInicial.current.listaCarregada);
  const [listasMultiplas, setListasMultiplas] = useState<string[]>([]);
  const [dadosAvisosListas, setDadosAvisosListas] = useState<DadosAviso[]>([]);
  const [carregandoMultiplas, setCarregandoMultiplas] = useState(false);
  const carregarMultiplas = async () => {
    if (!listasMultiplas.length || carregandoMultiplas) return;
    setCarregandoMultiplas(true);
    try {
      const grupos = await Promise.all(listasMultiplas.map(async id => {
        if (id.startsWith("cidade:")) return clientesDinamicos.filter(c => c.cidade === id.slice(7) && c.marketing_autorizado).map(c => ({telefone: String(c.telefone || ""), nome: String(c.nome || ""), cidade: String(c.cidade || "")}));
        const lista = listas.find((l: any) => l.id === id);
        return (await buscarContatosLista(id)).map(c => ({telefone: String(c.telefone || ""), nome: String(c.nome || ""), cidade: cidadeAvisoEntrega(lista?.nome)}));
      }));
      const unicos = new Map<string, string>();
      for (const contato of grupos.flat()) {
        const chave = telefoneCampanhaNormalizado(contato.telefone);
        if (chave.length >= 12 && chave.length <= 15) unicos.set(chave, chave);
      }
      setDadosAvisosListas(grupos.flat());
      setContatosEditaveis([...unicos.values()]);
      setListaCarregada(null);
      setMostrarListaCompleta(true);
      toast.success(listasMultiplas.length + " listas reunidas · " + unicos.size + " contatos únicos");
      if (unicos.size > LIMITE_CAMPANHA) toast.warning("Limite de " + LIMITE_CAMPANHA + " contatos por campanha. Reduza a seleção antes de enviar.");
    } catch {
      toast.error("Não foi possível carregar todas as listas. A seleção anterior foi preservada.");
    } finally { setCarregandoMultiplas(false); }
  };

  // Estado para templates
  const [templateSelecionado, setTemplateSelecionado] = useState<any>(draftInicial.current.templateSelecionado);
  const [categoriaCampanha, setCategoriaCampanha] = useState<"MARKETING" | "UTILITY">(draftInicial.current.categoriaCampanha || (draftInicial.current.templateSelecionado?.category === "UTILITY" ? "UTILITY" : "MARKETING"));
  const [modoUtilidade,setModoUtilidade] = useState<"automatico"|"manual">(draftInicial.current.modoUtilidade || "automatico");
  const manualUtilidade = categoriaCampanha === "UTILITY" && modoUtilidade === "manual";
  const [templateVariaveis, setTemplateVariaveis] = useState<string[]>(draftInicial.current.templateVariaveis);
  const [documentoFile,setDocumentoFile] = useState<File|null>(null);
  const [confirmarManual,setConfirmarManual] = useState(false);
  const modeloManual = manualUtilidade && templateSelecionado ? {name:templateSelecionado.name,language:templateSelecionado.language,variaveis:templateVariaveis} : undefined;
  const [cidadesRotaAviso,setCidadesRotaAviso] = useState<string[]>([]);
  const [previsaoValidada,setPrevisaoValidada] = useState<any>(null);
  const [validandoAvisos,setValidandoAvisos] = useState(false);
  const [rotaConfirmada,setRotaConfirmada] = useState(false);
  const chavePrevisao = JSON.stringify([contatosEditaveis,cidadesRotaAviso,modoUtilidade,modeloManual,imagemFile?.name,imagemFile?.lastModified,videoFile?.name,videoFile?.lastModified,documentoFile?.name,documentoFile?.lastModified]);
  const cidadesRotaOpcoes = ["São Bento do Sul","Corupá","Rio Negrinho","Campo Alegre","Piên","Mafra","Rio Negro"];
  const [anterior,setAnterior] = useState({telefone:"",nome:"",cidade:"",data:"",evidencia:"",solicitacao_especifica:false});
  const [salvandoAnterior,setSalvandoAnterior] = useState(false);
  const registrarAnterior = async () => {
    if(salvandoAnterior||!anterior.solicitacao_especifica) return;
    setSalvandoAnterior(true);
    try {
      const {data,error}=await supabase.functions.invoke("whatsapp-campanha-enviar",{body:{action:"registrar_solicitacao_anterior",solicitacao_anterior:anterior}});
      if(error||!data?.success) {
        const detalhe=error?.context instanceof Response?await error.context.json().catch(()=>null):null;
        throw Error(detalhe?.error||data?.error||error?.message||"Não foi possível registrar.");
      }
      toast.success("Solicitação anterior registrada.");
      setAnterior({telefone:"",nome:"",cidade:"",data:"",evidencia:"",solicitacao_especifica:false});setPrevisaoValidada(null);setRotaConfirmada(false);
    } catch(e:any){toast.error(e.message);} finally{setSalvandoAnterior(false);}
  };
  const consultarAvisos = async () => {
    if(validandoAvisos) return;
    setValidandoAvisos(true); setRotaConfirmada(false); setPrevisaoValidada(null);
    try {
      const {data,error} = await supabase.functions.invoke("whatsapp-campanha-enviar",{body:{action:"prever_avisos",contatos:contatosEditaveis.filter(t=>t.trim()),cidades:cidadesRotaAviso,manual:modeloManual}});
      if(error || !data?.success) {
        const detalhe = error?.context instanceof Response ? await error.context.json().catch(()=>null) : null;
        throw Error(detalhe?.error || data?.error || error?.message || "Falha ao validar avisos.");
      }
      setPrevisaoValidada({...data,chave:chavePrevisao});
    } catch(e:any){toast.error(e.message);} finally{setValidandoAvisos(false);}
  };
  const enviarAvisosValidados = async () => {
    if(validandoAvisos || !rotaConfirmada || previsaoValidada?.chave!==chavePrevisao || !previsaoValidada?.elegiveis?.length) return;
    if(manualUtilidade && (!modeloManual || !confirmarManual)) return;
    if(!window.confirm("Confirma o envio dos avisos solicitados para "+previsaoValidada.elegiveis.length+" destinatários?")) return;
    setValidandoAvisos(true);
    try {
      const format=manualUtilidade?templateSelecionado?.headerFormat:null;
      const arquivo=format==="IMAGE"?imagemFile:format==="VIDEO"?videoFile:format==="DOCUMENT"?documentoFile:null;
      let url:string|null=null;
      if (["IMAGE","VIDEO","DOCUMENT"].includes(format)) {
        if (!arquivo) throw Error("Selecione a mídia do cabeçalho.");
        if (format==="IMAGE" && !["image/jpeg","image/png"].includes(arquivo.type)) throw Error("Use JPG ou PNG.");
        if (format==="VIDEO" && arquivo.type!=="video/mp4") throw Error("Use MP4.");
        if (format==="DOCUMENT" && arquivo.type!=="application/pdf") throw Error("Use PDF.");
        const extensao=format==="DOCUMENT"?"pdf":format==="VIDEO"?"mp4":arquivo.type==="image/png"?"png":"jpg";
        const path="aviso-"+crypto.randomUUID()+"."+extensao;
        const {error:uploadError}=await supabase.storage.from("campanhas").upload(path,arquivo,{contentType:arquivo.type,upsert:false});
        if(uploadError) throw uploadError;
        url=supabase.storage.from("campanhas").getPublicUrl(path).data.publicUrl;
      }
      const {data,error}=await supabase.functions.invoke("whatsapp-campanha-enviar",{body:{action:"enviar_avisos",contatos:contatosEditaveis.filter(t=>t.trim()),cidades:cidadesRotaAviso,nome_campanha:nomesCampanha,confirmar_rota:true,manual:modeloManual?{...modeloManual,snapshot:previsaoValidada.snapshot,...(format==="DOCUMENT"?{document_url:url}:{})}:undefined,imagem_url:format==="IMAGE"?url:null,video_url:format==="VIDEO"?url:null}});
      if(error || !data?.success) {
        const detalhe = error?.context instanceof Response ? await error.context.json().catch(()=>null) : null;
        throw Error(detalhe?.error || data?.error || error?.message || "Falha ao iniciar campanha.");
      }
      toast.success("Campanha de avisos iniciada: "+data.total+" destinatários.");
      setPrevisaoValidada(null);setRotaConfirmada(false);setContatosEditaveis([]);
      queryClient.invalidateQueries({queryKey:["campanhas-historico"]});
      if(data.campanha_id) setCampanhaDetalhes(data.campanha_id);
      setTabAtivo("historico");
    } catch(e:any){toast.error(e.message);} finally{setValidandoAvisos(false);}
  };
  const dadosPorTelefoneAviso = new Map<string, DadosAviso[]>();
  for (const contato of [...clientesDinamicos, ...dadosAvisosListas]) {
    const chave = telefoneCampanhaNormalizado(contato.telefone);
    if (!chave) continue;
    const grupo = dadosPorTelefoneAviso.get(chave) || [];
    grupo.push({ telefone: chave, nome: String(contato.nome || ""), cidade: String(contato.cidade || "") });
    dadosPorTelefoneAviso.set(chave, grupo);
  }
  const previaAvisos = [...new Set(contatosEditaveis.map(telefoneCampanhaNormalizado).filter(Boolean))].map(telefone => {
    const dados = dadosPorTelefoneAviso.get(telefone) || [];
    const cidades = [...new Set(dados.map(d => cidadeAvisoEntrega(d.cidade)).filter(Boolean))];
    const nomes = [...new Set(dados.map(d => primeiroNomeAviso(d.nome)).filter(Boolean))];
    const nome = nomes.length === 1 ? nomes[0] : "";
    const cidade = cidades.length === 1 ? cidades[0] : "";
    return { telefone, nome, cidade, motivo: cidades.length > 1 ? "Cidade conflitante" : !cidade ? "Sem cidade confirmada" : "", modelo: nome ? "utilidade_entrega" : "utilidade_sem_nome_entrega" };
  });
  const [usarTemplate, setUsarTemplate] = useState(draftInicial.current.usarTemplate);
  const [novoTemplate, setNovoTemplate] = useState({
    name: "",
    category: "MARKETING",
    header: "",
    headerType: "NONE",
    body: "",
    footer: "",
    variableExamples: [] as string[],
    buttons: [] as {
      type: "URL" | "PHONE_NUMBER" | "QUICK_REPLY";
      text: string;
      url?: string;
      phone_number?: string;
    }[],
  });
  const [imagemModelo, setImagemModelo] = useState<File | null>(null);
  const [videoModelo, setVideoModelo] = useState<File | null>(null);

  // Guarda o preenchimento, mas nunca uma autorização para disparar.
  useEffect(() => {
    const preenchido = Boolean(
      nomesCampanha || mensagem || contatosEditaveis.length || listaCarregada ||
      usarTemplate || midiaTipo !== "nenhuma",
    );
    if (!preenchido) {
      clearCampaignDraft(WHATSAPP_DRAFT_KEY);
      setRascunhoSalvo(false);
      return;
    }
    setRascunhoSalvo(writeCampaignDraft(WHATSAPP_DRAFT_KEY, {
      nome: nomesCampanha, mensagem, midiaTipo, contatosEditaveis,
      mostrarListaCompleta, listaCarregada, templateSelecionado, templateVariaveis, usarTemplate, modoUtilidade, categoriaCampanha,
    } satisfies WhatsAppDraft));
  }, [
    nomesCampanha, mensagem, midiaTipo, contatosEditaveis, mostrarListaCompleta,
    listaCarregada, templateSelecionado, templateVariaveis, usarTemplate, modoUtilidade, categoriaCampanha,
  ]);

  useEffect(() => {
    let ativo = true;
    void loadCampaignMediaDraft(WHATSAPP_DRAFT_KEY).then((midia) => {
      if (!ativo || midiaManipulada.current || !midia ||
          midia.kind !== draftInicial.current?.midiaTipo) return;
      if (midia.kind === "imagem") setImagemFile(midia.file);
      if (midia.kind === "video") setVideoFile(midia.file);
      const reader = new FileReader();
      reader.onload = () => {
        if (!ativo || midiaManipulada.current) return;
        if (midia.kind === "imagem") setImagemPreview(reader.result as string);
        if (midia.kind === "video") setVideoPreview(reader.result as string);
      };
      reader.readAsDataURL(midia.file);
    }).finally(() => { if (ativo) setRestaurandoMidia(false); });
    return () => { ativo = false; };
  }, []);

  // Query para buscar templates aprovados da Meta
  const {
    data: templates = [],
    isLoading: carregandoTemplates,
    refetch: refetchTemplates,
  } = useQuery({
    queryKey: ["whatsapp-templates"],
    queryFn: async () => {
      const { data, error } = await supabase.functions.invoke("whatsapp-templates");
      if (error) throw error;
      return data?.templates || [];
    },
    staleTime: 5 * 60_000,
    enabled: false, // Só busca quando o usuário quiser
  });

  const criarTemplateMutation = useMutation({
    mutationFn: async () => {
      let sampleImageUrl: string | undefined;
      let sampleVideoUrl: string | undefined;
      if (novoTemplate.headerType === "IMAGE") {
        if (!imagemModelo) throw new Error("Escolha uma imagem de exemplo para o cabeçalho.");
        if (
          !imagemModelo.type.match(/^image\/(jpeg|png)$/) ||
          imagemModelo.size > 5 * 1024 * 1024
        ) {
          throw new Error("Use uma imagem JPG ou PNG de até 5 MB.");
        }
        const extension = imagemModelo.type === "image/png" ? "png" : "jpg";
        const path = `template-sample-${Date.now()}-${crypto.randomUUID()}.${extension}`;
        const { error: uploadError } = await supabase.storage
          .from("campanhas")
          .upload(path, imagemModelo, { upsert: false, contentType: imagemModelo.type });
        if (uploadError) throw uploadError;
        sampleImageUrl = supabase.storage.from("campanhas").getPublicUrl(path).data.publicUrl;
      }
      if (novoTemplate.headerType === "VIDEO") {
        if (!videoModelo) throw new Error("Escolha um vídeo de exemplo para o cabeçalho.");
        if (videoModelo.type !== "video/mp4" || videoModelo.size > 16 * 1024 * 1024) {
          throw new Error("Use um vídeo MP4 de até 16 MB.");
        }
        const path = `template-sample-${Date.now()}-${crypto.randomUUID()}.mp4`;
        const { error: uploadError } = await supabase.storage
          .from("campanhas")
          .upload(path, videoModelo, { upsert: false, contentType: videoModelo.type });
        if (uploadError) throw uploadError;
        sampleVideoUrl = supabase.storage.from("campanhas").getPublicUrl(path).data.publicUrl;
      }
      const { data, error } = await supabase.functions.invoke("whatsapp-templates", {
        method: "POST",
        body: {
          action: "create",
          template: { ...novoTemplate, language: "pt_BR", sampleImageUrl, sampleVideoUrl },
        },
      });
      if (error) {
        const response =
          error.context instanceof Response ? await error.context.json().catch(() => null) : null;
        throw new Error(response?.error || error.message || "Não foi possível enviar o template.");
      }
      if (data?.error) throw new Error(data.error);
      return data;
    },
    onSuccess: async () => {
      toast.success("Template enviado para aprovação da Meta.");
      setNovoTemplate({
        name: "",
        category: "MARKETING",
        header: "",
        headerType: "NONE",
        body: "",
        footer: "",
        variableExamples: [],
        buttons: [],
      });
      setImagemModelo(null);
      setVideoModelo(null);
      await refetchTemplates();
    },
    onError: (error: Error) => toast.error(error.message),
  });

  // Query para envios da campanha selecionada (tempo real)
  const { data: enviosCampanha = [], refetch: refetchEnvios, isError: erroAoBuscarEnvios } = useQuery({
    queryKey: ["envios-campanha", campanhaDetalhes],
    queryFn: async () => {
      if (!campanhaDetalhes) return [];
      const registros = [];
      for (let inicio = 0; ; inicio += PAGINA_CONTATOS) {
        const { data, error } = await supabase.from("campanhas_whatsapp_envios")
          .select("*").eq("campanha_id", campanhaDetalhes)
          .order("created_at").order("id").range(inicio, inicio + PAGINA_CONTATOS - 1);
        if (error) throw error;
        registros.push(...(data ?? []));
        if ((data ?? []).length < PAGINA_CONTATOS) return registros;
      }
    },
    enabled: !!campanhaDetalhes,
    refetchInterval: campanhaDetalhes ? 3000 : false, // Atualiza a cada 3s
  });

  const { data: metricasCampanha = null } = useQuery({
    queryKey: ["metricas-campanha", campanhaDetalhes],
    queryFn: async () => {
      if (!campanhaDetalhes) return null;
      const { data, error } = await supabase.functions.invoke("whatsapp-campanha-metricas", {
        body: { campanha_id: campanhaDetalhes },
      });
      if (error) throw error;
      return data || null;
    },
    enabled: !!campanhaDetalhes,
    refetchInterval: campanhaDetalhes ? 60000 : false,
  });

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    let file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      toast.error("Por favor, selecione uma imagem válida");
      return;
    }

    if (file.type === "image/webp") {
      try {
        const bitmap=await createImageBitmap(file);
        const canvas=document.createElement("canvas"); canvas.width=bitmap.width; canvas.height=bitmap.height;
        canvas.getContext("2d")!.drawImage(bitmap,0,0); bitmap.close();
        const blob=await new Promise<Blob|null>(resolve=>canvas.toBlob(resolve,"image/png"));
        if(!blob) throw Error("Falha na conversão");
        file=new File([blob],file.name.replace(/\.webp$/i,".png"),{type:"image/png"});
      } catch { toast.error("Não foi possível converter a imagem WEBP. Use JPG ou PNG."); return; }
    }
    if (!["image/jpeg","image/png"].includes(file.type)) { toast.error("Use JPG, PNG ou WEBP."); return; }
    if (file.size > 5 * 1024 * 1024) {
      toast.error("Imagem muito grande (máximo 5MB)");
      return;
    }

    midiaManipulada.current = true;
    setRestaurandoMidia(false);
    void saveCampaignMediaDraft(WHATSAPP_DRAFT_KEY, file, "imagem").then((salvo) => {
      if (!salvo) toast.warning("A imagem não pôde ser salva neste navegador. Se recarregar, selecione novamente.");
    });
    setImagemFile(file);
    setMidiaTipo("imagem");
    setVideoFile(null);
    setVideoPreview(null);

    const reader = new FileReader();
    reader.onload = (event) => {
      setImagemPreview(event.target?.result as string);
    };
    reader.readAsDataURL(file);
  };

  const handleVideoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.type.startsWith("video/")) {
      toast.error("Por favor, selecione um vídeo válido");
      return;
    }

    if (file.size > 16 * 1024 * 1024) {
      toast.error("Vídeo muito grande (máximo 16MB)");
      return;
    }

    midiaManipulada.current = true;
    setRestaurandoMidia(false);
    void saveCampaignMediaDraft(WHATSAPP_DRAFT_KEY, file, "video").then((salvo) => {
      if (!salvo) toast.warning("O vídeo não pôde ser salvo neste navegador. Se recarregar, selecione novamente.");
    });
    setVideoFile(file);
    setMidiaTipo("video");
    setImagemFile(null);
    setImagemPreview(null);

    const reader = new FileReader();
    reader.onload = (event) => {
      setVideoPreview(event.target?.result as string);
    };
    reader.readAsDataURL(file);
  };

  const handleImportarCSV = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (!file.name.endsWith(".csv")) {
      toast.error("Por favor, selecione um arquivo CSV");
      return;
    }

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const csv = (event.target?.result as string).replace(/^\uFEFF/, "");
        const linhas = csv.split(/\r?\n/).filter((l) => l.trim());
        const lerColunas = (linha: string) => {
          const colunas: string[] = [];
          let valor = "";
          let entreAspas = false;
          for (let i = 0; i < linha.length; i++) {
            const caractere = linha[i];
            if (caractere === '"') {
              if (entreAspas && linha[i + 1] === '"') {
                valor += '"';
                i++;
              } else entreAspas = !entreAspas;
            } else if (caractere === "," && !entreAspas) {
              colunas.push(valor.trim());
              valor = "";
            } else valor += caractere;
          }
          colunas.push(valor.trim());
          return colunas;
        };

        const cabecalho = lerColunas(linhas[0] || "").map((coluna) => coluna.toLowerCase());
        const colunaTelefone = cabecalho.findIndex((coluna) =>
          ["phone number", "telefone", "phone", "celular", "whatsapp"].includes(coluna),
        );
        const dados = colunaTelefone >= 0 ? linhas.slice(1) : linhas;
        const telefonesParsed = dados
          .map((linha) => {
            const colunas = lerColunas(linha);
            const candidato = colunaTelefone >= 0 ? colunas[colunaTelefone] : linha;
            return (candidato || "").replace(/\D/g, "");
          })
          .filter((telefone) => telefone.length >= 10 && telefone.length <= 15);

        if (telefonesParsed.length === 0) {
          toast.error("Nenhum telefone válido encontrado no CSV");
          return;
        }

        // Adicionar aos contatos existentes (evitar duplicatas)
        const contatosAtualizado = Array.from(new Set([...contatosEditaveis, ...telefonesParsed]));
        setContatosEditaveis(contatosAtualizado);
        toast.success(`✓ Importados ${telefonesParsed.length} contatos`);
      } catch (err) {
        toast.error("Erro ao processar CSV");
      }
    };
    reader.readAsText(file);
  };

  // Funções para gerenciar listas
  const criarNovaLista = async () => {
    if (!novaListaNome.trim()) {
      toast.error("Digite o nome da lista");
      return;
    }

    try {
      const { data, error } = await supabase
        .from("listas_contatos")
        .insert([
          {
            nome: novaListaNome,
            descricao: novaListaDescricao,
            quantidade_contatos: 0,
          },
        ])
        .select()
        .single();

      if (error) throw error;

      setNovaListaNome("");
      setNovaListaDescricao("");
      toast.success("Lista criada com sucesso!");
      refetchListas();
    } catch (err) {
      toast.error("Erro ao criar lista");
    }
  };

  const carregarContatosLista = async (listaId: string) => {
    try {
      const data = await buscarContatosLista(listaId);
      setContatosLista(data);
      setListaEditando(listaId);
    } catch (err) {
      toast.error("Erro ao carregar contatos");
    }
  };

  const adicionarContatoALista = async (listaId: string, telefone: string, nome?: string) => {
    if (!telefone.trim()) {
      toast.error("Digite um telefone");
      return;
    }

    try {
      const { error } = await supabase.from("contatos_lista").insert([
        {
          lista_id: listaId,
          telefone: telefone.replace(/\D/g, ""),
          nome: nome || null,
        },
      ]);

      if (error) throw error;

      // Recarregar e atualizar quantidade
      await carregarContatosLista(listaId);

      // Atualizar quantidade na lista
      const { count } = await supabase
        .from("contatos_lista")
        .select("*", { count: "exact", head: true })
        .eq("lista_id", listaId);

      if (count !== null) {
        await supabase
          .from("listas_contatos")
          .update({ quantidade_contatos: count })
          .eq("id", listaId);

        refetchListas();
      }

      toast.success("Contato adicionado!");
    } catch (err) {
      toast.error("Erro ao adicionar contato");
    }
  };

  const removerContatoDaLista = async (contatoId: string, listaId: string) => {
    try {
      const { error } = await supabase.from("contatos_lista").delete().eq("id", contatoId);

      if (error) throw error;

      await carregarContatosLista(listaId);

      // Atualizar quantidade
      const { count } = await supabase
        .from("contatos_lista")
        .select("*", { count: "exact", head: true })
        .eq("lista_id", listaId);

      if (count !== null) {
        await supabase
          .from("listas_contatos")
          .update({ quantidade_contatos: count })
          .eq("id", listaId);

        refetchListas();
      }

      toast.success("Contato removido!");
    } catch (err) {
      toast.error("Erro ao remover contato");
    }
  };

  const editarContatoDaLista = async (
    contatoId: string,
    novoTelefone: string,
    novoNome: string,
  ) => {
    try {
      const { error } = await supabase
        .from("contatos_lista")
        .update({
          telefone: novoTelefone.replace(/\D/g, ""),
          nome: novoNome || null,
        })
        .eq("id", contatoId);

      if (error) throw error;

      await carregarContatosLista(listaEditando!);
      toast.success("Contato atualizado!");
    } catch (err) {
      toast.error("Erro ao atualizar contato");
    }
  };

  const deletarLista = async (listaId: string) => {
    if (!window.confirm("Tem certeza que deseja deletar esta lista?")) return;

    try {
      const { error } = await supabase.from("listas_contatos").delete().eq("id", listaId);

      if (error) throw error;

      setListaEditando(null);
      setContatosLista([]);
      toast.success("Lista deletada!");
      refetchListas();
    } catch (err) {
      toast.error("Erro ao deletar lista");
    }
  };

  const sendMutation = useMutation({
    mutationFn: async ({
      contatosSelecionados,
      mensagem: msg,
      imagem,
      video,
      tipo_midia,
    }: {
      contatosSelecionados: string[];
      mensagem: string;
      imagem: File | null;
      video: File | null;
      tipo_midia: "imagem" | "video" | "nenhuma";
    }) => {
      if (contatosSelecionados.length === 0) {
        throw new Error("Selecione pelo menos um contato");
      }

      if (!msg.trim()) {
        throw new Error("Digite uma mensagem");
      }

      if (contatosSelecionados.length > LIMITE_CAMPANHA) {
        throw new Error(`Selecione até ${LIMITE_CAMPANHA} contatos por campanha.`);
      }
      if (!usarTemplate || !templateSelecionado) {
        throw new Error(
          "Selecione um template aprovado da Meta para enviar a contatos que ainda não falaram com você",
        );
      }

      const { data: modelosAtuais, error: erroModelosAtuais } = await supabase.functions.invoke("whatsapp-templates");
      if (erroModelosAtuais || !Array.isArray(modelosAtuais?.templates)) throw new Error("Não foi possível confirmar a categoria atual do modelo na Meta.");
      const modeloAtual = modelosAtuais.templates.find((m: any) => m.name === templateSelecionado.name && m.language === templateSelecionado.language);
      if (!modeloAtual || modeloAtual.status !== "APPROVED" || modeloAtual.category !== categoriaCampanha) throw new Error("O modelo não está aprovado na categoria escolhida. Atualize os templates.");
      if (categoriaCampanha === "UTILITY") throw new Error("Envio coletivo de utilidade ainda bloqueado: falta validar a autorização específica e o vínculo de cada destinatário com o aviso. Use a prévia para simular custos.");
      if (templateVariaveis.some((variavel) => !variavel.trim())) {
        throw new Error("Preencha todas as variáveis do template antes de enviar");
      }

      if (templateSelecionado.headerFormat === "IMAGE" && !imagemFile) {
        throw new Error(
          "Este template exige uma imagem no cabeçalho. Selecione-a em Upload de Mídia.",
        );
      }
      if (templateSelecionado.headerFormat === "VIDEO" && !videoFile) {
        throw new Error(
          "Este template exige um vídeo no cabeçalho. Selecione-o em Upload de Mídia.",
        );
      }

      let documentUrl: string | null = null;
      if (templateSelecionado.headerFormat === "DOCUMENT") {
        if(!documentoFile || documentoFile.type!=="application/pdf" || documentoFile.size>20*1024*1024) throw Error("Selecione um PDF de até 20 MB.");
        const path="campanha-doc-"+crypto.randomUUID()+".pdf";
        const {error}=await supabase.storage.from("campanhas").upload(path,documentoFile,{contentType:"application/pdf",upsert:false});
        if(error) throw error;
        documentUrl=supabase.storage.from("campanhas").getPublicUrl(path).data.publicUrl;
        imagem=null;video=null;tipo_midia="nenhuma";
      }
      const templateConfig = {
        ...(documentUrl?{document_url:documentUrl}:{}),
        category: categoriaCampanha,
        name: templateSelecionado.name as string,
        language: templateSelecionado.language as string,
        variaveis: [...templateVariaveis],
        headerFormat: templateSelecionado.headerFormat as string | null,
      };
      let imagemUrl = null;
      let videoUrl = null;

      // Upload de imagem
      if (imagem) {
        const nomearquivo = `campanha-img-${Date.now()}-${Math.random().toString(36).slice(2)}.jpg`;
        const { error: uploadError, data } = await supabase.storage
          .from("campanhas")
          .upload(nomearquivo, imagem);

        if (uploadError) throw uploadError;

        const {
          data: { publicUrl },
        } = supabase.storage.from("campanhas").getPublicUrl(nomearquivo);
        imagemUrl = publicUrl;
      }

      // Upload de vídeo
      if (video) {
        const nomearquivo = `campanha-vid-${Date.now()}-${Math.random().toString(36).slice(2)}.mp4`;
        const { error: uploadError, data } = await supabase.storage
          .from("campanhas")
          .upload(nomearquivo, video);

        if (uploadError) throw uploadError;

        const {
          data: { publicUrl },
        } = supabase.storage.from("campanhas").getPublicUrl(nomearquivo);
        videoUrl = publicUrl;
      }

      // Primeiro cadastra a mídia na Meta. Se o vídeo for incompatível, não cria
      // nem dispara uma campanha que falharia para todos os destinatários.
      let mediaId: string | null = null;
      if (imagemUrl || videoUrl || documentUrl) {
        const { data: preparacao, error: preparacaoErro } = await supabase.functions.invoke(
          "whatsapp-campanha-enviar",
          { body: {
            action: "validar_midia",
            imagem_url: imagemUrl,
            video_url: videoUrl,
            midia_tipo: documentUrl?"documento":tipo_midia,
            document_url: documentUrl,
          } },
        );
        if (preparacaoErro) {
          const detalhe = preparacaoErro.context instanceof Response
            ? await preparacaoErro.context.json().catch(() => null)
            : null;
          throw new Error(detalhe?.error || preparacaoErro.message || "A Meta recusou a mídia.");
        }
        if (!preparacao?.media_id) {
          throw new Error(preparacao?.error || "A mídia não foi validada pela Meta.");
        }
        mediaId = preparacao.media_id;
      }

      const { data: campanha, error: saveError } = await supabase
        .from("campanhas_whatsapp")
        .insert([
          {
            nome: nomesCampanha || `Campanha ${new Date().toLocaleDateString("pt-BR")}`,
            mensagem: msg,
            imagem_url: imagemUrl,
            video_url: videoUrl,
            midia_tipo: documentUrl?"documento":tipo_midia,
            template_name: templateConfig.name,
            template_config: templateConfig,
            status: "rascunho",
            contatos_total: contatosSelecionados.length,
            contatos_enviados: 0,
            contatos_falhados: 0,
          },
        ])
        .select()
        .single();

      if (saveError) throw saveError;

      const { error: fnError } = await supabase.functions.invoke("whatsapp-campanha-enviar", {
        body: {
          campanha_id: campanha.id,
          contatos: contatosSelecionados,
          mensagem: msg,
          imagem_url: imagemUrl,
          video_url: videoUrl,
          midia_tipo: documentUrl?"documento":tipo_midia,
          media_id: mediaId,
          template:
            usarTemplate && templateSelecionado
              ? {
                  ...templateConfig,
                }
              : null,
        },
      });

      if (fnError) {
        const detalhe = fnError.context instanceof Response
          ? await fnError.context.json().catch(() => null) : null;
        throw new Error(detalhe?.error || fnError.message);
      }

      return campanha;
    },
    onSuccess: async (campanha, variables) => {
      const enviados = new Set(
        (variables?.contatosSelecionados || []).map((telefone: string) =>
          String(telefone).replace(/\D/g, ""),
        ),
      );

      if (enviados.size) {
        const filaIds = (filaRecompra as any[])
          .filter((item) => enviados.has(String(item.telefone || "").replace(/\D/g, "")))
          .map((item) => item.id);
        if (filaIds.length) {
          await supabase
            .from("campanhas_recompra_fila")
            .update({ status: "enviado", updated_at: new Date().toISOString() })
            .in("id", filaIds);
          refetchFilaRecompra();
        }

        const alertaIds = (alertasReposicaoProntos as any[])
          .filter((item) => enviados.has(String(item.telefone || "").replace(/\D/g, "")))
          .map((item) => item.alerta_id);
        if (alertaIds.length) {
          await supabase
            .from("alertas_reposicao")
            .update({ status: "notificado", notificado_em: new Date().toISOString() })
            .in("id", alertaIds);
          refetchAlertasReposicao();
        }
      }

      toast.success(`✓ Campanha iniciada! Enviando para ${campanha.contatos_total} contatos...`);
      clearCampaignDraft(WHATSAPP_DRAFT_KEY);
      void clearCampaignMediaDraft(WHATSAPP_DRAFT_KEY);
      setListaCarregada(null);
      setContatosEditaveis([]);
      setMostrarListaCompleta(false);
      setMensagem("");
      setNomesCampanha("");
      setImagemFile(null);
      setImagemPreview(null);
      setVideoFile(null);
      setVideoPreview(null);
      setDocumentoFile(null);
      setMidiaTipo("nenhuma");
      setTemplateSelecionado(null);
      setTemplateVariaveis([]);
      setUsarTemplate(false);
      queryClient.invalidateQueries({ queryKey: ["campanhas-historico"] });
      setTabAtivo("historico");
    },
    onError: (error: any) => {
      toast.error("Erro ao enviar campanha: " + (error.message || "Tente novamente"));
    },
  });

  const handleEnviar = async (telefones: string[]) => {
    setEnviando(true);
    try {
      await sendMutation.mutateAsync({
        contatosSelecionados: telefones,
        mensagem,
        imagem: imagemFile,
        video: videoFile,
        tipo_midia: midiaTipo,
      });
    } finally {
      setEnviando(false);
    }
  };


  const administrarCampanha = async (campanha: any, acao: "cancelar" | "reincluir_falhas" | "excluir") => {
    if (campanhaAcaoId || midiaTrocandoId) return;
    setCampanhaAcaoId(campanha.id);
    try {
      if (acao === "cancelar" && !window.confirm(
        "Cancelar esta campanha? Os próximos envios serão interrompidos e não será possível retomá-la. " +
        "Mensagens já enviadas não podem ser desfeitas. O histórico permanecerá disponível."
      )) return;
      if (acao === "excluir" && window.prompt(
        'Excluir "' + campanha.nome + '" apagará o histórico de todos os envios da campanha, ' +
        "mas não desfará mensagens já recebidas. Digite EXCLUIR para confirmar:"
      ) !== "EXCLUIR") return;
      if (acao === "reincluir_falhas") {
        const { data: falhas, error: buscarErro } = await supabase
          .from("campanhas_whatsapp_envios")
          .select("erro_mensagem").eq("campanha_id", campanha.id).eq("status", "falhou");
        if (buscarErro) throw buscarErro;
        if (!falhas?.length) { toast.info("Nenhum contato com falha nesta campanha."); return; }
        const erroPagamento = falhas.some((item: any) => /payment|eligibility|billing/i.test(item.erro_mensagem || ""));
        const aviso = erroPagamento
          ? "\n\nATENÇÃO: há erros de pagamento/elegibilidade na Meta. Resolva-os antes de retomar, ou os novos envios podem falhar novamente."
          : "";
        if (!window.confirm(
          `Reincluir ${falhas.length} contato(s) com falha, por QUALQUER motivo?` +
          "\nEnviados, entregues e lidos não serão reincluídos. Nenhuma mensagem será enviada agora." + aviso
        )) return;
      }
      const { data, error } = await supabase.functions.invoke("whatsapp-campanha-enviar", {
        body: { campanha_id: campanha.id, action: acao },
      });
      if (error) {
        const detalhe = error.context instanceof Response ? await error.context.json().catch(() => null) : null;
        throw new Error(detalhe?.error || error.message);
      }
      if (data?.error) throw new Error(data.error);
      if (acao === "excluir" && campanhaDetalhes === campanha.id) setCampanhaDetalhes(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["campanhas-historico"] }),
        queryClient.invalidateQueries({ queryKey: ["envios-campanha", campanha.id] }),
      ]);
      if (acao === "cancelar") toast.success("Campanha cancelada e histórico preservado.");
      if (acao === "excluir") toast.success("Campanha excluída definitivamente.");
      if (acao === "reincluir_falhas") toast.success(`${data?.reincluidos ?? 0} contatos reincluídos. Clique em Retomar para enviar.`);
    } catch (e: any) {
      toast.error(e?.message || "Erro ao gerenciar a campanha.");
    } finally {
      setCampanhaAcaoId(null);
    }
  };

  const enviadosDetalhes = enviosCampanha.filter((e: any) =>
    ["enviado", "entregue", "lido"].includes(e.status),
  ).length;
  const entreguesDetalhes = enviosCampanha.filter((e: any) =>
    Boolean(e.entregue_em) || ["entregue", "lido"].includes(e.status),
  ).length;
  const lidosDetalhes = enviosCampanha.filter((e: any) =>
    Boolean(e.lida_em) || e.status === "lido",
  ).length;
  // Respostas e botões vêm do webhook por mensagem/campanha individual.
  // Cliques em URL da Meta são agregados por TEMPLATE e não devem ser
  // somados às interações locais nem apresentados como cliques desta campanha.
  const responderamDetalhes = enviosCampanha.filter((e: any) => Boolean(e.respondeu_em)).length;
  const destinatariosUnicosDetalhes = new Set(enviosCampanha.map((e: any) =>
    String(e.telefone ?? "").replace(/\D/g, ""),
  )).size;
  const destinatariosComEnvioDetalhes = new Set(enviosCampanha
    .filter((e: any) => ["enviado", "entregue", "lido"].includes(e.status))
    .map((e: any) => String(e.telefone ?? "").replace(/\D/g, ""))).size;
  const registrosRepetidosDetalhes = Math.max(0, enviosCampanha.length - destinatariosUnicosDetalhes);
  const registrosSemIdMetaDetalhes = enviosCampanha.filter((e: any) =>
    ["enviado", "entregue", "lido"].includes(e.status) && !e.meta_message_id,
  ).length;
  const interacoesBotoesDetalhes = enviosCampanha.filter((e: any) => Boolean(e.interagiu_em)).length;
  const cliquesUrlTemplateMeta =
    metricasCampanha?.meta?.uniqueUrlClicks ?? metricasCampanha?.meta?.urlClicks ?? null;
  const cliquesRespostaRapidaTemplateMeta =
    metricasCampanha?.meta?.uniqueQuickReplyClicks ?? metricasCampanha?.meta?.quickReplyClicks ?? null;

  return (
    <div className="p-4 md:p-6 max-w-[1400px] mx-auto min-h-screen">
      <div className="mb-8">
        <h1 className="text-3xl font-bold text-[#5850ec]">Campanhas WhatsApp</h1>
        <p className="text-gray-500 text-sm mt-1">
          Envie mensagens em massa com arte para seus clientes
        </p>
      </div>

      {/* Abas */}
      <div className="flex gap-4 mb-8 border-b border-gray-200">
        <button
          onClick={() => setTabAtivo("criar")}
          className={`px-6 py-3 font-bold text-sm uppercase tracking-wider transition-all border-b-2 ${
            tabAtivo === "criar"
              ? "border-[#5850ec] text-[#5850ec]"
              : "border-transparent text-gray-500 hover:text-gray-700"
          }`}
        >
          <Zap className="inline mr-2" size={18} />
          Criar Campanha
        </button>
        <button
          onClick={() => setTabAtivo("contatos")}
          className={`px-6 py-3 font-bold text-sm uppercase tracking-wider transition-all border-b-2 ${
            tabAtivo === "contatos"
              ? "border-[#5850ec] text-[#5850ec]"
              : "border-transparent text-gray-500 hover:text-gray-700"
          }`}
        >
          <Users className="inline mr-2" size={18} />
          Contatos
        </button>
        <button
          onClick={() => setTabAtivo("historico")}
          className={`px-6 py-3 font-bold text-sm uppercase tracking-wider transition-all border-b-2 ${
            tabAtivo === "historico"
              ? "border-[#5850ec] text-[#5850ec]"
              : "border-transparent text-gray-500 hover:text-gray-700"
          }`}
        >
          <Clock className="inline mr-2" size={18} />
          Histórico
        </button>
        <button
          onClick={() => {
            setTabAtivo("templates");
            refetchTemplates();
          }}
          className={`px-6 py-3 font-bold text-sm uppercase tracking-wider transition-all border-b-2 ${
            tabAtivo === "templates"
              ? "border-[#5850ec] text-[#5850ec]"
              : "border-transparent text-gray-500 hover:text-gray-700"
          }`}
        >
          <CheckCircle2 className="inline mr-2" size={18} />
          Templates Meta
        </button>
      </div>

      {/* TAB: Criar Campanha */}
      {tabAtivo === "criar" && (
        <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
          {/* Formulário */}
          <div className="space-y-6">
            <p className="text-xs text-gray-500" role="status">
              {rascunhoSalvo
                ? "✓ Rascunho salvo automaticamente neste navegador (mensagem, público e template)."
                : "Preencha a campanha para salvar automaticamente neste navegador."}
              {restaurandoMidia && " Recuperando imagem ou vídeo…"}
            </p>
            {/* Nome da Campanha */}
            <div className="bg-white rounded-xl border p-6">
              <label className="block text-sm font-bold text-gray-700 mb-2">
                Nome da Campanha (opcional)
              </label>
              <Input
                placeholder="Ex: Oferta da Semana, Black Friday, etc"
                value={nomesCampanha}
                onChange={(e) => setNomesCampanha(e.target.value)}
                className="rounded-lg border-gray-200"
              />
            </div>

            {/* Upload de Imagem ou Vídeo */}
            <div className="bg-white rounded-xl border p-6">
              <label className="block text-sm font-bold text-gray-700 mb-4">Upload de Mídia</label>

              {/* Tabs para Imagem/Vídeo */}
              <div className="flex gap-2 mb-4">
                <button
                  onClick={() => {
                    if (midiaTipo !== "imagem") {
                      midiaManipulada.current = true;
                      setRestaurandoMidia(false);
                      void clearCampaignMediaDraft(WHATSAPP_DRAFT_KEY);
                    }
                    setMidiaTipo("imagem");
                    setVideoFile(null);
                    setVideoPreview(null);
                  }}
                  className={`px-4 py-2 rounded-lg text-sm font-bold transition-all border ${
                    midiaTipo === "imagem"
                      ? "bg-[#5850ec] text-white border-[#5850ec]"
                      : "border-gray-200 text-gray-600 hover:border-[#5850ec]"
                  }`}
                >
                  📷 Imagem
                </button>
                <button
                  onClick={() => {
                    if (midiaTipo !== "video") {
                      midiaManipulada.current = true;
                      setRestaurandoMidia(false);
                      void clearCampaignMediaDraft(WHATSAPP_DRAFT_KEY);
                    }
                    setMidiaTipo("video");
                    setImagemFile(null);
                    setImagemPreview(null);
                  }}
                  className={`px-4 py-2 rounded-lg text-sm font-bold transition-all border ${
                    midiaTipo === "video"
                      ? "bg-[#5850ec] text-white border-[#5850ec]"
                      : "border-gray-200 text-gray-600 hover:border-[#5850ec]"
                  }`}
                >
                  🎥 Vídeo
                </button>
                <button
                  onClick={() => {
                    midiaManipulada.current = true;
                    setRestaurandoMidia(false);
                    void clearCampaignMediaDraft(WHATSAPP_DRAFT_KEY);
                    setMidiaTipo("nenhuma");
                    setImagemFile(null);
                    setImagemPreview(null);
                    setVideoFile(null);
                    setVideoPreview(null);
                  }}
                  className={`px-4 py-2 rounded-lg text-sm font-bold transition-all border ${
                    midiaTipo === "nenhuma"
                      ? "bg-[#5850ec] text-white border-[#5850ec]"
                      : "border-gray-200 text-gray-600 hover:border-[#5850ec]"
                  }`}
                >
                  📝 Só Texto
                </button>
              </div>

              {/* Upload Imagem */}
              {midiaTipo === "imagem" && (
                <div>
                  <div
                    onClick={() => fileInputRef.current?.click()}
                    className="border-2 border-dashed border-gray-300 rounded-xl p-8 text-center cursor-pointer hover:border-[#5850ec] hover:bg-[#5850ec]/5 transition-all"
                  >
                    {imagemPreview ? (
                      <div className="space-y-3">
                        <ImageIcon className="mx-auto text-green-500" size={40} />
                        <p className="text-sm font-bold text-gray-700">Imagem selecionada!</p>
                        <p className="text-xs text-gray-500">{imagemFile?.name}</p>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            midiaManipulada.current = true;
                            void clearCampaignMediaDraft(WHATSAPP_DRAFT_KEY);
                            setImagemPreview(null);
                            setImagemFile(null);
                          }}
                          className="text-xs text-red-600 hover:underline"
                        >
                          Remover
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <Upload className="mx-auto text-gray-400" size={40} />
                        <div>
                          <p className="text-sm font-bold text-gray-700">
                            Clique para upload ou arraste
                          </p>
                          <p className="text-xs text-gray-500 mt-1">PNG, JPG até 5MB</p>
                        </div>
                      </div>
                    )}
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    onChange={handleImageUpload}
                    className="hidden"
                  />
                </div>
              )}

              {/* Upload Vídeo */}
              {midiaTipo === "video" && (
                <div>
                  <div
                    onClick={() => videoInputRef.current?.click()}
                    className="border-2 border-dashed border-gray-300 rounded-xl p-8 text-center cursor-pointer hover:border-[#5850ec] hover:bg-[#5850ec]/5 transition-all"
                  >
                    {videoPreview ? (
                      <div className="space-y-3">
                        <ImageIcon className="mx-auto text-green-500" size={40} />
                        <p className="text-sm font-bold text-gray-700">Vídeo selecionado!</p>
                        <p className="text-xs text-gray-500">{videoFile?.name}</p>
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            midiaManipulada.current = true;
                            void clearCampaignMediaDraft(WHATSAPP_DRAFT_KEY);
                            setVideoPreview(null);
                            setVideoFile(null);
                          }}
                          className="text-xs text-red-600 hover:underline"
                        >
                          Remover
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        <Upload className="mx-auto text-gray-400" size={40} />
                        <div>
                          <p className="text-sm font-bold text-gray-700">
                            Clique para upload ou arraste
                          </p>
                          <p className="text-xs text-gray-500 mt-1">MP4 até 16MB</p>
                        </div>
                      </div>
                    )}
                  </div>
                  <input
                    ref={videoInputRef}
                    type="file"
                    accept="video/mp4,video/*"
                    onChange={handleVideoUpload}
                    className="hidden"
                  />
                </div>
              )}
            </div>

            {/* Mensagem */}
            <div className="bg-white rounded-xl border p-6">
              <label className="block text-sm font-bold text-gray-700 mb-2">Mensagem</label>
              <Textarea
                placeholder="Digite a mensagem que será enviada..."
                value={mensagem}
                readOnly={usarTemplate && !!templateSelecionado}
                onChange={(e) => setMensagem(e.target.value)}
                className="rounded-lg border-gray-200 min-h-[150px] resize-none"
              />
              <div className="mt-2 text-xs text-gray-500">{mensagem.length} caracteres</div>
            </div>

            {/* Templates WhatsApp */}
            <div className="bg-white rounded-xl border p-6">
              <div className="flex justify-between items-center mb-4">
                <div>
                  <label className="block text-sm font-bold text-gray-700">Template WhatsApp</label>
                  <p className="text-xs text-gray-500 mt-0.5">
                    Use templates para alcançar clientes que nunca conversaram com você
                  </p>
                </div>
                <button
                  onClick={() => {
                    setUsarTemplate(!usarTemplate);
                    if (!usarTemplate && templates.length === 0) refetchTemplates();
                  }}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all border ${
                    usarTemplate
                      ? "bg-[#5850ec] text-white border-[#5850ec]"
                      : "border-gray-200 text-gray-600 hover:border-[#5850ec]"
                  }`}
                >
                  {usarTemplate ? "✓ Ativado" : "Usar Template"}
                </button>
              </div>

              {usarTemplate && (
                <div className="space-y-4">
                  {/* Botão buscar templates */}
                  <div className="flex gap-2">
                    <button
                      onClick={() => refetchTemplates()}
                      disabled={carregandoTemplates}
                      className="px-3 py-1.5 text-xs font-bold bg-blue-50 text-blue-700 border border-blue-200 rounded-lg hover:bg-blue-100 disabled:opacity-50"
                    >
                      {carregandoTemplates ? "Buscando..." : "🔄 Buscar Templates"}
                    </button>
                    <span className="text-xs text-gray-500 self-center">
                      {templates.filter((t: any) => t.status === "APPROVED").length > 0
                        ? `${templates.filter((t: any) => t.status === "APPROVED").length} templates aprovados`
                        : "Nenhum template aprovado encontrado"}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    {(["MARKETING", "UTILITY"] as const).map(categoria => (
                      <button type="button" key={categoria} onClick={() => { if(categoria !== categoriaCampanha) { setCategoriaCampanha(categoria); setModoUtilidade("automatico"); setConfirmarManual(false); setPrevisaoValidada(null); setRotaConfirmada(false); setTemplateSelecionado(null); setTemplateVariaveis([]); setMensagem(""); } }} className={`rounded-xl border p-3 text-left text-sm ${categoriaCampanha === categoria ? "border-green-600 bg-green-50 text-green-800" : "border-gray-200 text-gray-600"}`}>
                        <strong>{nomeCategoria(categoria)}</strong>
                        <span className="block text-xs mt-1">R$ {categoria === "UTILITY" ? "0,035" : "0,3217"} por entrega (referência)</span>
                      </button>
                    ))}
                  </div>
                  {categoriaCampanha === "UTILITY" && <div className="grid grid-cols-2 gap-2">
                    {(["automatico","manual"] as const).map(modo=><button type="button" key={modo} onClick={()=>{if(modo!==modoUtilidade){setModoUtilidade(modo);setTemplateSelecionado(null);setTemplateVariaveis([]);setMensagem("");setConfirmarManual(false);setPrevisaoValidada(null);setRotaConfirmada(false);}}} className={`border rounded-lg p-3 text-sm ${modo===modoUtilidade?"border-green-600 bg-green-50 text-green-800":"border-gray-200"}`}>{modo==="automatico"?"Automático (entregas)":"Escolher template"}</button>)}
                  </div>}
                  {categoriaCampanha === "UTILITY" && !manualUtilidade && <div className="rounded-xl border border-green-200 bg-green-50/50 p-3 space-y-2">
                    <p className="text-sm font-semibold text-green-900">Seleção automática de modelos</p>
                    <p className="text-xs text-gray-600">O sistema escolhe o modelo e preenche nome e cidade para cada destinatário. Não é necessário selecionar um template.</p>
                    {([{name:"utilidade_entrega",label:"Com nome"},{name:"utilidade_sem_nome_entrega",label:"Sem nome"}]).map(item => {
                      const modelo = templates.find((t:any)=>t.name===item.name && t.language==="pt_BR");
                      const aprovado = modelo?.status==="APPROVED" && modelo?.category==="UTILITY";
                      return <div key={item.name} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border bg-white px-3 py-2 text-xs">
                        <span><strong>{item.label}</strong><span className="block text-gray-500">{item.name}</span></span>
                        <span className={aprovado?"text-green-700 font-medium":"text-amber-700"}>{aprovado?"✓ Aprovado":carregandoTemplates?"Consultando...":modelo?"Verificar aprovação":"Busque os templates"}</span>
                      </div>;
                    })}
                  </div>}
                  {/* Dropdown de templates */}
                  {(categoriaCampanha === "MARKETING" || manualUtilidade) && templates.length > 0 && (
                    <select
                      value={templateSelecionado ? templateSelecionado.name+"|"+templateSelecionado.language : ""}
                      onChange={(e) => {
                        const t = templates.find((t: any) => t.name+"|"+t.language === e.target.value && t.category === categoriaCampanha && t.status === "APPROVED");
                        setTemplateSelecionado(t || null);
                        setTemplateVariaveis(t ? Array.from({length:t.numVars},(_,i)=>manualUtilidade && i===0 && /ol[áa][,\s]+\{\{1\}\}/i.test(t.body) ? "{{nome}}" : "") : []);
                        setConfirmarManual(false);setPrevisaoValidada(null);setRotaConfirmada(false);
                        if (t) setMensagem(t.body);
                      }}
                      className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm font-medium"
                    >
                      <option value="">Selecione um template...</option>
                      {templates
                        .filter((t: any) => t.status === "APPROVED" && t.category === categoriaCampanha)
                        .map((t: any) => (
                          <option key={t.name+"|"+t.language} value={t.name+"|"+t.language}>
                            {t.name} ({t.language}) — {t.status}
                          </option>
                        ))}
                    </select>
                  )}

                  {/* Preview e variáveis do template */}
                  {(categoriaCampanha === "MARKETING" || manualUtilidade) && templateSelecionado && (
                    <div className="bg-gray-50 rounded-lg p-4 space-y-3">
                      {templateSelecionado.header && (
                        <p className="text-xs font-bold text-gray-500 uppercase">
                          Header: {templateSelecionado.header}
                        </p>
                      )}
                      <div className="bg-white rounded-lg p-3 border text-sm text-gray-800 whitespace-pre-wrap">
                        {String(templateSelecionado.body||"").replace(/\{\{(\d+)\}\}/g,(match,n)=>{const value=templateVariaveis[Number(n)-1];return value==="{{nome}}"?"Maria":value==="{{cidade}}"?"Rio Negrinho":value||match;})}
                      </div>
                      {templateSelecionado.headerFormat && ["IMAGE","VIDEO","DOCUMENT"].includes(templateSelecionado.headerFormat) && <p className="text-xs font-medium">Cabeçalho obrigatório: {templateSelecionado.headerFormat==="IMAGE"?"Imagem (JPG/PNG)":templateSelecionado.headerFormat==="VIDEO"?"Vídeo MP4":"Documento PDF"}</p>}
                      {templateSelecionado.headerFormat==="DOCUMENT" && <Input type="file" accept="application/pdf" onChange={e=>{const f=e.target.files?.[0];if(f && (f.type!=="application/pdf"||f.size>20*1024*1024)){toast.error("Use PDF de até 20 MB.");return;}setDocumentoFile(f||null);}}/>}
                      {templateSelecionado.buttons?.map((b:any,i:number)=><div key={i} className="text-center text-sm border rounded p-2 bg-white text-blue-700">{b.text}</div>)}
                      {templateSelecionado.footer && (
                        <p className="text-xs text-gray-400">{templateSelecionado.footer}</p>
                      )}

                      {/* Campos para variáveis */}
                      {templateSelecionado.numVars > 0 && (
                        <div className="space-y-2 pt-2 border-t">
                          <p className="text-xs font-bold text-gray-600">
                            Preencha as variáveis ({templateSelecionado.numVars} no total):
                          </p>
                          {manualUtilidade && <><p className="text-xs text-gray-600">Use {"{{nome}}"} para primeiro nome, {"{{cidade}}"} para cidade ou digite um valor fixo. Contatos sem dado obrigatório não serão enviados.</p><datalist id="variaveis-aviso-manual"><option value="{{nome}}"/><option value="{{cidade}}"/></datalist></>}
                          {Array.from({ length: templateSelecionado.numVars }).map((_, i) => (
                            <div key={i} className="flex items-center gap-2">
                              <span className="text-xs font-bold text-[#5850ec] w-8">{`{{${i + 1}}}`}</span>
                              <Input
                                list={manualUtilidade?"variaveis-aviso-manual":undefined}
                                placeholder={
                                  templateSelecionado.varExamples?.[i] || `Valor ${i + 1}`
                                }
                                value={templateVariaveis[i] || ""}
                                onChange={(e) => {
                                  const novo = [...templateVariaveis];
                                  novo[i] = e.target.value;
                                  setTemplateVariaveis(novo);
                                }}
                                className="text-sm"
                              />
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {(categoriaCampanha === "MARKETING" || manualUtilidade) && !templateSelecionado && templates.length > 0 && (
                    <p className="text-xs text-amber-600 bg-amber-50 rounded p-2">
                      ⚠️ Selecione um template para enviar para clientes sem histórico de conversa
                    </p>
                  )}
                </div>
              )}

              {!usarTemplate && (
                <p className="text-xs text-gray-400">
                  Sem template: só envia para clientes que conversaram nas últimas 24h
                </p>
              )}
            </div>

            {/* Seleção de Lista Salva */}
            <div className="bg-white rounded-xl border p-6">
              <div className="flex justify-between items-center mb-4">
                <label className="block text-sm font-bold text-gray-700">
                  Carregar lista de contatos (salvas e automáticas)
                </label>
                <button
                  onClick={() => { void refetchListas(); void atualizarClientesDinamicos(); }}
                  className="text-xs px-2 py-1 bg-gray-100 hover:bg-gray-200 rounded"
                  title="Atualizar listas"
                >
                  🔄 Atualizar
                </button>
              </div>

              {carregandoListas ? (
                <div className="text-center text-gray-500 text-sm py-3">Carregando listas...</div>
              ) : listas.length === 0 && cidadesDinamicas.length === 0 ? (
                <div className="text-center text-gray-400 text-sm py-3">Nenhuma lista criada</div>
              ) : (
                <>
                  <select
                    value={listaCarregada || ""}
                    onChange={async (e) => {
                      if (!e.target.value) {
                        setListaCarregada(null);
                        setContatosEditaveis([]);
                        return;
                      }

                      if (e.target.value.startsWith("cidade:")) {
                        setListaCarregada(e.target.value);
                        carregarClientesCidade(e.target.value.slice(7));
                        return;
                      }
                      const listaId = e.target.value;
                      setListaCarregada(listaId);
                      setContatosEditaveis([]);
                      try {
                        const data = await buscarContatosLista(listaId);
                        const telefones = [...new Set(data.map(c => c.telefone).filter(Boolean))];
                        setContatosEditaveis(telefones);
                        if (!telefones.length) toast.error("Nenhum contato encontrado nessa lista");
                        else if (telefones.length > LIMITE_CAMPANHA) toast.warning(`Lista com ${telefones.length} contatos. Selecione até ${LIMITE_CAMPANHA} por campanha.`);
                        else toast.success(`✓ ${telefones.length} contatos carregados!`);
                      } catch {
                        setListaCarregada(null);
                        toast.error("Erro ao carregar a lista completa. Tente novamente.");
                      }
                    }}
                    className="w-full px-3 py-2 border border-gray-200 rounded-lg text-sm font-medium"
                  >
                    <option value="">Selecione uma lista...</option>
                    <optgroup label="Automáticas — clientes cadastrados">
                      {cidadesDinamicas.map(cidade => (
                        <option key={`cidade:${cidade}`} value={`cidade:${cidade}`}>
                          {cidade} ({clientesDinamicos.filter(c => c.cidade === cidade).length} cadastros)
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Listas salvas">
                    {listas.map((lista: any) => (
                      <option key={lista.id} value={lista.id}>
                        {lista.nome} ({lista.quantidade_contatos} contatos)
                      </option>
                    ))}
                    </optgroup>
                  </select>
                  {listaCarregada && (
                    <button
                      onClick={() => {
                        setListaCarregada(null);
                        setContatosEditaveis([]);
                      }}
                      className="mt-2 text-xs text-gray-500 hover:text-red-600"
                    >
                      ✕ Limpar seleção
                    </button>
                  )}
                </>
              )}
            </div>

            <div className="mt-4 rounded-xl border border-green-200 bg-green-50/30 p-4 space-y-2">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="font-semibold text-sm text-green-900">Clientes cadastrados — listas automáticas por cidade</p>
                  <p className="text-xs text-gray-600">Atualização a cada minuto. Apenas contatos com autorização entram na campanha.</p>
                </div>
                <button type="button" onClick={() => void atualizarClientesDinamicos()}
                  className="shrink-0 rounded-lg border px-3 py-2 text-xs font-semibold text-green-800">Atualizar</button>
              </div>
              <select defaultValue="" onChange={e => { if(e.target.value) carregarClientesCidade(e.target.value); }}
                className="w-full rounded-lg border bg-white px-3 py-2 text-sm">
                <option value="" disabled>Escolha a cidade dos clientes cadastrados...</option>
                <option value="__TODAS__">Todas as cidades ({clientesDinamicos.length} cadastros)</option>
                {cidadesDinamicas.map(cidade => (
                  <option key={cidade} value={cidade}>
                    {cidade} ({clientesDinamicos.filter(c => c.cidade === cidade).length} cadastros)
                  </option>
                ))}
              </select>
            </div>
            <div className="rounded-xl border border-green-200 bg-white p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <p className="font-bold text-sm text-gray-800">Combinar listas e cidades</p>
                  <p className="text-xs text-gray-500">Selecione várias listas e reúna os telefones sem duplicidade.</p>
                </div>
                <button type="button" disabled={carregandoMultiplas} onClick={() => setListasMultiplas([])} className="text-xs text-gray-600 underline">Limpar</button>
              </div>
              <div className="max-h-64 overflow-y-auto space-y-2">
                {[...cidadesDinamicas.map(c => ({ id: "cidade:" + c, nome: c + " · cadastro autorizado" })), ...listas.map((l: any) => ({ id: l.id as string, nome: String(l.nome) + " · lista salva" }))].map(item => (
                  <label key={item.id} className="flex items-center gap-2 rounded-lg border border-gray-100 px-3 py-2 text-sm">
                    <input type="checkbox" disabled={carregandoMultiplas} checked={listasMultiplas.includes(item.id)} onChange={e => setListasMultiplas(prev => e.target.checked ? [...prev, item.id] : prev.filter(id => id !== item.id))}/>
                    <span>{item.nome}</span>
                  </label>
                ))}
              </div>
              <button type="button" disabled={!listasMultiplas.length || carregandoMultiplas} onClick={() => void carregarMultiplas()} className="w-full rounded-lg bg-green-700 text-white py-2 text-sm font-semibold disabled:opacity-50">{carregandoMultiplas ? "Carregando..." : "Carregar " + listasMultiplas.length + " listas selecionadas"}</button>
              <p className="text-xs text-gray-500">Substitui os destinatários atuais pela união das listas selecionadas. Para Utilidade, somente os destinatários com solicitação específica registrada serão elegíveis.</p>
            </div>
            {/* Info Box - Lista Carregada */}
            {listaCarregada && (
              <div className="bg-blue-50 border border-blue-200 rounded-lg p-6">
                <div className="flex justify-between items-start">
                  <div>
                    <p className="text-xs font-bold text-blue-700 mb-1">✓ LISTA CARREGADA</p>
                    <p className="text-lg font-bold text-blue-900">
                      {listaCarregada.startsWith("cidade:") ? listaCarregada.slice(7) : listas.find((l: any) => l.id === listaCarregada)?.nome}
                    </p>
                    <p className="text-sm text-blue-700 mt-2">
                      {contatosEditaveis.length}{" "}
                      contatos prontos para enviar
                    </p>
                  </div>
                  <button
                    onClick={() => {
                      setListaCarregada(null);
                      setContatosEditaveis([]);
                    }}
                    className="px-3 py-1 text-xs font-bold text-blue-700 border border-blue-300 rounded hover:bg-blue-100"
                  >
                    Trocar Lista
                  </button>
                </div>
              </div>
            )}

            <div className="rounded-xl border border-[#d7ddff] bg-[#f6f7ff] p-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-xs font-black uppercase tracking-wider text-[#5850ec]">
                    Público inteligente
                  </p>
                  <p className="mt-1 text-sm text-gray-600">
                    Carregue segmentos calculados pelos pedidos reais ou a fila automática de recompra.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={atualizarFilaRecompra}
                  className="rounded-lg border border-[#5850ec]/20 bg-white px-3 py-2 text-xs font-bold text-[#5850ec]"
                >
                  Atualizar fila
                </button>
              </div>

              <div className="mt-3 flex flex-wrap gap-2">
                {["vip", "recorrente", "novo", "ativo", "inativo"].map((segmento) => {
                  const quantidade = (segmentosClientes as any[]).filter(
                    (item) => item.segmento === segmento && item.telefone,
                  ).length;
                  return (
                    <button
                      key={segmento}
                      type="button"
                      onClick={() => carregarSegmento(segmento)}
                      className="rounded-full border border-[#5850ec]/20 bg-white px-3 py-2 text-xs font-bold text-[#4d4a87] hover:border-[#5850ec]"
                    >
                      {segmento} ({quantidade})
                    </button>
                  );
                })}
                <button
                  type="button"
                  onClick={carregarFilaRecompra}
                  disabled={(filaRecompra as any[]).length === 0}
                  className="rounded-full bg-[#5850ec] px-3 py-2 text-xs font-black text-white disabled:opacity-40"
                >
                  Recompra automática ({(filaRecompra as any[]).length})
                </button>
                <button
                  type="button"
                  onClick={carregarAlertasReposicao}
                  disabled={(alertasReposicaoProntos as any[]).length === 0}
                  className="rounded-full bg-[#087443] px-3 py-2 text-xs font-black text-white disabled:opacity-40"
                >
                  Reposição disponível ({(alertasReposicaoProntos as any[]).length})
                </button>
              </div>

              <p className="mt-3 text-[11px] leading-relaxed text-gray-500">
                Para contatos fora da janela de 24 horas do WhatsApp, use um template de Marketing aprovado pela Meta.
              </p>
            </div>

            {/* Seleção de Clientes - Apenas se nenhuma lista carregada */}
            {/* Lista Completa de Clientes - Expansível */}
            <div className="border-t border-gray-200 pt-4">
              <button
                onClick={() => setMostrarListaCompleta(!mostrarListaCompleta)}
                className="w-full px-4 py-2.5 rounded-lg bg-gray-50 hover:bg-gray-100 font-bold text-sm text-gray-700 transition-all flex items-center justify-between"
              >
                <span>📋 Ver/Editar Lista Completa ({contatosEditaveis.length})</span>
                <span
                  className={`transform transition-transform ${mostrarListaCompleta ? "rotate-180" : ""}`}
                >
                  ▼
                </span>
              </button>

              {mostrarListaCompleta && (
                <div className="mt-4 space-y-2 max-h-96 overflow-y-auto border border-gray-200 rounded-lg p-4 bg-gray-50">
                  {contatosEditaveis.length === 0 ? (
                    <p className="text-sm text-gray-500 text-center py-4">
                      Nenhum contato selecionado
                    </p>
                  ) : (
                    <>
                      {contatosEditaveis.map((tel, idx) => (
                        <div
                          key={idx}
                          className="flex items-center gap-2 bg-white p-2 rounded border border-gray-200 hover:border-gray-300"
                        >
                          <span className="text-xs font-bold text-gray-500 w-6">{idx + 1}.</span>
                          <input
                            type="text"
                            value={tel}
                            onChange={(e) => {
                              const novo = [...contatosEditaveis];
                              novo[idx] = e.target.value;
                              setContatosEditaveis(novo);
                            }}
                            className="flex-1 px-2 py-1 text-sm border border-gray-200 rounded focus:outline-none focus:ring-1 focus:ring-[#5850ec]"
                            placeholder="Telefone com DDD"
                          />
                          <button
                            onClick={() => {
                              setContatosEditaveis(contatosEditaveis.filter((_, i) => i !== idx));
                            }}
                            className="px-2 py-1 text-xs font-bold text-red-600 hover:bg-red-50 rounded transition-colors"
                          >
                            ✕
                          </button>
                        </div>
                      ))}

                      {/* Botão para adicionar novo */}
                      <button
                        onClick={() => setContatosEditaveis([...contatosEditaveis, ""])}
                        className="w-full mt-3 px-3 py-2 text-xs font-bold text-[#5850ec] border border-dashed border-[#5850ec] rounded-lg hover:bg-[#5850ec]/5 transition-colors"
                      >
                        + Adicionar Contato
                      </button>

                      {/* Copiar/Colar/Importar CSV */}
                      <div className="mt-3 pt-3 border-t border-gray-200 space-y-2">
                        <p className="text-xs font-bold text-gray-600 mb-2">Importar/Exportar:</p>

                        {/* Botão Importar CSV */}
                        <button
                          onClick={() => csvInputRef.current?.click()}
                          className="w-full px-3 py-1.5 text-xs font-bold bg-blue-500 hover:bg-blue-600 text-white rounded transition-colors"
                        >
                          📥 Importar CSV
                        </button>
                        <input
                          ref={csvInputRef}
                          type="file"
                          accept=".csv"
                          onChange={handleImportarCSV}
                          className="hidden"
                        />

                        {/* TextArea Copiar/Colar */}
                        <textarea
                          value={contatosEditaveis.join("\n")}
                          onChange={(e) =>
                            setContatosEditaveis(
                              e.target.value
                                .split("\n")
                                .map((t) => t.trim())
                                .filter(Boolean),
                            )
                          }
                          placeholder="Cole um telefone por linha..."
                          className="w-full px-2 py-2 text-xs border border-gray-200 rounded font-mono focus:outline-none focus:ring-1 focus:ring-[#5850ec]"
                          rows={4}
                        />
                        <button
                          onClick={() => {
                            navigator.clipboard.writeText(contatosEditaveis.join("\n"));
                            toast.success("Copiado para clipboard!");
                          }}
                          className="mt-2 w-full px-3 py-1.5 text-xs font-bold bg-green-500 hover:bg-green-600 text-white rounded transition-colors"
                        >
                          📋 Copiar Lista
                        </button>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>

            <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-900">
              <strong>Simulação de custo · {nomeCategoria(categoriaCampanha)}</strong>
              <p className="mt-1">Destinatários únicos: {new Set(contatosEditaveis.map(t => t.replace(/\D/g, "")).filter(Boolean)).size}</p>
              <p className="text-lg font-bold">{custoCategoria(new Set(contatosEditaveis.map(t => t.replace(/\D/g, "")).filter(Boolean)).size, categoriaCampanha)}</p>
              <p className="text-xs mt-1">Estimativa se todos forem entregues e tarifados. A cobrança efetiva é definida pela Meta.</p>
              {categoriaCampanha === "UTILITY" && <p className="text-xs mt-1">Diferença simulada em relação ao marketing: {formatarMoeda(new Set(contatosEditaveis.map(t => t.replace(/\D/g, "")).filter(Boolean)).size * (TARIFA_MARKETING_BR - TARIFA_UTILIDADE_BR))}</p>}
            </div>
            {categoriaCampanha === "UTILITY" && !manualUtilidade && <div className="rounded-xl border border-blue-200 bg-white p-4 space-y-3">
              <div><strong className="text-sm">Prévia de personalização dos avisos</strong><p className="text-xs text-gray-500">Simulação com os cadastros disponíveis. Não confirma autorização nem dispara mensagens.</p></div>
              <div className="grid grid-cols-3 gap-2 text-xs">
                <div className="rounded-lg bg-green-50 p-2">Com nome<strong className="block text-lg">{previaAvisos.filter(c => c.cidade && c.nome).length}</strong></div>
                <div className="rounded-lg bg-blue-50 p-2">Sem nome<strong className="block text-lg">{previaAvisos.filter(c => c.cidade && !c.nome).length}</strong></div>
                <div className="rounded-lg bg-amber-50 p-2">Revisar cidade<strong className="block text-lg">{previaAvisos.filter(c => !c.cidade).length}</strong></div>
              </div>
              <div className="space-y-1 text-xs text-gray-600">
                {["utilidade_entrega", "utilidade_sem_nome_entrega"].map(nome => {
                  const modelo = templates.find((t: any) => t.name === nome && t.language === "pt_BR");
                  return <p key={nome}><strong>{nome}</strong> · {modelo?.status === "APPROVED" && modelo?.category === "UTILITY" ? "Aprovado como Utilidade" : modelo ? modelo.status + " / " + modelo.category : "Não localizado — atualize os templates"}</p>;
                })}
              </div>
              <div className="max-h-56 overflow-auto divide-y text-xs">
                {previaAvisos.slice(0,100).map(c => <div className="py-2" key={c.telefone}>
                  <strong>•••• {c.telefone.slice(-4)}</strong> · {c.motivo || (c.nome ? c.nome + " · " + c.cidade : "Sem nome · " + c.cidade)}
                  {c.cidade && <p className="text-gray-600">{c.nome ? "Olá, " + c.nome + "! Tudo bem?" : "Olá! Tudo bem?"} · {c.modelo} · {c.nome ? "{{1}} = " + c.nome + " | {{2}} = " + c.cidade : "{{1}} = " + c.cidade}</p>}
                </div>)}
                {previaAvisos.length > 100 && <p className="py-2 text-gray-500">Exibindo 100 de {previaAvisos.length} destinatários; os totais consideram todos.</p>}
              </div>
              <p className="text-xs text-gray-500">Para listas salvas, carregue pelo seletor múltiplo para recuperar os nomes. Nomes conflitantes usam a versão neutra; cidades ausentes ou conflitantes ficam para revisão.</p>
            </div>}
            {categoriaCampanha === "UTILITY" && <div className="rounded-xl border border-green-200 p-4 space-y-3">
              <h3 className="font-bold text-sm">Validar e enviar avisos de entrega</h3>
              {manualUtilidade && <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={confirmarManual} onChange={e=>{setConfirmarManual(e.target.checked);setRotaConfirmada(false);}}/>Confirmo que o modelo escolhido comunica a entrega de amanhã solicitada pelos destinatários, sem oferta comercial.</label>}
              <details className="rounded-lg border border-gray-200 p-3">
                <summary className="cursor-pointer text-sm font-medium">Aproveitar solicitação documentada do WhatsApp anterior</summary>
                <p className="mt-2 text-xs text-gray-600">Registre apenas solicitações de avisos de entrega que o cliente realmente fez. A autorização genérica de marketing não equivale a essa solicitação. Não sobrescreve cancelamentos.</p>
                <div className="mt-3 grid gap-2 sm:grid-cols-2">
                  <label className="text-xs">Telefone<Input value={anterior.telefone} onChange={e=>setAnterior(a=>({...a,telefone:e.target.value}))} placeholder="DDD + número"/></label>
                  <label className="text-xs">Nome (opcional)<Input value={anterior.nome} onChange={e=>setAnterior(a=>({...a,nome:e.target.value}))}/></label>
                  <label className="text-xs">Cidade<select className="w-full border rounded-md p-2" value={anterior.cidade} onChange={e=>setAnterior(a=>({...a,cidade:e.target.value}))}><option value="">Selecione</option>{cidadesRotaOpcoes.map(c=><option key={c}>{c}</option>)}</select></label>
                  <label className="text-xs">Data da solicitação<Input type="date" value={anterior.data} onChange={e=>setAnterior(a=>({...a,data:e.target.value}))}/></label>
                </div>
                <label className="block mt-2 text-xs">Referência verificável (ex.: ID da mensagem ou registro da conversa)<Input value={anterior.evidencia} onChange={e=>setAnterior(a=>({...a,evidencia:e.target.value}))}/></label>
                <label className="flex items-start gap-2 mt-2 text-xs"><input type="checkbox" checked={anterior.solicitacao_especifica} onChange={e=>setAnterior(a=>({...a,solicitacao_especifica:e.target.checked}))}/>Conferi o registro: o cliente solicitou especificamente avisos de entrega nesta cidade e não revogou a autorização.</label>
                <Button type="button" variant="outline" className="mt-2" disabled={salvandoAnterior||!anterior.telefone||!anterior.cidade||!anterior.data||anterior.evidencia.trim().length<12||!anterior.solicitacao_especifica} onClick={()=>void registrarAnterior()}>Registrar solicitação anterior</Button>
              </details>
              <p className="text-xs text-gray-600">Selecione as cidades que terão entregas amanhã. A fila será montada apenas com números inscritos, sem descadastro, usando a cidade e o nome registrados na solicitação. A agenda semanal será conferida pelo servidor.</p>
              <div className="grid gap-2 sm:grid-cols-2">{cidadesRotaOpcoes.map(c=> <label key={c} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={cidadesRotaAviso.includes(c)} disabled={validandoAvisos} onChange={e=>{setRotaConfirmada(false);setCidadesRotaAviso(old=>e.target.checked?[...old,c]:old.filter(x=>x!==c));}}/>{c}</label>)}</div>
              <Button type="button" variant="outline" disabled={validandoAvisos||!cidadesRotaAviso.length||!contatosEditaveis.length||contatosEditaveis.length>LIMITE_CAMPANHA||(manualUtilidade&&(!modeloManual||!confirmarManual||templateVariaveis.some(v=>!v.trim())))} onClick={()=>void consultarAvisos()}>{validandoAvisos?"Consultando...":"Validar destinatários e modelos na Meta"}</Button>
              {previsaoValidada?.chave===chavePrevisao && <div className="space-y-3">
                <p className="text-sm font-bold">{previsaoValidada.elegiveis.length} elegíveis · {previsaoValidada.excluidos} excluídos</p>
                <p className="text-xs">Entrega: {previsaoValidada.data_entrega} · {previsaoValidada.cidades.join(", ")||"Nenhuma cidade na rota"}</p>
                <p className="text-sm">Custo estimado dos elegíveis: {custoCategoria(previsaoValidada.elegiveis.length,"UTILITY")}</p>
                <div className="max-h-48 overflow-y-auto text-xs divide-y">{previsaoValidada.elegiveis.slice(0,100).map((c:any)=><p className="py-1" key={c.telefone}>•••• {c.telefone.slice(-4)} · {c.nome||"Sem nome"} · {c.cidade} · {c.modelo}{manualUtilidade && <span className="block text-gray-600 whitespace-pre-wrap">{String(previsaoValidada.corpo||"").replace(/\{\{(\d+)\}\}/g,(match,n)=>{const valor=templateVariaveis[Number(n)-1];return valor==="{{nome}}"?c.nome:valor==="{{cidade}}"?c.cidade:valor||match;})}</span>}</p>)}</div>
                {!previsaoValidada.elegiveis.length && <p className="rounded-lg bg-amber-50 p-2 text-xs">Nenhuma solicitação específica elegível registrada. Os contatos podem solicitar pelo WhatsApp escrevendo QUERO AVISOS DE ENTREGA EM seguido da cidade. Autorizações anteriores precisam ser documentadas antes de serem aproveitadas.</p>}
                <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={rotaConfirmada} disabled={!previsaoValidada.elegiveis.length||validandoAvisos||previsaoValidada.cidades.length!==cidadesRotaAviso.length} onChange={e=>setRotaConfirmada(e.target.checked)}/>Confirmo que haverá entrega amanhã nas cidades selecionadas.</label>
                <Button type="button" disabled={validandoAvisos||!rotaConfirmada||!previsaoValidada.elegiveis.length||(manualUtilidade&&(!confirmarManual||!previsaoValidada.modelo_manual||(templateSelecionado?.headerFormat==="IMAGE"&&!imagemFile)||(templateSelecionado?.headerFormat==="VIDEO"&&!videoFile)||(templateSelecionado?.headerFormat==="DOCUMENT"&&!documentoFile)))} onClick={()=>void enviarAvisosValidados()}>Enviar {previsaoValidada.elegiveis.length} avisos validados</Button>
              </div>}
            </div>}
            {/* Botão de Enviar */}
            {categoriaCampanha === "MARKETING" && <div className="space-y-3 pt-4">
              <Button
                onClick={() => handleEnviar(contatosEditaveis.filter((t) => t.trim()))}
                disabled={
                  enviando ||
                  restaurandoMidia ||
                  contatosEditaveis.filter((t) => t.trim()).length === 0 ||
                  !mensagem.trim()
                }
                className="w-full bg-green-600 hover:bg-green-700 text-white font-bold py-2.5 rounded-lg flex items-center justify-center gap-2"
              >
                {enviando ? (
                  <>
                    <div className="animate-spin rounded-full h-4 w-4 border-2 border-white border-t-transparent" />
                    Enviando...
                  </>
                ) : (
                  <>
                    <Send size={18} />
                    Enviar para {contatosEditaveis.filter((t) => t.trim()).length} cliente(s)
                  </>
                )}
              </Button>
            </div>}
          </div>

          {/* Preview Lateral */}
          <div className="space-y-4">
            <div className="bg-white rounded-xl border p-6 sticky top-6">
              <h3 className="font-bold text-gray-800 mb-4">Pré-visualização</h3>

              {/* Celular */}
              <div className="bg-gradient-to-b from-gray-800 to-gray-900 rounded-3xl p-3 border-8 border-gray-900 aspect-video flex flex-col">
                <div className="bg-gray-900 rounded-t-2xl px-4 py-2 flex justify-between items-center text-white text-xs">
                  <span>Saborosamente</span>
                  <span>9:41</span>
                </div>

                <div className="flex-1 bg-gradient-to-b from-gray-100 to-white rounded-b-2xl p-3 overflow-hidden flex flex-col">
                  {/* Mensagem */}
                  <div className="bg-[#5850ec] text-white rounded-xl rounded-tr-none p-2 text-xs mb-2 break-words max-w-[80%]">
                    {usarTemplate && templateSelecionado ? String(templateSelecionado.body||"").replace(/\{\{(\d+)\}\}/g,(match,n)=>{const v=templateVariaveis[Number(n)-1];return manualUtilidade?(v==="{{nome}}"?"Maria":v==="{{cidade}}"?"Rio Negrinho":v||match):v||match;}) : mensagem || "Sua mensagem aparecerá aqui..."}
                  </div>

                  {/* Imagem */}
                  {imagemPreview && (
                    <div className="rounded-xl overflow-hidden mb-2 max-w-[80%]">
                      <img
                        src={imagemPreview}
                        alt="Preview"
                        className="w-full h-auto max-h-24 object-cover"
                      />
                    </div>
                  )}

                  {/* Vídeo */}
                  {videoPreview && (
                    <div className="rounded-xl overflow-hidden mb-2 max-w-[80%]">
                      <video
                        src={videoPreview}
                        className="w-full h-auto max-h-24 object-cover bg-black"
                        controls
                      />
                    </div>
                  )}
                </div>
              </div>

              <div className="mt-4 pt-4 border-t border-gray-200 text-xs text-gray-500">
                <div className="flex items-center gap-2 mb-2">
                  <Users size={14} />
                  <span>{contatosEditaveis.filter((t) => t.trim()).length} clientes</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB: Templates Meta */}
      {tabAtivo === "templates" && (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_420px]">
          <section className="bg-white rounded-xl border p-6">
            <div className="flex items-start justify-between gap-4 mb-5">
              <div>
                <h2 className="font-bold text-gray-900">Templates cadastrados na Meta</h2>
                <p className="text-sm text-gray-500 mt-1">
                  A aprovação costuma levar alguns minutos. Só templates aprovados podem iniciar
                  conversas.
                </p>
              </div>
              <Button
                variant="outline"
                size="sm"
                onClick={() => refetchTemplates()}
                disabled={carregandoTemplates}
              >
                {carregandoTemplates ? "Atualizando..." : "Atualizar"}
              </Button>
            </div>
            {carregandoTemplates ? (
              <p className="text-sm text-gray-500 py-8 text-center">Consultando a Meta...</p>
            ) : templates.length === 0 ? (
              <p className="text-sm text-gray-500 py-8 text-center">
                Nenhum template encontrado ainda.
              </p>
            ) : (
              <div className="space-y-3">
                {templates.map((template: any) => (
                  <article
                    key={`${template.name}-${template.language}`}
                    className="rounded-lg border border-gray-200 p-4"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div>
                        <p className="font-bold text-sm text-gray-900">{template.name}</p>
                        <p className="text-xs text-gray-500 mt-0.5">
                          {template.category} · {template.language}
                        </p>
                      </div>
                      <span
                        className={`text-xs font-bold px-2.5 py-1 rounded-full ${
                          template.status === "APPROVED"
                            ? "bg-green-100 text-green-700"
                            : template.status === "PENDING"
                              ? "bg-amber-100 text-amber-700"
                              : "bg-red-100 text-red-700"
                        }`}
                      >
                        {template.status}
                      </span>
                    </div>
                    {template.header && (
                      <p className="text-xs font-semibold text-gray-600 mt-3">{template.header}</p>
                    )}
                    <p className="text-sm text-gray-700 whitespace-pre-wrap mt-2">
                      {template.body}
                    </p>
                    {template.footer && (
                      <p className="text-xs text-gray-400 mt-2">{template.footer}</p>
                    )}
                    {template.buttons?.length > 0 && (
                      <div className="mt-3 flex flex-wrap gap-2">
                        {template.buttons.map((button: any, index: number) => (
                          <span
                            key={`${button.text}-${index}`}
                            className="rounded-full border border-[#5850ec]/20 bg-[#5850ec]/5 px-2 py-1 text-xs font-medium text-[#5850ec]"
                          >
                            {button.type === "URL"
                              ? "↗"
                              : button.type === "PHONE_NUMBER"
                                ? "☎"
                                : "↩"}{" "}
                            {button.text}
                          </span>
                        ))}
                      </div>
                    )}
                  </article>
                ))}
              </div>
            )}
          </section>

          <section className="bg-white rounded-xl border p-6 h-fit">
            <h2 className="font-bold text-gray-900">Novo template</h2>
            <p className="text-sm text-gray-500 mt-1 mb-5">
              Crie a versão de texto para enviar à aprovação da Meta.
            </p>
            <form
              className="space-y-4"
              onSubmit={(event) => {
                event.preventDefault();
                criarTemplateMutation.mutate();
              }}
            >
              <div>
                <label className="text-xs font-bold text-gray-700">Nome técnico</label>
                <Input
                  value={novoTemplate.name}
                  onChange={(e) =>
                    setNovoTemplate((draft) => ({
                      ...draft,
                      name: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, "_"),
                    }))
                  }
                  placeholder="oferta_semana_setembro"
                  className="mt-1"
                  required
                />
                <p className="text-xs text-gray-400 mt-1">Apenas minúsculas, números e _.</p>
              </div>
              <div>
                <label className="text-xs font-bold text-gray-700">Categoria</label>
                <select
                  value={novoTemplate.category}
                  onChange={(e) =>
                    setNovoTemplate((draft) => ({ ...draft, category: e.target.value }))
                  }
                  className="w-full mt-1 px-3 py-2 border border-gray-200 rounded-lg text-sm"
                >
                  <option value="MARKETING">Marketing</option>
                  <option value="UTILITY">Utilidade</option>
                </select>
              </div>
              <div>
                <label className="text-xs font-bold text-gray-700">Cabeçalho</label>
                <select
                  value={novoTemplate.headerType}
                  onChange={(e) =>
                    setNovoTemplate((draft) => ({
                      ...draft,
                      headerType: e.target.value,
                      header: e.target.value === "TEXT" ? draft.header : "",
                    }))
                  }
                  className="w-full mt-1 px-3 py-2 border border-gray-200 rounded-lg text-sm"
                >
                  <option value="NONE">Sem cabeçalho</option>
                  <option value="TEXT">Texto</option>
                  <option value="IMAGE">Imagem</option>
                  <option value="VIDEO">Vídeo</option>
                </select>
              </div>
              {novoTemplate.headerType === "TEXT" && (
                <div>
                  <label className="text-xs font-bold text-gray-700">Texto do cabeçalho</label>
                  <Input
                    value={novoTemplate.header}
                    onChange={(e) =>
                      setNovoTemplate((draft) => ({ ...draft, header: e.target.value }))
                    }
                    maxLength={60}
                    className="mt-1"
                    required
                  />
                </div>
              )}
              {novoTemplate.headerType === "IMAGE" && (
                <div>
                  <label className="text-xs font-bold text-gray-700">Imagem de exemplo</label>
                  <input
                    ref={templateImageInputRef}
                    type="file"
                    accept="image/jpeg,image/png"
                    onChange={(e) => setImagemModelo(e.target.files?.[0] || null)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => templateImageInputRef.current?.click()}
                    className="w-full mt-1 rounded-lg border border-dashed border-gray-300 px-3 py-3 text-sm text-gray-600 hover:border-[#5850ec]"
                  >
                    {imagemModelo
                      ? `✓ ${imagemModelo.name}`
                      : "Selecionar imagem JPG ou PNG (até 5 MB)"}
                  </button>
                  <p className="text-xs text-gray-400 mt-1">
                    A Meta usa esta imagem apenas como amostra na aprovação. Na campanha, você
                    escolhe a imagem que será enviada.
                  </p>
                </div>
              )}
              {novoTemplate.headerType === "VIDEO" && (
                <div>
                  <label className="text-xs font-bold text-gray-700">Vídeo de exemplo</label>
                  <input
                    ref={templateVideoInputRef}
                    type="file"
                    accept="video/mp4"
                    onChange={(e) => setVideoModelo(e.target.files?.[0] || null)}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => templateVideoInputRef.current?.click()}
                    className="w-full mt-1 rounded-lg border border-dashed border-gray-300 px-3 py-3 text-sm text-gray-600 hover:border-[#5850ec]"
                  >
                    {videoModelo ? `✓ ${videoModelo.name}` : "Selecionar vídeo MP4 (até 16 MB)"}
                  </button>
                  <p className="text-xs text-gray-400 mt-1">
                    A Meta usa este vídeo como amostra na aprovação. Na campanha, você escolhe o
                    vídeo que será enviado.
                  </p>
                </div>
              )}
              <div>
                <label className="text-xs font-bold text-gray-700">Mensagem</label>
                <Textarea
                  value={novoTemplate.body}
                  onChange={(e) => {
                    const body = e.target.value;
                    const variables = [...body.matchAll(/\{\{(\d+)\}\}/g)];
                    setNovoTemplate((draft) => ({
                      ...draft,
                      body,
                      variableExamples: variables.map(
                        (_, index) => draft.variableExamples[index] || "",
                      ),
                    }));
                  }}
                  placeholder="Oi {{1}}! Temos novidades no cardápio desta semana."
                  className="mt-1 min-h-32"
                  required
                />
                <p className="text-xs text-gray-400 mt-1">
                  Use {"{{1}}"}, {"{{2}}"} em sequência para valores que serão preenchidos na
                  campanha.
                </p>
              </div>
              {novoTemplate.variableExamples.map((value, index) => (
                <div key={index}>
                  <label className="text-xs font-bold text-gray-700">
                    Exemplo para {`{{${index + 1}}}`}
                  </label>
                  <Input
                    value={value}
                    onChange={(e) =>
                      setNovoTemplate((draft) => {
                        const variableExamples = [...draft.variableExamples];
                        variableExamples[index] = e.target.value;
                        return { ...draft, variableExamples };
                      })
                    }
                    placeholder={`Ex.: ${index === 0 ? "Ana" : "Cupom10"}`}
                    className="mt-1"
                    required
                  />
                </div>
              ))}
              <div>
                <label className="text-xs font-bold text-gray-700">Rodapé (opcional)</label>
                <Input
                  value={novoTemplate.footer}
                  onChange={(e) =>
                    setNovoTemplate((draft) => ({ ...draft, footer: e.target.value }))
                  }
                  maxLength={60}
                  className="mt-1"
                />
              </div>
              <div className="rounded-lg border border-gray-200 p-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <label className="text-xs font-bold text-gray-700">Botões de ação</label>
                    <p className="text-xs text-gray-400">
                      Até 3 botões; no máximo 2 de link ou ligação.
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={novoTemplate.buttons.length >= 3}
                    onClick={() =>
                      setNovoTemplate((draft) => ({
                        ...draft,
                        buttons: [...draft.buttons, { type: "URL", text: "", url: "" }],
                      }))
                    }
                  >
                    + Botão
                  </Button>
                </div>
                <div className="mt-3 space-y-3">
                  {novoTemplate.buttons.map((button, index) => (
                    <div key={index} className="rounded-md bg-gray-50 p-2 space-y-2">
                      <div className="flex gap-2">
                        <select
                          value={button.type}
                          onChange={(e) =>
                            setNovoTemplate((draft) => {
                              const buttons = [...draft.buttons];
                              const type = e.target.value as typeof button.type;
                              buttons[index] = {
                                type,
                                text: buttons[index].text,
                                ...(type === "URL"
                                  ? { url: "" }
                                  : type === "PHONE_NUMBER"
                                    ? { phone_number: "" }
                                    : {}),
                              };
                              return { ...draft, buttons };
                            })
                          }
                          className="w-36 rounded border border-gray-200 px-2 py-1 text-xs"
                        >
                          <option value="URL">Abrir link</option>
                          <option value="PHONE_NUMBER">Ligar</option>
                          <option value="QUICK_REPLY">Resposta rápida</option>
                        </select>
                        <Input
                          value={button.text}
                          onChange={(e) =>
                            setNovoTemplate((draft) => {
                              const buttons = [...draft.buttons];
                              buttons[index] = { ...buttons[index], text: e.target.value };
                              return { ...draft, buttons };
                            })
                          }
                          maxLength={25}
                          placeholder="Texto do botão"
                          required
                          className="h-8 text-xs"
                        />
                        <button
                          type="button"
                          onClick={() =>
                            setNovoTemplate((draft) => ({
                              ...draft,
                              buttons: draft.buttons.filter((_, position) => position !== index),
                            }))
                          }
                          className="px-2 text-xs font-bold text-red-600"
                        >
                          ✕
                        </button>
                      </div>
                      {button.type === "URL" && (
                        <Input
                          value={button.url || ""}
                          onChange={(e) =>
                            setNovoTemplate((draft) => {
                              const buttons = [...draft.buttons];
                              buttons[index] = { ...buttons[index], url: e.target.value };
                              return { ...draft, buttons };
                            })
                          }
                          placeholder="https://www.saborosamente.com/cardapio"
                          required
                          className="h-8 text-xs"
                        />
                      )}
                      {button.type === "PHONE_NUMBER" && (
                        <Input
                          value={button.phone_number || ""}
                          onChange={(e) =>
                            setNovoTemplate((draft) => {
                              const buttons = [...draft.buttons];
                              buttons[index] = { ...buttons[index], phone_number: e.target.value };
                              return { ...draft, buttons };
                            })
                          }
                          placeholder="+5547991607757"
                          required
                          className="h-8 text-xs"
                        />
                      )}
                    </div>
                  ))}
                </div>
              </div>
              <p className="text-xs text-amber-700 bg-amber-50 rounded-lg p-3">
                Envie marketing somente para contatos que aceitaram receber mensagens. O status
                final é definido pela Meta.
              </p>
              <Button
                type="submit"
                className="w-full bg-[#5850ec] hover:bg-[#4740c9]"
                disabled={criarTemplateMutation.isPending}
              >
                {criarTemplateMutation.isPending
                  ? "Enviando para a Meta..."
                  : "Enviar para aprovação da Meta"}
              </Button>
            </form>
          </section>
        </div>
      )}

      {/* TAB: Contatos */}
      {tabAtivo === "contatos" && (
        <div className="grid gap-6 lg:grid-cols-[300px_1fr]">
          {/* Lista de Listas */}
          <div className="bg-white rounded-xl border p-6 h-fit sticky top-6">
            <h3 className="font-bold text-gray-800 mb-4">Minhas Listas</h3>

            {/* Criar Nova Lista */}
            <div className="mb-4 pb-4 border-b">
              <Input
                placeholder="Nome da lista..."
                value={novaListaNome}
                onChange={(e) => setNovaListaNome(e.target.value)}
                className="mb-2"
              />
              <Input
                placeholder="Descrição..."
                value={novaListaDescricao}
                onChange={(e) => setNovaListaDescricao(e.target.value)}
                className="mb-2"
              />
              <Button
                onClick={criarNovaLista}
                className="w-full bg-[#5850ec] hover:bg-[#5850ec]/90"
              >
                + Nova Lista
              </Button>
            </div>

            {/* Listas Existentes */}
            {carregandoListas ? (
              <div className="text-center text-gray-500 text-sm">Carregando...</div>
            ) : listas.length === 0 ? (
              <div className="text-center text-gray-400 text-sm py-8">Nenhuma lista criada</div>
            ) : (
              <div className="space-y-2">
                {listas.map((lista: any) => (
                  <button
                    key={lista.id}
                    onClick={() => carregarContatosLista(lista.id)}
                    className={`w-full text-left p-3 rounded-lg transition-all border ${
                      listaEditando === lista.id
                        ? "bg-[#5850ec] text-white border-[#5850ec]"
                        : "border-gray-200 hover:border-[#5850ec] hover:bg-gray-50"
                    }`}
                  >
                    <p className="font-bold text-sm">{lista.nome}</p>
                    <p className="text-xs opacity-70">{lista.quantidade_contatos} contatos</p>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Gerenciar Contatos da Lista */}
          <div>
            {listaEditando ? (
              <div className="bg-white rounded-xl border p-6">
                <div className="flex justify-between items-center mb-4">
                  <h3 className="font-bold text-gray-800">
                    {listas.find((l: any) => l.id === listaEditando)?.nome}
                  </h3>
                  <button
                    onClick={() => {
                      deletarLista(listaEditando);
                    }}
                    className="px-3 py-1 text-xs font-bold text-red-600 border border-red-200 rounded hover:bg-red-50"
                  >
                    Deletar Lista
                  </button>
                </div>

                {/* Adicionar Contato */}
                <div className="mb-6 pb-6 border-b space-y-2">
                  <label className="block text-sm font-bold text-gray-600">
                    Adicionar Contato:
                  </label>
                  <div className="flex gap-2">
                    <Input
                      placeholder="Telefone (11987654321)"
                      className="flex-1"
                      id="novoTelefone"
                    />
                    <Input placeholder="Nome (opcional)" className="flex-1" id="novoNome" />
                    <Button
                      onClick={() => {
                        const tel = (document.getElementById("novoTelefone") as HTMLInputElement)
                          ?.value;
                        const nome = (document.getElementById("novoNome") as HTMLInputElement)
                          ?.value;
                        if (tel) {
                          adicionarContatoALista(listaEditando, tel, nome);
                          (document.getElementById("novoTelefone") as HTMLInputElement).value = "";
                          (document.getElementById("novoNome") as HTMLInputElement).value = "";
                        }
                      }}
                      className="bg-blue-500 hover:bg-blue-600"
                    >
                      Adicionar
                    </Button>
                  </div>

                  {/* Importar CSV */}
                  <Button
                    onClick={() => listaInputRef.current?.click()}
                    variant="outline"
                    className="w-full"
                  >
                    📥 Importar CSV
                  </Button>
                  <input
                    ref={listaInputRef}
                    type="file"
                    accept=".csv"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;

                      const reader = new FileReader();
                      reader.onload = (event) => {
                        try {
                          const csv = event.target?.result as string;
                          const linhas = csv.split("\n").filter((l) => l.trim());

                          let contatos = linhas;
                          if (
                            linhas.length > 0 &&
                            (linhas[0].toLowerCase().includes("telefone") ||
                              linhas[0].toLowerCase().includes("phone"))
                          ) {
                            contatos = linhas.slice(1);
                          }

                          const telefonesParsed = contatos
                            .map((l) => {
                              const match = l.match(/\d+/g);
                              return match ? match.join("") : "";
                            })
                            .filter((t) => t.length >= 10 && t.length <= 15);

                          if (telefonesParsed.length === 0) {
                            toast.error("Nenhum telefone encontrado");
                            return;
                          }

                          let importados = 0;
                          telefonesParsed.forEach(async (tel) => {
                            await adicionarContatoALista(listaEditando, tel).then(() => {
                              importados++;
                            });
                          });

                          toast.success(`${importados} contatos adicionados!`);
                        } catch (err) {
                          toast.error("Erro ao processar CSV");
                        }
                      };
                      reader.readAsText(file);
                    }}
                  />
                </div>

                {/* Lista de Contatos */}
                <div>
                  <h4 className="font-bold text-gray-700 mb-3">
                    Contatos ({contatosLista.length})
                  </h4>
                  <div className="max-h-96 overflow-y-auto space-y-2">
                    {contatosLista.length === 0 ? (
                      <p className="text-center text-gray-400 text-sm py-8">
                        Nenhum contato nesta lista
                      </p>
                    ) : (
                      contatosLista.map((contato: any, idx: number) => (
                        <div
                          key={contato.id}
                          className="flex items-center gap-2 p-3 bg-gray-50 rounded-lg border border-gray-200"
                        >
                          <span className="text-xs font-bold text-gray-500 w-6">{idx + 1}</span>
                          <input
                            type="text"
                            defaultValue={contato.telefone}
                            onChange={(e) => {
                              const updated = contatosLista.map((c) =>
                                c.id === contato.id ? { ...c, telefone: e.target.value } : c,
                              );
                              setContatosLista(updated);
                            }}
                            placeholder="Telefone"
                            className="flex-1 px-2 py-1 text-sm border border-gray-200 rounded focus:outline-none focus:ring-1 focus:ring-[#5850ec]"
                          />
                          <input
                            type="text"
                            defaultValue={contato.nome || ""}
                            onChange={(e) => {
                              const updated = contatosLista.map((c) =>
                                c.id === contato.id ? { ...c, nome: e.target.value } : c,
                              );
                              setContatosLista(updated);
                            }}
                            placeholder="Nome"
                            className="flex-1 px-2 py-1 text-sm border border-gray-200 rounded focus:outline-none focus:ring-1 focus:ring-[#5850ec]"
                          />
                          <button
                            onClick={() => {
                              const tel = (
                                document.querySelectorAll('input[placeholder="Telefone"]')[
                                  idx
                                ] as HTMLInputElement
                              )?.value;
                              const nome = (
                                document.querySelectorAll('input[placeholder="Nome"]')[
                                  idx
                                ] as HTMLInputElement
                              )?.value;
                              if (tel) {
                                editarContatoDaLista(contato.id, tel, nome);
                              }
                            }}
                            className="px-2 py-1 text-xs font-bold text-blue-600 hover:bg-blue-50 rounded"
                          >
                            ✓
                          </button>
                          <button
                            onClick={() => removerContatoDaLista(contato.id, listaEditando)}
                            className="px-2 py-1 text-xs font-bold text-red-600 hover:bg-red-50 rounded"
                          >
                            ✕
                          </button>
                        </div>
                      ))
                    )}
                  </div>

                  {/* Usar Esta Lista em Campanha */}
                  {contatosLista.length > 0 && (
                    <Button
                      onClick={() => {
                        const telefones = contatosLista.map((c) => c.telefone);
                        setContatosEditaveis(telefones);
                        setTabAtivo("criar");
                        toast.success(`${telefones.length} contatos carregados!`);
                      }}
                      className="w-full mt-4 bg-green-600 hover:bg-green-700"
                    >
                      Usar Esta Lista em Campanha
                    </Button>
                  )}
                </div>
              </div>
            ) : (
              <div className="bg-white rounded-xl border p-12 text-center">
                <Users className="mx-auto text-gray-300 mb-4" size={48} />
                <p className="text-gray-500">Selecione uma lista para gerenciar contatos</p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* TAB: Histórico */}
      {tabAtivo === "historico" && (
        <div className="space-y-4">
          {carregandoCampanhas ? (
            <div className="text-center py-12 text-gray-500">Carregando histórico...</div>
          ) : erroHistoricoCampanhas ? (
            <div className="border border-red-200 rounded-xl p-6 text-red-800 bg-red-50">
              Não foi possível consultar as métricas do histórico de campanhas. Atualize a página para tentar novamente.
            </div>
          ) : campanhas.length === 0 ? (
            <div className="bg-white rounded-xl border p-12 text-center">
              <Clock className="mx-auto text-gray-300 mb-4" size={40} />
              <p className="text-gray-500">Nenhuma campanha enviada ainda</p>
            </div>
          ) : (
            <>
              {/* Painel de detalhes em tempo real */}
              {campanhaDetalhes && (
                <div className="bg-white rounded-xl border p-6 mb-4">
                  <div className="flex justify-between items-center mb-4">
                    <h3 className="font-bold text-gray-800">Envios em Tempo Real</h3>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-gray-500">
                        {destinatariosComEnvioDetalhes}/{destinatariosUnicosDetalhes} destinatários · {enviadosDetalhes} envios aceitos
                        {enviosCampanha.some((e: any) => e.status === "falhou") && (
                          <span className="ml-2 text-red-600">
                            · {enviosCampanha.filter((e: any) => e.status === "falhou").length} falhas
                          </span>
                        )}
                      </span>
                      <button
                        onClick={() => setCampanhaDetalhes(null)}
                        className="text-xs px-2 py-1 text-gray-500 hover:text-red-600 border rounded"
                      >
                        ✕ Fechar
                      </button>
                    </div>
                  </div>

                  {/* Métricas da campanha */}
                  <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-4">
                    <div className="rounded-xl border border-blue-100 bg-blue-50 p-3">
                      <div className="flex items-center gap-2 text-blue-700 text-xs font-bold">
                        <Send size={15} /> Enviados
                      </div>
                      <div className="text-2xl font-black text-blue-900 mt-1">{enviadosDetalhes}</div>
                    </div>
                    <div className="rounded-xl border border-emerald-100 bg-emerald-50 p-3">
                      <div className="flex items-center gap-2 text-emerald-700 text-xs font-bold">
                        <CheckCheck size={15} /> Recebidos
                      </div>
                      <div className="text-2xl font-black text-emerald-900 mt-1">{entreguesDetalhes}</div>
                    </div>
                    <div className="rounded-xl border border-violet-100 bg-violet-50 p-3">
                      <div className="flex items-center gap-2 text-violet-700 text-xs font-bold">
                        <Eye size={15} /> Lidos
                      </div>
                      <div className="text-2xl font-black text-violet-900 mt-1">{lidosDetalhes}</div>
                    </div>
                    <div className="rounded-xl border border-amber-100 bg-amber-50 p-3">
                      <div className="flex items-center gap-2 text-amber-700 text-xs font-bold">
                        <MessageCircle size={15} /> Responderam
                      </div>
                      <div className="text-2xl font-black text-amber-900 mt-1">{responderamDetalhes}</div>
                    </div>
                    <div className="rounded-xl border border-pink-100 bg-pink-50 p-3">
                      <div className="flex items-center gap-2 text-pink-700 text-xs font-bold">
                        <MousePointerClick size={15} /> Interações em botões
                      </div>
                      <div className="text-2xl font-black text-pink-900 mt-1">{interacoesBotoesDetalhes}</div>
                      <div className="text-[10px] text-pink-700 mt-0.5">
                        Respostas rápidas e botões recebidos nesta campanha
                      </div>
                    </div>
                  </div>

                  {registrosRepetidosDetalhes > 0 && (
                    <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                      <strong>Atenção:</strong> existem {registrosRepetidosDetalhes} registros adicionais para números
                      já presentes nesta campanha. O total de envios pode incluir tentativas repetidas,
                      e não representa a quantidade de pessoas diferentes.
                    </div>
                  )}
                  {registrosSemIdMetaDetalhes > 0 && (
                    <div className="mb-4 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                      Histórico antigo: {registrosSemIdMetaDetalhes} envios não possuem o ID da mensagem
                      devolvido pela Meta. Não é possível confirmar retroativamente a entrega,
                      leitura ou cobrança dessas tentativas.
                    </div>
                  )}
                  {erroAoBuscarEnvios && (
                    <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                      Não foi possível atualizar os envios desta campanha. Os números podem estar desatualizados.
                    </div>
                  )}
                  {metricasCampanha?.meta && (
                    <p className="mb-3 text-xs text-gray-600">
                      Métricas externas da Meta por <strong>template</strong> (não por campanha):
                      {" "}cliques em links {cliquesUrlTemplateMeta ?? "não disponível"};
                      {" "}cliques em botões de resposta rápida {cliquesRespostaRapidaTemplateMeta ?? "não disponível"}.
                      Estes totais podem abranger outros disparos com o mesmo template e ter atraso.
                    </p>
                  )}
                  {metricasCampanha?.meta_error && (
                    <div className="mb-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                      Métricas externas da Meta indisponíveis: {metricasCampanha.meta_error}
                    </div>
                  )}

                  {/* Barra de progresso */}
                  <div className="w-full bg-gray-200 rounded-full h-2 mb-4">
                    <div
                      className="bg-green-500 h-2 rounded-full transition-all duration-500"
                      style={{
                        width:
                          enviosCampanha.length > 0
                            ? `${(entreguesDetalhes / enviosCampanha.length) * 100}%`
                            : "0%",
                      }}
                    />
                  </div>

                  <div className="mb-4 rounded-lg border border-emerald-100 bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
                    <div className="flex items-center gap-2 font-semibold">
                      <CircleDollarSign size={16} />
                      Estimativa Meta:{" "}
                      {custoCategoria(entreguesDetalhes, campanhas.find((c: any) => c.id === campanhaDetalhes)?.template_config?.category)}
                    </div>
                    <p className="mt-1 text-xs text-emerald-700">
                      {nomeCategoria(campanhas.find((c: any) => c.id === campanhaDetalhes)?.template_config?.category)} · estimativa pelas entregas confirmadas e categoria registrada no envio. A fatura da Meta é o valor final.
                    </p>
                  </div>

                  {metricasCampanha?.conversoes && (()=> {
                    const c=metricasCampanha.conversoes;
                    const taxa=c.destinatarios_entregues>0?100*c.clientes_com_pedido/c.destinatarios_entregues:null;
                    return <section className="mb-4 rounded-xl border border-green-200 bg-white p-4 space-y-3">
                      <div><h4 className="text-sm font-bold text-gray-800">Pedidos associados à campanha</h4><p className="text-xs text-gray-500">Até 48h após entrega confirmada, pelo mesmo telefone. Cada pedido é associado somente à última campanha recebida antes da compra. Associação temporal, não prova de causalidade.</p></div>
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <div className="rounded-lg bg-gray-50 p-2"><p className="text-xs text-gray-500">Clientes com pedido</p><strong>{c.clientes_com_pedido}</strong></div>
                        <div className="rounded-lg bg-gray-50 p-2"><p className="text-xs text-gray-500">Pedidos válidos</p><strong>{c.pedidos_associados}</strong></div>
                        <div className="rounded-lg bg-green-50 p-2"><p className="text-xs text-gray-600">Valor dos pedidos</p><strong>{formatarMoeda(Number(c.valor_pedidos))}</strong></div>
                        <div className="rounded-lg bg-gray-50 p-2"><p className="text-xs text-gray-500">Conversão observada</p><strong>{taxa===null?"—":taxa.toFixed(2)+"%"}</strong></div>
                      </div>
                      <p className="text-xs text-gray-600">Base: {c.destinatarios_entregues} destinatários únicos com horário de entrega · {c.pedidos_entregues} pedidos já entregues ({formatarMoeda(Number(c.valor_entregue))}). Exclui cancelados e pedidos sem vínculo de telefone.</p>
                      {c.cidades?.length>0 && <div className="overflow-auto"><table className="w-full text-xs text-left"><thead><tr className="border-b text-gray-500"><th className="py-2">Cidade do pedido</th><th>Clientes</th><th>Pedidos</th><th className="text-right">Valor</th></tr></thead><tbody>{c.cidades.map((x:any)=><tr key={x.cidade} className="border-b"><td className="py-2">{x.cidade}</td><td>{x.compradores}</td><td>{x.pedidos}</td><td className="text-right">{formatarMoeda(Number(x.valor_pedidos))}</td></tr>)}</tbody></table></div>}
                    </section>;
                  })()}
                  {metricasCampanha?.conversoes_error && <p className="mb-3 text-xs text-amber-700">{metricasCampanha.conversoes_error}</p>}
                  {/* Lista de envios */}
                  <div className="mb-2 flex flex-wrap items-center gap-2 text-xs text-gray-600"><strong>{enviosCampanha.length} registros</strong> · {enviosCampanha.filter((e:any)=>e.status==="pendente").length} pendentes · {enviosCampanha.filter((e:any)=>e.status==="falhou").length} falhas · {enviosCampanha.filter((e:any)=>e.status==="bloqueado").length} bloqueados</div>
                  <div className="max-h-[32rem] overflow-y-auto space-y-2">
                    {enviosCampanha.map((envio: any, idx: number) => (
                      <div
                        key={envio.id || idx}
                        className={`flex flex-wrap items-start justify-between gap-2 px-3 py-2 rounded text-sm ${
                          envio.status === "enviado"
                            ? "bg-green-50"
                            : envio.status === "falhou"
                              ? "bg-red-50"
                              : envio.status === "pendente"
                                ? "bg-yellow-50"
                                : "bg-gray-50"
                        }`}
                      >
                        <div className="min-w-0 flex-1 space-y-1">
                          <span className="text-xs font-mono text-gray-600">{envio.telefone}</span>
                          {envio.cidade_utilidade && <p className="text-xs text-gray-700">{envio.nome_utilidade|| (envio.modelo_utilidade==="utilidade_sem_nome_entrega"?"Sem nome":"")} · {envio.cidade_utilidade} · <span className="text-gray-500">{envio.modelo_utilidade==="utilidade_sem_nome_entrega"?"Modelo sem nome":"Modelo com nome"}</span></p>}
                          {envio.mensagem_personalizada ? <details className="text-xs"><summary className="cursor-pointer font-medium text-green-800">{["enviado","entregue","lido"].includes(envio.status)?"Ver mensagem enviada":"Ver mensagem da tentativa"}</summary><div className="mt-2 rounded-lg border bg-white p-3 whitespace-pre-wrap break-words">{envio.mensagem_personalizada}{Array.isArray(envio.botoes_personalizados)&&envio.botoes_personalizados.map((b:any,i:number)=><div key={i} className="mt-2 rounded border px-2 py-1 text-center text-green-700 font-medium">{b.text}</div>)}</div></details> : envio.cidade_utilidade && <p className="text-[11px] text-gray-500">{envio.status==="pendente"?"O texto individual será registrado na tentativa de envio.":"Conteúdo individual não registrado nesta tentativa antiga."}</p>}
                          {envio.erro_mensagem && <p className="text-xs break-words text-red-700">{envio.erro_mensagem}</p>}
                        </div>
                        <div className="flex items-center gap-2">
                          {envio.status === "enviado" && (
                            <span className="text-xs font-bold text-blue-700">✓ Enviado</span>
                          )}
                          {(envio.status === "entregue" || envio.status === "lido") && (
                            <span className="text-xs font-bold text-green-700">✓✓ Recebido</span>
                          )}
                          {envio.status === "lido" && (
                            <span className="text-xs font-bold text-violet-700">✓✓ Lido</span>
                          )}
                          {envio.status === "falhou" && (
                            <span
                              className="text-xs font-bold text-red-600"
                              title={envio.erro_mensagem}
                            >
                              ✗ {envio.erro_mensagem?.slice(0, 30) || "Falhou"}
                            </span>
                          )}
                          {envio.status === "pendente" && (
                            <span className="text-xs font-bold text-yellow-600">⏳ Pendente</span>
                          )}
                          {envio.status === "bloqueado" && <span className="text-xs font-bold text-gray-700">Bloqueado</span>}
                          {envio.enviado_em && (
                            <span className="text-xs text-gray-400">
                              {new Date(envio.enviado_em).toLocaleTimeString("pt-BR", {
                                hour: "2-digit",
                                minute: "2-digit",
                                second: "2-digit",
                              })}
                            </span>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Lista de campanhas */}
              {campanhas.map((campanha: any) => (
                <div
                  key={campanha.id}
                  className="bg-white rounded-xl border p-4 flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between hover:shadow-md transition-all"
                >
                  <div className="flex-1 min-w-0">
                    <h3 className="font-bold text-gray-900">{campanha.nome}</h3>
                    <p className="text-sm text-gray-500 line-clamp-2">{campanha.mensagem}</p>
                    <div className="flex gap-4 mt-2 text-xs text-gray-500">
                      <span>
                        📅{" "}
                        {new Date(campanha.created_at).toLocaleString("pt-BR", {
                          dateStyle: "short",
                          timeStyle: "short",
                        })}
                      </span>
                      <span>📨 {campanha.contatos_total} contatos previstos</span>
                      <span>✓ {campanha.resumo?.destinatarios_com_envio ?? campanha.contatos_enviados} destinatários · {campanha.resumo?.enviados ?? campanha.contatos_enviados} envios aceitos</span>
                      {campanha.resumo && (
                        <span>✓✓ {campanha.resumo.entregues} entregues · {campanha.resumo.lidos} lidos</span>
                      )}
                      {Number(campanha.resumo?.registros_repetidos ?? 0) > 0 && (
                        <span className="text-amber-700 font-semibold">
                          ⚠ {campanha.resumo.registros_repetidos} registros repetidos
                        </span>
                      )}
                      {campanha.status === "enviando" && !campanha.resumo?.registros && (
                        <span className="text-amber-700">⚠ Sem registros de envio</span>
                      )}
                      <span
                        className="font-medium text-emerald-700"
                        title="Estimativa baseada somente nas entregas confirmadas. Pode ser inferior à cobrança da Meta quando não há recibos; a fatura oficial é a referência."
                      >
                        💰 {nomeCategoria(campanha.template_config?.category)} · Entregas confirmadas:{" "}
                        {campanha.resumo?.sem_id_meta > 0 || !campanha.template_name
                          ? "custo indisponível (histórico antigo)"
                          : custoCategoria(Number(campanha.resumo?.entregues ?? 0), campanha.template_config?.category)}
                      </span>
                      {Number(campanha.resumo?.falhas ?? campanha.contatos_falhados) > 0 && (
                        <span className="text-red-600">
                          ✗ {campanha.resumo?.falhas ?? campanha.contatos_falhados} falhas
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 lg:ml-4 lg:justify-end">
                    <button
                      onClick={() =>
                        setCampanhaDetalhes(campanhaDetalhes === campanha.id ? null : campanha.id)
                      }
                      className={`px-3 py-1 rounded text-xs font-bold border transition-all ${
                        campanhaDetalhes === campanha.id
                          ? "bg-[#5850ec] text-white border-[#5850ec]"
                          : "border-gray-200 text-gray-600 hover:border-[#5850ec]"
                      }`}
                    >
                      <Eye size={12} className="inline mr-1" />
                      {campanhaDetalhes === campanha.id ? "Fechar" : "Ver"}
                    </button>

                    {/* Botão Pausar — só aparece quando está enviando */}
                    {campanha.status === "enviando" && (
                      <button
                        onClick={async () => {
                          try {
                            const { data, error } = await supabase
                              .from("campanhas_whatsapp").update({ status: "pausada" })
                              .eq("id", campanha.id).eq("status", "enviando")
                              .select("id").maybeSingle();
                            if (error) throw error;
                            if (!data) throw new Error("A campanha já mudou de estado.");
                            await queryClient.invalidateQueries({ queryKey: ["campanhas-historico"] });
                            toast.success("Campanha pausada. Um envio já iniciado pode terminar.");
                          } catch (e: any) {
                            toast.error(e?.message || "Não foi possível pausar.");
                          }
                        }}
                        className="px-3 py-1 rounded text-xs font-bold border border-yellow-400 text-yellow-700 bg-yellow-50 hover:bg-yellow-100 transition-all"
                      >
                        ⏸ Pausar
                      </button>
                    )}


                    {/* Permite corrigir mídia incompatível sem perder a fila dos pendentes. */}
                    {(campanha.status === "pausada" || campanha.status === "erro") &&
                      (campanha.midia_tipo === "video" || campanha.midia_tipo === "imagem") && (
                        <label
                          className={`px-3 py-1 rounded text-xs font-bold border border-blue-300 text-blue-700 bg-blue-50 hover:bg-blue-100 cursor-pointer ${midiaTrocandoId ? "opacity-50" : ""}`}
                        >
                          <Upload size={12} className="inline mr-1" />
                          {midiaTrocandoId === campanha.id ? "Validando mídia..." : campanha.midia_tipo === "video" ? "Trocar vídeo" : "Trocar imagem"}
                          <input
                            type="file"
                            className="sr-only"
                            accept={campanha.midia_tipo === "video" ? "video/mp4" : "image/jpeg,image/png"}
                            disabled={Boolean(midiaTrocandoId)}
                            onChange={async (event) => {
                              const arquivo = event.target.files?.[0];
                              if (!arquivo) return;
                              setMidiaTrocandoId(campanha.id);
                              try {
                                const video = campanha.midia_tipo === "video";
                                const tipos = video ? ["video/mp4"] : ["image/jpeg", "image/png"];
                                if (!tipos.includes(arquivo.type)) {
                                  throw new Error(video ? "O vídeo precisa ser MP4 H.264/AAC." : "Use JPG ou PNG.");
                                }
                                if (arquivo.size > (video ? 16 : 5) * 1024 * 1024) {
                                  throw new Error(video ? "Vídeo maior que 16 MB." : "Imagem maior que 5 MB.");
                                }
                                const extensao = video ? "mp4" : arquivo.type === "image/png" ? "png" : "jpg";
                                const caminho = `campanha-correcao-${campanha.id}-${Date.now()}.${extensao}`;
                                const { error: uploadErro } = await supabase.storage
                                  .from("campanhas")
                                  .upload(caminho, arquivo, { upsert: false, contentType: arquivo.type });
                                if (uploadErro) throw uploadErro;
                                const url = supabase.storage.from("campanhas").getPublicUrl(caminho).data.publicUrl;
                                const { data: teste, error: erroTeste } = await supabase.functions.invoke(
                                  "whatsapp-campanha-enviar",
                                  { body: {
                                    action: "validar_midia",
                                    midia_tipo: campanha.midia_tipo,
                                    imagem_url: video ? null : url,
                                    video_url: video ? url : null,
                                  } },
                                );
                                if (erroTeste) {
                                  const detalhe = erroTeste.context instanceof Response
                                    ? await erroTeste.context.json().catch(() => null)
                                    : null;
                                  throw new Error(detalhe?.error || erroTeste.message);
                                }
                                if (!teste?.media_id) throw new Error(teste?.error || "A Meta não aceitou este arquivo.");
                                const alteracao = video ? { video_url: url } : { imagem_url: url };
                                const { error: erroUpdate } = await supabase.from("campanhas_whatsapp")
                                  .update(alteracao).eq("id", campanha.id);
                                if (erroUpdate) throw erroUpdate;
                                await queryClient.invalidateQueries({ queryKey: ["campanhas-historico"] });
                                toast.success("Nova mídia aprovada no upload da Meta. Agora pode retomar os pendentes.");
                              } catch (e: any) {
                                toast.error("Falha ao trocar mídia: " + (e?.message || "Tente outro arquivo."));
                              } finally {
                                event.target.value = "";
                                setMidiaTrocandoId(null);
                              }
                            }}
                          />
                        </label>
                      )}


                    {/* Retentar qualquer falha, inclusive erros da Meta, sem alterar mensagens entregues. */}
                    {(campanha.status === "pausada" || campanha.status === "erro" ||
                      (campanha.status === "enviada" && campanha.contatos_falhados > 0)) && (
                      <button type="button" disabled={Boolean(campanhaAcaoId || midiaTrocandoId)}
                        onClick={() => administrarCampanha(campanha, "reincluir_falhas")}
                        className="px-3 py-1 rounded text-xs font-bold border border-orange-300 text-orange-700 bg-orange-50 hover:bg-orange-100 disabled:opacity-50">
                        {campanha.template_config?.aviso_entrega ? "↻ Reincluir falhas de pagamento" : "↻ Reincluir falhas"}
                      </button>
                    )}
                    {["rascunho", "enviando", "pausada", "erro"].includes(campanha.status) && (
                      <button type="button" disabled={Boolean(campanhaAcaoId || midiaTrocandoId)}
                        onClick={() => administrarCampanha(campanha, "cancelar")}
                        className="px-3 py-1 rounded text-xs font-bold border border-gray-300 text-gray-700 bg-gray-50 hover:bg-gray-100 disabled:opacity-50">
                        <X size={12} className="inline mr-1" /> Cancelar
                      </button>
                    )}
                    {campanha.status !== "enviando" && (
                      <button type="button" disabled={Boolean(campanhaAcaoId || midiaTrocandoId)}
                        onClick={() => administrarCampanha(campanha, "excluir")}
                        className="px-3 py-1 rounded text-xs font-bold border border-red-300 text-red-700 bg-red-50 hover:bg-red-100 disabled:opacity-50"
                        title="Excluir a campanha e todo o histórico definitivamente">
                        <Trash2 size={12} className="inline mr-1" /> Excluir
                      </button>
                    )}

                    {/* Botão Retomar — só aparece quando está pausada ou com erro e tem pendentes */}
                    {(campanha.status === "pausada" || campanha.status === "erro") && (
                      <button
                        onClick={async () => {
                          try {
                            if(campanha.template_config?.aviso_entrega===true) {
                              if(!window.confirm("Confirma que o pagamento foi regularizado e as entregas continuam previstas para amanhã? Somente destinatários pendentes serão retomados.")) return;
                              const {data:retorno,error}=await supabase.functions.invoke("whatsapp-campanha-enviar",{body:{action:"retomar_avisos",campanha_id:campanha.id,confirmar_rota:true}});
                              if(error || !retorno?.success) {
                                const detalhe=error?.context instanceof Response?await error.context.json().catch(()=>null):null;
                                throw Error(detalhe?.error||retorno?.error||error?.message||"Falha ao retomar.");
                              }
                              setCampanhaDetalhes(campanha.id);
                              queryClient.invalidateQueries({queryKey:["campanhas-historico"]});
                              toast.success("Retomada iniciada. Acompanhe o histórico.");
                              return;
                            }
                            // Busca os contatos ainda pendentes desta campanha
                            const { data: pendentes } = await supabase
                              .from("campanhas_whatsapp_envios")
                              .select("telefone")
                              .eq("campanha_id", campanha.id)
                              .eq("status", "pendente");

                            if (!pendentes?.length) {
                              toast.info("Não há contatos pendentes para retomar.");
                              return;
                            }

                            // Campanhas criadas antes da persistência do template
                            // precisam recuperar a configuração aprovada da Meta.
                            let modelo = campanha.template_config;
                            if (!modelo && campanha.template_name) {
                              const { data: modelos, error: erroModelos } =
                                await supabase.functions.invoke("whatsapp-templates");
                              if (erroModelos) throw new Error("Não foi possível conferir o template na Meta.");
                              const aprovado = (modelos?.templates || []).find(
                                (item: any) => item.name === campanha.template_name && item.status === "APPROVED",
                              );
                              if (!aprovado) throw new Error("O modelo não está mais aprovado na Meta.");
                              if (aprovado.numVars > 0) {
                                throw new Error("Esta campanha antiga não salvou os valores das variáveis. Crie outra campanha para evitar mensagens incorretas.");
                              }
                              modelo = {
                                name: aprovado.name,
                                language: aprovado.language,
                                variaveis: [],
                                headerFormat: aprovado.headerFormat,
                              };
                            }
                            if (!modelo) throw new Error("Esta campanha não possui modelo aprovado vinculado.");
                            queryClient.invalidateQueries({ queryKey: ["campanhas-historico"] });
                            toast.info(
                              `Validando mídia e retomando ${pendentes.length} contatos pendentes...`,
                            );

                            // Re-invoca a edge function só com os pendentes
                            const { data: retorno, error } = await supabase.functions.invoke(
                              "whatsapp-campanha-enviar",
                              {
                                body: {
                                  campanha_id: campanha.id,
                                  contatos: pendentes.map((p: any) => p.telefone),
                                  mensagem: campanha.mensagem,
                                  imagem_url: campanha.imagem_url ?? null,
                                  video_url: campanha.video_url ?? null,
                                  midia_tipo: campanha.midia_tipo ?? "nenhuma",
                                  template: modelo,
                                },
                              },
                            );

                            if (error) {
                              const detalhe = error.context instanceof Response
                                ? await error.context.json().catch(() => null)
                                : null;
                              throw new Error(detalhe?.error || error.message);
                            }
                            if (retorno?.error) throw new Error(retorno.error);
                            queryClient.invalidateQueries({ queryKey: ["campanhas-historico"] });
                            toast.success("Retomada iniciada. Acompanhe a entrega no histórico.");
                          } catch (e: any) {
                            toast.error("Erro ao retomar: " + (e?.message ?? "Tente novamente."));
                          }
                        }}
                        className="px-3 py-1 rounded text-xs font-bold border border-green-500 text-green-700 bg-green-50 hover:bg-green-100 transition-all"
                      >
                        ▶ Retomar
                      </button>
                    )}

                    <div
                      className={`px-3 py-1 rounded-full text-xs font-bold flex items-center gap-1 ${
                        campanha.status === "enviada"
                          ? "bg-green-100 text-green-700"
                          : campanha.status === "enviando"
                            ? "bg-blue-100 text-blue-700"
                            : campanha.status === "pausada"
                              ? "bg-yellow-100 text-yellow-700"
                              : campanha.status === "cancelada"
                                ? "bg-gray-100 text-gray-600"
                                : "bg-red-100 text-red-700"
                      }`}
                    >
                      {campanha.status === "enviada" && <CheckCircle2 size={14} />}
                      {campanha.status === "enviando" && (
                        <Clock size={14} className="animate-spin" />
                      )}
                      {campanha.status === "pausada" && <span>⏸</span>}
                      {campanha.status === "erro" && <AlertCircle size={14} />}
                      {campanha.status.charAt(0).toUpperCase() + campanha.status.slice(1)}
                    </div>
                  </div>
                </div>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}
