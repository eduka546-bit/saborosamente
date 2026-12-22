-- Retire only erroneous managerial cost registrations, without repricing posted
-- documents, moving physical stock, or rewriting historical cost allocations.
create table public.erp_retificacoes_custos (
 id uuid primary key default gen_random_uuid(),
 custo_compra_id uuid unique references public.erp_custos_compras(id),
 custo_lote_id uuid unique references public.erp_custos_lotes(id),
 referencia text not null check(length(trim(referencia)) between 3 and 300),
 motivo text not null check(length(trim(motivo)) between 3 and 1000),
 anterior jsonb not null,
 consumos_anteriores jsonb not null default '[]',
 criado_por uuid not null,
 created_at timestamptz not null default clock_timestamp(),
 check((custo_compra_id is null)<>(custo_lote_id is null))
);
alter table public.erp_retificacoes_custos enable row level security;
revoke all on public.erp_retificacoes_custos from public,anon,authenticated;
grant select on public.erp_retificacoes_custos to authenticated;
create policy erp_retificacao_custo_admin on public.erp_retificacoes_custos for select to authenticated using(public.has_role(auth.uid(),'admin'::public.app_role));
create trigger erp_retificacao_audit after insert on public.erp_retificacoes_custos for each row execute function financeiro_interno.registrar_alteracao();
alter table public.erp_custos_compras add column retificacao_id uuid unique references public.erp_retificacoes_custos(id);
alter table public.erp_custos_lotes add column retificacao_id uuid unique references public.erp_retificacoes_custos(id);
alter table public.erp_custos_compras drop constraint erp_custos_compras_documento_id_item_indice_key;
alter table public.erp_custos_lotes drop constraint erp_custos_lotes_lote_id_key;
create unique index erp_custo_compra_ativo on public.erp_custos_compras(documento_id,item_indice) where retificacao_id is null;
create unique index erp_custo_lote_ativo on public.erp_custos_lotes(lote_id) where retificacao_id is null;

create or replace function public.erp_registrar_custo_compra(p_documento uuid,p_indice integer,p_ingrediente uuid,p_quantidade numeric,p_custo numeric,p_justificativa text)
returns uuid language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare d public.erp_documentos_fiscais%rowtype; i public.cozinha_ingredientes%rowtype; item jsonb; un text; novo uuid;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado'; end if;
 select * into d from public.erp_documentos_fiscais where id=p_documento for update;
 if not found or d.direcao<>'Entrada' or d.origem<>'XML' then raise exception 'Selecione uma nota XML de entrada'; end if;
 if p_indice is null or p_indice<0 or p_indice>=jsonb_array_length(d.itens) then raise exception 'Item fiscal inválido'; end if;
 item:=d.itens->p_indice;
 if p_quantidade is null or p_quantidade::text in ('NaN','Infinity','-Infinity') or p_quantidade<=0 or p_quantidade<>round(p_quantidade,6) or p_custo is null or p_custo::text in ('NaN','Infinity','-Infinity') or p_custo<=0 or p_custo<>round(p_custo,2) then raise exception 'Quantidade ou custo inválidos'; end if;
 if coalesce(length(trim(p_justificativa)),0)<3 then raise exception 'Informe a conversão da embalagem e composição do custo'; end if;
 if d.data_emissao>(now() at time zone 'America/Sao_Paulo')::date then raise exception 'Nota de data futura'; end if;
 select * into i from public.cozinha_ingredientes where id=p_ingrediente and ativo;
 if not found then raise exception 'Ingrediente inválido ou inativo'; end if;
 un:=case lower(i.unidade_medida) when 'g' then 'kg' when 'kg' then 'kg' when 'l' then 'L' when 'un' then 'un' else null end;
 if un is null then raise exception 'Unidade do ingrediente não suportada'; end if;
 if un='un' and p_quantidade<>trunc(p_quantidade) then raise exception 'Informe uma quantidade inteira de unidades'; end if;
 perform pg_advisory_xact_lock(66121930);
 if financeiro_interno.periodo_fechado(d.data_emissao) then raise exception 'Competência da compra fechada';end if;
 if coalesce((select sum(custo_total) from public.erp_custos_compras where documento_id=d.id and retificacao_id is null),0)+p_custo>d.valor_total then raise exception 'Custo alocado excede o valor total da nota'; end if;
 insert into public.erp_custos_compras(documento_id,item_indice,ingrediente_id,unidade,quantidade,custo_total,data_compra,descricao_item,justificativa)
 values(d.id,p_indice,i.id,un,p_quantidade,p_custo,d.data_emissao,item->>'descricao',trim(p_justificativa)) returning id into novo;
 return novo;
