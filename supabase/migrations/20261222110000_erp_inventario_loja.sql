-- Store inventory snapshots use SKU columns already maintained by site/PDV.
-- No product, order or stock mutation. Historical production cost requires confirmation.
alter table public.erp_inventarios drop constraint erp_inventarios_escopo_check;
alter table public.erp_inventarios add constraint erp_inventarios_escopo_check check(escopo in ('Insumos cozinha','Lotes cozinha','Loja'));
alter table public.erp_inventario_itens add column produto_id uuid, add column variante text;
alter table public.erp_inventario_itens add constraint erp_inventario_variante_check check((produto_id is null and variante is null) or (produto_id is not null and variante is not null and variante in ('estoque_200g','estoque_300g','estoque_400g')));

create function financeiro_interno.estoque_loja_inventario()
returns table(id uuid,produto_id uuid,variante text,descricao text,quantidade integer,peso_real integer)
language sql stable set search_path='' as $$
 select md5(p.id::text||':'||v.variante)::uuid,p.id,v.variante,
  coalesce(p.nome,p.id::text)||' · '||case
   when p.tipo_produto='bebida' and v.variante='estoque_200g' then 'unidade'
   when p.tipo_produto='complemento' and v.variante='estoque_200g' then '150g'
   else v.peso::text||'g' end,
  coalesce(v.quantidade,0),case
   when p.tipo_produto='bebida' then null
   when p.tipo_produto='complemento' and v.variante='estoque_200g' then 150
   when p.tipo_produto in ('marmita','sopa') then v.peso
   else null end
 from public.produtos p
 cross join lateral(values ('estoque_200g',200,p.estoque_200g),('estoque_300g',300,p.estoque_300g),('estoque_400g',400,p.estoque_400g)) v(variante,peso,quantidade)
 where p.tipo_produto is distinct from 'combo'
 and (coalesce(v.quantidade,0)<>0 or (p.ativo is true and p.controle_estoque is true and (
   p.tipo_produto='marmita' or (p.tipo_produto='sopa' and v.peso=400) or
   (p.tipo_produto in ('bebida','complemento') and v.peso=200)
 )))
$$;
revoke execute on function financeiro_interno.estoque_loja_inventario() from public,anon,authenticated;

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
  from public.cozinha_lotes_producao l left join public.erp_custos_lotes c on c.lote_id=l.id where l.quantidade_disponivel>0;
 elsif p_escopo='Loja' then
  select coalesce(jsonb_agg(jsonb_build_object('id',x.id,'descricao',x.descricao,'unidade','un','quantidade',x.quantidade,'unidade_custo','un','custo_ref',r.custo,'referencia_ref',case when r.custo is not null then 'Custo direto histórico do lote '||r.lote||' (não comprova o estoque atual)' else null end) order by x.descricao,x.id),'[]'::jsonb) into dados
  from financeiro_interno.estoque_loja_inventario() x
  left join lateral(
   select round((c.materiais+c.embalagens+c.outros)/c.quantidade_produzida,8) custo, coalesce(l.lote_codigo,l.id::text) lote
   from public.erp_custos_lotes c join public.cozinha_lotes_producao l on l.id=c.lote_id
   where l.produto_id=x.produto_id and financeiro_interno.peso_lote(l.tamanho)=x.peso_real and l.data_fabricacao<=(now() at time zone 'America/Sao_Paulo')::date
   order by l.data_fabricacao desc,l.id desc limit 1
  ) r on true;
 else raise exception 'Escopo inválido';end if;
 return dados;
end $$;
revoke execute on function public.erp_previa_inventario(text) from public,anon;
grant execute on function public.erp_previa_inventario(text) to authenticated;

