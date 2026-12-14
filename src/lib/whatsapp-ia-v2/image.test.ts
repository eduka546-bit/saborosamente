import {describe,it,expect,vi} from "vitest";
import {interpretPilotImage} from "./image";
const bytes=new Uint8Array([255,216,255,217]);
const response=(value:unknown)=>new Response(JSON.stringify({status:"completed",output:[{type:"message",content:[{type:"output_text",text:JSON.stringify(value)}]}]}));
describe("IA 2.0 — visão restrita",()=>{
  it("retorna descrição visual sem identificadores comuns",async()=>{
    const fetcher=vi.fn(async()=>response({kind:"product",description:"Arroz e frango. Contato teste@example.com"}));
    expect(await interpretPilotImage(bytes,"image/jpeg",{apiKey:"fake",fetcher})).toEqual({kind:"product",description:"Arroz e frango. Contato [e-mail]"});
  });
  it.each(["payment","sensitive","unreadable"])("não propaga dados de %s",async kind=>{
    expect(await interpretPilotImage(bytes,"image/jpeg",{apiKey:"fake",fetcher:async()=>response({kind,description:"Não propagar dados bancários"})})).toEqual({kind});
  });
  it("rejeita formatos não permitidos e arquivos vazios",async()=>{
    const fetcher=vi.fn(async()=>response({kind:"other",description:"Objeto"}));
    await expect(interpretPilotImage(bytes,"image/svg+xml",{apiKey:"fake",fetcher})).rejects.toThrow("image_unsupported");
    await expect(interpretPilotImage(new Uint8Array(),"image/jpeg",{apiKey:"fake",fetcher})).rejects.toThrow("image_unsupported");
    expect(fetcher).not.toHaveBeenCalled();
  });
  it("rejeita classificação desconhecida",async()=>{
    await expect(interpretPilotImage(bytes,"image/jpeg",{apiKey:"fake",fetcher:async()=>response({kind:"confirmed",description:"Pago"})})).rejects.toThrow("image_invalid");
  });
});
