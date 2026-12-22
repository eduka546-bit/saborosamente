-- Rectify only incorrectly recorded refunds or unpaid cancellations.
-- Never requests money back from a customer, changes orders or transmits a refund.
create table public.erp_retificacoes_estorno (
 id uuid primary key default gen_random_uuid(),
 estorno_id uuid not null unique references public.erp_estornos_recebiveis(id),
 referencia text not null check(length(trim(referencia)) between 3 and 300),
 motivo text not null check(length(trim(motivo)) between 3 and 1000),
 anterior_estorno jsonb not null,
 anterior_recebimento jsonb not null,
 anterior_movimento jsonb,
 anterior_taxa jsonb,
 criado_por uuid not null,
 created_at timestamptz not null default clock_timestamp()
);
alter table public.erp_retificacoes_estorno enable row level security;
revoke all on public.erp_retificacoes_estorno from public,anon,authenticated;
grant select on public.erp_retificacoes_estorno to authenticated;
create policy erp_retificacao_estorno_admin on public.erp_retificacoes_estorno for select to authenticated using(public.has_role(auth.uid(),'admin'::public.app_role));
create trigger erp_retificacao_audit after insert on public.erp_retificacoes_estorno for each row execute function financeiro_interno.registrar_alteracao();
alter table public.erp_estornos_recebiveis add column retificacao_id uuid unique references public.erp_retificacoes_estorno(id);
drop index public.erp_estorno_referencia;
create unique index erp_estorno_referencia on public.erp_estornos_recebiveis(recebivel_id,lower(referencia)) where retificacao_id is null;
create unique index erp_cancelamento_pendente_ativo on public.erp_estornos_recebiveis(recebivel_id) where tipo='Cancelamento pendente' and retificacao_id is null;

create or replace function public.erp_cancelar_recebivel_pendente(p_id uuid,p_referencia text,p_motivo text) returns uuid
language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare r public.erp_recebiveis_vendas%rowtype; m public.financeiro_movimentos%rowtype; novo uuid;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if coalesce(length(trim(p_motivo)),0)<3 or coalesce(length(trim(p_referencia)),0) not between 3 and 300 then raise exception 'Informe referência e motivo';end if;
 select * into r from public.erp_recebiveis_vendas where id=p_id for update;
 if not found then raise exception 'Recebível inexistente';end if;
 select * into m from public.financeiro_movimentos where id=r.movimento_id for update;
 if not found or m.status is distinct from 'Pendente' or r.taxa_movimento_id is not null then raise exception 'Somente recebíveis ainda não pagos podem ser cancelados';end if;
 if exists(select 1 from public.erp_estornos_recebiveis where recebivel_id=r.id and retificacao_id is null) then raise exception 'Recebível já revisado';end if;
 perform pg_advisory_xact_lock(66121930);
 if financeiro_interno.periodo_fechado((now() at time zone 'America/Sao_Paulo')::date) then raise exception 'Período do cancelamento fechado';end if;
 update public.financeiro_movimentos set status='Cancelado',observacao=coalesce(observacao,'')||' | Cancelamento: '||trim(p_motivo) where id=m.id;
 insert into public.erp_estornos_recebiveis(recebivel_id,tipo,data,valor,referencia,motivo)
 values(r.id,'Cancelamento pendente',(now() at time zone 'America/Sao_Paulo')::date,r.valor_bruto,trim(p_referencia),trim(p_motivo)) returning id into novo;
 return novo;
end $$;

