-- Evidence of external fiscal events. No issuance, signature validation or SEFAZ queries.
create table public.erp_eventos_fiscais (
 id uuid primary key default gen_random_uuid(),
 documento_id uuid not null references public.erp_documentos_fiscais(id),
 emitente_id uuid not null references public.erp_emitentes(id),
 tipo text not null check(tipo in ('Cancelamento','Devolução')),
 devolucao_id uuid references public.erp_documentos_fiscais(id),
 protocolo_evento text,
 status_xml text,
 data_evento timestamptz,
 xml_evento text check(octet_length(xml_evento)<=262144),
 referencia text not null check(length(trim(referencia)) between 1 and 500),
 created_at timestamptz not null default now(),
 criado_por uuid not null,
 revogado_em timestamptz,
 revogado_por uuid,
 motivo_revogacao text,
 check((tipo='Cancelamento' and devolucao_id is null and protocolo_evento is not null and status_xml in ('135','155') and data_evento is not null and xml_evento is not null)
   or (tipo='Devolução' and devolucao_id is not null and devolucao_id<>documento_id and protocolo_evento is null and status_xml is null and data_evento is null and xml_evento is null)),
 check((revogado_em is null and revogado_por is null and motivo_revogacao is null) or
   (revogado_em is not null and revogado_por is not null and motivo_revogacao is not null and length(trim(motivo_revogacao)) between 1 and 500))
);
create unique index erp_evento_protocolo_ativo on public.erp_eventos_fiscais(protocolo_evento) where protocolo_evento is not null and revogado_em is null;
create unique index erp_evento_cancelamento_ativo on public.erp_eventos_fiscais(documento_id) where tipo='Cancelamento' and revogado_em is null;
create unique index erp_evento_devolucao_ativa on public.erp_eventos_fiscais(documento_id,devolucao_id) where tipo='Devolução' and revogado_em is null;
alter table public.erp_eventos_fiscais enable row level security;
revoke all on public.erp_eventos_fiscais from public,anon,authenticated;
grant select on public.erp_eventos_fiscais to authenticated;
create policy erp_eventos_admin on public.erp_eventos_fiscais for select to authenticated using(public.has_role(auth.uid(),'admin'::public.app_role));
create trigger erp_eventos_auditoria after insert or update on public.erp_eventos_fiscais for each row execute function financeiro_interno.registrar_alteracao();

create function public.erp_registrar_cancelamento_xml(p_documento uuid,p_xml text,p_referencia text) returns uuid
language plpgsql security definer set search_path='' as $$
declare d public.erp_documentos_fiscais%rowtype; c public.erp_conferencias_fiscais%rowtype; x xml;
 n text:='/n:procEventoNFe/n:evento/n:infEvento'; r text:='/n:procEventoNFe/n:retEvento/n:infEvento';
 ns text[][]:=array[array['n','http://www.portalfiscal.inf.br/nfe']]; st text; proto text; dt text; novo uuid;
