import {ErpRetificacoes} from "@/components/admin/ErpRetificacoes";
import {ErpHomologacao} from "@/components/admin/ErpHomologacao";
import {ErpComposicaoFiscal} from "@/components/admin/ErpComposicaoFiscal";
import {ErpEmissor} from "@/components/admin/ErpEmissor";
import {ErpEventosFiscais} from "@/components/admin/ErpEventosFiscais";
import {ErpConferenciaFiscal} from "@/components/admin/ErpConferenciaFiscal";
import {ErpAdquirentes} from "@/components/admin/ErpAdquirentes";
import {categoriasFinanceiras} from "@/lib/erp-dre";
import { ErpEstornos } from "@/components/admin/ErpEstornos";
import { ErpInventario } from "@/components/admin/ErpInventario";
import { ErpPermissoes } from "@/components/admin/ErpPermissoes";
import { ErpOrcamento } from "@/components/admin/ErpOrcamento";
import { ErpPessoal } from "@/components/admin/ErpPessoal";
import { ErpGestaoCustos } from "@/components/admin/ErpGestaoCustos";
import { ErpProjecao } from "@/components/admin/ErpProjecao";
import { ErpFechamento } from "@/components/admin/ErpFechamento";
import { ErpEstoqueCmv } from "@/components/admin/ErpEstoqueCmv";
import { ErpCustos } from "@/components/admin/ErpCustos";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState, type FormEvent, type ReactNode } from "react";
import { supabase } from "@/integrations/supabase/client";
import { AdminHeader } from "@/components/admin-header";
import { brl, hoje, resumo, saldoConta, taxaSimulada, type Conta, type Movimento, type Taxa } from "@/lib/financeiro-real";
import { toast } from "sonner";
import { ErpFiscal } from "@/components/admin/ErpFiscal";
import { ErpRecorrencias } from "@/components/admin/ErpRecorrencias";
import { ErpCadastroFiscal } from "@/components/admin/ErpCadastroFiscal";
import { ErpRecebiveis } from "@/components/admin/ErpRecebiveis";
import { ErpConciliacao } from "@/components/admin/ErpConciliacao";

export const Route = createFileRoute("/admin/financeiro/")({component: Financeiro,ssr:false});

