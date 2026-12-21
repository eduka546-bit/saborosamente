-- Fiscal onboarding. The ERP never declares official registration or enables issuance by these records.
create table public.erp_emitentes (
 id uuid primary key default gen_random_uuid(),
 cnpj text not null unique check(cnpj ~ '^[A-Z0-9]{12}[0-9]{2}$'),
 razao_social text not null check(length(trim(razao_social))>0),
 nome_fantasia text,
 inscricao_estadual text,
 data_abertura date not null,
 uf text not null check(uf ~ '^[A-Z]{2}$'),
 municipio text not null,
 codigo_ibge text check(codigo_ibge is null or codigo_ibge ~ '^[0-9]{7}$'),
 cep text check(cep is null or cep ~ '^[0-9]{8}$'),
 endereco text,
 situacao_informada text not null default 'Em preparação' check(situacao_informada in ('Em preparação','Ativa informada','Baixada informada')),
 observacao text,
 created_at timestamptz not null default now()
);
-- Append-only regime history. Same issuer can move between regimes without replacing old records.
create table public.erp_emitente_regimes (
 id uuid primary key default gen_random_uuid(),
 emitente_id uuid not null references public.erp_emitentes(id),
 regime text not null check(regime in ('MEI','Simples Nacional','Lucro Presumido','Lucro Real','Outro')),
 vigencia date not null,
 referencia text not null check(length(trim(referencia))>0),
 created_at timestamptz not null default now(),
 unique(emitente_id,vigencia)
);
create table public.erp_receita_declarada_mensal (
 id uuid primary key default gen_random_uuid(),
 emitente_id uuid not null references public.erp_emitentes(id),
 mes date not null check(extract(day from mes)=1),
 receita_bruta numeric(14,2) not null check(receita_bruta>=0),
 fonte text not null check(length(trim(fonte))>0),
 created_at timestamptz not null default now(),
 unique(emitente_id,mes)
);
create table public.erp_classificacao_produtos (
 id uuid primary key default gen_random_uuid(),
 emitente_regime_id uuid not null references public.erp_emitente_regimes(id),
 produto_id uuid not null references public.produtos(id),
 operacao text not null check(operacao in ('Venda interna','Venda interestadual','Devolução','Outra')),
 ncm text not null check(ncm ~ '^[0-9]{8}$'),
 cest text check(cest is null or cest ~ '^[0-9]{7}$'),
 cfop text not null check(cfop ~ '^[0-9]{4}$'),
 origem text not null check(origem ~ '^[0-8]$'),
 cst_csosn text check(cst_csosn is null or cst_csosn ~ '^[0-9]{2,3}$'),
 cst_pis text check(cst_pis is null or cst_pis ~ '^[0-9]{2}$'),
 cst_cofins text check(cst_cofins is null or cst_cofins ~ '^[0-9]{2}$'),
 cst_ibs_cbs text check(cst_ibs_cbs is null or cst_ibs_cbs ~ '^[0-9]{3}$'),
 classe_ibs_cbs text check(classe_ibs_cbs is null or classe_ibs_cbs ~ '^[0-9]{6}$'),
 vigencia date not null,
 revisao_informada text not null check(length(trim(revisao_informada))>0),
 created_at timestamptz not null default now(),
 unique(emitente_regime_id,produto_id,operacao,vigencia),
 check(classe_ibs_cbs is null or (cst_ibs_cbs is not null and left(classe_ibs_cbs,3)=cst_ibs_cbs))
);
do $$ declare t text; begin
 foreach t in array array['erp_emitentes','erp_emitente_regimes','erp_receita_declarada_mensal','erp_classificacao_produtos'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select,insert on public.%I to authenticated',t);
  execute format('create policy erp_cadastro_admin on public.%I for all to authenticated using (public.has_role(auth.uid(),''admin''::public.app_role)) with check (public.has_role(auth.uid(),''admin''::public.app_role))',t);
  execute format('create trigger erp_cadastro_auditoria after insert or update on public.%I for each row execute function financeiro_interno.registrar_alteracao()',t);
 end loop;
end $$;
-- Permit corrections to contact and reported situation, preserve identity and opening history.
grant update(razao_social,nome_fantasia,inscricao_estadual,uf,municipio,codigo_ibge,cep,endereco,situacao_informada,observacao) on public.erp_emitentes to authenticated;
grant update(receita_bruta,fonte) on public.erp_receita_declarada_mensal to authenticated;

create function public.erp_validar_vigencia_fiscal() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if TG_TABLE_NAME='erp_emitente_regimes' then
   if new.vigencia < (select data_abertura from public.erp_emitentes where id=new.emitente_id) then raise exception 'Regime anterior à abertura'; end if;
 elsif TG_TABLE_NAME='erp_classificacao_produtos' then
   if new.vigencia < (select vigencia from public.erp_emitente_regimes where id=new.emitente_regime_id) then raise exception 'Classificação anterior ao regime'; end if;
 elsif TG_TABLE_NAME='erp_receita_declarada_mensal' then
   if new.mes < date_trunc('month',(select data_abertura from public.erp_emitentes where id=new.emitente_id))::date then raise exception 'Competência anterior à abertura'; end if;
   if new.mes > date_trunc('month',now() at time zone 'America/Sao_Paulo')::date then raise exception 'Não registre faturamento futuro como realizado'; end if;
 end if;
 return new;
end $$;
revoke execute on function public.erp_validar_vigencia_fiscal() from public,anon;
create trigger erp_regime_vigencia before insert on public.erp_emitente_regimes for each row execute function public.erp_validar_vigencia_fiscal();
create trigger erp_tributacao_vigencia before insert on public.erp_classificacao_produtos for each row execute function public.erp_validar_vigencia_fiscal();
create trigger erp_receita_vigencia before insert or update on public.erp_receita_declarada_mensal for each row execute function public.erp_validar_vigencia_fiscal();
