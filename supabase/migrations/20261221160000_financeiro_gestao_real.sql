-- Additive migration: no writes to orders, inventory or existing cost simulations.
create table public.financeiro_contas (
  id uuid primary key default gen_random_uuid(),
  nome text not null unique check (length(trim(nome)) > 0),
  tipo text not null check (tipo in ('Banco','Caixa','Carteira digital','Aplicação','Outro')),
  saldo_inicial numeric(14,2) not null default 0,
  data_saldo date not null,
  ativo boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.financeiro_movimentos (
  id uuid primary key default gen_random_uuid(),
  descricao text not null check (length(trim(descricao)) > 0),
  tipo text not null check (tipo in ('Receita','Despesa','Transferência')),
  categoria text not null check (length(trim(categoria)) > 0),
  natureza text not null check (natureza in ('Fixa','Variável','Não operacional')),
  centro text not null check (centro in ('Loja','Cozinha','Administrativo','Compartilhado')),
  valor numeric(14,2) not null check (valor > 0),
  competencia date not null,
  vencimento date not null,
  liquidacao date,
  status text not null default 'Pendente' check (status in ('Pendente','Liquidado','Cancelado')),
  conta_id uuid references public.financeiro_contas(id),
  destino_id uuid references public.financeiro_contas(id),
  documento text,
  observacao text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((status = 'Liquidado' and liquidacao is not null and conta_id is not null)
     or (status <> 'Liquidado' and liquidacao is null)),
  check ((tipo = 'Transferência' and conta_id is not null and destino_id is not null and destino_id <> conta_id)
     or (tipo <> 'Transferência' and destino_id is null))
);
create index financeiro_movimentos_competencia_idx on public.financeiro_movimentos(competencia);
create index financeiro_movimentos_liquidacao_idx on public.financeiro_movimentos(liquidacao);
create index financeiro_movimentos_vencimento_idx on public.financeiro_movimentos(vencimento) where status = 'Pendente';

create table public.financeiro_taxas (
  id uuid primary key default gen_random_uuid(),
  operadora text not null check (length(trim(operadora)) > 0),
  modalidade text not null check (modalidade in ('Pix','Débito','Crédito','Vale alimentação','Link','Outro')),
  parcelas integer not null default 1 check (parcelas between 1 and 48),
  percentual numeric(7,4) not null check (percentual >= 0 and percentual <= 100),
  tarifa_fixa numeric(12,2) not null default 0 check (tarifa_fixa >= 0),
  dias_repasse integer not null default 0 check (dias_repasse >= 0),
  vigencia date not null,
  ativo boolean not null default true,
  unique(operadora,modalidade,parcelas,vigencia)
);

do $$
declare t text;
begin
  foreach t in array array['financeiro_contas','financeiro_movimentos','financeiro_taxas'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update on public.%I to authenticated', t);
    execute format('create policy financeiro_admin on public.%I for all to authenticated using (public.has_role(auth.uid(), ''admin''::public.app_role)) with check (public.has_role(auth.uid(), ''admin''::public.app_role))', t);
  end loop;
end $$;

-- An opening balance represents the start of its specified day.
-- Prevent settlements before either account opening or in the future.
create function public.financeiro_validar_movimento() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.status = 'Liquidado' then
    if new.liquidacao > (now() at time zone 'America/Sao_Paulo')::date then
      raise exception 'Liquidação não pode ser futura.';
    end if;
    if exists (select 1 from public.financeiro_contas c where c.id in (new.conta_id,new.destino_id) and c.data_saldo > new.liquidacao) then
      raise exception 'Liquidação anterior à data do saldo inicial.';
    end if;
  end if;
  new.updated_at := now();
  return new;
end $$;
revoke execute on function public.financeiro_validar_movimento() from public, anon;
create trigger financeiro_validar_movimento before insert or update on public.financeiro_movimentos for each row execute function public.financeiro_validar_movimento();

-- Preserve account balance history once a movement exists.
create function public.financeiro_validar_conta() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if (new.data_saldo,new.saldo_inicial) is distinct from (old.data_saldo,old.saldo_inicial)
    and exists (select 1 from public.financeiro_movimentos m where m.conta_id=old.id or m.destino_id=old.id) then
    raise exception 'Saldo inicial bloqueado após lançamento. Registre um ajuste identificado.';
  end if;
  return new;
end $$;
revoke execute on function public.financeiro_validar_conta() from public, anon;
create trigger financeiro_validar_conta before update on public.financeiro_contas for each row execute function public.financeiro_validar_conta();

-- Administrative audit trail, read-only to the application. No browser writes.
create table public.financeiro_auditoria_real (
  id uuid primary key default gen_random_uuid(),
  tabela text not null,
  registro_id uuid not null,
  operacao text not null,
  anterior jsonb,
  posterior jsonb not null,
  responsavel uuid,
  created_at timestamptz not null default now()
);
alter table public.financeiro_auditoria_real enable row level security;
revoke all on public.financeiro_auditoria_real from public, anon, authenticated;
grant select on public.financeiro_auditoria_real to authenticated;
create policy financeiro_auditoria_admin on public.financeiro_auditoria_real for select to authenticated using (public.has_role(auth.uid(),'admin'::public.app_role));
create schema if not exists financeiro_interno;
revoke all on schema financeiro_interno from public, anon, authenticated;
create function financeiro_interno.registrar_alteracao() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is not null and not public.has_role(auth.uid(),'admin'::public.app_role) then
    raise exception 'Acesso financeiro não autorizado.';
  end if;
  insert into public.financeiro_auditoria_real(tabela,registro_id,operacao,anterior,posterior,responsavel)
  values (TG_TABLE_NAME,new.id,TG_OP,case when TG_OP='UPDATE' then to_jsonb(old) else null end,to_jsonb(new),auth.uid());
  return new;
end $$;
revoke execute on function financeiro_interno.registrar_alteracao() from public, anon, authenticated;
create trigger financeiro_auditoria_contas after insert or update on public.financeiro_contas for each row execute function financeiro_interno.registrar_alteracao();
create trigger financeiro_auditoria_movimentos after insert or update on public.financeiro_movimentos for each row execute function financeiro_interno.registrar_alteracao();
create trigger financeiro_auditoria_taxas after insert or update on public.financeiro_taxas for each row execute function financeiro_interno.registrar_alteracao();
