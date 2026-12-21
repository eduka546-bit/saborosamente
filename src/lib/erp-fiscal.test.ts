import {describe,it,expect} from "vitest";
import {chaveValida,digits} from "./erp-fiscal";
describe("validação local de chave fiscal",()=>{
  it("valida dígito verificador sem confundir com autorização da SEFAZ",()=>{
    const base="4226121234567800019955001000000123100001234";
    const key=Array.from({length:10},(_,i)=>base+i).find(chaveValida);
    expect(key).toBeDefined();
    expect(key?.length).toBe(44);
    expect(chaveValida(key!.slice(0,-1)+((Number(key!.slice(-1))+1)%10))).toBe(false);
    expect(chaveValida("123")).toBe(false);
    expect(digits("12.345.678/0001-99")).toBe("12345678000199");
  });
});
