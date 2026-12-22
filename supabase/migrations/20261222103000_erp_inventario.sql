-- Immutable managerial inventory count. No inventory adjustment, automatic
-- write-off, or accounting entry is performed by a snapshot.
create table public.erp_inventarios (
 id uuid primary key default gen_random_uuid(),
 data date not null,
 escopo text not null check(escopo in ('Insumos cozinha','Lotes cozinha')),
 registros_escopo integer not null check(registros_escopo>0),
 registros_contados integer not null check(registros_contados>0 and registros_contados<=registros_escopo),
 valor_confirmado numeric(16,2) not null check(valor_confirmado>=0),
 itens_sem_custo integer not null check(itens_sem_custo>=0 and itens_sem_custo<=registros_contados),
 motivo text not null check(length(trim(motivo))>=3),
 created_at timestamptz not null default now(),
 estornado_em timestamptz,
 motivo_estorno text
);
create unique index erp_inventario_ativo on public.erp_inventarios(data,escopo) where estornado_em is null;
create table public.erp_inventario_itens (
 id uuid primary key default gen_random_uuid(),
 inventario_id uuid not null references public.erp_inventarios(id),
 origem_id uuid not null,
 descricao text not null,
 unidade text not null,
 unidade_custo text not null,
 quantidade_sistema numeric not null,
 quantidade_contada numeric not null check(quantidade_contada>=0),
 custo_unitario numeric(20,8) check(custo_unitario>=0),
 valor numeric(16,2) check(valor>=0),
 referencia text not null check(length(trim(referencia))>=3),
 unique(inventario_id,origem_id),
 check((custo_unitario is null and valor is null) or (custo_unitario is not null and valor is not null))
);
do $$ declare t text; begin
 foreach t in array array['erp_inventarios','erp_inventario_itens'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('create policy erp_admin on public.%I for select to authenticated using(public.has_role(auth.uid(),''admin''::public.app_role))',t);
  execute format('create trigger erp_audit after insert or update on public.%I for each row execute function financeiro_interno.registrar_alteracao()',t);
 end loop;
end $$;

create function public.erp_previa_inventario(p_escopo text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare dados jsonb;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if p_escopo='Insumos cozinha' then
  select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'descricao',e.ingrediente,'unidade',e.unidade,'quantidade',e.quantidade_atual,'unidade_custo',case when e.unidade='g' then 'kg' else e.unidade end,'custo_ref',r.custo_medio,'referencia_ref',case when r.id is not null then 'Custo médio na entrada '||r.created_at::date::text else null end) order by e.ingrediente),'[]'::jsonb) into dados
  from public.cozinha_estoque e left join lateral(select x.id,x.custo_medio,x.created_at from public.erp_entradas_estoque x where x.estoque_id=e.id and x.estorno_id is null and x.unidade=e.unidade order by x.created_at desc,x.id desc limit 1) r on true;
 elsif p_escopo='Lotes cozinha' then
  select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'descricao',coalesce(l.lote_codigo,l.id::text)||' · '||coalesce(l.tamanho,''),'unidade','un','quantidade',l.quantidade_disponivel,'unidade_custo','un','custo_ref',case when c.id is not null then round((c.materiais+c.embalagens+c.outros)/c.quantidade_produzida,8) else null end,'referencia_ref',case when c.id is not null then 'Custo direto do lote' else null end) order by l.data_fabricacao,l.id),'[]'::jsonb) into dados
  from public.cozinha_lotes_producao l left join public.erp_custos_lotes c on c.lote_id=l.id where l.quantidade_disponivel>0;
 else raise exception 'Escopo inválido';end if;
 return dados;
end $$;
revoke execute on function public.erp_previa_inventario(text) from public,anon;
grant execute on function public.erp_previa_inventario(text) to authenticated;

