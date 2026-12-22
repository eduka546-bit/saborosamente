\set ON_ERROR_STOP on
-- Isolated CI fixture, never execute against a real database.
create role anon nologin;
create role authenticated nologin;
create schema auth;
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.user_id',true),'')::uuid $$;
grant usage on schema auth to authenticated,anon;
create type public.app_role as enum ('admin');
create function public.has_role(uuid,public.app_role) returns boolean language sql stable as $$ select $1='11111111-1111-1111-1111-111111111111'::uuid $$;
create table public.pedidos(id uuid primary key,status text,valor_total numeric,total numeric,metodo_pagamento text,created_at timestamptz);
grant select,update on public.pedidos to authenticated;
\ir ../migrations/20261221160000_financeiro_gestao_real.sql
\ir ../migrations/20261221180000_erp_recebiveis_conciliacao.sql
insert into public.pedidos values('11111111-2222-3333-4444-555555555555','entregue',100,100,'Cartão Crédito','2026-01-01 12:00:00+00');
set role authenticated;
select set_config('test.user_id','11111111-1111-1111-1111-111111111111',false);
insert into public.financeiro_contas(id,nome,tipo,saldo_inicial,data_saldo) values('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','Teste','Banco',0,'2026-01-01');
do $$
declare r uuid; mov uuid; fee uuid; line uuid; res jsonb; expected_error boolean;
begin
 if public.erp_gerar_recebiveis_venda('11111111-2222-3333-4444-555555555555','[{"valor":50,"vencimento":"2026-01-02"},{"valor":50,"vencimento":"2026-01-03"}]'::jsonb)<>2 then raise exception 'Quantidade inválida'; end if;
 select id,movimento_id into r,mov from public.erp_recebiveis_vendas where parcela=1;
 if (select status from public.financeiro_movimentos where id=mov)<>'Pendente' then raise exception 'Recebível deveria ser pendente'; end if;
 expected_error:=false;
 begin perform public.erp_gerar_recebiveis_venda('11111111-2222-3333-4444-555555555555','[{"valor":100,"vencimento":"2026-01-02"}]'::jsonb); exception when others then expected_error:=true; end;
 if not expected_error then raise exception 'Permitiu duplicidade'; end if;
 perform public.erp_liquidar_recebivel(r,'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','2026-01-02',2);
 select taxa_movimento_id into fee from public.erp_recebiveis_vendas where id=r;
 if fee is null then raise exception 'Taxa não foi criada'; end if;
 if (select valor from public.financeiro_movimentos where id=fee)<>2 then raise exception 'Taxa incorreta'; end if;
 res:=public.erp_importar_extrato('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','CSV','[{"referencia":"a","data":"2026-01-02","descricao":"Repasse","valor":48}]'::jsonb);
 if (res->>'importados')::int<>1 then raise exception 'Importação incorreta'; end if;
 res:=public.erp_importar_extrato('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','CSV','[{"referencia":"a","data":"2026-01-02","descricao":"Repasse","valor":48}]'::jsonb);
 if (res->>'duplicados')::int<>1 then raise exception 'Importação não idempotente'; end if;
 select id into line from public.erp_extrato_bancario where referencia_externa='a';
 expected_error:=false;
 begin perform public.erp_conciliar_extrato(line,array[mov]); exception when others then expected_error:=true; end;
 if not expected_error then raise exception 'Conciliação de valores diferentes indevida'; end if;
 perform public.erp_conciliar_extrato(line,array[mov,fee]);
 if (select count(*) from public.erp_conciliacoes where ativo and extrato_id=line)<>2 then raise exception 'Conciliação incompleta'; end if;
 expected_error:=false;
 begin update public.financeiro_movimentos set liquidacao='2026-01-03' where id=mov; exception when others then expected_error:=true; end;
 if not expected_error then raise exception 'Movimento conciliado editável'; end if;
 if public.erp_desfazer_conciliacao(line,'Teste de revisão')<>2 then raise exception 'Desfazer incorreto'; end if;
 if exists(select 1 from public.erp_conciliacoes where ativo and extrato_id=line) then raise exception 'Conciliação permaneceu ativa'; end if;
end $$;
select set_config('test.user_id','22222222-2222-2222-2222-222222222222',false);
do $$begin if exists(select 1 from public.erp_recebiveis_vendas) or exists(select 1 from public.erp_extrato_bancario) then raise exception 'RLS permitiu leitura ao não admin'; end if; end $$;
reset role;
set role anon;
do $$declare blocked boolean:=false;begin begin perform 1 from public.erp_recebiveis_vendas;exception when insufficient_privilege then blocked:=true;end;if not blocked then raise exception 'anon acessou recebíveis';end if;end $$;
reset role;

-- Costing fixtures: mirror the relevant production schema without real records.
create table public.cozinha_fornecedores(id uuid primary key);
create table public.cozinha_compras(id uuid primary key);
create table public.cozinha_ingredientes(id uuid primary key,nome text,unidade_medida text,ativo boolean);
create table public.cozinha_lotes_producao(id uuid primary key,quantidade_inicial integer,data_fabricacao date);
\ir ../migrations/20261221170000_erp_documentos_fiscais.sql
\ir ../migrations/20261221183000_erp_custos_producao.sql
insert into public.cozinha_ingredientes values('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','Arroz','g',true);
insert into public.cozinha_lotes_producao values
 ('cccccccc-cccc-cccc-cccc-cccccccccccc',10,'2026-01-03'),
 ('dddddddd-dddd-dddd-dddd-dddddddddddd',5,'2026-01-04'),
 ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',5,'2026-01-04');
set role authenticated;
select set_config('test.user_id','11111111-1111-1111-1111-111111111111',false);
insert into public.erp_documentos_fiscais(id,direcao,modelo,numero,serie,chave_acesso,emitente_nome,emitente_documento,data_emissao,valor_total,origem,itens,xml_original)
values('ffffffff-ffff-ffff-ffff-ffffffffffff','Entrada','55','1','1',repeat('1',44),'Fornecedor','12345678000199','2026-01-01',100,'XML','[{"descricao":"Arroz","valorTotal":100}]','<fixture/>');
do $$
declare compra uuid; lote uuid; bloqueado boolean;
begin
 compra:=public.erp_registrar_custo_compra('ffffffff-ffff-ffff-ffff-ffffffffffff',0,'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',10,100,'10 kg conferidos');
 if (select unidade from public.erp_custos_compras where id=compra)<>'kg' then raise exception 'Unidade normalizada incorreta'; end if;
 bloqueado:=false;
 begin perform public.erp_registrar_custo_compra('ffffffff-ffff-ffff-ffff-ffffffffffff',0,'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',10,100,'Duplicado');exception when others then bloqueado:=true;end;
 if not bloqueado then raise exception 'Compra duplicada permitida';end if;
 lote:=public.erp_registrar_custo_lote('cccccccc-cccc-cccc-cccc-cccccccccccc',jsonb_build_array(jsonb_build_object('compra_id',compra,'quantidade',6)),10,5,'Consumo de 6 kg, embalagens e gás');
 if (select materiais+embalagens+outros from public.erp_custos_lotes where id=lote)<>75 then raise exception 'Custo total incorreto';end if;
 bloqueado:=false;
 begin perform public.erp_registrar_custo_lote('dddddddd-dddd-dddd-dddd-dddddddddddd',jsonb_build_array(jsonb_build_object('compra_id',compra,'quantidade',5)),0,0,'Excesso');exception when others then bloqueado:=true;end;
 if not bloqueado then raise exception 'Consumo excedente permitido';end if;
 perform public.erp_registrar_custo_lote('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee',jsonb_build_array(jsonb_build_object('compra_id',compra,'quantidade',4)),0,0,'Consumo restante');
 if (select sum(custo) from public.erp_custos_lote_itens where compra_custo_id=compra)<>100 then raise exception 'Alocação não preservou custo de aquisição';end if;
end $$;
select set_config('test.user_id','22222222-2222-2222-2222-222222222222',false);
do $$declare bloqueado boolean:=false;begin
 if exists(select 1 from public.erp_custos_compras) then raise exception 'RLS permitiu leitura dos custos';end if;
 begin perform public.erp_registrar_custo_compra('ffffffff-ffff-ffff-ffff-ffffffffffff',0,'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',10,100,'Tentativa');exception when others then bloqueado:=true;end;
 if not bloqueado then raise exception 'Não admin registrou custo';end if;
end $$;
reset role;

-- Physical receiving and CMV tests, separate from production data.
create table public.cozinha_estoque(id uuid primary key,ingrediente_id uuid unique,unidade text,quantidade_atual numeric,updated_at timestamptz,updated_by uuid);
create table public.cozinha_movimentacoes_ingredientes(id uuid primary key default gen_random_uuid(),ingrediente_id uuid,tipo text check(tipo in ('consumo_producao','estorno_producao','ajuste')),quantidade numeric,observacao text,criado_por uuid);
alter table public.cozinha_lotes_producao add column produto_id uuid;
update public.cozinha_lotes_producao set produto_id='12345678-1234-1234-1234-123456789012';
create table public.pedido_itens(id uuid primary key,pedido_id uuid,produto_id uuid,quantidade integer);
insert into public.cozinha_estoque values('12121212-1212-1212-1212-121212121212','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','g',2000,now(),null);
insert into public.pedidos values('abababab-abab-abab-abab-abababababab','entregue',100,100,'Pix','2026-01-05 12:00:00+00');
insert into public.pedido_itens values('cdcdcdcd-cdcd-cdcd-cdcd-cdcdcdcdcdcd','abababab-abab-abab-abab-abababababab','12345678-1234-1234-1234-123456789012',3);
\ir ../migrations/20261221190000_erp_estoque_cmv.sql
set role authenticated;
select set_config('test.user_id','11111111-1111-1111-1111-111111111111',false);
insert into public.erp_documentos_fiscais(id,direcao,modelo,numero,serie,chave_acesso,emitente_nome,emitente_documento,data_emissao,valor_total,origem,itens,xml_original)
values('13131313-1313-1313-1313-131313131313','Entrada','55','2','1',repeat('2',44),'Fornecedor','12345678000199','2026-01-01',80,'XML','[{"descricao":"Arroz","valorTotal":80}]','<fixture/>');
do $$
declare compra uuid; entrada_id uuid; c uuid; cv uuid; bloqueado boolean;
begin
 compra:=public.erp_registrar_custo_compra('13131313-1313-1313-1313-131313131313',0,'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',8,80,'8 kg conferidos');
 entrada_id:=public.erp_receber_estoque(compra,2000,20,'Contagem de 2 kg a R$ 10/kg');
 if (select posterior from public.erp_entradas_estoque where id=entrada_id)<>10000 or (select custo_medio from public.erp_entradas_estoque where id=entrada_id)<>10 then raise exception 'Conversão ou custo médio incorreto';end if;
 bloqueado:=false;
 begin perform public.erp_receber_estoque(compra,10000,100,'Duplicado');exception when others then bloqueado:=true;end;
 if not bloqueado then raise exception 'Duplicação de entrada';end if;
 perform public.erp_estornar_entrada(entrada_id,'Entrada lançada incorretamente');
 if (select estorno_id from public.erp_entradas_estoque where id=entrada_id) is null then raise exception 'Estorno não preservou histórico';end if;
 perform public.erp_receber_estoque(compra,2000,20,'Nova contagem conferida');
 select id into c from public.erp_custos_lotes where lote_id='cccccccc-cccc-cccc-cccc-cccccccccccc';
 cv:=public.erp_vincular_cmv('cdcdcdcd-cdcd-cdcd-cdcd-cdcdcdcdcdcd',c,3,'Lote e gramatura confirmados');
 if (select custo_materiais_embalagem from public.erp_cmv_vendas where id=cv)<>21 or (select outros_custos_diretos from public.erp_cmv_vendas where id=cv)<>1.50 then raise exception 'CMV incorreto';end if;
 bloqueado:=false;
 begin perform public.erp_vincular_cmv('cdcdcdcd-cdcd-cdcd-cdcd-cdcdcdcdcdcd',c,1,'Excesso');exception when others then bloqueado:=true;end;
 if not bloqueado then raise exception 'CMV excedeu item vendido';end if;
 perform public.erp_estornar_cmv(cv,'Corrigir vínculo');
 if (select estornado_at from public.erp_cmv_vendas where id=cv) is null then raise exception 'Estorno CMV não registrado';end if;
 perform public.erp_vincular_cmv('cdcdcdcd-cdcd-cdcd-cdcd-cdcdcdcdcdcd',c,3,'Lote confirmado novamente');
