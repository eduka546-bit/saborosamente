import {useState} from "react";
import {useQuery,useQueryClient} from "@tanstack/react-query";
import {supabase} from "@/integrations/supabase/client";
import {brl,type Conta,type Movimento} from "@/lib/financeiro-real";
import {toast} from "sonner";
type Rec={id:string;pedido_id:string;parcela:number;valor_bruto:number;movimento_id:string;taxa_movimento_id:string|null};
type Rep={id:string;extrato_id:string;operadora:string;referencia:string;data:string;bruto:number;taxas:number;liquido:number;retificacao_id:string|null};
type RepItem={repasse_id:string;recebivel_id:string;retificacao_id:string|null};
type Ret={id:string;repasse_id:string|null;referencia:string;motivo:string;created_at:string};
type Foto={retificacao_id:string;recebivel_id:string;anterior_recebivel:{pedido_id:string;parcela:number};anterior_movimento:Movimento;anterior_taxa:Movimento|null};
const field="w-full rounded-lg border border-gray-300 bg-white p-2 text-sm";
const btn="rounded-lg bg-[#086e45] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";
async function all<T>(table:string,columns:string):Promise<T[]>{const out:T[]=[];for(let i=0;;i+=500){const {data,error}=await supabase.from(table).select(columns).order("id").range(i,i+499);if(error)throw error;out.push(...(data??[]) as T[]);if((data??[]).length<500)return out;}}
export function ErpRetificacoes({contas,movs}:{contas:Conta[];movs:Movimento[]}){
 const qc=useQueryClient();
 const [tipo,setTipo]=useState<"Parcela"|"Repasse">("Parcela"),[selected,setSelected]=useState(""),[ref,setRef]=useState(""),[motivo,setMotivo]=useState(""),[confirm,setConfirm]=useState(false),[busy,setBusy]=useState(false);
 const q=useQuery({queryKey:["erp-retificacoes"],queryFn:async()=>{
  const [rec,repasses,items,conc,estornos,ret,fotos]=await Promise.all([
   all<Rec>("erp_recebiveis_vendas","id,pedido_id,parcela,valor_bruto,movimento_id,taxa_movimento_id"),
   all<Rep>("erp_repasses_adquirentes","id,extrato_id,operadora,referencia,data,bruto,taxas,liquido,retificacao_id"),
   all<RepItem>("erp_repasse_itens","repasse_id,recebivel_id,retificacao_id"),
   all<{movimento_id:string;ativo:boolean}>("erp_conciliacoes","movimento_id,ativo"),
   all<{recebivel_id:string;retificacao_id:string|null}>("erp_estornos_recebiveis","recebivel_id,retificacao_id"),
   all<Ret>("erp_retificacoes_liquidacao","id,repasse_id,referencia,motivo,created_at"),
   all<Foto>("erp_retificacao_liquidacao_itens","retificacao_id,recebivel_id,anterior_recebivel,anterior_movimento,anterior_taxa")]);return {rec,repasses,items,conc,estornos,ret,fotos};
 }});
 const {rec=[],repasses=[],items=[],conc=[],estornos=[],ret=[],fotos=[]}=q.data??{};
 const map=new Map(movs.map(m=>[m.id,m]));
 const grupos=items.filter(i=>!i.retificacao_id);
 const elegiveis=rec.filter(r=>map.get(r.movimento_id)?.status==="Liquidado"&&!grupos.some(i=>i.recebivel_id===r.id));
 const escolhidos=tipo==="Parcela"?rec.filter(r=>r.id===selected):rec.filter(r=>grupos.some(i=>i.repasse_id===selected&&i.recebivel_id===r.id));
 const conciliados=escolhidos.some(r=>conc.some(c=>c.ativo&&(c.movimento_id===r.movimento_id||c.movimento_id===r.taxa_movimento_id)));
 const estornado=escolhidos.some(r=>estornos.some(e=>e.recebivel_id===r.id&&!e.retificacao_id));
 const bruto=escolhidos.reduce((s,r)=>s+Number(r.valor_bruto),0),taxas=escolhidos.reduce((s,r)=>s+Number(r.taxa_movimento_id?map.get(r.taxa_movimento_id)?.valor??0:0),0);
 async function save(){
  if(busy||!confirm||conciliados||estornado||!escolhidos.length)return;setBusy(true);
  try{
   const {error}=await supabase.rpc("erp_retificar_liquidacao",{p_recebivel:tipo==="Parcela"?selected:null,p_repasse:tipo==="Repasse"?selected:null,p_referencia:ref,p_motivo:motivo});
   if(error)throw error;
   await Promise.all([qc.invalidateQueries({queryKey:["erp-retificacoes"]}),qc.invalidateQueries({queryKey:["erp-estornos"]}),qc.invalidateQueries({queryKey:["erp-recebiveis"]}),qc.invalidateQueries({queryKey:["erp-conciliacao"]}),qc.invalidateQueries({queryKey:["financeiro-real"]})]);
   setSelected("");setRef("");setMotivo("");setConfirm(false);
   toast.success("Baixa retificada. Recebíveis voltaram a ficar pendentes; não houve transferência real.");
  }catch(e){toast.error((e as {message?:string})?.message??"Falha ao retificar.");}finally{setBusy(false);}
 }
 if(q.isPending)return <p>Carregando retificações…</p>;
 if(q.isError)return <p role="alert">Não foi possível carregar as retificações. <button onClick={()=>void q.refetch()}>Tentar novamente</button></p>;
 return <section className="rounded-xl border bg-white p-4 md:p-5 space-y-4">
  <header><h2 className="text-lg font-bold">Retificação de baixa financeira</h2><p className="text-sm text-gray-600">Use somente para corrigir baixa registrada por engano, conta/data incorreta ou taxa equivocada. Para uma devolução real ao cliente, utilize Estornos. Nenhuma operação bancária é executada.</p></header>
  <form className="space-y-3" onSubmit={e=>{e.preventDefault();void save();}}>
   <div className="grid gap-3 md:grid-cols-2"><label className="text-sm font-medium">Tipo<select className={field} value={tipo} onChange={e=>{setTipo(e.target.value as typeof tipo);setSelected("");setConfirm(false);}}><option>Parcela</option><option>Repasse</option></select></label>
   <label className="text-sm font-medium">{tipo==="Parcela"?"Parcela liquidada individualmente":"Repasse agrupado ativo"}<select required className={field} value={selected} onChange={e=>{setSelected(e.target.value);setConfirm(false);}}><option value="">Selecione</option>{tipo==="Parcela"?elegiveis.map(r=><option value={r.id} key={r.id}>Venda #{r.pedido_id.slice(-6)} · parcela {r.parcela} · {brl(r.valor_bruto)}</option>):repasses.filter(r=>!r.retificacao_id).map(r=><option value={r.id} key={r.id}>{r.operadora} · {r.referencia} · {r.data} · {brl(r.liquido)}</option>)}</select></label></div>
   {!!escolhidos.length&&<><div className="grid gap-3 sm:grid-cols-3">{[{l:"Bruto que volta a receber",v:bruto},{l:"Taxas que serão canceladas",v:taxas},{l:"Baixa líquida a retirar do registro",v:bruto-taxas}].map(x=><div key={x.l} className="rounded-lg border p-3"><p className="text-xs text-gray-500">{x.l}</p><b>{brl(x.v)}</b></div>)}</div><ul className="text-sm space-y-1">{escolhidos.map(r=><li key={r.id}>#{r.pedido_id.slice(-6)} · parcela {r.parcela} · {map.get(r.movimento_id)?.liquidacao??"—"} · {contas.find(c=>c.id===map.get(r.movimento_id)?.conta_id)?.nome??"Conta indisponível"}</li>)}</ul></>}
   {conciliados&&<p role="alert" className="text-sm text-red-700">Há conciliações ativas. Desfaça os vínculos na aba Conciliação antes de retificar.</p>}
   {estornado&&<p role="alert" className="text-sm text-red-700">Há estorno ou cancelamento registrado. A retificação automática não é permitida.</p>}
   <div className="grid gap-3 md:grid-cols-2"><label className="text-sm font-medium">Referência / comprovante da revisão<input required maxLength={300} className={field} value={ref} onChange={e=>{setRef(e.target.value);setConfirm(false);}}/></label><label className="text-sm font-medium">Motivo da baixa incorreta<input required maxLength={1000} className={field} value={motivo} onChange={e=>{setMotivo(e.target.value);setConfirm(false);}}/></label></div>
   <label className="flex gap-2 text-sm"><input type="checkbox" checked={confirm} onChange={e=>setConfirm(e.target.checked)}/>Confirmo que o lançamento estava incorreto. Estou corrigindo o registro, não devolvendo dinheiro ao cliente.</label>
   <button className={btn} disabled={busy||!confirm||!escolhidos.length||conciliados||estornado||ref.trim().length<3||motivo.trim().length<3}>Retificar baixa</button>
  </form>
  <h3 className="font-semibold">Histórico de retificações</h3>
  <div className="space-y-2">{[...ret].sort((a,b)=>b.created_at.localeCompare(a.created_at)).map(r=><article key={r.id} className="rounded-lg border p-3 text-sm"><b>{r.repasse_id?"Repasse agrupado":"Parcela individual"} · {r.created_at.slice(0,16)}</b><p>{r.referencia} — {r.motivo}</p><ul className="mt-2 space-y-1">{fotos.filter(f=>f.retificacao_id===r.id).map(f=><li key={f.recebivel_id}>#{f.anterior_recebivel.pedido_id.slice(-6)} · parcela {f.anterior_recebivel.parcela} · baixa anterior {brl(f.anterior_movimento.valor)} · taxa anterior {brl(f.anterior_taxa?.valor??0)} · {f.anterior_movimento.liquidacao}</li>)}</ul></article>)}{!ret.length&&<p className="text-sm text-gray-500">Nenhuma retificação registrada.</p>}</div>
 </section>;
}
