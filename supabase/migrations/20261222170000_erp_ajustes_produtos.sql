-- Physical counts of finished products. No fabricated production, sales,
-- transfers or financial entries. Both kitchen stock representations agree.
create table public.erp_ajustes_produtos_itens (
 id uuid primary key default gen_random_uuid(),
 ajuste_id uuid not null references public.erp_ajustes_inventario(id),
 inventario_item_id uuid not null unique references public.erp_inventario_itens(id),
 produto_id uuid not null,
 variante text not null check(variante in ('estoque_200g','estoque_300g','estoque_400g')),
 lote_id uuid references public.cozinha_lotes_producao(id),
 anterior integer not null,
 posterior integer not null check(posterior>=0),
 diferenca bigint generated always as (posterior::bigint-anterior::bigint) stored,
 ajuste_cozinha_id uuid unique references public.cozinha_ajustes_estoque_marmitas(id),
 consolidado_anterior integer,
 consolidado_posterior integer,
 check(anterior<>posterior),
 check((lote_id is null and ajuste_cozinha_id is null and consolidado_anterior is null and consolidado_posterior is null) or
 (lote_id is not null and ajuste_cozinha_id is not null and anterior>=0 and consolidado_anterior is not null and consolidado_posterior is not null and consolidado_anterior>=0 and consolidado_posterior>=0 and consolidado_posterior::bigint-consolidado_anterior::bigint=posterior::bigint-anterior::bigint))
);
alter table public.erp_ajustes_produtos_itens enable row level security;
revoke all on public.erp_ajustes_produtos_itens from public,anon,authenticated;
grant select on public.erp_ajustes_produtos_itens to authenticated;
create policy erp_ajuste_produto_admin on public.erp_ajustes_produtos_itens for select to authenticated using(public.has_role(auth.uid(),'admin'::public.app_role));
create trigger erp_audit after insert on public.erp_ajustes_produtos_itens for each row execute function financeiro_interno.registrar_alteracao();

-- xmin + ctid deliberately invalidate a count after any row rewrite, even if
-- the numeric balance comes back to the same value. Capture and validate only
-- while the relevant stock tables are locked against concurrent mutations.
create function financeiro_interno.versao_lote_inventario(p_id uuid) returns text
language sql stable set search_path='' as $$
 select l.xmin::text||':'||l.ctid::text||':'||coalesce(e.xmin::text||':'||e.ctid::text,'sem-consolidado')||':'||
 coalesce((select sum(t.quantidade) from public.cozinha_transferencia_lotes t where t.lote_id=l.id),0)::text
 from public.cozinha_lotes_producao l left join public.cozinha_estoque_marmitas e on e.produto_id=l.produto_id where l.id=p_id
$$;
create function financeiro_interno.versao_produto_inventario(p_id uuid) returns text
language sql stable set search_path='' as $$
 select p.xmin::text||':'||p.ctid::text from public.produtos p where p.id=p_id
$$;
create function financeiro_interno.lotes_inventariaveis() returns table(id uuid)
language sql stable set search_path='' as $$
 select l.id from public.cozinha_lotes_producao l
 where l.quantidade_disponivel>0 or
 (l.quantidade_disponivel=0 and l.data_validade >= (now() at time zone 'America/Sao_Paulo')::date and
 l.quantidade_inicial>coalesce((select sum(t.quantidade) from public.cozinha_transferencia_lotes t where t.lote_id=l.id),0))
$$;
revoke execute on function financeiro_interno.versao_lote_inventario(uuid),financeiro_interno.versao_produto_inventario(uuid),financeiro_interno.lotes_inventariaveis() from public,anon,authenticated;

create or replace function financeiro_interno.capturar_versao_inventario() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.erp_inventarios where id=new.inventario_id and escopo='Insumos cozinha') then
  select e.xmin::text||':'||coalesce(extract(epoch from e.updated_at)::text,'') into new.versao_origem
  from public.cozinha_estoque e where e.id=new.origem_id and e.quantidade_atual is not distinct from new.quantidade_sistema and e.unidade=new.unidade;
  if new.versao_origem is null then raise exception 'Origem do inventário mudou';end if;
 elsif exists(select 1 from public.erp_inventarios where id=new.inventario_id and escopo='Lotes cozinha') then
  new.versao_origem:=financeiro_interno.versao_lote_inventario(new.origem_id);
  if new.versao_origem is null then raise exception 'Lote removido desde a contagem';end if;
 elsif exists(select 1 from public.erp_inventarios where id=new.inventario_id and escopo='Loja') then
  new.versao_origem:=financeiro_interno.versao_produto_inventario(new.produto_id);
  if new.versao_origem is null then raise exception 'Produto removido desde a contagem';end if;
 end if;
 return new;