end $$;
reset role;
do $$begin if (select quantidade_atual from public.cozinha_estoque where id='12121212-1212-1212-1212-121212121212')<>10000 then raise exception 'Saldo físico final incorreto';end if;end $$;
\ir ../migrations/20261221193000_erp_fechamento.sql
set role authenticated;
select set_config('test.user_id','11111111-1111-1111-1111-111111111111',false);
do $$
declare f uuid; mov uuid; cv uuid; bloqueado boolean;
begin
 f:=public.erp_fechar_mes('2026-01-01','Revisão de teste');
 if (select (resumo->>'receitas')::numeric from public.erp_fechamentos where id=f)<>100 then raise exception 'Resumo de receitas incorreto';end if;
 bloqueado:=false;
 begin insert into public.financeiro_movimentos(descricao,tipo,categoria,natureza,centro,valor,competencia,vencimento,status) values('Teste','Despesa','Outros','Variável','Loja',1,'2026-01-01','2026-01-01','Pendente');exception when others then bloqueado:=true;end;
 if not bloqueado then raise exception 'Período fechado aceitou lançamento';end if;
 select movimento_id into mov from public.erp_recebiveis_vendas where parcela=2;
 update public.financeiro_movimentos set status='Liquidado',liquidacao='2026-02-01',conta_id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa' where id=mov;
 if (select status from public.financeiro_movimentos where id=mov)<>'Liquidado' then raise exception 'Liquidação futura não permitida';end if;
 select id into cv from public.erp_cmv_vendas where estornado_at is null;
 bloqueado:=false;
 begin perform public.erp_estornar_cmv(cv,'Teste de fechamento');exception when others then bloqueado:=true;end;
 if not bloqueado then raise exception 'CMV fechado aceitou estorno';end if;
 perform public.erp_reabrir_mes(f,'Correção autorizada');
 perform public.erp_estornar_cmv(cv,'Correção de CMV após reabertura');
 if (select aberto_em from public.erp_fechamentos where id=f) is null then raise exception 'Reabertura sem histórico';end if;
end $$;
reset role;
alter table public.pedidos add column endereco_cidade text, add column origem text;
alter table public.pedido_itens add column preco_unitario numeric, add column nome_item text;
update public.pedidos set endereco_cidade='São Bento do Sul',origem='Site';
update public.pedido_itens set preco_unitario=20,nome_item='Marmita teste';
\ir ../migrations/20261221200000_erp_rateios_patrimonio.sql
set role authenticated;
select set_config('test.user_id','11111111-1111-1111-1111-111111111111',false);
do $$
declare m uuid; r uuid; a uuid; l uuid[]; bloqueado boolean; rel jsonb; cv uuid;
begin
 insert into public.financeiro_movimentos(descricao,tipo,categoria,natureza,centro,valor,competencia,vencimento,status) values('Energia teste','Despesa','Energia elétrica','Fixa','Cozinha',100.01,'2026-01-06','2026-01-10','Pendente') returning id into m;
 select array_agg(id order by id) into l from public.erp_custos_lotes;
 r:=public.erp_ratear_despesa(m,l,'Rateio de 15 unidades');
 if (select sum(valor) from public.erp_rateio_itens where rateio_id=r)<>100.01 then raise exception 'Rateio perdeu centavos';end if;
 bloqueado:=false;
 begin update public.financeiro_movimentos set valor=99 where id=m;exception when others then bloqueado:=true;end;
 if not bloqueado then raise exception 'Despesa rateada foi alterada';end if;
 bloqueado:=false;
 begin perform public.erp_ratear_despesa(m,l,'Duplicidade');exception when others then bloqueado:=true;end;
 if not bloqueado then raise exception 'Rateio duplicado permitido';end if;
 perform public.erp_estornar_rateio(r,'Revisão');
 perform public.erp_ratear_despesa(m,l,'Novo rateio');
 a:=public.erp_cadastrar_ativo('Freezer','FZ-1','Refrigeração','Loja','2026-01-01','2026-01-01',1000,100,60,null,'Aquisição anterior');
 perform public.erp_manutencao_ativo(a,'2026-01-05','Revisão preventiva','2026-06-01',null);
 perform public.erp_baixar_ativo(a,'2026-02-01','Substituição');
 if (select baixa_em from public.erp_ativos where id=a) is null then raise exception 'Baixa não registrada';end if;
 select id into cv from public.erp_custos_lotes where lote_id='cccccccc-cccc-cccc-cccc-cccccccccccc';
 perform public.erp_vincular_cmv('cdcdcdcd-cdcd-cdcd-cdcd-cdcdcdcdcdcd',cv,3,'Lote confirmado para relatório');
 rel:=public.erp_relatorio_rentabilidade('2026-01-01');
 if (rel->>'pedidos')::int<>2 or (rel->'produtos'->0->>'bruto')::numeric<>60 or (rel->'produtos'->0->>'cmv')::numeric<>21 or (rel->'produtos'->0->>'cobertas')::int<>3 then raise exception 'Relatório inconsistente: %',rel;end if;
end $$;
select set_config('test.user_id','22222222-2222-2222-2222-222222222222',false);
do $$declare bloqueado boolean:=false;begin
 if exists(select 1 from public.erp_ativos) or exists(select 1 from public.erp_rateios) then raise exception 'RLS de patrimônio/rateio violada';end if;
 begin perform public.erp_relatorio_rentabilidade('2026-01-01');exception when others then bloqueado:=true;end;
 if not bloqueado then raise exception 'Não admin consultou relatório';end if;
end $$;
reset role;
\ir ../migrations/20261221203000_erp_pessoal.sql
set role authenticated;
select set_config('test.user_id','11111111-1111-1111-1111-111111111111',false);
do $$
declare p uuid; c uuid; m uuid; bloqueado boolean;
begin
 p:=public.erp_cadastrar_pessoa('Pessoa Teste','TESTE-1','Cozinha','Cozinha','2026-01-01');
 c:=public.erp_registrar_custo_pessoal(p,'2026-01-01','Salários',1500,'Folha conferida','Gerar',null,'2026-02-05');
 select movimento_id into m from public.erp_pessoal_custos where id=c;
 if (select valor from public.financeiro_movimentos where id=m)<>1500 then raise exception 'Valor da folha não preservado';end if;
 bloqueado:=false;
 begin perform public.erp_registrar_custo_pessoal(p,'2026-01-01','Salários',1500,'Duplicado','Gerar',null,'2026-02-05');exception when others then bloqueado:=true;end;
 if not bloqueado then raise exception 'Rubrica duplicada';end if;
 bloqueado:=false;
 begin perform public.erp_registrar_custo_pessoal(p,'2026-01-01','Provisão férias',125,'Provisão','Gerar',null,'2026-02-05');exception when others then bloqueado:=true;end;
 if not bloqueado then raise exception 'Provisão gerou pagamento';end if;
 perform public.erp_registrar_custo_pessoal(p,'2026-01-01','Provisão férias',125,'Provisão','Sem vínculo',null,null);
 bloqueado:=false;
 begin perform public.erp_estornar_custo_pessoal(c,'Tentativa sem cancelar');exception when others then bloqueado:=true;end;
 if not bloqueado then raise exception 'Estorno sem revisão financeira permitido';end if;
 update public.financeiro_movimentos set status='Cancelado' where id=m;
 perform public.erp_estornar_custo_pessoal(c,'Correção autorizada');
 perform public.erp_desligar_pessoa(p,'2026-02-01','Inativação interna');
end $$;
select set_config('test.user_id','22222222-2222-2222-2222-222222222222',false);
do $$begin if exists(select 1 from public.erp_pessoal) or exists(select 1 from public.erp_pessoal_custos) then raise exception 'RLS de pessoal violada';end if;end $$;
reset role;
\ir ../migrations/20261221210000_erp_orcamentos.sql
set role authenticated;
select set_config('test.user_id','11111111-1111-1111-1111-111111111111',false);
do $$declare a uuid; b uuid; f uuid; bloqueado boolean;begin
 a:=public.erp_salvar_orcamento('2026-01-01','Despesa','Energia elétrica','Cozinha',100,'Planejamento');
 b:=public.erp_salvar_orcamento('2026-01-01','Despesa','Energia elétrica','Cozinha',120,'Revisão');
 if a<>b or (select meta from public.erp_orcamentos where id=a)<>120 then raise exception 'Revisão de orçamento incorreta';end if;
 f:=public.erp_fechar_mes('2026-01-01','Fechamento após revisão');
 bloqueado:=false;
 begin perform public.erp_salvar_orcamento('2026-01-01','Despesa','Energia elétrica','Cozinha',130,'Tentativa retroativa');exception when others then bloqueado:=true;end;
 if not bloqueado then raise exception 'Meta de mês fechado alterada';end if;
 perform public.erp_reabrir_mes(f,'Fim do teste');
end $$;
reset role;
-- Assisted CMV only for documented transferred quantities and explicit weights.
alter table public.pedido_itens add column observacao text;
alter table public.cozinha_lotes_producao add column tamanho text,add column lote_codigo text,add column data_validade date;
update public.cozinha_lotes_producao set tamanho='300',lote_codigo='LOTE-TESTE',data_validade='2026-03-01';
create table public.cozinha_transferencias_estoque(id uuid primary key,produto_id uuid,tamanho text,created_at timestamptz);
create table public.cozinha_transferencia_lotes(transferencia_id uuid,lote_id uuid,quantidade integer);
insert into public.pedidos(id,status,valor_total,total,metodo_pagamento,created_at) values('aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee','entregue',60,60,'Pix','2026-01-06 12:00:00+00');
insert into public.pedido_itens(id,pedido_id,produto_id,quantidade,preco_unitario,nome_item,observacao) values('aaaaaaaa-bbbb-cccc-dddd-ffffffffffff','aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee','12345678-1234-1234-1234-123456789012',3,20,'Marmita teste','Peso: 300g');
\ir ../migrations/20261221213000_erp_cmv_assistido.sql
set role authenticated;
select set_config('test.user_id','11111111-1111-1111-1111-111111111111',false);
do $$declare p jsonb;begin
 p:=public.erp_previa_cmv_assistido('aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');
 if jsonb_array_length(p->'alocacoes')<>0 or jsonb_array_length(p->'pendencias')<>1 then raise exception 'Sem transferência ainda sugeriu custo';end if;
end $$;
reset role;
insert into public.cozinha_transferencias_estoque values('aaaaaaaa-aaaa-bbbb-bbbb-cccccccccccc','12345678-1234-1234-1234-123456789012','300','2026-01-04 10:00:00+00');
insert into public.cozinha_transferencia_lotes values('aaaaaaaa-aaaa-bbbb-bbbb-cccccccccccc','cccccccc-cccc-cccc-cccc-cccccccccccc',5);
set role authenticated;
select set_config('test.user_id','11111111-1111-1111-1111-111111111111',false);
do $$declare p jsonb; n integer; bloqueado boolean;begin
 p:=public.erp_previa_cmv_assistido('aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');
 -- Three units from this lot were previously linked, leaving only two transferred.
 if (p->'alocacoes'->0->>'quantidade')::int<>2 or (p->'pendencias'->0->>'restante')::int<>1 then raise exception 'Saldo de transferência incorreto: %',p;end if;
 n:=public.erp_confirmar_cmv_assistido('aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',p,'Conferência de lote');
 if n<>2 then raise exception 'Confirmação incorreta';end if;
 bloqueado:=false;
 begin perform public.erp_confirmar_cmv_assistido('aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee',p,'Proposta anterior');exception when others then bloqueado:=true;end;
 if not bloqueado then raise exception 'Proposta desatualizada foi aceita';end if;
end $$;
reset role;
-- Scoped consultation: non-admin with eligible role and explicit grant, no raw ERP access.
create table auth.users(id uuid primary key,email text);
create table public.user_roles(user_id uuid,role public.app_role);
alter type public.app_role add value if not exists 'cozinha';
alter type public.app_role add value if not exists 'custos';
insert into auth.users values('22222222-2222-2222-2222-222222222222','fixture@example.invalid'),('33333333-3333-3333-3333-333333333333','customer@example.invalid');
insert into public.user_roles values('22222222-2222-2222-2222-222222222222','cozinha');
alter table public.cozinha_estoque add column ingrediente text;
update public.cozinha_estoque set ingrediente='Arroz';
\ir ../migrations/20261221220000_erp_consultas_permissoes.sql
set role authenticated;
select set_config('test.user_id','11111111-1111-1111-1111-111111111111',false);
do $$declare b boolean:=false;begin
 perform public.erp_definir_permissao_consulta('22222222-2222-2222-2222-222222222222','Estoque',true,'Consulta autorizada');
 begin perform public.erp_definir_permissao_consulta('33333333-3333-3333-3333-333333333333','Vendas',true,'Cliente');exception when others then b:=true;end;
 if not b then raise exception 'Cliente sem função recebeu acesso';end if;
end $$;
select set_config('test.user_id','22222222-2222-2222-2222-222222222222',false);
do $$declare b boolean:=false;begin
 if public.erp_minhas_consultas()<>array['Estoque'] then raise exception 'Escopo incorreto';end if;
 if (public.erp_consulta_resumo('Estoque','2026-01-01')->>'ingredientes')::int<>1 then raise exception 'Consulta incorreta';end if;
 begin perform public.erp_consulta_resumo('Vendas','2026-01-01');exception when others then b:=true;end;
 if not b then raise exception 'Acesso não autorizado';end if;
 if exists(select 1 from public.erp_permissoes_consulta) then raise exception 'RLS de permissões violada';end if;