end $$;

create or replace function public.erp_registrar_custo_lote(p_lote uuid,p_itens jsonb,p_embalagens numeric,p_outros numeric,p_observacao text)
returns uuid language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare l public.cozinha_lotes_producao%rowtype; c public.erp_custos_compras%rowtype; linha jsonb; q numeric; usado numeric; custo numeric; total numeric:=0; novo uuid; detalhes jsonb:='[]'::jsonb;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado'; end if;
 select * into l from public.cozinha_lotes_producao where id=p_lote for update;
 if not found or l.quantidade_inicial<=0 or l.data_fabricacao is null then raise exception 'Lote sem quantidade ou data de fabricação confirmada'; end if;
 if exists(select 1 from public.erp_custos_lotes where lote_id=p_lote and retificacao_id is null) then raise exception 'Lote já custeado'; end if;
 if jsonb_typeof(p_itens) is distinct from 'array' or jsonb_array_length(p_itens) not between 1 and 200 then raise exception 'Informe de 1 a 200 consumos'; end if;
 if p_embalagens is null or p_outros is null or p_embalagens::text in ('NaN','Infinity','-Infinity') or p_outros::text in ('NaN','Infinity','-Infinity') or p_embalagens<0 or p_outros<0 or p_embalagens<>round(p_embalagens,2) or p_outros<>round(p_outros,2) then raise exception 'Custos adicionais inválidos'; end if;
 if coalesce(length(trim(p_observacao)),0)<3 then raise exception 'Informe a origem dos valores e confirme consumo real'; end if;
 if (select count(distinct x->>'compra_id') from jsonb_array_elements(p_itens) x)<>jsonb_array_length(p_itens) then raise exception 'Compra duplicada ou inválida'; end if;
 for linha in select x from jsonb_array_elements(p_itens) x order by x->>'compra_id' loop
  select * into c from public.erp_custos_compras where id=(linha->>'compra_id')::uuid and retificacao_id is null for update;
  if not found or c.data_compra>l.data_fabricacao then raise exception 'Compra inexistente ou posterior à produção'; end if;
  q:=(linha->>'quantidade')::numeric;
  if q is null or q::text in ('NaN','Infinity','-Infinity') or q<=0 or q<>round(q,6) or (c.unidade='un' and q<>trunc(q)) then raise exception 'Consumo inválido'; end if;
  select coalesce(sum(it.quantidade),0) into usado from public.erp_custos_lote_itens it join public.erp_custos_lotes lc on lc.id=it.custo_lote_id where it.compra_custo_id=c.id and lc.retificacao_id is null;
  if q+usado>c.quantidade then raise exception 'Quantidade excede saldo de custo ainda não alocado'; end if;
  custo:=round((q+usado)*c.custo_total/c.quantidade,2)-round(usado*c.custo_total/c.quantidade,2);
  total:=total+custo;
  detalhes:=detalhes||jsonb_build_array(jsonb_build_object('id',c.id,'q',q,'custo',custo));
 end loop;
 perform pg_advisory_xact_lock(66121930);
 if financeiro_interno.periodo_fechado(l.data_fabricacao) then raise exception 'Competência do lote fechada';end if;
 if total<=0 then raise exception 'Custo de materiais deve ser positivo'; end if;
 insert into public.erp_custos_lotes(lote_id,quantidade_produzida,data_fabricacao,materiais,embalagens,outros,observacao)
 values(l.id,l.quantidade_inicial,l.data_fabricacao,total,p_embalagens,p_outros,trim(p_observacao)) returning id into novo;
 for linha in select * from jsonb_array_elements(detalhes) loop
  insert into public.erp_custos_lote_itens(custo_lote_id,compra_custo_id,quantidade,custo)
  values(novo,(linha->>'id')::uuid,(linha->>'q')::numeric,(linha->>'custo')::numeric);
 end loop;
 return novo;
