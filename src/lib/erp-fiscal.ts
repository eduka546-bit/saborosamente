export type ItemFiscal = {numero:string;codigo:string;descricao:string;ncm:string;cfop:string;unidade:string;quantidade:number;valorUnitario:number;valorTotal:number};
export type NotaFiscal = {direcao:"Entrada"|"Saída";modelo:"55"|"65"|"Outro";numero:string;serie:string;chave_acesso:string|null;emitente_nome:string;emitente_documento:string;destinatario_nome:string|null;destinatario_documento:string|null;data_emissao:string;valor_total:number;origem:"Manual"|"XML";protocolo_informado:string|null;itens:ItemFiscal[];xml_original:string|null;observacao:string|null;fornecedor_id:string|null;compra_id:string|null};
export const digits=(value:string)=>value.replace(/\D/g,"");
export const normalizarDocumento=(value:string)=>value.toUpperCase().replace(/[^A-Z0-9]/g,"");
export const documentoFormatoValido=(value:string)=>/^(?:[0-9]{11}|[A-Z0-9]{12}[0-9]{2})$/.test(value);
export function chaveValida(key:string){
  if(!/^[0-9]{6}[A-Z0-9]{12}[0-9]{26}$/.test(key))return false;
  let sum=0,weight=2;
  for(let i=42;i>=0;i--){sum+=(key.charCodeAt(i)-48)*weight;weight=weight===9?2:weight+1;}
  const remainder=11-sum%11;
  return Number(key[43])===(remainder>=10?0:remainder);
}
export function lerXmlFiscal(xml:string):NotaFiscal {
  if(new TextEncoder().encode(xml).length>2*1024*1024)throw new Error("XML maior que 2 MB.");
  if(/<!DOCTYPE|<!ENTITY/i.test(xml))throw new Error("XML com declaração de entidade não é aceito.");
  const parsed=new DOMParser().parseFromString(xml,"application/xml");
  if(parsed.getElementsByTagName("parsererror").length)throw new Error("XML inválido.");
  const group=(p:Element|Document,name:string)=>Array.from(p.getElementsByTagNameNS("*",name));
  const first=(p:Element|Document,name:string)=>group(p,name)[0];
  const val=(p:Element|undefined,name:string)=>p?first(p,name)?.textContent?.trim()??"":"";
  const nodes=group(parsed,"infNFe");
  if(nodes.length!==1)throw new Error("Selecione um XML individual de NF-e ou NFC-e.");
  const inf=nodes[0],ide=first(inf,"ide"),emit=first(inf,"emit"),dest=first(inf,"dest"),tot=first(inf,"ICMSTot");
  const key=inf.getAttribute("Id")?.replace(/^NFe/,"")??"";
  if(!chaveValida(key))throw new Error("Chave de acesso inválida.");
  const modelo=val(ide,"mod");
  if(modelo!=="55"&&modelo!=="65")throw new Error("Modelo fiscal não suportado.");
  const numero=val(ide,"nNF"),serie=val(ide,"serie"),documento=val(emit,"CNPJ")||val(emit,"CPF"),nome=val(emit,"xNome"),data=(val(ide,"dhEmi")||val(ide,"dEmi")).slice(0,10);
  const totalStr=val(tot,"vNF"),total=Number(totalStr);
  if(!numero||!serie||!nome||!documentoFormatoValido(documento)||!/^\d{4}-\d{2}-\d{2}$/.test(data)||!totalStr||!Number.isFinite(total)||total<0)throw new Error("Dados obrigatórios da nota estão ausentes ou inválidos.");
  const itens=group(inf,"det").map(d=>{
    const p=first(d,"prod");const q=Number(val(p,"qCom")),u=Number(val(p,"vUnCom")),v=Number(val(p,"vProd"));
    if(!p||!val(p,"xProd")||![q,u,v].every(Number.isFinite)||q<=0||u<0||v<0)throw new Error("Item de nota inválido.");
    return {numero:d.getAttribute("nItem")??"",codigo:val(p,"cProd"),descricao:val(p,"xProd"),ncm:val(p,"NCM"),cfop:val(p,"CFOP"),unidade:val(p,"uCom"),quantidade:q,valorUnitario:u,valorTotal:v};
  });
  if(!itens.length)throw new Error("Nenhum item encontrado.");
  if(key.slice(20,22)!==modelo||key.slice(22,25)!==serie.padStart(3,"0")||key.slice(25,34)!==numero.padStart(9,"0"))throw new Error("Chave de acesso não corresponde ao número, série e modelo.");
  const protocolo=first(parsed,"infProt");
  if(protocolo&&val(protocolo,"chNFe")!==key)throw new Error("Protocolo não corresponde à nota.");
  return {direcao:"Entrada",modelo,numero,serie,chave_acesso:key,emitente_nome:nome,emitente_documento:documento,destinatario_nome:val(dest,"xNome")||null,destinatario_documento:val(dest,"CNPJ")||val(dest,"CPF")||null,data_emissao:data,valor_total:total,origem:"XML",protocolo_informado:val(protocolo,"nProt")||null,itens,xml_original:xml,observacao:null,fornecedor_id:null,compra_id:null};
}