const field="w-full min-h-10 rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm";
const primary="rounded-lg bg-[#086e45] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50";
const secondary="rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm font-medium";
const panel="rounded-xl border border-gray-200 bg-white p-4 md:p-5";
const categories=categoriasFinanceiras;
const tabs=["Visão geral","Lançamentos","Recebíveis","Estornos","Retificações","Contas","Conciliação","Adquirentes","Taxas","Fornecedores","Fiscal","Conferência fiscal","Eventos fiscais","Emissor fiscal","Composição fiscal","Homologação fiscal","Compras e custos","Produção e estoque","Entradas de estoque","Inventário","CMV e DRE","Fechamento","Projeção","Rateios","Patrimônio","Pessoal","Permissões","Orçamento","Rentabilidade","Recorrências","Config. fiscal"] as const;
type Tab=typeof tabs[number];
const grupos:{nome:string;abas:Tab[]}[]=[
 {nome:"Financeiro",abas:["Visão geral","Lançamentos","Recebíveis","Estornos","Retificações","Contas","Conciliação","Adquirentes","Taxas","Recorrências","Projeção"]},
 {nome:"Compras e produção",abas:["Fornecedores","Compras e custos","Entradas de estoque","Inventário","Produção e estoque","Rateios"]},
 {nome:"Gestão",abas:["CMV e DRE","Rentabilidade","Orçamento","Fechamento"]},
 {nome:"Fiscal",abas:["Fiscal","Conferência fiscal","Eventos fiscais","Emissor fiscal","Composição fiscal","Homologação fiscal","Config. fiscal"]},
 {nome:"Estrutura",abas:["Patrimônio","Pessoal","Permissões"]}
];
type Draft=Omit<Movimento,"id"|"valor"> & {valor:string};
const blank=():Draft=>({descricao:"",tipo:"Despesa",categoria:"Ingredientes e insumos",natureza:"Variável",centro:"Cozinha",valor:"",competencia:hoje(),vencimento:hoje(),liquidacao:null,status:"Pendente",conta_id:null,destino_id:null,documento:null,observacao:null});
function Field({label,children}:{label:string;children:ReactNode}){return <label className="block space-y-1"><span className="text-xs font-semibold text-gray-600">{label}</span>{children}</label>}
function Opts({items}:{items:readonly string[]}){return <>{items.map(s=><option key={s}>{s}</option>)}</>}
function Metric({label,value,detail}:{label:string;value:string;detail?:string}){return <div className={panel}><p className="text-xs font-medium text-gray-500">{label}</p><p className="mt-2 text-xl font-bold text-gray-900">{value}</p>{detail&&<p className="mt-1 text-xs text-gray-500">{detail}</p>}</div>}
async function all<T>(table:string,columns="*"):Promise<T[]>{
  const out:T[]=[];
  for(let offset=0;;offset+=500){
    const {data,error}=await supabase.from(table).select(columns).order("id").range(offset,offset+499);
    if(error)throw error;
    out.push(...(data??[]) as T[]);
    if((data??[]).length<500)return out;
  }
}
function Financeiro(){
  const qc=useQueryClient();
  const [tab,setTab]=useState<Tab>("Visão geral");
  const [month,setMonth]=useState(hoje().slice(0,7));
  const [search,setSearch]=useState("");
  const [filter,setFilter]=useState("Todos");
  const [draft,setDraft]=useState<Draft|null>(null);
  const [editId,setEditId]=useState<string|null>(null);
  const [busy,setBusy]=useState(false);
  const [account,setAccount]=useState({nome:"",tipo:"Banco",saldo_inicial:"0",data_saldo:hoje()});
  const [rate,setRate]=useState({operadora:"",modalidade:"Débito",parcelas:"1",percentual:"",tarifa_fixa:"0",dias_repasse:"0",vigencia:hoje()});
  const [sim,setSim]=useState("100");
  const [rateId,setRateId]=useState("");
  const q=useQuery({queryKey:["financeiro-real"],queryFn:async()=>{
    const [contas,movs,taxas,vinculados]=await Promise.all([all<Conta>("financeiro_contas"),all<Movimento>("financeiro_movimentos"),all<Taxa>("financeiro_taxas"),all<{movimento_id:string;taxa_movimento_id:string|null}>("erp_recebiveis_vendas","movimento_id,taxa_movimento_id")]);
    return {contas,movs,taxas,vinculados};
  },refetchOnWindowFocus:true});
  const sales=useQuery({queryKey:["financeiro-real-vendas",month],queryFn:async()=>{
    const start=new Date(month+"-01T00:00:00-03:00");
    const [y,m]=month.split("-").map(Number);
    const end=new Date(Date.UTC(y,m,1,3));
    let count=0,total=0;
    for(let offset=0;;offset+=500){
      const {data,error}=await supabase.from("pedidos").select("id,valor_total,total").eq("status","entregue").gte("created_at",start.toISOString()).lt("created_at",end.toISOString()).order("id").range(offset,offset+499);
      if(error)throw error;
      for(const x of data??[]){total+=Math.round(Number(x.valor_total??x.total??0)*100);count++;}
      if((data??[]).length<500)return {total:total/100,count};
    }
  },enabled:!!month});
  const {contas=[],movs=[],taxas=[],vinculados=[]}=q.data??{};
  const totals=resumo(movs,month+"-01",month+"-31",hoje());
  const balances=contas.map(c=>({...c,saldo:saldoConta(c,movs)}));
  const pending=movs.filter(m=>m.status==="Pendente").sort((a,b)=>a.vencimento.localeCompare(b.vencimento));
  const matching=movs.filter(m=>m.competencia.startsWith(month)&&(filter==="Todos"||m.status===filter)&&[m.descricao,m.categoria,m.centro,m.documento].join(" ").toLowerCase().includes(search.toLowerCase())).sort((a,b)=>b.competencia.localeCompare(a.competencia));
  const selectedRate=taxas.find(t=>t.id===rateId && t.ativo);
  const set=(key:keyof Draft,value:Draft[keyof Draft])=>setDraft(d=>d?{...d,[key]:value}:d);
  const start=()=>{setEditId(null);setDraft(blank());setTab("Lançamentos");};
  const edit=(m:Movimento)=>{if(vinculados.some(v=>v.movimento_id===m.id||v.taxa_movimento_id===m.id)){setTab("Recebíveis");toast.info("Gerencie este lançamento pela aba Recebíveis.");return;}setEditId(m.id);setDraft({descricao:m.descricao,tipo:m.tipo,categoria:m.categoria,natureza:m.natureza,centro:m.centro,valor:String(m.valor),competencia:m.competencia,vencimento:m.vencimento,liquidacao:m.liquidacao,status:m.status,conta_id:m.conta_id,destino_id:m.destino_id,documento:m.documento,observacao:m.observacao});setTab("Lançamentos");};
  async function save(action:()=>Promise<void>){
    if(busy)return;setBusy(true);
    try{await action();await qc.invalidateQueries({queryKey:["financeiro-real"]});toast.success("Informação salva.");}
    catch(e){toast.error(e instanceof Error?e.message:String((e as {message?:string})?.message??"Falha ao salvar."));}
    finally{setBusy(false);}
  }
  function saveMove(e:FormEvent){e.preventDefault();if(!draft)return;
    void save(async()=>{const payload={...draft,valor:Number(draft.valor),liquidacao:draft.status==="Liquidado"?draft.liquidacao:null,destino_id:draft.tipo==="Transferência"?draft.destino_id:null};
      const result=editId?await supabase.from("financeiro_movimentos").update(payload).eq("id",editId).select("id").single():await supabase.from("financeiro_movimentos").insert(payload).select("id").single();
      if(result.error)throw result.error;setDraft(null);setEditId(null);
    });
  }
  function exportCSV(){
    const cell=(v:unknown)=>{let s=String(v??"");if(/^[=+\-@\t\r]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';};
    const rows=[["Descrição","Tipo","Categoria","Centro","Natureza","Valor","Competência","Vencimento","Liquidação","Status","Conta","Destino","Documento"],...matching.map(m=>[m.descricao,m.tipo,m.categoria,m.centro,m.natureza,Number(m.valor).toFixed(2).replace(".",","),m.competencia,m.vencimento,m.liquidacao,m.status,contas.find(c=>c.id===m.conta_id)?.nome,contas.find(c=>c.id===m.destino_id)?.nome,m.documento])];
    const url=URL.createObjectURL(new Blob(["\ufeff"+rows.map(r=>r.map(cell).join(";")).join("\r\n")],{type:"text/csv;charset=utf-8"}));const a=document.createElement("a");a.href=url;a.download="financeiro-"+month+".csv";a.click();URL.revokeObjectURL(url);
  }
  return <><AdminHeader/><main className="mx-auto max-w-[1450px] space-y-5 p-4 md:p-7">
    <header className="flex flex-wrap items-center justify-between gap-4"><div><h1 className="text-2xl font-bold text-[#075636]">Financeiro</h1><p className="text-sm text-gray-500">Controle de caixa, despesas e recebimentos da SaborosaMente.</p></div><div className="flex flex-wrap gap-2"><Link to="/admin/custos" className={secondary}>Custos e simulações</Link><Link to="/admin/financeiro/transacoes" className={secondary}>Pedidos</Link><button className={primary} onClick={start}>+ Novo lançamento</button></div></header>
    <nav aria-label="Módulos do ERP" className="rounded-xl border border-gray-200 bg-white p-3 space-y-3">
      <div className="flex gap-2 overflow-x-auto pb-1">{grupos.map(g=><button key={g.nome} aria-current={g.abas.includes(tab)?"page":undefined} onClick={()=>{if(!g.abas.includes(tab))setTab(g.abas[0]);}} className={"shrink-0 rounded-lg px-3 py-2 text-sm font-semibold "+(g.abas.includes(tab)?"bg-[#086e45] text-white":"bg-gray-100 text-gray-700 hover:bg-gray-200")}>{g.nome}</button>)}</div>
      <div className="flex flex-wrap gap-1 border-t pt-2">{(grupos.find(g=>g.abas.includes(tab))?.abas??grupos[0].abas).map(t=><button key={t} aria-current={tab===t?"page":undefined} onClick={()=>setTab(t)} className={"rounded-md px-3 py-2 text-sm font-medium "+(tab===t?"bg-green-50 text-[#086e45] ring-1 ring-green-200":"text-gray-600 hover:bg-gray-50")}>{t}</button>)}</div>
    </nav>
    {(tab==="Visão geral"||tab==="Lançamentos")&&<div className="flex items-center gap-3"><label htmlFor="fin-month" className="text-sm font-medium">Competência / período</label><input id="fin-month" type="month" value={month} onChange={e=>{if(e.target.value)setMonth(e.target.value)}} className={field+" max-w-44"}/></div>}
    {tab==="Homologação fiscal"?<ErpHomologacao/>:tab==="Composição fiscal"?<ErpComposicaoFiscal/>:tab==="Emissor fiscal"?<ErpEmissor/>:tab==="Eventos fiscais"?<ErpEventosFiscais/>:tab==="Conferência fiscal"?<ErpConferenciaFiscal/>:tab==="Config. fiscal"?<ErpCadastroFiscal/>:tab==="Recorrências"?<ErpRecorrencias/>:(tab==="Fiscal"||tab==="Fornecedores")?<ErpFiscal view={tab}/>:q.isPending?<p className={panel}>Carregando financeiro…</p>:q.isError?<div role="alert" className={panel+" text-red-700"}><p>Não foi possível carregar os dados financeiros. Confira a permissão e a migração.</p><button className={secondary} onClick={()=>void q.refetch()}>Tentar novamente</button></div>:<>
    {(tab==="Compras e custos"||tab==="Produção e estoque")&&<ErpCustos key={tab} view={tab}/>}
    {(tab==="Entradas de estoque"||tab==="CMV e DRE")&&<ErpEstoqueCmv key={tab} view={tab} movs={movs}/>}
    {tab==="Fechamento"&&<ErpFechamento/>}
    {tab==="Projeção"&&<ErpProjecao contas={contas} movs={movs}/>}
    {(tab==="Rateios"||tab==="Patrimônio"||tab==="Rentabilidade")&&<ErpGestaoCustos key={tab} view={tab} movs={movs}/>}
    {tab==="Pessoal"&&<ErpPessoal movs={movs}/>}
    {tab==="Orçamento"&&<ErpOrcamento movs={movs}/>}
    {tab==="Permissões"&&<ErpPermissoes/>}
    {tab==="Retificações"&&<ErpRetificacoes contas={contas} movs={movs}/>}
    {tab==="Estornos"&&<ErpEstornos contas={contas} movs={movs}/>}
    {tab==="Inventário"&&<ErpInventario/>}
    {tab==="Recebíveis"&&<ErpRecebiveis contas={contas} movs={movs}/>}
    {tab==="Conciliação"&&<ErpConciliacao contas={contas} movs={movs}/>}
    {tab==="Adquirentes"&&<ErpAdquirentes contas={contas} movs={movs}/>}
    {tab==="Visão geral"&&<>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Metric label="Saldo registrado nas contas" value={contas.length?brl(balances.reduce((s,c)=>s+c.saldo,0)):"Não cadastrado"} detail="Saldo inicial + movimentos liquidados"/>
      <Metric label="Recebido no mês" value={brl(totals.recebido)}/><Metric label="Pago no mês" value={brl(totals.pago)}/><Metric label="Fluxo líquido do mês" value={brl(totals.recebido-totals.pago)}/>
      <Metric label="A receber (todos os períodos)" value={brl(totals.receber)}/><Metric label="A pagar (todos os períodos)" value={brl(totals.pagar)}/><Metric label="Despesas vencidas" value={brl(totals.vencido)}/><Metric label="Pedidos entregues no mês" value={sales.isError?"Indisponível":sales.data?brl(sales.data.total):"Carregando"} detail="Referência de vendas; não significa recebimento bancário"/>
      </div>
      <div className="grid gap-4 lg:grid-cols-2"><section className={panel}><h2 className="mb-3 font-bold">Resultado por competência — lançamentos registrados</h2><div className="space-y-3 text-sm">{[["Receitas",totals.receitaCompetencia],["Despesas fixas",totals.fixo],["Despesas variáveis",totals.variavel],["Outras despesas",totals.despesaCompetencia-totals.fixo-totals.variavel],["Resultado dos registros",totals.receitaCompetencia-totals.despesaCompetencia]].map(([k,v])=><div key={k} className="flex justify-between border-b pb-2"><span>{k}</span><strong>{brl(Number(v))}</strong></div>)}</div><p className="mt-3 text-xs text-gray-500">Não é DRE completa: depende da inclusão de todos os recebimentos, custos e despesas reais. Transferências não são receita nem despesa.</p></section>
      <section className={panel}><h2 className="mb-3 font-bold">Próximos vencimentos e atrasos</h2>{pending.length===0?<p className="text-sm text-gray-500">Nenhum lançamento pendente registrado.</p>:pending.slice(0,8).map(m=><button key={m.id} onClick={()=>edit(m)} className="flex w-full items-center justify-between gap-3 border-b py-3 text-left text-sm"><div><strong>{m.descricao}</strong><p className={m.vencimento<hoje()?"text-red-600":"text-gray-500"}>{m.vencimento} · {m.tipo}</p></div><strong>{brl(Number(m.valor))}</strong></button>)}</section></div>
    </>}
    {tab==="Lançamentos"&&<>
      {draft&&<form className={panel+" space-y-4"} onSubmit={saveMove}><h2 className="font-bold">{editId?"Editar lançamento":"Novo lançamento"}</h2><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <Field label="Tipo"><select className={field} value={draft.tipo} onChange={e=>setDraft(d=>d?{...d,tipo:e.target.value,categoria:e.target.value==="Receita"?"Vendas":e.target.value==="Transferência"?"Ajustes identificados":"Ingredientes e insumos",natureza:e.target.value==="Transferência"?"Não operacional":"Variável"}:d)}><Opts items={["Receita","Despesa","Transferência"]}/></select></Field>
      <Field label="Descrição"><input className={field} required value={draft.descricao} onChange={e=>set("descricao",e.target.value)}/></Field>
      <Field label="Valor (R$)"><input className={field} required type="number" min=".01" step=".01" value={draft.valor} onChange={e=>set("valor",e.target.value)}/></Field>
      <Field label="Categoria"><select className={field} value={draft.categoria} onChange={e=>set("categoria",e.target.value)}><Opts items={categories}/></select></Field>
      <Field label="Natureza"><select className={field} value={draft.natureza} onChange={e=>set("natureza",e.target.value)}><Opts items={["Fixa","Variável","Não operacional"]}/></select></Field>
      <Field label="Centro de custo"><select className={field} value={draft.centro} onChange={e=>set("centro",e.target.value)}><Opts items={["Loja","Cozinha","Administrativo","Compartilhado"]}/></select></Field>
      <Field label="Competência"><input className={field} required type="date" value={draft.competencia} onChange={e=>set("competencia",e.target.value)}/></Field>
      <Field label="Vencimento"><input className={field} required type="date" value={draft.vencimento} onChange={e=>set("vencimento",e.target.value)}/></Field>
      <Field label={draft.tipo==="Transferência"?"Conta de origem":"Conta"}><select className={field} required={draft.tipo==="Transferência"||draft.status==="Liquidado"} value={draft.conta_id??""} onChange={e=>set("conta_id",e.target.value||null)}><option value="">Selecione</option>{contas.filter(c=>c.ativo||c.id===draft.conta_id).map(c=><option key={c.id} value={c.id}>{c.nome}</option>)}</select></Field>
      {draft.tipo==="Transferência"&&<Field label="Conta de destino"><select required className={field} value={draft.destino_id??""} onChange={e=>set("destino_id",e.target.value||null)}><option value="">Selecione</option>{contas.filter(c=>c.id!==draft.conta_id&&(c.ativo||c.id===draft.destino_id)).map(c=><option key={c.id} value={c.id}>{c.nome}</option>)}</select></Field>}
      <Field label="Status"><select className={field} value={draft.status} onChange={e=>set("status",e.target.value)}><Opts items={["Pendente","Liquidado","Cancelado"]}/></select></Field>
      {draft.status==="Liquidado"&&<Field label="Data efetiva de pagamento/recebimento"><input className={field} type="date" required max={hoje()} value={draft.liquidacao??""} onChange={e=>set("liquidacao",e.target.value||null)}/></Field>}
      <Field label="Documento / referência"><input className={field} value={draft.documento??""} onChange={e=>set("documento",e.target.value)}/></Field>
      <Field label="Observação"><input className={field} value={draft.observacao??""} onChange={e=>set("observacao",e.target.value)}/></Field></div><div className="flex gap-2"><button disabled={busy} className={primary}>Salvar lançamento</button><button type="button" className={secondary} onClick={()=>setDraft(null)}>Cancelar edição</button></div></form>}
      <section className={panel}><div className="mb-4 flex flex-wrap items-center gap-2"><input className={field+" max-w-xs"} placeholder="Buscar descrição, categoria…" value={search} onChange={e=>setSearch(e.target.value)}/><select className={field+" max-w-40"} value={filter} onChange={e=>setFilter(e.target.value)}><Opts items={["Todos","Pendente","Liquidado","Cancelado"]}/></select><button className={secondary} onClick={exportCSV}>Exportar CSV</button></div><div className="overflow-x-auto"><table className="w-full whitespace-nowrap text-left text-sm"><thead className="border-b bg-gray-50 text-gray-600"><tr>{["Descrição","Tipo / categoria","Competência","Vencimento","Status","Valor",""].map((s,i)=><th key={i} className="p-3">{s}</th>)}</tr></thead><tbody>{matching.map(m=><tr key={m.id} className="border-b"><td className="p-3 font-medium">{m.descricao}<p className="text-xs text-gray-500">{m.centro}</p></td><td className="p-3">{m.tipo} · {m.categoria}</td><td className="p-3">{m.competencia}</td><td className="p-3">{m.vencimento}</td><td className="p-3">{m.status==="Pendente"&&m.vencimento<hoje()?"Vencido":m.status}</td><td className="p-3 font-semibold">{brl(Number(m.valor))}</td><td className="p-3"><button className={secondary} onClick={()=>edit(m)}>Editar</button></td></tr>)}</tbody></table>{!matching.length&&<p className="py-8 text-center text-sm text-gray-500">Nenhum lançamento encontrado no período.</p>}</div></section>
    </>}
    {tab==="Contas"&&<><form className={panel+" space-y-3"} onSubmit={e=>{e.preventDefault();void save(async()=>{const {error}=await supabase.from("financeiro_contas").insert({...account,saldo_inicial:Number(account.saldo_inicial)});if(error)throw error;setAccount({nome:"",tipo:"Banco",saldo_inicial:"0",data_saldo:hoje()});});}}><h2 className="font-bold">Cadastrar conta</h2><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><Field label="Nome da conta"><input required className={field} value={account.nome} onChange={e=>setAccount({...account,nome:e.target.value})}/></Field><Field label="Tipo"><select className={field} value={account.tipo} onChange={e=>setAccount({...account,tipo:e.target.value})}><Opts items={["Banco","Caixa","Carteira digital","Aplicação","Outro"]}/></select></Field><Field label="Saldo inicial (R$)"><input required className={field} type="number" step=".01" value={account.saldo_inicial} onChange={e=>setAccount({...account,saldo_inicial:e.target.value})}/></Field><Field label="Data do saldo inicial"><input required className={field} type="date" max={hoje()} value={account.data_saldo} onChange={e=>setAccount({...account,data_saldo:e.target.value})}/></Field></div><p className="text-xs text-gray-500">Informe o saldo no começo do dia escolhido. Não são solicitadas credenciais bancárias.</p><button disabled={busy} className={primary}>Cadastrar conta</button></form><div className="grid gap-3 md:grid-cols-3">{balances.map(c=><section className={panel} key={c.id}><p className="text-xs text-gray-500">{c.tipo} · {c.ativo?"Ativa":"Inativa"}</p><h3 className="font-bold">{c.nome}</h3><p className="my-3 text-xl font-bold">{brl(c.saldo)}</p><p className="text-xs text-gray-500">Inicial {brl(Number(c.saldo_inicial))} em {c.data_saldo}</p><button disabled={busy} className={secondary+" mt-3"} onClick={()=>void save(async()=>{const {error}=await supabase.from("financeiro_contas").update({ativo:!c.ativo}).eq("id",c.id).select("id").single();if(error)throw error;})}>{c.ativo?"Inativar":"Reativar"}</button></section>)}</div>{!contas.length&&<p className={panel}>Nenhuma conta cadastrada.</p>}</>}
    {tab==="Taxas"&&<><form className={panel+" space-y-3"} onSubmit={e=>{e.preventDefault();void save(async()=>{const {error}=await supabase.from("financeiro_taxas").insert({...rate,parcelas:Number(rate.parcelas),percentual:Number(rate.percentual),tarifa_fixa:Number(rate.tarifa_fixa),dias_repasse:Number(rate.dias_repasse)});if(error)throw error;setRate({...rate,operadora:"",percentual:""});});}}><h2 className="font-bold">Cadastrar taxa da operadora</h2><div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"><Field label="Operadora / maquininha"><input required className={field} value={rate.operadora} onChange={e=>setRate({...rate,operadora:e.target.value})}/></Field><Field label="Modalidade"><select className={field} value={rate.modalidade} onChange={e=>setRate({...rate,modalidade:e.target.value})}><Opts items={["Pix","Débito","Crédito","Vale alimentação","Link","Outro"]}/></select></Field>{([["parcelas","Parcelas","1","1","48"],["percentual","Taxa (%)","0.0001","0","100"],["tarifa_fixa","Tarifa fixa (R$)","0.01","0",undefined],["dias_repasse","Prazo de repasse (dias)","1","0",undefined]] as const).map(([k,label,step,min,max])=><Field key={k} label={label}><input required type="number" className={field} step={step} min={min} max={max} value={rate[k]} onChange={e=>setRate({...rate,[k]:e.target.value})}/></Field>)}<Field label="Vigência"><input required className={field} type="date" value={rate.vigencia} onChange={e=>setRate({...rate,vigencia:e.target.value})}/></Field></div><button disabled={busy} className={primary}>Cadastrar taxa</button></form><section className={panel}><h2 className="mb-3 font-bold">Taxas cadastradas</h2><div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead className="border-b"><tr>{["Operadora","Modalidade","Parcelas","Taxa","Tarifa","Repasse","Vigência","Status"].map(x=><th className="p-2" key={x}>{x}</th>)}</tr></thead><tbody>{taxas.map(t=><tr key={t.id} className="border-b"><td className="p-2">{t.operadora}</td><td>{t.modalidade}</td><td>{t.parcelas}</td><td>{t.percentual}%</td><td>{brl(Number(t.tarifa_fixa))}</td><td>{t.dias_repasse} dias</td><td>{t.vigencia}</td><td><button className={secondary} disabled={busy} onClick={()=>void save(async()=>{const {error}=await supabase.from("financeiro_taxas").update({ativo:!t.ativo}).eq("id",t.id).select("id").single();if(error)throw error;})}>{t.ativo?"Inativar":"Reativar"}</button></td></tr>)}</tbody></table>{!taxas.length&&<p className="mt-3 text-gray-500 text-sm">Nenhuma taxa cadastrada.</p>}</div></section><section className={panel}><h2 className="mb-3 font-bold">Simular valor líquido de uma venda</h2><div className="grid gap-3 sm:grid-cols-2"><Field label="Valor bruto (R$)"><input className={field} type="number" min="0" step=".01" value={sim} onChange={e=>setSim(e.target.value)}/></Field><Field label="Taxa"><select className={field} value={rateId} onChange={e=>setRateId(e.target.value)}><option value="">Selecione</option>{taxas.filter(t=>t.ativo).map(t=><option key={t.id} value={t.id}>{t.operadora} · {t.modalidade} · {t.parcelas}x · {t.vigencia}</option>)}</select></Field></div>{selectedRate&&Number(sim)>=0&&<p className="mt-4 font-semibold">Taxa: {brl(taxaSimulada(Number(sim),selectedRate).custo)} · Líquido: {brl(taxaSimulada(Number(sim),selectedRate).liquido)}</p>}<p className="mt-2 text-xs text-gray-500">Simulação; não contabiliza taxas automaticamente. Registre o valor efetivamente cobrado no lançamento financeiro.</p></section></>}
    </>}
  </main></>;
}
