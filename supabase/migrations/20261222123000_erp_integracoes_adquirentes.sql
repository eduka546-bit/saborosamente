-- Provider metadata only: no passwords, tokens, full card numbers or API calls.
create table public.erp_adquirente_estabelecimentos (
 id uuid primary key default gen_random_uuid(),
 emitente_id uuid not null references public.erp_emitentes(id),
 conta_id uuid references public.financeiro_contas(id),
 provedor text not null check(provedor in ('PagBank','Stone')),
 tipo_identificador text not null check(tipo_identificador in ('USER EDI','StoneCode','PaymentProfileId')),
 identificador text not null check(identificador ~ '^[A-Za-z0-9_-]{1,100}$'),
 poi_type text not null default '',
 status_informado text not null default 'A solicitar' check(status_informado in ('A solicitar','Solicitado','Credencial liberada informada','Desativado')),
 referencia text not null check(length(trim(referencia)) between 3 and 300),
 created_at timestamptz not null default now(),
 check((provedor='PagBank' and tipo_identificador='USER EDI' and poi_type='' and identificador ~ '^[0-9]+$') or
 (provedor='Stone' and ((tipo_identificador='StoneCode' and poi_type='' and identificador ~ '^[0-9]+$') or (tipo_identificador='PaymentProfileId' and poi_type ~ '^[A-Za-z0-9_-]{1,32}$')))),
 unique(provedor,tipo_identificador,identificador,poi_type)
);
create table public.erp_adquirente_vinculos (
 id uuid primary key default gen_random_uuid(),
 estabelecimento_id uuid not null references public.erp_adquirente_estabelecimentos(id),
 recebivel_id uuid not null references public.erp_recebiveis_vendas(id),
 transacao_externa text not null check(transacao_externa ~ '^[A-Za-z0-9_-]{1,128}$'),
 parcela_externa integer not null check(parcela_externa between 1 and 48),
 referencia text not null check(length(trim(referencia)) between 3 and 300),
 criado_por uuid not null,
 created_at timestamptz not null default now(),
 revogado_em timestamptz,
 motivo_revogacao text
);
create unique index erp_adquirente_vinculo_rec on public.erp_adquirente_vinculos(recebivel_id) where revogado_em is null;
create unique index erp_adquirente_vinculo_ext on public.erp_adquirente_vinculos(estabelecimento_id,transacao_externa,parcela_externa) where revogado_em is null;

-- Normalized incoming evidence, not cash posting. Source-specific adapters will
-- use the same contract after validation of real layouts and permissions.
create table public.erp_adquirente_eventos (
 id uuid primary key default gen_random_uuid(),
 estabelecimento_id uuid not null references public.erp_adquirente_estabelecimentos(id),
 referencia_externa text not null check(length(trim(referencia_externa)) between 1 and 200),
 tipo text not null check(tipo in ('Venda','Liquidação','Cancelamento','Chargeback','Antecipação','Ajuste')),
 data date not null,
 transacao_externa text not null check(transacao_externa ~ '^[A-Za-z0-9_-]{1,128}$'),
 parcela_externa integer not null check(parcela_externa between 1 and 48),
 bruto numeric(14,2) not null check(bruto>=0),
 taxas numeric(14,2) not null check(taxas>=0),
 liquido numeric(14,2) not null,
 origem text not null check(origem in ('CSV conferido')),
 created_at timestamptz not null default now(),
 unique(estabelecimento_id,referencia_externa)
);

