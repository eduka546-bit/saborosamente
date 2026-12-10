/** Classificação conservadora: saudações comerciais/ausência, não um simples "oi". */
export function respostaAutomaticaExterna(msg:any):boolean {
  if(msg?.role!=="user" || msg?.tipo_interacao) return false;
  if(msg.automatica_externa===true) return true;
  const t=String(msg?.content??"").normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase();
  if(/\b(quero (comprar|pedir|o cardapio|fazer um pedido)|gostaria de comprar|quanto custa|qual o valor|voces entregam)\b/.test(t))return false;
  return /\b(mensagem automatica|resposta automatica|mensagem de ausencia|assistente virtual|atendimento automatizado|obrigad[oa] por (entrar em contato|seu contato|nos contatar)|agradecemos (o|seu) contato|agradecemos por entrar em contato|estamos (fora do horario|ausentes|indisponiveis)|nosso horario de atendimento|retornaremos (em breve|assim que possivel|no proximo expediente)|em breve (retornaremos|um atendente|responderemos)|sua mensagem sera respondida|aguarde (um|o) atendente|escolha uma das opcoes abaixo|digite o numero da opcao|selecione uma das opcoes|seu protocolo de atendimento)\b/.test(t)
    || (/\bbem[ -]?vind[oa]s? (ao|a|na|no|em|aqui)\b/.test(t)&&/(como (podemos|posso) (ajudar|atender|tornar)|feliz em te[- ]?l[oa]|prazer em (receber|atender)|sua visita|seu dia mais especial|nosso atendimento|em que (podemos|posso))/.test(t));
}
