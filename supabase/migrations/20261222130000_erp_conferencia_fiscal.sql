-- Internal structural review only; protocol contents are not an online authorization check.
create table public.erp_conferencias_fiscais (
 id uuid primary key default gen_random_uuid(),
 documento_id uuid not null references public.erp_documentos_fiscais(id),
 emitente_id uuid not null references public.erp_emitentes(id),
 pedido_id uuid references public.pedidos(id),
 status_xml text not null check(status_xml in ('100','150')),
 referencia text not null check(length(trim(referencia)) between 1 and 500),
 criado_por uuid not null,
 created_at timestamptz not null default now(),
 revogado_em timestamptz,
 revogado_por uuid,
 motivo_revogacao text,
 check((revogado_em is null and revogado_por is null and motivo_revogacao is null) or
       (revogado_em is not null and revogado_por is not null and length(trim(motivo_revogacao)) between 1 and 500))
);
create unique index erp_conferencia_doc_ativa on public.erp_conferencias_fiscais(documento_id) where revogado_em is null;
create unique index erp_conferencia_venda_ativa on public.erp_conferencias_fiscais(pedido_id) where revogado_em is null and pedido_id is not null;
alter table public.erp_conferencias_fiscais enable row level security;
revoke all on public.erp_conferencias_fiscais from public,anon,authenticated;
grant select on public.erp_conferencias_fiscais to authenticated;
create policy erp_conferencia_admin on public.erp_conferencias_fiscais for select to authenticated
using (public.has_role(auth.uid(),'admin'::public.app_role));
create trigger erp_conferencia_auditoria after insert or update on public.erp_conferencias_fiscais
for each row execute function financeiro_interno.registrar_alteracao();

create function financeiro_interno.valor_xml(p_xml xml,p_path text) returns text
language sql immutable set search_path='' as $$
 select nullif(trim((xpath('string('||p_path||')',p_xml,array[array['n','http://www.portalfiscal.inf.br/nfe']]))[1]::text),'')
$$;
revoke all on function financeiro_interno.valor_xml(xml,text) from public,anon,authenticated;

create function public.erp_conferir_documento_fiscal(p_documento uuid,p_emitente uuid,p_pedido uuid,p_referencia text)
returns uuid language plpgsql security definer set search_path='' as $$
declare d public.erp_documentos_fiscais%rowtype; e public.erp_emitentes%rowtype; v public.pedidos%rowtype; r public.erp_rascunhos_emissao%rowtype;
 x xml; n text:='/n:nfeProc/n:NFe/n:infNFe'; p text:='/n:nfeProc/n:protNFe/n:infProt'; k text; c text; proto text;
 emissor text; dest text; total text; dt text; i integer; peso integer:=2; soma integer:=0; dv integer; novo uuid;
