import {useState} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {supabase} from "@/integrations/supabase/client";
import {brl} from "@/lib/financeiro-real";
import {toast} from "sonner";

type Doc={id:string;direcao:string;modelo:string;numero:string;serie:string;data_emissao:string;valor_total:number;chave_acesso:string|null};
type Revisao={documento_id:string;emitente_id:string;pedido_id:string|null;revogado_em:string|null};
type Evento={id:string;documento_id:string;emitente_id:string;tipo:"Cancelamento"|"Devolução";devolucao_id:string|null;protocolo_evento:string|null;status_xml:string|null;data_evento:string|null;referencia:string;created_at:string;revogado_em:string|null;motivo_revogacao:string|null};
async function all<T>(table:string,columns:string):Promise<T[]>{
 const out:T[]=[];
 for(let i=0;;i+=500){
  const {data,error}=await supabase.from(table).select(columns).order("id").range(i,i+499);
  if(error)throw error;
  out.push(...(data??[]) as T[]);
  if((data??[]).length<500)return out;
 }
}
const field="w-full rounded-lg border border-gray-300 bg-white p-2 text-sm";
const button="rounded-lg bg-[#086e45] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";
const label=(d:Doc)=>d.direcao+" · "+d.modelo+" · NF "+d.numero+"/"+d.serie+" · "+d.data_emissao+" · "+brl(d.valor_total)+" · "+(d.chave_acesso?.slice(-10)??"Sem chave");
export function ErpEventosFiscais(){
 const qc=useQueryClient();
 const [tipo,setTipo]=useState<"Cancelamento"|"Devolução">("Cancelamento"),[original,setOriginal]=useState(""),[devolucao,setDevolucao]=useState(""),[xml,setXml]=useState(""),[arquivo,setArquivo]=useState(""),[ref,setRef]=useState(""),[busy,setBusy]=useState(false),[reading,setReading]=useState(false),[review,setReview]=useState(""),[motivo,setMotivo]=useState("");
 const q=useQuery({queryKey:["erp-eventos-fiscais"],queryFn:async()=>{
  const [docs,revisoes,eventos,empresas]=await Promise.all([
   all<Doc>("erp_documentos_fiscais","id,direcao,modelo,numero,serie,data_emissao,valor_total,chave_acesso"),
   all<Revisao>("erp_conferencias_fiscais","documento_id,emitente_id,pedido_id,revogado_em"),
   all<Evento>("erp_eventos_fiscais","id,documento_id,emitente_id,tipo,devolucao_id,protocolo_evento,status_xml,data_evento,referencia,created_at,revogado_em,motivo_revogacao"),
   all<{id:string;cnpj:string}>("erp_emitentes","id,cnpj")]);return {docs,revisoes,eventos,empresas};
 }});
 const {docs=[],revisoes=[],eventos=[],empresas=[]}=q.data??{};
 const conferidas=revisoes.filter(r=>!r.revogado_em);
 const ativos=eventos.filter(e=>!e.revogado_em);
 const cancelada=(id:string)=>ativos.some(e=>e.tipo==="Cancelamento"&&e.documento_id===id);
 const orig=docs.find(d=>d.id===original);
 const cid=conferidas.find(c=>c.documento_id===original)?.emitente_id;
 const elegiveis=docs.filter(d=>conferidas.some(c=>c.documento_id===d.id)&&!cancelada(d.id));
 const retornos=elegiveis.filter(d=>d.id!==original&&d.modelo==="55"&&d.direcao!==orig?.direcao&&conferidas.some(c=>c.documento_id===d.id&&c.emitente_id===cid&&!c.pedido_id)&&!ativos.some(e=>e.documento_id===original&&e.devolucao_id===d.id));
 async function ler(file?:File){
  setXml("");setArquivo("");if(!file)return;
  if(file.size>262144){toast.error("Selecione um XML de até 256 KB.");return;}
  setReading(true);try{const content=await file.text();if(!content.trim())throw new Error("Arquivo vazio");setXml(content);setArquivo(file.name);}catch(e){toast.error((e as Error).message||"Não foi possível ler o XML");}finally{setReading(false);}
 }
 async function save(rev=false){
  if(busy||reading)return;
  setBusy(true);try{
   const {error}=rev?await supabase.rpc("erp_revogar_evento_fiscal",{p_id:review,p_motivo:motivo}):tipo==="Cancelamento"?await supabase.rpc("erp_registrar_cancelamento_xml",{p_documento:original,p_xml:xml,p_referencia:ref}):await supabase.rpc("erp_vincular_devolucao_fiscal",{p_original:original,p_devolucao:devolucao,p_referencia:ref});
   if(error)throw error;
   await Promise.all([qc.invalidateQueries({queryKey:["erp-eventos-fiscais"]}),qc.invalidateQueries({queryKey:["erp-documento-externo-venda"]}),qc.invalidateQueries({queryKey:["erp-conferencias-fiscais"]}),qc.invalidateQueries({queryKey:["erp-fiscal-eventos-resumo"]})]);
   setOriginal("");setDevolucao("");setRef("");setXml("");setArquivo("");setReview("");setMotivo("");
   toast.success(rev?"Vínculo interno revisado. Nenhum evento transmitido.":"Evidência fiscal registrada. Nenhuma operação transmitida.");
  }catch(e){toast.error((e as {message?:string})?.message??"Erro ao salvar evidência.");}finally{setBusy(false);}
 }
 if(q.isPending)return <p>Carregando eventos fiscais…</p>;
 if(q.isError)return <p role="alert">Não foi possível carregar os eventos fiscais. <button onClick={()=>void q.refetch()}>Tentar novamente</button></p>;
 return <section className="space-y-4 rounded-xl border bg-white p-4 md:p-5">
  <header><h2 className="text-lg font-bold">Cancelamentos e devoluções</h2><p className="text-sm text-gray-600">Registre evidências de operações realizadas externamente. Não transmite eventos, não verifica assinatura ou situação atual na SEFAZ e não estorna contas, vendas ou estoque automaticamente.</p></header>
  <div className="grid gap-3 md:grid-cols-3">{(["Cancelamento","Devolução"] as const).map(t=><div key={t} className="rounded-lg border p-3"><p className="text-xs text-gray-500">{t==="Cancelamento"?"Evidências de cancelamento":"Vínculos de devolução"} ativos</p><b className="text-xl">{ativos.filter(e=>e.tipo===t).length}</b></div>)}<div className="rounded-lg border p-3"><p className="text-xs text-gray-500">Revisões internas</p><b className="text-xl">{eventos.length-ativos.length}</b></div></div>
  <form onSubmit={e=>{e.preventDefault();void save();}} className="grid gap-3 md:grid-cols-2">
   <label className="text-sm font-medium">Operação<select className={field} value={tipo} disabled={busy||reading} onChange={e=>{setTipo(e.target.value as typeof tipo);setOriginal("");setDevolucao("");setXml("");setArquivo("");}}><option>Cancelamento</option><option>Devolução</option></select></label>
   <label className="text-sm font-medium">Nota original conferida<select required className={field} value={original} onChange={e=>{setOriginal(e.target.value);setDevolucao("");}}><option value="">Selecione</option>{elegiveis.map(d=><option key={d.id} value={d.id}>{label(d)}</option>)}</select></label>
   {tipo==="Cancelamento"?<label className="text-sm font-medium">XML processado do evento (procEventoNFe)<input key={arquivo?"selected":"empty"} type="file" accept=".xml,application/xml,text/xml" disabled={busy||reading} className={field} onChange={e=>void ler(e.target.files?.[0])}/><span className="text-xs text-gray-500">{arquivo||"Até 256 KB; o XML deve conter o retorno do evento."}</span></label>:<label className="text-sm font-medium">NF-e de devolução conferida<select required className={field} value={devolucao} onChange={e=>setDevolucao(e.target.value)}><option value="">Selecione</option>{retornos.map(d=><option key={d.id} value={d.id}>{label(d)}</option>)}</select><span className="text-xs text-gray-500">A chave original precisa constar no XML de devolução. Não calcula quantidades ou estornos parciais.</span></label>}
   <label className="text-sm font-medium">Origem / referência<input className={field} required maxLength={500} value={ref} onChange={e=>setRef(e.target.value)} placeholder="Ex.: XML recebido do emissor externo"/></label>
   <div><button className={button} disabled={busy||reading||!original||!ref.trim()||(tipo==="Cancelamento"?!xml:!devolucao)}>Registrar evidência</button></div>
  </form>
  {!conferidas.length&&<p className="text-sm text-amber-700">Importe e confira primeiro os XMLs na aba Conferência fiscal.</p>}
  <h3 className="font-semibold">Histórico</h3>
  <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b"><th>Evento</th><th>Original / devolução</th><th>CNPJ</th><th>Protocolo / referência</th><th>Situação interna</th><th>Ação</th></tr></thead><tbody>{[...eventos].sort((a,b)=>b.created_at.localeCompare(a.created_at)).map(e=>{
   const a=docs.find(d=>d.id===e.documento_id),b=docs.find(d=>d.id===e.devolucao_id);
   return <tr className="border-b align-top" key={e.id}><td className="py-2">{e.tipo}</td><td>{a?label(a):e.documento_id}{b&&<p>Devolução: {label(b)}{cancelada(b.id)&&<span className="text-red-700"> · Evidência de cancelamento</span>}</p>}</td><td>{empresas.find(c=>c.id===e.emitente_id)?.cnpj}</td><td>{e.protocolo_evento&&<p>{e.protocolo_evento} · {e.status_xml}</p>}{e.referencia}</td><td>{e.revogado_em?"Vínculo revisto":"Evidência registrada"}{e.motivo_revogacao&&<p>{e.motivo_revogacao}</p>}</td><td>{!e.revogado_em&&<button disabled={busy} className="underline" onClick={()=>{setReview(e.id);setMotivo("");}}>Revisar vínculo</button>}</td></tr>;
  })}</tbody></table>{!eventos.length&&<p className="py-3 text-sm text-gray-500">Nenhuma evidência registrada.</p>}</div>
  {review&&<form className="space-y-2 rounded-lg border p-3" onSubmit={e=>{e.preventDefault();void save(true);}}><label className="block text-sm">Motivo da revisão local (não desfaz cancelamento na SEFAZ)<input required className={field} maxLength={500} value={motivo} onChange={e=>setMotivo(e.target.value)}/></label><div className="flex gap-3"><button className={button} disabled={busy||!motivo.trim()}>Confirmar revisão</button><button type="button" disabled={busy} onClick={()=>setReview("")}>Voltar</button></div></form>}
 </section>;
}
