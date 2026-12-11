# IA SaborosaMente 2.0 — reconstrução independente

## Estado desta entrega
Núcleo de prévia, adaptador OpenAI Responses, adaptador conservador de fatos comerciais, endpoint administrativo de simulação, adaptador de transcrição e 25 testes escritos. Ainda sem deploy, envio ou persistência. As integrações externas e a suíte precisam ser executadas e verificadas.
Nenhum webhook, campanha, configuração Meta, atendimento existente ou banco foi alterado.
A IA V2 não está ativada. Não usar com clientes reais nesta etapa.

## Arquitetura e próximos incrementos
1. Adaptador de modelo no servidor com saída estruturada, orçamento, timeout e métricas.
2. Adaptadores de catálogo, preços, disponibilidade, promoções, logística, ingredientes,
   nutrição e memória autorizada do cliente. Usar dados atuais, não textos fixos.
   O subtotal do núcleo é apenas uma prévia sem descontos/frete; o cálculo oficial
   deve ser obtido do sistema de pedidos antes de apresentar um total ao cliente.
3. Agregador de mensagens persistente, deduplicação entre requisições e controle
   de concorrência por conversa. O núcleo atual agrupa apenas o lote recebido.
4. Áudio e imagem: baixar mídia autorizada no servidor, validar tipo/tamanho,
   transcrever/interpretar, minimizar dados pessoais e controlar retenção.
   Voz sintética brasileira acolhedora, configurable e identificada como IA.
   Gerar áudio somente após validação, preferência e limites; preços, listas,
   pagamentos e resumo do pedido em texto. Confirmar formato aceito pela Meta
   e testar envio de voz em ambiente isolado. Já existem a decisão de formato e o adaptador de transcrição de arquivos autorizados, ainda não ligado ao webhook. A voz de saída requer Realtime API atual, validação de fidelidade ao texto aprovado e teste de formato Meta. Não iniciar uma integração nova com modelos TTS em descontinuação.
5. Rascunho de pedido persistido e confirmação explícita; revalidar estoque e
   valores imediatamente antes de criar pelo fluxo existente com idempotência.
6. Encaminhamento humano, cancelamento de marketing persistido e regras de frequência
   independentes do modelo. Nunca responder robôs. Revalidar modo humano e
   janela de atendimento imediatamente antes de qualquer envio.
7. Painel de simulação e revisão, qualidade, oportunidades, custos e atribuição de
   campanhas. Ignorar respostas automáticas nas métricas; distinguir conversão
   direta de associação temporal. Sem disparos autônomos de oportunidades.
8. Validação de texto livre contra fatos, identidade, consentimento e ações:
   nenhum resultado do modelo é confiável por si só. Testar injeção de prompt,
   isolamento entre clientes, alérgenos, descontos, concorrência e falhas de API.
9. Meta de 1.000 cenários, conversas completas e revisão humana, incluindo áudio.
   Testes de regressão no sistema antigo. Depois, piloto controlado, chave
   de ativação por conversa, modo silencioso e reversão. Não ativar sem aprovação.

## Proteções
- Não reaproveitar prompts e roteamento da IA antiga. Reutilizar fontes de dados,
  validações comerciais e infraestrutura que forem comprovadamente corretas.
- A camada do modelo não tem permissão para enviar mensagens ou escrever no banco.
- Dados do histórico precisam de minimização e verificação de identidade antes
  de chegar ao modelo. Nunca expor credenciais ou dados de outros contatos.
- O núcleo falha para revisão humana em vez de inventar respostas diante de falhas.
- As classificações de mensagens automáticas e reclamações precisam de validação
  independente; o núcleo ainda recebe sinais externos e não é detector completo.
- Revisar preço e estoque no texto livre antes de liberar envio. As verificações
  iniciais cobrem itens estruturados, não todas as afirmações em linguagem natural.
- Não publicar previews com dados reais ou segredos de produção.