create function public.erp_registrar_inventario(p_escopo text,p_itens jsonb,p_motivo text) returns uuid
language plpgsql security definer set search_path='' as $$
declare dt date:=(now() at time zone 'America/Sao_Paulo')::date; linha jsonb; esperado numeric; contagem numeric; custo numeric; v numeric; total numeric:=0; sem_custo integer:=0; total_escopo integer; id_origem uuid; desc_item text; un text; un_custo text; atual numeric; dados jsonb:='[]'::jsonb; novo uuid;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if p_escopo is null or p_escopo not in ('Insumos cozinha','Lotes cozinha') or coalesce(length(trim(p_motivo)),0)<3 or jsonb_typeof(p_itens) is distinct from 'array' or jsonb_array_length(p_itens) not between 1 and 1000 then raise exception 'Selecione itens e informe a referência da contagem';end if;
 if (select count(distinct x->>'id') from jsonb_array_elements(p_itens) x)<>jsonb_array_length(p_itens) then raise exception 'Itens duplicados';end if;
 -- Lock scope before checking physical figures; selected values must match the live record.
 if p_escopo='Insumos cozinha' then
  select count(*) into total_escopo from public.cozinha_estoque;
  perform 1 from public.cozinha_estoque where id in(select (x->>'id')::uuid from jsonb_array_elements(p_itens) x) order by id for update;
 else
  select count(*) into total_escopo from public.cozinha_lotes_producao where quantidade_disponivel>0;
  perform 1 from public.cozinha_lotes_producao where id in(select (x->>'id')::uuid from jsonb_array_elements(p_itens) x) order by id for update;
 end if;
 perform pg_advisory_xact_lock(66121930);
 if financeiro_interno.periodo_fechado(dt) then raise exception 'Período fechado';end if;
 if exists(select 1 from public.erp_inventarios where data=dt and escopo=p_escopo and estornado_em is null) then raise exception 'Já há inventário ativo deste escopo hoje; estorne antes de substituir';end if;
 for linha in select * from jsonb_array_elements(p_itens) loop
  id_origem:=(linha->>'id')::uuid; esperado:=(linha->>'quantidade_sistema')::numeric; contagem:=(linha->>'contagem')::numeric; custo:=(linha->>'custo')::numeric;
  if esperado is null or contagem is null or contagem<0 or contagem<>round(contagem,6) or (custo is not null and (custo<0 or custo<>round(custo,8))) or coalesce(length(trim(linha->>'referencia')),0)<3 then raise exception 'Contagem, custo ou referência inválidos';end if;
  if p_escopo='Insumos cozinha' then
   select ingrediente,unidade,quantidade_atual into desc_item,un,atual from public.cozinha_estoque where id=id_origem;
  else
   select coalesce(lote_codigo,id::text)||' · '||coalesce(tamanho,''),'un',quantidade_disponivel into desc_item,un,atual from public.cozinha_lotes_producao where id=id_origem and quantidade_disponivel>0;
  end if;
  if not found or atual is distinct from esperado then raise exception 'Estoque mudou desde a prévia. Atualize a contagem';end if;
  if un not in ('g','kg','L','un') or (un='un' and contagem<>trunc(contagem)) then raise exception 'Unidade ou quantidade inválida';end if;
  un_custo:=case when un='g' then 'kg' else un end;
  if custo is null then sem_custo:=sem_custo+1;v:=null;else v:=round(custo*case when un='g' then contagem/1000 else contagem end,2);total:=total+v;end if;
  dados:=dados||jsonb_build_array(jsonb_build_object('id',id_origem,'descricao',desc_item,'unidade',un,'unidade_custo',un_custo,'sistema',atual,'contada',contagem,'custo',custo,'valor',v,'referencia',trim(linha->>'referencia')));
 end loop;
 insert into public.erp_inventarios(data,escopo,registros_escopo,registros_contados,valor_confirmado,itens_sem_custo,motivo)
 values(dt,p_escopo,total_escopo,jsonb_array_length(dados),total,sem_custo,trim(p_motivo)) returning id into novo;
 for linha in select * from jsonb_array_elements(dados) loop
  insert into public.erp_inventario_itens(inventario_id,origem_id,descricao,unidade,unidade_custo,quantidade_sistema,quantidade_contada,custo_unitario,valor,referencia)
  values(novo,(linha->>'id')::uuid,linha->>'descricao',linha->>'unidade',linha->>'unidade_custo',(linha->>'sistema')::numeric,(linha->>'contada')::numeric,(linha->>'custo')::numeric,(linha->>'valor')::numeric,linha->>'referencia');
 end loop;
 return novo;
end $$;
revoke execute on function public.erp_registrar_inventario(text,jsonb,text) from public,anon;
grant execute on function public.erp_registrar_inventario(text,jsonb,text) to authenticated;
create function public.erp_estornar_inventario(p_id uuid,p_motivo text) returns void
language plpgsql security definer set search_path='' as $$
declare r public.erp_inventarios%rowtype;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if coalesce(length(trim(p_motivo)),0)<3 then raise exception 'Informe motivo';end if;
 perform pg_advisory_xact_lock(66121930);
 select * into r from public.erp_inventarios where id=p_id and estornado_em is null for update;
 if not found or financeiro_interno.periodo_fechado(r.data) then raise exception 'Inventário inexistente, estornado ou de período fechado';end if;
 update public.erp_inventarios set estornado_em=now(),motivo_estorno=trim(p_motivo) where id=r.id;
end $$;
revoke execute on function public.erp_estornar_inventario(uuid,text) from public,anon;
grant execute on function public.erp_estornar_inventario(uuid,text) to authenticated;