create or replace function public.erp_registrar_inventario(p_escopo text,p_itens jsonb,p_motivo text) returns uuid
language plpgsql security definer set search_path='' set lock_timeout='3s' as $$
declare dt date:=(now() at time zone 'America/Sao_Paulo')::date; linha jsonb; esperado numeric; contagem numeric; custo numeric; v numeric; total numeric:=0; sem_custo integer:=0; total_escopo integer; id_origem uuid; desc_item text; un text; un_custo text; atual numeric; dados jsonb:='[]'::jsonb; novo uuid; produto uuid; variante text;
begin
 if auth.uid() is null or not coalesce(public.has_role(auth.uid(),'admin'::public.app_role),false) then raise exception 'Acesso não autorizado';end if;
 if p_escopo is null or p_escopo not in ('Insumos cozinha','Lotes cozinha','Loja') or coalesce(length(trim(p_motivo)),0)<3 or jsonb_typeof(p_itens) is distinct from 'array' or jsonb_array_length(p_itens) not between 1 and 1000 then raise exception 'Selecione itens e informe a referência da contagem';end if;
 if (select count(distinct x->>'id') from jsonb_array_elements(p_itens) x)<>jsonb_array_length(p_itens) then raise exception 'Itens duplicados';end if;
 -- Lock scope before checking physical figures; selected values must match the live record.
 if p_escopo='Insumos cozinha' then
  select count(*) into total_escopo from public.cozinha_estoque;
  perform 1 from public.cozinha_estoque where id in(select (x->>'id')::uuid from jsonb_array_elements(p_itens) x) order by id for update;
 elsif p_escopo='Lotes cozinha' then
  select count(*) into total_escopo from public.cozinha_lotes_producao where quantidade_disponivel>0;
  perform 1 from public.cozinha_lotes_producao where id in(select (x->>'id')::uuid from jsonb_array_elements(p_itens) x) order by id for update;
 else
  -- Lock real product rows, not synthetic SKU identifiers; prevent concurrent changes to scope during capture.
  lock table public.produtos in share mode;
  select count(*) into total_escopo from financeiro_interno.estoque_loja_inventario();
 end if;
 perform pg_advisory_xact_lock(66121930);
 if financeiro_interno.periodo_fechado(dt) then raise exception 'Período fechado';end if;
 if exists(select 1 from public.erp_inventarios where data=dt and escopo=p_escopo and estornado_em is null) then raise exception 'Já há inventário ativo deste escopo hoje; estorne antes de substituir';end if;
 for linha in select * from jsonb_array_elements(p_itens) loop
  id_origem:=(linha->>'id')::uuid; esperado:=(linha->>'quantidade_sistema')::numeric; contagem:=(linha->>'contagem')::numeric; custo:=(linha->>'custo')::numeric;
  if esperado is null or contagem is null or contagem<0 or contagem::text in ('NaN','Infinity','-Infinity') or contagem<>round(contagem,6) or (custo is not null and (custo<0 or custo::text in ('NaN','Infinity','-Infinity') or custo<>round(custo,8))) or coalesce(length(trim(linha->>'referencia')),0)<3 then raise exception 'Contagem, custo ou referência inválidos';end if;
  produto:=null;variante:=null;
  if p_escopo='Insumos cozinha' then
   select ingrediente,unidade,quantidade_atual into desc_item,un,atual from public.cozinha_estoque where id=id_origem;
  elsif p_escopo='Lotes cozinha' then
   select coalesce(lote_codigo,id::text)||' · '||coalesce(tamanho,''),'un',quantidade_disponivel into desc_item,un,atual from public.cozinha_lotes_producao where id=id_origem and quantidade_disponivel>0;
  else
   select x.descricao,'un',x.quantidade,x.produto_id,x.variante into desc_item,un,atual,produto,variante
   from financeiro_interno.estoque_loja_inventario() x where x.id=id_origem;
  end if;
  if not found or atual is distinct from esperado then raise exception 'Estoque mudou desde a prévia. Atualize a contagem';end if;
  if un not in ('g','kg','L','un') or (un='un' and contagem<>trunc(contagem)) then raise exception 'Unidade ou quantidade inválida';end if;
  un_custo:=case when un='g' then 'kg' else un end;
  if custo is null then sem_custo:=sem_custo+1;v:=null;else v:=round(custo*case when un='g' then contagem/1000 else contagem end,2);total:=total+v;end if;
  dados:=dados||jsonb_build_array(jsonb_build_object('id',id_origem,'descricao',desc_item,'unidade',un,'unidade_custo',un_custo,'sistema',atual,'contada',contagem,'custo',custo,'valor',v,'referencia',trim(linha->>'referencia'),'produto_id',produto,'variante',variante));
 end loop;
 insert into public.erp_inventarios(data,escopo,registros_escopo,registros_contados,valor_confirmado,itens_sem_custo,motivo)
 values(dt,p_escopo,total_escopo,jsonb_array_length(dados),total,sem_custo,trim(p_motivo)) returning id into novo;
 for linha in select * from jsonb_array_elements(dados) loop
  insert into public.erp_inventario_itens(inventario_id,origem_id,descricao,unidade,unidade_custo,quantidade_sistema,quantidade_contada,custo_unitario,valor,referencia,produto_id,variante)
  values(novo,(linha->>'id')::uuid,linha->>'descricao',linha->>'unidade',linha->>'unidade_custo',(linha->>'sistema')::numeric,(linha->>'contada')::numeric,(linha->>'custo')::numeric,(linha->>'valor')::numeric,linha->>'referencia',(linha->>'produto_id')::uuid,linha->>'variante');
 end loop;
 return novo;
end $$;
revoke execute on function public.erp_registrar_inventario(text,jsonb,text) from public,anon;
grant execute on function public.erp_registrar_inventario(text,jsonb,text) to authenticated;
