/** Batata inglesa cortada em quatro partes: somente receitas com arroz e batata rústica/inglesa. */
const normalizar = (nome: unknown) => String(nome ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().trim();
export function ehBatataInglesa(nome: unknown): boolean {
  return normalizar(nome) === "batata inglesa";
}
export function receitaComArrozEBatata(montagem: Array<{nome?: string}>): boolean {
  const nomes = montagem.map(m=>normalizar(m.nome));
  return nomes.some(n=>/^arroz\b/.test(n)) && nomes.some(n=>/^batata (rustica|inglesa)\b/.test(n));
}
export function batatasPorTamanho(peso: unknown): number {
  const tamanho = String(peso ?? "").trim().replace(/\s*g$/i,"");
  return tamanho === "200" ? 0.5 : tamanho === "300" ? 0.75 : tamanho === "400" ? 1 : 0;
}
export function batatasPorMontagem(montagem: Array<{nome?: string}>, quantidades: Record<string,number>): number {
  if (!receitaComArrozEBatata(montagem)) return 0;
  return ["200","300","400"].reduce((total,peso)=>total+Math.max(0,Number(quantidades[peso])||0)*batatasPorTamanho(peso),0);
}
export type ContagemBatatas = { batatasFracionadas?: number; gramasBatataPorcao?: number; quantidade?: number; quantidadeReceita?: number; manual?: boolean };
export function textoBatatasInteiras(qtd: number): string {
  const inteiras = Math.ceil(Math.max(0,qtd)-1e-9);
  return `${Math.max(0,inteiras).toLocaleString("pt-BR")} ${inteiras===1?"batata inteira":"batatas inteiras"}`;
}
/** O estoque permanece em gramas. Não presumir uma contagem física a partir de kg. */
export function notaBatatas(linha: ContagemBatatas): string {
  const qtd = Number(linha.batatasFracionadas)||0;
  if (!(qtd>0)) return "";
  return textoBatatasInteiras(qtd)+" para os pratos com arroz"+(linha.manual?" (planejamento original; conferir ajuste manual)":"");
}
/** Estimativa da compra em unidades, apenas se houver saldo em peso.
 * Reservamos primeiro a massa necessária às outras receitas de batata.
 */
export function notaCompraBatatas(linha: ContagemBatatas, saldoGramas: number): string {
  const qtd=Number(linha.batatasFracionadas)||0;
  const pesoPorcao=Number(linha.gramasBatataPorcao)||0;
  if (!(qtd>0)) return "";
  if (linha.manual || !(pesoPorcao>0)) return notaBatatas(linha)+"; conferir saldo em unidades";
  const pesoOutras=Math.max(0,(Number(linha.quantidade)||0)-pesoPorcao);
  const saldoParaPorcoes=Math.max(0,saldoGramas-pesoOutras);
  if (!(saldoParaPorcoes>0)) return textoBatatasInteiras(qtd)+" para os pratos com arroz";
  const falta=qtd*Math.max(0,1-saldoParaPorcoes/pesoPorcao);
  return "≈ "+textoBatatasInteiras(falta)+" para os pratos com arroz (confirmar estoque em unidades)";
}