end $$;

create or replace function public.erp_receber_estoque(p_custo uuid,p_saldo_conferido numeric,p_valor_anterior numeric,p_motivo text)
returns uuid language plpgsql security definer set search_path='' as $$
declare c public.erp_custos_compras%rowtype; e public.cozinha_estoque%rowtype; q numeric; mov uuid; novo uuid;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 select * into c from public.erp_custos_compras where id=p_custo and retificacao_id is null for update;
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

create or replace function public.erp_estornar_entrada(p_id uuid,p_motivo text) returns void
language plpgsql security definer set search_path='' as $$
declare r public.erp_entradas_estoque%rowtype; e public.cozinha_estoque%rowtype; c public.erp_custos_compras%rowtype; mov uuid;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if coalesce(length(trim(p_motivo)),0)<3 then raise exception 'Informe motivo do estorno';end if;
 select * into r from public.erp_entradas_estoque where id=p_id for update;
 if not found or r.estorno_id is not null then raise exception 'Entrada inexistente ou estornada';end if;
 select * into c from public.erp_custos_compras where id=r.custo_compra_id for update;
 if exists(select 1 from public.erp_custos_lote_itens it join public.erp_custos_lotes lc on lc.id=it.custo_lote_id where it.compra_custo_id=c.id and lc.retificacao_id is null) then raise exception 'Compra já utilizada no custo de lote';end if;
 select * into e from public.cozinha_estoque where id=r.estoque_id for update;
 if not found or e.quantidade_atual<>r.posterior or e.updated_at is distinct from r.created_at then raise exception 'Estoque mudou desde a entrada; faça revisão física assistida';end if;
 update public.cozinha_estoque set quantidade_atual=r.anterior,updated_at=now(),updated_by=auth.uid() where id=e.id;
 insert into public.cozinha_movimentacoes_ingredientes(ingrediente_id,tipo,quantidade,observacao,criado_por)
 values(c.ingrediente_id,'estorno_compra',-r.entrada,trim(p_motivo),auth.uid()) returning id into mov;
 update public.erp_entradas_estoque set estorno_id=mov,motivo_estorno=trim(p_motivo),estornado_at=now() where id=r.id;
end $$;

create or replace function public.erp_vincular_cmv(p_item uuid,p_lote_custo uuid,p_quantidade integer,p_obs text) returns uuid
language plpgsql security definer set search_path='' as $$
declare i public.pedido_itens%rowtype; o public.pedidos%rowtype; c public.erp_custos_lotes%rowtype; l public.cozinha_lotes_producao%rowtype; usado int; custo_usado numeric; outros_usados numeric; novo uuid; d date;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if p_quantidade is null or p_quantidade<=0 or coalesce(length(trim(p_obs)),0)<3 then raise exception 'Confirme quantidade, gramatura e lote efetivamente vendido';end if;
 select * into i from public.pedido_itens where id=p_item for update;
 if not found or i.produto_id is null then raise exception 'Item sem produto vinculado';end if;
 select * into o from public.pedidos where id=i.pedido_id for update;
 if not found or o.status is distinct from 'entregue' then raise exception 'Somente pedidos entregues';end if;
 select * into c from public.erp_custos_lotes where id=p_lote_custo and retificacao_id is null for update;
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

