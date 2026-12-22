-- Financial close freezes ledger and CMV for past periods; does not certify fiscal books.
create table public.erp_fechamentos (
 id uuid primary key default gen_random_uuid(),
 mes date not null check(extract(day from mes)=1),
 resumo jsonb not null,
 observacao text not null check(length(trim(observacao))>=3),
 aberto_em timestamptz,
 motivo_reabertura text,
 created_at timestamptz not null default now()
);
create unique index erp_fechamento_ativo on public.erp_fechamentos(mes) where aberto_em is null;
alter table public.erp_fechamentos enable row level security;
revoke all on public.erp_fechamentos from public,anon,authenticated;
grant select on public.erp_fechamentos to authenticated;
create policy erp_admin on public.erp_fechamentos for select to authenticated using(public.has_role(auth.uid(),'admin'::public.app_role));
create trigger erp_audit after insert or update on public.erp_fechamentos for each row execute function financeiro_interno.registrar_alteracao();

-- Serialize closing and monetary changes for consistent snapshots. Keep permission
-- checks in the public entry points; private helper is not executable by clients.
create function financeiro_interno.periodo_fechado(p_data date) returns boolean
language sql volatile security definer set search_path='' as $$
 select exists(select 1 from public.erp_fechamentos f where f.mes=date_trunc('month',p_data)::date and f.aberto_em is null)
$$;
revoke execute on function financeiro_interno.periodo_fechado(date) from public,anon,authenticated;

create function financeiro_interno.bloquear_fechamento() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 perform pg_advisory_xact_lock(66121930);
 if TG_TABLE_NAME='financeiro_movimentos' then
  if TG_OP='INSERT' then
   if financeiro_interno.periodo_fechado(new.competencia) or financeiro_interno.periodo_fechado(new.liquidacao) then raise exception 'Período financeiro fechado; reabra antes de lançar';end if;
  elsif TG_OP='UPDATE' then
   if (new.tipo,new.categoria,new.natureza,new.centro,new.valor,new.competencia,new.status='Cancelado') is distinct from (old.tipo,old.categoria,old.natureza,old.centro,old.valor,old.competencia,old.status='Cancelado')
     and (financeiro_interno.periodo_fechado(old.competencia) or financeiro_interno.periodo_fechado(new.competencia)) then raise exception 'Competência fechada';end if;
   if (new.tipo,new.valor,new.status,new.liquidacao,new.conta_id,new.destino_id) is distinct from (old.tipo,old.valor,old.status,old.liquidacao,old.conta_id,old.destino_id)
     and (financeiro_interno.periodo_fechado(old.liquidacao) or financeiro_interno.periodo_fechado(new.liquidacao)) then raise exception 'Caixa do período fechado';end if;
  else
   if financeiro_interno.periodo_fechado(old.competencia) or financeiro_interno.periodo_fechado(old.liquidacao) then raise exception 'Período financeiro fechado';end if;
  end if;
 else
  if TG_OP='INSERT' then
   if financeiro_interno.periodo_fechado(new.competencia) then raise exception 'CMV do período fechado';end if;
  elsif TG_OP='UPDATE' then
   if financeiro_interno.periodo_fechado(old.competencia) or financeiro_interno.periodo_fechado(new.competencia) then raise exception 'CMV do período fechado';end if;
  else
   if financeiro_interno.periodo_fechado(old.competencia) then raise exception 'CMV do período fechado';end if;
  end if;
 end if;
 if TG_OP='DELETE' then return old;end if;
 return new;
end $$;
revoke execute on function financeiro_interno.bloquear_fechamento() from public,anon,authenticated;
create trigger erp_bloquear_periodo before insert or update or delete on public.financeiro_movimentos for each row execute function financeiro_interno.bloquear_fechamento();
create trigger erp_bloquear_cmv_periodo before insert or update or delete on public.erp_cmv_vendas for each row execute function financeiro_interno.bloquear_fechamento();

create function public.erp_fechar_mes(p_mes date,p_obs text) returns uuid
language plpgsql security definer set search_path='' as $$
declare fim date; dados jsonb; novo uuid; custo numeric;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if p_mes is null or extract(day from p_mes)<>1 or p_mes>=date_trunc('month',now() at time zone 'America/Sao_Paulo')::date then raise exception 'Somente meses completos anteriores ao atual';end if;
 if coalesce(length(trim(p_obs)),0)<3 then raise exception 'Informe confirmação da revisão financeira';end if;
 perform pg_advisory_xact_lock(66121930);
 if financeiro_interno.periodo_fechado(p_mes) then raise exception 'Mês já fechado';end if;
 fim:=(p_mes+interval '1 month')::date;
 select coalesce(sum(custo_materiais_embalagem),0) into custo from public.erp_cmv_vendas c join public.pedidos o on o.id=c.pedido_id where c.estornado_at is null and c.competencia>=p_mes and c.competencia<fim and o.status='entregue';
 select jsonb_build_object(
 'receitas',coalesce(sum(valor) filter(where tipo='Receita' and status<>'Cancelado' and competencia>=p_mes and competencia<fim),0),
 'despesas',coalesce(sum(valor) filter(where tipo='Despesa' and status<>'Cancelado' and competencia>=p_mes and competencia<fim),0),
 'compras_excluidas',coalesce(sum(valor) filter(where tipo='Despesa' and categoria in ('Ingredientes e insumos','Embalagens') and status<>'Cancelado' and competencia>=p_mes and competencia<fim),0),
 'recebido',coalesce(sum(valor) filter(where tipo='Receita' and status='Liquidado' and liquidacao>=p_mes and liquidacao<fim),0),
 'pago',coalesce(sum(valor) filter(where tipo='Despesa' and status='Liquidado' and liquidacao>=p_mes and liquidacao<fim),0),
 'cmv_confirmado',custo,
 'registros',count(*) filter(where competencia>=p_mes and competencia<fim)
 ) into dados from public.financeiro_movimentos where (competencia>=p_mes and competencia<fim) or (liquidacao>=p_mes and liquidacao<fim);
 insert into public.erp_fechamentos(mes,resumo,observacao) values(p_mes,dados,trim(p_obs)) returning id into novo;
 return novo;
end $$;
revoke execute on function public.erp_fechar_mes(date,text) from public,anon;
grant execute on function public.erp_fechar_mes(date,text) to authenticated;
create function public.erp_reabrir_mes(p_id uuid,p_motivo text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if coalesce(length(trim(p_motivo)),0)<3 then raise exception 'Informe motivo da reabertura';end if;
 perform pg_advisory_xact_lock(66121930);
 update public.erp_fechamentos set aberto_em=now(),motivo_reabertura=trim(p_motivo) where id=p_id and aberto_em is null;
 if not found then raise exception 'Fechamento não encontrado ou já reaberto';end if;
end $$;
revoke execute on function public.erp_reabrir_mes(uuid,text) from public,anon;
grant execute on function public.erp_reabrir_mes(uuid,text) to authenticated;
