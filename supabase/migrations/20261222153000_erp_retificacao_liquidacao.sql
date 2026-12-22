-- Correct bookkeeping errors only. A confirmed real refund uses the separate refunds workflow.
create table public.erp_retificacoes_liquidacao (
 id uuid primary key default gen_random_uuid(),
 repasse_id uuid unique references public.erp_repasses_adquirentes(id),
 referencia text not null check(length(trim(referencia)) between 3 and 300),
 motivo text not null check(length(trim(motivo)) between 3 and 1000),
 criado_por uuid not null,
 created_at timestamptz not null default clock_timestamp()
);
create table public.erp_retificacao_liquidacao_itens (
 id uuid primary key default gen_random_uuid(),
 retificacao_id uuid not null references public.erp_retificacoes_liquidacao(id),
 recebivel_id uuid not null references public.erp_recebiveis_vendas(id),
 movimento_id uuid not null references public.financeiro_movimentos(id),
 taxa_movimento_id uuid unique references public.financeiro_movimentos(id),
 anterior_recebivel jsonb not null,
 anterior_movimento jsonb not null,
 anterior_taxa jsonb,
 unique(retificacao_id,recebivel_id)
);
create index erp_retificacao_recebivel_idx on public.erp_retificacao_liquidacao_itens(recebivel_id);
do $$declare t text;begin
 foreach t in array array['erp_retificacoes_liquidacao','erp_retificacao_liquidacao_itens'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('create policy erp_retificacao_admin on public.%I for select to authenticated using(public.has_role(auth.uid(),''admin''::public.app_role))',t);
  execute format('create trigger erp_retificacao_audit after insert on public.%I for each row execute function financeiro_interno.registrar_alteracao()',t);
 end loop;
end $$;
alter table public.erp_repasses_adquirentes add column retificacao_id uuid unique references public.erp_retificacoes_liquidacao(id);
alter table public.erp_repasse_itens add column retificacao_id uuid references public.erp_retificacoes_liquidacao(id);
alter table public.erp_repasses_adquirentes drop constraint erp_repasses_adquirentes_extrato_id_key;
drop index public.erp_repasse_referencia;
create unique index erp_repasse_extrato_ativo on public.erp_repasses_adquirentes(extrato_id) where retificacao_id is null;
create unique index erp_repasse_referencia on public.erp_repasses_adquirentes(conta_id,lower(operadora),lower(referencia)) where retificacao_id is null;
alter table public.erp_repasse_itens drop constraint erp_repasse_itens_recebivel_id_key,drop constraint erp_repasse_itens_movimento_id_key;
create unique index erp_repasse_recebivel_ativo on public.erp_repasse_itens(recebivel_id) where retificacao_id is null;
create unique index erp_repasse_movimento_ativo on public.erp_repasse_itens(movimento_id) where retificacao_id is null;

-- Only an active repasse protects its current gross/fee links. Retired fees get
-- their own permanent protection below; old links are never deleted.
create or replace function financeiro_interno.proteger_repasse_adquirente() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.erp_repasse_itens where (movimento_id=old.id or taxa_movimento_id=old.id) and retificacao_id is null) then
  if tg_op='DELETE' then raise exception 'Movimento de repasse confirmado não pode ser apagado';end if;
  if (new.tipo,new.categoria,new.natureza,new.centro,new.valor,new.competencia,new.status,new.conta_id,new.destino_id,new.liquidacao,new.documento) is distinct from (old.tipo,old.categoria,old.natureza,old.centro,old.valor,old.competencia,old.status,old.conta_id,old.destino_id,old.liquidacao,old.documento) then raise exception 'Repasse confirmado exige revisão específica';end if;
 end if;
 if tg_op='DELETE' then return old;end if;return new;
end $$;
create or replace function financeiro_interno.proteger_recebivel_repasse() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.erp_repasse_itens where recebivel_id=old.id and retificacao_id is null) then raise exception 'Vínculo de recebível liquidado em repasse é imutável';end if;
 if tg_op='DELETE' then return old;end if;return new;
