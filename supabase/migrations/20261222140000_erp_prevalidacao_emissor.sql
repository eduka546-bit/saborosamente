-- Local preflight only. No fiscal numbering, certificate, secret, XML signing or network transmission.
create table public.erp_perfis_emissor (
 id uuid primary key default gen_random_uuid(),
 emitente_id uuid not null references public.erp_emitentes(id),
 modelo text not null check(modelo in ('55','65')),
 ambiente text not null default 'Homologação' check(ambiente='Homologação'),
 integrador text not null check(length(trim(integrador)) between 1 and 120),
 serie_planejada integer not null check(serie_planejada between 0 and 999),
 credenciamento_referencia text check(length(trim(credenciamento_referencia)) between 1 and 300),
 certificado_validade date,
 csc_referencia text check(length(trim(csc_referencia)) between 1 and 300),
 revisao_referencia text not null check(length(trim(revisao_referencia)) between 1 and 300),
 criado_por uuid not null,
 created_at timestamptz not null default now(),
 desativado_em timestamptz,
 desativado_por uuid,
 motivo_desativacao text
);
create unique index erp_perfil_emissor_ativo on public.erp_perfis_emissor(emitente_id,modelo) where desativado_em is null;
create table public.erp_prevalidacoes_emissao (
 id uuid primary key default gen_random_uuid(),
 rascunho_id uuid not null references public.erp_rascunhos_emissao(id),
 perfil_id uuid not null references public.erp_perfis_emissor(id),
 regime_id uuid references public.erp_emitente_regimes(id),
 operacao text not null check(operacao in ('Venda interna','Venda interestadual')),
 data_referencia date not null,
 pendencias text[] not null,
 itens_revisados jsonb not null check(jsonb_typeof(itens_revisados)='array'),
 fotografia jsonb not null check(jsonb_typeof(fotografia)='object'),
 relato text not null check(length(trim(relato)) between 1 and 500),
 criado_por uuid not null,
 created_at timestamptz not null default now()
);
create index erp_prevalidacoes_rascunho on public.erp_prevalidacoes_emissao(rascunho_id,created_at desc);
do $$declare t text;begin
 foreach t in array array['erp_perfis_emissor','erp_prevalidacoes_emissao'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('create policy erp_emissor_admin on public.%I for select to authenticated using(public.has_role(auth.uid(),''admin''::public.app_role))',t);
  execute format('create trigger erp_emissor_auditoria after insert or update on public.%I for each row execute function financeiro_interno.registrar_alteracao()',t);
 end loop;
end $$;

create function public.erp_cadastrar_perfil_emissor(p_emitente uuid,p_modelo text,p_integrador text,p_serie integer,p_credenciamento text,p_validade date,p_csc_ref text,p_revisao text)
returns uuid language plpgsql security definer set search_path='' as $$
declare novo uuid;
begin
 if public.has_role(auth.uid(),'admin'::public.app_role) is distinct from true then raise exception 'Acesso não autorizado';end if;
 if p_modelo='55' and nullif(trim(p_csc_ref),'') is not null then raise exception 'CSC não se aplica ao perfil NF-e';end if;
 insert into public.erp_perfis_emissor(emitente_id,modelo,integrador,serie_planejada,credenciamento_referencia,certificado_validade,csc_referencia,revisao_referencia,criado_por)
 values(p_emitente,p_modelo,trim(p_integrador),p_serie,nullif(trim(p_credenciamento),''),p_validade,nullif(trim(p_csc_ref),''),trim(p_revisao),auth.uid())
 returning id into novo; return novo;
end $$;
revoke all on function public.erp_cadastrar_perfil_emissor(uuid,text,text,integer,text,date,text,text) from public,anon,authenticated;
grant execute on function public.erp_cadastrar_perfil_emissor(uuid,text,text,integer,text,date,text,text) to authenticated;
create function public.erp_desativar_perfil_emissor(p_id uuid,p_motivo text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if public.has_role(auth.uid(),'admin'::public.app_role) is distinct from true then raise exception 'Acesso não autorizado';end if;
 if p_motivo is null or length(trim(p_motivo)) not between 1 and 500 then raise exception 'Informe o motivo da revisão';end if;
 update public.erp_perfis_emissor set desativado_em=now(),desativado_por=auth.uid(),motivo_desativacao=trim(p_motivo) where id=p_id and desativado_em is null;
 if not found then raise exception 'Perfil ativo não encontrado';end if;
end $$;
revoke all on function public.erp_desativar_perfil_emissor(uuid,text) from public,anon,authenticated;
grant execute on function public.erp_desativar_perfil_emissor(uuid,text) to authenticated;

create function public.erp_prevalidar_emissao(p_rascunho uuid,p_perfil uuid,p_operacao text,p_relato text)
returns uuid language plpgsql security definer set search_path='' as $$
declare p public.erp_perfis_emissor%rowtype; e public.erp_emitentes%rowtype; r public.erp_emitente_regimes%rowtype;
 d public.erp_rascunhos_emissao%rowtype; v public.pedidos%rowtype; f public.erp_classificacao_produtos%rowtype;
 hoje date:=(now() at time zone 'America/Sao_Paulo')::date; questoes text[]:='{}'; itens jsonb:='[]'; atual jsonb; item jsonb; pid uuid; crt integer; novo uuid;
begin
 if public.has_role(auth.uid(),'admin'::public.app_role) is distinct from true then raise exception 'Acesso não autorizado';end if;
 if p_operacao is null or p_operacao not in ('Venda interna','Venda interestadual') or p_relato is null or length(trim(p_relato)) not between 1 and 500 then raise exception 'Informe operação e referência da revisão';end if;
 select * into p from public.erp_perfis_emissor where id=p_perfil and desativado_em is null for update;
 if not found then raise exception 'Perfil de homologação ativo não encontrado';end if;
 select * into d from public.erp_rascunhos_emissao where id=p_rascunho;
 if not found or d.modelo<>p.modelo then raise exception 'O modelo do rascunho não corresponde ao perfil';end if;
 select * into e from public.erp_emitentes where id=p.emitente_id for share;
 select * into v from public.pedidos where id=d.pedido_id for update;
 select * into r from public.erp_emitente_regimes where emitente_id=e.id and vigencia<=hoje order by vigencia desc limit 1;
 if r.id is null then questoes:=array_append(questoes,'Regime tributário vigente não cadastrado');
 elsif r.regime='MEI' then crt:=4;
 elsif r.regime='Simples Nacional' then crt:=1;
 else questoes:=array_append(questoes,'Regime fora do escopo da preparação MEI/Simples; revisão especializada necessária');end if;
 if e.situacao_informada<>'Ativa informada' or e.data_abertura>hoje then questoes:=array_append(questoes,'Situação cadastral ativa não informada');end if;
 if e.uf<>'SC' then questoes:=array_append(questoes,'Perfil inicial disponível somente para Santa Catarina');end if;
 if nullif(trim(e.inscricao_estadual),'') is null or e.codigo_ibge is null or e.cep is null or nullif(trim(e.endereco),'') is null then questoes:=array_append(questoes,'Completar inscrição estadual e endereço fiscal do emitente');end if;
 if p.credenciamento_referencia is null then questoes:=array_append(questoes,'Referência de credenciamento/integração em homologação ausente');end if;
 if p.certificado_validade is null or p.certificado_validade<hoje then questoes:=array_append(questoes,'Validade informada do certificado ausente ou vencida');end if;
 if p.modelo='65' and p.csc_referencia is null then questoes:=array_append(questoes,'Referência da configuração CSC de homologação ausente');end if;
 if p.modelo='65' and p_operacao<>'Venda interna' then questoes:=array_append(questoes,'NFC-e: este fluxo aceita somente venda interna');end if;
 if p.modelo='65' and length(coalesce(d.destinatario_documento,''))=14 then questoes:=array_append(questoes,'NFC-e: destinatário CNPJ exige revisão e escolha do modelo adequado');end if;
 if p.modelo='55' and d.destinatario_documento is null then questoes:=array_append(questoes,'NF-e: documento do destinatário não informado no rascunho');end if;
 if exists(select 1 from public.erp_conferencias_fiscais where pedido_id=d.pedido_id and revogado_em is null) then questoes:=array_append(questoes,'Venda já vinculada a XML externo');end if;
 if v.created_at is null or (v.created_at at time zone 'America/Sao_Paulo')::date<e.data_abertura then questoes:=array_append(questoes,'Venda anterior à abertura do CNPJ ou sem data');end if;
 if v.status is distinct from 'entregue' then questoes:=array_append(questoes,'Venda não está entregue');end if;
 if jsonb_typeof(d.dados_venda->'total') is distinct from 'number' or to_jsonb(coalesce(v.valor_total,v.total)) is distinct from d.dados_venda->'total' then
   questoes:=array_append(questoes,'Total do pedido mudou ou rascunho sem total válido');end if;
 -- Compare the original snapshot with the current item identities, quantity and price.
 select jsonb_agg(jsonb_build_object('id',i.id,'produto_id',i.produto_id,'quantidade',i.quantidade,'preco_unitario',i.preco_unitario) order by i.id)
 into atual from public.pedido_itens i where i.pedido_id=d.pedido_id;
 if exists(select 1 from public.pedido_itens where pedido_id=d.pedido_id and (quantidade is null or quantidade<=0 or preco_unitario is null or preco_unitario<0)) then questoes:=array_append(questoes,'Pedido contém quantidade ou preço inválido');end if;
 if atual is null or atual is distinct from (select jsonb_agg(jsonb_build_object('id',a->'id','produto_id',a->'produto_id','quantidade',a->'quantidade','preco_unitario',a->'preco_unitario') order by a->>'id') from jsonb_array_elements(d.itens) a) then
   questoes:=array_append(questoes,'Itens ou preços da venda divergem do rascunho');end if;
 for item in select value from jsonb_array_elements(d.itens) loop
  f:=null; pid:=null;
  if coalesce(item->>'produto_id','') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
   pid:=(item->>'produto_id')::uuid;
   select * into f from public.erp_classificacao_produtos where produto_id=pid and emitente_regime_id=r.id and operacao=p_operacao and vigencia<=hoje order by vigencia desc limit 1;
  end if;
  if f.id is null then questoes:=array_append(questoes,'Item sem classificação vigente: '||coalesce(item->>'descricao',item->>'id','Sem identificação'));
  else
   if f.cst_csosn is null or length(f.cst_csosn)<>3 then questoes:=array_append(questoes,'CSOSN pendente no item: '||coalesce(item->>'descricao',pid::text));end if;
   if (p_operacao='Venda interna' and left(f.cfop,1)<>'5') or (p_operacao='Venda interestadual' and left(f.cfop,1)<>'6') then questoes:=array_append(questoes,'CFOP incompatível com a operação: '||coalesce(item->>'descricao',pid::text));end if;
  end if;
  itens:=itens||jsonb_build_array(jsonb_build_object('item',item,'classificacao',case when f.id is null then null else to_jsonb(f) end));
 end loop;
 insert into public.erp_prevalidacoes_emissao(rascunho_id,perfil_id,regime_id,operacao,data_referencia,pendencias,itens_revisados,fotografia,relato,criado_por)
 values(d.id,p.id,r.id,p_operacao,hoje,questoes,itens,jsonb_build_object('ambiente','Homologação','modelo',d.modelo,'crt_indicativo',crt,'emitente',to_jsonb(e),'regime',case when r.id is null then null else to_jsonb(r) end,'perfil',to_jsonb(p),'venda',d.dados_venda,'destinatario_documento',d.destinatario_documento,'limitacao','Revisão cadastral local; não valida tributos, XML, certificado, credenciamento ou autorização oficial.'),trim(p_relato),auth.uid()) returning id into novo;
 return novo;
end $$;
revoke all on function public.erp_prevalidar_emissao(uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.erp_prevalidar_emissao(uuid,uuid,text,text) to authenticated;