end $$;
select set_config('test.user_id','11111111-1111-1111-1111-111111111111',false);
select public.erp_definir_permissao_consulta('22222222-2222-2222-2222-222222222222','Estoque',false,'Revogação');
select set_config('test.user_id','22222222-2222-2222-2222-222222222222',false);
do $$begin if cardinality(public.erp_minhas_consultas())<>0 then raise exception 'Revogação não aplicada';end if;end $$;
reset role;
\ir ../migrations/20261222100000_erp_estornos_recebiveis.sql
insert into public.pedidos(id,status,valor_total,total,metodo_pagamento,created_at) values('14141414-1414-1414-1414-141414141414','entregue',40,40,'Pix','2026-01-06 12:00:00+00');
set role authenticated;
select set_config('test.user_id','11111111-1111-1111-1111-111111111111',false);
do $$declare r uuid; e uuid; p uuid; m uuid; b boolean;begin
 select id into r from public.erp_recebiveis_vendas where pedido_id='11111111-2222-3333-4444-555555555555' and parcela=1;
 e:=public.erp_registrar_estorno_recebivel(r,'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','2026-02-05',20,.50,'REF-1','Comprovante de devolução');
 select movimento_id into m from public.erp_estornos_recebiveis where id=e;
 if (select valor from public.financeiro_movimentos where id=m)<>20 or (select taxa_devolvida from public.erp_estornos_recebiveis where id=e)<>.50 then raise exception 'Estorno incorreto';end if;
 b:=false;
 begin perform public.erp_registrar_estorno_recebivel(r,'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','2026-02-05',31,0,'REF-2','Excesso');exception when others then b:=true;end;
 if not b then raise exception 'Estorno acima do bruto';end if;
 b:=false;
 begin perform public.erp_registrar_estorno_recebivel(r,'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','2026-02-05',1,0,'ref-1','Duplicado');exception when others then b:=true;end;
 if not b then raise exception 'Referência duplicada';end if;
 b:=false;
 begin update public.financeiro_movimentos set valor=21 where id=m;exception when others then b:=true;end;
 if not b then raise exception 'Estorno foi alterado';end if;
 perform public.erp_gerar_recebiveis_venda('14141414-1414-1414-1414-141414141414','[{"valor":40,"vencimento":"2026-01-10"}]'::jsonb);
 select id,movimento_id into p,m from public.erp_recebiveis_vendas where pedido_id='14141414-1414-1414-1414-141414141414';
 perform public.erp_cancelar_recebivel_pendente(p,'CANCEL-1','Pedido não recebido');
 if (select status from public.financeiro_movimentos where id=m)<>'Cancelado' then raise exception 'Cancelamento não gravado';end if;
end $$;
reset role;
alter table public.cozinha_lotes_producao add column quantidade_disponivel integer;
update public.cozinha_lotes_producao set quantidade_disponivel=quantidade_inicial;
\ir ../migrations/20261222103000_erp_inventario.sql
set role authenticated;
select set_config('test.user_id','11111111-1111-1111-1111-111111111111',false);
do $$declare p jsonb; r uuid; b boolean;begin
 p:=public.erp_previa_inventario('Insumos cozinha');
 if jsonb_array_length(p)<>1 or (p->0->>'quantidade')::numeric<>10000 then raise exception 'Prévia de inventário incorreta';end if;
 r:=public.erp_registrar_inventario('Insumos cozinha','[{"id":"12121212-1212-1212-1212-121212121212","quantidade_sistema":10000,"contagem":9000,"custo":10,"referencia":"Contagem conferida"}]'::jsonb,'Contagem teste');
 if (select valor_confirmado from public.erp_inventarios where id=r)<>90 then raise exception 'Conversão de valor incorreta';end if;
 b:=false;
 begin perform public.erp_registrar_inventario('Insumos cozinha','[{"id":"12121212-1212-1212-1212-121212121212","quantidade_sistema":10000,"contagem":9000,"custo":10,"referencia":"Duplicado"}]'::jsonb,'Duplicado');exception when others then b:=true;end;
 if not b then raise exception 'Inventário duplicado';end if;
 perform public.erp_estornar_inventario(r,'Contagem revisada');
 b:=false;
 begin perform public.erp_registrar_inventario('Insumos cozinha','[{"id":"12121212-1212-1212-1212-121212121212","quantidade_sistema":9999,"contagem":9000,"custo":10,"referencia":"Saldo alterado"}]'::jsonb,'Saldo desatualizado');exception when others then b:=true;end;
 if not b then raise exception 'Inventário aceitou saldo desatualizado';end if;
 r:=public.erp_registrar_inventario('Insumos cozinha','[{"id":"12121212-1212-1212-1212-121212121212","quantidade_sistema":10000,"contagem":9000,"custo":null,"referencia":"Sem custo confirmado"}]'::jsonb,'Contagem parcial');
 if (select itens_sem_custo from public.erp_inventarios where id=r)<>1 then raise exception 'Cobertura de custo incorreta';end if;
end $$;
reset role;
do $$begin if (select quantidade_atual from public.cozinha_estoque where id='12121212-1212-1212-1212-121212121212')<>10000 then raise exception 'Inventário mudou estoque';end if;end $$;

-- Store SKU snapshots: variants have distinct identifiers and combo offers never duplicate physical stock.
create table public.produtos(id uuid primary key,nome text,tipo_produto text,ativo boolean,controle_estoque boolean,estoque_200g integer,estoque_300g integer,estoque_400g integer);
insert into public.produtos values
 ('12345678-1234-1234-1234-123456789012','Marmita teste','marmita',true,true,2,4,0),
 ('22222222-3333-4444-5555-666666666666','Bebida teste','bebida',true,true,3,0,0),
 ('33333333-4444-5555-6666-777777777777','Complemento teste','complemento',true,true,2,0,0),
 ('44444444-5555-6666-7777-888888888888','Sopa teste','sopa',true,true,0,0,1),
 ('55555555-6666-7777-8888-999999999999','Combo teste','combo',true,true,99,99,99);
\ir ../migrations/20261222110000_erp_inventario_loja.sql
set role authenticated;
select set_config('test.user_id','11111111-1111-1111-1111-111111111111',false);
do $$declare p jsonb; a jsonb; b jsonb; r uuid; blocked boolean;begin
 p:=public.erp_previa_inventario('Loja');
 if jsonb_array_length(p)<>6 or (select count(distinct x->>'id') from jsonb_array_elements(p) x)<>6 then raise exception 'Cobertura ou IDs dos tamanhos incorretos';end if;
 select x into a from jsonb_array_elements(p) x where x->>'descricao'='Marmita teste · 300g';
 select x into b from jsonb_array_elements(p) x where x->>'descricao'='Bebida teste · unidade';
 if a->>'custo_ref' is null or b->>'custo_ref' is not null then raise exception 'Referência histórica inválida';end if;
 blocked:=false;
 begin perform public.erp_registrar_inventario('Loja',jsonb_build_array(jsonb_build_object('id',a->>'id','quantidade_sistema',3,'contagem',4,'custo',8,'referencia','Contagem antiga')),'Contagem teste');exception when others then blocked:=true;end;
 if not blocked then raise exception 'Inventário aceitou saldo desatualizado';end if;
 blocked:=false;
 begin perform public.erp_registrar_inventario('Loja',jsonb_build_array(jsonb_build_object('id',a->>'id','quantidade_sistema',4,'contagem',4.5,'custo',8,'referencia','Contagem fracionada')),'Contagem teste');exception when others then blocked:=true;end;
 if not blocked then raise exception 'Inventário aceitou fração de unidade';end if;
 blocked:=false;
 begin perform public.erp_registrar_inventario('Loja',jsonb_build_array(jsonb_build_object('id',a->>'id','quantidade_sistema',4,'contagem',4,'custo','NaN','referencia','Custo inválido')),'Contagem teste');exception when others then blocked:=true;end;
 if not blocked then raise exception 'Inventário aceitou custo não finito';end if;
 r:=public.erp_registrar_inventario('Loja',jsonb_build_array(jsonb_build_object('id',a->>'id','quantidade_sistema',4,'contagem',3,'custo',8,'referencia','Custo conferido'),jsonb_build_object('id',b->>'id','quantidade_sistema',3,'contagem',3,'custo',null,'referencia','Custo pendente')),'Contagem teste');
 if not exists(select 1 from public.erp_inventarios where id=r and registros_escopo=6 and registros_contados=2 and valor_confirmado=24 and itens_sem_custo=1) then raise exception 'Total de inventário da loja incorreto';end if;
 if not exists(select 1 from public.erp_inventario_itens where inventario_id=r and produto_id='12345678-1234-1234-1234-123456789012' and variante='estoque_300g' and quantidade_contada=3) then raise exception 'Rastreabilidade do SKU ausente';end if;
end $$;
select set_config('test.user_id','22222222-2222-2222-2222-222222222222',false);
do $$declare blocked boolean:=false;begin
 begin perform public.erp_previa_inventario('Loja');exception when others then blocked:=true;end;
 if not blocked then raise exception 'Não administrador consultou inventário';end if;
end $$;
reset role;
do $$begin if (select estoque_300g from public.produtos where id='12345678-1234-1234-1234-123456789012')<>4 then raise exception 'Inventário alterou estoque da loja';end if;end $$;

\ir ../migrations/20261222113000_erp_ajustes_inventario.sql
set role authenticated;
select set_config('test.user_id','11111111-1111-1111-1111-111111111111',false);
do $$declare r uuid; b boolean:=false;begin
 select id into r from public.erp_inventarios where escopo='Insumos cozinha' and estornado_em is null;
 begin perform public.erp_aplicar_ajuste_inventario(r,'Inventário anterior');exception when others then b:=true;end;
 if not b then raise exception 'Permitiu aplicar fotografia sem versão';end if;
 perform public.erp_estornar_inventario(r,'Refazer contagem com versão');
 perform public.erp_registrar_inventario('Insumos cozinha','[{"id":"12121212-1212-1212-1212-121212121212","quantidade_sistema":10000,"contagem":9900,"custo":null,"referencia":"Conferência física"}]'::jsonb,'Contagem teste');
end $$;
reset role;
-- Simulate subsequent operational change, even if the ending quantity is the same.
update public.cozinha_estoque set updated_at=clock_timestamp() where id='12121212-1212-1212-1212-121212121212';
set role authenticated;
do $$declare r uuid; b boolean:=false; a uuid;begin
 select id into r from public.erp_inventarios where escopo='Insumos cozinha' and estornado_em is null;
 begin perform public.erp_aplicar_ajuste_inventario(r,'Contagem desatualizada');exception when others then b:=true;end;
 if not b then raise exception 'Aplicação permitida após mudança de versão';end if;
 perform public.erp_estornar_inventario(r,'Refazer contagem após movimento');
 r:=public.erp_registrar_inventario('Insumos cozinha','[{"id":"12121212-1212-1212-1212-121212121212","quantidade_sistema":10000,"contagem":9900,"custo":10,"referencia":"Contagem física hoje"}]'::jsonb,'Contagem revisada');
 a:=public.erp_aplicar_ajuste_inventario(r,'Divergência física conferida');
 if not exists(select 1 from public.erp_ajustes_inventario_itens where ajuste_id=a and anterior=10000 and posterior=9900 and diferenca=-100) then raise exception 'Ajuste não auditado';end if;
 if not exists(select 1 from public.erp_inventarios where id=r and aplicado_em is not null) then raise exception 'Inventário não marcado';end if;
 b:=false;
 begin perform public.erp_aplicar_ajuste_inventario(r,'Duplicado');exception when others then b:=true;end;
 if not b then raise exception 'Aplicação duplicada permitida';end if;
 b:=false;
 begin perform public.erp_estornar_inventario(r,'Estorno indevido');exception when others then b:=true;end;
 if not b then raise exception 'Inventário aplicado estornado';end if;
 r:=public.erp_registrar_inventario('Insumos cozinha','[{"id":"12121212-1212-1212-1212-121212121212","quantidade_sistema":9900,"contagem":9950,"custo":null,"referencia":"Nova contagem"}]'::jsonb,'Correção por nova contagem');
 perform public.erp_aplicar_ajuste_inventario(r,'Correção física conferida');
end $$;
select set_config('test.user_id','22222222-2222-2222-2222-222222222222',false);
do $$declare b boolean:=false;begin
 if exists(select 1 from public.erp_ajustes_inventario) then raise exception 'RLS do ajuste falhou';end if;
 begin perform public.erp_aplicar_ajuste_inventario('12121212-1212-1212-1212-121212121212','Sem autorização');exception when others then b:=true;end;
 if not b then raise exception 'Não admin aplicou ajuste';end if;
end $$;
reset role;
do $$begin
 if (select quantidade_atual from public.cozinha_estoque where id='12121212-1212-1212-1212-121212121212')<>9950 then raise exception 'Saldo final incorreto';end if;
 if (select count(*) from public.erp_ajustes_inventario_itens)<>2 then raise exception 'Número de ajustes incorreto';end if;
 if (select sum(m.quantidade) from public.cozinha_movimentacoes_ingredientes m join public.erp_ajustes_inventario_itens a on a.movimento_id=m.id)<>-50 then raise exception 'Movimentações não rastreiam a divergência';end if;
end $$;

\ir ../migrations/20261222120000_erp_repasses_adquirentes.sql
insert into public.pedidos(id,status,valor_total,total,metodo_pagamento,created_at) values
 ('16161616-1111-2222-3333-444444444444','entregue',60,60,'Cartão Crédito',now()),
 ('17171717-1111-2222-3333-444444444444','entregue',40,40,'Cartão Débito',now());