create or replace function public.erp_registrar_estorno_recebivel(p_id uuid,p_conta uuid,p_data date,p_valor numeric,p_taxa numeric,p_referencia text,p_motivo text) returns uuid
language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare r public.erp_recebiveis_vendas%rowtype; m public.financeiro_movimentos%rowtype; t public.financeiro_movimentos%rowtype; v_anterior numeric; taxa_anterior numeric; mov uuid; taxa_mov uuid; novo uuid;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if coalesce(length(trim(p_motivo)),0)<3 or coalesce(length(trim(p_referencia)),0) not between 3 and 300 then raise exception 'Informe referência e motivo';end if;
 if p_valor is null or p_valor::text in ('NaN','Infinity','-Infinity') or p_valor<=0 or p_valor<>round(p_valor,2) or p_taxa is null or p_taxa::text in ('NaN','Infinity','-Infinity') or p_taxa<0 or p_taxa<>round(p_taxa,2) then raise exception 'Valores inválidos';end if;
 perform 1 from public.financeiro_contas where id=p_conta and ativo for update;
 if not found then raise exception 'Conta inválida ou inativa';end if;
 select * into r from public.erp_recebiveis_vendas where id=p_id for update;
 if not found then raise exception 'Recebível inexistente';end if;
 select * into m from public.financeiro_movimentos where id=r.movimento_id for update;
 if not found or m.status is distinct from 'Liquidado' or m.tipo<>'Receita' or m.valor<>r.valor_bruto then raise exception 'Recebível não liquidado ou divergente';end if;
 if p_data is null or p_data<m.liquidacao or p_data>(now() at time zone 'America/Sao_Paulo')::date then raise exception 'Data de devolução inválida';end if;
 if not exists(select 1 from public.financeiro_contas where id=p_conta and ativo) then raise exception 'Conta inválida ou inativa';end if;
 select coalesce(sum(valor),0),coalesce(sum(taxa_devolvida),0) into v_anterior,taxa_anterior from public.erp_estornos_recebiveis where recebivel_id=r.id and tipo='Estorno confirmado' and retificacao_id is null;
 if v_anterior+p_valor>r.valor_bruto then raise exception 'Estorno excede o valor recebido';end if;
 if p_taxa>0 then
  select * into t from public.financeiro_movimentos where id=r.taxa_movimento_id for update;
  if not found or t.status<>'Liquidado' or t.tipo<>'Despesa' or taxa_anterior+p_taxa>t.valor then raise exception 'Taxa devolvida excede a taxa efetivamente registrada';end if;
 end if;
 if exists(select 1 from public.erp_estornos_recebiveis where recebivel_id=r.id and lower(referencia)=lower(trim(p_referencia)) and retificacao_id is null) then raise exception 'Referência de estorno já registrada';end if;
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

