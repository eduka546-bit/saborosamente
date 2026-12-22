-- Confirmed refunds are new opposing movements on their actual date, not edits
-- of prior cash settlements. Unpaid receivables can be cancelled without cash.
create table public.erp_estornos_recebiveis (
 id uuid primary key default gen_random_uuid(),
 recebivel_id uuid not null references public.erp_recebiveis_vendas(id),
 tipo text not null check(tipo in ('Cancelamento pendente','Estorno confirmado')),
 data date not null,
 valor numeric(14,2) not null check(valor>0),
 taxa_devolvida numeric(14,2) not null default 0 check(taxa_devolvida>=0),
 referencia text not null check(length(trim(referencia)) between 3 and 300),
 motivo text not null check(length(trim(motivo))>=3),
 movimento_id uuid unique references public.financeiro_movimentos(id),
 taxa_movimento_id uuid unique references public.financeiro_movimentos(id),
 created_at timestamptz not null default now(),
 check((tipo='Cancelamento pendente' and movimento_id is null and taxa_movimento_id is null and taxa_devolvida=0) or
 (tipo='Estorno confirmado' and movimento_id is not null and ((taxa_devolvida=0 and taxa_movimento_id is null) or (taxa_devolvida>0 and taxa_movimento_id is not null))))
);
create unique index erp_estorno_referencia on public.erp_estornos_recebiveis(recebivel_id,lower(referencia));
alter table public.erp_estornos_recebiveis enable row level security;
revoke all on public.erp_estornos_recebiveis from public,anon,authenticated;
grant select on public.erp_estornos_recebiveis to authenticated;
create policy erp_admin on public.erp_estornos_recebiveis for select to authenticated using(public.has_role(auth.uid(),'admin'::public.app_role));
create trigger erp_audit after insert on public.erp_estornos_recebiveis for each row execute function financeiro_interno.registrar_alteracao();

create function public.erp_cancelar_recebivel_pendente(p_id uuid,p_referencia text,p_motivo text) returns uuid
language plpgsql security definer set search_path='' as $$
declare r public.erp_recebiveis_vendas%rowtype; m public.financeiro_movimentos%rowtype; novo uuid;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if coalesce(length(trim(p_motivo)),0)<3 or coalesce(length(trim(p_referencia)),0) not between 3 and 300 then raise exception 'Informe referência e motivo';end if;
 select * into r from public.erp_recebiveis_vendas where id=p_id for update;
 if not found then raise exception 'Recebível inexistente';end if;
 select * into m from public.financeiro_movimentos where id=r.movimento_id for update;
 if not found or m.status is distinct from 'Pendente' or r.taxa_movimento_id is not null then raise exception 'Somente recebíveis ainda não pagos podem ser cancelados';end if;
 if exists(select 1 from public.erp_estornos_recebiveis where recebivel_id=r.id) then raise exception 'Recebível já revisado';end if;
 update public.financeiro_movimentos set status='Cancelado',observacao=coalesce(observacao,'')||' | Cancelamento: '||trim(p_motivo) where id=m.id;
 insert into public.erp_estornos_recebiveis(recebivel_id,tipo,data,valor,referencia,motivo)
 values(r.id,'Cancelamento pendente',(now() at time zone 'America/Sao_Paulo')::date,r.valor_bruto,trim(p_referencia),trim(p_motivo)) returning id into novo;
 return novo;
end $$;
revoke execute on function public.erp_cancelar_recebivel_pendente(uuid,text,text) from public,anon;
grant execute on function public.erp_cancelar_recebivel_pendente(uuid,text,text) to authenticated;

