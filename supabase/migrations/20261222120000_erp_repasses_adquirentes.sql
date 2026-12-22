-- Atomic settlement and matching of already received operator deposits.
-- No payment initiation, provider API, fee estimate or automatic guessing.
create table public.erp_repasses_adquirentes (
 id uuid primary key default gen_random_uuid(),
 extrato_id uuid not null unique references public.erp_extrato_bancario(id),
 conta_id uuid not null references public.financeiro_contas(id),
 operadora text not null check(length(trim(operadora)) between 2 and 100),
 referencia text not null check(length(trim(referencia)) between 3 and 300),
 comprovante text not null check(length(trim(comprovante)) between 3 and 2000),
 data date not null,
 bruto numeric(14,2) not null check(bruto>0),
 taxas numeric(14,2) not null check(taxas>=0 and taxas<bruto),
 liquido numeric(14,2) not null check(liquido=bruto-taxas),
 lote_conciliacao uuid not null,
 criado_por uuid not null,
 created_at timestamptz not null default now()
);
create unique index erp_repasse_referencia on public.erp_repasses_adquirentes(conta_id,lower(operadora),lower(referencia));
create table public.erp_repasse_itens (
 id uuid primary key default gen_random_uuid(),
 repasse_id uuid not null references public.erp_repasses_adquirentes(id),
 recebivel_id uuid not null unique references public.erp_recebiveis_vendas(id),
 movimento_id uuid not null unique references public.financeiro_movimentos(id),
 taxa_movimento_id uuid unique references public.financeiro_movimentos(id),
 bruto numeric(14,2) not null check(bruto>0),
 taxa numeric(14,2) not null check(taxa>=0 and taxa<bruto),
 check((taxa=0 and taxa_movimento_id is null) or (taxa>0 and taxa_movimento_id is not null))
);
do $$ declare t text; begin
 foreach t in array array['erp_repasses_adquirentes','erp_repasse_itens'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('create policy erp_admin on public.%I for select to authenticated using(public.has_role(auth.uid(),''admin''::public.app_role))',t);
  execute format('create trigger erp_audit after insert on public.%I for each row execute function financeiro_interno.registrar_alteracao()',t);
 end loop;
end $$;

create function public.erp_liquidar_repasse_adquirente(p_extrato uuid,p_operadora text,p_referencia text,p_comprovante text,p_itens jsonb)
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
 if exists(select 1 from public.erp_repasses_adquirentes where extrato_id=e.id or (conta_id=e.conta_id and lower(operadora)=lower(trim(p_operadora)) and lower(referencia)=lower(trim(p_referencia)))) then raise exception 'Repasse já registrado';end if;
 if exists(select 1 from public.erp_conciliacoes where extrato_id=e.id and ativo) then raise exception 'Linha já conciliada';end if;
 -- Lock all selected receivables/movements deterministically before the closing lock.
 perform 1 from public.erp_recebiveis_vendas where id in(select (x->>'recebivel_id')::uuid from jsonb_array_elements(p_itens) x) order by id for update;
 perform 1 from public.financeiro_movimentos where id in(select movimento_id from public.erp_recebiveis_vendas where id in(select (x->>'recebivel_id')::uuid from jsonb_array_elements(p_itens) x)) order by id for update;
 perform pg_advisory_xact_lock(66121930);
 if financeiro_interno.periodo_fechado(e.data) then raise exception 'Caixa do período fechado';end if;
 -- Validate every parcel, fee and date before creating any movement.
 for linha in select * from jsonb_array_elements(p_itens) loop
  select * into r from public.erp_recebiveis_vendas where id=(linha->>'recebivel_id')::uuid;
  if not found or r.taxa_movimento_id is not null or exists(select 1 from public.erp_repasse_itens where recebivel_id=r.id) then raise exception 'Recebível inexistente ou já liquidado';end if;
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
revoke execute on function public.erp_liquidar_repasse_adquirente(uuid,text,text,text,jsonb) from public,anon;
grant execute on function public.erp_liquidar_repasse_adquirente(uuid,text,text,text,jsonb) to authenticated;

-- Undoing reconciliation does not undo the actual settlement. Protect source
-- entries even with zero fees and while the bank link is inactive.
create function financeiro_interno.proteger_repasse_adquirente() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.erp_repasse_itens where movimento_id=old.id or taxa_movimento_id=old.id) then
  if tg_op='DELETE' then raise exception 'Movimento de repasse confirmado não pode ser apagado';end if;
  if (new.tipo,new.categoria,new.natureza,new.centro,new.valor,new.competencia,new.status,new.conta_id,new.destino_id,new.liquidacao,new.documento) is distinct from (old.tipo,old.categoria,old.natureza,old.centro,old.valor,old.competencia,old.status,old.conta_id,old.destino_id,old.liquidacao,old.documento) then raise exception 'Repasse confirmado exige revisão específica; preserve o histórico';end if;
 end if;
 if tg_op='DELETE' then return old;end if;
 return new;
end $$;
revoke execute on function financeiro_interno.proteger_repasse_adquirente() from public,anon,authenticated;
create trigger erp_proteger_repasse before update or delete on public.financeiro_movimentos for each row execute function financeiro_interno.proteger_repasse_adquirente();

create function financeiro_interno.proteger_recebivel_repasse() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.erp_repasse_itens where recebivel_id=old.id) then raise exception 'Vínculo de recebível liquidado em repasse é imutável';end if;
 if tg_op='DELETE' then return old;end if;
 return new;
end $$;
revoke execute on function financeiro_interno.proteger_recebivel_repasse() from public,anon,authenticated;
create trigger erp_proteger_recebivel_repasse before update or delete on public.erp_recebiveis_vendas for each row execute function financeiro_interno.proteger_recebivel_repasse();
