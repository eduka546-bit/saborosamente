import {useState} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {supabase} from "@/integrations/supabase/client";
import {brl} from "@/lib/financeiro-real";
import {toast} from "sonner";

type Pre={id:string;rascunho_id:string;data_referencia:string;pendencias:string[];created_at:string};
type Draft={id:string;pedido_id:string;modelo:string};
type Item={item_id:string;descricao:string|null;produto_id:string|null;quantidade:number;preco_unitario:number;bruto:number;frete:number;desconto:number;outros:number;total_comercial:number};
type Composicao={id:string;prevalidacao_id:string;rascunho_id:string;bruto:number;frete:number;desconto:number;outros:number;total_comercial:number;troco:number;pagamentos:{meio:string;valor:number}[];itens:Item[];referencia:string;created_at:string};
type Memoria={id:string;item_id:string;tributo:string;metodo:string;base:number|null;aliquota:number|null;valor:number|null;referencia:string;created_at:string};
type PreDetalhe={fotografia:{venda?:{total?:number;entrega?:number;desconto?:number;cashback?:number;desconto_indicacao?:number;pagamento?:string}};itens_revisados:{item:{id:string;descricao:string;quantidade:number;preco_unitario:number}}[]};
const field="w-full rounded-lg border border-gray-300 bg-white p-2 text-sm";
const btn="rounded-lg bg-[#086e45] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";
const meios=["Dinheiro","Pix","Cartão crédito","Cartão débito","Vale-alimentação","Transferência","A prazo","Crédito da loja","Outro"];
const tributos=["ICMS","ICMS-ST","FCP","IPI","PIS","COFINS","IBS estadual","IBS municipal","CBS","IS"];
const moneyInput=(s:string)=>/^\d+(\.\d{1,2})?$/.test(s)&&Number.isFinite(Number(s));
const cents=(s:string|number)=>Math.round(Number(s)*100);
async function all<T>(table:string,columns:string):Promise<T[]>{
 const rows:T[]=[];
 for(let offset=0;;offset+=500){const {data,error}=await supabase.from(table).select(columns).order("id").range(offset,offset+499);if(error)throw error;rows.push(...(data??[]) as T[]);if((data??[]).length<500)return rows;}
}
export function ErpComposicaoFiscal(){
 const qc=useQueryClient();
 const [pre,setPre]=useState(""),[frete,setFrete]=useState(""),[desconto,setDesconto]=useState(""),[outros,setOutros]=useState(""),[troco,setTroco]=useState(""),[referencia,setReferencia]=useState(""),[confirmado,setConfirmado]=useState(false),[pagamentos,setPagamentos]=useState<{meio:string;valor:string}[]>([{meio:"Pix",valor:""}]),[comp,setComp]=useState(""),[item,setItem]=useState(""),[tributo,setTributo]=useState("ICMS"),[metodo,setMetodo]=useState("Base × alíquota"),[base,setBase]=useState(""),[aliquota,setAliquota]=useState(""),[valor,setValor]=useState(""),[fonte,setFonte]=useState(""),[busy,setBusy]=useState(false);
 const q=useQuery({queryKey:["erp-composicoes"],queryFn:async()=>{
  const [pres,drafts,comps]=await Promise.all([all<Pre>("erp_prevalidacoes_emissao","id,rascunho_id,data_referencia,pendencias,created_at"),all<Draft>("erp_rascunhos_emissao","id,pedido_id,modelo"),all<Omit<Composicao,"itens"|"pagamentos">>("erp_composicoes_fiscais","id,prevalidacao_id,rascunho_id,bruto,frete,desconto,outros,total_comercial,troco,referencia,created_at")]);
  return {pres,drafts,comps};
 }});
 const {pres=[],drafts=[],comps=[]}=q.data??{};
 const venda=(id:string)=>{const d=drafts.find(d=>d.id===id);return d?"Venda #"+d.pedido_id.slice(-6)+" · "+d.modelo:id;};
 const detalhe=useQuery({queryKey:["erp-composicao-pre",pre],enabled:!!pre,queryFn:async()=>{const {data,error}=await supabase.from("erp_prevalidacoes_emissao").select("fotografia,itens_revisados").eq("id",pre).single();if(error)throw error;return data as PreDetalhe;}});
 const detail=useQuery({queryKey:["erp-composicao-detalhe",comp],enabled:!!comp,queryFn:async()=>{const {data,error}=await supabase.from("erp_composicoes_fiscais").select("*").eq("id",comp).single();if(error)throw error;return data as Composicao;}});
 const mem=useQuery({queryKey:["erp-composicao-memorias",comp],enabled:!!comp,queryFn:async()=>{
  const result:Memoria[]=[];
  for(let i=0;;i+=500){const {data,error}=await supabase.from("erp_memorias_tributarias").select("id,item_id,tributo,metodo,base,aliquota,valor,referencia,created_at").eq("composicao_id",comp).order("id").range(i,i+499);if(error)throw error;result.push(...(data??[]) as Memoria[]);if((data??[]).length<500)return result;}
 }});
 const bruto=(detalhe.data?.itens_revisados??[]).reduce((s,i)=>s+cents(Number(i.item.quantidade)*Number(i.item.preco_unitario)),0);
 const order=detalhe.data?.fotografia.venda;
 const valoresValidos=[frete,desconto,outros,troco].every(moneyInput);
 const total=bruto+cents(frete||0)+cents(outros||0)-cents(desconto||0);
 const pago=pagamentos.reduce((s,p)=>s+cents(p.valor||0),0)-cents(troco||0);
 const valid=!!pre&&!!detalhe.data&&valoresValidos&&total===cents(order?.total??NaN)&&pago===total&&pagamentos.every(p=>moneyInput(p.valor)&&Number(p.valor)>0)&&!!referencia.trim()&&confirmado;
 const registros=[...(mem.data??[])].sort((a,b)=>b.created_at.localeCompare(a.created_at));
 const latest=registros.filter((r,i,a)=>a.findIndex(v=>v.item_id===r.item_id&&v.tributo===r.tributo)===i);
 const resetTax=()=>{setItem("");setBase("");setAliquota("");setValor("");setFonte("");};
 async function save(tipo:"composicao"|"tributo"){
  if(busy)return;setBusy(true);
  try{
   const result=tipo==="composicao"?await supabase.rpc("erp_compor_venda_fiscal",{p_prevalidacao:pre,p_frete:Number(frete),p_desconto:Number(desconto),p_outros:Number(outros),p_troco:Number(troco),p_pagamentos:pagamentos.map(p=>({...p,valor:Number(p.valor)})),p_referencia:referencia}):await supabase.rpc("erp_registrar_memoria_tributaria",{p_composicao:comp,p_item:item,p_tributo:tributo,p_metodo:metodo,p_base:metodo==="Base × alíquota"?Number(base):null,p_aliquota:metodo==="Base × alíquota"?Number(aliquota):null,p_valor:metodo==="Valor informado"?Number(valor):null,p_referencia:fonte});
   if(result.error)throw result.error;await Promise.all([qc.invalidateQueries({queryKey:["erp-composicoes"]}),qc.invalidateQueries({queryKey:["erp-composicao-memorias"]})]);
   if(tipo==="composicao"){setComp(String(result.data));setPre("");setFrete("");setDesconto("");setOutros("");setTroco("");setReferencia("");setConfirmado(false);setPagamentos([{meio:"Pix",valor:""}]);resetTax();}else{setBase("");setAliquota("");setValor("");setFonte("");}
   toast.success("Memória interna registrada. Nenhuma nota ou movimento financeiro criado.");
  }catch(e){toast.error((e as {message?:string})?.message??"Não foi possível registrar.");}finally{setBusy(false);}
 }
 if(q.isPending)return <p>Carregando composições…</p>;
 if(q.isError)return <p role="alert">Não foi possível carregar as composições. <button onClick={()=>void q.refetch()}>Tentar novamente</button></p>;
 return <section className="rounded-xl border bg-white p-4 md:p-5 space-y-5">
  <header><h2 className="text-lg font-bold">Composição comercial e memória tributária</h2><p className="text-sm text-gray-600">Conferência interna por venda, sem valor fiscal. Registre valores revisados, não presuma descontos, cashback ou tratamento tributário. Nenhum valor é enviado à SEFAZ ou ao caixa.</p></header>
  <form className="space-y-3" onSubmit={e=>{e.preventDefault();void save("composicao");}}>
   <label className="block text-sm font-medium">Pré-validação do rascunho<select className={field} required value={pre} onChange={e=>{setPre(e.target.value);setConfirmado(false);}}><option value="">Selecione</option>{[...pres].sort((a,b)=>b.created_at.localeCompare(a.created_at)).map(p=><option key={p.id} value={p.id}>{venda(p.rascunho_id)} · {p.data_referencia} · {p.pendencias.length} pendência(s)</option>)}</select></label>
   {detalhe.isError&&<p role="alert">Erro ao carregar o rascunho.</p>}
   {order&&<div className="rounded-lg border p-3 text-sm"><b>Total registrado: {brl(Number(order.total))}</b><p>Itens brutos: {brl(bruto/100)} · Entrega registrada: {order.entrega==null?"Não informada":brl(Number(order.entrega))} · Desconto registrado: {order.desconto==null?"Não informado":brl(Number(order.desconto))}</p><p>Cashback: {order.cashback==null?"Não informado":brl(Number(order.cashback))} · Desconto indicação: {order.desconto_indicacao==null?"Não informado":brl(Number(order.desconto_indicacao))} · Pagamento registrado: {order.pagamento??"Não informado"}</p></div>}
   <div className="grid gap-3 md:grid-cols-4">{([{name:"Frete revisado",v:frete,set:setFrete},{name:"Desconto revisado",v:desconto,set:setDesconto},{name:"Outros acréscimos comerciais",v:outros,set:setOutros},{name:"Troco em dinheiro",v:troco,set:setTroco}]).map(f=><label className="text-sm font-medium" key={f.name}>{f.name}<input required className={field} type="number" min="0" step="0.01" value={f.v} onChange={e=>{f.set(e.target.value);setConfirmado(false);}} placeholder="0,00"/></label>)}</div>
   <h3 className="font-semibold">Pagamentos declarados</h3><p className="text-xs text-gray-500">Inclua cada forma de pagamento ou obrigação a prazo. Não comprova recebimento bancário. Se o total for zero, deixe sem pagamentos.</p>
   {pagamentos.map((p,i)=><div className="grid grid-cols-[1fr_1fr_auto] gap-2" key={i}><select aria-label="Forma de pagamento" className={field} value={p.meio} onChange={e=>{setPagamentos(a=>a.map((v,n)=>n===i?{...v,meio:e.target.value}:v));setConfirmado(false);}}>{meios.map(m=><option key={m}>{m}</option>)}</select><input aria-label="Valor do pagamento" type="number" min="0.01" step="0.01" required className={field} value={p.valor} onChange={e=>{setPagamentos(a=>a.map((v,n)=>n===i?{...v,valor:e.target.value}:v));setConfirmado(false);}}/><button type="button" className="underline text-sm" onClick={()=>{setPagamentos(a=>a.filter((_,n)=>n!==i));setConfirmado(false);}}>Remover</button></div>)}
   <button type="button" disabled={pagamentos.length>=30} className="underline text-sm" onClick={()=>{setPagamentos(a=>[...a,{meio:"Pix",valor:""}]);setConfirmado(false);}}>Adicionar pagamento</button>
   <div className="grid gap-2 md:grid-cols-3">{[{k:"Total comercial",v:total},{k:"Pagamento líquido de troco",v:pago},{k:"Diferença para o pedido",v:total-cents(order?.total??NaN)}].map(m=><div className="rounded-lg border p-3" key={m.k}><p className="text-xs text-gray-500">{m.k}</p><b>{Number.isFinite(m.v)?brl(m.v/100):"—"}</b></div>)}</div>
   <label className="block text-sm font-medium">Origem dos valores e critério para cashback/descontos<input className={field} required maxLength={500} value={referencia} onChange={e=>{setReferencia(e.target.value);setConfirmado(false);}}/></label>
   <label className="flex gap-2 text-sm"><input type="checkbox" checked={confirmado} onChange={e=>setConfirmado(e.target.checked)}/>Confirmo os valores e o rateio proporcional pelo valor bruto dos itens, com ajustes de centavos. Não é cálculo do total oficial da NF.</label>
   <button className={btn} disabled={busy||!valid}>Registrar composição</button>
  </form>
  <div className="border-t pt-4 space-y-3"><h3 className="font-semibold">Composições e memória por item</h3>
   <label className="block text-sm">Composição registrada<select className={field} value={comp} onChange={e=>{setComp(e.target.value);resetTax();}}><option value="">Selecione</option>{[...comps].sort((a,b)=>b.created_at.localeCompare(a.created_at)).map(c=><option key={c.id} value={c.id}>{venda(c.rascunho_id)} · {brl(c.total_comercial)} · {c.created_at.slice(0,16)}</option>)}</select></label>
   {detail.isError&&<p role="alert">Erro ao carregar composição.</p>}
   {detail.data&&<><div className="overflow-x-auto"><table className="w-full text-sm text-left"><thead><tr className="border-b"><th>Item</th><th>Bruto</th><th>Frete</th><th>Desconto</th><th>Outros</th><th>Comercial</th></tr></thead><tbody>{detail.data.itens.map(i=><tr className="border-b" key={i.item_id}><td>{i.descricao??"#"+i.item_id.slice(-6)} · {i.quantidade} un.</td>{[i.bruto,i.frete,i.desconto,i.outros,i.total_comercial].map((v,n)=><td key={n}>{brl(v)}</td>)}</tr>)}</tbody></table></div>
   <p className="text-sm">Pagamentos: {detail.data.pagamentos.map(p=>p.meio+" "+brl(p.valor)).join(" · ")||"Sem pagamento"} · Troco: {brl(detail.data.troco)}</p><p className="text-xs text-gray-500">Referência: {detail.data.referencia}</p>
   <form className="grid gap-3 md:grid-cols-2" onSubmit={e=>{e.preventDefault();void save("tributo");}}>
    <label className="text-sm font-medium">Item<select required className={field} value={item} onChange={e=>setItem(e.target.value)}><option value="">Selecione</option>{detail.data.itens.map(i=><option key={i.item_id} value={i.item_id}>{i.descricao??"#"+i.item_id.slice(-6)} · {brl(i.total_comercial)}</option>)}</select></label>
    <label className="text-sm font-medium">Tributo<select className={field} value={tributo} onChange={e=>setTributo(e.target.value)}>{tributos.map(t=><option key={t}>{t}</option>)}</select></label>
    <label className="text-sm font-medium">Método informado<select className={field} value={metodo} onChange={e=>setMetodo(e.target.value)}><option>Base × alíquota</option><option>Valor informado</option><option>Não aplicável informado</option></select></label>
    {metodo==="Base × alíquota"&&<><label className="text-sm font-medium">Base informada (R$)<input className={field} type="number" required min="0" step="0.01" value={base} onChange={e=>setBase(e.target.value)}/></label><label className="text-sm font-medium">Alíquota informada (%)<input className={field} type="number" required min="0" step="0.000001" value={aliquota} onChange={e=>setAliquota(e.target.value)}/></label></>}
    {metodo==="Valor informado"&&<label className="text-sm font-medium">Valor informado (R$)<input className={field} required type="number" min="0" step="0.01" value={valor} onChange={e=>setValor(e.target.value)}/></label>}
    <label className="text-sm font-medium">Fonte / revisão contábil<input className={field} required value={fonte} onChange={e=>setFonte(e.target.value)} maxLength={500}/></label>
    <p className="md:col-span-2 text-xs text-gray-500">Cálculo aritmético apenas quando base e alíquota forem informadas. Não define incidência, benefício, ST ou enquadramento. Os tributos não são somados ao total comercial automaticamente.</p>
    <div><button className={btn} disabled={busy||!item||!fonte.trim()||(metodo==="Base × alíquota"&&(!base||!aliquota))||(metodo==="Valor informado"&&!valor)}>Registrar memória</button></div>
   </form>
   {mem.isError&&<p role="alert">Não foi possível carregar a memória tributária.</p>}
   {mem.isPending?<p>Carregando memória…</p>:<><p className="text-sm font-medium">{latest.length} combinação(ões) item/tributo revisadas · Ausências não significam valor zero.</p><div className="overflow-x-auto"><table className="w-full text-sm text-left"><thead><tr className="border-b"><th>Item / tributo</th><th>Método</th><th>Base</th><th>Alíquota</th><th>Valor</th><th>Referência</th><th>Histórico</th></tr></thead><tbody>{registros.map(r=><tr key={r.id} className="border-b"><td>#{r.item_id.slice(-6)} · {r.tributo}</td><td>{r.metodo}</td><td>{r.base===null?"—":brl(r.base)}</td><td>{r.aliquota===null?"—":r.aliquota+"%"}</td><td>{r.valor===null?"—":brl(r.valor)}</td><td>{r.referencia}</td><td>{latest.some(v=>v.id===r.id)?"Última revisão":"Anterior"}</td></tr>)}</tbody></table></div></>}
   </>}
  </div>
 </section>;
}
