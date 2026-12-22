-- Historical cost records. Never mutate physical inventory or create a second payable.
create table public.erp_custos_compras (
 id uuid primary key default gen_random_uuid(),
 documento_id uuid not null references public.erp_documentos_fiscais(id),
 item_indice integer not null check(item_indice>=0),
 ingrediente_id uuid not null references public.cozinha_ingredientes(id),
 unidade text not null check(unidade in ('kg','L','un')),
 quantidade numeric(16,6) not null check(quantidade>0),
 custo_total numeric(14,2) not null check(custo_total>0),
 data_compra date not null,
 descricao_item text not null,
 justificativa text not null check(length(trim(justificativa))>=3),
 created_at timestamptz not null default now(),
 unique(documento_id,item_indice)
);
create index erp_custos_compras_ing_idx on public.erp_custos_compras(ingrediente_id,data_compra desc);
create table public.erp_custos_lotes (
 id uuid primary key default gen_random_uuid(),
 lote_id uuid not null unique references public.cozinha_lotes_producao(id),
 quantidade_produzida integer not null check(quantidade_produzida>0),
 data_fabricacao date not null,
 materiais numeric(14,2) not null check(materiais>0),
 embalagens numeric(14,2) not null check(embalagens>=0),
 outros numeric(14,2) not null check(outros>=0),
 observacao text not null check(length(trim(observacao))>=3),
 created_at timestamptz not null default now()
);
create table public.erp_custos_lote_itens (
 id uuid primary key default gen_random_uuid(),
 custo_lote_id uuid not null references public.erp_custos_lotes(id),
 compra_custo_id uuid not null references public.erp_custos_compras(id),
 quantidade numeric(16,6) not null check(quantidade>0),
 custo numeric(14,2) not null check(custo>=0),
 unique(custo_lote_id,compra_custo_id)
);
do $$ declare t text; begin
 foreach t in array array['erp_custos_compras','erp_custos_lotes','erp_custos_lote_itens'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('create policy erp_custos_admin on public.%I for select to authenticated using(public.has_role(auth.uid(),''admin''::public.app_role))',t);
  execute format('create trigger erp_custos_auditoria after insert on public.%I for each row execute function financeiro_interno.registrar_alteracao()',t);
 end loop;
end $$;

-- Explicitly allocate an incoming XML item to an ingredient in its normalized purchase unit.
-- Net acquisition cost includes operator-confirmed allocation of discounts/freight/etc.
create function public.erp_registrar_custo_compra(p_documento uuid,p_indice integer,p_ingrediente uuid,p_quantidade numeric,p_custo numeric,p_justificativa text)
returns uuid language plpgsql security definer set search_path='' as $$
declare d public.erp_documentos_fiscais%rowtype; i public.cozinha_ingredientes%rowtype; item jsonb; un text; novo uuid;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado'; end if;
 select * into d from public.erp_documentos_fiscais where id=p_documento for update;
 if not found or d.direcao<>'Entrada' or d.origem<>'XML' then raise exception 'Selecione uma nota XML de entrada'; end if;
 if p_indice is null or p_indice<0 or p_indice>=jsonb_array_length(d.itens) then raise exception 'Item fiscal inválido'; end if;
 item:=d.itens->p_indice;
 if p_quantidade is null or p_quantidade<=0 or p_quantidade<>round(p_quantidade,6) or p_custo is null or p_custo<=0 or p_custo<>round(p_custo,2) then raise exception 'Quantidade ou custo inválidos'; end if;
 if coalesce(length(trim(p_justificativa)),0)<3 then raise exception 'Informe a conversão da embalagem e composição do custo'; end if;
 if d.data_emissao>(now() at time zone 'America/Sao_Paulo')::date then raise exception 'Nota de data futura'; end if;
 select * into i from public.cozinha_ingredientes where id=p_ingrediente and ativo;
 if not found then raise exception 'Ingrediente inválido ou inativo'; end if;
 un:=case lower(i.unidade_medida) when 'g' then 'kg' when 'kg' then 'kg' when 'l' then 'L' when 'un' then 'un' else null end;
 if un is null then raise exception 'Unidade do ingrediente não suportada'; end if;
 if un='un' and p_quantidade<>trunc(p_quantidade) then raise exception 'Informe uma quantidade inteira de unidades'; end if;
 if coalesce((select sum(custo_total) from public.erp_custos_compras where documento_id=d.id),0)+p_custo>d.valor_total then raise exception 'Custo alocado excede o valor total da nota'; end if;
 insert into public.erp_custos_compras(documento_id,item_indice,ingrediente_id,unidade,quantidade,custo_total,data_compra,descricao_item,justificativa)
 values(d.id,p_indice,i.id,un,p_quantidade,p_custo,d.data_emissao,item->>'descricao',trim(p_justificativa)) returning id into novo;
 return novo;
end $$;
revoke execute on function public.erp_registrar_custo_compra(uuid,integer,uuid,numeric,numeric,text) from public,anon;
grant execute on function public.erp_registrar_custo_compra(uuid,integer,uuid,numeric,numeric,text) to authenticated;

-- Save a cost snapshot for an actual lot, referencing the exact purchases consumed.
-- Prevent allocation of more quantity than the recorded purchase across all lots.
create function public.erp_registrar_custo_lote(p_lote uuid,p_itens jsonb,p_embalagens numeric,p_outros numeric,p_observacao text)
returns uuid language plpgsql security definer set search_path='' as $$
declare l public.cozinha_lotes_producao%rowtype; c public.erp_custos_compras%rowtype; linha jsonb; q numeric; usado numeric; custo numeric; total numeric:=0; novo uuid; detalhes jsonb:='[]'::jsonb;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado'; end if;
 select * into l from public.cozinha_lotes_producao where id=p_lote for update;
 if not found or l.quantidade_inicial<=0 or l.data_fabricacao is null then raise exception 'Lote sem quantidade ou data de fabricação confirmada'; end if;
 if exists(select 1 from public.erp_custos_lotes where lote_id=p_lote) then raise exception 'Lote já custeado'; end if;
 if jsonb_typeof(p_itens) is distinct from 'array' or jsonb_array_length(p_itens) not between 1 and 200 then raise exception 'Informe de 1 a 200 consumos'; end if;
 if p_embalagens is null or p_outros is null or p_embalagens<0 or p_outros<0 or p_embalagens<>round(p_embalagens,2) or p_outros<>round(p_outros,2) then raise exception 'Custos adicionais inválidos'; end if;
 if coalesce(length(trim(p_observacao)),0)<3 then raise exception 'Informe a origem dos valores e confirme consumo real'; end if;
 if (select count(distinct x->>'compra_id') from jsonb_array_elements(p_itens) x)<>jsonb_array_length(p_itens) then raise exception 'Compra duplicada ou inválida'; end if;
 for linha in select x from jsonb_array_elements(p_itens) x order by x->>'compra_id' loop
  select * into c from public.erp_custos_compras where id=(linha->>'compra_id')::uuid for update;
  if not found or c.data_compra>l.data_fabricacao then raise exception 'Compra inexistente ou posterior à produção'; end if;
  q:=(linha->>'quantidade')::numeric;
  if q is null or q<=0 or q<>round(q,6) or (c.unidade='un' and q<>trunc(q)) then raise exception 'Consumo inválido'; end if;
  select coalesce(sum(quantidade),0) into usado from public.erp_custos_lote_itens where compra_custo_id=c.id;
  if q+usado>c.quantidade then raise exception 'Quantidade excede saldo de custo ainda não alocado'; end if;
  custo:=round((q+usado)*c.custo_total/c.quantidade,2)-round(usado*c.custo_total/c.quantidade,2);
  total:=total+custo;
  detalhes:=detalhes||jsonb_build_array(jsonb_build_object('id',c.id,'q',q,'custo',custo));
 end loop;
 if total<=0 then raise exception 'Custo de materiais deve ser positivo'; end if;
 insert into public.erp_custos_lotes(lote_id,quantidade_produzida,data_fabricacao,materiais,embalagens,outros,observacao)
 values(l.id,l.quantidade_inicial,l.data_fabricacao,total,p_embalagens,p_outros,trim(p_observacao)) returning id into novo;
 for linha in select * from jsonb_array_elements(detalhes) loop
  insert into public.erp_custos_lote_itens(custo_lote_id,compra_custo_id,quantidade,custo)
  values(novo,(linha->>'id')::uuid,(linha->>'q')::numeric,(linha->>'custo')::numeric);
 end loop;
 return novo;
end $$;
revoke execute on function public.erp_registrar_custo_lote(uuid,jsonb,numeric,numeric,text) from public,anon;
grant execute on function public.erp_registrar_custo_lote(uuid,jsonb,numeric,numeric,text) to authenticated;
