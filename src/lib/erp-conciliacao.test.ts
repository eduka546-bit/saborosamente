import { describe,it,expect } from "vitest";
import {parseCsvExtrato,parseOfx,dividirParcelas,impactoConta} from "./erp-conciliacao";
import type {Movimento} from "./financeiro-real";
describe("recebíveis e extratos",()=>{
 it("divide valores em centavos sem criar diferenças",()=>expect(dividirParcelas(100,3)).toEqual([33.34,33.33,33.33]));
 it("lê CSV com decimal brasileiro e sinal",()=>expect(parseCsvExtrato('id;data;descricao;valor\nA;21/12/2026;"Taxa; cartão";-1,50')[0]).toEqual({referencia:"A",data:"2026-12-21",descricao:"Taxa; cartão",valor:-1.5}));
 it("rejeita uma data inexistente e IDs divergentes",()=>{expect(()=>parseCsvExtrato("id;data;descricao;valor\nA;31/02/2026;X;10")).toThrow();expect(()=>parseCsvExtrato("id;data;descricao;valor\nA;2026-12-01;X;10\nA;2026-12-01;X;11")).toThrow();});
 it("lê OFX simples com FITID, sem gerar lançamento",()=>expect(parseOfx("<OFX><BANKACCTFROM><ACCTID>123</BANKACCTFROM><CURDEF>BRL<STMTTRN><DTPOSTED>20261221120000<FITID>A<TRNAMT>12.30<NAME>Repasse</STMTTRN></OFX>")[0]?.valor).toBe(12.3));
 it("considera as duas pontas da transferência",()=>{const m={tipo:"Transferência",status:"Liquidado",valor:50,conta_id:"a",destino_id:"b"} as Movimento;expect(impactoConta(m,"a")).toBe(-5000);expect(impactoConta(m,"b")).toBe(5000);});
});