create or replace function public.erp_retificar_liquidacao(p_recebivel uuid,p_repasse uuid,p_referencia text,p_motivo text)
returns uuid language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare ids uuid[]; grupo public.erp_repasses_adquirentes%rowtype;r public.erp_recebiveis_vendas%rowtype;m public.financeiro_movimentos%rowtype;t public.financeiro_movimentos%rowtype;
 conta uuid;novo uuid; dado jsonb; fotos jsonb:='[]';rec uuid;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if (p_recebivel is null)=(p_repasse is null) or coalesce(length(trim(p_referencia)),0) not between 3 and 300 or coalesce(length(trim(p_motivo)),0) not between 3 and 1000 then raise exception 'Selecione parcela ou repasse e informe referência e motivo';end if;
 if p_repasse is not null then
  select * into grupo from public.erp_repasses_adquirentes where id=p_repasse and retificacao_id is null;
  if not found then raise exception 'Repasse não encontrado ou já retificado';end if;
  conta:=grupo.conta_id;
  select array_agg(recebivel_id order by recebivel_id) into ids from public.erp_repasse_itens where repasse_id=p_repasse and retificacao_id is null;
 else
  ids:=array[p_recebivel];
  select m1.conta_id into conta from public.erp_recebiveis_vendas r1 join public.financeiro_movimentos m1 on m1.id=r1.movimento_id where r1.id=p_recebivel;
 end if;
 if conta is null or coalesce(cardinality(ids),0)=0 then raise exception 'Nenhuma liquidação válida';end if;
 perform 1 from public.financeiro_contas where id=conta for update;
 if p_repasse is not null then
  perform 1 from public.erp_repasses_adquirentes where id=p_repasse and retificacao_id is null for update;
  if not found then raise exception 'Repasse já retificado';end if;
 end if;
 perform 1 from public.erp_recebiveis_vendas where id=any(ids) order by id for update;
 perform 1 from public.financeiro_movimentos where id in(select movimento_id from public.erp_recebiveis_vendas where id=any(ids) union select taxa_movimento_id from public.erp_recebiveis_vendas where id=any(ids)) order by id for update;
 perform pg_advisory_xact_lock(66121930);
 foreach rec in array ids loop
  select * into r from public.erp_recebiveis_vendas where id=rec;
  if not found then raise exception 'Recebível inexistente';end if;
  select * into m from public.financeiro_movimentos where id=r.movimento_id;
  if not found or m.status<>'Liquidado' or m.tipo<>'Receita' or m.conta_id is distinct from conta or m.valor<>r.valor_bruto or m.documento is distinct from r.pedido_id::text then raise exception 'Recebível não liquidado ou divergente';end if;
  if p_repasse is null and exists(select 1 from public.erp_repasse_itens where recebivel_id=r.id and retificacao_id is null) then raise exception 'Parcela pertence a repasse agrupado; retifique o lote inteiro';end if;
  if p_repasse is not null and not exists(select 1 from public.erp_repasse_itens where repasse_id=p_repasse and recebivel_id=r.id and movimento_id=m.id and taxa_movimento_id is not distinct from r.taxa_movimento_id and bruto=r.valor_bruto and retificacao_id is null) then raise exception 'Vínculo de repasse divergente';end if;
  if exists(select 1 from public.erp_estornos_recebiveis where recebivel_id=r.id and retificacao_id is null) then raise exception 'Recebível possui estorno/cancelamento; revisão específica necessária';end if;
  if exists(select 1 from public.erp_conciliacoes where movimento_id in(m.id,r.taxa_movimento_id) and ativo) then raise exception 'Desfaça todas as conciliações destes movimentos antes da retificação';end if;
  if financeiro_interno.periodo_fechado(m.competencia) or financeiro_interno.periodo_fechado(m.liquidacao) then raise exception 'Competência ou caixa fechado; reabra antes de corrigir';end if;
  t:=null;
  if r.taxa_movimento_id is not null then
   select * into t from public.financeiro_movimentos where id=r.taxa_movimento_id;
   if not found or t.status<>'Liquidado' or t.tipo<>'Despesa' or t.conta_id is distinct from conta or t.liquidacao is distinct from m.liquidacao or t.categoria<>'Taxas de pagamento' then raise exception 'Taxa vinculada divergente';end if;
   if financeiro_interno.periodo_fechado(t.competencia) or financeiro_interno.periodo_fechado(t.liquidacao) then raise exception 'Período de taxa fechado';end if;
  end if;
  fotos:=fotos||jsonb_build_array(jsonb_build_object('r',to_jsonb(r),'m',to_jsonb(m),'t',case when t.id is null then null else to_jsonb(t) end));
 end loop;
 insert into public.erp_retificacoes_liquidacao(repasse_id,referencia,motivo,criado_por) values(p_repasse,trim(p_referencia),trim(p_motivo),auth.uid()) returning id into novo;
 if p_repasse is not null then
  update public.erp_repasses_adquirentes set retificacao_id=novo where id=p_repasse;
  update public.erp_repasse_itens set retificacao_id=novo where repasse_id=p_repasse and retificacao_id is null;
 end if;
 for dado in select value from jsonb_array_elements(fotos) loop
  update public.erp_recebiveis_vendas set taxa_movimento_id=null where id=(dado->'r'->>'id')::uuid;
  update public.financeiro_movimentos set status='Pendente',liquidacao=null,conta_id=null,observacao=concat_ws(' | ',observacao,'Retificação de baixa '||novo::text) where id=(dado->'m'->>'id')::uuid;
  if dado->'t'->>'id' is not null then
   update public.financeiro_movimentos set status='Cancelado',liquidacao=null,conta_id=null,observacao=concat_ws(' | ',observacao,'Taxa cancelada por retificação '||novo::text) where id=(dado->'t'->>'id')::uuid;
  end if;
  insert into public.erp_retificacao_liquidacao_itens(retificacao_id,recebivel_id,movimento_id,taxa_movimento_id,anterior_recebivel,anterior_movimento,anterior_taxa)
  values(novo,(dado->'r'->>'id')::uuid,(dado->'m'->>'id')::uuid,(dado->'t'->>'id')::uuid,dado->'r',dado->'m',nullif(dado->'t','null'::jsonb));
 end loop;
 return novo;
end $$;


-- Active refund/cancellation protects the source; a retired refund's own
-- opposing movements remain immutable permanently after cancellation.
create or replace function financeiro_interno.proteger_estorno_recebivel() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if old.status='Cancelado' and exists(select 1 from public.erp_estornos_recebiveis e where e.retificacao_id is not null and old.id in(e.movimento_id,e.taxa_movimento_id)) then
  if (to_jsonb(new)-'updated_at') is distinct from (to_jsonb(old)-'updated_at') then raise exception 'Estorno retificado preservado no histórico';end if;
 end if;
 if (new.tipo,new.valor,new.status,new.conta_id,new.destino_id,new.liquidacao,new.competencia,new.categoria,new.natureza,new.centro,new.documento) is distinct from
 (old.tipo,old.valor,old.status,old.conta_id,old.destino_id,old.liquidacao,old.competencia,old.categoria,old.natureza,old.centro,old.documento)
 and exists(select 1 from public.erp_estornos_recebiveis e join public.erp_recebiveis_vendas r on r.id=e.recebivel_id where e.retificacao_id is null and old.id in(e.movimento_id,e.taxa_movimento_id,r.movimento_id,r.taxa_movimento_id)) then
  raise exception 'Movimento vinculado a estorno/cancelamento auditado; revisão específica necessária';
 end if;
 return new;
end $$;

