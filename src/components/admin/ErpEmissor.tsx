import {useState} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {supabase} from "@/integrations/supabase/client";
import {toast} from "sonner";

type Empresa={id:string;cnpj:string;razao_social:string};
type Perfil={id:string;emitente_id:string;modelo:string;integrador:string;serie_planejada:number;credenciamento_referencia:string|null;certificado_validade:string|null;csc_referencia:string|null;revisao_referencia:string;desativado_em:string|null;motivo_desativacao:string|null};
type Rascunho={id:string;pedido_id:string;modelo:string;created_at:string};
type Revisao={id:string;rascunho_id:string;perfil_id:string;regime_id:string|null;operacao:string;data_referencia:string;pendencias:string[];relato:string;created_at:string};
const field="w-full rounded-lg border border-gray-300 bg-white p-2 text-sm";
const btn="rounded-lg bg-[#086e45] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";
const blank=()=>({emitente:"",modelo:"65",integrador:"",serie:"1",credenciamento:"",validade:"",csc:"",referencia:""});
async function all<T>(table:string,columns:string):Promise<T[]>{
 const out:T[]=[];
 for(let i=0;;i+=500){const {data,error}=await supabase.from(table).select(columns).order("id").range(i,i+499);if(error)throw error;out.push(...(data??[]) as T[]);if((data??[]).length<500)return out;}
}
export function ErpEmissor(){
 const qc=useQueryClient();
 const [form,setForm]=useState(blank),[perfil,setPerfil]=useState(""),[rascunho,setRascunho]=useState(""),[operacao,setOperacao]=useState("Venda interna"),[relato,setRelato]=useState(""),[revisao,setRevisao]=useState(""),[motivo,setMotivo]=useState(""),[busy,setBusy]=useState(false);
 const q=useQuery({queryKey:["erp-emissor-local"],queryFn:async()=>{
  const [empresas,perfis,rascunhos,revisoes]=await Promise.all([
   all<Empresa>("erp_emitentes","id,cnpj,razao_social"),
   all<Perfil>("erp_perfis_emissor","id,emitente_id,modelo,integrador,serie_planejada,credenciamento_referencia,certificado_validade,csc_referencia,revisao_referencia,desativado_em,motivo_desativacao"),
   all<Rascunho>("erp_rascunhos_emissao","id,pedido_id,modelo,created_at"),
   all<Revisao>("erp_prevalidacoes_emissao","id,rascunho_id,perfil_id,regime_id,operacao,data_referencia,pendencias,relato,created_at")]);
  return {empresas,perfis,rascunhos,revisoes};
 }});
 const {empresas=[],perfis=[],rascunhos=[],revisoes=[]}=q.data??{};
 const ativos=perfis.filter(p=>!p.desativado_em);
 const selected=ativos.find(p=>p.id===perfil);
 const company=(id:string)=>{const c=empresas.find(e=>e.id===id);return c?c.razao_social+" · "+c.cnpj:id;};
 const update=(key:keyof ReturnType<typeof blank>,value:string)=>setForm(f=>({...f,[key]:value}));
 async function save(tipo:"perfil"|"revisao"|"desativar"){
  if(busy)return;setBusy(true);
  try{
   const result=tipo==="perfil"?await supabase.rpc("erp_cadastrar_perfil_emissor",{p_emitente:form.emitente,p_modelo:form.modelo,p_integrador:form.integrador,p_serie:Number(form.serie),p_credenciamento:form.credenciamento||null,p_validade:form.validade||null,p_csc_ref:form.modelo==="65"?form.csc||null:null,p_revisao:form.referencia}):tipo==="revisao"?await supabase.rpc("erp_prevalidar_emissao",{p_rascunho:rascunho,p_perfil:perfil,p_operacao:operacao,p_relato:relato}):await supabase.rpc("erp_desativar_perfil_emissor",{p_id:revisao,p_motivo:motivo});
   if(result.error)throw result.error;
   await qc.invalidateQueries({queryKey:["erp-emissor-local"]});
   if(tipo==="perfil")setForm(blank());else if(tipo==="desativar"){if(perfil===revisao){setPerfil("");setRascunho("");}setRevisao("");setMotivo("");}else setRelato("");
   toast.success(tipo==="revisao"?"Pré-validação local registrada. Consulte as pendências.":"Perfil atualizado. Nenhuma transmissão habilitada.");
  }catch(e){toast.error((e as {message?:string})?.message??"Não foi possível salvar.");}finally{setBusy(false);}
 }
 async function download(id:string){
  try{const {data,error}=await supabase.from("erp_prevalidacoes_emissao").select("id,data_referencia,operacao,pendencias,itens_revisados,fotografia,relato").eq("id",id).single();if(error)throw error;
   const url=URL.createObjectURL(new Blob([JSON.stringify({tipo:"PREVALIDACAO_LOCAL_SEM_VALOR_FISCAL",...data},null,2)],{type:"application/json"}));const a=document.createElement("a");a.href=url;a.download="revisao-fiscal-interna-"+id+".json";a.click();URL.revokeObjectURL(url);
  }catch(e){toast.error((e as {message?:string})?.message??"Falha ao exportar revisão.");}
 }
 if(q.isPending)return <p>Carregando preparação de emissão…</p>;
 if(q.isError)return <p role="alert">Não foi possível carregar os perfis. <button onClick={()=>void q.refetch()}>Tentar novamente</button></p>;
 return <section className="rounded-xl bg-white border p-4 md:p-5 space-y-5">
  <header><h2 className="text-lg font-bold">Preparação do emissor fiscal</h2><p className="text-sm text-gray-600">Ambiente de homologação planejado. A revisão é local: não gera XML fiscal, não reserva numeração, não verifica credenciais e não envia à SEFAZ.</p></header>
  <form className="grid gap-3 md:grid-cols-2" onSubmit={e=>{e.preventDefault();void save("perfil");}}>
   <h3 className="font-semibold md:col-span-2">Novo perfil de homologação</h3>
   <label className="text-sm font-medium">Empresa<select className={field} required value={form.emitente} onChange={e=>update("emitente",e.target.value)}><option value="">Selecione</option>{empresas.map(e=><option value={e.id} key={e.id}>{e.razao_social} · {e.cnpj}</option>)}</select></label>
   <label className="text-sm font-medium">Modelo<select className={field} value={form.modelo} onChange={e=>{update("modelo",e.target.value);update("csc","");}}><option value="55">55 — NF-e</option><option value="65">65 — NFC-e</option></select></label>
   <label className="text-sm font-medium">Integrador planejado<input className={field} required maxLength={120} value={form.integrador} onChange={e=>update("integrador",e.target.value)} placeholder="Nome do fornecedor ou solução prevista"/></label>
   <label className="text-sm font-medium">Série planejada (não reservada)<input className={field} type="number" required min={0} max={999} step={1} value={form.serie} onChange={e=>update("serie",e.target.value)}/></label>
   <label className="text-sm font-medium">Referência não secreta do credenciamento<input className={field} maxLength={300} value={form.credenciamento} onChange={e=>update("credenciamento",e.target.value)} placeholder="Protocolo ou referência documental"/></label>
   <label className="text-sm font-medium">Validade informada do certificado<input className={field} type="date" value={form.validade} onChange={e=>update("validade",e.target.value)}/></label>
   {form.modelo==="65"&&<label className="text-sm font-medium">Referência da configuração CSC de homologação (não o código)<input className={field} maxLength={300} value={form.csc} onChange={e=>update("csc",e.target.value)} placeholder="Ex.: vinculação registrada pelo integrador"/></label>}
   <label className="text-sm font-medium">Referência da revisão do perfil<input className={field} required maxLength={300} value={form.referencia} onChange={e=>update("referencia",e.target.value)}/></label>
   <p className="md:col-span-2 text-xs text-amber-800">Não insira certificado, senha, token, CSC ou chave de API. Apenas referências não secretas. Para NFC-e em SC, confirme o credenciamento com o fornecedor habilitado.</p>
   <div><button className={btn} disabled={busy||!form.emitente||!form.integrador.trim()||!form.referencia.trim()}>Cadastrar perfil</button></div>
  </form>
  <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b"><th>Empresa</th><th>Modelo / série</th><th>Integrador</th><th>Situação</th><th>Ação</th></tr></thead><tbody>{perfis.map(p=><tr className="border-b" key={p.id}><td className="py-2">{company(p.emitente_id)}</td><td>{p.modelo} / {p.serie_planejada}</td><td>{p.integrador}</td><td>{p.desativado_em?"Arquivado":"Preparação local"}{p.motivo_desativacao&&<p>{p.motivo_desativacao}</p>}</td><td>{!p.desativado_em&&<button className="underline" disabled={busy} onClick={()=>{setRevisao(p.id);setMotivo("");}}>Arquivar</button>}</td></tr>)}</tbody></table>{!perfis.length&&<p className="py-3 text-sm text-gray-500">Sem perfis cadastrados.</p>}</div>
  {revisao&&<form className="rounded-lg border p-3 space-y-2" onSubmit={e=>{e.preventDefault();void save("desativar");}}><label className="text-sm">Motivo da revisão<input className={field} value={motivo} onChange={e=>setMotivo(e.target.value)} required maxLength={500}/></label><button className={btn} disabled={busy||!motivo.trim()}>Arquivar perfil</button> <button type="button" disabled={busy} onClick={()=>setRevisao("")}>Voltar</button></form>}
  <form className="border-t pt-4 grid gap-3 md:grid-cols-2" onSubmit={e=>{e.preventDefault();void save("revisao");}}>
   <h3 className="font-semibold md:col-span-2">Pré-validar rascunho de venda</h3>
   <label className="text-sm font-medium">Perfil ativo<select className={field} required value={perfil} onChange={e=>{setPerfil(e.target.value);setRascunho("");setOperacao("Venda interna");}}><option value="">Selecione</option>{ativos.map(p=><option key={p.id} value={p.id}>{company(p.emitente_id)} · {p.modelo}</option>)}</select></label>
   <label className="text-sm font-medium">Rascunho correspondente<select required className={field} value={rascunho} onChange={e=>setRascunho(e.target.value)}><option value="">Selecione</option>{rascunhos.filter(r=>r.modelo===selected?.modelo).map(r=><option key={r.id} value={r.id}>Venda #{r.pedido_id.slice(-6)} · {r.created_at.slice(0,10)}</option>)}</select></label>
   <label className="text-sm font-medium">Operação confirmada<select className={field} value={operacao} onChange={e=>setOperacao(e.target.value)}><option>Venda interna</option>{selected?.modelo==="55"&&<option>Venda interestadual</option>}</select></label>
   <label className="text-sm font-medium">Referência da conferência<input required className={field} maxLength={500} value={relato} onChange={e=>setRelato(e.target.value)} placeholder="Ex.: revisão da classificação e da operação"/></label>
   <div><button className={btn} disabled={busy||!perfil||!rascunho||!relato.trim()}>Executar pré-validação local</button></div>
  </form>
  <h3 className="font-semibold">Histórico de pré-validações</h3>
  <div className="space-y-2">{[...revisoes].sort((a,b)=>b.created_at.localeCompare(a.created_at)).map(r=><article className="border rounded-lg p-3 text-sm" key={r.id}><div className="flex flex-wrap justify-between gap-2"><b>Venda #{rascunhos.find(d=>d.id===r.rascunho_id)?.pedido_id.slice(-6)??"—"} · {r.data_referencia} · {r.operacao}</b><button className="underline" onClick={()=>void download(r.id)}>Exportar revisão JSON</button></div><p>{r.relato}</p>{r.pendencias.length?<ul className="list-disc ml-5 text-amber-800">{r.pendencias.map((p,i)=><li key={i}>{p}</li>)}</ul>:<p className="text-green-800">Sem pendências nas verificações locais aplicadas. Não equivale à autorização fiscal.</p>}</article>)}{!revisoes.length&&<p className="text-sm text-gray-500">Nenhuma pré-validação realizada.</p>}</div>
 </section>;
}