begin
 if public.has_role(auth.uid(),'admin'::public.app_role) is distinct from true then raise exception 'Acesso não autorizado'; end if;
 if p_referencia is null or length(trim(p_referencia)) not between 1 and 500 then raise exception 'Informe a referência da conferência'; end if;
 select * into d from public.erp_documentos_fiscais where id=p_documento for update;
 if not found or d.origem<>'XML' or d.modelo not in ('55','65') then raise exception 'Selecione NF-e ou NFC-e importada por XML'; end if;
 select * into e from public.erp_emitentes where id=p_emitente;
 if not found or d.data_emissao<e.data_abertura then raise exception 'CNPJ inexistente ou nota anterior à abertura'; end if;
 if d.xml_original ~* '<!\s*(DOCTYPE|ENTITY)' then raise exception 'XML com entidades não aceito'; end if;
 x:=xmlparse(document d.xml_original);
 if cardinality(xpath(n,x,array[array['n','http://www.portalfiscal.inf.br/nfe']]))<>1 or
    cardinality(xpath(p,x,array[array['n','http://www.portalfiscal.inf.br/nfe']]))<>1 then raise exception 'XML processado com protocolo individual obrigatório'; end if;
 k:=financeiro_interno.valor_xml(x,n||'/@Id');
 c:=financeiro_interno.valor_xml(x,p||'/n:cStat');
 proto:=financeiro_interno.valor_xml(x,p||'/n:nProt');
 if k is distinct from 'NFe'||d.chave_acesso or financeiro_interno.valor_xml(x,p||'/n:chNFe') is distinct from d.chave_acesso
    or c is null or c not in ('100','150') or proto is null or proto !~ '^[0-9]{15}$' or proto is distinct from d.protocolo_informado
    or financeiro_interno.valor_xml(x,p||'/n:tpAmb') is distinct from '1' or financeiro_interno.valor_xml(x,n||'/n:ide/n:tpAmb') is distinct from '1' then
    raise exception 'Chave, protocolo, status ou ambiente do XML incompatível'; end if;
 k:=d.chave_acesso;
 for i in reverse 43..1 loop
    soma:=soma+(ascii(substr(k,i,1))-48)*peso;
    peso:=case when peso=9 then 2 else peso+1 end;
 end loop;
 dv:=11-(soma%11); if dv>=10 then dv:=0; end if;
 if right(k,1)<>dv::text then raise exception 'Dígito da chave inválido'; end if;
 emissor:=coalesce(financeiro_interno.valor_xml(x,n||'/n:emit/n:CNPJ'),financeiro_interno.valor_xml(x,n||'/n:emit/n:CPF'));
 dest:=coalesce(financeiro_interno.valor_xml(x,n||'/n:dest/n:CNPJ'),financeiro_interno.valor_xml(x,n||'/n:dest/n:CPF'));
 total:=financeiro_interno.valor_xml(x,n||'/n:total/n:ICMSTot/n:vNF');
 dt:=coalesce(financeiro_interno.valor_xml(x,n||'/n:ide/n:dhEmi'),financeiro_interno.valor_xml(x,n||'/n:ide/n:dEmi'));
 if emissor is distinct from d.emitente_documento or dest is distinct from d.destinatario_documento
    or substring(k,7,14) is distinct from lpad(emissor,14,'0')
    or financeiro_interno.valor_xml(x,n||'/n:ide/n:mod') is distinct from d.modelo
    or financeiro_interno.valor_xml(x,n||'/n:ide/n:nNF') is distinct from d.numero
    or financeiro_interno.valor_xml(x,n||'/n:ide/n:serie') is distinct from d.serie
    or substring(k,21,2)<>d.modelo or substring(k,23,3)<>lpad(d.serie,3,'0') or substring(k,26,9)<>lpad(d.numero,9,'0')
    or left(dt,10) is distinct from d.data_emissao::text or total is null or total !~ '^[0-9]+(\.[0-9]{1,2})?$' then
    raise exception 'Dados cadastrados não correspondem ao XML'; end if;
 if total::numeric<>d.valor_total then raise exception 'Total cadastrado não corresponde ao XML'; end if;
 if (d.direcao='Entrada' and dest is distinct from e.cnpj) or (d.direcao='Saída' and emissor is distinct from e.cnpj) then
    raise exception 'CNPJ não corresponde à direção do documento'; end if;
 if p_pedido is not null then
    if d.direcao<>'Saída' then raise exception 'Somente saídas podem ser vinculadas a vendas'; end if;
    select * into v from public.pedidos where id=p_pedido for update;
    if not found or v.status is distinct from 'entregue' or coalesce(v.valor_total,v.total) is distinct from d.valor_total then
       raise exception 'Venda não entregue ou total diferente da nota'; end if;
    select * into r from public.erp_rascunhos_emissao where pedido_id=v.id;
    if found and (r.modelo<>d.modelo or (r.destinatario_documento is not null and r.destinatario_documento is distinct from dest)) then
       raise exception 'Documento incompatível com o rascunho da venda'; end if;
 end if;
 insert into public.erp_conferencias_fiscais(documento_id,emitente_id,pedido_id,status_xml,referencia,criado_por)
 values(d.id,e.id,p_pedido,c,trim(p_referencia),auth.uid()) returning id into novo;
 return novo;
end $$;
revoke all on function public.erp_conferir_documento_fiscal(uuid,uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.erp_conferir_documento_fiscal(uuid,uuid,uuid,text) to authenticated;

create function public.erp_revogar_conferencia_fiscal(p_id uuid,p_motivo text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if public.has_role(auth.uid(),'admin'::public.app_role) is distinct from true then raise exception 'Acesso não autorizado'; end if;
 if p_motivo is null or length(trim(p_motivo)) not between 1 and 500 then raise exception 'Informe o motivo da revisão'; end if;
 update public.erp_conferencias_fiscais set revogado_em=now(),revogado_por=auth.uid(),motivo_revogacao=trim(p_motivo)
 where id=p_id and revogado_em is null;
 if not found then raise exception 'Conferência ativa não encontrada'; end if;
end $$;
revoke all on function public.erp_revogar_conferencia_fiscal(uuid,text) from public,anon,authenticated;
grant execute on function public.erp_revogar_conferencia_fiscal(uuid,text) to authenticated;

create function public.erp_impedir_rascunho_documentado() returns trigger language plpgsql security definer set search_path='' as $$
begin
 perform 1 from public.pedidos where id=new.pedido_id for update;
 if exists(select 1 from public.erp_conferencias_fiscais where pedido_id=new.pedido_id and revogado_em is null) then
    raise exception 'Venda já vinculada a documento fiscal externo'; end if;
 return new;
end $$;
revoke all on function public.erp_impedir_rascunho_documentado() from public,anon,authenticated;
create trigger erp_rascunho_documentado before insert on public.erp_rascunhos_emissao for each row execute function public.erp_impedir_rascunho_documentado();
