-- Apply a confirmed kitchen-ingredient inventory only when the underlying row
-- is unchanged since the count. Store/lot adjustments require their own flows.
alter table public.erp_inventario_itens add column versao_origem text;
alter table public.erp_inventarios add column aplicado_em timestamptz;
create function financeiro_interno.capturar_versao_inventario() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.erp_inventarios where id=new.inventario_id and escopo='Insumos cozinha') then
  select e.xmin::text||':'||coalesce(extract(epoch from e.updated_at)::text,'') into new.versao_origem
  from public.cozinha_estoque e where e.id=new.origem_id and e.quantidade_atual is not distinct from new.quantidade_sistema and e.unidade=new.unidade;
  if new.versao_origem is null then raise exception 'Origem do inventário mudou';end if;
 end if;
 return new;
end $$;
revoke execute on function financeiro_interno.capturar_versao_inventario() from public,anon,authenticated;
create trigger erp_snapshot_versao before insert on public.erp_inventario_itens for each row execute function financeiro_interno.capturar_versao_inventario();

create table public.erp_ajustes_inventario (
 id uuid primary key default gen_random_uuid(),
 inventario_id uuid not null unique references public.erp_inventarios(id),
 criado_por uuid not null,
 motivo text not null check(length(trim(motivo))>=3),
 created_at timestamptz not null default now()
);
create table public.erp_ajustes_inventario_itens (
 id uuid primary key default gen_random_uuid(),
 ajuste_id uuid not null references public.erp_ajustes_inventario(id),
 inventario_item_id uuid not null unique references public.erp_inventario_itens(id),
 origem_id uuid not null,
 unidade text not null,
 anterior numeric not null,
 posterior numeric not null check(posterior>=0),
 diferenca numeric generated always as (posterior-anterior) stored,
 movimento_id uuid not null unique references public.cozinha_movimentacoes_ingredientes(id),
 check(anterior<>posterior)
);
do $$ declare t text;begin
 foreach t in array array['erp_ajustes_inventario','erp_ajustes_inventario_itens'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('create policy erp_admin on public.%I for select to authenticated using(public.has_role(auth.uid(),''admin''::public.app_role))',t);
  execute format('create trigger erp_audit after insert on public.%I for each row execute function financeiro_interno.registrar_alteracao()',t);
 end loop;
end $$;

create function public.erp_aplicar_ajuste_inventario(p_inventario uuid,p_motivo text) returns uuid
language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare inv public.erp_inventarios%rowtype; i public.erp_inventario_itens%rowtype; e public.cozinha_estoque%rowtype; versao text; novo uuid; mov uuid; dt date:=(now() at time zone 'America/Sao_Paulo')::date;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if coalesce(length(trim(p_motivo)),0)<3 then raise exception 'Informe motivo e conferência do ajuste';end if;
 -- Match the inventory capture lock order: originating stock first,
 -- period lock next, then inventory. No edits to the historical count.
 perform 1 from public.cozinha_estoque where id in(select origem_id from public.erp_inventario_itens where inventario_id=p_inventario) order by id for update;
 perform pg_advisory_xact_lock(66121930);
 select * into inv from public.erp_inventarios where id=p_inventario for update;
 if not found or inv.escopo<>'Insumos cozinha' or inv.estornado_em is not null or inv.data<>dt then raise exception 'Somente inventário ativo de insumos registrado hoje pode ser aplicado';end if;
 if financeiro_interno.periodo_fechado(dt) then raise exception 'Período fechado';end if;
 if exists(select 1 from public.erp_ajustes_inventario where inventario_id=inv.id) then raise exception 'Inventário já aplicado';end if;
 if not exists(select 1 from public.erp_inventario_itens where inventario_id=inv.id and quantidade_sistema<>quantidade_contada) then raise exception 'Não há divergências para ajustar';end if;
 -- Validate every counted item before performing a single write.
 for i in select * from public.erp_inventario_itens where inventario_id=inv.id order by origem_id loop
  select * into e from public.cozinha_estoque where id=i.origem_id;
  if not found or e.ingrediente_id is null then raise exception 'Ingrediente não vinculado ou removido; faça nova contagem';end if;
  select x.xmin::text||':'||coalesce(extract(epoch from x.updated_at)::text,'') into versao from public.cozinha_estoque x where x.id=i.origem_id;
  if i.versao_origem is null or versao is distinct from i.versao_origem or e.unidade is distinct from i.unidade or e.quantidade_atual is distinct from i.quantidade_sistema then raise exception 'Estoque mudou ou contagem anterior à atualização. Faça uma nova contagem';end if;
 end loop;
 update public.erp_inventarios set aplicado_em=clock_timestamp() where id=inv.id;
 insert into public.erp_ajustes_inventario(inventario_id,criado_por,motivo) values(inv.id,auth.uid(),trim(p_motivo)) returning id into novo;
 for i in select * from public.erp_inventario_itens where inventario_id=inv.id and quantidade_sistema<>quantidade_contada order by origem_id loop
  select * into e from public.cozinha_estoque where id=i.origem_id;
  update public.cozinha_estoque set quantidade_atual=i.quantidade_contada,updated_at=clock_timestamp(),updated_by=auth.uid() where id=e.id;
  insert into public.cozinha_movimentacoes_ingredientes(ingrediente_id,tipo,quantidade,observacao,criado_por)
  values(e.ingrediente_id,'ajuste',i.quantidade_contada-i.quantidade_sistema,'Inventário ERP '||inv.id||' · '||trim(p_motivo),auth.uid()) returning id into mov;
  insert into public.erp_ajustes_inventario_itens(ajuste_id,inventario_item_id,origem_id,unidade,anterior,posterior,movimento_id)
  values(novo,i.id,e.id,i.unidade,i.quantidade_sistema,i.quantidade_contada,mov);
 end loop;
 return novo;
end $$;
revoke execute on function public.erp_aplicar_ajuste_inventario(uuid,text) from public,anon;
grant execute on function public.erp_aplicar_ajuste_inventario(uuid,text) to authenticated;

-- An applied count is evidence of the real stock movement, not an editable
-- draft. A subsequent correction requires a new physical count.
create function financeiro_interno.proteger_inventario_aplicado() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.erp_ajustes_inventario where inventario_id=old.id) then
  raise exception 'Inventário aplicado ao estoque. Histórico não pode ser estornado; faça nova contagem de ajuste';
 end if;
 if tg_op='DELETE' then return old;end if;
 return new;
