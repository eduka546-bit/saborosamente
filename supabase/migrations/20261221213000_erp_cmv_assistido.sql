-- Suggest traceable allocations from actual recorded transfers to the store.
-- This is a confirmed estimate by expiry order, not physical inventory deduction.
create function financeiro_interno.peso_item(p_text text) returns integer
language sql immutable set search_path='' as $$
 select case when count(distinct r[1])=1 then min(r[1]::integer) else null end
 from regexp_matches(coalesce(p_text,''),'(?:peso|gramatura|tamanho)[[:space:]]*:[[:space:]]*(150|200|300|400)[[:space:]]*g(?=$|[^[:alnum:]])','gi') r
$$;
create function financeiro_interno.peso_lote(p_text text) returns integer
language sql immutable set search_path='' as $$
 select substring(lower(trim(coalesce(p_text,''))) from '^(150|200|300|400)[[:space:]]*g?$')::integer
$$;
revoke execute on function financeiro_interno.peso_item(text), financeiro_interno.peso_lote(text) from public,anon,authenticated;

-- Ensure a new manual link cannot contradict an explicit recognized size.
create function financeiro_interno.validar_gramatura_cmv() returns trigger
language plpgsql security definer set search_path='' as $$
declare peso integer; lote_peso integer;
begin
 select financeiro_interno.peso_item(i.observacao) into peso from public.pedido_itens i where i.id=new.pedido_item_id;
 select financeiro_interno.peso_lote(l.tamanho) into lote_peso from public.erp_custos_lotes c join public.cozinha_lotes_producao l on l.id=c.lote_id where c.id=new.custo_lote_id;
 if peso is not null and lote_peso is distinct from peso then raise exception 'Gramatura do item não corresponde ao lote';end if;
 return new;
end $$;
revoke execute on function financeiro_interno.validar_gramatura_cmv() from public,anon,authenticated;
create trigger erp_validar_gramatura_cmv before insert on public.erp_cmv_vendas for each row execute function financeiro_interno.validar_gramatura_cmv();

create function public.erp_previa_cmv_assistido(p_pedido uuid) returns jsonb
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
   where lo.produto_id=i.produto_id and financeiro_interno.peso_lote(lo.tamanho)=peso and c.data_fabricacao<=data_pedido and lo.data_fabricacao<=data_pedido and (lo.data_validade is null or lo.data_validade>=data_pedido)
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
revoke execute on function public.erp_previa_cmv_assistido(uuid) from public,anon;
grant execute on function public.erp_previa_cmv_assistido(uuid) to authenticated;

-- Recompute the exact proposal within a transaction; if anything changed, stop.
-- Lock normalized order items first, then sale and candidate cost rows, using same
-- order as manual CMV. A partial proposal never silently allocates missing stock.
create function public.erp_confirmar_cmv_assistido(p_pedido uuid,p_previa jsonb,p_obs text) returns integer
language plpgsql security definer set search_path='' as $$
declare atual jsonb; a jsonb; total integer:=0;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if coalesce(length(trim(p_obs)),0)<3 or jsonb_typeof(p_previa) is distinct from 'object' or jsonb_typeof(p_previa->'alocacoes') is distinct from 'array' or jsonb_array_length(p_previa->'alocacoes') not between 1 and 200 then raise exception 'Confirme uma proposta válida e a origem da conferência';end if;
 perform 1 from public.pedido_itens where pedido_id=p_pedido order by id for update;
 perform 1 from public.pedidos where id=p_pedido for update;
 perform 1 from public.erp_custos_lotes where id in(select (x->>'custo_lote_id')::uuid from jsonb_array_elements(p_previa->'alocacoes') x) order by id for update;
 perform pg_advisory_xact_lock(66121930);
 atual:=public.erp_previa_cmv_assistido(p_pedido);
 if atual is distinct from p_previa then raise exception 'A proposta mudou; gere uma nova prévia';end if;
 for a in select * from jsonb_array_elements(atual->'alocacoes') loop
  perform public.erp_vincular_cmv((a->>'item_id')::uuid,(a->>'custo_lote_id')::uuid,(a->>'quantidade')::int,'Alocação assistida por transferência e validade. Conferência: '||trim(p_obs));
  total:=total+(a->>'quantidade')::int;
 end loop;
 return total;
end $$;
revoke execute on function public.erp_confirmar_cmv_assistido(uuid,jsonb,text) from public,anon;
grant execute on function public.erp_confirmar_cmv_assistido(uuid,jsonb,text) to authenticated;
