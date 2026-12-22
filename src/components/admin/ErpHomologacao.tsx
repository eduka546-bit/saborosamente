import {useState} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {supabase} from "@/integrations/supabase/client";
import {brl} from "@/lib/financeiro-real";
import {toast} from "sonner";

type Comp={id:string;rascunho_id:string;total_comercial:number;created_at:string};
type Rascunho={id:string;pedido_id:string;modelo:string};
type PedidoTeste={id:string;rascunho_id:string;composicao_id:string;modelo:string;status:string;pendencias:string[];total_fiscal_informado:number;referencia:string;referencia_externa:string|null;chave_teste:string|null;protocolo_teste:string|null;created_at:string};
type Evento={id:string;solicitacao_id:string;status:string;referencia:string;codigo_informado:string|null;created_at:string};
const field="w-full rounded-lg border border-gray-300 bg-white p-2 text-sm";
const btn="rounded-lg bg-[#086e45] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";
async function all<T>(table:string,columns:string):Promise<T[]>{const out:T[]=[];for(let i=0;;i+=500){const {data,error}=await supabase.from(table).select(columns).order("id").range(i,i+499);if(error)throw error;out.push(...(data??[]) as T[]);if((data??[]).length<500)return out;}}
function etapas(status:string){
 if(status==="Com pendências"||status==="Rejeição informada")return ["Arquivada"];
 if(status==="Preparada localmente")return ["Envio externo informado","Arquivada"];
 if(["Envio externo informado","Processamento informado","Resultado incerto"].includes(status))return ["Processamento informado","Resultado incerto","Rejeição informada","XML de autorização de teste"];
 return [];
}
export function ErpHomologacao(){
 const qc=useQueryClient();
 const [comp,setComp]=useState(""),[valor,setValor]=useState(""),[ref,setRef]=useState(""),[selected,setSelected]=useState(""),[etapa,setEtapa]=useState(""),[evidencia,setEvidencia]=useState(""),[externa,setExterna]=useState(""),[codigo,setCodigo]=useState(""),[xml,setXml]=useState(""),[arquivo,setArquivo]=useState(""),[reading,setReading]=useState(false),[busy,setBusy]=useState(false);
 const q=useQuery({queryKey:["erp-homologacao"],queryFn:async()=>{
  const [comps,rascunhos,solicitacoes]=await Promise.all([all<Comp>("erp_composicoes_fiscais","id,rascunho_id,total_comercial,created_at"),all<Rascunho>("erp_rascunhos_emissao","id,pedido_id,modelo"),all<PedidoTeste>("erp_solicitacoes_homologacao","id,rascunho_id,composicao_id,modelo,status,pendencias,total_fiscal_informado,referencia,referencia_externa,chave_teste,protocolo_teste,created_at")]);return {comps,rascunhos,solicitacoes};
 }});
 const history=useQuery({queryKey:["erp-homologacao-historico",selected],enabled:!!selected,queryFn:async()=>{
  const rows:Evento[]=[];for(let i=0;;i+=500){const {data,error}=await supabase.from("erp_homologacao_historico").select("id,solicitacao_id,status,referencia,codigo_informado,created_at").eq("solicitacao_id",selected).order("id").range(i,i+499);if(error)throw error;rows.push(...(data??[]) as Evento[]);if((data??[]).length<500)return rows;}
 }});
 const {comps=[],rascunhos=[],solicitacoes=[]}=q.data??{};
 const s=solicitacoes.find(v=>v.id===selected);
 const venda=(id:string)=>{const r=rascunhos.find(r=>r.id===id);return r?"Venda #"+r.pedido_id.slice(-6)+" · "+r.modelo:id;};
 function select(id:string){setSelected(id);setEtapa("");setEvidencia("");setExterna("");setCodigo("");setXml("");setArquivo("");}
 async function ler(file?:File){setXml("");setArquivo("");if(!file)return;if(file.size>2097152){toast.error("XML maior que 2 MB.");return;}setReading(true);try{const content=await file.text();if(!content.trim())throw Error("Arquivo vazio.");setXml(content);setArquivo(file.name);}catch(e){toast.error((e as Error).message??"Falha ao ler XML.");}finally{setReading(false);}}
 async function salvar(create:boolean){
  if(busy||reading)return;setBusy(true);try{
   const res=create?await supabase.rpc("erp_preparar_homologacao",{p_composicao:comp,p_total_fiscal:Number(valor),p_referencia:ref}):etapa==="XML de autorização de teste"?await supabase.rpc("erp_registrar_xml_homologacao",{p_id:selected,p_xml:xml,p_referencia:evidencia}):await supabase.rpc("erp_registrar_etapa_homologacao",{p_id:selected,p_etapa:etapa,p_referencia:evidencia,p_externa:etapa==="Envio externo informado"?externa:null,p_codigo:etapa==="Rejeição informada"?codigo:null});
   if(res.error)throw res.error;
   await Promise.all([qc.invalidateQueries({queryKey:["erp-homologacao"]}),qc.invalidateQueries({queryKey:["erp-homologacao-historico"]})]);
   if(create){select(String(res.data));setComp("");setValor("");setRef("");}else select(selected);
   toast.success("Registro interno salvo. Nenhuma transmissão à SEFAZ.");
  }catch(e){toast.error((e as {message?:string})?.message??"Falha ao registrar.");}finally{setBusy(false);}
 }
 async function baixar(id:string,tipo:"pacote"|"xml"){
  try{const res=tipo==="pacote"?await supabase.from("erp_solicitacoes_homologacao").select("id,pacote").eq("id",id).single():await supabase.from("erp_homologacao_historico").select("id,xml_teste").eq("id",id).single();if(res.error)throw res.error;
   const content=res.data&&"pacote" in res.data?JSON.stringify({solicitacao_id:id,...res.data.pacote},null,2):res.data&&"xml_teste" in res.data?res.data.xml_teste:null;
   if(!content)throw Error("Arquivo não disponível.");
   const url=URL.createObjectURL(new Blob([content],{type:tipo==="pacote"?"application/json":"application/xml"}));const a=document.createElement("a");a.href=url;a.download=(tipo==="pacote"?"pacote-local-homologacao-":"xml-evidencia-teste-")+id+(tipo==="pacote"?".json":".xml");a.click();URL.revokeObjectURL(url);
  }catch(e){toast.error((e as {message?:string})?.message??"Falha ao baixar.");}
 }
 if(q.isPending)return <p>Carregando homologação fiscal…</p>;
 if(q.isError)return <p role="alert">Não foi possível carregar as solicitações. <button onClick={()=>void q.refetch()}>Tentar novamente</button></p>;
 return <section className="rounded-xl border bg-white p-4 md:p-5 space-y-5">
  <header><h2 className="text-lg font-bold">Homologação fiscal — controle de testes</h2><p className="text-sm text-gray-600">Preparação local e evidências de testes feitos fora do ERP. Não há conexão com emissor ou SEFAZ. O pacote JSON interno não é um XML fiscal nem uma requisição pronta para uma API.</p></header>
  <form className="grid gap-3 md:grid-cols-2" onSubmit={e=>{e.preventDefault();void salvar(true);}}>
   <label className="text-sm font-medium">Composição revisada<select required className={field} value={comp} onChange={e=>setComp(e.target.value)}><option value="">Selecione</option>{[...comps].sort((a,b)=>b.created_at.localeCompare(a.created_at)).map(c=><option key={c.id} value={c.id}>{venda(c.rascunho_id)} · {brl(c.total_comercial)} · {c.created_at.slice(0,16)}</option>)}</select></label>
   <label className="text-sm font-medium">Valor vNF revisado para o teste (R$)<input required type="number" min="0" step="0.01" className={field} value={valor} onChange={e=>setValor(e.target.value)}/><span className="text-xs text-gray-500">Informe o valor revisado pelo responsável fiscal. Não é calculado pelo ERP.</span></label>
   <label className="md:col-span-2 text-sm font-medium">Referência da revisão<input required maxLength={500} className={field} value={ref} onChange={e=>setRef(e.target.value)} placeholder="Ex.: conferência contábil do cenário de teste"/></label>
   <div><button className={btn} disabled={busy||!comp||!valor||!ref.trim()}>Preparar pacote de teste</button></div>
  </form>
  <div className="overflow-x-auto"><table className="w-full text-sm text-left"><thead><tr className="border-b"><th>Venda / data</th><th>vNF informado</th><th>Estado interno</th><th>Referência externa</th><th>Ações</th></tr></thead><tbody>{[...solicitacoes].sort((a,b)=>b.created_at.localeCompare(a.created_at)).map(s=><tr key={s.id} className="border-b"><td className="py-2">{venda(s.rascunho_id)} · {s.created_at.slice(0,10)}</td><td>{brl(s.total_fiscal_informado)}</td><td>{s.status}{s.pendencias.length>0&&<p className="text-amber-800">{s.pendencias.length} pendência(s)</p>}</td><td>{s.referencia_externa??"—"}</td><td className="space-x-2"><button className="underline" onClick={()=>select(s.id)}>Abrir</button><button className="underline" onClick={()=>void baixar(s.id,"pacote")}>JSON interno</button></td></tr>)}</tbody></table>{!solicitacoes.length&&<p className="text-sm text-gray-500 py-3">Sem solicitações de teste.</p>}</div>
  {s&&<article className="space-y-3 rounded-lg border p-3">
   <h3 className="font-semibold">{venda(s.rascunho_id)} · {s.status}</h3><p className="text-sm">Referência: {s.referencia}</p>
   {s.pendencias.length>0&&<ul className="text-sm text-amber-800 list-disc ml-5">{s.pendencias.map((p,i)=><li key={i}>{p}</li>)}</ul>}
   {s.chave_teste&&<p className="text-sm break-all">Chave de teste informada: {s.chave_teste} · protocolo {s.protocolo_teste}. A autenticidade e a situação atual não foram consultadas.</p>}
   {etapas(s.status).length>0&&<form className="grid gap-3 md:grid-cols-2" onSubmit={e=>{e.preventDefault();void salvar(false);}}>
    <label className="text-sm font-medium">Registrar evidência / etapa<select required className={field} value={etapa} onChange={e=>{setEtapa(e.target.value);setXml("");setArquivo("");}}><option value="">Selecione</option>{etapas(s.status).map(t=><option key={t}>{t}</option>)}</select></label>
    {etapa==="Envio externo informado"&&<label className="text-sm font-medium">Identificador externo não secreto<input required maxLength={160} className={field} value={externa} onChange={e=>setExterna(e.target.value)}/></label>}
    {etapa==="Rejeição informada"&&<label className="text-sm font-medium">Código de rejeição informado<input required maxLength={3} pattern="[0-9]{3}" className={field} value={codigo} onChange={e=>setCodigo(e.target.value)}/></label>}
    {etapa==="XML de autorização de teste"&&<label className="text-sm font-medium">XML processado exclusivamente de homologação<input type="file" accept=".xml,application/xml,text/xml" className={field} key={arquivo?"selected":"empty"} disabled={busy||reading} onChange={e=>void ler(e.target.files?.[0])}/><span className="text-xs">{arquivo||"Até 2 MB"}</span></label>}
    <label className="text-sm font-medium">Referência / motivo informado<input required maxLength={500} className={field} value={evidencia} onChange={e=>setEvidencia(e.target.value)}/></label>
    <div><button className={btn} disabled={busy||reading||!etapa||!evidencia.trim()||(etapa==="Envio externo informado"&&!externa.trim())||(etapa==="Rejeição informada"&&!/^\d{3}$/.test(codigo))||(etapa==="XML de autorização de teste"&&!xml)}>Registrar etapa interna</button></div>
    {etapa==="Resultado incerto"&&<p className="md:col-span-2 text-sm text-amber-800">Não reenvie enquanto a situação externa estiver indefinida. Consulte o integrador antes de registrar o retorno.</p>}
   </form>}
   <h4 className="font-semibold text-sm">Histórico</h4>{history.isError?<p role="alert">Erro ao consultar histórico.</p>:history.isPending?<p>Carregando…</p>:<div className="space-y-2">{[...(history.data??[])].sort((a,b)=>b.created_at.localeCompare(a.created_at)).map(e=><div className="border-b pb-2 text-sm" key={e.id}><b>{e.status}</b> · {e.created_at.slice(0,16)}{e.codigo_informado&&" · Código "+e.codigo_informado}<p>{e.referencia}</p>{e.status==="Autorização de teste informada"&&<button className="underline" onClick={()=>void baixar(e.id,"xml")}>Baixar XML de evidência</button>}</div>)}</div>}
  </article>}
 </section>;
}
