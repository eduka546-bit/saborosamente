import { describe, expect, it } from "vitest";
import { parsePilotConfig, maskPilotNumber } from "./pilot-config";
describe("IA 2.0 — configuração individual",()=>{
  it("aceita somente o número completo em modo silencioso",()=>{
    expect(parsePilotConfig({number:"5547999990000",mode:"shadow"})).toEqual({number:"5547999990000",mode:"shadow"});
  });
  it.each(["47999990000","+5547999990000","5547999990000,5547999990001","550999990000","",null])
    ("rejeita número inválido %s",number=>expect(parsePilotConfig({number,mode:"shadow"})).toBeNull());
  it("não permite enviar respostas reais por essa configuração",()=>{
    expect(parsePilotConfig({number:"5547999990000",mode:"reply"})).toBeNull();
  });
  it("pausa removendo o número anterior",()=>{
    expect(parsePilotConfig({number:"5547999990000",mode:"off"})).toEqual({number:null,mode:"off"});
  });
  it("exibe apenas o final do número",()=>{
    expect(maskPilotNumber("5547999990000")).toBe("••••0000");
    expect(maskPilotNumber(null)).toBeNull();
  });
});
