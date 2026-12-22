-- Scoped read-only access to selected summaries. Existing ERP admin policies stay
-- intact. Public customers cannot be granted access without an existing staff role.
create table public.erp_permissoes_consulta (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete restrict,
 modulo text not null check(modulo in ('Produção','Estoque','Vendas')),
 ativo boolean not null default true,
 motivo text not null check(length(trim(motivo))>=3),
 updated_at timestamptz not null default now(),
 unique(user_id,modulo)
);
alter table public.erp_permissoes_consulta enable row level security;
revoke all on public.erp_permissoes_consulta from public,anon,authenticated;
grant select on public.erp_permissoes_consulta to authenticated;
create policy erp_admin on public.erp_permissoes_consulta for select to authenticated using(public.has_role(auth.uid(),'admin'::public.app_role));
create trigger erp_audit after insert or update on public.erp_permissoes_consulta for each row execute function financeiro_interno.registrar_alteracao();

create function financeiro_interno.equipe_erp(p_user uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select exists(select 1 from public.user_roles r where r.user_id=p_user and r.role::text in ('cozinha','custos'))
$$;
revoke execute on function financeiro_interno.equipe_erp(uuid) from public,anon,authenticated;

create function public.erp_listar_equipe_consulta() returns jsonb
language plpgsql security definer set search_path='' as $$
declare dados jsonb;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 select coalesce(jsonb_agg(jsonb_build_object('id',u.id,'email',u.email,'roles',r.roles) order by u.email),'[]'::jsonb) into dados
 from auth.users u join (select user_id,array_agg(role::text order by role::text) roles from public.user_roles where role::text in ('cozinha','custos') group by user_id) r on r.user_id=u.id;
 return dados;
end $$;
revoke execute on function public.erp_listar_equipe_consulta() from public,anon;
grant execute on function public.erp_listar_equipe_consulta() to authenticated;

create function public.erp_definir_permissao_consulta(p_usuario uuid,p_modulo text,p_ativo boolean,p_motivo text) returns uuid
language plpgsql security definer set search_path='' as $$
declare novo uuid;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if p_usuario is null or p_ativo is null or p_modulo is null or p_modulo not in ('Produção','Estoque','Vendas') or coalesce(length(trim(p_motivo)),0)<3 then raise exception 'Permissão inválida';end if;
 if p_ativo and not financeiro_interno.equipe_erp(p_usuario) then raise exception 'Usuário não possui função de equipe elegível';end if;
 insert into public.erp_permissoes_consulta(user_id,modulo,ativo,motivo) values(p_usuario,p_modulo,p_ativo,trim(p_motivo))
 on conflict(user_id,modulo) do update set ativo=excluded.ativo,motivo=excluded.motivo,updated_at=now() returning id into novo;
 return novo;
end $$;
revoke execute on function public.erp_definir_permissao_consulta(uuid,text,boolean,text) from public,anon;
grant execute on function public.erp_definir_permissao_consulta(uuid,text,boolean,text) to authenticated;

create function public.erp_minhas_consultas() returns text[]
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null then raise exception 'Acesso não autorizado';end if;
 if coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then return array['Produção','Estoque','Vendas'];end if;
 if not financeiro_interno.equipe_erp(auth.uid()) then return array[]::text[];end if;
 return coalesce((select array_agg(modulo order by modulo) from public.erp_permissoes_consulta where user_id=auth.uid() and ativo),array[]::text[]);
end $$;
revoke execute on function public.erp_minhas_consultas() from public,anon;
grant execute on function public.erp_minhas_consultas() to authenticated;

-- Every request checks current role and grant. No raw personal or financial data
-- is exposed to a delegated account, only its specifically authorized summaries.
create function public.erp_consulta_resumo(p_modulo text,p_mes date) returns jsonb
language plpgsql security definer set search_path='' as $$
declare resultado jsonb; fim date;
begin
 if auth.uid() is null or p_modulo is null or not (p_modulo=any(public.erp_minhas_consultas())) then raise exception 'Acesso não autorizado';end if;
 if p_mes is null or extract(day from p_mes)<>1 then raise exception 'Mês inválido';end if;
 fim:=(p_mes+interval '1 month')::date;
 if p_modulo='Produção' then
  select jsonb_build_object('lotes',count(*),'unidades',coalesce(sum(quantidade_produzida),0),'materiais',coalesce(sum(materiais),0),'embalagens',coalesce(sum(embalagens),0),'outros',coalesce(sum(outros),0)) into resultado
  from public.erp_custos_lotes where data_fabricacao>=p_mes and data_fabricacao<fim;
 elsif p_modulo='Estoque' then
  select jsonb_build_object('ingredientes',count(*),'sem_saldo',count(*) filter(where quantidade_atual<=0),'itens',coalesce(jsonb_agg(jsonb_build_object('nome',ingrediente,'quantidade',quantidade_atual,'unidade',unidade) order by ingrediente),'[]'::jsonb)) into resultado from public.cozinha_estoque;
 elsif p_modulo='Vendas' then
  select jsonb_build_object('pedidos',count(*),'total',coalesce(sum(coalesce(valor_total,total)),0),'sem_valor',count(*) filter(where coalesce(valor_total,total) is null)) into resultado from public.pedidos where status='entregue' and created_at>=(p_mes::timestamp at time zone 'America/Sao_Paulo') and created_at<(fim::timestamp at time zone 'America/Sao_Paulo');
 else raise exception 'Módulo inválido';end if;
 return resultado;
end $$;
revoke execute on function public.erp_consulta_resumo(text,date) from public,anon;
grant execute on function public.erp_consulta_resumo(text,date) to authenticated;