create or replace function public.erp_ratear_despesa(p_movimento uuid,p_lotes uuid[],p_motivo text) returns uuid
language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare m public.financeiro_movimentos%rowtype; l public.erp_custos_lotes%rowtype; mes date; total bigint; n integer; acumulado bigint:=0; valor_linha numeric; novo uuid;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if coalesce(length(trim(p_motivo)),0)<3 or coalesce(cardinality(p_lotes),0) not between 1 and 500 then raise exception 'Confirme lotes e critério';end if;
 -- Same lock as closure. Lock ledger row first, matching financial update order.
 select * into m from public.financeiro_movimentos where id=p_movimento for update;
 perform 1 from public.erp_custos_lotes where id=any(p_lotes) and retificacao_id is null order by id for update;
 perform pg_advisory_xact_lock(66121930);
 if m.id is null or m.tipo<>'Despesa' or m.status='Cancelado' or m.categoria not in ('Aluguel','Energia elétrica','Água','Gás','Funcionários','Encargos e benefícios','Manutenção','Limpeza e higiene','Internet e telefone','Sistemas e assinaturas') or m.centro not in ('Cozinha','Compartilhado') then raise exception 'Despesa indireta da cozinha inválida';end if;
 mes:=date_trunc('month',m.competencia)::date;
 if financeiro_interno.periodo_fechado(m.competencia) then raise exception 'Competência fechada';end if;
 if exists(select 1 from public.erp_rateios where movimento_id=m.id and estornado_em is null) then raise exception 'Despesa já rateada';end if;
 select count(*),coalesce(sum(quantidade_produzida),0) into n,total from public.erp_custos_lotes where id=any(p_lotes) and retificacao_id is null and data_fabricacao>=mes and data_fabricacao<mes+interval '1 month';
 if n<>cardinality(p_lotes) or total<=0 then raise exception 'Lotes duplicados, inexistentes ou de outro mês';end if;
 insert into public.erp_rateios(movimento_id,mes,valor,total_unidades,motivo) values(m.id,mes,m.valor,total,trim(p_motivo)) returning id into novo;
 for l in select * from public.erp_custos_lotes where id=any(p_lotes) and retificacao_id is null order by id loop
  valor_linha:=round(m.valor*(acumulado+l.quantidade_produzida)/total,2)-round(m.valor*acumulado/total,2);
  acumulado:=acumulado+l.quantidade_produzida;
  insert into public.erp_rateio_itens(rateio_id,custo_lote_id,quantidade,valor) values(novo,l.id,l.quantidade_produzida,valor_linha);
 end loop;
 return novo;
end $$;

create or replace function public.erp_previa_cmv_assistido(p_pedido uuid) returns jsonb
language plpgsql security definer set search_path='' as $$
declare o public.pedidos%rowtype; i public.pedido_itens%rowtype; l record; peso integer; restante integer; qtd integer; saldo integer; usados integer; alocacoes jsonb:='[]'; pendencias jsonb:='[]'; data_pedido date;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 select * into o from public.pedidos where id=p_pedido;
 if not found or o.status is distinct from 'entregue' then raise exception 'Selecione um pedido entregue';end if;
 data_pedido:=(o.created_at at time zone 'America/Sao_Paulo')::date;
 if financeiro_interno.periodo_fechado(data_pedido) then raise exception 'Competência fechada';end if;
 for i in select * from public.pedido_itens where pedido_id=o.id order by id loop
  restante:=coalesce(i.quantidade,0)-coalesce((select sum(quantidade) from public.erp_cmv_vendas where pedido_item_id=i.id and estornado_at is null),0);
  if restante<=0 then continue;end if;
  peso:=financeiro_interno.peso_item(i.observacao);
  if i.produto_id is null or peso is null then
   pendencias:=pendencias||jsonb_build_array(jsonb_build_object('item_id',i.id,'nome',coalesce(i.nome_item,'Item sem nome'),'restante',restante,'motivo','Produto ou gramatura explícita ausente'));
   continue;
  end if;
  for l in
   select c.id,c.quantidade_produzida,lo.id lote_id,lo.lote_codigo,lo.data_fabricacao,lo.data_validade,
    coalesce((select sum(tl.quantidade) from public.cozinha_transferencia_lotes tl join public.cozinha_transferencias_estoque t on t.id=tl.transferencia_id where tl.lote_id=lo.id and t.produto_id=i.produto_id and financeiro_interno.peso_lote(t.tamanho)=peso and t.created_at<=o.created_at),0) transferido
   from public.erp_custos_lotes c join public.cozinha_lotes_producao lo on lo.id=c.lote_id
   where c.retificacao_id is null and lo.produto_id=i.produto_id and financeiro_interno.peso_lote(lo.tamanho)=peso and c.data_fabricacao<=data_pedido and lo.data_fabricacao<=data_pedido and (lo.data_validade is null or lo.data_validade>=data_pedido)
    and not exists(select 1 from public.erp_cmv_vendas v where v.pedido_item_id=i.id and v.custo_lote_id=c.id and v.estornado_at is null)
   order by lo.data_validade nulls last,lo.data_fabricacao,lo.id
  loop
   select coalesce(sum(quantidade),0) into usados from public.erp_cmv_vendas where custo_lote_id=l.id and estornado_at is null;
   usados:=usados+coalesce((select sum((a->>'quantidade')::int) from jsonb_array_elements(alocacoes) a where a->>'custo_lote_id'=l.id::text),0);
   saldo:=least(l.quantidade_produzida,l.transferido)-usados;
   if saldo<=0 then continue;end if;
   qtd:=least(restante,saldo);
   alocacoes:=alocacoes||jsonb_build_array(jsonb_build_object('item_id',i.id,'nome',coalesce(i.nome_item,'Item sem nome'),'peso',peso,'custo_lote_id',l.id,'lote_codigo',coalesce(l.lote_codigo,l.lote_id::text),'quantidade',qtd));
   restante:=restante-qtd;
   if restante=0 then exit;end if;
  end loop;
  if restante>0 then pendencias:=pendencias||jsonb_build_array(jsonb_build_object('item_id',i.id,'nome',coalesce(i.nome_item,'Item sem nome'),'restante',restante,'motivo','Sem saldo de lote custeado transferido antes da venda'));end if;
 end loop;
 return jsonb_build_object('pedido_id',o.id,'alocacoes',alocacoes,'pendencias',pendencias);