set role authenticated;
select set_config('test.user_id','11111111-1111-1111-1111-111111111111',false);
do $$declare a uuid; b uuid; ma uuid; mb uuid; e uuid; rep uuid; dt date:=(now() at time zone 'America/Sao_Paulo')::date; bloqueado boolean; p jsonb;begin
 perform public.erp_gerar_recebiveis_venda('16161616-1111-2222-3333-444444444444',jsonb_build_array(jsonb_build_object('valor',60,'vencimento',dt)));
 perform public.erp_gerar_recebiveis_venda('17171717-1111-2222-3333-444444444444',jsonb_build_array(jsonb_build_object('valor',40,'vencimento',dt)));
 select id,movimento_id into a,ma from public.erp_recebiveis_vendas where pedido_id='16161616-1111-2222-3333-444444444444';
 select id,movimento_id into b,mb from public.erp_recebiveis_vendas where pedido_id='17171717-1111-2222-3333-444444444444';
 perform public.erp_importar_extrato('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','CSV',jsonb_build_array(jsonb_build_object('referencia','REP-EXTRATO-1','data',dt,'descricao','Repasse agrupado','valor',93)));
 select id into e from public.erp_extrato_bancario where referencia_externa='REP-EXTRATO-1';
 p:=jsonb_build_array(jsonb_build_object('recebivel_id',a,'taxa',6),jsonb_build_object('recebivel_id',b,'taxa',0));
 bloqueado:=false;begin perform public.erp_liquidar_repasse_adquirente(e,'Operadora teste','REP-1','Comprovante teste',p);exception when others then bloqueado:=true;end;
 if not bloqueado or (select status from public.financeiro_movimentos where id=ma)<>'Pendente' then raise exception 'Repasse divergente liquidado';end if;
 bloqueado:=false;begin perform public.erp_liquidar_repasse_adquirente(e,'Operadora teste','REP-1','Comprovante teste',jsonb_build_array(jsonb_build_object('recebivel_id',a,'taxa',7),jsonb_build_object('recebivel_id',a,'taxa',0)));exception when others then bloqueado:=true;end;
 if not bloqueado then raise exception 'Seleção duplicada aceita';end if;
 p:=jsonb_build_array(jsonb_build_object('recebivel_id',a,'taxa',7),jsonb_build_object('recebivel_id',b,'taxa',0));
 rep:=public.erp_liquidar_repasse_adquirente(e,'Operadora teste','REP-1','Comprovante teste',p);
 if not exists(select 1 from public.erp_repasses_adquirentes where id=rep and bruto=100 and taxas=7 and liquido=93) then raise exception 'Totais do repasse incorretos';end if;
 if (select count(*) from public.erp_repasse_itens where repasse_id=rep)<>2 or (select count(*) from public.erp_conciliacoes where extrato_id=e and ativo)<>3 then raise exception 'Repasse não vinculado integralmente';end if;
 if (select count(*) from public.financeiro_movimentos where id in(ma,mb) and status='Liquidado')<>2 then raise exception 'Liquidação incompleta';end if;
 bloqueado:=false;begin perform public.erp_liquidar_repasse_adquirente(e,'Operadora teste','REP-1','Comprovante teste',p);exception when others then bloqueado:=true;end;
 if not bloqueado then raise exception 'Duplicidade de repasse aceita';end if;
 perform public.erp_desfazer_conciliacao(e,'Revisão de vínculo');
 bloqueado:=false;begin update public.financeiro_movimentos set status='Pendente',liquidacao=null where id=mb;exception when others then bloqueado:=true;end;
 if not bloqueado then raise exception 'Recebível com taxa zero editado após desfazer';end if;
 bloqueado:=false;begin update public.erp_recebiveis_vendas set taxa_movimento_id=null where id=a;exception when others then bloqueado:=true;end;
 if not bloqueado then raise exception 'Vínculo de taxa alterado';end if;
 if (select status from public.financeiro_movimentos where id=ma)<>'Liquidado' then raise exception 'Desfazer conciliação desfez liquidação';end if;
end $$;
select set_config('test.user_id','22222222-2222-2222-2222-222222222222',false);
do $$declare b boolean:=false;begin
 if exists(select 1 from public.erp_repasses_adquirentes) or exists(select 1 from public.erp_repasse_itens) then raise exception 'Dados de repasse expostos';end if;
 begin perform public.erp_liquidar_repasse_adquirente(null,'Operadora','REF','Comprovante','[]'::jsonb);exception when others then b:=true;end;
 if not b then raise exception 'Não admin executou repasse';end if;
end $$;
reset role;

\ir ../migrations/20261221174000_erp_cadastro_fiscal.sql
\ir ../migrations/20261222123000_erp_integracoes_adquirentes.sql
select set_config('test.user_id','11111111-1111-1111-1111-111111111111',false);
insert into public.erp_emitentes(id,cnpj,razao_social,data_abertura,uf,municipio) values
 ('18181818-1111-2222-3333-444444444444','11111111000111','Empresa teste A','2025-01-01','SC','Teste'),
 ('19191919-1111-2222-3333-444444444444','22222222000122','Empresa teste B','2025-01-01','SC','Teste');
set role authenticated;
select set_config('test.user_id','11111111-1111-1111-1111-111111111111',false);
do $$declare pa uuid; st uuid; rec uuid; v uuid; ev jsonb; res jsonb; blocked boolean; dt date:=(now() at time zone 'America/Sao_Paulo')::date;begin
 pa:=public.erp_cadastrar_adquirente('18181818-1111-2222-3333-444444444444','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','PagBank','USER EDI','000123','','Titularidade conferida');
 st:=public.erp_cadastrar_adquirente('19191919-1111-2222-3333-444444444444',null,'Stone','PaymentProfileId','pp_teste','POS','Titularidade conferida');
 blocked:=false;begin perform public.erp_cadastrar_adquirente('19191919-1111-2222-3333-444444444444',null,'PagBank','USER EDI','000123','','Duplicado');exception when others then blocked:=true;end;
 if not blocked then raise exception 'Estabelecimento duplicado entre CNPJs';end if;
 perform public.erp_status_adquirente(pa,'Solicitado','Protocolo teste');
 select id into rec from public.erp_recebiveis_vendas where pedido_id='16161616-1111-2222-3333-444444444444';
 v:=public.erp_vincular_adquirente(pa,rec,'000982',1,'Comprovante teste');
 blocked:=false;begin perform public.erp_vincular_adquirente(st,rec,'abc',1,'Duplicado');exception when others then blocked:=true;end;
 if not blocked then raise exception 'Recebível vinculado a dois estabelecimentos';end if;
 ev:=jsonb_build_array(jsonb_build_object('referencia_externa','EV1','tipo','Liquidação','data',dt,'transacao_externa','000982','parcela_externa',1,'bruto',60,'taxas',7,'liquido',53));
 res:=public.erp_importar_eventos_adquirente(pa,ev);
 if (res->>'importados')::int<>1 then raise exception 'Não importou evidência';end if;
 res:=public.erp_importar_eventos_adquirente(pa,ev);
 if (res->>'duplicados')::int<>1 then raise exception 'Importou evento duplicado';end if;
 res:=public.erp_importar_eventos_adquirente(st,ev);
 if (res->>'importados')::int<>1 then raise exception 'Misturou identificadores de titulares distintos';end if;
 blocked:=false;begin perform public.erp_importar_eventos_adquirente(pa,jsonb_build_array(jsonb_build_object('referencia_externa','EV1','tipo','Liquidação','data',dt,'transacao_externa','000982','parcela_externa',1,'bruto',60,'taxas',6,'liquido',54)));exception when others then blocked:=true;end;
 if not blocked then raise exception 'Evento divergente sobrescrito';end if;
 perform public.erp_revogar_vinculo_adquirente(v,'Correção de identidade');
 if not exists(select 1 from public.erp_adquirente_vinculos where id=v and revogado_em is not null) then raise exception 'Revogação não auditada';end if;
end $$;
select set_config('test.user_id','22222222-2222-2222-2222-222222222222',false);
do $$begin if exists(select 1 from public.erp_adquirente_estabelecimentos) or exists(select 1 from public.erp_adquirente_eventos) or exists(select 1 from public.erp_adquirente_vinculos) then raise exception 'Acesso a integração sem autorização';end if;end $$;
reset role;

-- Processed XML review uses synthetic documents, never live tax records.
\ir ../migrations/20261221173000_erp_rascunhos_emissao.sql
\ir ../migrations/20261222130000_erp_conferencia_fiscal.sql
set role authenticated;
select set_config('test.user_id','11111111-1111-1111-1111-111111111111',false);
insert into public.erp_documentos_fiscais(id,direcao,modelo,numero,serie,chave_acesso,emitente_nome,emitente_documento,data_emissao,valor_total,origem,protocolo_informado,xml_original)
values('20202020-1111-2222-3333-444444444444','Saída','65','1','1','42260111111111000111650010000000011000000005','Empresa teste A','11111111000111','2026-01-01',100,'XML','123456789012345',
'<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe42260111111111000111650010000000011000000005"><ide><mod>65</mod><serie>1</serie><nNF>1</nNF><dhEmi>2026-01-01T12:00:00-03:00</dhEmi><tpAmb>1</tpAmb></ide><emit><CNPJ>11111111000111</CNPJ></emit><total><ICMSTot><vNF>100.00</vNF></ICMSTot></total></infNFe></NFe><protNFe><infProt><tpAmb>1</tpAmb><chNFe>42260111111111000111650010000000011000000005</chNFe><nProt>123456789012345</nProt><cStat>100</cStat></infProt></protNFe></nfeProc>');
do $$declare c uuid; b boolean; d uuid:='20202020-1111-2222-3333-444444444444'; e uuid:='18181818-1111-2222-3333-444444444444'; v uuid:='11111111-2222-3333-4444-555555555555';begin
 b:=false;begin perform public.erp_conferir_documento_fiscal(d,'19191919-1111-2222-3333-444444444444',v,'CNPJ errado');exception when others then b:=true;end;
 if not b then raise exception 'CNPJ errado aceito';end if;
 b:=false;begin perform public.erp_conferir_documento_fiscal(d,e,'16161616-1111-2222-3333-444444444444','Total errado');exception when others then b:=true;end;
 if not b then raise exception 'Total errado aceito';end if;
 c:=public.erp_conferir_documento_fiscal(d,e,v,'Fixture XML');
 if not exists(select 1 from public.erp_conferencias_fiscais where id=c and pedido_id=v and status_xml='100') then raise exception 'Conferência não gravada';end if;
 b:=false;begin perform public.erp_conferir_documento_fiscal(d,e,v,'Duplicado');exception when unique_violation then b:=true;end;
 if not b then raise exception 'Conferência duplicada';end if;
 b:=false;begin insert into public.erp_rascunhos_emissao(pedido_id,modelo,dados_venda,itens) values(v,'65','{}','[{}]');exception when others then b:=true;end;
 if not b then raise exception 'Rascunho duplicado com nota externa';end if;
 b:=false;begin perform public.erp_conferir_documento_fiscal('ffffffff-ffff-ffff-ffff-ffffffffffff',e,null,'XML incompleto');exception when others then b:=true;end;
 if not b then raise exception 'XML incompleto aceito';end if;
 perform public.erp_revogar_conferencia_fiscal(c,'Correção interna');
 if not exists(select 1 from public.erp_conferencias_fiscais where id=c and revogado_em is not null) then raise exception 'Revogação sem histórico';end if;
 perform public.erp_conferir_documento_fiscal(d,e,v,'Nova conferência');
end $$;
select set_config('test.user_id','22222222-2222-2222-2222-222222222222',false);
do $$declare b boolean:=false;begin
 if exists(select 1 from public.erp_conferencias_fiscais) then raise exception 'Conferência exposta a não admin';end if;
 begin perform public.erp_conferir_documento_fiscal(null,null,null,'Sem acesso');exception when others then b:=true;end;
 if not b then raise exception 'Não admin conferiu XML';end if;
end $$;
reset role;