begin
 if public.has_role(auth.uid(),'admin'::public.app_role) is distinct from true then raise exception 'Acesso não autorizado'; end if;
 if p_referencia is null or length(trim(p_referencia)) not between 1 and 500 then raise exception 'Informe a origem do XML'; end if;
 if p_xml is null or octet_length(p_xml)>262144 or p_xml ~* '<!\s*(DOCTYPE|ENTITY)' then raise exception 'XML de evento inválido ou maior que 256 KB'; end if;
 select * into d from public.erp_documentos_fiscais where id=p_documento for update;
 if not found then raise exception 'Documento inexistente'; end if;
 select * into c from public.erp_conferencias_fiscais where documento_id=d.id and revogado_em is null for update;
 if not found then raise exception 'Confira primeiro o XML da nota original'; end if;
 x:=xmlparse(document p_xml);
 if cardinality(xpath(n,x,ns))<>1 or cardinality(xpath(r,x,ns))<>1 then raise exception 'Selecione um procEventoNFe individual com retorno'; end if;
 st:=financeiro_interno.valor_xml(x,r||'/n:cStat'); proto:=financeiro_interno.valor_xml(x,r||'/n:nProt'); dt:=financeiro_interno.valor_xml(x,r||'/n:dhRegEvento');
 if financeiro_interno.valor_xml(x,n||'/n:tpEvento') is distinct from '110111' or financeiro_interno.valor_xml(x,r||'/n:tpEvento') is distinct from '110111'
 or financeiro_interno.valor_xml(x,n||'/n:tpAmb') is distinct from '1' or financeiro_interno.valor_xml(x,r||'/n:tpAmb') is distinct from '1'
 or financeiro_interno.valor_xml(x,n||'/n:chNFe') is distinct from d.chave_acesso or financeiro_interno.valor_xml(x,r||'/n:chNFe') is distinct from d.chave_acesso
 or financeiro_interno.valor_xml(x,n||'/n:nSeqEvento') is distinct from '1' or financeiro_interno.valor_xml(x,r||'/n:nSeqEvento') is distinct from '1'
 or financeiro_interno.valor_xml(x,n||'/@Id') is distinct from 'ID110111'||d.chave_acesso||'01'
 or coalesce(financeiro_interno.valor_xml(x,n||'/n:CNPJ'),financeiro_interno.valor_xml(x,n||'/n:CPF')) is distinct from d.emitente_documento
 or financeiro_interno.valor_xml(x,n||'/n:detEvento/n:nProt') is distinct from d.protocolo_informado
 or st is null or st not in ('135','155') or proto is null or proto !~ '^[0-9]{15}$' or dt is null
 then raise exception 'Evento de cancelamento não corresponde à nota ou retorno não aceito'; end if;
 if dt::timestamptz < d.data_emissao::timestamp at time zone 'America/Sao_Paulo' or dt::timestamptz>now()+interval '5 minutes' then raise exception 'Data de registro do evento incompatível'; end if;
 insert into public.erp_eventos_fiscais(documento_id,emitente_id,tipo,protocolo_evento,status_xml,data_evento,xml_evento,referencia,criado_por)
 values(d.id,c.emitente_id,'Cancelamento',proto,st,dt::timestamptz,p_xml,trim(p_referencia),auth.uid()) returning id into novo;
 return novo;
end $$;
revoke all on function public.erp_registrar_cancelamento_xml(uuid,text,text) from public,anon,authenticated;
grant execute on function public.erp_registrar_cancelamento_xml(uuid,text,text) to authenticated;

create function public.erp_vincular_devolucao_fiscal(p_original uuid,p_devolucao uuid,p_referencia text) returns uuid
language plpgsql security definer set search_path='' as $$
declare a public.erp_documentos_fiscais%rowtype; b public.erp_documentos_fiscais%rowtype; ca public.erp_conferencias_fiscais%rowtype; cb public.erp_conferencias_fiscais%rowtype;
 x xml; n text:='/n:nfeProc/n:NFe/n:infNFe'; ns text[][]:=array[array['n','http://www.portalfiscal.inf.br/nfe']]; chave xml; achou boolean:=false; novo uuid;