## Simulador fase 2
- Função nova: whatsapp-ia-v2-simulador. Desligada por padrão; exige flag WHATSAPP_IA_V2_SIMULATOR_ENABLED=true e sessão administrativa validada no servidor. Não ativar antes de testar.
- Entrada: syntheticOnly=true, messages (1–10 mensagens fictícias), history (0–30), flags simuladas e preferência. Áudio/imagem ainda são representados por texto interpretado; não aceita mídia diretamente.
- Consulta somente dados comerciais atuais, sem histórico real de clientes. Não enviar dados pessoais na simulação; a minimização por padrões é parcial.
- Usa OpenAI Responses com JSON Schema estrito, store=false, modelo configurável (padrão gpt-5.4-mini). Sem ferramentas externas. A chave fica no servidor.
- Por segurança, rejeita uma tabela personalizada incompleta; quando nenhuma tabela personalizada existe, utiliza a tabela padrão canônica do checkout. Variantes esgotadas ou estoque incerto não entram na lista de sugestões. Sopas, complementos, bebidas, combos, personalizadas e condições finais de entrega exigem confirmação até integrar os cálculos específicos. O total do núcleo não é o preço final.
- Transcrição isolada via gpt-transcribe, português, arquivos até 16 MiB, sem persistência; ainda precisa integrar fluxo autorizado de mídia. Voz de saída ainda não implementada.
- Testes escritos: 17 do núcleo + 8 dos adaptadores. Não considerar aprovados sem CI concluído.
- Sem alteração das funções atuais, tabelas, secrets, campanhas ou configuração Meta.

## Piloto individual e laboratório (fase 3)
- Aba "IA 2.0 • Teste" nas configurações atuais; a aba antiga permanece. Simula vários turnos, mensagens consecutivas, tipo de entrada, voz sugerida, automação externa e modo humano. Não envia mensagens, não gera áudio real e não grava pedidos.
- A chave geral atual é verificada ANTES do modo por conversa no webhook. Portanto, mudar apenas o contato para modo IA com chave global desligada não habilita a V2.
- A nova política pura eligiblePilot exige flag dedicada, um número completo e exato da Meta definido no servidor, chave global explicitamente desligada, modo IA da conversa, texto com ID Meta, deduplicação confirmada, ausência de automação externa e lote sem outros remetentes. pilotStillCurrent revalida a política e a revisão da conversa antes de eventual envio.
- Política testada por 17 casos escritos, mas ainda não conectada ao webhook. Não habilitar chave geral para contornar. A futura ligação exige controle de concorrência persistente, janela de atendimento, registro de envio, cancelamento e validação de texto livre; nenhuma tentativa de entrega incerta será repetida.
- Não inserir número pessoal em código, GitHub ou configuração pública. O número será selecionado/confirmado pelo administrador e persistido de forma restrita ou configurado via secret no servidor.
- A aba nova depende da função whatsapp-ia-v2-simulador publicada e da flag de simulação; a função continua desativada por padrão. A IA atual não foi alterada.

## Cadência de retomada comercial (fase 4)
Política pura, sem agendamento ou disparo. Começa apenas com intenção comercial confirmada e consentimento válido. Os tempos são medidos a partir da última mensagem genuína do cliente: 45 min, 6h e 22h. Limite conservador de 23h e horários 09h–19h de Brasília; não recuperar contatos perdidos, não reiniciar a janela com mensagens enviadas pela empresa. Cliente que responde encerra a sequência antiga; nova sequência exige reavaliação.
- Carrinho ou produtos escolhidos: até 3 toques; interesse em preço: até 2; solicitação de cardápio: até 1; dúvida genérica ou ausência de interesse: nenhum.
- Bloqueia reclamação, humano ativo, pedido concluído, recusa, opt-out, falta de consentimento, mensagens automáticas e entrega incerta. Considera campanhas e outras retomadas no limite de contatos em 24h.
- Aguarda pelo menos 30 minutos da última resposta da empresa e 4h entre retomadas. Objetivo do segundo toque é trazer algo novo e útil; se não houver novidade verificável, não enviar. Terceiro toque sem pressão ou urgência falsa.
- Antes de integração real, implementar estado persistente por contato, trava/idempotência atômica, revalidação de consentimento e compras no envio, classificação confiável de respostas genuínas, coordenação com campanhas, revisão das políticas Meta vigentes e piloto restrito. Fora da janela não enviar mensagem livre nem iniciar template automaticamente.
- A política e os testes foram adicionados ao PR #76; não está ligada a cron, webhook ou campanhas.

