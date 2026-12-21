-- Preserve the kitchen's existing unit conventions. The newer ERP receipt is an
-- atomic, explicitly confirmed addition to existing physical stock.
alter table public.cozinha_movimentacoes_ingredientes drop constraint cozinha_movimentacoes_ingredientes_tipo_check;
alter table public.cozinha_movimentacoes_ingredientes add constraint cozinha_movimentacoes_ingredientes_tipo_check
 check(tipo in ('consumo_producao','estorno_producao','ajuste','entrada_compra','perda','estorno_compra'));
create table public.erp_entradas_estoque (
 id uuid primary key default gen_random_uuid(),
 custo_compra_id uuid not null references public.erp_custos_compras(id),
 estoque_id uuid not null references public.cozinha_estoque(id),
 unidade text not null,
 anterior numeric not null check(anterior>=0),
 entrada numeric not null check(entrada>0),
 posterior numeric not null check(posterior=anterior+entrada),
 valor_anterior numeric(16,2) not null check(valor_anterior>=0),
 valor_compra numeric(14,2) not null check(valor_compra>0),
 custo_medio numeric(20,8) not null check(custo_medio>=0),
 motivo text not null check(length(trim(motivo))>=3),
 movimentacao_id uuid not null references public.cozinha_movimentacoes_ingredientes(id),
 estorno_id uuid references public.cozinha_movimentacoes_ingredientes(id),
 motivo_estorno text,
 created_at timestamptz not null default now(),
 estornado_at timestamptz
);
create unique index erp_entrada_ativa on public.erp_entradas_estoque(custo_compra_id) where estorno_id is null;
create table public.erp_cmv_vendas (
 id uuid primary key default gen_random_uuid(),
 pedido_item_id uuid not null references public.pedido_itens(id),
 pedido_id uuid not null references public.pedidos(id),
 custo_lote_id uuid not null references public.erp_custos_lotes(id),
 quantidade integer not null check(quantidade>0),
 custo_materiais_embalagem numeric(14,2) not null check(custo_materiais_embalagem>=0),
 outros_custos_diretos numeric(14,2) not null check(outros_custos_diretos>=0),
 competencia date not null,
 observacao text not null check(length(trim(observacao))>=3),
 created_at timestamptz not null default now(),
 estornado_at timestamptz,
 motivo_estorno text
);
create unique index erp_cmv_item_lote_ativo on public.erp_cmv_vendas(pedido_item_id,custo_lote_id) where estornado_at is null;
create index erp_cmv_data on public.erp_cmv_vendas(competencia);
do $$ declare t text; begin
 foreach t in array array['erp_entradas_estoque','erp_cmv_vendas'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('create policy erp_admin on public.%I for select to authenticated using(public.has_role(auth.uid(),''admin''::public.app_role))',t);
  execute format('create trigger erp_audit after insert or update on public.%I for each row execute function financeiro_interno.registrar_alteracao()',t);
 end loop;
end $$;

create function public.erp_receber_estoque(p_custo uuid,p_saldo_conferido numeric,p_valor_anterior numeric,p_motivo text)
returns uuid language plpgsql security definer set search_path='' as $$
declare c public.erp_custos_compras%rowtype; e public.cozinha_estoque%rowtype; q numeric; mov uuid; novo uuid;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 select * into c from public.erp_custos_compras where id=p_custo for update;
 if not found then raise exception 'Custo de compra inexistente';end if;
 if exists(select 1 from public.erp_entradas_estoque where custo_compra_id=c.id and estorno_id is null) then raise exception 'Entrada já registrada';end if;
 select * into e from public.cozinha_estoque where ingrediente_id=c.ingrediente_id for update;
 if not found then raise exception 'Ingrediente não encontrado no estoque da cozinha';end if;
 if p_saldo_conferido is null or p_saldo_conferido<>e.quantidade_atual or p_saldo_conferido<0 then raise exception 'Saldo físico mudou ou não foi confirmado. Atualize a consulta.';end if;
 q:=case when c.unidade='kg' and e.unidade='g' then c.quantidade*1000 when c.unidade=e.unidade then c.quantidade else null end;
 if q is null then raise exception 'Unidades incompatíveis com estoque';end if;
 if p_valor_anterior is null or p_valor_anterior<0 or p_valor_anterior<>round(p_valor_anterior,2) or (e.quantidade_atual=0 and p_valor_anterior<>0) or (e.quantidade_atual>0 and p_valor_anterior=0) then raise exception 'Informe o valor total comprovado do estoque anterior';end if;
 if coalesce(length(trim(p_motivo)),0)<3 then raise exception 'Informe critério de valorização e confirmação física';end if;
 update public.cozinha_estoque set quantidade_atual=e.quantidade_atual+q,updated_at=now(),updated_by=auth.uid() where id=e.id;
 insert into public.cozinha_movimentacoes_ingredientes(ingrediente_id,tipo,quantidade,observacao,criado_por)
 values(c.ingrediente_id,'entrada_compra',q,'ERP custo '||c.id,auth.uid()) returning id into mov;
 insert into public.erp_entradas_estoque(custo_compra_id,estoque_id,unidade,anterior,entrada,posterior,valor_anterior,valor_compra,custo_medio,motivo,movimentacao_id)
 values(c.id,e.id,e.unidade,e.quantidade_atual,q,e.quantidade_atual+q,p_valor_anterior,c.custo_total,(p_valor_anterior+c.custo_total)/(case when e.unidade='g' then (e.quantidade_atual+q)/1000 else e.quantidade_atual+q end),trim(p_motivo),mov) returning id into novo;
 return novo;
end $$;
revoke execute on function public.erp_receber_estoque(uuid,numeric,numeric,text) from public,anon;
grant execute on function public.erp_receber_estoque(uuid,numeric,numeric,text) to authenticated;

-- Safe reversal only when no stock write occurred since receipt. Preserve audit.
create function public.erp_estornar_entrada(p_id uuid,p_motivo text) returns void
language plpgsql security definer set search_path='' as $$
declare r public.erp_entradas_estoque%rowtype; e public.cozinha_estoque%rowtype; c public.erp_custos_compras%rowtype; mov uuid;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if coalesce(length(trim(p_motivo)),0)<3 then raise exception 'Informe motivo do estorno';end if;
 select * into r from public.erp_entradas_estoque where id=p_id for update;
 if not found or r.estorno_id is not null then raise exception 'Entrada inexistente ou estornada';end if;
 select * into c from public.erp_custos_compras where id=r.custo_compra_id for update;
 if exists(select 1 from public.erp_custos_lote_itens where compra_custo_id=c.id) then raise exception 'Compra já utilizada no custo de lote';end if;
 select * into e from public.cozinha_estoque where id=r.estoque_id for update;
 if not found or e.quantidade_atual<>r.posterior or e.updated_at is distinct from r.created_at then raise exception 'Estoque mudou desde a entrada; faça revisão física assistida';end if;
 update public.cozinha_estoque set quantidade_atual=r.anterior,updated_at=now(),updated_by=auth.uid() where id=e.id;
 insert into public.cozinha_movimentacoes_ingredientes(ingrediente_id,tipo,quantidade,observacao,criado_por)
 values(c.ingrediente_id,'estorno_compra',-r.entrada,trim(p_motivo),auth.uid()) returning id into mov;
 update public.erp_entradas_estoque set estorno_id=mov,motivo_estorno=trim(p_motivo),estornado_at=now() where id=r.id;
end $$;
revoke execute on function public.erp_estornar_entrada(uuid,text) from public,anon;
grant execute on function public.erp_estornar_entrada(uuid,text) to authenticated;

-- Explicit item-to-lot confirmation: no automatic guess of sold sizes or physical stock.
create function public.erp_vincular_cmv(p_item uuid,p_lote_custo uuid,p_quantidade integer,p_obs text) returns uuid
language plpgsql security definer set search_path='' as $$
declare i public.pedido_itens%rowtype; o public.pedidos%rowtype; c public.erp_custos_lotes%rowtype; l public.cozinha_lotes_producao%rowtype; usado int; custo_usado numeric; outros_usados numeric; novo uuid; d date;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if p_quantidade is null or p_quantidade<=0 or coalesce(length(trim(p_obs)),0)<3 then raise exception 'Confirme quantidade, gramatura e lote efetivamente vendido';end if;
 select * into i from public.pedido_itens where id=p_item for update;
 if not found or i.produto_id is null then raise exception 'Item sem produto vinculado';end if;
 select * into o from public.pedidos where id=i.pedido_id for update;
 if not found or o.status is distinct from 'entregue' then raise exception 'Somente pedidos entregues';end if;
 select * into c from public.erp_custos_lotes where id=p_lote_custo for update;
 if not found then raise exception 'Lote não custeado';end if;
 select * into l from public.cozinha_lotes_producao where id=c.lote_id;
 d:=(o.created_at at time zone 'America/Sao_Paulo')::date;
 if not found or l.produto_id is distinct from i.produto_id or c.data_fabricacao>d then raise exception 'Produto ou data do lote incompatível';end if;
 if p_quantidade+coalesce((select sum(quantidade) from public.erp_cmv_vendas where pedido_item_id=i.id and estornado_at is null),0)>i.quantidade then raise exception 'Quantidade excede item vendido';end if;
 select coalesce(sum(quantidade),0),coalesce(sum(custo_materiais_embalagem),0),coalesce(sum(outros_custos_diretos),0) into usado,custo_usado,outros_usados from public.erp_cmv_vendas where custo_lote_id=c.id and estornado_at is null;
 if usado+p_quantidade>c.quantidade_produzida then raise exception 'Quantidade excede lote';end if;
 insert into public.erp_cmv_vendas(pedido_item_id,pedido_id,custo_lote_id,quantidade,custo_materiais_embalagem,outros_custos_diretos,competencia,observacao)
 values(i.id,o.id,c.id,p_quantidade,round(p_quantidade*(c.materiais+c.embalagens-custo_usado)/(c.quantidade_produzida-usado),2),round(p_quantidade*(c.outros-outros_usados)/(c.quantidade_produzida-usado),2),d,trim(p_obs)) returning id into novo;
 return novo;
end $$;
revoke execute on function public.erp_vincular_cmv(uuid,uuid,integer,text) from public,anon;
grant execute on function public.erp_vincular_cmv(uuid,uuid,integer,text) to authenticated;
create function public.erp_estornar_cmv(p_id uuid,p_motivo text) returns void
language plpgsql security definer set search_path='' as $$
declare r public.erp_cmv_vendas%rowtype;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if coalesce(length(trim(p_motivo)),0)<3 then raise exception 'Informe o motivo';end if;
 select * into r from public.erp_cmv_vendas where id=p_id and estornado_at is null for update;
 if not found then raise exception 'Vínculo inexistente ou estornado';end if;
 perform 1 from public.pedido_itens where id=r.pedido_item_id for update;
 perform 1 from public.erp_custos_lotes where id=r.custo_lote_id for update;
 update public.erp_cmv_vendas set estornado_at=now(),motivo_estorno=trim(p_motivo) where id=r.id;
end $$;
revoke execute on function public.erp_estornar_cmv(uuid,text) from public,anon;
grant execute on function public.erp_estornar_cmv(uuid,text) to authenticated;