do $$ declare t text;begin
 foreach t in array array['erp_adquirente_estabelecimentos','erp_adquirente_vinculos','erp_adquirente_eventos'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('create policy erp_admin on public.%I for select to authenticated using(public.has_role(auth.uid(),''admin''::public.app_role))',t);
  execute format('create trigger erp_audit after insert or update on public.%I for each row execute function financeiro_interno.registrar_alteracao()',t);
 end loop;
end $$;

create function public.erp_cadastrar_adquirente(p_emitente uuid,p_conta uuid,p_provedor text,p_tipo text,p_identificador text,p_poi text,p_referencia text) returns uuid
language plpgsql security definer set search_path='' as $$
declare novo uuid;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if not exists(select 1 from public.erp_emitentes where id=p_emitente and situacao_informada<>'Baixada informada') then raise exception 'Cadastre o CNPJ titular em Config. fiscal';end if;
 if p_conta is not null and not exists(select 1 from public.financeiro_contas where id=p_conta and ativo) then raise exception 'Conta inválida ou inativa';end if;
 insert into public.erp_adquirente_estabelecimentos(emitente_id,conta_id,provedor,tipo_identificador,identificador,poi_type,referencia)
 values(p_emitente,p_conta,p_provedor,p_tipo,trim(p_identificador),coalesce(trim(p_poi),''),trim(p_referencia)) returning id into novo;
 return novo;
end $$;
revoke execute on function public.erp_cadastrar_adquirente(uuid,uuid,text,text,text,text,text) from public,anon;
grant execute on function public.erp_cadastrar_adquirente(uuid,uuid,text,text,text,text,text) to authenticated;

create function public.erp_status_adquirente(p_id uuid,p_status text,p_referencia text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if coalesce(length(trim(p_referencia)),0) not between 3 and 300 then raise exception 'Informe referência da atualização';end if;
 update public.erp_adquirente_estabelecimentos set status_informado=p_status,referencia=trim(p_referencia) where id=p_id;
 if not found then raise exception 'Estabelecimento não encontrado';end if;
end $$;
revoke execute on function public.erp_status_adquirente(uuid,text,text) from public,anon;
grant execute on function public.erp_status_adquirente(uuid,text,text) to authenticated;

create function public.erp_vincular_adquirente(p_estabelecimento uuid,p_recebivel uuid,p_transacao text,p_parcela integer,p_referencia text) returns uuid
language plpgsql security definer set search_path='' as $$
declare est public.erp_adquirente_estabelecimentos%rowtype; r public.erp_recebiveis_vendas%rowtype; m public.financeiro_movimentos%rowtype; novo uuid;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 select * into est from public.erp_adquirente_estabelecimentos where id=p_estabelecimento for update;
 if not found or est.status_informado='Desativado' then raise exception 'Estabelecimento não cadastrado ou desativado';end if;
 select * into r from public.erp_recebiveis_vendas where id=p_recebivel for update;
 if not found then raise exception 'Recebível inexistente';end if;
 select * into m from public.financeiro_movimentos where id=r.movimento_id for update;
 if not found or m.status='Cancelado' or m.competencia<(select data_abertura from public.erp_emitentes where id=est.emitente_id) then raise exception 'Recebível cancelado ou anterior ao CNPJ';end if;
 if m.status='Liquidado' and est.conta_id is not null and m.conta_id is distinct from est.conta_id then raise exception 'Recebimento em conta divergente do cadastro';end if;
 insert into public.erp_adquirente_vinculos(estabelecimento_id,recebivel_id,transacao_externa,parcela_externa,referencia,criado_por) values(est.id,r.id,trim(p_transacao),p_parcela,trim(p_referencia),auth.uid()) returning id into novo;
 return novo;
end $$;
revoke execute on function public.erp_vincular_adquirente(uuid,uuid,text,integer,text) from public,anon;
grant execute on function public.erp_vincular_adquirente(uuid,uuid,text,integer,text) to authenticated;

create function public.erp_revogar_vinculo_adquirente(p_id uuid,p_motivo text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if coalesce(length(trim(p_motivo)),0) not between 3 and 300 then raise exception 'Informe motivo';end if;
 update public.erp_adquirente_vinculos set revogado_em=now(),motivo_revogacao=trim(p_motivo) where id=p_id and revogado_em is null;
 if not found then raise exception 'Vínculo inexistente ou revogado';end if;
end $$;
revoke execute on function public.erp_revogar_vinculo_adquirente(uuid,text) from public,anon;
grant execute on function public.erp_revogar_vinculo_adquirente(uuid,text) to authenticated;

-- Idempotent evidence import; never assumes that net = gross - fees for
-- adjustments/chargebacks; only settlement records with exact values may
-- later be reviewed as a repasse. Keep signed net for non-settlement events.
create function public.erp_importar_eventos_adquirente(p_estabelecimento uuid,p_eventos jsonb) returns jsonb
language plpgsql security definer set search_path='' as $$
declare est public.erp_adquirente_estabelecimentos%rowtype; old public.erp_adquirente_eventos%rowtype; x jsonb; ref text; tipo text; dt date; tx text; parcela int; bruto numeric; taxas numeric; liquido numeric; novos integer:=0; dup integer:=0;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 select * into est from public.erp_adquirente_estabelecimentos where id=p_estabelecimento for update;
 if not found or est.status_informado='Desativado' then raise exception 'Estabelecimento não cadastrado ou desativado';end if;
 if jsonb_typeof(p_eventos) is distinct from 'array' or jsonb_array_length(p_eventos) not between 1 and 1000 then raise exception 'Lote deve conter 1 a 1000 eventos';end if;
 for x in select * from jsonb_array_elements(p_eventos) loop
  ref:=trim(x->>'referencia_externa');tipo:=x->>'tipo';dt:=(x->>'data')::date;tx:=trim(x->>'transacao_externa');parcela:=(x->>'parcela_externa')::integer;bruto:=(x->>'bruto')::numeric;taxas:=(x->>'taxas')::numeric;liquido:=(x->>'liquido')::numeric;
  if dt is null or dt>(now() at time zone 'America/Sao_Paulo')::date or dt<(select data_abertura from public.erp_emitentes where id=est.emitente_id) or bruto is null or taxas is null or liquido is null or bruto::text in ('NaN','Infinity','-Infinity') or taxas::text in ('NaN','Infinity','-Infinity') or liquido::text in ('NaN','Infinity','-Infinity') or bruto<>round(bruto,2) or taxas<>round(taxas,2) or liquido<>round(liquido,2) then raise exception 'Data ou valor inválido';end if;
  if tipo='Liquidação' and (bruto<=0 or taxas>=bruto or liquido<>bruto-taxas) then raise exception 'Liquidação requer bruto, taxa e líquido comprovados';end if;
  select * into old from public.erp_adquirente_eventos where estabelecimento_id=est.id and referencia_externa=ref;
  if found then
   if (old.tipo,old.data,old.transacao_externa,old.parcela_externa,old.bruto,old.taxas,old.liquido) is distinct from (tipo,dt,tx,parcela,bruto,taxas,liquido) then raise exception 'Evento já registrado com dados divergentes';end if;
   dup:=dup+1;
  else
   insert into public.erp_adquirente_eventos(estabelecimento_id,referencia_externa,tipo,data,transacao_externa,parcela_externa,bruto,taxas,liquido,origem) values(est.id,ref,tipo,dt,tx,parcela,bruto,taxas,liquido,'CSV conferido');
   novos:=novos+1;
  end if;
 end loop;
 return jsonb_build_object('importados',novos,'duplicados',dup);
end $$;
revoke execute on function public.erp_importar_eventos_adquirente(uuid,jsonb) from public,anon;
grant execute on function public.erp_importar_eventos_adquirente(uuid,jsonb) to authenticated;
