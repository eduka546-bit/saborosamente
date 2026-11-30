# Integração Pedidos10 — fase 1 (somente leitura)

O estoque de venda da SaborosaMente é a fonte da disponibilidade. A consulta `stock-snapshot.sql` foi executada com sucesso no Supabase. O reconciliador `plan-stock-sync.mjs` recebe essa consulta e um inventário de opções do Pedidos10 com status observado e associação revisada; retorna somente propostas de alteração. Não envia requisições ao Pedidos10.

## Regras

- TD01–TD28: 200, 300 e 400 g, inclusive nos três combos de escolha livre.
- SO01–SO12: 400 g; avulso e combos que já incluem sopas.
- CO01–CO06: 150 g (armazenado no campo estoque_200g).
- Quantidades menores ou iguais a zero: indisponível. Valores ausentes, duplicidade ou controle de estoque desativado: revisão manual.
- Identidade é o prefixo do nome e a gramatura, não EAN de codigo_integracao (há EANs repetidos). Cada associação deve ser revisada pelo nome completo e opção real. Estrogonofes TD10/TD11 com brócolis são oficiais; não confundir com antigos TD08/TD09. O TD27 tem duplicatas observadas no Pedidos10: não escolher automaticamente.
- Não alterar combos prontos, bebidas, opções de serviço, preços ou o estoque de origem nesta fase.
- Este planejador não considera um mapeamento incompleto como pronto para aplicação. canApply é sempre false.

## Próxima etapa

Conferir as associações do catálogo na extranet em uma sessão autorizada; registrar o identificador por produto/opção, canal, gramatura e status observado; verificar duplicatas e cobertura de todos os canais. Só depois implementar aplicação controlada por interface autorizada, com confirmação do estado atual, verificação posterior, registro de falhas e interrupção em caso de login expirado. Nenhuma credencial deve ser armazenada no código. Nada deve ser publicado em produção até validar a leitura e a disponibilidade, inclusive a baixa de estoque já existente, sem duplicações.

Exemplo de target (apenas formato, identificador fictício): `{codigo:"TD01",gramatura:200,channel:"avulso",optionId:"123",reviewed:false,active:true}`.
