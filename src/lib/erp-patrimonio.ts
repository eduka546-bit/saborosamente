export type DadosDepreciacao={inicio_uso:string;baixa_em:string|null;custo_aquisicao:number;residual:number;vida_meses:number};
// Managerial convention: monthly straight line starting in the month of use,
// through the month preceding disposal. End cap and cumulative cents preserve cost.
export function depreciacaoAte(a:DadosDepreciacao,mes:string){
 const ix=(d:string)=>Number(d.slice(0,4))*12+Number(d.slice(5,7))-1;
 const inicio=ix(a.inicio_uso),fim=ix(mes);
 const ultimo=a.baixa_em?Math.min(fim,ix(a.baixa_em)-1):fim;
 const meses=Math.max(0,Math.min(a.vida_meses,ultimo-inicio+1));
 const base=Math.round(Number(a.custo_aquisicao)*100)-Math.round(Number(a.residual)*100);
 const acumulado=Math.round(base*meses/a.vida_meses);
 const anterior=Math.round(base*Math.max(0,meses-1)/a.vida_meses);
 const mensal=fim>=inicio&&fim===ultimo&&fim<inicio+a.vida_meses?acumulado-anterior:0;
 return {meses,acumulado:acumulado/100,mensal:mensal/100,valorLiquido:(Math.round(Number(a.custo_aquisicao)*100)-acumulado)/100};
}
