-- Commercial arithmetic and user-reviewed tax memory. Not a fiscal calculation engine.
create table public.erp_composicoes_fiscais (
 id uuid primary key default gen_random_uuid(),
 prevalidacao_id uuid not null references public.erp_prevalidacoes_emissao(id),
 rascunho_id uuid not null references public.erp_rascunhos_emissao(id),
 bruto numeric(14,2) not null check(bruto>=0),
 frete numeric(14,2) not null check(frete>=0),
 desconto numeric(14,2) not null check(desconto>=0),
 outros numeric(14,2) not null check(outros>=0),
 total_comercial numeric(14,2) not null check(total_comercial>=0),
 troco numeric(14,2) not null check(troco>=0),
 pagamentos jsonb not null check(jsonb_typeof(pagamentos)='array'),
 itens jsonb not null check(jsonb_typeof(itens)='array'),
 referencia text not null check(length(trim(referencia)) between 1 and 500),
 created_at timestamptz not null default clock_timestamp(),
 criado_por uuid not null,
 check(desconto<=bruto and bruto+frete+outros-desconto=total_comercial)
);
create index erp_composicao_por_rascunho on public.erp_composicoes_fiscais(rascunho_id,created_at desc);
create table public.erp_memorias_tributarias (
 id uuid primary key default gen_random_uuid(),
 composicao_id uuid not null references public.erp_composicoes_fiscais(id),
 item_id uuid not null,
 tributo text not null check(tributo in ('ICMS','ICMS-ST','FCP','IPI','PIS','COFINS','IBS estadual','IBS municipal','CBS','IS')),
 metodo text not null check(metodo in ('Base × alíquota','Valor informado','Não aplicável informado')),
 base numeric(14,2),
 aliquota numeric(13,6),
 valor numeric(14,2),
 referencia text not null check(length(trim(referencia)) between 1 and 500),
 created_at timestamptz not null default clock_timestamp(),
 criado_por uuid not null,
 check((metodo='Base × alíquota' and base is not null and base>=0 and aliquota is not null and aliquota>=0 and valor is not null and valor=round(base*aliquota/100,2)) or
       (metodo='Valor informado' and base is null and aliquota is null and valor is not null and valor>=0) or
       (metodo='Não aplicável informado' and base is null and aliquota is null and valor is null))
);
create index erp_memoria_por_item on public.erp_memorias_tributarias(composicao_id,item_id,tributo,created_at desc);
do $$declare t text;begin
 foreach t in array array['erp_composicoes_fiscais','erp_memorias_tributarias'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('create policy erp_composicao_admin on public.%I for select to authenticated using(public.has_role(auth.uid(),''admin''::public.app_role))',t);
  execute format('create trigger erp_composicao_auditoria after insert on public.%I for each row execute function financeiro_interno.registrar_alteracao()',t);
 end loop;
end $$;

create function financeiro_interno.validar_valor_composicao(p numeric) returns boolean
language sql immutable set search_path='' as $$ select coalesce(p>=0 and p<=999999999999.99 and p=round(p,2),false) $$;
revoke all on function financeiro_interno.validar_valor_composicao(numeric) from public,anon,authenticated;

create function public.erp_compor_venda_fiscal(p_prevalidacao uuid,p_frete numeric,p_desconto numeric,p_outros numeric,p_troco numeric,p_pagamentos jsonb,p_referencia text)
returns uuid language plpgsql security definer set search_path='' as $$
declare k public.erp_prevalidacoes_emissao%rowtype; d public.erp_rascunhos_emissao%rowtype; v public.pedidos%rowtype;
 bruto numeric; total numeric; atual jsonb; linhas jsonb; pag jsonb; pgto jsonb:='[]'; valor numeric; meio text; soma numeric:=0; dinheiro numeric:=0; novo uuid;
begin
 if public.has_role(auth.uid(),'admin'::public.app_role) is distinct from true then raise exception 'Acesso não autorizado';end if;
 if not financeiro_interno.validar_valor_composicao(p_frete) or not financeiro_interno.validar_valor_composicao(p_desconto) or not financeiro_interno.validar_valor_composicao(p_outros) or not financeiro_interno.validar_valor_composicao(p_troco) then raise exception 'Valores devem ser não negativos e ter até dois decimais';end if;
 if p_referencia is null or length(trim(p_referencia)) not between 1 and 500 or jsonb_typeof(p_pagamentos) is distinct from 'array' or jsonb_array_length(p_pagamentos)>30 then raise exception 'Informe referência e pagamentos declarados válidos';end if;
 select * into k from public.erp_prevalidacoes_emissao where id=p_prevalidacao;
 if not found then raise exception 'Pré-validação não encontrada';end if;
 select * into d from public.erp_rascunhos_emissao where id=k.rascunho_id;
 select * into v from public.pedidos where id=d.pedido_id for update;
 if not found or v.status is distinct from 'entregue' or exists(select 1 from public.erp_conferencias_fiscais where pedido_id=d.pedido_id and revogado_em is null) then raise exception 'Venda indisponível para preparação';end if;
 if not exists(select 1 from public.erp_perfis_emissor where id=k.perfil_id and desativado_em is null) or exists(select 1 from public.erp_prevalidacoes_emissao where rascunho_id=d.id and created_at>k.created_at) then raise exception 'Execute nova pré-validação com perfil ativo';end if;
 if k.data_referencia is distinct from (now() at time zone 'America/Sao_Paulo')::date then raise exception 'Pré-validação antiga; execute novamente';end if;
 if coalesce(v.valor_total,v.total) is null or to_jsonb(coalesce(v.valor_total,v.total)) is distinct from d.dados_venda->'total' then raise exception 'Total do pedido mudou ou está ausente';end if;
 if exists(select 1 from public.pedido_itens where pedido_id=d.pedido_id and (quantidade is null or quantidade<=0 or preco_unitario is null or preco_unitario<0)) then raise exception 'Itens do pedido inválidos';end if;
 select jsonb_agg(jsonb_build_object('id',i.id,'produto_id',i.produto_id,'quantidade',i.quantidade,'preco_unitario',i.preco_unitario) order by i.id),sum(round(i.quantidade*i.preco_unitario,2))
 into atual,bruto from public.pedido_itens i where i.pedido_id=d.pedido_id;
 if atual is null or atual is distinct from (select jsonb_agg(jsonb_build_object('id',a->'id','produto_id',a->'produto_id','quantidade',a->'quantidade','preco_unitario',a->'preco_unitario') order by a->>'id') from jsonb_array_elements(d.itens) a) then raise exception 'Itens mudaram; revise o rascunho';end if;
 if not financeiro_interno.validar_valor_composicao(bruto) or p_desconto>bruto or (bruto=0 and (p_frete>0 or p_outros>0)) then raise exception 'Rateio proporcional indisponível para esta composição';end if;
 total:=bruto+p_frete+p_outros-p_desconto;
 if total is distinct from coalesce(v.valor_total,v.total) then raise exception 'Composição comercial (%) não corresponde ao total do pedido (%)',total,coalesce(v.valor_total,v.total);end if;
 for pag in select value from jsonb_array_elements(p_pagamentos) loop
  meio:=pag->>'meio';
  if meio is null or meio not in ('Dinheiro','Pix','Cartão crédito','Cartão débito','Vale-alimentação','Transferência','A prazo','Crédito da loja','Outro') or coalesce(pag->>'valor','') !~ '^[0-9]+(\.[0-9]{1,2})?$' then raise exception 'Pagamento inválido';end if;
  valor:=(pag->>'valor')::numeric;
  if not financeiro_interno.validar_valor_composicao(valor) or valor<=0 then raise exception 'Informe pagamento positivo';end if;
  soma:=soma+valor;if meio='Dinheiro' then dinheiro:=dinheiro+valor;end if;
  pgto:=pgto||jsonb_build_array(jsonb_build_object('meio',meio,'valor',valor));
 end loop;
 if p_troco>dinheiro or soma-p_troco<>total or (total=0 and jsonb_array_length(pgto)>0) then raise exception 'Pagamentos declarados menos troco devem corresponder ao total; troco somente em dinheiro';end if;
 -- Rounded cumulative shares ensure every cent reconciles. Stable order by item UUID.
 with base as (
  select i.id,i.produto_id,i.quantidade,i.preco_unitario,round(i.quantidade*i.preco_unitario,2) as gross
  from public.pedido_itens i where i.pedido_id=d.pedido_id
 ), ac as (
  select *,sum(gross) over(order by id) as acum from base
 ), fat as (
  select *,case when bruto=0 then 0 else round(p_frete*acum/bruto,2)-round(p_frete*(acum-gross)/bruto,2) end as fr,
  case when bruto=0 then 0 else round(p_desconto*acum/bruto,2)-round(p_desconto*(acum-gross)/bruto,2) end as ds,
  case when bruto=0 then 0 else round(p_outros*acum/bruto,2)-round(p_outros*(acum-gross)/bruto,2) end as ot from ac
 )
 select jsonb_agg(jsonb_build_object('item_id',id,'produto_id',produto_id,'descricao',(select a->>'descricao' from jsonb_array_elements(d.itens) a where a->>'id'=fat.id::text limit 1),'quantidade',quantidade,'preco_unitario',preco_unitario,'bruto',gross,'frete',fr,'desconto',ds,'outros',ot,'total_comercial',gross+fr+ot-ds) order by id)
 into linhas from fat;
 insert into public.erp_composicoes_fiscais(prevalidacao_id,rascunho_id,bruto,frete,desconto,outros,total_comercial,troco,pagamentos,itens,referencia,criado_por)
 values(k.id,d.id,bruto,p_frete,p_desconto,p_outros,total,p_troco,pgto,linhas,trim(p_referencia),auth.uid()) returning id into novo;
 return novo;
end $$;
revoke all on function public.erp_compor_venda_fiscal(uuid,numeric,numeric,numeric,numeric,jsonb,text) from public,anon,authenticated;
grant execute on function public.erp_compor_venda_fiscal(uuid,numeric,numeric,numeric,numeric,jsonb,text) to authenticated;

create function public.erp_registrar_memoria_tributaria(p_composicao uuid,p_item uuid,p_tributo text,p_metodo text,p_base numeric,p_aliquota numeric,p_valor numeric,p_referencia text)
returns uuid language plpgsql security definer set search_path='' as $$
declare c public.erp_composicoes_fiscais%rowtype; montante numeric; novo uuid;
begin
 if public.has_role(auth.uid(),'admin'::public.app_role) is distinct from true then raise exception 'Acesso não autorizado';end if;
 if p_referencia is null or length(trim(p_referencia)) not between 1 and 500 then raise exception 'Informe fonte ou revisão da informação tributária';end if;
 select * into c from public.erp_composicoes_fiscais where id=p_composicao for update;
 if not found then raise exception 'Composição não encontrada';end if;
 if not exists(select 1 from jsonb_array_elements(c.itens) i where i->>'item_id'=p_item::text) then raise exception 'Item não pertence à composição';end if;
 if p_metodo='Base × alíquota' then
  if not financeiro_interno.validar_valor_composicao(p_base) or p_aliquota is null or p_aliquota<0 or p_aliquota>9999999 or p_aliquota<>round(p_aliquota,6) or p_valor is not null then raise exception 'Base e alíquota informadas inválidas';end if;
  montante:=round(p_base*p_aliquota/100,2);
 elsif p_metodo='Valor informado' then
  if p_base is not null or p_aliquota is not null or not financeiro_interno.validar_valor_composicao(p_valor) then raise exception 'Valor informado inválido';end if;
  montante:=p_valor;
 elsif p_metodo='Não aplicável informado' then
  if p_base is not null or p_aliquota is not null or p_valor is not null then raise exception 'Não informe valores para não aplicável';end if;
 else raise exception 'Método de memória inválido';end if;
 if montante is not null and not financeiro_interno.validar_valor_composicao(montante) then raise exception 'Montante fora do limite';end if;
 insert into public.erp_memorias_tributarias(composicao_id,item_id,tributo,metodo,base,aliquota,valor,referencia,criado_por)
 values(c.id,p_item,p_tributo,p_metodo,p_base,p_aliquota,montante,trim(p_referencia),auth.uid()) returning id into novo;
 return novo;
end $$;
revoke all on function public.erp_registrar_memoria_tributaria(uuid,uuid,text,text,numeric,numeric,numeric,text) from public,anon,authenticated;
grant execute on function public.erp_registrar_memoria_tributaria(uuid,uuid,text,text,numeric,numeric,numeric,text) to authenticated;