end $$;

create or replace function public.erp_consulta_resumo(p_modulo text,p_mes date) returns jsonb
language plpgsql security definer set search_path='' as $$
declare resultado jsonb; fim date;
begin
 if auth.uid() is null or p_modulo is null or not (p_modulo=any(public.erp_minhas_consultas())) then raise exception 'Acesso não autorizado';end if;
 if p_mes is null or extract(day from p_mes)<>1 then raise exception 'Mês inválido';end if;
 fim:=(p_mes+interval '1 month')::date;
 if p_modulo='Produção' then
  select jsonb_build_object('lotes',count(*),'unidades',coalesce(sum(quantidade_produzida),0),'materiais',coalesce(sum(materiais),0),'embalagens',coalesce(sum(embalagens),0),'outros',coalesce(sum(outros),0)) into resultado
  from public.erp_custos_lotes where retificacao_id is null and data_fabricacao>=p_mes and data_fabricacao<fim;
 elsif p_modulo='Estoque' then
  select jsonb_build_object('ingredientes',count(*),'sem_saldo',count(*) filter(where quantidade_atual<=0),'itens',coalesce(jsonb_agg(jsonb_build_object('nome',ingrediente,'quantidade',quantidade_atual,'unidade',unidade) order by ingrediente),'[]'::jsonb)) into resultado from public.cozinha_estoque;
 elsif p_modulo='Vendas' then
  select jsonb_build_object('pedidos',count(*),'total',coalesce(sum(coalesce(valor_total,total)),0),'sem_valor',count(*) filter(where coalesce(valor_total,total) is null)) into resultado from public.pedidos where status='entregue' and created_at>=(p_mes::timestamp at time zone 'America/Sao_Paulo') and created_at<(fim::timestamp at time zone 'America/Sao_Paulo');
 else raise exception 'Módulo inválido';end if;
 return resultado;
end $$;

