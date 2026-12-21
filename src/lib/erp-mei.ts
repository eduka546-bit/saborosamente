/** Legal 2026 reference only; future annual limits must be confirmed before use. */
export function limiteMei2026(abertura:string,ano:number):number|null {
  if(ano!==2026 || !/^\d{4}-\d{2}-\d{2}$/.test(abertura))return null;
  const y=Number(abertura.slice(0,4)),m=Number(abertura.slice(5,7));
  if(m<1||m>12||y>ano)return null;
  return y===ano?6750*(13-m):81000;
}
export function receitaRegistrada(linhas:{mes:string;receita_bruta:number}[],ano:number,abertura:string,hoje:string){
 const inicio=abertura.slice(0,4)===String(ano)?Number(abertura.slice(5,7)):1;
 const fim=ano===Number(hoje.slice(0,4))?Number(hoje.slice(5,7)):ano<Number(hoje.slice(0,4))?12:0;
 const meses=Array.from({length:Math.max(0,fim-inicio+1)},(_,i)=>String(ano)+"-"+String(inicio+i).padStart(2,"0"));
 const registros=linhas.filter(l=>meses.includes(l.mes.slice(0,7)));
 return {total:registros.reduce((s,l)=>s+Math.round(Number(l.receita_bruta)*100),0)/100,ausentes:meses.filter(m=>!registros.some(l=>l.mes.startsWith(m))),registrados:registros.length};
}
