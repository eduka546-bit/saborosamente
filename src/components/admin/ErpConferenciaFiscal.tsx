import {useState} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {supabase} from "@/integrations/supabase/client";
import {brl,hoje} from "@/lib/financeiro-real";
import {toast} from "sonner";

type Doc={id:string;direcao:string;modelo:string;numero:string;serie:string;data_emissao:string;emitente_documento:string;destinatario_documento:string|null;valor_total:number;origem:string};
type Empresa={id:string;cnpj:string;razao_social:string};
type Conferencia={id:string;documento_id:string;emitente_id:string;pedido_id:string|null;status_xml:string;referencia:string;created_at:string;revogado_em:string|null;motivo_revogacao:string|null};
type Pedido={id:string;nome_cliente:string|null;cliente_nome:string|null;valor_total:number|null;total:number|null;created_at:string};
const input="w-full rounded-lg border border-gray-300 bg-white p-2 text-sm";
const btn="rounded-lg bg-[#086e45] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";
async function all<T>(table:string,columns:string):Promise<T[]>{
 const result:T[]=[];
 for(let offset=0;;offset+=500){
  const {data,error}=await supabase.from(table).select(columns).order("id").range(offset,offset+499);
  if(error)throw error;
  result.push(...(data??[]) as T[]);
  if((data??[]).length<500)return result;
 }
}
export function ErpConferenciaFiscal(){
 const qc=useQueryClient();
 const [mes,setMes]=useState(hoje().slice(0,7)),[doc,setDoc]=useState(""),[empresa,setEmpresa]=useState(""),[pedido,setPedido]=useState(""),[ref,setRef]=useState(""),[busy,setBusy]=useState(false),[rev,setRev]=useState(""),[motivo,setMotivo]=useState("");
 const q=useQuery({queryKey:["erp-conferencias-fiscais"],queryFn:async()=>{
  const [docs,empresas,conferencias]=await Promise.all([
   all<Doc>("erp_documentos_fiscais","id,direcao,modelo,numero,serie,data_emissao,emitente_documento,destinatario_documento,valor_total,origem"),
   all<Empresa>("erp_emitentes","id,cnpj,razao_social"),
   all<Conferencia>("erp_conferencias_fiscais","id,documento_id,emitente_id,pedido_id,status_xml,referencia,created_at,revogado_em,motivo_revogacao")]);
  return {docs,empresas,conferencias};
 }});
 const {docs=[],empresas=[],conferencias=[]}=q.data??{};
 const selected=docs.find(d=>d.id===doc);
 const active=conferencias.filter(c=>!c.revogado_em);
 const vendas=useQuery({queryKey:["erp-conferencia-vendas",mes,selected?.valor_total],enabled:!!selected&&selected.direcao==="Saída"&&!!mes,queryFn:async()=>{
  const [y,m]=mes.split("-").map(Number);
  const start=new Date(Date.UTC(y,m-1,1,3)).toISOString(),end=new Date(Date.UTC(y,m,1,3)).toISOString();
  const out:Pedido[]=[];
  for(let offset=0;;offset+=500){
   const {data,error}=await supabase.from("pedidos").select("id,nome_cliente,cliente_nome,valor_total,total,created_at").eq("status","entregue").gte("created_at",start).lt("created_at",end).order("id").range(offset,offset+499);
   if(error)throw error;
   out.push(...(data??[]) as Pedido[]);
   if((data??[]).length<500)return out.filter(v=>Number(v.valor_total??v.total)===Number(selected?.valor_total));
  }
 }});
 async function action(revogar:boolean){
  if(busy)return;
  setBusy(true);
  try{
   const {error}=revogar?await supabase.rpc("erp_revogar_conferencia_fiscal",{p_id:rev,p_motivo:motivo}):await supabase.rpc("erp_conferir_documento_fiscal",{p_documento:doc,p_emitente:empresa,p_pedido:pedido||null,p_referencia:ref});
   if(error)throw error;
   await Promise.all([qc.invalidateQueries({queryKey:["erp-conferencias-fiscais"]}),qc.invalidateQueries({queryKey:["erp-documento-externo-venda"]})]);
   setDoc("");setEmpresa("");setPedido("");setRef("");setRev("");setMotivo("");
   toast.success(revogar?"Conferência desfeita internamente. A NF não foi cancelada.":"Conferência interna registrada.");
  }catch(e){toast.error((e as {message?:string})?.message??"Falha na conferência.");}finally{setBusy(false);}
 }
 if(q.isPending)return <p>Carregando conferência fiscal…</p>;
 if(q.isError)return <div role="alert">Não foi possível carregar a conferência fiscal. <button onClick={()=>void q.refetch()}>Tentar novamente</button></div>;
 return <section className="space-y-4 rounded-xl border bg-white p-4 md:p-5">
  <header><h2 className="font-bold text-lg">Conferência de XML e vendas</h2><p className="text-sm text-gray-600">Confira documentos externos por CNPJ. A validação verifica a estrutura e os dados informados no XML, não a assinatura digital, cancelamentos ou a situação atual na SEFAZ. Não movimenta caixa nem estoque.</p></header>
  <form className="grid gap-3 md:grid-cols-2" onSubmit={e=>{e.preventDefault();void action(false);}}>
   <label className="text-sm font-medium">Documento XML pendente<select required className={input} value={doc} onChange={e=>{setDoc(e.target.value);setEmpresa("");setPedido("");}}>
    <option value="">Selecione</option>{docs.filter(d=>d.origem==="XML"&&!active.some(c=>c.documento_id===d.id)).sort((a,b)=>b.data_emissao.localeCompare(a.data_emissao)).map(d=><option key={d.id} value={d.id}>{d.direcao} · NF {d.numero}/{d.serie} · {d.data_emissao} · {brl(d.valor_total)}</option>)}
   </select></label>
   <label className="text-sm font-medium">CNPJ da empresa<select required className={input} value={empresa} onChange={e=>setEmpresa(e.target.value)}><option value="">Selecione</option>{empresas.filter(e=>selected&&(selected.direcao==="Saída"?selected.emitente_documento:selected.destinatario_documento)===e.cnpj).map(e=><option key={e.id} value={e.id}>{e.razao_social} · {e.cnpj}</option>)}</select></label>
   {selected?.direcao==="Saída"&&<>
    <label className="text-sm font-medium">Mês da venda<input className={input} type="month" required value={mes} onChange={e=>{setMes(e.target.value);setPedido("");}}/></label>
    <label className="text-sm font-medium">Venda entregue com mesmo total<select className={input} value={pedido} onChange={e=>setPedido(e.target.value)} disabled={vendas.isPending||vendas.isError}><option value="">Conferir sem vincular venda</option>{(vendas.data??[]).filter(v=>!active.some(c=>c.pedido_id===v.id)).map(v=><option value={v.id} key={v.id}>#{v.id.slice(-6)} · {v.nome_cliente??v.cliente_nome??"Cliente"} · {brl(Number(v.valor_total??v.total))}</option>)}</select>{vendas.isError&&<span role="alert" className="text-red-700">Erro ao buscar vendas.</span>}<span className="block text-xs text-gray-500">Confirme se a venda é realmente a mesma; igualdade de valor não prova identidade.</span></label>
   </>}
   <label className="text-sm font-medium md:col-span-2">Referência da conferência<input className={input} required maxLength={500} value={ref} onChange={e=>setRef(e.target.value)} placeholder="Ex.: arquivo recebido do fornecedor ou número do cupom externo"/></label>
   <div><button className={btn} disabled={busy||!doc||!empresa||!ref.trim()}>Conferir XML{pedido?" e vincular venda":""}</button></div>
  </form>
  {!empresas.length&&<p className="text-sm text-amber-700">Cadastre o CNPJ em Config. fiscal para iniciar.</p>}
  <h3 className="font-semibold">Histórico de conferências</h3>
  <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b"><th>Nota / venda</th><th>Empresa</th><th>Conferência</th><th>Referência</th><th>Ação</th></tr></thead><tbody>{[...conferencias].sort((a,b)=>b.created_at.localeCompare(a.created_at)).map(c=>{
   const d=docs.find(v=>v.id===c.documento_id);
   return <tr className="border-b align-top" key={c.id}><td className="py-2">{d?d.direcao+" "+d.numero+"/"+d.serie:"Documento"}<br/>{c.pedido_id?"Venda #"+c.pedido_id.slice(-6):"Sem venda"}</td><td>{empresas.find(e=>e.id===c.emitente_id)?.cnpj}</td><td>{c.revogado_em?"Desfeita":"Conferida internamente"}<br/>Status informado no XML: {c.status_xml}</td><td>{c.referencia}{c.motivo_revogacao&&<p>Revisão: {c.motivo_revogacao}</p>}</td><td>{!c.revogado_em&&<button className="underline text-sm" disabled={busy} onClick={()=>{setRev(c.id);setMotivo("");}}>Desfazer</button>}</td></tr>;
  })}</tbody></table>{!conferencias.length&&<p className="py-3 text-sm text-gray-500">Nenhuma conferência registrada.</p>}</div>
  {rev&&<form onSubmit={e=>{e.preventDefault();void action(true);}} className="rounded-lg border p-3 space-y-2"><label className="block text-sm">Motivo para desfazer (não cancela a NF)<input required className={input} maxLength={500} value={motivo} onChange={e=>setMotivo(e.target.value)}/></label><div className="flex gap-3"><button className={btn} disabled={busy||!motivo.trim()}>Confirmar revisão</button><button type="button" disabled={busy} onClick={()=>setRev("")}>Voltar</button></div></form>}
 </section>;
}
