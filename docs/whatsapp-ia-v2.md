# IA SaborosaMente 2.0 — reconstrução independente

## Estado desta entrega
Núcleo de prévia e testes unitários (sem integração, envio ou persistência).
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
   e testar envio de voz em ambiente isolado. Hoje existe só decisão de formato.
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
