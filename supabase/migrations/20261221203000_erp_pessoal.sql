-- HR cost management, not payroll calculation, employment registration or tax filing.
create table public.erp_pessoal (
 id uuid primary key default gen_random_uuid(),
 nome text not null check(length(trim(nome)) between 2 and 200),
 codigo text not null unique check(length(trim(codigo)) between 1 and 50),
 funcao text not null check(length(trim(funcao)) between 2 and 200),
 centro text not null check(centro in ('Loja','Cozinha','Administrativo','Compartilhado')),
 inicio date not null,
 desligamento date check(desligamento>=inicio),
 motivo_desligamento text,
 created_at timestamptz not null default now()
);
create table public.erp_pessoal_custos (
 id uuid primary key default gen_random_uuid(),
 pessoa_id uuid not null references public.erp_pessoal(id),
 mes date not null check(extract(day from mes)=1),
 tipo text not null check(tipo in ('Salários','Horas extras','Benefícios','Encargos','Férias pagas','13º pago','Rescisão','Provisão férias','Provisão 13º','Outros')),
 valor numeric(14,2) not null check(valor>0),
 referencia text not null check(length(trim(referencia))>=3),
 movimento_id uuid references public.financeiro_movimentos(id),
 estornado_em timestamptz,
 motivo_estorno text,
 created_at timestamptz not null default now()
);
create unique index erp_pessoal_tipo_ativo on public.erp_pessoal_custos(pessoa_id,mes,tipo) where estornado_em is null;
create unique index erp_pessoal_mov_ativo on public.erp_pessoal_custos(movimento_id) where movimento_id is not null and estornado_em is null;
do $$ declare t text; begin
 foreach t in array array['erp_pessoal','erp_pessoal_custos'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('create policy erp_admin on public.%I for select to authenticated using(public.has_role(auth.uid(),''admin''::public.app_role))',t);
  execute format('create trigger erp_audit after insert or update on public.%I for each row execute function financeiro_interno.registrar_alteracao()',t);
 end loop;
end $$;
create function public.erp_cadastrar_pessoa(p_nome text,p_codigo text,p_funcao text,p_centro text,p_inicio date) returns uuid
language plpgsql security definer set search_path='' as $$
declare novo uuid;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if p_inicio is null or p_inicio>(now() at time zone 'America/Sao_Paulo')::date then raise exception 'Data de início inválida';end if;
 insert into public.erp_pessoal(nome,codigo,funcao,centro,inicio) values(trim(p_nome),trim(p_codigo),trim(p_funcao),p_centro,p_inicio) returning id into novo;
 return novo;
end $$;
revoke execute on function public.erp_cadastrar_pessoa(text,text,text,text,date) from public,anon;
grant execute on function public.erp_cadastrar_pessoa(text,text,text,text,date) to authenticated;
create function public.erp_desligar_pessoa(p_id uuid,p_data date,p_motivo text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if p_data is null or p_data>(now() at time zone 'America/Sao_Paulo')::date or coalesce(length(trim(p_motivo)),0)<3 then raise exception 'Data ou motivo inválido';end if;
 update public.erp_pessoal set desligamento=p_data,motivo_desligamento=trim(p_motivo) where id=p_id and desligamento is null and inicio<=p_data;
 if not found then raise exception 'Pessoa inexistente ou já inativa';end if;
end $$;
revoke execute on function public.erp_desligar_pessoa(uuid,date,text) from public,anon;
grant execute on function public.erp_desligar_pessoa(uuid,date,text) to authenticated;

-- Actual payroll/accountant amounts only. Optional link to an existing expense
-- or explicit generation of a single pending payment, never both.
create function public.erp_registrar_custo_pessoal(p_pessoa uuid,p_mes date,p_tipo text,p_valor numeric,p_referencia text,p_modo text,p_movimento uuid,p_vencimento date) returns uuid
language plpgsql security definer set search_path='' as $$
declare p public.erp_pessoal%rowtype; m public.financeiro_movimentos%rowtype; mov uuid; novo uuid; cat text;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if p_mes is null or extract(day from p_mes)<>1 or p_mes>date_trunc('month',now() at time zone 'America/Sao_Paulo')::date or p_valor is null or p_valor<=0 or p_valor<>round(p_valor,2) or coalesce(length(trim(p_referencia)),0)<3 then raise exception 'Competência, valor ou referência inválidos';end if;
 if p_tipo is null or p_tipo not in ('Salários','Horas extras','Benefícios','Encargos','Férias pagas','13º pago','Rescisão','Provisão férias','Provisão 13º','Outros') then raise exception 'Tipo inválido';end if;
 if p_modo is null or p_modo not in ('Sem vínculo','Vincular','Gerar') then raise exception 'Modo inválido';end if;
 if p_tipo in ('Provisão férias','Provisão 13º') and p_modo<>'Sem vínculo' then raise exception 'Provisão gerencial não representa conta a pagar';end if;
 select * into p from public.erp_pessoal where id=p_pessoa for update;
 if not found or p.inicio>=p_mes+interval '1 month' or (p.desligamento<p_mes and p_tipo not in ('Rescisão','Encargos','Outros')) then raise exception 'Pessoa fora da competência';end if;
 cat:=case when p_tipo in ('Benefícios','Encargos') then 'Encargos e benefícios' else 'Funcionários' end;
 if p_modo='Vincular' then
  select * into m from public.financeiro_movimentos where id=p_movimento for update;
  if not found or m.tipo<>'Despesa' or m.status='Cancelado' or m.categoria<>cat or m.centro<>p.centro or m.valor<>p_valor or date_trunc('month',m.competencia)::date<>p_mes then raise exception 'Lançamento incompatível com pessoa, categoria, valor ou mês';end if;
  mov:=m.id;
 elsif p_modo='Gerar' then
  if p_vencimento is null then raise exception 'Informe vencimento';end if;
  if p_movimento is not null then raise exception 'Não combine criação e vínculo';end if;
 elsif p_movimento is not null then raise exception 'Vínculo inesperado';end if;
 perform pg_advisory_xact_lock(66121930);
 if financeiro_interno.periodo_fechado(p_mes) then raise exception 'Competência fechada';end if;
 if exists(select 1 from public.erp_pessoal_custos where pessoa_id=p.id and mes=p_mes and tipo=p_tipo and estornado_em is null) then raise exception 'Rubrica já registrada na competência';end if;
 if p_modo='Gerar' then
  insert into public.financeiro_movimentos(descricao,tipo,categoria,natureza,centro,valor,competencia,vencimento,status,documento,observacao)
  values('Pessoal '||p.codigo||' · '||p_tipo,'Despesa',cat,case when p_tipo='Salários' then 'Fixa' else 'Variável' end,p.centro,p_valor,p_mes,p_vencimento,'Pendente',p.codigo||'/'||p_mes,'Valor de folha/documento confirmado pelo operador') returning id into mov;
 end if;
 insert into public.erp_pessoal_custos(pessoa_id,mes,tipo,valor,referencia,movimento_id) values(p.id,p_mes,p_tipo,p_valor,trim(p_referencia),mov) returning id into novo;
 return novo;
end $$;
revoke execute on function public.erp_registrar_custo_pessoal(uuid,date,text,numeric,text,text,uuid,date) from public,anon;
grant execute on function public.erp_registrar_custo_pessoal(uuid,date,text,numeric,text,text,uuid,date) to authenticated;

create function public.erp_estornar_custo_pessoal(p_id uuid,p_motivo text) returns void
language plpgsql security definer set search_path='' as $$
declare r public.erp_pessoal_custos%rowtype; m public.financeiro_movimentos%rowtype;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if coalesce(length(trim(p_motivo)),0)<3 then raise exception 'Informe motivo';end if;
 select * into r from public.erp_pessoal_custos where id=p_id and estornado_em is null for update;
 if not found then raise exception 'Registro inexistente ou estornado';end if;
 if r.movimento_id is not null then
  select * into m from public.financeiro_movimentos where id=r.movimento_id for update;
  if m.status is distinct from 'Cancelado' then raise exception 'Revise/cancele o lançamento financeiro antes de estornar a rubrica';end if;
 end if;
 perform pg_advisory_xact_lock(66121930);
 if financeiro_interno.periodo_fechado(r.mes) then raise exception 'Competência fechada';end if;
 update public.erp_pessoal_custos set estornado_em=now(),motivo_estorno=trim(p_motivo) where id=r.id;
end $$;
revoke execute on function public.erp_estornar_custo_pessoal(uuid,text) from public,anon;
grant execute on function public.erp_estornar_custo_pessoal(uuid,text) to authenticated;
create function financeiro_interno.proteger_custo_pessoal() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if exists(select 1 from public.erp_pessoal_custos where movimento_id=old.id and estornado_em is null) then
  if TG_OP='DELETE' then raise exception 'Lançamento vinculado ao pessoal';end if;
  if (new.valor,new.tipo,new.categoria,new.centro,new.competencia) is distinct from (old.valor,old.tipo,old.categoria,old.centro,old.competencia) then raise exception 'Lançamento vinculado ao pessoal; revise a rubrica';end if;
 end if;
 if TG_OP='DELETE' then return old;end if;
 return new;
end $$;
revoke execute on function financeiro_interno.proteger_custo_pessoal() from public,anon,authenticated;
create trigger erp_proteger_pessoal before update or delete on public.financeiro_movimentos for each row execute function financeiro_interno.proteger_custo_pessoal();
