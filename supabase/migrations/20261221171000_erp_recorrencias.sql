-- Monthly obligation templates; generate pending entries explicitly, never paid.
create table public.erp_recorrencias (
 id uuid primary key default gen_random_uuid(),
 descricao text not null check(length(trim(descricao))>0),
 tipo text not null check(tipo in ('Receita','Despesa')),
 categoria text not null check(length(trim(categoria))>0),
 centro text not null check(centro in ('Loja','Cozinha','Administrativo','Compartilhado')),
 natureza text not null check(natureza in ('Fixa','Variável','Não operacional')),
 valor numeric(14,2) not null check(valor>0),
 dia_vencimento integer not null check(dia_vencimento between 1 and 31),
 inicio date not null check(extract(day from inicio)=1),
 fim date check(fim is null or (extract(day from fim)=1 and fim>=inicio)),
 ativo boolean not null default true
);
create table public.erp_recorrencias_geradas (
 id uuid primary key default gen_random_uuid(),
 recorrencia_id uuid not null references public.erp_recorrencias(id),
 mes date not null check(extract(day from mes)=1),
 movimento_id uuid not null unique references public.financeiro_movimentos(id),
 unique(recorrencia_id,mes)
);
do $$ declare t text; begin
 foreach t in array array['erp_recorrencias','erp_recorrencias_geradas'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select,insert on public.%I to authenticated',t);
  execute format('create policy erp_admin on public.%I for all to authenticated using (public.has_role(auth.uid(),''admin''::public.app_role)) with check (public.has_role(auth.uid(),''admin''::public.app_role))',t);
 end loop;
end $$;
grant update on public.erp_recorrencias to authenticated;
create trigger erp_recorrencias_auditoria after insert or update on public.erp_recorrencias
for each row execute function financeiro_interno.registrar_alteracao();
create trigger erp_recorrencias_geradas_auditoria after insert on public.erp_recorrencias_geradas
for each row execute function financeiro_interno.registrar_alteracao();

create function public.erp_gerar_recorrencia(p_recorrencia uuid,p_mes date) returns uuid
language plpgsql security invoker set search_path='' as $$
declare r public.erp_recorrencias%rowtype; movimento uuid; venc date;
begin
 if not public.has_role(auth.uid(),'admin'::public.app_role) then raise exception 'Acesso não autorizado'; end if;
 if p_mes is null or extract(day from p_mes)<>1 then raise exception 'Mês inválido'; end if;
 select * into r from public.erp_recorrencias where id=p_recorrencia for update;
 if not found then raise exception 'Recorrência não encontrada'; end if;
 select movimento_id into movimento from public.erp_recorrencias_geradas where recorrencia_id=r.id and mes=p_mes;
 if found then return movimento; end if;
 if not r.ativo or p_mes<r.inicio or (r.fim is not null and p_mes>r.fim) then raise exception 'Recorrência fora da vigência'; end if;
 venc:=least(p_mes+(r.dia_vencimento-1),(p_mes+interval '1 month - 1 day')::date);
 insert into public.financeiro_movimentos(descricao,tipo,categoria,natureza,centro,valor,competencia,vencimento,status,documento,observacao)
 values(r.descricao,r.tipo,r.categoria,r.natureza,r.centro,r.valor,p_mes,venc,'Pendente','REC-'||r.id||'-'||p_mes,'Previsão recorrente. Confirme o valor real antes de liquidar.')
 returning id into movimento;
 insert into public.erp_recorrencias_geradas(recorrencia_id,mes,movimento_id) values(r.id,p_mes,movimento);
 return movimento;
end $$;
revoke execute on function public.erp_gerar_recorrencia(uuid,date) from public,anon;
grant execute on function public.erp_gerar_recorrencia(uuid,date) to authenticated;
