import type { Movimento } from "./financeiro-real";
export type RegistroExtrato={referencia:string;data:string;descricao:string;valor:number};
const date=(s:string)=>{
 let iso=s.trim();if(/^\d{2}\/\d{2}\/\d{4}$/.test(iso)){const [d,m,y]=iso.split("/");iso=y+"-"+m+"-"+d;}
 if(!/^\d{4}-\d{2}-\d{2}$/.test(iso)||!Number.isFinite(Date.parse(iso+"T00:00:00Z"))||new Date(iso+"T00:00:00Z").toISOString().slice(0,10)!==iso)throw Error("Data inválida: "+s);return iso;
};
function money(raw:string,br=false){
 const s=raw.trim();let value=s;
 if(br&&s.includes(",")){if(!/^[+-]?(?:\d+|\d{1,3}(?:\.\d{3})+),\d{1,2}$/.test(s))throw Error("Valor inválido: "+raw);value=s.replace(/\./g,"").replace(",",".");}
 if(!/^[+-]?\d+(?:\.\d{1,2})?$/.test(value))throw Error("Valor inválido: "+raw);
 const n=Number(value);if(!Number.isFinite(n)||n===0||Math.abs(n)>=1e12)throw Error("Valor inválido: "+raw);return Math.round(n*100)/100;
}
function validate(registros:RegistroExtrato[]){
 if(!registros.length||registros.length>1000)throw Error("Selecione um arquivo com 1 a 1000 transações.");
 const known=new Map<string,RegistroExtrato>();
 for(const r of registros){if(!r.referencia||r.referencia.length>300||!r.descricao||r.descricao.length>1000)throw Error("Identificador ou descrição inválida.");const existing=known.get(r.referencia);if(existing&&JSON.stringify(existing)!==JSON.stringify(r))throw Error("Identificador repetido com dados diferentes: "+r.referencia);known.set(r.referencia,r);}
 return registros;
}
export function parseOfx(text:string):RegistroExtrato[]{
 if(text.length>2_000_000||/<!DOCTYPE|<!ENTITY/i.test(text))throw Error("Formato de arquivo não aceito.");
 const contas=[...text.matchAll(/<BANKACCTFROM\b[^>]*>|<CCACCTFROM\b[^>]*>/gi)];
 if(contas.length!==1)throw Error("Exporte um extrato OFX individual de uma única conta.");
 const currency=text.match(/<CURDEF>\s*([^<\r\n]+)/i)?.[1]?.trim().toUpperCase();
 if(currency&&currency!=="BRL")throw Error("Somente extratos em reais são aceitos.");
 const get=(block:string,tag:string)=>block.match(new RegExp("<"+tag+">\\s*([^<\\r\\n]+)","i"))?.[1]?.trim()??"";
 const blocks=[...text.matchAll(/<STMTTRN>([\s\S]*?)<\/STMTTRN>/gi)];
 return validate(blocks.map((b)=>{
  const dt=get(b[1],"DTPOSTED").slice(0,8);
  if(!/^\d{8}$/.test(dt))throw Error("Data OFX inválida.");
  return {referencia:get(b[1],"FITID"),data:date(dt.slice(0,4)+"-"+dt.slice(4,6)+"-"+dt.slice(6,8)),descricao:[get(b[1],"NAME"),get(b[1],"MEMO")].filter(Boolean).join(" – ")||"Transação bancária",valor:money(get(b[1],"TRNAMT"))};
 }));
}
export function csvRows(text:string,delimiter:string){
 const rows:string[][]=[];let row:string[]=[],field="",quoted=false;
 for(let i=0;i<text.length;i++){const char=text[i];if(char==='"'){if(quoted&&text[i+1]==='"'){field+='"';i++;}else if(quoted||field===""){quoted=!quoted;}else throw Error("CSV com aspas inválidas.");}else if(!quoted&&char===delimiter){row.push(field);field="";}else if(!quoted&&(char==="\n"||char==="\r")){if(char==="\r"&&text[i+1]==="\n")i++;row.push(field);if(row.some(x=>x.trim()))rows.push(row);row=[];field="";}else field+=char;}
 if(quoted)throw Error("CSV com aspas não fechadas.");row.push(field);if(row.some(x=>x.trim()))rows.push(row);return rows;
}
export function parseCsvExtrato(text:string):RegistroExtrato[]{
 if(text.length>2_000_000)throw Error("Arquivo acima do limite.");
 const rows=csvRows(text.replace(/^\uFEFF/,""),";");
 const header=rows.shift()?.map(x=>x.trim().toLowerCase());
 if(header?.join(";")!=="id;data;descricao;valor")throw Error("Use o layout CSV: id;data;descricao;valor");
 return validate(rows.map(r=>{if(r.length!==4)throw Error("Quantidade de colunas inválida.");return {referencia:r[0].trim(),data:date(r[1]),descricao:r[2].trim(),valor:money(r[3],true)};}));
}
export function dividirParcelas(valor:number,n:number){
 const cents=Math.round(valor*100);if(!Number.isInteger(n)||n<1||n>48||!Number.isFinite(valor)||cents<n)throw Error("Número de parcelas inválido.");
 const base=Math.floor(cents/n),rest=cents%n;return Array.from({length:n},(_,i)=>(base+(i<rest?1:0))/100);
}
export function impactoConta(m:Movimento,conta:string){
 if(m.status!=="Liquidado")return 0;
 const cents=Math.round(Number(m.valor)*100);
 return m.conta_id===conta?(m.tipo==="Receita"?cents:-cents):m.tipo==="Transferência"&&m.destino_id===conta?cents:0;
}
