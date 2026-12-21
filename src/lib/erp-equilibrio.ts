export function pontoEquilibrio(fixo:number,preco:number,variavel:number,meta=0) {
 if (![fixo,preco,variavel,meta].every(v=>Number.isFinite(v)&&v>=0)) return null;
 const fc=Math.round(fixo*100),p=Math.round(preco*100),v=Math.round(variavel*100),m=Math.round(meta*100);
 const contribuicao=p-v;
 if (p<=0||contribuicao<=0)return null;
 const unidades=Math.ceil(fc/contribuicao),unidadesMeta=Math.ceil((fc+m)/contribuicao);
 return {contribuicao:contribuicao/100,margem:contribuicao/p,unidades,receita:unidades*p/100,unidadesMeta,receitaMeta:unidadesMeta*p/100};
}