end $$;
-- Direct client writes cannot bypass the controlled settlement/reversal RPCs.
revoke insert,update on public.erp_recebiveis_vendas from authenticated;
revoke update(taxa_movimento_id) on public.erp_recebiveis_vendas from authenticated;
create function financeiro_interno.proteger_recebivel_direto() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if current_user in ('authenticated','anon') and exists(select 1 from public.erp_recebiveis_vendas where movimento_id=old.id or taxa_movimento_id=old.id) then
  if (new.tipo,new.valor,new.status,new.conta_id,new.destino_id,new.liquidacao,new.competencia,new.vencimento,new.categoria,new.natureza,new.centro,new.documento) is distinct from
     (old.tipo,old.valor,old.status,old.conta_id,old.destino_id,old.liquidacao,old.competencia,old.vencimento,old.categoria,old.natureza,old.centro,old.documento) then
    raise exception 'Movimento de recebível exige operação específica; não edite diretamente';end if;
 end if;return new;
end $$;
revoke execute on function financeiro_interno.proteger_recebivel_direto() from public,anon,authenticated;
create trigger erp_proteger_recebivel_direto before update on public.financeiro_movimentos for each row execute function financeiro_interno.proteger_recebivel_direto();
create function financeiro_interno.proteger_taxa_retificada() returns trigger language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.erp_retificacao_liquidacao_itens where taxa_movimento_id=old.id) then
  if tg_op='DELETE' then raise exception 'Taxa retificada não pode ser apagada';end if;
  if (to_jsonb(new)-'updated_at') is distinct from (to_jsonb(old)-'updated_at') then raise exception 'Taxa retificada preservada no histórico';end if;
 end if;
 if tg_op='DELETE' then return old;end if;return new;
end $$;
revoke execute on function financeiro_interno.proteger_taxa_retificada() from public,anon,authenticated;
create trigger erp_proteger_taxa_retificada before update or delete on public.financeiro_movimentos for each row execute function financeiro_interno.proteger_taxa_retificada();