end $$;
revoke execute on function financeiro_interno.proteger_inventario_aplicado() from public,anon,authenticated;
create trigger erp_proteger_inventario_aplicado before update or delete on public.erp_inventarios for each row execute function financeiro_interno.proteger_inventario_aplicado();


-- Subsequent counts of the same scope/day may follow a recorded application.
drop index public.erp_inventario_ativo;
create unique index erp_inventario_ativo on public.erp_inventarios(data,escopo) where estornado_em is null and aplicado_em is null;

create or replace function public.erp_registrar_inventario(p_escopo text,p_itens jsonb,p_motivo text) returns uuid
language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare dt date:=(now() at time zone 'America/Sao_Paulo')::date; linha jsonb; esperado numeric; contagem numeric; custo numeric; v numeric; total numeric:=0; sem_custo integer:=0; total_escopo integer; id_origem uuid; desc_item text; un text; un_custo text; atual numeric; dados jsonb:='[]'::jsonb; novo uuid; produto uuid; variante text;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if p_escopo is null or p_escopo not in ('Insumos cozinha','Lotes cozinha','Loja') or coalesce(length(trim(p_motivo)),0)<3 or jsonb_typeof(p_itens) is distinct from 'array' or jsonb_array_length(p_itens) not between 1 and 1000 then raise exception 'Selecione itens e informe a referência da contagem';end if;
 if (select count(distinct x->>'id') from jsonb_array_elements(p_itens) x)<>jsonb_array_length(p_itens) then raise exception 'Itens duplicados';end if;
 -- Lock scope before checking physical figures; selected values must match the live record.
 if p_escopo='Insumos cozinha' then
  select count(*) into total_escopo from public.cozinha_estoque;
  perform 1 from public.cozinha_estoque where id in(select (x->>'id')::uuid from jsonb_array_elements(p_itens) x) order by id for update;
 elsif p_escopo='Lotes cozinha' then
  select count(*) into total_escopo from public.cozinha_lotes_producao where quantidade_disponivel>0;
  perform 1 from public.cozinha_lotes_producao where id in(select (x->>'id')::uuid from jsonb_array_elements(p_itens) x) order by id for update;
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
   select coalesce(lote_codigo,id::text)||' · '||coalesce(tamanho,''),'un',quantidade_disponivel into desc_item,un,atual from public.cozinha_lotes_producao where id=id_origem and quantidade_disponivel>0;
  else
   select x.descricao,'un',x.quantidade,x.produto_id,x.variante into desc_item,un,atual,produto,variante
   from financeiro_interno.estoque_loja_inventario() x where x.id=id_origem;
  end if;
  if not found or atual is distinct from esperado then raise exception 'Estoque mudou desde a prévia. Atualize a contagem';end if;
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
revoke execute on function public.erp_registrar_inventario(text,jsonb,text) from public,anon;
grant execute on function public.erp_registrar_inventario(text,jsonb,text) to authenticated;
