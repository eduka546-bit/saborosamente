-- Internal issuance preparation only: does not reserve fiscal numbering,
-- sign XML, transmit to SEFAZ, or mark any document authorized.
create table public.erp_rascunhos_emissao (
 id uuid primary key default gen_random_uuid(),
 pedido_id uuid not null unique references public.pedidos(id),
 modelo text not null check(modelo in ('55','65')),
 destinatario_documento text check(destinatario_documento is null or destinatario_documento ~ '^([0-9]{11}|[A-Z0-9]{12}[0-9]{2})$'),
 dados_venda jsonb not null check(jsonb_typeof(dados_venda)='object'),
 itens jsonb not null check(jsonb_typeof(itens)='array' and jsonb_array_length(itens)>0),
 created_at timestamptz not null default now(),
 criado_por uuid default auth.uid()
);
alter table public.erp_rascunhos_emissao enable row level security;
revoke all on public.erp_rascunhos_emissao from public,anon,authenticated;
grant select,insert on public.erp_rascunhos_emissao to authenticated;
create policy erp_rascunho_admin on public.erp_rascunhos_emissao for all to authenticated
using (public.has_role(auth.uid(),'admin'::public.app_role))
with check (public.has_role(auth.uid(),'admin'::public.app_role));
create trigger erp_rascunhos_auditoria after insert on public.erp_rascunhos_emissao
for each row execute function financeiro_interno.registrar_alteracao();

create function public.erp_preparar_emissao(p_pedido uuid,p_modelo text,p_destinatario_documento text default null)
returns uuid language plpgsql security invoker set search_path='' as $$
declare pedido public.pedidos%rowtype; r public.erp_rascunhos_emissao%rowtype; linhas jsonb; novo_id uuid;
begin
 if not public.has_role(auth.uid(),'admin'::public.app_role) then raise exception 'Acesso não autorizado'; end if;
 if p_modelo not in ('55','65') or p_modelo is null then raise exception 'Modelo inválido'; end if;
 if p_destinatario_documento is not null and p_destinatario_documento !~ '^([0-9]{11}|[A-Z0-9]{12}[0-9]{2})$' then raise exception 'Documento do destinatário inválido'; end if;
 select * into pedido from public.pedidos where id=p_pedido for update;
 if not found or pedido.status is distinct from 'entregue' then raise exception 'Somente vendas entregues podem preparar emissão'; end if;
 select * into r from public.erp_rascunhos_emissao where pedido_id=p_pedido;
 if found then
   if r.modelo<>p_modelo or r.destinatario_documento is distinct from p_destinatario_documento then raise exception 'Já existe um rascunho com outros dados para esta venda'; end if;
   return r.id;
 end if;
 if exists(select 1 from public.pedido_itens i where i.pedido_id=p_pedido and (i.quantidade is null or i.quantidade<=0 or i.preco_unitario is null or i.preco_unitario<0)) then raise exception 'Itens da venda precisam de revisão'; end if;
 select jsonb_agg(jsonb_build_object('id',i.id,'produto_id',i.produto_id,'descricao',coalesce(nullif(i.nome_item,''),p.nome,'Item sem descrição cadastrada'),'quantidade',i.quantidade,'preco_unitario',i.preco_unitario,'observacao',i.observacao) order by i.id)
 into linhas from public.pedido_itens i left join public.produtos p on p.id=i.produto_id where i.pedido_id=p_pedido;
 if linhas is null then raise exception 'Venda sem itens detalhados; revise o pedido antes de preparar a NF'; end if;
 if coalesce(pedido.valor_total,pedido.total) is null or coalesce(pedido.valor_total,pedido.total)<0 then raise exception 'Total da venda inválido'; end if;
 insert into public.erp_rascunhos_emissao(pedido_id,modelo,destinatario_documento,dados_venda,itens)
 values(p_pedido,p_modelo,p_destinatario_documento,jsonb_build_object('pedido_id',pedido.id,'data_venda',pedido.created_at,'cliente',coalesce(pedido.nome_cliente,pedido.cliente_nome),'total',coalesce(pedido.valor_total,pedido.total),'entrega',pedido.taxa_entrega,'desconto',pedido.desconto_aplicado,'cashback',pedido.cashback_usado,'desconto_indicacao',pedido.desconto_indicacao,'pagamento',pedido.metodo_pagamento,'origem',pedido.origem,'metodo_entrega',pedido.metodo_entrega),linhas)
 returning id into novo_id;
 return novo_id;
end $$;
revoke execute on function public.erp_preparar_emissao(uuid,text,text) from public,anon;
grant execute on function public.erp_preparar_emissao(uuid,text,text) to authenticated;