-- External event evidence; synthetic XML only.
\ir ../migrations/20261222133000_erp_eventos_fiscais.sql
set role authenticated;
select set_config('test.user_id','11111111-1111-1111-1111-111111111111',false);
insert into public.erp_documentos_fiscais(id,direcao,modelo,numero,serie,chave_acesso,emitente_nome,emitente_documento,destinatario_documento,data_emissao,valor_total,origem,protocolo_informado,xml_original)
values('21212121-1111-2222-3333-444444444444','Entrada','55','2','1','42260122222222000122550010000000021000000000','Empresa teste B','22222222000122','11111111000111','2026-01-02',40,'XML','123456789012346',
'<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe42260122222222000122550010000000021000000000"><ide><mod>55</mod><serie>1</serie><nNF>2</nNF><dhEmi>2026-01-02T12:00:00-03:00</dhEmi><tpAmb>1</tpAmb><finNFe>4</finNFe><NFref><refNFe>42260111111111000111650010000000011000000005</refNFe></NFref></ide><emit><CNPJ>22222222000122</CNPJ></emit><dest><CNPJ>11111111000111</CNPJ></dest><total><ICMSTot><vNF>40.00</vNF></ICMSTot></total></infNFe></NFe><protNFe><infProt><tpAmb>1</tpAmb><chNFe>42260122222222000122550010000000021000000000</chNFe><nProt>123456789012346</nProt><cStat>100</cStat></infProt></protNFe></nfeProc>');
do $$declare d uuid:='20202020-1111-2222-3333-444444444444'; r uuid:='21212121-1111-2222-3333-444444444444'; e uuid:='18181818-1111-2222-3333-444444444444'; idc uuid; idr uuid; b boolean; movs bigint; evento text:=
'<procEventoNFe xmlns="http://www.portalfiscal.inf.br/nfe"><evento><infEvento Id="ID1101114226011111111100011165001000000001100000000501"><tpAmb>1</tpAmb><CNPJ>11111111000111</CNPJ><chNFe>42260111111111000111650010000000011000000005</chNFe><tpEvento>110111</tpEvento><nSeqEvento>1</nSeqEvento><detEvento><nProt>123456789012345</nProt></detEvento></infEvento></evento><retEvento><infEvento><tpAmb>1</tpAmb><cStat>135</cStat><chNFe>42260111111111000111650010000000011000000005</chNFe><tpEvento>110111</tpEvento><nSeqEvento>1</nSeqEvento><dhRegEvento>2026-01-02T12:00:00-03:00</dhRegEvento><nProt>123456789012349</nProt></infEvento></retEvento></procEventoNFe>';
begin
 select count(*) into movs from public.financeiro_movimentos;
 perform public.erp_conferir_documento_fiscal(r,e,null,'Devolução teste');
 b:=false;begin perform public.erp_vincular_devolucao_fiscal(r,d,'Direção invertida');exception when others then b:=true;end;
 if not b then raise exception 'Vínculo inválido aceito';end if;
 idr:=public.erp_vincular_devolucao_fiscal(d,r,'Devolução parcial');
 b:=false;begin perform public.erp_vincular_devolucao_fiscal(d,r,'Duplicado');exception when unique_violation then b:=true;end;
 if not b then raise exception 'Devolução duplicada';end if;
 b:=false;begin perform public.erp_registrar_cancelamento_xml(d,replace(evento,'<cStat>135</cStat>','<cStat>136</cStat>'),'Retorno não vinculado');exception when others then b:=true;end;
 if not b then raise exception 'Evento sem vínculo aceito';end if;
 b:=false;begin perform public.erp_registrar_cancelamento_xml(d,replace(evento,'<tpAmb>1</tpAmb>','<tpAmb>2</tpAmb>'),'Homologação');exception when others then b:=true;end;
 if not b then raise exception 'Evento de homologação aceito';end if;
 b:=false;begin perform public.erp_registrar_cancelamento_xml(d,replace(evento,'123456789012345','999999999999999'),'Protocolo divergente');exception when others then b:=true;end;
 if not b then raise exception 'Protocolo divergente aceito';end if;
 idc:=public.erp_registrar_cancelamento_xml(d,evento,'Evento válido');
 if not exists(select 1 from public.erp_eventos_fiscais where id=idc and documento_id=d and protocolo_evento='123456789012349') then raise exception 'Evento não gravado';end if;
 b:=false;begin perform public.erp_registrar_cancelamento_xml(d,evento,'Duplicado');exception when unique_violation then b:=true;end;
 if not b then raise exception 'Evento duplicado aceito';end if;
 b:=false;begin perform public.erp_revogar_conferencia_fiscal((select id from public.erp_conferencias_fiscais where documento_id=d and revogado_em is null),'Revisão');exception when others then b:=true;end;
 if not b then raise exception 'Conferência com evento ativa desvinculada';end if;
 perform public.erp_revogar_evento_fiscal(idr,'Revisar devolução');
 b:=false;begin perform public.erp_vincular_devolucao_fiscal(d,r,'Original cancelada');exception when others then b:=true;end;
 if not b then raise exception 'Devolução vinculada após cancelamento';end if;
 perform public.erp_revogar_evento_fiscal(idc,'Revisar evidência');
 if not exists(select 1 from public.erp_eventos_fiscais where id=idc and revogado_em is not null and xml_evento=evento) then raise exception 'Histórico perdido';end if;
 perform public.erp_registrar_cancelamento_xml(d,evento,'Reconferência');
 perform public.erp_registrar_cancelamento_xml(r,replace(replace(replace(replace(evento,'42260111111111000111650010000000011000000005','42260122222222000122550010000000021000000000'),'11111111000111','22222222000122'),'123456789012345','123456789012346'),'123456789012349','123456789012350'),'Cancelamento devolução');
 b:=false;begin perform public.erp_gerar_conta_nota(r,'2026-01-03','Ingredientes e insumos','Cozinha','Variável');exception when others then b:=true;end;
 if not b then raise exception 'Conta a pagar gerada de nota sinalizada';end if;
 if (select count(*) from public.financeiro_movimentos)<>movs then raise exception 'Evento fiscal alterou caixa';end if;
end $$;
select set_config('test.user_id','22222222-2222-2222-2222-222222222222',false);
do $$declare b boolean:=false;begin
 if exists(select 1 from public.erp_eventos_fiscais) then raise exception 'Evento fiscal exposto';end if;
 begin perform public.erp_registrar_cancelamento_xml(null,null,'Sem acesso');exception when others then b:=true;end;
 if not b then raise exception 'Não admin registrou cancelamento';end if;
end $$;
reset role;

-- Local fiscal preflight: no live fiscal numbering or transmission.
\ir ../migrations/20261222140000_erp_prevalidacao_emissor.sql
insert into public.pedidos(id,status,valor_total,total,metodo_pagamento,created_at) values('23232323-1111-2222-3333-444444444444','entregue',40,40,'Pix',now());
insert into public.pedido_itens(id,pedido_id,produto_id,quantidade,preco_unitario,nome_item) values('24242424-1111-2222-3333-444444444444','23232323-1111-2222-3333-444444444444','12345678-1234-1234-1234-123456789012',2,20,'Marmita teste');
set role authenticated;
select set_config('test.user_id','11111111-1111-1111-1111-111111111111',false);
insert into public.erp_rascunhos_emissao(id,pedido_id,modelo,dados_venda,itens) values
 ('25252525-1111-2222-3333-444444444444','23232323-1111-2222-3333-444444444444','65','{"total":40}','[{"id":"24242424-1111-2222-3333-444444444444","produto_id":"12345678-1234-1234-1234-123456789012","quantidade":2,"preco_unitario":20,"descricao":"Marmita teste"}]');
do $$declare e uuid:='18181818-1111-2222-3333-444444444444'; d uuid:='25252525-1111-2222-3333-444444444444'; p uuid; r uuid; chk uuid; reg uuid; b boolean; dt date:=(now() at time zone 'America/Sao_Paulo')::date;begin
 p:=public.erp_cadastrar_perfil_emissor(e,'65','Integrador teste',1,null,null,null,'Perfil em preparação');
 chk:=public.erp_prevalidar_emissao(d,p,'Venda interna','Primeira revisão');
 if not exists(select 1 from public.erp_prevalidacoes_emissao where id=chk and cardinality(pendencias)>=5) then raise exception 'Ausências cadastrais não sinalizadas';end if;
 b:=false;begin perform public.erp_cadastrar_perfil_emissor(e,'65','Outro teste',1,null,null,null,'Duplicado');exception when unique_violation then b:=true;end;
 if not b then raise exception 'Perfil ativo duplicado';end if;
 perform public.erp_desativar_perfil_emissor(p,'Configuração revisada');
 b:=false;begin perform public.erp_prevalidar_emissao(d,p,'Venda interna','Perfil desativado');exception when others then b:=true;end;
 if not b then raise exception 'Perfil arquivado utilizado';end if;
 update public.erp_emitentes set situacao_informada='Ativa informada',inscricao_estadual='TESTE',codigo_ibge='4215802',cep='89280000',endereco='Endereço fictício' where id=e;
 insert into public.erp_emitente_regimes(emitente_id,regime,vigencia,referencia) values(e,'MEI','2025-01-01','Regime fictício') returning id into reg;
 insert into public.erp_classificacao_produtos(emitente_regime_id,produto_id,operacao,ncm,cfop,origem,cst_csosn,vigencia,revisao_informada)
 values(reg,'12345678-1234-1234-1234-123456789012','Venda interna','00000000','5102','0','102','2025-01-01','Dados fictícios de teste');
 p:=public.erp_cadastrar_perfil_emissor(e,'65','Integrador teste',1,'Referência sem segredo',dt+30,'Referência sem segredo','Revisão fictícia');
 chk:=public.erp_prevalidar_emissao(d,p,'Venda interna','Revisão local completa');
 if not exists(select 1 from public.erp_prevalidacoes_emissao where id=chk and cardinality(pendencias)=0 and fotografia->>'crt_indicativo'='4' and itens_revisados->0->'classificacao'->>'id' is not null) then raise exception 'Pré-validação MEI incorreta: %',(select pendencias from public.erp_prevalidacoes_emissao where id=chk);end if;
 insert into public.erp_emitente_regimes(emitente_id,regime,vigencia,referencia) values(e,'Simples Nacional',dt,'Mudança fictícia') returning id into reg;
 r:=public.erp_prevalidar_emissao(d,p,'Venda interna','Mudança de regime');
 if not exists(select 1 from public.erp_prevalidacoes_emissao where id=r and regime_id=reg and fotografia->>'crt_indicativo'='1' and cardinality(pendencias)>0) then raise exception 'Tratamento de regime novo incorreto';end if;
 update public.pedidos set valor_total=41 where id='23232323-1111-2222-3333-444444444444';
 r:=public.erp_prevalidar_emissao(d,p,'Venda interna','Venda mudou');
 if not exists(select 1 from public.erp_prevalidacoes_emissao where id=r and 'Total do pedido mudou ou rascunho sem total válido'=any(pendencias)) then raise exception 'Mudança de valor não detectada';end if;
 if not exists(select 1 from public.erp_prevalidacoes_emissao where id=chk and cardinality(pendencias)=0 and fotografia->>'crt_indicativo'='4') then raise exception 'Histórico alterado';end if;
end $$;
select set_config('test.user_id','22222222-2222-2222-2222-222222222222',false);
do $$declare b boolean:=false;begin
 if exists(select 1 from public.erp_perfis_emissor) or exists(select 1 from public.erp_prevalidacoes_emissao) then raise exception 'Pré-validação exposta';end if;
 begin perform public.erp_prevalidar_emissao(null,null,'Venda interna','Sem acesso');exception when others then b:=true;end;
 if not b then raise exception 'Não administrador pré-validou emissão';end if;
end $$;
reset role;

-- Commercial amounts, exact cent allocation, payment composition and tax arithmetic.
\ir ../migrations/20261222143000_erp_composicao_fiscal.sql
insert into public.pedidos(id,status,valor_total,total,metodo_pagamento,created_at) values('26262626-1111-2222-3333-444444444444','entregue',59.99,59.99,'Misto',now());
insert into public.pedido_itens(id,pedido_id,produto_id,quantidade,preco_unitario,nome_item) values
 ('27272727-1111-2222-3333-444444444441','26262626-1111-2222-3333-444444444444','12345678-1234-1234-1234-123456789012',1,10,'Item A'),
 ('27272727-1111-2222-3333-444444444442','26262626-1111-2222-3333-444444444444','22222222-3333-4444-5555-666666666666',1,20,'Item B'),
 ('27272727-1111-2222-3333-444444444443','26262626-1111-2222-3333-444444444444','33333333-4444-5555-6666-777777777777',1,30,'Item C');
set role authenticated;
select set_config('test.user_id','11111111-1111-1111-1111-111111111111',false);
insert into public.erp_rascunhos_emissao(id,pedido_id,modelo,dados_venda,itens) values
 ('28282828-1111-2222-3333-444444444444','26262626-1111-2222-3333-444444444444','65','{"total":59.99}','[{"id":"27272727-1111-2222-3333-444444444441","produto_id":"12345678-1234-1234-1234-123456789012","quantidade":1,"preco_unitario":10,"descricao":"Item A"},{"id":"27272727-1111-2222-3333-444444444442","produto_id":"22222222-3333-4444-5555-666666666666","quantidade":1,"preco_unitario":20,"descricao":"Item B"},{"id":"27272727-1111-2222-3333-444444444443","produto_id":"33333333-4444-5555-6666-777777777777","quantidade":1,"preco_unitario":30,"descricao":"Item C"}]');