create or replace function public.erp_gerar_recebiveis_venda(p_pedido uuid,p_parcelas jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare o public.pedidos%rowtype; linha jsonb; quantidade integer; total numeric; v numeric; venc date; mov uuid; n integer:=0; origem text;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado'; end if;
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

create or replace function public.erp_liquidar_recebivel(p_id uuid,p_conta uuid,p_data date,p_taxa numeric)
returns uuid language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare r public.erp_recebiveis_vendas%rowtype; m public.financeiro_movimentos%rowtype; taxa_id uuid;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado'; end if;
 perform 1 from public.financeiro_contas where id=p_conta and ativo for update;
 if not found then raise exception 'Conta inválida ou inativa';end if;
 select * into r from public.erp_recebiveis_vendas where id=p_id for update;
 if not found then raise exception 'Recebível não encontrado'; end if;
 select * into m from public.financeiro_movimentos where id=r.movimento_id for update;
 if not exists(select 1 from public.pedidos o where o.id=r.pedido_id and o.status='entregue') then raise exception 'Pedido não está entregue. Revise eventual cancelamento ou estorno'; end if;
 if m.status is distinct from 'Pendente' or r.taxa_movimento_id is not null then raise exception 'Recebível já liquidado, cancelado ou alterado'; end if;
 if m.tipo<>'Receita' or m.valor<>r.valor_bruto or m.documento is distinct from r.pedido_id::text then raise exception 'Lançamento divergente do recebível'; end if;
 if not exists(select 1 from public.financeiro_contas where id=p_conta and ativo) then raise exception 'Conta inválida ou inativa'; end if;
 if p_taxa is null or p_taxa::text in ('NaN','Infinity','-Infinity') or p_taxa<0 or p_taxa>=r.valor_bruto or p_taxa<>round(p_taxa,2) then raise exception 'Taxa inválida'; end if;
 if p_data is null or p_data<m.competencia or p_data>(now() at time zone 'America/Sao_Paulo')::date then raise exception 'Data da liquidação inválida'; end if;
 update public.financeiro_movimentos set status='Liquidado',liquidacao=p_data,conta_id=p_conta where id=m.id;
 if p_taxa>0 then
  insert into public.financeiro_movimentos(descricao,tipo,categoria,natureza,centro,valor,competencia,vencimento,status,conta_id,liquidacao,documento,observacao)
  values('Taxa retida - venda '||right(r.pedido_id::text,6)||' parcela '||r.parcela,'Despesa','Taxas de pagamento','Variável','Loja',p_taxa,m.competencia,p_data,'Liquidado',p_conta,p_data,r.pedido_id::text,'Taxa real descontada neste repasse.')
  returning id into taxa_id;
  update public.erp_recebiveis_vendas set taxa_movimento_id=taxa_id where id=r.id;
 end if;
 return m.id;
end $$;

create or replace function public.erp_liquidar_repasse_adquirente(p_extrato uuid,p_operadora text,p_referencia text,p_comprovante text,p_itens jsonb)
returns uuid language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare e public.erp_extrato_bancario%rowtype; c public.financeiro_contas%rowtype; r public.erp_recebiveis_vendas%rowtype; m public.financeiro_movimentos%rowtype; linha jsonb; taxa numeric; bruto numeric:=0; taxas numeric:=0; ids uuid[]:='{}'; novo uuid; lote uuid; dados jsonb:='[]'; dt date:=(now() at time zone 'America/Sao_Paulo')::date;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if coalesce(length(trim(p_operadora)),0) not between 2 and 100 or coalesce(length(trim(p_referencia)),0) not between 3 and 300 or coalesce(length(trim(p_comprovante)),0) not between 3 and 2000 then raise exception 'Informe operadora, referência e comprovante conferido';end if;
 if jsonb_typeof(p_itens) is distinct from 'array' or jsonb_array_length(p_itens) not between 1 and 50 then raise exception 'Selecione de 1 a 50 parcelas';end if;
 if (select count(distinct (x->>'recebivel_id')::uuid) from jsonb_array_elements(p_itens) x)<>jsonb_array_length(p_itens) then raise exception 'Recebíveis duplicados ou inválidos';end if;
 select * into e from public.erp_extrato_bancario where id=p_extrato;
 if not found or e.valor<=0 or e.valor::text in ('NaN','Infinity','-Infinity') or e.data>dt then raise exception 'Selecione crédito bancário válido';end if;
 select * into c from public.financeiro_contas where id=e.conta_id for update;
 if not found or not c.ativo or e.data<c.data_saldo then raise exception 'Conta inválida ou data anterior ao saldo inicial';end if;
 if exists(select 1 from public.erp_repasses_adquirentes where retificacao_id is null and (extrato_id=e.id or (conta_id=e.conta_id and lower(operadora)=lower(trim(p_operadora)) and lower(referencia)=lower(trim(p_referencia))))) then raise exception 'Repasse já registrado';end if;
 if exists(select 1 from public.erp_conciliacoes where extrato_id=e.id and ativo) then raise exception 'Linha já conciliada';end if;
 -- Lock all selected receivables/movements deterministically before the closing lock.
 perform 1 from public.erp_recebiveis_vendas where id in(select (x->>'recebivel_id')::uuid from jsonb_array_elements(p_itens) x) order by id for update;
 perform 1 from public.financeiro_movimentos where id in(select movimento_id from public.erp_recebiveis_vendas where id in(select (x->>'recebivel_id')::uuid from jsonb_array_elements(p_itens) x)) order by id for update;
 perform pg_advisory_xact_lock(66121930);
 if financeiro_interno.periodo_fechado(e.data) then raise exception 'Caixa do período fechado';end if;
 -- Validate every parcel, fee and date before creating any movement.
 for linha in select * from jsonb_array_elements(p_itens) loop
  select * into r from public.erp_recebiveis_vendas where id=(linha->>'recebivel_id')::uuid;
  if not found or r.taxa_movimento_id is not null or exists(select 1 from public.erp_repasse_itens where recebivel_id=r.id and retificacao_id is null) then raise exception 'Recebível inexistente ou já liquidado';end if;
  select * into m from public.financeiro_movimentos where id=r.movimento_id;
  if not found or m.status<>'Pendente' or m.tipo<>'Receita' or m.valor<>r.valor_bruto or m.documento is distinct from r.pedido_id::text or m.competencia>e.data or not exists(select 1 from public.pedidos where id=r.pedido_id and status='entregue') then raise exception 'Parcela indisponível, divergente ou posterior ao crédito';end if;
  if financeiro_interno.periodo_fechado(m.competencia) then raise exception 'Competência da venda fechada; revise antes da liquidação em lote';end if;
  taxa:=(linha->>'taxa')::numeric;
  if taxa is null or taxa::text in ('NaN','Infinity','-Infinity') or taxa<0 or taxa>=r.valor_bruto or taxa<>round(taxa,2) then raise exception 'Informe a taxa efetivamente retida de cada parcela';end if;
  bruto:=bruto+r.valor_bruto;taxas:=taxas+taxa;
 end loop;
 if bruto-taxas<>e.valor then raise exception 'Total líquido não corresponde exatamente ao crédito bancário';end if;
 for linha in select * from jsonb_array_elements(p_itens) order by (value->>'recebivel_id')::uuid loop
  select * into r from public.erp_recebiveis_vendas where id=(linha->>'recebivel_id')::uuid;
  taxa:=(linha->>'taxa')::numeric;
  perform public.erp_liquidar_recebivel(r.id,e.conta_id,e.data,taxa);
  select * into r from public.erp_recebiveis_vendas where id=r.id;
  ids:=array_append(ids,r.movimento_id);
  if r.taxa_movimento_id is not null then ids:=array_append(ids,r.taxa_movimento_id);end if;
  dados:=dados||jsonb_build_array(jsonb_build_object('id',r.id,'movimento_id',r.movimento_id,'taxa_movimento_id',r.taxa_movimento_id,'bruto',r.valor_bruto,'taxa',taxa));
 end loop;
 lote:=public.erp_conciliar_extrato(e.id,ids);
 insert into public.erp_repasses_adquirentes(extrato_id,conta_id,operadora,referencia,comprovante,data,bruto,taxas,liquido,lote_conciliacao,criado_por)
 values(e.id,e.conta_id,trim(p_operadora),trim(p_referencia),trim(p_comprovante),e.data,bruto,taxas,e.valor,lote,auth.uid()) returning id into novo;
 for linha in select * from jsonb_array_elements(dados) loop
  insert into public.erp_repasse_itens(repasse_id,recebivel_id,movimento_id,taxa_movimento_id,bruto,taxa)
  values(novo,(linha->>'id')::uuid,(linha->>'movimento_id')::uuid,(linha->>'taxa_movimento_id')::uuid,(linha->>'bruto')::numeric,(linha->>'taxa')::numeric);
 end loop;
 return novo;
end $$;

create function public.erp_retificar_liquidacao(p_recebivel uuid,p_repasse uuid,p_referencia text,p_motivo text)
returns uuid language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare ids uuid[]; grupo public.erp_repasses_adquirentes%rowtype;r public.erp_recebiveis_vendas%rowtype;m public.financeiro_movimentos%rowtype;t public.financeiro_movimentos%rowtype;
 conta uuid;novo uuid; dado jsonb; fotos jsonb:='[]';rec uuid;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if (p_recebivel is null)=(p_repasse is null) or coalesce(length(trim(p_referencia)),0) not between 3 and 300 or coalesce(length(trim(p_motivo)),0) not between 3 and 1000 then raise exception 'Selecione parcela ou repasse e informe referência e motivo';end if;
 if p_repasse is not null then
  select * into grupo from public.erp_repasses_adquirentes where id=p_repasse and retificacao_id is null;
  if not found then raise exception 'Repasse não encontrado ou já retificado';end if;
  conta:=grupo.conta_id;
  select array_agg(recebivel_id order by recebivel_id) into ids from public.erp_repasse_itens where repasse_id=p_repasse and retificacao_id is null;
 else
  ids:=array[p_recebivel];
  select m1.conta_id into conta from public.erp_recebiveis_vendas r1 join public.financeiro_movimentos m1 on m1.id=r1.movimento_id where r1.id=p_recebivel;
 end if;
 if conta is null or coalesce(cardinality(ids),0)=0 then raise exception 'Nenhuma liquidação válida';end if;
 perform 1 from public.financeiro_contas where id=conta for update;
 if p_repasse is not null then
  perform 1 from public.erp_repasses_adquirentes where id=p_repasse and retificacao_id is null for update;
  if not found then raise exception 'Repasse já retificado';end if;
 end if;
 perform 1 from public.erp_recebiveis_vendas where id=any(ids) order by id for update;
 perform 1 from public.financeiro_movimentos where id in(select movimento_id from public.erp_recebiveis_vendas where id=any(ids) union select taxa_movimento_id from public.erp_recebiveis_vendas where id=any(ids)) order by id for update;
 perform pg_advisory_xact_lock(66121930);
 foreach rec in array ids loop
  select * into r from public.erp_recebiveis_vendas where id=rec;
  if not found then raise exception 'Recebível inexistente';end if;
  select * into m from public.financeiro_movimentos where id=r.movimento_id;
  if not found or m.status<>'Liquidado' or m.tipo<>'Receita' or m.conta_id is distinct from conta or m.valor<>r.valor_bruto or m.documento is distinct from r.pedido_id::text then raise exception 'Recebível não liquidado ou divergente';end if;
  if p_repasse is null and exists(select 1 from public.erp_repasse_itens where recebivel_id=r.id and retificacao_id is null) then raise exception 'Parcela pertence a repasse agrupado; retifique o lote inteiro';end if;
  if p_repasse is not null and not exists(select 1 from public.erp_repasse_itens where repasse_id=p_repasse and recebivel_id=r.id and movimento_id=m.id and taxa_movimento_id is not distinct from r.taxa_movimento_id and bruto=r.valor_bruto and retificacao_id is null) then raise exception 'Vínculo de repasse divergente';end if;
  if exists(select 1 from public.erp_estornos_recebiveis where recebivel_id=r.id) then raise exception 'Recebível possui estorno/cancelamento; revisão específica necessária';end if;
  if exists(select 1 from public.erp_conciliacoes where movimento_id in(m.id,r.taxa_movimento_id) and ativo) then raise exception 'Desfaça todas as conciliações destes movimentos antes da retificação';end if;
  if financeiro_interno.periodo_fechado(m.competencia) or financeiro_interno.periodo_fechado(m.liquidacao) then raise exception 'Competência ou caixa fechado; reabra antes de corrigir';end if;
  t:=null;
  if r.taxa_movimento_id is not null then
   select * into t from public.financeiro_movimentos where id=r.taxa_movimento_id;
   if not found or t.status<>'Liquidado' or t.tipo<>'Despesa' or t.conta_id is distinct from conta or t.liquidacao is distinct from m.liquidacao or t.categoria<>'Taxas de pagamento' then raise exception 'Taxa vinculada divergente';end if;
   if financeiro_interno.periodo_fechado(t.competencia) or financeiro_interno.periodo_fechado(t.liquidacao) then raise exception 'Período de taxa fechado';end if;
  end if;
  fotos:=fotos||jsonb_build_array(jsonb_build_object('r',to_jsonb(r),'m',to_jsonb(m),'t',case when t.id is null then null else to_jsonb(t) end));
 end loop;
 insert into public.erp_retificacoes_liquidacao(repasse_id,referencia,motivo,criado_por) values(p_repasse,trim(p_referencia),trim(p_motivo),auth.uid()) returning id into novo;
 if p_repasse is not null then
  update public.erp_repasses_adquirentes set retificacao_id=novo where id=p_repasse;
  update public.erp_repasse_itens set retificacao_id=novo where repasse_id=p_repasse and retificacao_id is null;
 end if;
 for dado in select value from jsonb_array_elements(fotos) loop
  update public.erp_recebiveis_vendas set taxa_movimento_id=null where id=(dado->'r'->>'id')::uuid;
  update public.financeiro_movimentos set status='Pendente',liquidacao=null,conta_id=null,observacao=concat_ws(' | ',observacao,'Retificação de baixa '||novo::text) where id=(dado->'m'->>'id')::uuid;
  if dado->'t'->>'id' is not null then
   update public.financeiro_movimentos set status='Cancelado',liquidacao=null,conta_id=null,observacao=concat_ws(' | ',observacao,'Taxa cancelada por retificação '||novo::text) where id=(dado->'t'->>'id')::uuid;
  end if;
  insert into public.erp_retificacao_liquidacao_itens(retificacao_id,recebivel_id,movimento_id,taxa_movimento_id,anterior_recebivel,anterior_movimento,anterior_taxa)
  values(novo,(dado->'r'->>'id')::uuid,(dado->'m'->>'id')::uuid,(dado->'t'->>'id')::uuid,dado->'r',dado->'m',nullif(dado->'t','null'::jsonb));
 end loop;
 return novo;
end $$;
revoke execute on function public.erp_retificar_liquidacao(uuid,uuid,text,text) from public,anon;
grant execute on function public.erp_retificar_liquidacao(uuid,uuid,text,text) to authenticated;
