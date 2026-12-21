-- Managerial allocation of existing indirect expenses. Never creates a second expense.
create table public.erp_rateios (
 id uuid primary key default gen_random_uuid(),
 movimento_id uuid not null references public.financeiro_movimentos(id),
 mes date not null check(extract(day from mes)=1),
 valor numeric(14,2) not null check(valor>0),
 total_unidades bigint not null check(total_unidades>0),
 motivo text not null check(length(trim(motivo))>=3),
 estornado_em timestamptz,
 motivo_estorno text,
 created_at timestamptz not null default now()
);
create unique index erp_rateio_ativo on public.erp_rateios(movimento_id) where estornado_em is null;
create table public.erp_rateio_itens (
 id uuid primary key default gen_random_uuid(),
 rateio_id uuid not null references public.erp_rateios(id),
 custo_lote_id uuid not null references public.erp_custos_lotes(id),
 quantidade integer not null check(quantidade>0),
 valor numeric(14,2) not null check(valor>=0),
 unique(rateio_id,custo_lote_id)
);
create table public.erp_ativos (
 id uuid primary key default gen_random_uuid(),
 nome text not null check(length(trim(nome))>=2),
 identificacao text not null unique check(length(trim(identificacao))>=2),
 categoria text not null check(categoria in ('Cozinha','Refrigeração','Loja','Veículo','Tecnologia','Móveis','Outros')),
 localizacao text not null,
 data_aquisicao date not null,
 inicio_uso date not null check(inicio_uso>=data_aquisicao),
 custo_aquisicao numeric(14,2) not null check(custo_aquisicao>0),
 residual numeric(14,2) not null check(residual>=0 and residual<=custo_aquisicao),
 vida_meses integer not null check(vida_meses between 1 and 600),
 movimento_id uuid unique references public.financeiro_movimentos(id),
 observacao text not null,
 created_at timestamptz not null default now(),
 baixa_em date check(baixa_em>=inicio_uso),
 motivo_baixa text
);
create table public.erp_ativo_manutencoes (
 id uuid primary key default gen_random_uuid(),
 ativo_id uuid not null references public.erp_ativos(id),
 movimento_id uuid unique references public.financeiro_movimentos(id),
 data date not null,
 descricao text not null check(length(trim(descricao))>=3),
 proxima_data date check(proxima_data>=data),
 created_at timestamptz not null default now()
);
do $$ declare t text; begin
 foreach t in array array['erp_rateios','erp_rateio_itens','erp_ativos','erp_ativo_manutencoes'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('create policy erp_admin on public.%I for select to authenticated using(public.has_role(auth.uid(),''admin''::public.app_role))',t);
  execute format('create trigger erp_audit after insert or update on public.%I for each row execute function financeiro_interno.registrar_alteracao()',t);
 end loop;
end $$;
create function public.erp_ratear_despesa(p_movimento uuid,p_lotes uuid[],p_motivo text) returns uuid
language plpgsql security definer set search_path='' as $$
declare m public.financeiro_movimentos%rowtype; l public.erp_custos_lotes%rowtype; mes date; total bigint; n integer; acumulado bigint:=0; valor_linha numeric; novo uuid;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if coalesce(length(trim(p_motivo)),0)<3 or coalesce(cardinality(p_lotes),0) not between 1 and 500 then raise exception 'Confirme lotes e critério';end if;
 -- Same lock as closure. Lock ledger row first, matching financial update order.
 select * into m from public.financeiro_movimentos where id=p_movimento for update;
 perform pg_advisory_xact_lock(66121930);
 if m.id is null or m.tipo<>'Despesa' or m.status='Cancelado' or m.categoria not in ('Aluguel','Energia elétrica','Água','Gás','Funcionários','Encargos e benefícios','Manutenção','Limpeza e higiene','Internet e telefone','Sistemas e assinaturas') or m.centro not in ('Cozinha','Compartilhado') then raise exception 'Despesa indireta da cozinha inválida';end if;
 mes:=date_trunc('month',m.competencia)::date;
 if financeiro_interno.periodo_fechado(m.competencia) then raise exception 'Competência fechada';end if;
 if exists(select 1 from public.erp_rateios where movimento_id=m.id and estornado_em is null) then raise exception 'Despesa já rateada';end if;
 select count(*),coalesce(sum(quantidade_produzida),0) into n,total from public.erp_custos_lotes where id=any(p_lotes) and data_fabricacao>=mes and data_fabricacao<mes+interval '1 month';
 if n<>cardinality(p_lotes) or total<=0 then raise exception 'Lotes duplicados, inexistentes ou de outro mês';end if;
 insert into public.erp_rateios(movimento_id,mes,valor,total_unidades,motivo) values(m.id,mes,m.valor,total,trim(p_motivo)) returning id into novo;
 for l in select * from public.erp_custos_lotes where id=any(p_lotes) order by id loop
  valor_linha:=round(m.valor*(acumulado+l.quantidade_produzida)/total,2)-round(m.valor*acumulado/total,2);
  acumulado:=acumulado+l.quantidade_produzida;
  insert into public.erp_rateio_itens(rateio_id,custo_lote_id,quantidade,valor) values(novo,l.id,l.quantidade_produzida,valor_linha);
 end loop;
 return novo;
end $$;
revoke execute on function public.erp_ratear_despesa(uuid,uuid[],text) from public,anon;
grant execute on function public.erp_ratear_despesa(uuid,uuid[],text) to authenticated;
create function public.erp_estornar_rateio(p_id uuid,p_motivo text) returns void
language plpgsql security definer set search_path='' as $$
declare r public.erp_rateios%rowtype;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if coalesce(length(trim(p_motivo)),0)<3 then raise exception 'Informe motivo';end if;
 perform pg_advisory_xact_lock(66121930);
 select * into r from public.erp_rateios where id=p_id and estornado_em is null for update;
 if not found or financeiro_interno.periodo_fechado(r.mes) then raise exception 'Rateio inexistente, estornado ou de período fechado';end if;
 update public.erp_rateios set estornado_em=now(),motivo_estorno=trim(p_motivo) where id=r.id;
end $$;
revoke execute on function public.erp_estornar_rateio(uuid,text) from public,anon;
grant execute on function public.erp_estornar_rateio(uuid,text) to authenticated;
-- Preserve original expense values used for allocation or linked to assets.
create function financeiro_interno.bloquear_rateio_ativo() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if TG_OP='DELETE' then
  if exists(select 1 from public.erp_rateios where movimento_id=old.id and estornado_em is null) then raise exception 'Estorne o rateio antes de alterar a despesa';end if;
  return old;
 end if;
 if (new.valor,new.tipo,new.categoria,new.centro,new.competencia,new.status='Cancelado') is distinct from (old.valor,old.tipo,old.categoria,old.centro,old.competencia,old.status='Cancelado') then
  if exists(select 1 from public.erp_rateios where movimento_id=old.id and estornado_em is null) then raise exception 'Estorne o rateio antes de alterar a despesa';end if;
  if exists(select 1 from public.erp_ativos where movimento_id=old.id) or exists(select 1 from public.erp_ativo_manutencoes where movimento_id=old.id) then raise exception 'Despesa vinculada ao patrimônio; revise o registro';end if;
 end if;
 return new;
end $$;
revoke execute on function financeiro_interno.bloquear_rateio_ativo() from public,anon,authenticated;
create trigger erp_proteger_rateio before update or delete on public.financeiro_movimentos for each row execute function financeiro_interno.bloquear_rateio_ativo();

create function public.erp_cadastrar_ativo(p_nome text,p_identificacao text,p_categoria text,p_localizacao text,p_aquisicao date,p_uso date,p_custo numeric,p_residual numeric,p_vida integer,p_movimento uuid,p_obs text) returns uuid
language plpgsql security definer set search_path='' as $$
declare m public.financeiro_movimentos%rowtype; novo uuid;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if p_uso is null or p_aquisicao is null or p_uso>(now() at time zone 'America/Sao_Paulo')::date or p_aquisicao>p_uso or p_custo is null or p_custo<=0 or p_custo<>round(p_custo,2) or p_residual is null or p_residual<0 or p_residual>p_custo or p_residual<>round(p_residual,2) or p_vida is null or p_vida not between 1 and 600 then raise exception 'Datas, custo, residual ou vida útil inválidos';end if;
 if p_movimento is not null then
  select * into m from public.financeiro_movimentos where id=p_movimento for update;
  if not found or m.tipo<>'Despesa' or m.status='Cancelado' or m.categoria<>'Equipamentos' or m.valor<>p_custo then raise exception 'Lançamento de aquisição incompatível';end if;
  if exists(select 1 from public.erp_ativo_manutencoes where movimento_id=m.id) then raise exception 'Despesa já utilizada em manutenção';end if;
 end if;
 insert into public.erp_ativos(nome,identificacao,categoria,localizacao,data_aquisicao,inicio_uso,custo_aquisicao,residual,vida_meses,movimento_id,observacao)
 values(trim(p_nome),trim(p_identificacao),p_categoria,trim(p_localizacao),p_aquisicao,p_uso,p_custo,p_residual,p_vida,p_movimento,trim(coalesce(p_obs,''))) returning id into novo;
 return novo;
end $$;
revoke execute on function public.erp_cadastrar_ativo(text,text,text,text,date,date,numeric,numeric,integer,uuid,text) from public,anon;
grant execute on function public.erp_cadastrar_ativo(text,text,text,text,date,date,numeric,numeric,integer,uuid,text) to authenticated;
create function public.erp_manutencao_ativo(p_ativo uuid,p_data date,p_descricao text,p_proxima date,p_movimento uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare a public.erp_ativos%rowtype; m public.financeiro_movimentos%rowtype; novo uuid;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 select * into a from public.erp_ativos where id=p_ativo for update;
 if not found or a.baixa_em is not null or p_data is null or p_data<a.data_aquisicao or p_data>(now() at time zone 'America/Sao_Paulo')::date then raise exception 'Ativo ou data inválidos';end if;
 if p_movimento is not null then
  select * into m from public.financeiro_movimentos where id=p_movimento for update;
  if not found or m.tipo<>'Despesa' or m.status='Cancelado' or m.categoria<>'Manutenção' or exists(select 1 from public.erp_ativos where movimento_id=m.id) then raise exception 'Lançamento de manutenção incompatível';end if;
 end if;
 insert into public.erp_ativo_manutencoes(ativo_id,movimento_id,data,descricao,proxima_data) values(a.id,p_movimento,p_data,trim(p_descricao),p_proxima) returning id into novo;
 return novo;
end $$;
revoke execute on function public.erp_manutencao_ativo(uuid,date,text,date,uuid) from public,anon;
grant execute on function public.erp_manutencao_ativo(uuid,date,text,date,uuid) to authenticated;
create function public.erp_baixar_ativo(p_id uuid,p_data date,p_motivo text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if p_data is null or p_data>(now() at time zone 'America/Sao_Paulo')::date or coalesce(length(trim(p_motivo)),0)<3 then raise exception 'Data ou motivo inválido';end if;
 update public.erp_ativos set baixa_em=p_data,motivo_baixa=trim(p_motivo) where id=p_id and baixa_em is null and inicio_uso<=p_data and not exists(select 1 from public.erp_ativo_manutencoes where ativo_id=p_id and data>p_data);
 if not found then raise exception 'Ativo já baixado, inexistente ou data incompatível com manutenção';end if;
end $$;
revoke execute on function public.erp_baixar_ativo(uuid,date,text) from public,anon;
grant execute on function public.erp_baixar_ativo(uuid,date,text) to authenticated;

-- Aggregate only delivered orders; do not return customer names/addresses.
create function public.erp_relatorio_rentabilidade(p_mes date) returns jsonb
language plpgsql security definer set search_path='' as $$
declare resultado jsonb; fim date;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if p_mes is null or extract(day from p_mes)<>1 then raise exception 'Mês inválido';end if;
 fim:=(p_mes+interval '1 month')::date;
 with pedidos_mes as (
  select o.id,coalesce(o.valor_total,o.total) as valor,coalesce(nullif(trim(o.endereco_cidade),''),'Não informado') cidade,coalesce(nullif(trim(o.origem),''),'Não informado') canal
  from public.pedidos o where o.status='entregue' and o.created_at>=(p_mes::timestamp at time zone 'America/Sao_Paulo') and o.created_at<(fim::timestamp at time zone 'America/Sao_Paulo')
 ), rateio_lote as (
  select i.custo_lote_id,sum(i.valor)/max(i.quantidade) custo_un from public.erp_rateio_itens i join public.erp_rateios r on r.id=i.rateio_id where r.estornado_em is null group by i.custo_lote_id
 ), cmv_item as (
  select c.pedido_item_id,sum(c.quantidade) qtd,sum(c.custo_materiais_embalagem) cmv,sum(c.outros_custos_diretos) outros,sum(c.quantidade*coalesce(r.custo_un,0)) rateio
  from public.erp_cmv_vendas c join pedidos_mes o on o.id=c.pedido_id left join rateio_lote r on r.custo_lote_id=c.custo_lote_id
  where c.estornado_at is null group by c.pedido_item_id
 ), produtos_mes as (
  select i.produto_id,coalesce(nullif(trim(i.nome_item),''),'Item sem nome') nome,sum(coalesce(i.quantidade,0)) unidades,
   sum(coalesce(i.quantidade,0)*coalesce(i.preco_unitario,0)) bruto,
   sum(case when i.preco_unitario is null then 1 else 0 end) sem_preco,
   sum(coalesce(c.qtd,0)) cobertas,sum(coalesce(c.cmv,0)) cmv,sum(coalesce(c.outros,0)) outros,sum(coalesce(c.rateio,0)) rateio
  from public.pedido_itens i join pedidos_mes o on o.id=i.pedido_id left join cmv_item c on c.pedido_item_id=i.id
  group by i.produto_id,coalesce(nullif(trim(i.nome_item),''),'Item sem nome')
 ), cidades as (
  select cidade nome,count(*) pedidos,sum(coalesce(valor,0)) receita from pedidos_mes group by cidade
 ), canais as (
  select canal nome,count(*) pedidos,sum(coalesce(valor,0)) receita from pedidos_mes group by canal
 )
 select jsonb_build_object(
  'pedidos',(select count(*) from pedidos_mes),
  'sem_itens',(select count(*) from pedidos_mes p where not exists(select 1 from public.pedido_itens i where i.pedido_id=p.id)),
  'sem_valor',(select count(*) from pedidos_mes where valor is null),
  'total_pedidos',(select coalesce(sum(valor),0) from pedidos_mes),
  'produtos',(select coalesce(jsonb_agg(to_jsonb(p) order by p.bruto desc),'[]'::jsonb) from produtos_mes p),
  'cidades',(select coalesce(jsonb_agg(to_jsonb(c) order by c.receita desc),'[]'::jsonb) from cidades c),
  'canais',(select coalesce(jsonb_agg(to_jsonb(c) order by c.receita desc),'[]'::jsonb) from canais c)
 ) into resultado;
 return resultado;
end $$;
revoke execute on function public.erp_relatorio_rentabilidade(date) from public,anon;
grant execute on function public.erp_relatorio_rentabilidade(date) to authenticated;