do $$declare k uuid;p uuid;c uuid;t uuid;i uuid:='27272727-1111-2222-3333-444444444441';b boolean; lin jsonb; movs bigint;begin
 select count(*) into movs from public.financeiro_movimentos;
 select id into p from public.erp_perfis_emissor where emitente_id='18181818-1111-2222-3333-444444444444' and modelo='65' and desativado_em is null;
 k:=public.erp_prevalidar_emissao('28282828-1111-2222-3333-444444444444',p,'Venda interna','Composição teste');
 b:=false;begin perform public.erp_compor_venda_fiscal(k,0,0,0,0,'[{"meio":"Pix","valor":59.99}]','Total errado');exception when others then b:=true;end;
 if not b then raise exception 'Composição divergente aceita';end if;
 b:=false;begin perform public.erp_compor_venda_fiscal(k,0.02,0.03,0,1,'[{"meio":"Pix","valor":60.99}]','Troco Pix');exception when others then b:=true;end;
 if not b then raise exception 'Troco sem dinheiro aceito';end if;
 b:=false;begin perform public.erp_compor_venda_fiscal(k,0.02,0.03,0,0,'[{"meio":"Pix","valor":59.98}]','Pagamento divergente');exception when others then b:=true;end;
 if not b then raise exception 'Pagamento divergente aceito';end if;
 c:=public.erp_compor_venda_fiscal(k,0.02,0.03,0,0.01,'[{"meio":"Pix","valor":30},{"meio":"Dinheiro","valor":30}]','Composição válida');
 select itens into lin from public.erp_composicoes_fiscais where id=c;
 if not exists(select 1 from public.erp_composicoes_fiscais where id=c and bruto=60 and total_comercial=59.99 and troco=0.01) then raise exception 'Composição incorreta';end if;
 if (select sum((a->>'frete')::numeric) from jsonb_array_elements(lin) a)<>0.02 or (select sum((a->>'desconto')::numeric) from jsonb_array_elements(lin) a)<>0.03 or (select sum((a->>'total_comercial')::numeric) from jsonb_array_elements(lin) a)<>59.99 then raise exception 'Rateio não fecha';end if;
 t:=public.erp_registrar_memoria_tributaria(c,i,'ICMS','Base × alíquota',10,7.123456,null,'Parâmetros fictícios');
 if not exists(select 1 from public.erp_memorias_tributarias where id=t and valor=0.71) then raise exception 'Cálculo aritmético incorreto';end if;
 perform public.erp_registrar_memoria_tributaria(c,i,'ICMS','Não aplicável informado',null,null,null,'Revisão fictícia');
 if (select count(*) from public.erp_memorias_tributarias where composicao_id=c and item_id=i and tributo='ICMS')<>2 then raise exception 'Histórico perdido';end if;
 b:=false;begin perform public.erp_registrar_memoria_tributaria(c,'24242424-1111-2222-3333-444444444444','CBS','Valor informado',null,null,1,'Item externo');exception when others then b:=true;end;
 if not b then raise exception 'Item de outra composição aceito';end if;
 b:=false;begin perform public.erp_registrar_memoria_tributaria(c,i,'CBS','Não aplicável informado',null,null,0,'Valor indevido');exception when others then b:=true;end;
 if not b then raise exception 'Não aplicável virou zero';end if;
 if (select count(*) from public.financeiro_movimentos)<>movs then raise exception 'Memória fiscal alterou caixa';end if;
end $$;
select set_config('test.user_id','22222222-2222-2222-2222-222222222222',false);
do $$declare b boolean:=false;begin
 if exists(select 1 from public.erp_composicoes_fiscais) or exists(select 1 from public.erp_memorias_tributarias) then raise exception 'Composição exposta';end if;
 begin perform public.erp_compor_venda_fiscal(null,0,0,0,0,'[]','Sem acesso');exception when others then b:=true;end;
 if not b then raise exception 'Não admin criou composição';end if;
end $$;
reset role;

-- Provider-neutral TEST workflow; no live calls or fiscal documents.
\ir ../migrations/20261222150000_erp_homologacao_fiscal.sql
set role authenticated;
select set_config('test.user_id','11111111-1111-1111-1111-111111111111',false);
do $$declare p uuid;k uuid;c uuid;s uuid;reg uuid;it jsonb;tax text;b boolean;movs bigint; docs bigint;dt date:=(now() at time zone 'America/Sao_Paulo')::date; x text:=
'<nfeProc xmlns="http://www.portalfiscal.inf.br/nfe"><NFe><infNFe Id="NFe42260111111111000111650010000000011000000005"><ide><mod>65</mod><serie>1</serie><nNF>1</nNF><tpAmb>2</tpAmb></ide><emit><CNPJ>11111111000111</CNPJ></emit><total><ICMSTot><vNF>59.99</vNF></ICMSTot></total></infNFe></NFe><protNFe><infProt><tpAmb>2</tpAmb><chNFe>42260111111111000111650010000000011000000005</chNFe><nProt>123456789012399</nProt><cStat>100</cStat></infProt></protNFe></nfeProc>';
begin
 select count(*) into movs from public.financeiro_movimentos;
 select count(*) into docs from public.erp_documentos_fiscais;
 select id into c from public.erp_composicoes_fiscais where rascunho_id='28282828-1111-2222-3333-444444444444' order by created_at desc limit 1;
 s:=public.erp_preparar_homologacao(c,59.99,'Dados ainda incompletos');
 if not exists(select 1 from public.erp_solicitacoes_homologacao where id=s and status='Com pendências' and cardinality(pendencias)>0 and pacote->>'tipo'='PACOTE_INTERNO_HOMOLOGACAO_SEM_VALOR_FISCAL') then raise exception 'Pendências não preservadas';end if;
 b:=false;begin perform public.erp_registrar_etapa_homologacao(s,'Envio externo informado','Bloqueado','teste-1',null);exception when others then b:=true;end;
 if not b then raise exception 'Envio com pendências registrado';end if;
 perform public.erp_registrar_etapa_homologacao(s,'Arquivada','Revisar dados',null,null);
 select id into p from public.erp_perfis_emissor where emitente_id='18181818-1111-2222-3333-444444444444' and modelo='65' and desativado_em is null;
 select id into reg from public.erp_emitente_regimes where emitente_id='18181818-1111-2222-3333-444444444444' and vigencia<=dt order by vigencia desc limit 1;
 insert into public.erp_classificacao_produtos(emitente_regime_id,produto_id,operacao,ncm,cfop,origem,cst_csosn,vigencia,revisao_informada)
 select reg,v.id,'Venda interna','00000000','5102','0','102',dt,'Apenas fixture sintética'
 from (values('12345678-1234-1234-1234-123456789012'::uuid),('22222222-3333-4444-5555-666666666666'::uuid),('33333333-4444-5555-6666-777777777777'::uuid)) v(id);
 k:=public.erp_prevalidar_emissao('28282828-1111-2222-3333-444444444444',p,'Venda interna','Revisão de teste');
 c:=public.erp_compor_venda_fiscal(k,0.02,0.03,0,0.01,'[{"meio":"Pix","valor":30},{"meio":"Dinheiro","valor":30}]','Composição teste');
 for it in select value from jsonb_array_elements((select itens from public.erp_composicoes_fiscais where id=c)) loop
  foreach tax in array array['ICMS','ICMS-ST','FCP','IPI','PIS','COFINS','IBS estadual','IBS municipal','CBS','IS'] loop
   perform public.erp_registrar_memoria_tributaria(c,(it->>'item_id')::uuid,tax,'Não aplicável informado',null,null,null,'Somente teste sintético');
  end loop;
 end loop;
 s:=public.erp_preparar_homologacao(c,59.99,'Revisão sintética completa');
 if not exists(select 1 from public.erp_solicitacoes_homologacao where id=s and status='Preparada localmente' and cardinality(pendencias)=0 and jsonb_array_length(pacote->'memorias_tributarias')=30) then raise exception 'Pacote completo incorreto';end if;
 b:=false;begin perform public.erp_preparar_homologacao(c,59.99,'Duplicado');exception when unique_violation then b:=true;end;
 if not b then raise exception 'Solicitação ativa duplicada';end if;
 perform public.erp_registrar_etapa_homologacao(s,'Envio externo informado','Teste informado','sandbox-ref-1',null);
 perform public.erp_registrar_etapa_homologacao(s,'Resultado incerto','Timeout simulado',null,null);
 b:=false;begin perform public.erp_registrar_etapa_homologacao(s,'Envio externo informado','Reenvio automático','sandbox-ref-2',null);exception when others then b:=true;end;
 if not b then raise exception 'Reenvio em estado incerto permitido';end if;
 b:=false;begin perform public.erp_registrar_etapa_homologacao(s,'Arquivada','Ocultar estado incerto',null,null);exception when others then b:=true;end;
 if not b then raise exception 'Resultado incerto arquivado';end if;
 b:=false;begin perform public.erp_registrar_etapa_homologacao(s,'Rejeição informada','Autorização disfarçada',null,'100');exception when others then b:=true;end;
 if not b then raise exception 'Autorização informada como rejeição';end if;
 perform public.erp_registrar_etapa_homologacao(s,'Rejeição informada','Rejeição sintética',null,'999');
 s:=public.erp_preparar_homologacao(c,59.99,'Novo teste após retorno');
 perform public.erp_registrar_etapa_homologacao(s,'Envio externo informado','Teste informado','sandbox-ref-2',null);
 b:=false;begin perform public.erp_registrar_xml_homologacao(s,replace(x,'<tpAmb>2</tpAmb>','<tpAmb>1</tpAmb>'),'Produção');exception when others then b:=true;end;
 if not b then raise exception 'XML produção aceito';end if;
 b:=false;begin perform public.erp_registrar_xml_homologacao(s,replace(x,'59.99','60.00'),'Total divergente');exception when others then b:=true;end;
 if not b then raise exception 'Valor de XML divergente aceito';end if;
 perform public.erp_registrar_xml_homologacao(s,x,'XML de teste sintético');
 if not exists(select 1 from public.erp_solicitacoes_homologacao where id=s and status='Autorização de teste informada' and protocolo_teste='123456789012399') then raise exception 'Evidência de teste não registrada';end if;
 if (select count(*) from public.financeiro_movimentos)<>movs or (select count(*) from public.erp_documentos_fiscais)<>docs then raise exception 'Teste alterou caixa ou documentos oficiais';end if;
end $$;
select set_config('test.user_id','22222222-2222-2222-2222-222222222222',false);
do $$declare b boolean:=false;begin
 if exists(select 1 from public.erp_solicitacoes_homologacao) or exists(select 1 from public.erp_homologacao_historico) then raise exception 'Homologação exposta';end if;
 begin perform public.erp_preparar_homologacao(null,0,'Sem acesso');exception when others then b:=true;end;
 if not b then raise exception 'Não admin criou teste';end if;
end $$;
reset role;

\ir ../migrations/20261222153000_erp_retificacao_liquidacao.sql
insert into public.pedidos(id,status,valor_total,total,metodo_pagamento,created_at) values
 ('29292929-1111-2222-3333-444444444444','entregue',50,50,'Cartão Crédito',now());
set role authenticated;
select set_config('test.user_id','11111111-1111-1111-1111-111111111111',false);
do $$declare a uuid;b uuid;ma uuid;mb uuid;tax uuid;rep uuid;novo uuid;ret uuid;e uuid;x boolean;dt date:=(now() at time zone 'America/Sao_Paulo')::date;begin
 select id,movimento_id,taxa_movimento_id into a,ma,tax from public.erp_recebiveis_vendas where pedido_id='16161616-1111-2222-3333-444444444444';
 select id,movimento_id into b,mb from public.erp_recebiveis_vendas where pedido_id='17171717-1111-2222-3333-444444444444';
 select id,extrato_id into rep,e from public.erp_repasses_adquirentes where referencia='REP-1';
 x:=false;begin perform public.erp_retificar_liquidacao(a,null,'Teste individual','Parcela agrupada');exception when others then x:=true;end;
 if not x then raise exception 'Retificação parcial de repasse aceita';end if;
 perform public.erp_conciliar_extrato(e,array[ma,mb,tax]);
 x:=false;begin perform public.erp_retificar_liquidacao(null,rep,'Teste conciliado','Conciliação ativa');exception when others then x:=true;end;
 if not x then raise exception 'Repasse conciliado retificado';end if;
 perform public.erp_desfazer_conciliacao(e,'Revisão de taxas');
 ret:=public.erp_retificar_liquidacao(null,rep,'Comprovante corrigido','Rateio incorreto');
 if (select count(*) from public.financeiro_movimentos where id in(ma,mb) and status='Pendente' and conta_id is null and liquidacao is null)<>2 then raise exception 'Parcelas não reabertas';end if;
 if not exists(select 1 from public.financeiro_movimentos where id=tax and status='Cancelado' and conta_id is null) then raise exception 'Taxa antiga não cancelada';end if;
 if (select count(*) from public.erp_retificacao_liquidacao_itens where retificacao_id=ret)<>2 or (select count(*) from public.erp_repasse_itens where repasse_id=rep and retificacao_id=ret)<>2 then raise exception 'Histórico incompleto';end if;
 novo:=public.erp_liquidar_repasse_adquirente(e,'Operadora teste','REP-1','Comprovante corrigido',jsonb_build_array(jsonb_build_object('recebivel_id',a,'taxa',6),jsonb_build_object('recebivel_id',b,'taxa',1)));
 if novo=rep or (select count(*) from public.erp_repasses_adquirentes where extrato_id=e and retificacao_id is null)<>1 then raise exception 'Repasse corrigido incorreto';end if;
 x:=false;begin update public.financeiro_movimentos set observacao='Apagar histórico' where id=tax;exception when others then x:=true;end;
 if not x then raise exception 'Taxa histórica alterada';end if;
 perform public.erp_gerar_recebiveis_venda('29292929-1111-2222-3333-444444444444',jsonb_build_array(jsonb_build_object('valor',50,'vencimento',dt)));
 select id,movimento_id into a,ma from public.erp_recebiveis_vendas where pedido_id='29292929-1111-2222-3333-444444444444';
 x:=false;begin update public.financeiro_movimentos set status='Liquidado',conta_id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',liquidacao=dt where id=ma;exception when others then x:=true;end;
 if not x then raise exception 'Liquidação direta aceita';end if;
 perform public.erp_liquidar_recebivel(a,'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',dt,2);
 select taxa_movimento_id into tax from public.erp_recebiveis_vendas where id=a;
 ret:=public.erp_retificar_liquidacao(a,null,'Comprovante individual','Taxa incorreta');
 if not exists(select 1 from public.financeiro_movimentos where id=ma and status='Pendente') or not exists(select 1 from public.financeiro_movimentos where id=tax and status='Cancelado') then raise exception 'Retificação individual falhou';end if;
 x:=false;begin perform public.erp_retificar_liquidacao(a,null,'Duplicado','Já pendente');exception when others then x:=true;end;
 if not x then raise exception 'Retificação duplicada aceita';end if;
 perform public.erp_liquidar_recebivel(a,'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',dt,0);
 perform public.erp_retificar_liquidacao(a,null,'Nova revisão','Taxa zero');
 if (select count(*) from public.erp_retificacao_liquidacao_itens where recebivel_id=a)<>2 then raise exception 'Histórico individual não preservado';end if;