create function public.erp_retificar_estorno(p_estorno uuid,p_referencia text,p_motivo text) returns uuid
language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare e public.erp_estornos_recebiveis%rowtype;r public.erp_recebiveis_vendas%rowtype; origem public.financeiro_movimentos%rowtype; m public.financeiro_movimentos%rowtype;t public.financeiro_movimentos%rowtype; novo uuid; conta uuid;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if coalesce(length(trim(p_referencia)),0) not between 3 and 300 or coalesce(length(trim(p_motivo)),0) not between 3 and 1000 then raise exception 'Informe referência e motivo';end if;
 select * into e from public.erp_estornos_recebiveis where id=p_estorno and retificacao_id is null;
 if not found then raise exception 'Estorno inexistente ou já retificado';end if;
 if e.movimento_id is not null then
  select conta_id into conta from public.financeiro_movimentos where id=e.movimento_id;
  if conta is null then raise exception 'Conta de estorno divergente';end if;
  perform 1 from public.financeiro_contas where id=conta for update;
 end if;
 select * into r from public.erp_recebiveis_vendas where id=e.recebivel_id for update;
 if not found then raise exception 'Recebível inexistente';end if;
 select * into e from public.erp_estornos_recebiveis where id=p_estorno and retificacao_id is null for update;
 if not found then raise exception 'Estorno já retificado';end if;
 perform 1 from public.financeiro_movimentos where id in(r.movimento_id,e.movimento_id,e.taxa_movimento_id) order by id for update;
 perform pg_advisory_xact_lock(66121930);
 select * into origem from public.financeiro_movimentos where id=r.movimento_id;
 if not found or origem.tipo<>'Receita' or origem.valor<>r.valor_bruto then raise exception 'Recebimento original divergente';end if;
 if financeiro_interno.periodo_fechado(e.data) then raise exception 'Período do estorno fechado; reabra antes da retificação';end if;
 if e.tipo='Cancelamento pendente' then
  if origem.status<>'Cancelado' or r.taxa_movimento_id is not null or e.valor<>r.valor_bruto or exists(select 1 from public.erp_estornos_recebiveis where recebivel_id=r.id and id<>e.id and retificacao_id is null) then raise exception 'Cancelamento divergente';end if;
  if financeiro_interno.periodo_fechado(origem.competencia) then raise exception 'Competência original fechada';end if;
 else
  if origem.status<>'Liquidado' then raise exception 'Recebível original não liquidado';end if;
  select * into m from public.financeiro_movimentos where id=e.movimento_id;
  if not found or m.status<>'Liquidado' or m.tipo<>'Despesa' or m.categoria<>'Estorno de vendas' or m.valor<>e.valor or m.conta_id is distinct from conta or m.competencia<>e.data or m.liquidacao<>e.data then raise exception 'Movimento de devolução divergente';end if;
  if e.taxa_movimento_id is not null then
   select * into t from public.financeiro_movimentos where id=e.taxa_movimento_id;
   if not found or t.status<>'Liquidado' or t.tipo<>'Receita' or t.categoria<>'Estorno de taxas' or t.valor<>e.taxa_devolvida or t.conta_id is distinct from conta or t.competencia<>e.data or t.liquidacao<>e.data then raise exception 'Movimento de taxa devolvida divergente';end if;
  end if;
  if exists(select 1 from public.erp_conciliacoes where movimento_id in(e.movimento_id,e.taxa_movimento_id) and ativo) then raise exception 'Desfaça a conciliação dos movimentos de estorno antes da retificação';end if;
 end if;
 -- For a refund, cancel only the erroneous opposing movements; keep the original receipt.
 -- Archive the association before atomically cancelling the related movements.
 insert into public.erp_retificacoes_estorno(estorno_id,referencia,motivo,anterior_estorno,anterior_recebimento,anterior_movimento,anterior_taxa,criado_por)
 values(e.id,trim(p_referencia),trim(p_motivo),to_jsonb(e),to_jsonb(origem),case when m.id is null then null else to_jsonb(m) end,case when t.id is null then null else to_jsonb(t) end,auth.uid()) returning id into novo;
 update public.erp_estornos_recebiveis set retificacao_id=novo where id=e.id;
 if e.tipo='Cancelamento pendente' then
  update public.financeiro_movimentos set status='Pendente',observacao=concat_ws(' | ',observacao,'Cancelamento retificado '||novo::text) where id=origem.id;
 else
  update public.financeiro_movimentos set status='Cancelado',conta_id=null,liquidacao=null,observacao=concat_ws(' | ',observacao,'Estorno retificado '||novo::text) where id in(e.movimento_id,e.taxa_movimento_id);
 end if;
 return novo;
end $$;
revoke execute on function public.erp_retificar_estorno(uuid,text,text) from public,anon;
grant execute on function public.erp_retificar_estorno(uuid,text,text) to authenticated;
