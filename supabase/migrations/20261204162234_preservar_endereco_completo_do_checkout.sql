alter table public.user_addresses
  add column if not exists referencia text,
  add column if not exists cep text;

CREATE OR REPLACE FUNCTION public.criar_pedido_atomico(p_order jsonb, p_items jsonb, p_stock_ops jsonb DEFAULT '[]'::jsonb, p_referral jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_role text := coalesce((select auth.jwt()->>'role'),'');
  v_order_id uuid := gen_random_uuid();
  v_item jsonb;
  v_stock jsonb;
  v_ref jsonb;
  v_product record;
  v_qtd integer;
  v_tamanho text;
  v_coupon record;
  v_cashback numeric := round(coalesce((p_order->>'cashback_usado')::numeric,0),2);
  v_user_id uuid := (p_order->>'user_id')::uuid;
  v_coupon_code text := nullif(upper(btrim(p_order->>'cupom_codigo')),'');
  v_tem_estoque boolean := jsonb_array_length(coalesce(p_stock_ops,'[]'::jsonb)) > 0;
begin
  if v_role <> 'service_role' then
    raise exception 'Acesso não autorizado' using errcode='42501';
  end if;

  if v_user_id is null then
    raise exception 'Usuário obrigatório' using errcode='22023';
  end if;

  if p_order->>'metodo_entrega' = 'entrega' then
    if coalesce(p_order->>'endereco_numero','') !~ '[0-9]' or
       coalesce(p_order->>'endereco_referencia','') !~ '[^[:space:]]' then
      raise exception 'Informe o número da residência e um ponto de referência para entrega.' using errcode='22023';
    end if;

    if p_order->>'saved_address_id' is not null then
      update public.user_addresses
         set numero = btrim(p_order->>'endereco_numero'),
             referencia = btrim(p_order->>'endereco_referencia')
       where id = (p_order->>'saved_address_id')::uuid and user_id = v_user_id
         and rua = p_order->>'endereco_rua' and cidade = p_order->>'endereco_cidade'
         and bairro = p_order->>'endereco_bairro'
         and (coalesce(numero,'') !~ '[0-9]' or coalesce(referencia,'') !~ '[^[:space:]]');
    end if;
  end if;

  if v_coupon_code is not null then
    select * into v_coupon
    from public.cupons
    where upper(codigo)=v_coupon_code
    for update;

    if not found or v_coupon.ativo=false then raise exception 'Cupom inválido ou inativo'; end if;
    if v_coupon.validade is not null and v_coupon.validade < current_date then raise exception 'Este cupom expirou'; end if;
    if v_coupon.max_uso is not null and coalesce(v_coupon.uso,0) >= v_coupon.max_uso then
      raise exception 'Este cupom já atingiu o limite de usos';
    end if;

    if coalesce(v_coupon.apenas_primeira_compra,false) and exists (
      select 1 from public.pedidos p
      where p.status not in ('cancelado','Cancelado')
        and (
          p.user_id=v_user_id
          or lower(coalesce(p.email_cliente,''))=lower(coalesce(p_order->>'email_cliente',''))
          or regexp_replace(coalesce(p.telefone_cliente,''),'\D','','g')
             = regexp_replace(coalesce(p_order->>'telefone_cliente',''),'\D','','g')
        )
    ) then
      raise exception 'Este cupom é exclusivo para a primeira compra';
    end if;
  end if;

  for v_stock in select value from jsonb_array_elements(coalesce(p_stock_ops,'[]'::jsonb))
  loop
    v_qtd := coalesce((v_stock->>'quantity')::integer,0);
    v_tamanho := coalesce(v_stock->>'weight','300g');
    if v_qtd <= 0 or v_qtd > 1000 or v_tamanho not in ('200g','300g','400g') then
      raise exception 'Operação de estoque inválida';
    end if;

    select id,nome,tipo_produto,controle_estoque,estoque_200g,estoque_300g,estoque_400g
    into v_product
    from public.produtos
    where id=(v_stock->>'productId')::uuid
    for update;

    if not found then raise exception 'Produto não encontrado para baixa de estoque'; end if;

    if coalesce(v_product.controle_estoque,false) and coalesce(v_product.tipo_produto,'marmita') <> 'combo' then
      if v_product.tipo_produto='sopa' then
        if coalesce(v_product.estoque_400g,0) < v_qtd then raise exception 'Estoque insuficiente para %',v_product.nome; end if;
      elsif v_product.tipo_produto in ('complemento','bebida') then
        if coalesce(v_product.estoque_200g,0) < v_qtd then raise exception 'Estoque insuficiente para %',v_product.nome; end if;
      elsif v_tamanho='200g' then
        if coalesce(v_product.estoque_200g,0) < v_qtd then raise exception 'Estoque insuficiente para %',v_product.nome; end if;
      elsif v_tamanho='400g' then
        if coalesce(v_product.estoque_400g,0) < v_qtd then raise exception 'Estoque insuficiente para %',v_product.nome; end if;
      else
        if coalesce(v_product.estoque_300g,0) < v_qtd then raise exception 'Estoque insuficiente para %',v_product.nome; end if;
      end if;
    end if;
  end loop;

  insert into public.pedidos(
    id,user_id,nome_cliente,telefone_cliente,email_cliente,
    metodo_entrega,horario_recebimento,metodo_pagamento,observacao,
    valor_total,taxa_entrega,desconto_aplicado,cashback_usado,desconto_indicacao,
    cupom_codigo,troco,tipo_cartao,status,
    endereco_cidade,endereco_bairro,endereco_rua,endereco_numero,endereco_referencia,endereco_complemento,endereco_cep,
    origem,estoque_baixado
  )
  values(
    v_order_id,v_user_id,p_order->>'nome_cliente',p_order->>'telefone_cliente',p_order->>'email_cliente',
    p_order->>'metodo_entrega',p_order->>'horario_recebimento',p_order->>'metodo_pagamento',
    coalesce(p_order->>'observacao',''),coalesce((p_order->>'valor_total')::numeric,0),
    coalesce((p_order->>'taxa_entrega')::numeric,0),coalesce((p_order->>'desconto_aplicado')::numeric,0),
    v_cashback,coalesce((p_order->>'desconto_indicacao')::numeric,0),v_coupon_code,
    nullif(p_order->>'troco',''),nullif(p_order->>'tipo_cartao',''),
    coalesce(nullif(p_order->>'status',''),'pendente'),
    nullif(p_order->>'endereco_cidade',''),nullif(p_order->>'endereco_bairro',''),
    nullif(p_order->>'endereco_rua',''),nullif(btrim(p_order->>'endereco_numero'),''),
    nullif(btrim(p_order->>'endereco_referencia'),''),nullif(p_order->>'endereco_complemento',''),
    nullif(p_order->>'endereco_cep',''),coalesce(nullif(p_order->>'origem',''),'site'),
    v_tem_estoque
  );

  for v_item in select value from jsonb_array_elements(coalesce(p_items,'[]'::jsonb))
  loop
    insert into public.pedido_itens(pedido_id,produto_id,nome_item,quantidade,preco_unitario,observacao)
    values(
      v_order_id,nullif(v_item->>'produto_id','')::uuid,nullif(v_item->>'nome_item',''),
      coalesce((v_item->>'quantidade')::integer,1),coalesce((v_item->>'preco_unitario')::numeric,0),
      nullif(v_item->>'observacao','')
    );
  end loop;

  if p_referral is not null and jsonb_typeof(p_referral)='object' then
    v_ref := p_referral;
    insert into public.indicacoes(
      indicador_user_id,indicador_telefone,indicado_user_id,
      indicado_telefone,indicado_email,codigo,status,pedido_indicado_id,cashback_gerado
    )
    values(
      (v_ref->>'indicador_user_id')::uuid,nullif(v_ref->>'indicador_telefone',''),
      v_user_id,p_order->>'telefone_cliente',p_order->>'email_cliente',
      upper(v_ref->>'codigo'),'pendente',v_order_id,0
    );
  end if;

  if v_cashback > 0 then
    perform public.cashback_usar_seguro(v_user_id,v_order_id,v_cashback);
  end if;

  for v_stock in select value from jsonb_array_elements(coalesce(p_stock_ops,'[]'::jsonb))
  loop
    v_qtd := (v_stock->>'quantity')::integer;
    v_tamanho := coalesce(v_stock->>'weight','300g');
    select id,tipo_produto,controle_estoque into v_product
    from public.produtos where id=(v_stock->>'productId')::uuid;

    if coalesce(v_product.controle_estoque,false) and coalesce(v_product.tipo_produto,'marmita') <> 'combo' then
      if v_product.tipo_produto='sopa' then
        update public.produtos set estoque_400g=estoque_400g-v_qtd where id=v_product.id;
      elsif v_product.tipo_produto in ('complemento','bebida') then
        update public.produtos set estoque_200g=estoque_200g-v_qtd where id=v_product.id;
      elsif v_tamanho='200g' then
        update public.produtos set estoque_200g=estoque_200g-v_qtd where id=v_product.id;
      elsif v_tamanho='400g' then
        update public.produtos set estoque_400g=estoque_400g-v_qtd where id=v_product.id;
      else
        update public.produtos set estoque_300g=estoque_300g-v_qtd where id=v_product.id;
      end if;
    end if;
  end loop;

  if v_coupon_code is not null then
    update public.cupons set uso=coalesce(uso,0)+1 where upper(codigo)=v_coupon_code;
  end if;

  return jsonb_build_object(
    'id',v_order_id,'valor_total',coalesce((p_order->>'valor_total')::numeric,0),
    'taxa_entrega',coalesce((p_order->>'taxa_entrega')::numeric,0),
    'desconto_aplicado',coalesce((p_order->>'desconto_aplicado')::numeric,0),
    'cashback_usado',v_cashback,
    'desconto_indicacao',coalesce((p_order->>'desconto_indicacao')::numeric,0),
    'status',coalesce(nullif(p_order->>'status',''),'pendente')
  );
end
$function$
;
