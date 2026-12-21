import {describe,it,expect} from "vitest";
import {chaveValida,digits,normalizarDocumento,documentoFormatoValido} from "./erp-fiscal";
describe("validação local de chave fiscal",()=>{
  it("preserva letras de CNPJ e chave no novo formato",()=>{
    expect(documentoFormatoValido(normalizarDocumento("00.000.000/E08G-12"))).toBe(true);
    expect(chaveValida("42261200000000E08G12550010000001231000012342")).toBe(true);
  });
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
