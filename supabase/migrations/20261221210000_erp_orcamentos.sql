-- Managerial budget, not a cash movement or forecast of actual sales.
create table public.erp_orcamentos (
 id uuid primary key default gen_random_uuid(),
 mes date not null check(extract(day from mes)=1),
 tipo text not null check(tipo in ('Receita','Despesa')),
 categoria text not null check(length(trim(categoria)) between 1 and 100),
 centro text not null check(centro in ('Loja','Cozinha','Administrativo','Compartilhado')),
 meta numeric(14,2) not null check(meta>=0),
 justificativa text not null check(length(trim(justificativa))>=3),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(mes,tipo,categoria,centro)
);
alter table public.erp_orcamentos enable row level security;
revoke all on public.erp_orcamentos from public,anon,authenticated;
grant select on public.erp_orcamentos to authenticated;
create policy erp_admin on public.erp_orcamentos for select to authenticated using(public.has_role(auth.uid(),'admin'::public.app_role));
create trigger erp_audit after insert or update on public.erp_orcamentos for each row execute function financeiro_interno.registrar_alteracao();
create function public.erp_salvar_orcamento(p_mes date,p_tipo text,p_categoria text,p_centro text,p_meta numeric,p_justificativa text) returns uuid
language plpgsql security definer set search_path='' as $$
declare novo uuid;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if p_mes is null or extract(day from p_mes)<>1 or p_meta is null or p_meta<0 or p_meta<>round(p_meta,2) or coalesce(length(trim(p_justificativa)),0)<3 then raise exception 'Mês, meta ou justificativa inválidos';end if;
 perform pg_advisory_xact_lock(66121930);
 if financeiro_interno.periodo_fechado(p_mes) then raise exception 'Mês fechado; reabra para alterar a meta';end if;
 insert into public.erp_orcamentos(mes,tipo,categoria,centro,meta,justificativa) values(p_mes,p_tipo,trim(p_categoria),p_centro,p_meta,trim(p_justificativa))
 on conflict(mes,tipo,categoria,centro) do update set meta=excluded.meta,justificativa=excluded.justificativa,updated_at=now() returning id into novo;
 return novo;
end $$;
revoke execute on function public.erp_salvar_orcamento(date,text,text,text,numeric,text) from public,anon;
grant execute on function public.erp_salvar_orcamento(date,text,text,text,numeric,text) to authenticated;