create function public.erp_registrar_estorno_recebivel(p_id uuid,p_conta uuid,p_data date,p_valor numeric,p_taxa numeric,p_referencia text,p_motivo text) returns uuid
language plpgsql security definer set search_path='' as $$
declare r public.erp_recebiveis_vendas%rowtype; m public.financeiro_movimentos%rowtype; t public.financeiro_movimentos%rowtype; v_anterior numeric; taxa_anterior numeric; mov uuid; taxa_mov uuid; novo uuid;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if coalesce(length(trim(p_motivo)),0)<3 or coalesce(length(trim(p_referencia)),0) not between 3 and 300 then raise exception 'Informe referência e motivo';end if;
 if p_valor is null or p_valor<=0 or p_valor<>round(p_valor,2) or p_taxa is null or p_taxa<0 or p_taxa<>round(p_taxa,2) then raise exception 'Valores inválidos';end if;
 select * into r from public.erp_recebiveis_vendas where id=p_id for update;
 if not found then raise exception 'Recebível inexistente';end if;
 select * into m from public.financeiro_movimentos where id=r.movimento_id for update;
 if not found or m.status is distinct from 'Liquidado' or m.tipo<>'Receita' or m.valor<>r.valor_bruto then raise exception 'Recebível não liquidado ou divergente';end if;
 if p_data is null or p_data<m.liquidacao or p_data>(now() at time zone 'America/Sao_Paulo')::date then raise exception 'Data de devolução inválida';end if;
 if not exists(select 1 from public.financeiro_contas where id=p_conta and ativo) then raise exception 'Conta inválida ou inativa';end if;
 select coalesce(sum(valor),0),coalesce(sum(taxa_devolvida),0) into v_anterior,taxa_anterior from public.erp_estornos_recebiveis where recebivel_id=r.id and tipo='Estorno confirmado';
 if v_anterior+p_valor>r.valor_bruto then raise exception 'Estorno excede o valor recebido';end if;
 if p_taxa>0 then
  select * into t from public.financeiro_movimentos where id=r.taxa_movimento_id for update;
  if not found or t.status<>'Liquidado' or t.tipo<>'Despesa' or taxa_anterior+p_taxa>t.valor then raise exception 'Taxa devolvida excede a taxa efetivamente registrada';end if;
 end if;
 if exists(select 1 from public.erp_estornos_recebiveis where recebivel_id=r.id and lower(referencia)=lower(trim(p_referencia))) then raise exception 'Referência de estorno já registrada';end if;
 insert into public.financeiro_movimentos(descricao,tipo,categoria,natureza,centro,valor,competencia,vencimento,status,conta_id,liquidacao,documento,observacao)
 values('Estorno venda '||right(r.pedido_id::text,6)||' parcela '||r.parcela,'Despesa','Estorno de vendas','Variável','Loja',p_valor,p_data,p_data,'Liquidado',p_conta,p_data,trim(p_referencia),trim(p_motivo)) returning id into mov;
 if p_taxa>0 then
  insert into public.financeiro_movimentos(descricao,tipo,categoria,natureza,centro,valor,competencia,vencimento,status,conta_id,liquidacao,documento,observacao)
  values('Devolução de taxa '||right(r.pedido_id::text,6)||' parcela '||r.parcela,'Receita','Estorno de taxas','Variável','Loja',p_taxa,p_data,p_data,'Liquidado',p_conta,p_data,trim(p_referencia),trim(p_motivo)) returning id into taxa_mov;
 end if;
 insert into public.erp_estornos_recebiveis(recebivel_id,tipo,data,valor,taxa_devolvida,referencia,motivo,movimento_id,taxa_movimento_id)
 values(r.id,'Estorno confirmado',p_data,p_valor,p_taxa,trim(p_referencia),trim(p_motivo),mov,taxa_mov) returning id into novo;
 return novo;
end $$;
revoke execute on function public.erp_registrar_estorno_recebivel(uuid,uuid,date,numeric,numeric,text,text) from public,anon;
grant execute on function public.erp_registrar_estorno_recebivel(uuid,uuid,date,numeric,numeric,text,text) to authenticated;

-- Keep source and refund bookkeeping immutable once an auditable refund exists.
create function financeiro_interno.proteger_estorno_recebivel() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if (new.tipo,new.valor,new.status,new.conta_id,new.destino_id,new.liquidacao,new.competencia,new.categoria,new.natureza,new.centro,new.documento) is distinct from
 (old.tipo,old.valor,old.status,old.conta_id,old.destino_id,old.liquidacao,old.competencia,old.categoria,old.natureza,old.centro,old.documento)
 and exists(select 1 from public.erp_estornos_recebiveis e join public.erp_recebiveis_vendas r on r.id=e.recebivel_id where old.id in(e.movimento_id,e.taxa_movimento_id,r.movimento_id,r.taxa_movimento_id)) then
  raise exception 'Movimento vinculado a estorno/cancelamento auditado; revisão específica necessária';
 end if;
 return new;
end $$;
revoke execute on function financeiro_interno.proteger_estorno_recebivel() from public,anon,authenticated;
create trigger erp_proteger_estorno before update on public.financeiro_movimentos for each row execute function financeiro_interno.proteger_estorno_recebivel();