## Piloto de texto integrado ao webhook (fase 5)
- Flags de servidor (ausentes = desligado): WHATSAPP_IA_V2_PILOT_ENABLED, WHATSAPP_IA_V2_PILOT_NUMBER (número completo exato da Meta), WHATSAPP_IA_V2_PILOT_SEND_ENABLED (separada). Nunca registrar número pessoal no GitHub.
- Mantém agente_config.ativo=false. Só conversa em modo ia, um evento de texto individual, deduplicação confirmada, mensagem mais recente com menos de 5 minutos. Mantém opt-out e filtro de robôs anteriores ao ramo. Não responde mídia nem lotes nesta etapa.
- Releitura de configuração, modo, remetente e histórico antes do envio. Resposta explicitamente identificada como teste. Não realiza pedidos, pagamentos, disparos, áudios nem retomadas. Histórico limitado a pares recentes de respostas marcadas do próprio piloto.
- Resultado registrado em agente_eventos, sem texto de proposta. Falha ou aceitação incerta nunca provoca reenvio automático. Aceite da API não equivale a entrega.
- Simulador e piloto compartilham leitura comercial somente no servidor. A validação de texto livre continua parcial. Ainda existe intervalo de corrida entre releitura e envio externo; antes de ampliar o piloto, implementar coordenação persistente com atendimento humano e outbox. Não ativar o piloto sem revisão e teste de integração.
- Não alterar conexão Meta, credenciais, chave geral ou número de teste sem autorização específica. A publicação do frontend não publica automaticamente as funções do Supabase.

## Conferência no ambiente real
- A consulta de leitura confirmou uma configuração de loja e ausência de override precos_marmita; o carrinho usa normalizarPrecosMarmita nesse caso. Ajustado o adaptador V2 para usar exatamente a mesma tabela padrão apenas quando não há override. A tabela personalizada incompleta segue bloqueada. Nenhum preço do banco foi alterado.
- O simulador da versão anterior (commit e6591c6) foi publicado no Supabase como função nova, com JWT obrigatório e flag de habilitação administrativa. Ele ainda precisa receber o patch de paridade após validação de CI.
- Webhook whatsapp-agent permanece na versão anterior de produção; flags e número do piloto não foram alterados.

## Laboratório administrativo — liberação
- A função de simulação tem JWT obrigatório e verifica a sessão e a função admin no banco antes de consultar catálogo ou modelo. Não utiliza históricos reais, não envia WhatsApp e não cria pedidos.
- A flag WHATSAPP_IA_V2_SIMULATOR_ENABLED passa a ser uma pausa explícita (false); por padrão o laboratório administrativo está disponível, independente da IA global. As flags de piloto e envio real permanecem desligadas por padrão.
- Diagnóstico autenticado (mode=diagnostics) consulta os dados comerciais, retorna quantidade de variantes, fonte dos preços, presença da configuração do modelo e estado do laboratório. Não chama a OpenAI, não retorna chaves ou registros privados. Chave presente não prova que o modelo responde.
- Compatibilidade CORS segue os cabeçalhos da função administrativa anterior.
- A consulta de schema no Supabase confirmou os campos necessários. Teste real de sessão administrativa e geração ainda requer interação do administrador.

