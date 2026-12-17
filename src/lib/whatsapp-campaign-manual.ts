// Validation shared by the campaign backend and its unit tests.
type ManualConfig = { name: string; language: string; variaveis: string[]; snapshot?: string };
export function validarModeloAvisoManual(modelos: any[], config: ManualConfig) {
  const modelo = modelos.find((m:any)=>m.name===config.name && m.language===config.language && m.status==="APPROVED" && m.category==="UTILITY");
  if(!modelo) throw Error("O modelo selecionado não está aprovado como Utilidade.");
  const corpo=String(modelo.components?.find((x:any)=>x.type==="BODY")?.text||"");
  const header=modelo.components?.find((x:any)=>x.type==="HEADER");
  const format=header?.format||null;
  const botoes=modelo.components?.find((x:any)=>x.type==="BUTTONS")?.buttons||[];
  const vars=[...new Set(Array.from(corpo.matchAll(/\{\{(\d+)\}\}/g),m=>Number(m[1])))].sort((a,b)=>a-b);
  if(!/entrega/i.test(corpo) || !/amanh[ãa]/i.test(corpo)) throw Error("Este fluxo só permite avisos relacionados à entrega de amanhã solicitados pelo destinatário.");
  if(vars.some((v,i)=>v!==i+1)||vars.length!==config.variaveis.length||/\{\{(?!\d+\}\})/.test(corpo) ||
      config.variaveis.some(v=>typeof v!=="string"||!v.trim()||v.length>300||(/\{\{/.test(v)&&v!=="{{nome}}"&&v!=="{{cidade}}"))) throw Error("Preencha as variáveis sequenciais do modelo.");
  if((format && !["TEXT","IMAGE","VIDEO","DOCUMENT"].includes(format)) || /\{\{/.test(header?.text||"") ||
      botoes.some((b:any)=> !["QUICK_REPLY","URL","PHONE_NUMBER"].includes(b.type) || /\{\{/.test(b.url||""))) throw Error("O modelo possui componentes dinâmicos não suportados neste fluxo.");
  const snapshot=JSON.stringify(modelo.components);
  if(config.snapshot && config.snapshot!==snapshot) throw Error("O conteúdo do modelo foi alterado na Meta. Gere uma nova campanha.");
  return {modelo,corpo,format,snapshot};
}
export function personalizarManual(vars:string[],nome:string,cidade:string) {
  return vars.map(v=>v==="{{nome}}"?nome:v==="{{cidade}}"?cidade:v);
}