end $$;
select set_config('test.user_id','22222222-2222-2222-2222-222222222222',false);
do $$declare x boolean:=false;begin
 if exists(select 1 from public.erp_retificacoes_liquidacao) or exists(select 1 from public.erp_retificacao_liquidacao_itens) then raise exception 'Histórico exposto';end if;
 begin perform public.erp_retificar_liquidacao(null,null,'Teste','Sem permissão');exception when others then x:=true;end;
 if not x then raise exception 'Não admin retificou';end if;
end $$;
reset role;

\ir ../migrations/20261222160000_erp_retificacao_estornos.sql
set role authenticated;
select set_config('test.user_id','11111111-1111-1111-1111-111111111111',false);
do $$declare r uuid; orig uuid; e uuid; ret uuid; mov uuid; tx uuid; extr uuid; b boolean; dt date:=(now() at time zone 'America/Sao_Paulo')::date; c uuid:='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';begin
 select id,movimento_id into r,orig from public.erp_recebiveis_vendas where pedido_id='29292929-1111-2222-3333-444444444444';
 e:=public.erp_cancelar_recebivel_pendente(r,'CANCEL-RET','Cancelado por engano');
 ret:=public.erp_retificar_estorno(e,'REV-CANCEL','Conferência de parcela pendente');
 if not exists(select 1 from public.financeiro_movimentos where id=orig and status='Pendente') or not exists(select 1 from public.erp_retificacoes_estorno where id=ret and estorno_id=e and anterior_recebimento->>'status'='Cancelado') then raise exception 'Cancelamento pendente não retificado';end if;
 e:=public.erp_cancelar_recebivel_pendente(r,'CANCEL-RET','Nova conferência');
 perform public.erp_retificar_estorno(e,'REV-CANCEL-2','Nova correção');
 perform public.erp_liquidar_recebivel(r,c,dt,2);
 e:=public.erp_registrar_estorno_recebivel(r,c,dt,20,.50,'EST-RET','Estorno registrado por engano');
 select movimento_id,taxa_movimento_id into mov,tx from public.erp_estornos_recebiveis where id=e;
 perform public.erp_importar_extrato(c,'CSV',jsonb_build_array(jsonb_build_object('referencia','EST-RET-EXTRATO','data',dt,'descricao','Débito de teste','valor',-19.50)));
 select id into extr from public.erp_extrato_bancario where referencia_externa='EST-RET-EXTRATO';
 perform public.erp_conciliar_extrato(extr,array[mov,tx]);
 b:=false;begin perform public.erp_retificar_estorno(e,'REV-EST','Conciliado');exception when others then b:=true;end;
 if not b then raise exception 'Estorno conciliado retificado';end if;
 perform public.erp_desfazer_conciliacao(extr,'Conferência');
 b:=false;begin perform public.erp_retificar_liquidacao(r,null,'REV-BAIXA','Estorno ativo');exception when others then b:=true;end;
 if not b then raise exception 'Baixa com estorno ativo retificada';end if;
 ret:=public.erp_retificar_estorno(e,'REV-EST','Comprovante incorreto');
 if not exists(select 1 from public.financeiro_movimentos where id=orig and status='Liquidado' and valor=50) or (select count(*) from public.financeiro_movimentos where id in(mov,tx) and status='Cancelado' and conta_id is null and liquidacao is null)<>2 then raise exception 'Retificação alterou recebimento ou não cancelou devoluções';end if;
 if not exists(select 1 from public.erp_retificacoes_estorno where id=ret and anterior_movimento->>'status'='Liquidado' and (anterior_taxa->>'valor')::numeric=0.50) then raise exception 'Histórico do estorno incompleto';end if;
 b:=false;begin update public.financeiro_movimentos set status='Pendente' where id=mov;exception when others then b:=true;end;
 if not b then raise exception 'Estorno histórico alterado';end if;
 b:=false;begin perform public.erp_retificar_estorno(e,'REV-EST-2','Duplicado');exception when others then b:=true;end;
 if not b then raise exception 'Retificação duplicada';end if;
 e:=public.erp_registrar_estorno_recebivel(r,c,dt,50,2,'EST-RET','Registro corrigido');
 if not exists(select 1 from public.erp_estornos_recebiveis where id=e and valor=50 and taxa_devolvida=2 and retificacao_id is null) then raise exception 'Saldo não restituído para novo registro';end if;
 perform public.erp_retificar_estorno(e,'REV-EST-2','Registro de teste');
 perform public.erp_retificar_liquidacao(r,null,'REV-BAIXA','Estornos anteriores retificados');
 if not exists(select 1 from public.financeiro_movimentos where id=orig and status='Pendente') then raise exception 'Histórico de estornos bloqueou retificação da baixa';end if;
end $$;
select set_config('test.user_id','22222222-2222-2222-2222-222222222222',false);
do $$declare b boolean:=false;begin
 if exists(select 1 from public.erp_retificacoes_estorno) then raise exception 'Retificações de estorno expostas';end if;
 begin perform public.erp_retificar_estorno(null,'Teste','Sem acesso');exception when others then b:=true;end;
 if not b then raise exception 'Não admin retificou estorno';end if;
end $$;
reset role;

\ir ../migrations/20261222163000_erp_retificacao_custos.sql
insert into public.cozinha_lotes_producao(id,quantidade_inicial,data_fabricacao,produto_id,tamanho,lote_codigo,data_validade,quantidade_disponivel) values
 ('30303030-1111-2222-3333-444444444444',10,(now() at time zone 'America/Sao_Paulo')::date,'33333333-1111-2222-3333-444444444444','300','RET-CUSTO-A',null,10),
 ('31313131-1111-2222-3333-444444444444',5,(now() at time zone 'America/Sao_Paulo')::date,'33333333-1111-2222-3333-444444444444','300','RET-CUSTO-B',null,5);
insert into public.pedidos(id,status,valor_total,total,metodo_pagamento,created_at) values('32323232-1111-2222-3333-444444444444','entregue',20,20,'Pix',now());
insert into public.pedido_itens(id,pedido_id,produto_id,quantidade,preco_unitario,nome_item,observacao) values('34343434-1111-2222-3333-444444444444','32323232-1111-2222-3333-444444444444','33333333-1111-2222-3333-444444444444',1,20,'Marmita teste','Peso: 300g');
insert into public.cozinha_transferencias_estoque values('36363636-1111-2222-3333-444444444444','33333333-1111-2222-3333-444444444444','300',now()-interval '1 minute');
insert into public.cozinha_transferencia_lotes values('36363636-1111-2222-3333-444444444444','31313131-1111-2222-3333-444444444444',1);
set role authenticated;
select set_config('test.user_id','11111111-1111-1111-1111-111111111111',false);
insert into public.erp_documentos_fiscais(id,direcao,modelo,numero,serie,chave_acesso,emitente_nome,emitente_documento,data_emissao,valor_total,origem,itens,xml_original)
values('35353535-1111-2222-3333-444444444444','Entrada','55','CUSTO-RET','1',repeat('8',44),'Fornecedor','12345678000199',(now() at time zone 'America/Sao_Paulo')::date,1,'XML','[{"descricao":"Insumo teste","valorTotal":1}]','<fixture/>');
do $$declare c uuid; a uuid; b uuid; v uuid; mov uuid; rr uuid; inv uuid; ret uuid; novo uuid; x boolean; dt date:=(now() at time zone 'America/Sao_Paulo')::date; inicio int; saldo numeric; q jsonb;begin
 select count(*) into inicio from public.financeiro_movimentos;
 select (el->>'quantidade')::numeric into saldo from jsonb_array_elements(public.erp_previa_inventario('Insumos cozinha')) el where el->>'id'='12121212-1212-1212-1212-121212121212';
 select id into c from public.erp_custos_compras where documento_id='13131313-1313-1313-1313-131313131313';
 x:=false;begin perform public.erp_retificar_custo(c,null,'REV-COMPRA','Entrada física ativa');exception when others then x:=true;end;
 if not x then raise exception 'Compra com entrada ativa retificada';end if;
 c:=public.erp_registrar_custo_compra('35353535-1111-2222-3333-444444444444',0,'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',3,1,'Compra sintética');
 a:=public.erp_registrar_custo_lote('30303030-1111-2222-3333-444444444444',jsonb_build_array(jsonb_build_object('compra_id',c,'quantidade',1)),0,0,'Primeiro consumo');
 b:=public.erp_registrar_custo_lote('31313131-1111-2222-3333-444444444444',jsonb_build_array(jsonb_build_object('compra_id',c,'quantidade',1)),0,0,'Segundo consumo');
 if (select materiais from public.erp_custos_lotes where id=b)<>.34 then raise exception 'Arredondamento do lote incorreto';end if;
 x:=false;begin perform public.erp_retificar_custo(c,null,'REV-COMPRA','Consumo ativo');exception when others then x:=true;end;
 if not x then raise exception 'Compra consumida retificada';end if;
 x:=false;begin perform public.erp_retificar_custo(null,a,'REV-LOTE','Arredondamento dependente');exception when others then x:=true;end;
 if not x then raise exception 'Retificação alterou arredondamento de terceiro';end if;
 q:=public.erp_previa_cmv_assistido('32323232-1111-2222-3333-444444444444');
 if jsonb_array_length(q->'alocacoes')<>1 then raise exception 'Prévia CMV não encontrou lote ativo';end if;
 v:=public.erp_vincular_cmv('34343434-1111-2222-3333-444444444444',b,1,'Consumo sintético');
 x:=false;begin perform public.erp_retificar_custo(null,b,'REV-LOTE','CMV ativo');exception when others then x:=true;end;
 if not x then raise exception 'Lote com CMV ativo retificado';end if;
 perform public.erp_estornar_cmv(v,'Revisão de teste');
 insert into public.financeiro_movimentos(descricao,tipo,categoria,natureza,centro,valor,competencia,vencimento,status) values('Rateio retificação teste','Despesa','Energia elétrica','Fixa','Cozinha',10,dt,dt,'Pendente') returning id into mov;
 rr:=public.erp_ratear_despesa(mov,array[b],'Rateio sintético');
 x:=false;begin perform public.erp_retificar_custo(null,b,'REV-LOTE','Rateio ativo');exception when others then x:=true;end;
 if not x then raise exception 'Lote com rateio ativo retificado';end if;
 perform public.erp_estornar_rateio(rr,'Revisão de teste');
 inv:=public.erp_registrar_inventario('Lotes cozinha',jsonb_build_array(jsonb_build_object('id','31313131-1111-2222-3333-444444444444','quantidade_sistema',5,'contagem',5,'custo',.068,'referencia','Custo do lote')),'Contagem sintética');
 x:=false;begin perform public.erp_retificar_custo(null,b,'REV-LOTE','Inventário ativo');exception when others then x:=true;end;
 if not x then raise exception 'Lote com inventário ativo retificado';end if;
 perform public.erp_estornar_inventario(inv,'Revisar inventário');
 ret:=public.erp_retificar_custo(null,b,'REV-LOTE','Consumo incorreto');
 if not exists(select 1 from public.erp_retificacoes_custos where id=ret and custo_lote_id=b and jsonb_array_length(consumos_anteriores)=1) then raise exception 'Histórico ausente';end if;
 x:=false;begin perform public.erp_vincular_cmv('34343434-1111-2222-3333-444444444444',b,1,'Custo retificado');exception when others then x:=true;end;
 if not x then raise exception 'CMV aceitou custo retificado';end if;
 q:=public.erp_previa_cmv_assistido('32323232-1111-2222-3333-444444444444');
 if jsonb_array_length(q->'alocacoes')<>0 then raise exception 'Prévia CMV sugeriu lote retificado';end if;
 q:=public.erp_previa_inventario('Lotes cozinha');
 if exists(select 1 from jsonb_array_elements(q) el where el->>'id'='31313131-1111-2222-3333-444444444444' and el->>'custo_ref' is not null) then raise exception 'Inventário sugeriu custo retificado';end if;
 perform public.erp_retificar_custo(null,a,'REV-LOTE-A','Consumo incorreto');
 ret:=public.erp_retificar_custo(c,null,'REV-COMPRA','Quantidade incorreta');
 x:=false;begin perform public.erp_receber_estoque(c,saldo,100,'Custo retificado');exception when others then x:=true;end;
 if not x then raise exception 'Entrada aceitou compra retificada';end if;
 novo:=public.erp_registrar_custo_compra('35353535-1111-2222-3333-444444444444',0,'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',4,1,'Quantidade corrigida');
 a:=public.erp_registrar_custo_lote('30303030-1111-2222-3333-444444444444',jsonb_build_array(jsonb_build_object('compra_id',novo,'quantidade',4)),0,0,'Consumo corrigido');
 if (select materiais from public.erp_custos_lotes where id=a)<>1 or (select count(*) from public.erp_custos_lotes where lote_id='30303030-1111-2222-3333-444444444444' and retificacao_id is null)<>1 then raise exception 'Custo corrigido incorreto';end if;
 if (select count(*) from public.financeiro_movimentos)<>inicio+1 or (select (el->>'quantidade')::numeric from jsonb_array_elements(public.erp_previa_inventario('Insumos cozinha')) el where el->>'id'='12121212-1212-1212-1212-121212121212') is distinct from saldo then raise exception 'Retificação mudou caixa ou estoque';end if;