## Piloto individual manual — fase 6
- O planejamento de agrupamento reúne fragmentos do mesmo remetente, aguarda 3,5 s de silêncio e limita a espera a 12 s. Dez testes aprovados no commit cdfe77b. Não conectado à fila do webhook; precisa de persistência/claim atômico.
- Migração 20261210214426 aplicada: tabela singleton restrita a service_role, RLS habilitado, sem acesso direto de anon/authenticated, inicializada em off. Não altera os registros de configuração existentes.
- O laboratório administrativo passa a ter "Teste com meu número". Autoriza somente um número completo já existente em whatsapp_conversas, confirmado pelo administrador como seu, por até 24 horas. A confirmação é declaratória, não autenticação de posse do telefone. Número nunca aparece em código ou retorno integral.
- Prévia individual solicitada manualmente: somente última mensagem textual real e recente (até 5 min), sem anexos, sem histórico anterior. Não ativa o modo IA da conversa e exige IA global desligada. Revalida autorização e estado da conversa antes de exibir. Não envia WhatsApp, não cria pedidos, não dispara campanhas. Use exclusivamente texto fictício sem dados pessoais.
- A interface antiga impede alterar o modo da conversa enquanto a IA geral está pausada. Esta prévia não exige alterar esse modo.
- Nenhuma modificação do webhook atual, de flags de envio real ou da conexão Meta. O envio automático individual ainda requer integração e teste de concorrência.

## Áudio no laboratório — fase 7
- Atualização do contrato gpt-transcribe: languages[] em vez de language, prompt de transcrição fiel e palavras-chave da marca e cidades. Compatibilidade com modelo anterior configurável. Referência: https://developers.openai.com/api/docs/guides/speech-to-text
- Upload administrativo exclusivamente de gravações fictícias próprias, até 2 MiB, com autorização já verificada, JSON limitado por leitura de bytes, MIME permitido e nenhum armazenamento no banco. A gravação é transmitida à OpenAI para transcrição. A resposta retorna texto para revisão antes de uma simulação (tipo audio).
- Nenhuma chamada à API Meta, envio de mídia, pedido ou alteração do webhook.
- Próxima etapa da voz de saída: integrar gpt-realtime-2.1-mini pelo Realtime API conforme a orientação atual da OpenAI, validar pronúncia, formato e preservação de conteúdo aprovado. Não usar o Speech API legado como base definitiva (modelos TTS antigos serão desligados em 06/01/2027). Referência: https://developers.openai.com/api/docs/guides/text-to-speech
- Validação do contrato com mocks; ainda exige teste autenticado real. Nenhuma síntese de voz entregue nesta fase.

## Síntese de voz no laboratório — fase 8
- Novo adaptador Realtime com gpt-realtime-2.1-mini, três vozes candidatas (marin, coral, shimmer), instruções de narração em português brasileiro, PCM 24 kHz e montagem WAV mono. Escolha final da voz após escuta; não há clonagem de voz.
- Função independente whatsapp-ia-v2-voz com JWT e verificação de admin, entrada fictícia explicitamente autorizada, 450 caracteres e 30 segundos de áudio no máximo, timeout de 35 segundos, sem consultas a históricos ou envio à Meta. Conexão WebSocket autenticada no servidor via ws fixado em 8.23.2; chave não é exposta no navegador.
- Recebe eventos response.output_audio.delta, response.output_audio.done, response.output_audio_transcript.done e response.done; rejeita erro, resposta incompleta, mudanças de conteúdo detectadas, áudio excedente ou partes divergentes. A comparação normalizada da transcrição emitida pelo próprio modelo é heurística, não comprovação independente do áudio.
- Painel com escolha de voz, texto fictício, consentimento explícito e player WAV. Identifica áudio sintético; resultado não é enviado ou gravado no banco. Pode consumir créditos.
- Referências: https://developers.openai.com/api/docs/guides/realtime-conversations e https://developers.openai.com/api/reference/resources/realtime/server-events.
- Dez testes novos escritos. Requer validação CI, bundling/execução Deno, teste real com sessão de admin, modelo disponível e escuta das vozes. Ainda não há conversão para formato de voz nativo do WhatsApp nem integração com webhook ou cadência. Não ativar envio real.

