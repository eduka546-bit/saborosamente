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