create or replace function public.erp_previa_inventario(p_escopo text) returns jsonb
language plpgsql security definer set search_path='' as $$
declare dados jsonb;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if p_escopo='Insumos cozinha' then
  select coalesce(jsonb_agg(jsonb_build_object('id',e.id,'descricao',e.ingrediente,'unidade',e.unidade,'quantidade',e.quantidade_atual,'unidade_custo',case when e.unidade='g' then 'kg' else e.unidade end,'custo_ref',r.custo_medio,'referencia_ref',case when r.id is not null then 'Custo médio na entrada '||r.created_at::date::text else null end) order by e.ingrediente),'[]'::jsonb) into dados
  from public.cozinha_estoque e left join lateral(select x.id,x.custo_medio,x.created_at from public.erp_entradas_estoque x where x.estoque_id=e.id and x.estorno_id is null and x.unidade=e.unidade order by x.created_at desc,x.id desc limit 1) r on true;
 elsif p_escopo='Lotes cozinha' then
  select coalesce(jsonb_agg(jsonb_build_object('id',l.id,'descricao',coalesce(l.lote_codigo,l.id::text)||' · '||coalesce(l.tamanho,''),'unidade','un','quantidade',l.quantidade_disponivel,'unidade_custo','un','custo_ref',case when c.id is not null then round((c.materiais+c.embalagens+c.outros)/c.quantidade_produzida,8) else null end,'referencia_ref',case when c.id is not null then 'Custo direto do lote' else null end) order by l.data_fabricacao,l.id),'[]'::jsonb) into dados
  from public.cozinha_lotes_producao l left join public.erp_custos_lotes c on c.lote_id=l.id and c.retificacao_id is null where l.quantidade_disponivel>0;
 elsif p_escopo='Loja' then
  select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'descricao',x.descricao,'unidade','un','quantidade',x.quantidade,'unidade_custo','un','custo_ref',r.custo,'referencia_ref',case when r.custo is not null then 'Custo direto histórico do lote '||r.lote||' (não comprova o estoque atual)' else null end) order by x.descricao,x.id),'[]'::jsonb) into dados
  from financeiro_interno.estoque_loja_inventario() x
  left join lateral(
   select round((c.materiais+c.embalagens+c.outros)/c.quantidade_produzida,8) custo, coalesce(l.lote_codigo,l.id::text) lote
   from public.erp_custos_lotes c join public.cozinha_lotes_producao l on l.id=c.lote_id
   where c.retificacao_id is null and l.produto_id=x.produto_id and financeiro_interno.peso_lote(l.tamanho)=x.peso_real and l.data_fabricacao<=(now() at time zone 'America/Sao_Paulo')::date
   order by l.data_fabricacao desc,l.id desc limit 1
  ) r on true;
 else raise exception 'Escopo inválido';end if;
 return dados;
end $$;