## Memória comercial e naturalidade — fase 9
- Núcleo de memória: identidade canônica exata (DDI/DDD, sem aproximar últimos dígitos ou presumir nono dígito), rejeita telefone conflitante; compras entregues até 180 dias, máximo 30; favoritos por frequência e estoque atual, sem informações pessoais no resumo. Último pedido inteiro somente se todos os itens forem reconhecidos e houver estoque suficiente. A integração de histórico real ainda não está ativa; fixture fictícia no laboratório utiliza catálogo atual, sem ler pedidos reais.
- Orientações do modelo tratam preferências como sugestões, não confirmação; não deduzem alergias, doenças ou restrições. Não alteram recompra silenciosamente. Onze testes de memória escritos.
- Quatro perfis de voz de teste: conversa, venda, dúvida e reclamação; prosódia acolhedora e natural em português brasileiro, sem locução publicitária, pausas artificiais, repetição ou risadas inventadas. Não altera o texto aprovado. Três vozes candidatas continuam disponíveis; três testes de perfis escritos.
- Interface oferece exemplos e avaliação local de naturalidade de 1 a 5. A nota não é persistida e não treina o modelo. A qualidade precisa ser verificada por escuta real; não declaramos uma voz definitiva.
- Sem mudanças no webhook, envio automático, campanhas ou Meta. Requer CI, publicação dos endpoints administrativos e teste real.

## Leitura de histórico real — fase 10
- Leitor separado de compras entregues nos últimos 180 dias, até 30 pedidos, consulta exata de representações de telefone conhecidas. Campos não reconhecidos não são aproximados. Dois telefones conflitantes, cadastro inválido, pedidos duplicados conflitantes e datas inválidas são rejeitados.
- A consulta de linhas ocorre apenas após validar os IDs de pedidos pertencentes ao número; gramatura ausente/ambígua, linha duplicada, falta de estoque ou truncamento não geram repetição parcial silenciosa.
- Adaptador Supabase interno e somente leitura, sem alterações de tabelas ou pedidos. Verificado o schema das colunas necessárias sem ler registros pessoais. Nove testes novos escritos.
- Ainda não conectado ao endpoint, webhook ou agente. Antes de disponibilizar histórico real, comprovar posse do número via mensagem de desafio recente e consentimento explícito do participante; autodeclaração administrativa não comprova posse. Testes atuais são sintéticos. Não ativar envio.

## Prova de posse do número — fase 11
- Desafio aleatório de 128 bits, hash SHA-256, validade de até dez minutos, limitado à validade da autorização individual. O participante copia a mensagem de verificação pelo próprio WhatsApp; não há disparo de código ou custo de mensagem iniciada pela empresa.
- Captura aceita somente evento original textual do número exato, conta comercial correta, timestamp e ID Meta válidos, após autenticação HMAC do webhook. Não confiar em histórico editável de conversa nem deduplicação como prova isolada: a tabela de dedupe não guarda o conteúdo original e o handler legado pode associar IDs extras ao primeiro remetente do lote.
- Prova vinculada ao administrador autenticado, número, revisão e expiração do piloto. Novo desafio/revisão ou desligamento invalidam o acesso. O código não é enviado ao modelo. O fluxo exige consentimento explícito.
- Portas de armazenamento requerem compare-and-set atômico contra revisão atual, desafio pendente, validade e ausência de prova anterior. Implementação em banco e integração ao webhook assinado ainda pendentes. Não instalar a captura antes de garantir que não altera outros fluxos.
- 15 testes sintéticos escritos, incluindo concorrência com store em memória, troca de número/admin, conta Meta errada, expiração, repetição e revogação. Não são testes de concorrência do banco real.
- Nenhuma modificação no banco ou função de produção nesta fase. Histórico real não acessado. A integração do histórico deve revalidar prova antes de ler e antes de retornar a prévia. 