end $$;

create or replace function public.erp_previa_inventario(p_escopo text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare dados jsonb;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if p_escopo='Insumos cozinha' then
  select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'descricao',e.ingrediente,'unidade',e.unidade,'quantidade',e.quantidade_atual,'unidade_custo',case when e.unidade='g' then 'kg' else e.unidade end,'custo_ref',r.custo_medio,'referencia_ref',case when r.id is not null then 'Custo médio na entrada '||r.created_at::date::text else null end) order by e.ingrediente),'[]'::jsonb) into dados
  from public.cozinha_estoque e left join lateral(select x.id,x.custo_medio,x.created_at from public.erp_entradas_estoque x where x.estoque_id=e.id and x.estorno_id is null and x.unidade=e.unidade order by x.created_at desc,x.id desc limit 1) r on true;
 elsif p_escopo='Lotes cozinha' then
  select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'descricao',coalesce(pr.nome,l.produto_id::text)||' · '||coalesce(l.lote_codigo,l.id::text)||' · '||case when pr.tipo_produto='complemento' then '150g' else coalesce(l.tamanho,'')||'g' end,'unidade','un','quantidade',l.quantidade_disponivel,'versao_origem',financeiro_interno.versao_lote_inventario(l.id),'unidade_custo','un','custo_ref',case when c.id is not null then round((c.materiais+c.embalagens+c.outros)/c.quantidade_produzida,8) else null end,'referencia_ref',case when c.id is not null then 'Custo direto do lote' else null end) order by l.data_fabricacao,l.id),'[]'::jsonb) into dados
  from public.cozinha_lotes_producao l left join public.produtos pr on pr.id=l.produto_id left join public.erp_custos_lotes c on c.lote_id=l.id and c.retificacao_id is null where l.id in(select z.id from financeiro_interno.lotes_inventariaveis() z);
 elsif p_escopo='Loja' then
  select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'descricao',x.descricao,'unidade','un','quantidade',x.quantidade,'versao_origem',financeiro_interno.versao_produto_inventario(x.produto_id),'unidade_custo','un','custo_ref',r.custo,'referencia_ref',case when r.custo is not null then 'Custo direto histórico do lote '||r.lote||' (não comprova o estoque atual)' else null end) order by x.descricao,x.id),'[]'::jsonb) into dados
  from financeiro_interno.estoque_loja_inventario() x
  left join lateral(
   select round((c.materiais+c.embalagens+c.outros)/c.quantidade_produzida,8) custo, coalesce(l.lote_codigo,l.id::text) lote
   from public.erp_custos_lotes c join public.cozinha_lotes_producao l on l.id=c.lote_id
   where c.retificacao_id is null and l.produto_id=x.produto_id and financeiro_interno.peso_lote(l.tamanho)=x.peso_real and l.data_fabricacao<=(now() at time zone 'America/Sao_Paulo')::date
   order by l.data_fabricacao desc,l.id desc limit 1
  ) r on true;
 else raise exception 'Escopo inválido';end if;
 return dados;
end $$;

