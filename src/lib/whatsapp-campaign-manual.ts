// Validation shared by the campaign backend and its unit tests.
type ManualConfig = { name: string; language: string; variaveis: string[]; snapshot?: string };
type MetaComponent = { type?: string; format?: string; text?: string; buttons?: Array<Record<string, unknown>>; [key: string]: unknown };

function assinaturaComponentes(components: MetaComponent[] = []) {
  const ordem: Record<string, number> = { HEADER: 0, BODY: 1, FOOTER: 2, BUTTONS: 3 };
  return components.map((component) => {
    const type = String(component.type || "").toUpperCase();
    if (type === "HEADER") return { type, format: component.format || null, text: component.text || null };
    if (type === "BODY" || type === "FOOTER") return { type, text: component.text || "" };
    if (type === "BUTTONS") return { type, buttons: (component.buttons || []).map((button) => ({
      type: button.type || null, text: button.text || null, url: button.url || null, phone_number: button.phone_number || null,
    })) };
    return { type, raw: component };
  }).sort((a, b) => (ordem[a.type] ?? 99) - (ordem[b.type] ?? 99));
}
function serializarAssinatura(components: MetaComponent[] = []) { return JSON.stringify(assinaturaComponentes(components)); }
function snapshotCompativel(snapshot: string, components: MetaComponent[]) {
  const atual = serializarAssinatura(components);
  if (snapshot.startsWith("v2:")) return snapshot.slice(3) === atual;
  try {
    const anterior = JSON.parse(snapshot);
    return serializarAssinatura(Array.isArray(anterior) ? anterior : []) === atual;
  } catch { return false; }
}

export function validarModeloAvisoManual(modelos: any[], config: ManualConfig) {
  const modelo = modelos.find((m: any) => m.name === config.name && m.language === config.language && m.status === "APPROVED" && m.category === "UTILITY");
  if (!modelo) throw Error("O modelo selecionado não está aprovado como Utilidade.");
  const components = (modelo.components || []) as MetaComponent[];
  const corpo = String(components.find((x) => x.type === "BODY")?.text || "");
  const header = components.find((x) => x.type === "HEADER");
  const format = header?.format || null;
  const botoes = (components.find((x) => x.type === "BUTTONS")?.buttons || []) as any[];
  const vars = [...new Set(Array.from(corpo.matchAll(/\{\{(\d+)\}\}/g), (m) => Number(m[1])))].sort((a, b) => a - b);
  if (!/entrega/i.test(corpo) || !/amanh[ãa]/i.test(corpo)) throw Error("Este fluxo só permite avisos relacionados à entrega de amanhã solicitados pelo destinatário.");
  if (vars.some((v, i) => v !== i + 1) || vars.length !== config.variaveis.length || /\{\{(?!\d+\}\})/.test(corpo) ||
    config.variaveis.some((v) => typeof v !== "string" || !v.trim() || v.length > 300 || (/\{\{/.test(v) && v !== "{{nome}}" && v !== "{{cidade}}"))) {
    throw Error("Preencha as variáveis sequenciais do modelo.");
  }
  if ((format && !["TEXT", "IMAGE", "VIDEO", "DOCUMENT"].includes(format)) || /\{\{/.test(header?.text || "") ||
    botoes.some((b: any) => !["QUICK_REPLY", "URL", "PHONE_NUMBER"].includes(b.type) || /\{\{/.test(b.url || ""))) {
    throw Error("O modelo possui componentes dinâmicos não suportados neste fluxo.");
  }
  const snapshot = "v2:" + serializarAssinatura(components);
  if (config.snapshot && !snapshotCompativel(config.snapshot, components)) throw Error("O conteúdo do modelo foi alterado na Meta. Gere uma nova campanha.");
  return { modelo, corpo, format, snapshot };
}
export function personalizarManual(vars: string[], nome: string, cidade: string) {
  return vars.map((v) => v === "{{nome}}" ? nome : v === "{{cidade}}" ? cidade : v);
}
