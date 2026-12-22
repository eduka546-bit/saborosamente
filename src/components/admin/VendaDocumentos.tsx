import { useState } from "react";
import { useQuery,useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { printReceipt } from "@/components/thermal-receipt";
import { brl } from "@/lib/financeiro-real";
import { normalizarDocumento, documentoFormatoValido } from "@/lib/erp-fiscal";
import { toast } from "sonner";

type Item={nome:string;quantidade:number;preco_unitario:number;observacao?:string|null};
type Venda={id:string;nome_cliente:string;telefone_cliente?:string;created_at:string;status:string;metodo_entrega?:string;metodo_pagamento?:string;endereco_rua?:string;endereco_numero?:string;endereco_bairro?:string;endereco_cidade?:string;endereco_cep?:string;observacao?:string;valor_total:number;taxa_entrega:number;desconto_aplicado:number;cupom_codigo?:string;troco?:string;itens:Item[]};
const primary="rounded-lg bg-[#086e45] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";
const secondary="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium disabled:opacity-50";
export function VendaDocumentos({id,onClose}:{id:string;onClose:()=>void}){
 const [modelo,setModelo]=useState("65"),[doc,setDoc]=useState(""),[busy,setBusy]=useState(false);
 const qc=useQueryClient();
 const venda=useQuery({queryKey:["erp-venda-documentos",id],queryFn:async()=>{
   const {data:o,error}=await supabase.from("pedidos").select("id,nome_cliente,cliente_nome,telefone_cliente,created_at,status,metodo_entrega,metodo_pagamento,endereco_rua,endereco_numero,endereco_bairro,endereco_cidade,endereco_cep,observacao,valor_total,total,taxa_entrega,desconto_aplicado,cupom_codigo,troco").eq("id",id).single();
   if(error)throw error;
   const {data:rows,error:ie}=await supabase.from("pedido_itens").select("nome_item,quantidade,preco_unitario,observacao,produtos(nome)").eq("pedido_id",id).order("id");
   if(ie)throw ie;
   const raw=o as Record<string,unknown>;
   const itens=(rows??[]).map((r:any)=>({nome:r.nome_item||r.produtos?.nome||"Item sem descrição cadastrada",quantidade:Number(r.quantidade),preco_unitario:Number(r.preco_unitario),observacao:r.observacao}));
   return {...raw,nome_cliente:String(raw.nome_cliente??raw.cliente_nome??"Consumidor"),valor_total:Number(raw.valor_total??raw.total??NaN),taxa_entrega:Number(raw.taxa_entrega??0),desconto_aplicado:Number(raw.desconto_aplicado??0),itens} as Venda;
 }});
 const draft=useQuery({queryKey:["erp-rascunho-por-venda",id],queryFn:async()=>{
   const {data,error}=await supabase.from("erp_rascunhos_emissao").select("id,modelo,created_at,destinatario_documento").eq("pedido_id",id).maybeSingle();
   if(error)throw error;return data;
 }});
 const externo=useQuery({queryKey:["erp-documento-externo-venda",id],queryFn:async()=>{
  const {data,error}=await supabase.from("erp_conferencias_fiscais").select("id,documento_id,status_xml").eq("pedido_id",id).is("revogado_em",null).maybeSingle();
  if(error)throw error;
  if(!data)return null;
  const {data:events,error:ee}=await supabase.from("erp_eventos_fiscais").select("tipo").eq("documento_id",data.documento_id).is("revogado_em",null);
  if(ee)throw ee;
  return {...data,cancelamento:(events??[]).some((e:{tipo:string})=>e.tipo==="Cancelamento"),devolucoes:(events??[]).filter((e:{tipo:string})=>e.tipo==="Devolução").length};
 }});
 const v=venda.data;
 const can=!!v&&v.status==="entregue"&&v.itens.length>0&&Number.isFinite(v.valor_total)&&v.valor_total>=0&&v.itens.every(i=>i.quantidade>0&&Number.isFinite(i.preco_unitario)&&i.preco_unitario>=0);
 async function prepare(){
   if(!can||busy||draft.isError||externo.isPending||externo.isError||externo.data)return;
   const cpf=normalizarDocumento(doc);
   if(cpf&&!documentoFormatoValido(cpf)){toast.error("Informe CPF ou CNPJ com a formato correto.");return;}
   setBusy(true);
   try{const {error}=await supabase.rpc("erp_preparar_emissao",{p_pedido:id,p_modelo:modelo,p_destinatario_documento:cpf||null});if(error)throw error;
   await Promise.all([qc.invalidateQueries({queryKey:["erp-rascunho-por-venda",id]}),qc.invalidateQueries({queryKey:["erp-fiscal-rascunhos"]})]);toast.success("Rascunho interno criado. Nenhum documento foi transmitido à SEFAZ.");}
   catch(e){toast.error((e as {message?:string})?.message??"Falha ao preparar.");}finally{setBusy(false);}
 }
 return <section className="rounded-xl border bg-white p-4 md:p-5 space-y-4">
   <header className="flex flex-wrap justify-between gap-3"><div><h2 className="font-bold text-gray-900">Documentos da venda #{id.slice(-6).toUpperCase()}</h2><p className="text-xs text-gray-500">Comprovante comercial e preparação fiscal são documentos diferentes.</p></div><button className={secondary} onClick={onClose}>Fechar</button></header>
   {venda.isPending?<p>Carregando venda…</p>:venda.isError?<p role="alert" className="text-red-700">Não foi possível carregar os itens da venda.</p>:v&&<>
   <div className="grid gap-3 md:grid-cols-3"><div><p className="text-xs text-gray-500">Cliente</p><b>{v.nome_cliente}</b></div><div><p className="text-xs text-gray-500">Valor da venda</p><b>{brl(v.valor_total)}</b></div><div><p className="text-xs text-gray-500">Status do pedido</p><b>{v.status}</b></div></div>
   <div className="overflow-x-auto"><table className="w-full text-sm text-left"><thead><tr className="border-b"><th className="p-2">Item</th><th>Qtd.</th><th>Unitário</th></tr></thead><tbody>{v.itens.map((i,n)=><tr key={n} className="border-b"><td className="p-2">{i.nome} {i.observacao&&<span className="text-xs text-gray-500">{i.observacao}</span>}</td><td>{i.quantidade}</td><td>{brl(i.preco_unitario)}</td></tr>)}</tbody></table></div>
   {!can&&<p role="alert" className="text-sm text-amber-700">Somente vendas entregues com itens e valores válidos podem gerar comprovante ou rascunho fiscal.</p>}
   <div className="grid gap-4 md:grid-cols-2">
   <div className="border rounded-lg p-3 space-y-2"><h3 className="font-semibold">Comprovante de venda</h3><p className="text-xs text-gray-500">Impressão na térmica ou PDF pelo navegador. Não possui valor fiscal e não comprova liquidação bancária.</p><button className={primary} disabled={!can} onClick={()=>printReceipt({...v,comprovante_venda:true})}>Imprimir / salvar PDF</button></div>
   <div className="border rounded-lg p-3 space-y-2"><h3 className="font-semibold">Preparação para emissão fiscal</h3><p className="text-xs text-gray-500">Nenhuma NF é autorizada ou emitida aqui. O rascunho requer revisão tributária e integração com emissor fiscal.</p>
   {externo.isPending?<p>Consultando documento externo…</p>:externo.isError?<p role="alert">Conferência fiscal indisponível.</p>:externo.data?<p className="text-sm text-green-800">Venda vinculada a XML externo conferido internamente. {externo.data.cancelamento&&<strong className="text-red-700">Há evidência externa de cancelamento. </strong>}{externo.data.devolucoes>0&&<strong>Há {externo.data.devolucoes} vínculo(s) de devolução. </strong>}Consulte Financeiro › Fiscal › Conferência fiscal. Situação atual na SEFAZ não consultada.</p>:draft.isPending?<p className="text-sm">Consultando rascunho…</p>:draft.isError?<p className="text-sm text-red-700">Módulo fiscal indisponível.</p>:draft.data?<div className="text-sm"><b>Rascunho modelo {draft.data.modelo}</b><p className="text-amber-700">Não transmitido à SEFAZ.</p><p className="text-xs text-gray-500">Identificador interno: {String(draft.data.id).slice(0,8)}</p></div>:<>
   <label className="block text-xs font-semibold">Modelo<select className="block w-full rounded-lg border p-2 text-sm" value={modelo} onChange={e=>setModelo(e.target.value)}><option value="65">65 — NFC-e (consumidor)</option><option value="55">55 — NF-e</option></select></label>
   <label className="block text-xs font-semibold">CPF/CNPJ do destinatário (se informado)<input className="block w-full rounded-lg border p-2 text-sm" maxLength={18} value={doc} onChange={e=>setDoc(e.target.value)}/></label>
   <button type="button" className={secondary} disabled={!can||busy} onClick={()=>void prepare()}>Criar rascunho de {modelo==="65"?"NFC-e":"NF-e"}</button></>}
   </div></div></>}
 </section>;
}
