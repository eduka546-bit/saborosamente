-- ERP: register existing fiscal documents; never represents an issuance to SEFAZ.
-- Preserve existing kitchen suppliers, purchase records, and inventories.
create table public.erp_documentos_fiscais (
  id uuid primary key default gen_random_uuid(),
  direcao text not null check (direcao in ('Entrada','Saída')),
  modelo text not null check (modelo in ('55','65','Outro')),
  numero text not null check (length(trim(numero)) between 1 and 30),
  serie text not null check (length(trim(serie)) between 1 and 10),
  chave_acesso text unique check (chave_acesso is null or chave_acesso ~ '^[0-9]{6}[A-Z0-9]{12}[0-9]{26}$'),
  emitente_nome text not null check (length(trim(emitente_nome)) between 1 and 300),
  emitente_documento text not null check (emitente_documento ~ '^([0-9]{11}|[A-Z0-9]{12}[0-9]{2})$'),
  destinatario_nome text,
  destinatario_documento text check (destinatario_documento is null or destinatario_documento ~ '^([0-9]{11}|[A-Z0-9]{12}[0-9]{2})$'),
  fornecedor_id uuid references public.cozinha_fornecedores(id),
  compra_id uuid unique references public.cozinha_compras(id),
  data_emissao date not null,
  valor_total numeric(14,2) not null check (valor_total >= 0),
  origem text not null check (origem in ('Manual','XML')),
  protocolo_informado text,
  itens jsonb not null default '[]'::jsonb check (jsonb_typeof(itens)='array'),
  xml_original text check (xml_original is null or octet_length(xml_original)<=2097152),
  observacao text,
  financeiro_movimento_id uuid unique references public.financeiro_movimentos(id),
  created_at timestamptz not null default now(),
  unique(direcao,modelo,emitente_documento,serie,numero),
  check ((origem='XML' and xml_original is not null and chave_acesso is not null) or (origem='Manual' and xml_original is null))
);
create index erp_documentos_data_idx on public.erp_documentos_fiscais(data_emissao);
alter table public.erp_documentos_fiscais enable row level security;
revoke all on public.erp_documentos_fiscais from public, anon, authenticated;
grant select,insert,update on public.erp_documentos_fiscais to authenticated;
create policy erp_documentos_admin on public.erp_documentos_fiscais for all to authenticated
using (public.has_role(auth.uid(),'admin'::public.app_role))
with check (public.has_role(auth.uid(),'admin'::public.app_role));
create trigger erp_documentos_auditoria after insert or update on public.erp_documentos_fiscais
for each row execute function financeiro_interno.registrar_alteracao();

-- Atomic payable generation. Lock the document before creating the linked movement.
-- No liquidated balance or inventory is modified.
create function public.erp_gerar_conta_nota(p_documento uuid,p_vencimento date,p_categoria text,p_centro text,p_natureza text)
returns uuid language plpgsql security invoker set search_path='' as $$
declare doc public.erp_documentos_fiscais%rowtype; movimento uuid;
begin
  if not public.has_role(auth.uid(),'admin'::public.app_role) then raise exception 'Acesso não autorizado'; end if;
  select * into doc from public.erp_documentos_fiscais where id=p_documento for update;
  if not found then raise exception 'Documento não encontrado'; end if;
  if doc.direcao<>'Entrada' then raise exception 'Apenas notas de entrada geram contas a pagar'; end if;
  if doc.financeiro_movimento_id is not null then return doc.financeiro_movimento_id; end if;
  if doc.valor_total<=0 then raise exception 'Valor da nota deve ser positivo'; end if;
  insert into public.financeiro_movimentos(descricao,tipo,categoria,natureza,centro,valor,competencia,vencimento,status,documento,observacao)
  values ('NF '|| doc.numero || ' - ' || doc.emitente_nome,'Despesa',p_categoria,p_natureza,p_centro,doc.valor_total,doc.data_emissao,p_vencimento,'Pendente',
    coalesce(doc.chave_acesso,doc.modelo||'/'||doc.serie||'/'||doc.numero),'Gerado a partir de documento fiscal cadastrado. Confira o vencimento e o valor a pagar.')
  returning id into movimento;
  update public.erp_documentos_fiscais set financeiro_movimento_id=movimento where id=doc.id;
  return movimento;
end $$;
revoke execute on function public.erp_gerar_conta_nota(uuid,date,text,text,text) from public,anon;
grant execute on function public.erp_gerar_conta_nota(uuid,date,text,text,text) to authenticated;

-- Immutable fiscal content after import. Only the payable linkage may change once.
revoke update on public.erp_documentos_fiscais from authenticated;
grant update(financeiro_movimento_id) on public.erp_documentos_fiscais to authenticated;
create function public.erp_validar_vinculo_nota() returns trigger
language plpgsql security invoker set search_path='' as $$
begin
  if old.financeiro_movimento_id is not null and new.financeiro_movimento_id is distinct from old.financeiro_movimento_id then
    raise exception 'Vínculo financeiro já existente';
  end if;
  if new.financeiro_movimento_id is not null and not exists (
    select 1 from public.financeiro_movimentos m where m.id=new.financeiro_movimento_id
     and m.tipo='Despesa' and m.valor=new.valor_total
     and m.documento=coalesce(new.chave_acesso,new.modelo||'/'||new.serie||'/'||new.numero)
  ) then raise exception 'Lançamento não corresponde à nota'; end if;
  return new;
end $$;
revoke execute on function public.erp_validar_vinculo_nota() from public,anon;
create trigger erp_validar_vinculo before insert or update on public.erp_documentos_fiscais
for each row execute function public.erp_validar_vinculo_nota();

-- Avoid duplicating XML payload in audit storage. The immutable original remains
-- accessible only from the respective fiscal document.
create or replace function financeiro_interno.registrar_alteracao() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is not null and not public.has_role(auth.uid(),'admin'::public.app_role) then
    raise exception 'Acesso financeiro não autorizado.';
  end if;
  insert into public.financeiro_auditoria_real(tabela,registro_id,operacao,anterior,posterior,responsavel)
  values (TG_TABLE_NAME,new.id,TG_OP,
    case when TG_OP='UPDATE' then to_jsonb(old)-'xml_original'-'itens' else null end,
    to_jsonb(new)-'xml_original'-'itens',auth.uid());
  return new;
end $$;