create function public.erp_retificar_custo(p_compra uuid,p_lote uuid,p_referencia text,p_motivo text) returns uuid
language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare c public.erp_custos_compras%rowtype; lc public.erp_custos_lotes%rowtype; linha record; doc uuid; origem uuid; produto uuid; novo uuid; restante_q numeric; restante_c numeric; fotos jsonb;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if (p_compra is null)=(p_lote is null) or coalesce(length(trim(p_referencia)),0) not between 3 and 300 or coalesce(length(trim(p_motivo)),0) not between 3 and 1000 then raise exception 'Selecione compra ou lote e informe referência e motivo';end if;
 if p_compra is not null then
  select documento_id into doc from public.erp_custos_compras where id=p_compra and retificacao_id is null;
  if not found then raise exception 'Custo de compra inexistente ou retificado';end if;
  perform 1 from public.erp_documentos_fiscais where id=doc for update;
  select * into c from public.erp_custos_compras where id=p_compra and retificacao_id is null for update;
  if not found then raise exception 'Custo de compra já retificado';end if;
  perform pg_advisory_xact_lock(66121930);
  if financeiro_interno.periodo_fechado(c.data_compra) then raise exception 'Competência da compra fechada';end if;
  if exists(select 1 from public.erp_entradas_estoque where custo_compra_id=c.id and estorno_id is null) then raise exception 'Compra possui entrada física ativa; revise a entrada de estoque antes';end if;
  if exists(select 1 from public.erp_custos_lote_itens x join public.erp_custos_lotes l on l.id=x.custo_lote_id where x.compra_custo_id=c.id and l.retificacao_id is null) then raise exception 'Compra possui consumos ativos; retifique os lotes primeiro';end if;
  if exists(select 1 from public.erp_entradas_estoque e join public.erp_inventario_itens x on x.origem_id=e.estoque_id join public.erp_inventarios inv on inv.id=x.inventario_id where e.custo_compra_id=c.id and inv.escopo='Insumos cozinha' and inv.estornado_em is null and x.custo_unitario is not null and inv.data>=e.created_at::date) then raise exception 'Compra tem inventário valorizado dependente; revise o inventário';end if;
  insert into public.erp_retificacoes_custos(custo_compra_id,referencia,motivo,anterior,criado_por) values(c.id,trim(p_referencia),trim(p_motivo),to_jsonb(c),auth.uid()) returning id into novo;
  update public.erp_custos_compras set retificacao_id=novo where id=c.id;
 else
  select lote_id into origem from public.erp_custos_lotes where id=p_lote and retificacao_id is null;
  if not found then raise exception 'Custo de lote inexistente ou retificado';end if;
  select produto_id into produto from public.cozinha_lotes_producao where id=origem for update;
  select * into lc from public.erp_custos_lotes where id=p_lote and retificacao_id is null for update;
  if not found then raise exception 'Custo do lote já retificado';end if;
  perform 1 from public.erp_custos_compras where id in(select compra_custo_id from public.erp_custos_lote_itens where custo_lote_id=lc.id) order by id for update;
  perform pg_advisory_xact_lock(66121930);
  if financeiro_interno.periodo_fechado(lc.data_fabricacao) then raise exception 'Competência do lote fechada';end if;
  if exists(select 1 from public.erp_cmv_vendas where custo_lote_id=lc.id and estornado_at is null) then raise exception 'Lote possui CMV ativo; revise os vínculos primeiro';end if;
  if exists(select 1 from public.erp_rateio_itens x join public.erp_rateios rr on rr.id=x.rateio_id where x.custo_lote_id=lc.id and rr.estornado_em is null) then raise exception 'Lote possui rateio ativo; estorne o rateio primeiro';end if;
  if exists(select 1 from public.erp_inventario_itens x join public.erp_inventarios inv on inv.id=x.inventario_id where inv.estornado_em is null and x.custo_unitario is not null and inv.data>=lc.data_fabricacao and ((inv.escopo='Lotes cozinha' and x.origem_id=origem) or (inv.escopo='Loja' and x.produto_id=produto))) then raise exception 'Lote possui inventário valorizado potencialmente dependente; revise o inventário';end if;
  -- Do not rewrite other posted lot allocations to rebalance rounding.
  -- Retirement is safe only when remaining allocations still reconcile exactly.
  for linha in select it.compra_custo_id from public.erp_custos_lote_itens it where it.custo_lote_id=lc.id loop
   select * into c from public.erp_custos_compras where id=linha.compra_custo_id;
   select coalesce(sum(it.quantidade),0),coalesce(sum(it.custo),0) into restante_q,restante_c
   from public.erp_custos_lote_itens it join public.erp_custos_lotes x on x.id=it.custo_lote_id where it.compra_custo_id=c.id and x.retificacao_id is null and x.id<>lc.id;
   if restante_c<>round(restante_q*c.custo_total/c.quantidade,2) then raise exception 'Retificação alteraria arredondamento de outros lotes; revise os consumos posteriores primeiro';end if;
  end loop;
  select coalesce(jsonb_agg(to_jsonb(it) order by it.id),'[]') into fotos from public.erp_custos_lote_itens it where it.custo_lote_id=lc.id;
  insert into public.erp_retificacoes_custos(custo_lote_id,referencia,motivo,anterior,consumos_anteriores,criado_por) values(lc.id,trim(p_referencia),trim(p_motivo),to_jsonb(lc),fotos,auth.uid()) returning id into novo;
  update public.erp_custos_lotes set retificacao_id=novo where id=lc.id;
 end if;
 return novo;
end $$;
revoke execute on function public.erp_retificar_custo(uuid,uuid,text,text) from public,anon;
grant execute on function public.erp_retificar_custo(uuid,uuid,text,text) to authenticated;