end $$;
insert into public.erp_documentos_fiscais(id,direcao,modelo,numero,serie,chave_acesso,emitente_nome,emitente_documento,data_emissao,valor_total,origem,itens,xml_original)
values('37373737-1111-2222-3333-444444444444','Entrada','55','CUSTO-FECHA','1',repeat('86',22),'Fornecedor','12345678000199','2026-01-01',1,'XML','[{"descricao":"Compra teste","valorTotal":1}]','<fixture/>');
do $$declare c uuid;f uuid;b boolean:=false;begin
 c:=public.erp_registrar_custo_compra('37373737-1111-2222-3333-444444444444',0,'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',1,1,'Compra sintética');
 f:=public.erp_fechar_mes('2026-01-01','Fechamento teste de custo');
 begin perform public.erp_retificar_custo(c,null,'REV-FECHADO','Período fechado');exception when others then b:=true;end;
 if not b then raise exception 'Custo de competência fechada retificado';end if;
 perform public.erp_reabrir_mes(f,'Reabertura de teste');
 perform public.erp_retificar_custo(c,null,'REV-ABERTO','Compra revisada');
end $$;
select set_config('test.user_id','22222222-2222-2222-2222-222222222222',false);
do $$declare x boolean:=false;begin
 if exists(select 1 from public.erp_retificacoes_custos) then raise exception 'Retificações de custo expostas';end if;
 begin perform public.erp_retificar_custo(null,null,'Teste','Sem acesso');exception when others then x:=true;end;
 if not x then raise exception 'Não admin retificou custo';end if;
end $$;
reset role;

-- Mirror the two real kitchen stock representations and existing native audit.
alter table public.produtos add column updated_at timestamptz default now();
create table public.cozinha_estoque_marmitas(produto_id uuid primary key,estoque_200g integer not null default 0,estoque_300g integer not null default 0,estoque_400g integer not null default 0,updated_at timestamptz not null default now(),updated_by uuid,check(estoque_200g>=0 and estoque_300g>=0 and estoque_400g>=0));
create table public.cozinha_ajustes_estoque_marmitas(id uuid primary key default gen_random_uuid(),produto_id uuid not null,tamanho text not null,quantidade_anterior integer not null check(quantidade_anterior>=0),quantidade_nova integer not null check(quantidade_nova>=0),observacao text,ajustado_por uuid,created_at timestamptz not null default now());
insert into public.produtos(id,nome,tipo_produto,ativo,controle_estoque,estoque_200g,estoque_300g,estoque_400g) values('38383838-1111-2222-3333-444444444444','Marmita ajuste','marmita',true,true,4,7,6);
insert into public.cozinha_estoque_marmitas(produto_id,estoque_300g) values('38383838-1111-2222-3333-444444444444',7);
insert into public.cozinha_lotes_producao(id,quantidade_inicial,data_fabricacao,produto_id,tamanho,lote_codigo,data_validade,quantidade_disponivel) values
 ('39393939-1111-2222-3333-444444444444',8,(now() at time zone 'America/Sao_Paulo')::date,'38383838-1111-2222-3333-444444444444','300','EST-A',(now() at time zone 'America/Sao_Paulo')::date+30,3),
 ('40404040-1111-2222-3333-444444444444',5,(now() at time zone 'America/Sao_Paulo')::date,'38383838-1111-2222-3333-444444444444','300','EST-B',(now() at time zone 'America/Sao_Paulo')::date+30,4),
 ('41414141-1111-2222-3333-444444444444',2,(now() at time zone 'America/Sao_Paulo')::date,'38383838-1111-2222-3333-444444444444','300','EST-ZERO',(now() at time zone 'America/Sao_Paulo')::date+30,0);
insert into public.cozinha_transferencias_estoque values('42424242-1111-2222-3333-444444444444','38383838-1111-2222-3333-444444444444','300',now());
insert into public.cozinha_transferencia_lotes values('42424242-1111-2222-3333-444444444444','39393939-1111-2222-3333-444444444444',4);
\ir ../migrations/20261222170000_erp_ajustes_produtos.sql
set role authenticated;
select set_config('test.user_id','11111111-1111-1111-1111-111111111111',false);
do $$declare q jsonb;a jsonb;b jsonb;z jsonb;inv uuid;rar uuid;bloq boolean;begin
 q:=public.erp_previa_inventario('Lotes cozinha');
 select x into a from jsonb_array_elements(q) x where x->>'id'='39393939-1111-2222-3333-444444444444';
 select x into b from jsonb_array_elements(q) x where x->>'id'='40404040-1111-2222-3333-444444444444';
 select x into z from jsonb_array_elements(q) x where x->>'id'='41414141-1111-2222-3333-444444444444';
 if a->>'versao_origem' is null or b->>'versao_origem' is null or z->>'versao_origem' is null then raise exception 'Prévia sem versão ou lote recuperável ausente';end if;
 bloq:=false;begin perform public.erp_registrar_inventario('Lotes cozinha',jsonb_build_array(jsonb_build_object('id',a->>'id','quantidade_sistema',3,'contagem',4,'referencia','Teste versão','versao_origem','obsoleta')),'Prévia antiga');exception when others then bloq:=true;end;
 if not bloq then raise exception 'Prévia desatualizada aceita';end if;
 inv:=public.erp_registrar_inventario('Lotes cozinha',jsonb_build_array(jsonb_build_object('id',a->>'id','quantidade_sistema',3,'contagem',5,'referencia','Excesso','versao_origem',a->>'versao_origem'),jsonb_build_object('id',b->>'id','quantidade_sistema',4,'contagem',1,'referencia','Contado','versao_origem',b->>'versao_origem')),'Contagem acima da produção');
 bloq:=false;begin perform public.erp_aplicar_ajuste_produtos(inv,'Não transferido insuficiente');exception when others then bloq:=true;end;
 if not bloq then raise exception 'Aumento ressuscitou estoque transferido';end if;
 if exists(select 1 from public.erp_ajustes_inventario where inventario_id=inv) then raise exception 'Ajuste parcial executado';end if;
 perform public.erp_estornar_inventario(inv,'Nova conferência');
 inv:=public.erp_registrar_inventario('Lotes cozinha',jsonb_build_array(jsonb_build_object('id',a->>'id','quantidade_sistema',3,'contagem',4,'referencia','Contado','versao_origem',a->>'versao_origem'),jsonb_build_object('id',b->>'id','quantidade_sistema',4,'contagem',1,'referencia','Contado','versao_origem',b->>'versao_origem'),jsonb_build_object('id',z->>'id','quantidade_sistema',0,'contagem',1,'referencia','Unidade encontrada','versao_origem',z->>'versao_origem')),'Contagem conferida');
 rar:=public.erp_aplicar_ajuste_produtos(inv,'Correção física');
 if (select count(*) from public.erp_ajustes_produtos_itens where ajuste_id=rar)<>3 or (select sum(diferenca) from public.erp_ajustes_produtos_itens where ajuste_id=rar)<>-1 then raise exception 'Auditoria dos lotes incompleta';end if;
 bloq:=false;begin perform public.erp_aplicar_ajuste_produtos(inv,'Repetição');exception when others then bloq:=true;end;
 if not bloq then raise exception 'Dupla aplicação';end if;
 bloq:=false;begin perform public.erp_estornar_inventario(inv,'Apagar histórico');exception when others then bloq:=true;end;
 if not bloq then raise exception 'Inventário aplicado estornado';end if;
 -- Clear only the prior test snapshot, which predates product-version capture.
 select id into inv from public.erp_inventarios where escopo='Loja' and estornado_em is null and aplicado_em is null;
 if inv is not null then
  bloq:=false;begin perform public.erp_aplicar_ajuste_produtos(inv,'Snapshot anterior');exception when others then bloq:=true;end;
  if not bloq then raise exception 'Inventário legado sem versão aplicado';end if;
  perform public.erp_estornar_inventario(inv,'Nova contagem');
 end if;
 q:=public.erp_previa_inventario('Loja');
 select x into a from jsonb_array_elements(q) x where x->>'id'=md5('38383838-1111-2222-3333-444444444444:estoque_200g')::uuid::text;
 select x into b from jsonb_array_elements(q) x where x->>'id'=md5('38383838-1111-2222-3333-444444444444:estoque_300g')::uuid::text;
 inv:=public.erp_registrar_inventario('Loja',jsonb_build_array(jsonb_build_object('id',a->>'id','quantidade_sistema',4,'contagem',0,'referencia','Contado','versao_origem',a->>'versao_origem'),jsonb_build_object('id',b->>'id','quantidade_sistema',7,'contagem',9,'referencia','Contado','versao_origem',b->>'versao_origem')),'Contagem loja');
 perform set_config('test.inv_produtos',inv::text,false);
end $$;
reset role;
do $$begin
 if (select estoque_300g from public.cozinha_estoque_marmitas where produto_id='38383838-1111-2222-3333-444444444444')<>6 or (select sum(quantidade_disponivel) from public.cozinha_lotes_producao where produto_id='38383838-1111-2222-3333-444444444444')<>6 then raise exception 'Lotes e consolidado divergentes';end if;
 if (select count(*) from public.cozinha_ajustes_estoque_marmitas)<>3 or (select sum(quantidade_inicial) from public.cozinha_lotes_producao where produto_id='38383838-1111-2222-3333-444444444444')<>15 or (select sum(quantidade) from public.cozinha_transferencia_lotes where transferencia_id='42424242-1111-2222-3333-444444444444')<>4 then raise exception 'Histórico de produção ou transferência alterado';end if;
 if (select estoque_300g from public.produtos where id='38383838-1111-2222-3333-444444444444')<>7 then raise exception 'Ajuste da cozinha alterou loja';end if;
end $$;
-- Simulate a sale and replenishment to exactly the original balance: row version
-- must still invalidate the count, even if quantity is unchanged.
update public.produtos set estoque_300g=6 where id='38383838-1111-2222-3333-444444444444';
update public.produtos set estoque_300g=7 where id='38383838-1111-2222-3333-444444444444';
set role authenticated;
select set_config('test.user_id','11111111-1111-1111-1111-111111111111',false);
do $$declare inv uuid:=current_setting('test.inv_produtos')::uuid; a jsonb;b jsonb;q jsonb;rar uuid;bloq boolean:=false;begin
 begin perform public.erp_aplicar_ajuste_produtos(inv,'Saldo voltou à quantidade original');exception when others then bloq:=true;end;
 if not bloq or exists(select 1 from public.erp_ajustes_inventario where inventario_id=inv) then raise exception 'Movimento posterior não detectado';end if;
 perform public.erp_estornar_inventario(inv,'Recontagem');
 q:=public.erp_previa_inventario('Loja');
 select x into a from jsonb_array_elements(q) x where x->>'id'=md5('38383838-1111-2222-3333-444444444444:estoque_200g')::uuid::text;
 select x into b from jsonb_array_elements(q) x where x->>'id'=md5('38383838-1111-2222-3333-444444444444:estoque_300g')::uuid::text;
 inv:=public.erp_registrar_inventario('Loja',jsonb_build_array(jsonb_build_object('id',a->>'id','quantidade_sistema',4,'contagem',0,'referencia','Contado','versao_origem',a->>'versao_origem'),jsonb_build_object('id',b->>'id','quantidade_sistema',7,'contagem',9,'referencia','Contado','versao_origem',b->>'versao_origem')),'Contagem loja revisada');
 rar:=public.erp_aplicar_ajuste_produtos(inv,'Ajuste de SKUs');
 if (select count(*) from public.erp_ajustes_produtos_itens where ajuste_id=rar and lote_id is null)<>2 then raise exception 'Auditoria da loja incompleta';end if;
end $$;
select set_config('test.user_id','22222222-2222-2222-2222-222222222222',false);
do $$declare bloq boolean:=false;begin
 if exists(select 1 from public.erp_ajustes_produtos_itens) then raise exception 'Ajustes expostos';end if;
 begin perform public.erp_aplicar_ajuste_produtos(null,'Sem autorização');exception when others then bloq:=true;end;
 if not bloq then raise exception 'Não admin ajustou produtos';end if;
end $$;
reset role;
do $$begin
 if not exists(select 1 from public.produtos where id='38383838-1111-2222-3333-444444444444' and estoque_200g=0 and estoque_300g=9 and estoque_400g=6 and ativo and controle_estoque) then raise exception 'Ajuste de SKU alterou produto ou variante indevida';end if;
 if (select estoque_300g from public.cozinha_estoque_marmitas where produto_id='38383838-1111-2222-3333-444444444444')<>6 then raise exception 'Ajuste de loja alterou cozinha';end if;
end $$;