begin
 if public.has_role(auth.uid(),'admin'::public.app_role) is distinct from true then raise exception 'Acesso não autorizado'; end if;
 if p_original is null or p_devolucao is null or p_original=p_devolucao or p_referencia is null or length(trim(p_referencia)) not between 1 and 500 then raise exception 'Informe notas distintas e referência'; end if;
 perform 1 from public.erp_documentos_fiscais where id in(p_original,p_devolucao) order by id for update;
 select * into a from public.erp_documentos_fiscais where id=p_original;
 select * into b from public.erp_documentos_fiscais where id=p_devolucao;
 select * into ca from public.erp_conferencias_fiscais where documento_id=p_original and revogado_em is null for update;
 select * into cb from public.erp_conferencias_fiscais where documento_id=p_devolucao and revogado_em is null for update;
 if ca.id is null or cb.id is null or ca.emitente_id<>cb.emitente_id or a.direcao=b.direcao or b.modelo<>'55' or b.data_emissao<a.data_emissao then
   raise exception 'Notas conferidas do mesmo CNPJ, em direções opostas e devolução modelo 55 posterior à original são obrigatórias'; end if;
 if cb.pedido_id is not null then raise exception 'Nota de devolução não pode estar vinculada como venda'; end if;
 if exists(select 1 from public.erp_eventos_fiscais where documento_id in(a.id,b.id) and tipo='Cancelamento' and revogado_em is null) then raise exception 'Nota com evidência de cancelamento; revise antes de vincular'; end if;
 x:=xmlparse(document b.xml_original);
 if financeiro_interno.valor_xml(x,n||'/n:ide/n:finNFe') is distinct from '4' then raise exception 'O XML não informa finalidade de devolução'; end if;
 foreach chave in array xpath(n||'/n:ide/n:NFref/n:refNFe/text() | '||n||'/n:det/n:DFeReferenciado/n:chaveAcesso/text()',x,ns) loop
  if trim(chave::text)=a.chave_acesso then achou:=true;end if;
 end loop;
 if not achou then raise exception 'A chave da nota original não consta nas referências da devolução';end if;
 insert into public.erp_eventos_fiscais(documento_id,emitente_id,tipo,devolucao_id,referencia,criado_por)
 values(a.id,ca.emitente_id,'Devolução',b.id,trim(p_referencia),auth.uid()) returning id into novo;
 return novo;
end $$;
revoke all on function public.erp_vincular_devolucao_fiscal(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.erp_vincular_devolucao_fiscal(uuid,uuid,text) to authenticated;

-- Only detach internal evidence; the event itself remains stored. Never cancel/reinstate a fiscal document.
create function public.erp_revogar_evento_fiscal(p_id uuid,p_motivo text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if public.has_role(auth.uid(),'admin'::public.app_role) is distinct from true then raise exception 'Acesso não autorizado';end if;
 if p_motivo is null or length(trim(p_motivo)) not between 1 and 500 then raise exception 'Informe o motivo da revisão';end if;
 update public.erp_eventos_fiscais set revogado_em=now(),revogado_por=auth.uid(),motivo_revogacao=trim(p_motivo) where id=p_id and revogado_em is null;
 if not found then raise exception 'Evento ativo não encontrado';end if;
end $$;
revoke all on function public.erp_revogar_evento_fiscal(uuid,text) from public,anon,authenticated;
grant execute on function public.erp_revogar_evento_fiscal(uuid,text) to authenticated;

-- Keep the audit relationship intact, even if the note was canceled.
create function public.erp_proteger_conferencia_evento() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.revogado_em is not null and old.revogado_em is null and exists(select 1 from public.erp_eventos_fiscais where (documento_id=old.documento_id or devolucao_id=old.documento_id) and revogado_em is null) then
  raise exception 'Revise primeiro as evidências de eventos vinculadas à conferência';end if;
 return new;
end $$;
revoke all on function public.erp_proteger_conferencia_evento() from public,anon,authenticated;
create trigger erp_proteger_conferencia_evento before update on public.erp_conferencias_fiscais for each row execute function public.erp_proteger_conferencia_evento();

-- Prevent a new payable from a document flagged by external cancellation evidence.
-- The payable generator locks the same document and rolls back its insert on trigger failure.
create function public.erp_impedir_conta_nota_cancelada() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 if new.financeiro_movimento_id is not null and new.financeiro_movimento_id is distinct from old.financeiro_movimento_id
 and exists(select 1 from public.erp_eventos_fiscais where documento_id=old.id and tipo='Cancelamento' and revogado_em is null) then
  raise exception 'Nota com evidência de cancelamento; não gere nova conta a pagar';end if;
 return new;
end $$;
revoke all on function public.erp_impedir_conta_nota_cancelada() from public,anon,authenticated;
create trigger erp_impedir_conta_nota_cancelada before update of financeiro_movimento_id on public.erp_documentos_fiscais for each row execute function public.erp_impedir_conta_nota_cancelada();
