# Financeiro real — primeira etapa

Área administrativa existente: /admin/financeiro. Mantém /admin/custos como simulador e /admin/financeiro/transacoes como histórico de pedidos. Não altera dados de pedidos ou estoque. Nenhuma conta, saldo real ou taxa é presumida.

## Antes de publicar
- Aplicar migration em ambiente de teste, verificar acesso com admin, custos, cliente e anônimo. Confirmar trilha de auditoria e validação de liquidação. Só então aplicar em produção.
- Executar npm run check; revisar interface desktop e mobile.
- Registrar contas e seus saldos na abertura do dia inicial, e conferir extratos. Registrar despesas e recebimentos reais; não importar pedidos como dinheiro automaticamente.
- Confirmar categorias, centros e operadores com a equipe. Uma transferência deve ser um lançamento único.
- Para a visão de resultado atual, evitar registrar simultaneamente recebimento bruto e líquido como receita. Registrar receita bruta e taxa separada quando ambas efetivamente ocorrerem.

## Próximas etapas
1. Plano de contas configurável, fornecedores, recorrências, parcelas e anexos de comprovantes.
2. Importação de extratos OFX/CSV, conciliação e prevenção de duplicidades. Recebíveis por pedido, divisão de pagamentos, liquidação, taxas efetivas e estornos.
3. Compras de insumos e custo histórico de estoque, consumo/CMV por produto, ficha técnica e perdas. Compras e CMV precisam permanecer distintos.
4. DRE gerencial, previsão de caixa, orçado x realizado, ponto de equilíbrio e margem por produto/canal. Separar investimentos, retiradas, empréstimos e tributos.
5. Fechamento de mês, exportação para contador, permissões financeiras específicas e consulta à auditoria.