create or replace function public.erp_registrar_inventario(p_escopo text,p_itens jsonb,p_motivo text) returns uuid
language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare dt date:=(now() at time zone 'America/Sao_Paulo')::date; linha jsonb; esperado numeric; contagem numeric; custo numeric; v numeric; total numeric:=0; sem_custo integer:=0; total_escopo integer; id_origem uuid; desc_item text; un text; un_custo text; atual numeric; dados jsonb:='[]'::jsonb; novo uuid; produto uuid; variante text; versao text;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if p_escopo is null or p_escopo not in ('Insumos cozinha','Lotes cozinha','Loja') or coalesce(length(trim(p_motivo)),0)<3 or jsonb_typeof(p_itens) is distinct from 'array' or jsonb_array_length(p_itens) not between 1 and 1000 then raise exception 'Selecione itens e informe a referência da contagem';end if;
 if (select count(distinct x->>'id') from jsonb_array_elements(p_itens) x)<>jsonb_array_length(p_itens) then raise exception 'Itens duplicados';end if;
 -- Lock scope before checking physical figures; selected values must match the live record.
 if p_escopo='Insumos cozinha' then
  select count(*) into total_escopo from public.cozinha_estoque;
  perform 1 from public.cozinha_estoque where id in(select (x->>'id')::uuid from jsonb_array_elements(p_itens) x) order by id for update;
 elsif p_escopo='Lotes cozinha' then
  lock table public.cozinha_estoque_marmitas,public.cozinha_lotes_producao in share row exclusive mode;
  lock table public.cozinha_transferencia_lotes in share mode;
  select count(*) into total_escopo from financeiro_interno.lotes_inventariaveis();
 else
  -- Lock real product rows, not synthetic SKU identifiers; prevent concurrent changes to scope during capture.
  lock table public.produtos in share mode;
  select count(*) into total_escopo from financeiro_interno.estoque_loja_inventario();
 end if;
 perform pg_advisory_xact_lock(66121930);
 if financeiro_interno.periodo_fechado(dt) then raise exception 'Período fechado';end if;
 if exists(select 1 from public.erp_inventarios where data=dt and escopo=p_escopo and estornado_em is null and aplicado_em is null) then raise exception 'Já há inventário ativo deste escopo hoje; estorne antes de substituir';end if;
 for linha in select * from jsonb_array_elements(p_itens) loop
  id_origem:=(linha->>'id')::uuid; esperado:=(linha->>'quantidade_sistema')::numeric; contagem:=(linha->>'contagem')::numeric; custo:=(linha->>'custo')::numeric;
  if esperado is null or contagem is null or contagem<0 or contagem::text in ('NaN','Infinity','-Infinity') or contagem<>round(contagem,6) or (custo is not null and (custo<0 or custo::text in ('NaN','Infinity','-Infinity') or custo<>round(custo,8))) or coalesce(length(trim(linha->>'referencia')),0)<3 then raise exception 'Contagem, custo ou referência inválidos';end if;
  produto:=null;variante:=null;
  if p_escopo='Insumos cozinha' then
   select ingrediente,unidade,quantidade_atual into desc_item,un,atual from public.cozinha_estoque where id=id_origem;
  elsif p_escopo='Lotes cozinha' then
   select coalesce(pr.nome,l.produto_id::text)||' · '||coalesce(l.lote_codigo,l.id::text)||' · '||case when pr.tipo_produto='complemento' then '150g' else l.tamanho||'g' end,'un',l.quantidade_disponivel into desc_item,un,atual from public.cozinha_lotes_producao l left join public.produtos pr on pr.id=l.produto_id where l.id=id_origem and l.id in(select z.id from financeiro_interno.lotes_inventariaveis() z);
  else
   select x.descricao,'un',x.quantidade,x.produto_id,x.variante into desc_item,un,atual,produto,variante
   from financeiro_interno.estoque_loja_inventario() x where x.id=id_origem;
  end if;
  if not found or atual is distinct from esperado then raise exception 'Estoque mudou desde a prévia. Atualize a contagem';end if;
  if p_escopo<>'Insumos cozinha' then
   versao:=case when p_escopo='Lotes cozinha' then financeiro_interno.versao_lote_inventario(id_origem) else financeiro_interno.versao_produto_inventario(produto) end;
   if versao is null or linha->>'versao_origem' is distinct from versao then raise exception 'Estoque foi atualizado desde a prévia. Recarregue a contagem';end if;
   if contagem>100000 then raise exception 'Contagem física acima do limite de 100000 unidades';end if;
  end if;
  if un not in ('g','kg','L','un') or (un='un' and contagem<>trunc(contagem)) then raise exception 'Unidade ou quantidade inválida';end if;
  un_custo:=case when un='g' then 'kg' else un end;
  if custo is null then sem_custo:=sem_custo+1;v:=null;else v:=round(custo*case when un='g' then contagem/1000 else contagem end,2);total:=total+v;end if;
  dados:=dados||jsonb_build_array(jsonb_build_object('id',id_origem,'descricao',desc_item,'unidade',un,'unidade_custo',un_custo,'sistema',atual,'contada',contagem,'custo',custo,'valor',v,'referencia',trim(linha->>'referencia'),'produto_id',produto,'variante',variante));
 end loop;
 insert into public.erp_inventarios(data,escopo,registros_escopo,registros_contados,valor_confirmado,itens_sem_custo,motivo)
 values(dt,p_escopo,total_escopo,jsonb_array_length(dados),total,sem_custo,trim(p_motivo)) returning id into novo;
 for linha in select * from jsonb_array_elements(dados) loop
  insert into public.erp_inventario_itens(inventario_id,origem_id,descricao,unidade,unidade_custo,quantidade_sistema,quantidade_contada,custo_unitario,valor,referencia,produto_id,variante)
  values(novo,(linha->>'id')::uuid,linha->>'descricao',linha->>'unidade',linha->>'unidade_custo',(linha->>'sistema')::numeric,(linha->>'contada')::numeric,(linha->>'custo')::numeric,(linha->>'valor')::numeric,linha->>'referencia',(linha->>'produto_id')::uuid,linha->>'variante');
 end loop;
 return novo;
