-- Provider-neutral handoff and external TEST evidence only. No network or fiscal document generation.
create table public.erp_solicitacoes_homologacao (
 id uuid primary key default gen_random_uuid(),
 composicao_id uuid not null references public.erp_composicoes_fiscais(id),
 rascunho_id uuid not null references public.erp_rascunhos_emissao(id),
 perfil_id uuid not null references public.erp_perfis_emissor(id),
 emitente_id uuid not null references public.erp_emitentes(id),
 modelo text not null check(modelo in ('55','65')),
 total_fiscal_informado numeric(14,2) not null check(total_fiscal_informado>=0),
 status text not null check(status in ('Com pendências','Preparada localmente','Envio externo informado','Processamento informado','Resultado incerto','Rejeição informada','Autorização de teste informada','Arquivada')),
 pendencias text[] not null,
 pacote jsonb not null check(jsonb_typeof(pacote)='object'),
 referencia text not null check(length(trim(referencia)) between 1 and 500),
 referencia_externa text,
 chave_teste text unique,
 protocolo_teste text unique,
 criado_por uuid not null,
 created_at timestamptz not null default clock_timestamp(),
 atualizado_em timestamptz not null default clock_timestamp(),
 unique(perfil_id,referencia_externa)
);
create unique index erp_homologacao_pendente on public.erp_solicitacoes_homologacao(rascunho_id) where status in ('Com pendências','Preparada localmente','Envio externo informado','Processamento informado','Resultado incerto');
create table public.erp_homologacao_historico (
 id uuid primary key default gen_random_uuid(),
 solicitacao_id uuid not null references public.erp_solicitacoes_homologacao(id),
 status text not null,
 referencia text not null check(length(trim(referencia)) between 1 and 500),
 codigo_informado text,
 xml_teste text check(octet_length(xml_teste)<=2097152),
 criado_por uuid not null,
 created_at timestamptz not null default clock_timestamp()
);
create index erp_homologacao_hist_solicitacao on public.erp_homologacao_historico(solicitacao_id,created_at);
do $$declare t text;begin
 foreach t in array array['erp_solicitacoes_homologacao','erp_homologacao_historico'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('create policy erp_homologacao_admin on public.%I for select to authenticated using(public.has_role(auth.uid(),''admin''::public.app_role))',t);
  execute format('create trigger erp_homologacao_auditoria after insert or update on public.%I for each row execute function financeiro_interno.registrar_alteracao()',t);
 end loop;
end $$;
create function public.erp_preparar_homologacao(p_composicao uuid,p_total_fiscal numeric,p_referencia text)
returns uuid language plpgsql security definer set search_path='' as $$
declare c public.erp_composicoes_fiscais%rowtype; k public.erp_prevalidacoes_emissao%rowtype; d public.erp_rascunhos_emissao%rowtype;
 p public.erp_perfis_emissor%rowtype; e public.erp_emitentes%rowtype; v public.pedidos%rowtype;
 questoes text[]; itens jsonb; tributos jsonb; faltantes integer; atual jsonb; novo uuid; estado text; regime_atual uuid;
begin
 if public.has_role(auth.uid(),'admin'::public.app_role) is distinct from true then raise exception 'Acesso não autorizado';end if;
 if not financeiro_interno.validar_valor_composicao(p_total_fiscal) or p_referencia is null or length(trim(p_referencia)) not between 1 and 500 then raise exception 'Informe o total fiscal revisado e a referência';end if;
 select * into c from public.erp_composicoes_fiscais where id=p_composicao;
 if not found then raise exception 'Composição não encontrada';end if;
 select * into k from public.erp_prevalidacoes_emissao where id=c.prevalidacao_id;
 select * into p from public.erp_perfis_emissor where id=k.perfil_id and desativado_em is null for update;
 if not found then raise exception 'Perfil arquivado; revise a composição';end if;
 select * into d from public.erp_rascunhos_emissao where id=c.rascunho_id;
 select * into v from public.pedidos where id=d.pedido_id for update;
 if not found or v.status is distinct from 'entregue' or coalesce(v.valor_total,v.total) is distinct from c.total_comercial or exists(select 1 from public.erp_conferencias_fiscais where pedido_id=d.pedido_id and revogado_em is null) then raise exception 'Pedido alterado ou já documentado';end if;
 select jsonb_agg(jsonb_build_object('id',i.id,'produto_id',i.produto_id,'quantidade',i.quantidade,'preco_unitario',i.preco_unitario) order by i.id)
 into atual from public.pedido_itens i where i.pedido_id=d.pedido_id;
 if atual is null or atual is distinct from (select jsonb_agg(jsonb_build_object('id',a->'id','produto_id',a->'produto_id','quantidade',a->'quantidade','preco_unitario',a->'preco_unitario') order by a->>'id') from jsonb_array_elements(d.itens) a) then raise exception 'Itens do pedido mudaram';end if;
 if k.data_referencia is distinct from (now() at time zone 'America/Sao_Paulo')::date or exists(select 1 from public.erp_prevalidacoes_emissao where rascunho_id=d.id and created_at>k.created_at) or exists(select 1 from public.erp_composicoes_fiscais where rascunho_id=d.id and created_at>c.created_at) then raise exception 'Use a pré-validação e composição mais recentes';end if;
 select * into e from public.erp_emitentes where id=p.emitente_id for share;
 select id into regime_atual from public.erp_emitente_regimes where emitente_id=e.id and vigencia<=k.data_referencia order by vigencia desc limit 1;
 if regime_atual is distinct from k.regime_id or to_jsonb(e) is distinct from k.fotografia->'emitente' then raise exception 'Cadastro ou regime alterado; pré-valide novamente';end if;
 if exists(select 1 from jsonb_array_elements(k.itens_revisados) j where (j->'classificacao'->>'id') is distinct from
   (select f.id::text from public.erp_classificacao_produtos f where f.produto_id::text=j->'item'->>'produto_id' and f.emitente_regime_id=k.regime_id and f.operacao=k.operacao and f.vigencia<=k.data_referencia order by f.vigencia desc limit 1)) then raise exception 'Classificação alterada; pré-valide novamente';end if;
 -- Serialize a snapshot with concurrent writes to the tax memory.
 perform 1 from public.erp_composicoes_fiscais where id=c.id for update;
 select coalesce(jsonb_agg(to_jsonb(m)-'criado_por'-'referencia' order by m.item_id,m.tributo),'[]'::jsonb) into tributos
 from (select distinct on(item_id,tributo) * from public.erp_memorias_tributarias where composicao_id=c.id order by item_id,tributo,created_at desc,id desc) m;
 faltantes:=jsonb_array_length(c.itens)*10-jsonb_array_length(tributos);
 questoes:=k.pendencias;
 if faltantes>0 then questoes:=array_append(questoes,'Memória tributária incompleta: '||faltantes||' combinação(ões) item/tributo sem informação ou não aplicável informado');end if;
 estado:=case when cardinality(questoes)=0 then 'Preparada localmente' else 'Com pendências' end;
 select jsonb_agg(jsonb_build_object('comercial',i,'classificacao',(select case when jsonb_typeof(j->'classificacao')='object' then (j->'classificacao')-'revisao_informada' else null end from jsonb_array_elements(k.itens_revisados) j where j->'item'->>'id'=i->>'item_id' limit 1)) order by i->>'item_id') into itens from jsonb_array_elements(c.itens) i;
 insert into public.erp_solicitacoes_homologacao(composicao_id,rascunho_id,perfil_id,emitente_id,modelo,total_fiscal_informado,status,pendencias,pacote,referencia,criado_por)
 values(c.id,d.id,p.id,e.id,d.modelo,p_total_fiscal,estado,questoes,
 jsonb_build_object('versao','1','tipo','PACOTE_INTERNO_HOMOLOGACAO_SEM_VALOR_FISCAL','ambiente','Homologação','modelo',d.modelo,'serie_planejada',p.serie_planejada,'integrador',p.integrador,'emitente',jsonb_build_object('cnpj',e.cnpj,'razao_social',e.razao_social,'uf',e.uf,'inscricao_estadual',e.inscricao_estadual,'codigo_ibge',e.codigo_ibge,'municipio',e.municipio),'crt_indicativo',k.fotografia->'crt_indicativo','operacao',k.operacao,'destinatario','Dados pessoais omitidos; integrador deve fornecer destinatário de teste válido','itens',itens,'memorias_tributarias',tributos,'pagamentos',c.pagamentos,'troco',c.troco,'total_comercial',c.total_comercial,'total_fiscal_informado',p_total_fiscal,'pendencias',questoes,'limite','Não é XML oficial, payload de API ou autorização. Exige adaptação e revisão do integrador.'),trim(p_referencia),auth.uid()) returning id into novo;
 insert into public.erp_homologacao_historico(solicitacao_id,status,referencia,criado_por) values(novo,estado,trim(p_referencia),auth.uid());
 return novo;
end $$;
revoke all on function public.erp_preparar_homologacao(uuid,numeric,text) from public,anon,authenticated;
grant execute on function public.erp_preparar_homologacao(uuid,numeric,text) to authenticated;

create function public.erp_registrar_etapa_homologacao(p_id uuid,p_etapa text,p_referencia text,p_externa text,p_codigo text)
returns void language plpgsql security definer set search_path='' as $$
declare s public.erp_solicitacoes_homologacao%rowtype;
begin
 if public.has_role(auth.uid(),'admin'::public.app_role) is distinct from true then raise exception 'Acesso não autorizado';end if;
 if p_etapa is null or p_referencia is null or length(trim(p_referencia)) not between 1 and 500 then raise exception 'Informe a referência da evidência';end if;
 select * into s from public.erp_solicitacoes_homologacao where id=p_id for update;
 if not found then raise exception 'Solicitação não encontrada';end if;
 if p_etapa='Arquivada' then
  if s.status not in ('Com pendências','Preparada localmente','Rejeição informada') then raise exception 'Resultado pendente ou concluído não pode ser arquivado';end if;
 elsif p_etapa='Envio externo informado' then
  if s.status<>'Preparada localmente' or cardinality(s.pendencias)>0 or p_externa is null or length(trim(p_externa)) not between 1 and 160 then raise exception 'Solicitação não preparada ou referência externa ausente';end if;
  if not exists(select 1 from public.erp_perfis_emissor where id=s.perfil_id and desativado_em is null) then raise exception 'Perfil arquivado';end if;
  if exists(select 1 from public.erp_composicoes_fiscais c where c.rascunho_id=s.rascunho_id and c.created_at>s.created_at) or
     exists(select 1 from public.erp_memorias_tributarias m where m.composicao_id=s.composicao_id and m.created_at>s.created_at) or
     exists(select 1 from public.erp_prevalidacoes_emissao k where k.rascunho_id=s.rascunho_id and k.created_at>s.created_at) then
     raise exception 'Pacote desatualizado; arquive e prepare outro';end if;
 elsif p_etapa in ('Processamento informado','Resultado incerto','Rejeição informada') then
  if s.status not in ('Envio externo informado','Processamento informado','Resultado incerto') then raise exception 'Registre primeiro o envio externo informado';end if;
  if p_etapa='Rejeição informada' and (coalesce(p_codigo,'') !~ '^[0-9]{3}$' or p_codigo in ('100','150','103','104','105','106','107','108','109')) then raise exception 'Informe código de rejeição, não autorização ou processamento';end if;
 else raise exception 'Etapa inválida';end if;
 if p_etapa<>'Rejeição informada' and p_codigo is not null then raise exception 'Código informado somente em rejeição';end if;
 if p_etapa<>'Envio externo informado' and p_externa is not null then raise exception 'Referência externa só pode ser registrada uma vez';end if;
 update public.erp_solicitacoes_homologacao set status=p_etapa,referencia_externa=case when p_etapa='Envio externo informado' then trim(p_externa) else referencia_externa end,atualizado_em=clock_timestamp() where id=s.id;
 insert into public.erp_homologacao_historico(solicitacao_id,status,referencia,codigo_informado,criado_por) values(s.id,p_etapa,trim(p_referencia),p_codigo,auth.uid());
end $$;
revoke all on function public.erp_registrar_etapa_homologacao(uuid,text,text,text,text) from public,anon,authenticated;
grant execute on function public.erp_registrar_etapa_homologacao(uuid,text,text,text,text) to authenticated;

create function public.erp_registrar_xml_homologacao(p_id uuid,p_xml text,p_referencia text)
returns void language plpgsql security definer set search_path='' as $$
declare s public.erp_solicitacoes_homologacao%rowtype; e public.erp_emitentes%rowtype; x xml;
 n text:='/n:nfeProc/n:NFe/n:infNFe'; p text:='/n:nfeProc/n:protNFe/n:infProt';
 ns text[][]:=array[array['n','http://www.portalfiscal.inf.br/nfe']]; k text; proto text; st text; val text; i integer; peso integer:=2; soma integer:=0; dv integer;
begin
 if public.has_role(auth.uid(),'admin'::public.app_role) is distinct from true then raise exception 'Acesso não autorizado';end if;
 if p_xml is null or octet_length(p_xml)>2097152 or p_xml ~* '<!\s*(DOCTYPE|ENTITY)' or p_referencia is null or length(trim(p_referencia)) not between 1 and 500 then raise exception 'XML ou referência inválidos';end if;
 select * into s from public.erp_solicitacoes_homologacao where id=p_id for update;
 if not found or s.status not in ('Envio externo informado','Processamento informado','Resultado incerto') then raise exception 'Solicitação sem envio externo informado em aberto';end if;
 select * into e from public.erp_emitentes where id=s.emitente_id;
 x:=xmlparse(document p_xml);
 if cardinality(xpath(n,x,ns))<>1 or cardinality(xpath(p,x,ns))<>1 then raise exception 'Selecione XML processado individual de homologação';end if;
 k:=financeiro_interno.valor_xml(x,p||'/n:chNFe');proto:=financeiro_interno.valor_xml(x,p||'/n:nProt');st:=financeiro_interno.valor_xml(x,p||'/n:cStat');val:=financeiro_interno.valor_xml(x,n||'/n:total/n:ICMSTot/n:vNF');
 if k is null or k !~ '^[0-9]{6}[A-Z0-9]{12}[0-9]{26}$' or financeiro_interno.valor_xml(x,n||'/@Id') is distinct from 'NFe'||k or substring(k,7,14)<>e.cnpj or substring(k,21,2)<>s.modelo
 or financeiro_interno.valor_xml(x,n||'/n:emit/n:CNPJ') is distinct from e.cnpj or financeiro_interno.valor_xml(x,n||'/n:ide/n:mod') is distinct from s.modelo
 or financeiro_interno.valor_xml(x,n||'/n:ide/n:serie') is distinct from (s.pacote->>'serie_planejada')
 or substring(k,23,3) is distinct from lpad(financeiro_interno.valor_xml(x,n||'/n:ide/n:serie'),3,'0')
 or substring(k,26,9) is distinct from lpad(financeiro_interno.valor_xml(x,n||'/n:ide/n:nNF'),9,'0')
 or financeiro_interno.valor_xml(x,n||'/n:ide/n:tpAmb') is distinct from '2' or financeiro_interno.valor_xml(x,p||'/n:tpAmb') is distinct from '2'
 or proto is null or proto !~ '^[0-9]{15}$' or st is null or st not in ('100','150') or val is null or val !~ '^[0-9]+(\.[0-9]{1,2})?$' then raise exception 'XML não corresponde ao ambiente de teste, emissor, modelo ou retorno esperado';end if;
 if val::numeric<>s.total_fiscal_informado then raise exception 'Total vNF informado no XML diverge do total revisado da solicitação';end if;
 for i in reverse 43..1 loop soma:=soma+(ascii(substr(k,i,1))-48)*peso;peso:=case when peso=9 then 2 else peso+1 end;end loop;
 dv:=11-(soma%11);if dv>=10 then dv:=0;end if;
 if right(k,1)<>dv::text then raise exception 'Dígito verificador da chave inválido';end if;
 update public.erp_solicitacoes_homologacao set status='Autorização de teste informada',chave_teste=k,protocolo_teste=proto,atualizado_em=clock_timestamp() where id=s.id;
 insert into public.erp_homologacao_historico(solicitacao_id,status,referencia,codigo_informado,xml_teste,criado_por) values(s.id,'Autorização de teste informada',trim(p_referencia),st,p_xml,auth.uid());
end $$;
revoke all on function public.erp_registrar_xml_homologacao(uuid,text,text) from public,anon,authenticated;
grant execute on function public.erp_registrar_xml_homologacao(uuid,text,text) to authenticated;
