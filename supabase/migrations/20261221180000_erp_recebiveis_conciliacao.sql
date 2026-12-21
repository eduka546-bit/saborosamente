-- Receivables and bank statements are distinct from orders and cash movements.
create table public.erp_recebiveis_vendas (
 id uuid primary key default gen_random_uuid(),
 pedido_id uuid not null references public.pedidos(id),
 parcela integer not null check(parcela>0),
 total_parcelas integer not null check(total_parcelas between 1 and 48 and parcela<=total_parcelas),
 valor_bruto numeric(14,2) not null check(valor_bruto>0),
 forma_pagamento text not null,
 movimento_id uuid not null unique references public.financeiro_movimentos(id),
 taxa_movimento_id uuid unique references public.financeiro_movimentos(id),
 created_at timestamptz not null default now(),
 unique(pedido_id,parcela)
);
create table public.erp_extrato_bancario (
 id uuid primary key default gen_random_uuid(),
 conta_id uuid not null references public.financeiro_contas(id),
 referencia_externa text not null check(length(trim(referencia_externa)) between 1 and 300),
 data date not null,
 descricao text not null check(length(trim(descricao)) between 1 and 1000),
 valor numeric(14,2) not null check(valor<>0),
 origem text not null check(origem in ('OFX','CSV')),
 created_at timestamptz not null default now(),
 unique(conta_id,referencia_externa)
);
create index erp_extrato_data_idx on public.erp_extrato_bancario(conta_id,data);
create table public.erp_conciliacoes (
 id uuid primary key default gen_random_uuid(),
 lote uuid not null,
 extrato_id uuid not null references public.erp_extrato_bancario(id),
 movimento_id uuid not null references public.financeiro_movimentos(id),
 conta_id uuid not null references public.financeiro_contas(id),
 ativo boolean not null default true,
 created_at timestamptz not null default now(),
 motivo_desfazer text
);
create unique index erp_conciliacao_movimento_conta_ativo on public.erp_conciliacoes(movimento_id,conta_id) where ativo;
create unique index erp_conciliacao_extrato_movimento_ativo on public.erp_conciliacoes(extrato_id,movimento_id) where ativo;
do $$ declare t text; begin
 foreach t in array array['erp_recebiveis_vendas','erp_extrato_bancario','erp_conciliacoes'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select,insert on public.%I to authenticated',t);
  execute format('create policy erp_finan_admin on public.%I for all to authenticated using (public.has_role(auth.uid(),''admin''::public.app_role)) with check (public.has_role(auth.uid(),''admin''::public.app_role))',t);
  execute format('create trigger erp_finan_auditoria after insert or update on public.%I for each row execute function financeiro_interno.registrar_alteracao()',t);
 end loop;
end $$;
grant update(taxa_movimento_id) on public.erp_recebiveis_vendas to authenticated;
grant update(ativo,motivo_desfazer) on public.erp_conciliacoes to authenticated;

-- Atomic creation: a sale may be split into installment receivables once.
-- Existing manually recorded income is not automatically linked or duplicated by this function;
-- the user must confirm that this order has not already been booked.
create function public.erp_gerar_recebiveis_venda(p_pedido uuid,p_parcelas jsonb)
returns integer language plpgsql security invoker set search_path='' as $$
declare o public.pedidos%rowtype; linha jsonb; quantidade integer; total numeric; v numeric; venc date; mov uuid; n integer:=0; origem text;
begin
 if not public.has_role(auth.uid(),'admin'::public.app_role) then raise exception 'Acesso não autorizado'; end if;
 select * into o from public.pedidos where id=p_pedido for update;
 if not found or o.status is distinct from 'entregue' then raise exception 'Pedido não entregue ou inexistente'; end if;
 if exists(select 1 from public.erp_recebiveis_vendas where pedido_id=p_pedido) then raise exception 'Pedido já possui recebíveis gerados'; end if;
 if jsonb_typeof(p_parcelas) is distinct from 'array' then raise exception 'Parcelas inválidas'; end if;
 quantidade:=jsonb_array_length(p_parcelas);
 if quantidade not between 1 and 48 then raise exception 'Informe de 1 a 48 parcelas'; end if;
 select sum((item->>'valor')::numeric) into total from jsonb_array_elements(p_parcelas) as item;
 if coalesce(o.valor_total,o.total) is null or total is distinct from coalesce(o.valor_total,o.total) or total<=0 then raise exception 'Soma das parcelas deve ser igual ao valor total da venda'; end if;
 origem:=coalesce(nullif(o.metodo_pagamento,''),'Não informado');
 for linha in select * from jsonb_array_elements(p_parcelas) loop
  n:=n+1; v:=(linha->>'valor')::numeric; venc:=(linha->>'vencimento')::date;
  if v is null or v<=0 or v<>round(v,2) or venc is null then raise exception 'Parcela inválida'; end if;
  insert into public.financeiro_movimentos(descricao,tipo,categoria,natureza,centro,valor,competencia,vencimento,status,documento,observacao)
  values ('Venda '||right(o.id::text,6)||' - parcela '||n||'/'||quantidade,'Receita','Vendas','Variável','Loja',v,(o.created_at at time zone 'America/Sao_Paulo')::date,venc,'Pendente',o.id::text,'Recebível vinculado à venda. Não representa dinheiro recebido.')
  returning id into mov;
  insert into public.erp_recebiveis_vendas(pedido_id,parcela,total_parcelas,valor_bruto,forma_pagamento,movimento_id) values(o.id,n,quantidade,v,origem,mov);
 end loop;
 return n;
end $$;
revoke execute on function public.erp_gerar_recebiveis_venda(uuid,jsonb) from public,anon;
grant execute on function public.erp_gerar_recebiveis_venda(uuid,jsonb) to authenticated;

-- Gross revenue and withheld actual fee are booked separately on the same deposit date.
-- Use only when the operator deducted the fee from this repasse. Otherwise post fee separately.
create function public.erp_liquidar_recebivel(p_id uuid,p_conta uuid,p_data date,p_taxa numeric)
returns uuid language plpgsql security invoker set search_path='' as $$
declare r public.erp_recebiveis_vendas%rowtype; m public.financeiro_movimentos%rowtype; taxa_id uuid;
begin
 if not public.has_role(auth.uid(),'admin'::public.app_role) then raise exception 'Acesso não autorizado'; end if;
 select * into r from public.erp_recebiveis_vendas where id=p_id for update;
 if not found then raise exception 'Recebível não encontrado'; end if;
 select * into m from public.financeiro_movimentos where id=r.movimento_id for update;
 if not exists(select 1 from public.pedidos o where o.id=r.pedido_id and o.status='entregue') then raise exception 'Pedido não está entregue. Revise eventual cancelamento ou estorno'; end if;
 if m.status is distinct from 'Pendente' or r.taxa_movimento_id is not null then raise exception 'Recebível já liquidado, cancelado ou alterado'; end if;
 if m.tipo<>'Receita' or m.valor<>r.valor_bruto or m.documento is distinct from r.pedido_id::text then raise exception 'Lançamento divergente do recebível'; end if;
 if not exists(select 1 from public.financeiro_contas where id=p_conta and ativo) then raise exception 'Conta inválida ou inativa'; end if;
 if p_taxa is null or p_taxa<0 or p_taxa>=r.valor_bruto or p_taxa<>round(p_taxa,2) then raise exception 'Taxa inválida'; end if;
 if p_data is null or p_data>(now() at time zone 'America/Sao_Paulo')::date then raise exception 'Data da liquidação inválida'; end if;
 update public.financeiro_movimentos set status='Liquidado',liquidacao=p_data,conta_id=p_conta where id=m.id;
 if p_taxa>0 then
  insert into public.financeiro_movimentos(descricao,tipo,categoria,natureza,centro,valor,competencia,vencimento,status,conta_id,liquidacao,documento,observacao)
  values('Taxa retida - venda '||right(r.pedido_id::text,6)||' parcela '||r.parcela,'Despesa','Taxas de pagamento','Variável','Loja',p_taxa,m.competencia,p_data,'Liquidado',p_conta,p_data,r.pedido_id::text,'Taxa real descontada neste repasse.')
  returning id into taxa_id;
  update public.erp_recebiveis_vendas set taxa_movimento_id=taxa_id where id=r.id;
 end if;
 return m.id;
end $$;
revoke execute on function public.erp_liquidar_recebivel(uuid,uuid,date,numeric) from public,anon;
grant execute on function public.erp_liquidar_recebivel(uuid,uuid,date,numeric) to authenticated;

-- Import records only; never create cash entries implicitly. Same bank identifier is idempotent.
create function public.erp_importar_extrato(p_conta uuid,p_origem text,p_registros jsonb)
returns jsonb language plpgsql security invoker set search_path='' as $$
declare c public.financeiro_contas%rowtype; l jsonb; anterior public.erp_extrato_bancario%rowtype; n integer:=0; dup integer:=0; ref text; dt date; valor numeric; descr text;
begin
 if not public.has_role(auth.uid(),'admin'::public.app_role) then raise exception 'Acesso não autorizado'; end if;
 select * into c from public.financeiro_contas where id=p_conta for update;
 if not found then raise exception 'Conta não encontrada'; end if;
 if p_origem not in ('OFX','CSV') or p_origem is null or jsonb_typeof(p_registros) is distinct from 'array' then raise exception 'Formato inválido'; end if;
 if jsonb_array_length(p_registros) not between 1 and 1000 then raise exception 'Lote deve ter de 1 a 1000 transações'; end if;
 for l in select * from jsonb_array_elements(p_registros) loop
  ref:=trim(l->>'referencia'); dt:=(l->>'data')::date; valor:=(l->>'valor')::numeric; descr:=trim(l->>'descricao');
  if ref is null or length(ref) not between 1 and 300 or descr is null or length(descr) not between 1 and 1000 or dt is null or dt<c.data_saldo or dt>(now() at time zone 'America/Sao_Paulo')::date or valor is null or valor=0 or valor<>round(valor,2) then raise exception 'Registro do extrato inválido ou fora do período da conta'; end if;
  select * into anterior from public.erp_extrato_bancario where conta_id=p_conta and referencia_externa=ref;
  if found then
    if (anterior.data,anterior.valor,anterior.descricao) is distinct from (dt,valor,descr) then raise exception 'Identificador bancário já existe com dados diferentes: %',ref; end if;
    dup:=dup+1;
  else
    insert into public.erp_extrato_bancario(conta_id,referencia_externa,data,descricao,valor,origem) values(p_conta,ref,dt,descr,valor,p_origem);
    n:=n+1;
  end if;
 end loop;
 return jsonb_build_object('importados',n,'duplicados',dup);
end $$;
revoke execute on function public.erp_importar_extrato(uuid,text,jsonb) from public,anon;
grant execute on function public.erp_importar_extrato(uuid,text,jsonb) to authenticated;

-- One statement line may match several posted movements (e.g. gross sales less actual fees).
create function public.erp_conciliar_extrato(p_extrato uuid,p_movimentos uuid[])
returns uuid language plpgsql security invoker set search_path='' as $$
declare e public.erp_extrato_bancario%rowtype; m public.financeiro_movimentos%rowtype; total numeric:=0; qt integer:=0; lote_id uuid:=gen_random_uuid();
begin
 if not public.has_role(auth.uid(),'admin'::public.app_role) then raise exception 'Acesso não autorizado'; end if;
 select * into e from public.erp_extrato_bancario where id=p_extrato;
 if not found then raise exception 'Extrato não encontrado'; end if;
 perform 1 from public.financeiro_contas where id=e.conta_id for update;
 if exists(select 1 from public.erp_conciliacoes where extrato_id=e.id and ativo) then raise exception 'Linha já conciliada'; end if;
 if coalesce(cardinality(p_movimentos),0) not between 1 and 100 then raise exception 'Selecione de 1 a 100 movimentos'; end if;
 for m in select * from public.financeiro_movimentos where id=any(p_movimentos) order by id for update loop
  if m.status is distinct from 'Liquidado' or m.liquidacao is distinct from e.data or (m.conta_id is distinct from e.conta_id and m.destino_id is distinct from e.conta_id) then raise exception 'Movimento não liquidado na conta e data do extrato'; end if;
  if exists(select 1 from public.erp_conciliacoes where movimento_id=m.id and conta_id=e.conta_id and ativo) then raise exception 'Movimento já conciliado nesta conta'; end if;
  total:=total+case when m.conta_id=e.conta_id and m.tipo='Receita' then m.valor when m.conta_id=e.conta_id then -m.valor when m.tipo='Transferência' and m.destino_id=e.conta_id then m.valor else 0 end;
  qt:=qt+1;
 end loop;
 if qt<>cardinality(p_movimentos) or total<>e.valor then raise exception 'A soma líquida selecionada precisa corresponder exatamente ao valor do extrato'; end if;
 insert into public.erp_conciliacoes(lote,extrato_id,movimento_id,conta_id) select lote_id,e.id,x,e.conta_id from unnest(p_movimentos) as x;
 return lote_id;
end $$;
revoke execute on function public.erp_conciliar_extrato(uuid,uuid[]) from public,anon;
grant execute on function public.erp_conciliar_extrato(uuid,uuid[]) to authenticated;

create function public.erp_desfazer_conciliacao(p_extrato uuid,p_motivo text) returns integer
language plpgsql security invoker set search_path='' as $$
declare n integer; conta uuid;
begin
 if not public.has_role(auth.uid(),'admin'::public.app_role) then raise exception 'Acesso não autorizado'; end if;
 if p_motivo is null or length(trim(p_motivo))<3 then raise exception 'Informe o motivo da revisão'; end if;
 select conta_id into conta from public.erp_extrato_bancario where id=p_extrato;
 if not found then raise exception 'Extrato não encontrado'; end if;
 perform 1 from public.financeiro_contas where id=conta for update;
 update public.erp_conciliacoes set ativo=false,motivo_desfazer=trim(p_motivo) where extrato_id=p_extrato and ativo;
 get diagnostics n=row_count;
 return n;
end $$;
revoke execute on function public.erp_desfazer_conciliacao(uuid,text) from public,anon;
grant execute on function public.erp_desfazer_conciliacao(uuid,text) to authenticated;

-- Preserve a reconciled record until matching is undone with an explicit reason.
create function public.erp_proteger_movimento_conciliado() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if (new.tipo,new.valor,new.status,new.conta_id,new.destino_id,new.liquidacao,new.competencia) is distinct from (old.tipo,old.valor,old.status,old.conta_id,old.destino_id,old.liquidacao,old.competencia)
  and exists(select 1 from public.erp_conciliacoes where movimento_id=old.id and ativo) then
   raise exception 'Desfaça a conciliação antes de alterar os dados contábeis deste movimento';
 end if;
 if (new.tipo,new.valor,new.status,new.conta_id,new.destino_id,new.liquidacao,new.competencia) is distinct from (old.tipo,old.valor,old.status,old.conta_id,old.destino_id,old.liquidacao,old.competencia)
  and exists(select 1 from public.erp_recebiveis_vendas where taxa_movimento_id=old.id or (movimento_id=old.id and taxa_movimento_id is not null)) then
   raise exception 'Recebível liquidado com taxa vinculada exige revisão financeira específica';
 end if;
 if (new.tipo,new.valor,new.documento) is distinct from (old.tipo,old.valor,old.documento)
  and exists(select 1 from public.erp_recebiveis_vendas where movimento_id=old.id) then
   raise exception 'Valor, tipo e documento do recebível vinculado à venda não podem ser alterados';
 end if;
 return new;
end $$;
revoke execute on function public.erp_proteger_movimento_conciliado() from public,anon;
create trigger erp_proteger_conciliado before update on public.financeiro_movimentos for each row execute function public.erp_proteger_movimento_conciliado();