end $$;


create function public.erp_aplicar_ajuste_produtos(p_inventario uuid,p_motivo text) returns uuid
language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare inv public.erp_inventarios%rowtype; i public.erp_inventario_itens%rowtype;l public.cozinha_lotes_producao%rowtype;p public.produtos%rowtype;
 escopo text; versao text; coluna text; atual integer; anterior integer; posterior integer; transferido bigint; soma bigint; delta integer; novo uuid; nativo uuid;
 dt date:=(now() at time zone 'America/Sao_Paulo')::date;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if coalesce(length(trim(p_motivo)),0) not between 3 and 500 then raise exception 'Informe motivo e conferência (até 500 caracteres)';end if;
 select v.escopo into escopo from public.erp_inventarios v where v.id=p_inventario;
 if not found or escopo not in ('Lotes cozinha','Loja') then raise exception 'Selecione inventário de produtos acabados';end if;
 -- Same stock lock order as the existing kitchen import and stock correction.
 -- Short-lived table locks also prevent inserts/new lots and concurrent sales
 -- from crossing the validation/write boundary.
 if escopo='Lotes cozinha' then
  lock table public.cozinha_estoque_marmitas,public.cozinha_lotes_producao in share row exclusive mode;
  lock table public.cozinha_transferencia_lotes in share mode;
 else
  lock table public.produtos in share row exclusive mode;
 end if;
 perform pg_advisory_xact_lock(66121930);
 select * into inv from public.erp_inventarios where id=p_inventario for update;
 if not found or inv.escopo is distinct from escopo or inv.data<>dt or inv.estornado_em is not null or inv.aplicado_em is not null then raise exception 'Somente inventário ativo de hoje, ainda não aplicado';end if;
 if financeiro_interno.periodo_fechado(dt) then raise exception 'Período fechado';end if;
 if exists(select 1 from public.erp_ajustes_inventario where inventario_id=inv.id) then raise exception 'Inventário já aplicado';end if;
 if not exists(select 1 from public.erp_inventario_itens where inventario_id=inv.id and quantidade_sistema<>quantidade_contada) then raise exception 'Não há divergências para ajustar';end if;
 -- Validate ALL counted rows before a single stock mutation.
 for i in select * from public.erp_inventario_itens where inventario_id=inv.id order by origem_id loop
  if i.unidade<>'un' or i.quantidade_contada<>trunc(i.quantidade_contada) or i.quantidade_contada<0 or i.quantidade_contada>100000 or i.versao_origem is null then raise exception 'Contagem anterior à atualização ou quantidade inválida; faça nova contagem';end if;
  if escopo='Lotes cozinha' then
   select * into l from public.cozinha_lotes_producao where id=i.origem_id;
   if not found or l.tamanho not in ('200','300','400') or l.quantidade_disponivel is distinct from i.quantidade_sistema::integer or financeiro_interno.versao_lote_inventario(l.id) is distinct from i.versao_origem then raise exception 'Lote ou estoque consolidado mudou desde a contagem';end if;
   coluna:='estoque_'||l.tamanho||'g';
   execute format('select %I from public.cozinha_estoque_marmitas where produto_id=$1',coluna) into atual using l.produto_id;
   select coalesce(sum(quantidade_disponivel),0) into soma from public.cozinha_lotes_producao where produto_id=l.produto_id and tamanho=l.tamanho;
   if atual is null or atual<>soma then raise exception 'Saldo consolidado da cozinha não confere com seus lotes; revise antes do ajuste';end if;
   select coalesce(sum(t.quantidade),0) into transferido from public.cozinha_transferencia_lotes t where t.lote_id=l.id;
   -- Never manufacture units or resurrect stock already transferred to store.
   if i.quantidade_contada>i.quantidade_sistema and (i.quantidade_contada>l.quantidade_inicial-transferido or (l.data_validade is not null and l.data_validade<dt)) then raise exception 'Aumento excede produção não transferida ou lote vencido; revise a origem física';end if;
  else
   select * into p from public.produtos where id=i.produto_id;
   if not found or financeiro_interno.versao_produto_inventario(p.id) is distinct from i.versao_origem or md5(p.id::text||':'||i.variante)::uuid is distinct from i.origem_id then raise exception 'Produto mudou desde a contagem';end if;
   if not coalesce(p.controle_estoque,false) or not coalesce((p.tipo_produto='marmita' and i.variante in ('estoque_200g','estoque_300g','estoque_400g')) or (p.tipo_produto='sopa' and i.variante='estoque_400g') or (p.tipo_produto in ('complemento','bebida') and i.variante='estoque_200g'),false) then raise exception 'SKU sem controle ou variante incompatível; revise o cadastro';end if;
   atual:=case i.variante when 'estoque_200g' then p.estoque_200g when 'estoque_300g' then p.estoque_300g when 'estoque_400g' then p.estoque_400g end;
   if atual is distinct from i.quantidade_sistema::integer then raise exception 'Saldo da loja mudou desde a contagem';end if;
  end if;
 end loop;
 update public.erp_inventarios set aplicado_em=clock_timestamp() where id=inv.id;
 insert into public.erp_ajustes_inventario(inventario_id,criado_por,motivo) values(inv.id,auth.uid(),trim(p_motivo)) returning id into novo;
 for i in select * from public.erp_inventario_itens where inventario_id=inv.id and quantidade_sistema<>quantidade_contada order by origem_id loop
  if escopo='Lotes cozinha' then
   select * into l from public.cozinha_lotes_producao where id=i.origem_id;
   coluna:='estoque_'||l.tamanho||'g';delta:=i.quantidade_contada::integer-i.quantidade_sistema::integer;
   execute format('select %I from public.cozinha_estoque_marmitas where produto_id=$1',coluna) into anterior using l.produto_id;
   posterior:=anterior+delta;
   update public.cozinha_lotes_producao set quantidade_disponivel=i.quantidade_contada::integer where id=l.id;
   execute format('update public.cozinha_estoque_marmitas set %I=$1,updated_at=clock_timestamp(),updated_by=$2 where produto_id=$3',coluna) using posterior,auth.uid(),l.produto_id;
   insert into public.cozinha_ajustes_estoque_marmitas(produto_id,tamanho,quantidade_anterior,quantidade_nova,observacao,ajustado_por)
   values(l.produto_id,l.tamanho,anterior,posterior,left('Inventário ERP '||inv.id||' · '||trim(p_motivo),500),auth.uid()) returning id into nativo;
   insert into public.erp_ajustes_produtos_itens(ajuste_id,inventario_item_id,produto_id,variante,lote_id,anterior,posterior,ajuste_cozinha_id,consolidado_anterior,consolidado_posterior)
   values(novo,i.id,l.produto_id,coluna,l.id,i.quantidade_sistema::integer,i.quantidade_contada::integer,nativo,anterior,posterior);
  else
   -- Only the explicitly counted stock column; never change prices, activation,
   -- nutrition, products' other variants or legacy non-SKU stock columns.
   execute format('update public.produtos set %I=$1,updated_at=clock_timestamp() where id=$2',i.variante) using i.quantidade_contada::integer,i.produto_id;
   insert into public.erp_ajustes_produtos_itens(ajuste_id,inventario_item_id,produto_id,variante,anterior,posterior)
   values(novo,i.id,i.produto_id,i.variante,i.quantidade_sistema::integer,i.quantidade_contada::integer);
  end if;
 end loop;
 return novo;
end $$;
revoke execute on function public.erp_aplicar_ajuste_produtos(uuid,text) from public,anon;
grant execute on function public.erp_aplicar_ajuste_produtos(uuid,text) to authenticated;
