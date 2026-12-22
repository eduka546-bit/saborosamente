# ERP SaborosaMente — mapa de implementação

A operação existente é a fonte dos dados de pedidos, clientes, fichas técnicas, estoque, produção, fornecedores e compras. Novos módulos devem integrar essas bases, e não criar cadastros paralelos.

## Entregas na branch
- Financeiro: contas, saldo inicial, pagamentos/recebimentos, transferências, classificação por centro/natureza, taxas, competência, exportação, histórico de alterações.
- Fornecedores: cadastro compartilhado com a cozinha e consulta às compras existentes.
- Fiscal de entrada/saída: registro manual ou importação XML individual de NF-e/NFC-e, conferência de chave/dados/itens, original disponível sob demanda, vínculo a fornecedor e compra existente, lançamento de conta a pagar individual e idempotente (valor integral da nota; parcelamentos e abatimentos ainda não tratados).
- Recorrências: modelos mensais e geração explícita de movimentos pendentes, mês a mês, sem dupla geração por modelo/mês. Valores são previsões até confirmação.
- Ainda não há integração SEFAZ, validação de assinatura, emissão de documento, baixa de estoque por XML, importação de extrato ou DRE completa.

## Sequência de desenvolvimento
1. Compras: cotação, pedido, recebimento parcial, conferência de NFs, devoluções, fornecedores com cadastro fiscal e condições, unidades e embalagens; vínculo item fiscal → insumo e conversão validada. Recebimento físico separado do fiscal e financeiro; custo histórico e lote/validade.
2. Financeiro: planos de contas editáveis, rateio por centro, parcelamentos, contas de cartão, anexos, orçamento, importação OFX/CSV, conciliação, recebíveis por canal, split, estornos, comissões e taxas efetivas. Não trazer vendas antigas como caixa liquidado sem evidência.
3. DRE e gestão: CMV por consumo/estoque, custo de produção histórico, perdas, inventário, depreciação, empréstimos e capital, tributos por competência, pró-labore/distribuição, fluxo projetado, análise de lucro por produto/canal, fechamento e bloqueio de período, exportação contábil.
4. Fiscal: escolher fornecedor emissor credenciado para PAF-NFC-e em SC ou processo formal de credenciamento; confirmar CNPJ/IE, regime e classificação fiscal de produtos com contador. Implementar homologação, emissão modelo 55/65 conforme operação, eventos de cancelamento, inutilização, rejeições, contingência, DANFE, XML e consulta de autorização. Certificados, CSC e segredos de API exclusivamente no backend/cofre; nunca colocar em código ou chat. Não confundir importação de XML com autorização ou emissão.
5. Operação: planejamento de produção, insumos, lotes, validade, desperdício, movimentações, tarefas, expedição, entregas, custos logísticos, compras e histórico de fornecedores. Integração PDV/site/P10 e futuras unidades/AMO.
6. Pessoas/controle: permissões por módulo e unidade, auditoria, aprovações, folha importada do contador, indicadores de equipe, manutenção preventiva e documentos.
7. Testes de integração: negócio, segurança e RLS em ambiente separado; comparação com relatórios atuais; migração de dados com relatório de divergências. Não lançar dados ou emitir documentos de produção sem validação.

## Fontes oficiais para próxima etapa fiscal
- SEF SC: https://www.sef.sc.gov.br/saiba-mais/nfc-e-nota-fiscal-de-consumidor-eletronica
- Credenciamento PAF: https://www.sef.sc.gov.br/servicos/solicitar-credenciamento-como-desenvolvedor-do-paf-nfce
- Portal NF-e: https://www.nfe.fazenda.gov.br/portal/

## Venda: comprovante e preparação fiscal
- Em PDV e Transações, o comprovante comercial imprime com "SEM VALOR FISCAL". A segunda via usa os itens reais do pedido e impressão/PDF pelo navegador. Preserva a impressão operacional existente.
- A tela de documentos da venda cria um único rascunho interno por pedido entregue, modelo 55 ou 65, com valores/itens copiados do banco. Não atribui série, numeração, chave, QR code ou protocolo fiscal, não transmite e não emite.
- Antes de liberar emissão: configurar emitente e certificado via backend, credenciamento e provedor conforme as regras de SC, classificação tributária validada, revisão dos dados do destinatário e pagamentos, homologação, controle de duplicidade de documentos já emitidos externamente, autorização e eventos fiscais. Só disponibilizar DANFE após retorno oficial válido.

## Onboarding MEI → Simples Nacional
- Em SC, o MEI elegível com IE e conta Gov.br prata/ouro pode emitir NF-e/NFC-e via Nota Fiscal Fácil (NFF), sem comprar certificado ou sistema de emissão. Importar os XML ao ERP; não há API NFF integrada.
- Cadastro de emitente por CNPJ sem substituição de identidades, histórico de regime por vigência, classificação por produto/operação/regime e receita bruta mensal declarada para acompanhamento. Não presumir que toda receita consta no site ou que nova inscrição reinicia obrigações anteriores.
- O indicador de teto usa referência legal exclusivamente de 2026 e destaca lacunas. Para exercício futuro, conferir norma vigente e demais requisitos de enquadramento. Não é cálculo de tributos, regularização trabalhista ou desenquadramento automático.
- Fonte: https://www.sef.sc.gov.br/orientacoes/nff-nota-fiscal-facil-mei-microempreendedor-individual
- Referência de teto: https://www.gov.br/memp/pt-br/teto-do-mei
- CNPJ alfanumérico e chave: https://www.gov.br/receitafederal/pt-br/acesso-a-informacao/acoes-e-programas/programas-e-atividades/cnpj-alfanumerico

## Recebíveis e conciliação
- Geração explícita de parcelas pendentes por pedido entregue, valor total preservado, uma geração por pedido. Conferir lançamentos manuais anteriores antes de gerar.
- Baixa de parcela por data e conta confirmadas, taxa efetivamente retida registrada separadamente. Extrato não cria movimentos.
- Importação individual OFX ou CSV padronizado com ID estável; confirmação de conta pelo operador. Os registros repetidos com mesmos dados são ignorados; divergência de ID rejeita o lote.
- Conciliação exata por conta, data e soma líquida, incluindo repasse agrupado; desfazer com motivo preserva histórico. Movimentos conciliados têm dados contábeis bloqueados até revisão.
- Ainda pendente: captura automática de APIs adquirentes/Open Finance, conciliação parcial de repasses, reversão/estorno de recebível já liquidado, vínculo de capturas históricas manuais, detecção de pedidos cancelados após pagamento e geração coletiva de recebíveis com revisão. Nenhum destes fluxos é presumido como concluído.

## Compras e custos de produção
- Vincular cada item de nota XML de entrada a um ingrediente existente, com quantidade recebida convertida para kg/L/un e custo total de aquisição conferido, inclusive alocação de frete/descontos. Uma alocação por item; total alocado limitado ao total da nota.
- Custo histórico por lote existente: consumir quantidades realmente usadas de compras específicas, sem exceder saldo de custo não alocado, informar embalagem e outros custos diretos comprovados; custo por unidade calculado sobre quantidade inicial do lote. Arredondamento cumulativo conserva o valor de aquisição. Lotes e custos são imutáveis nesta etapa.
- Consulta ao estoque físico existente separada do saldo alocável de custos. Não atualizar estoque, preço de ingrediente, compras antigas, contas a pagar ou DRE automaticamente. Validação de atendimento à receita e captura de consumos da cozinha ainda pendentes; também pendem retificação de custos, compras sem XML, entradas físicas, perdas, inventário valorizado, CMV por venda/lote e rateio completo de indiretos.
- Os testes SQL executam em PostgreSQL descartável com schema mínimo das tabelas existentes, incluindo controle de acesso, prevenção de duplicidade, excesso de consumo e preservação do valor total.

## Entradas de estoque, CMV e prévia de DRE
- Entrada física explícita, vinculada ao custo de compra XML, conversão kg→g quando necessário, bloqueio de duplicidade e saldo anterior conferido. Usa estoque físico existente e movimento de entrada; não cria pagamento. Valor total anterior confirmado pelo operador; calcula fotografia do custo médio por kg/L/un. Não altera preços de referência dos ingredientes.
- Estorno físico somente se nenhuma alteração de estoque ocorreu desde a entrada e compra ainda não foi consumida em custeio. Mantém histórico com motivo.
- Amplia restrição do tipo de movimentação para entrada de compra, perda e estorno (rotinas antigas já mencionavam entrada/perda, mas o banco não permitia esses valores). A antiga RPC de compra tem outra divergência de schema e não é usada por este fluxo; revisar separadamente.
- Vínculo manual de item normalizado de pedido entregue ao lote custeado do mesmo produto, data compatível e quantidade limitada ao saldo de item/lote. Gramatura precisa ser conferida pelo operador; itens sem produto vinculado não são elegíveis. Estorno auditado. Não movimenta estoque.
- Prévia parcial DRE: receitas/despesas lançadas por competência, exclui compras de ingredientes/embalagens para incluir CMV confirmado (materiais+embalagens) sem duplicidade, sinaliza pedidos com algum vínculo e discrepâncias de status. Outros custos diretos apresentados separadamente, pois podem já estar nas despesas. Não é fechamento contábil; falta cobertura integral de vendas, tratamento de ativos/tributos, rateio e bloqueio do período.

## Fechamento gerencial
- Mês anterior completo: confirmação explícita, retrato imutável de receitas, despesas, caixa e CMV confirmado; bloqueio de novos lançamentos e alterações monetárias da competência/caixa e do CMV. Reabertura mediante motivo, com histórico.
- Liquidação simples em mês futuro pode ocorrer mantendo a competência fechada (taxa nova ou outra alteração com competência fechada exige reabertura e revisão). Fechamento não bloqueia pedidos/cozinha, não substitui balanço ou obrigação fiscal, nem certifica completude dos lançamentos. Mudanças externas de situação do pedido podem alterar consultas correntes, mas o retrato permanece preservado.
- Projeção de caixa consolidada em 30/60/90/180/365 dias com vencimentos registrados, atrasados no mês atual, saldos iniciais futuros excluídos, valores sem conta identificada destacados, sem antecipar vendas ou despesas não lançadas.

## Rateio, patrimônio e rentabilidade
- Rateio de uma despesa indireta da cozinha/compartilhada já registrada, proporcional às unidades dos lotes custeados selecionados no mesmo mês; conserva centavos, uma alocação ativa por despesa, proteção contra alteração da despesa e estorno auditado. Não cria novo lançamento, não duplica despesas na DRE. Critério e cobertura são conferidos manualmente; não é rateio automático por consumo de energia, hora ou gramatura.
- Cadastro patrimonial com identificação, custo, residual, vida útil escolhida, datas, vinculação opcional a aquisição registrada, manutenção e baixa auditadas. Depreciação linear gerencial em meses, não contabilizada automaticamente; correção de registros e critérios fiscais/contábeis precisam revisão.
- Relatório agregado de pedidos entregues por mês de criação, cidade e origem, sem dados pessoais individuais; por item normalizado mostra valor bruto antes de ajustes do pedido, cobertura do CMV, rateio indireto e outros diretos informativos. Diferença bruta só quando cobertura e preço completos; não apresenta lucro líquido por produto. Pedidos sem itens normalizados e sem valor destacados.

## Pessoal
- Cadastro interno de pessoas, função, centro, início e inativação auditada. Sem documentos pessoais ou dados bancários.
- Rubricas mensais confirmadas com base em folha/comprovante (salário, extras, benefícios, encargos, férias, 13º, rescisão, provisões e outros). Escolha entre registro informativo, vínculo exato a despesa existente ou geração explicitamente confirmada de conta a pagar. Provisões gerenciais não geram pagamento. Proteção de duplicidade por pessoa/mês/rubrica, reabertura necessária em meses fechados, estorno com revisão do lançamento associado.
- Não calcula folha oficial, férias, encargos, tributos ou obrigações trabalhistas; integração com contador/eSocial e retificações formais são etapas externas. Conferir valores sem duplicar rubricas; não inclui automaticamente provisões na DRE.

## Orçamento e ponto de equilíbrio
- Metas mensais de receitas/despesas por categoria e centro, revisão auditada e bloqueio em mês fechado; compara com lançamentos registrados por competência e mostra valores sem meta.
- Simulador de ponto de equilíbrio e meta de resultado com preço líquido, custo variável e despesas fixas explicitamente confirmados; pode copiar fixos registrados, não presume custo completo, não é resultado realizado.

## CMV assistido e consultas delegadas
- Sugestão transacional de vínculo de CMV por pedido entregue: produto, peso explícito na observação, lote custeado e transferências registradas antes da venda; ordem por validade, saldo desconta alocações anteriores. Não inventa lote se não houver transferência; pendências aparecem separadas. Confirmação explícita e revalidação da proposta no servidor. A gramatura conhecida também protege novos vínculos manuais. Não executa baixa física ou inferência histórica automática.
- Portal de consulta de produção agregada, estoque físico e vendas agregadas, acesso individual apenas para contas com papéis existentes de cozinha/custos e autorização específica. Verificação de função e autorização a cada RPC, revogação auditada, cliente comum não elegível. Dados financeiros detalhados, pessoal, fiscal e edição continuam admin-only. Não altera as permissões atuais dos administradores nem concede acesso automaticamente.

## Estornos de recebíveis e inventário valorizado
- Cancelamento explícito de parcelas não recebidas, sem caixa; estorno parcial/integral de recebível liquidado mediante comprovante, criando movimento contrário na data real e opcional devolução de taxa na mesma conta/data. Limita valor ao bruto e taxa efetivamente registrada, protege referência e histórico, respeita fechamento. Não aciona adquirente, nota fiscal, pedido ou estoque; retificação de devoluções já lançadas requer revisão específica.
- Inventário gerencial da cozinha por insumos ou lotes disponíveis: fotografia da quantidade registrada versus contada, custo por kg/L/un confirmado (referência histórica opcional), valor parcial e cobertura explícita. Não altera estoque e não duplica CMV/DRE. Um inventário ativo por data/escopo, estorno com motivo. Ajustes físicos e valorização contábil integral ainda pendentes; escopo loja na etapa seguinte.

## Inventário da loja
- Fotografia por produto e coluna real de saldo (200/300/400g); bebidas em unidades e complementos 150g usam a coluna-base 200g, sopas usam 400g. Inclui variações padronizadas de saldo zero e quaisquer saldos não zero fora do padrão para conferência. Combos excluídos, pois são ofertas sobre unidades físicas. Cada item guarda produto e coluna de origem, quantidade física, saldo anterior e custo confirmado.
- Sugestão de custo direto do lote histórico mais recente da mesma gramatura e produto, nunca confunde preço de venda com custo comprovado; valor permanece ausente até confirmação. Não rastreia quais lotes ainda estão fisicamente na loja, não altera estoque, nem lança DRE/CMV. Bloqueio breve do catálogo no registro para conferir saldos atuais; se ocupado, tentar novamente. Ajustes físicos e custo contábil integral continuam pendentes.

## Aplicação de divergências físicas de insumos
- Depois da captura de inventário, o administrador revisa e confirma separadamente as divergências dos insumos da cozinha. Só aceita a contagem ativa do dia, com versão original de todas as linhas contadas e competência aberta; bloqueia se qualquer saldo, unidade ou versão mudou, inclusive movimentação com saldo final igual. Aplicação integral e atômica dos itens divergentes, com movimentação assinada no histórico da cozinha e auditoria por item.
- Contagens anteriores à introdução da versão devem ser refeitas. Depois de aplicadas não podem ser estornadas; para corrigir, nova contagem (permitida no mesmo dia), preservando o histórico. Não inclui estoque de loja, lotes, sincronização do P10, baixa automática de custo nem lançamentos no caixa/DRE. Validar em ambiente de homologação antes de ativar.

## DRE gerencial classificada e reconciliada
- A tela CMV e DRE passa a demonstrar as vendas registradas, devoluções, CMV de materiais/embalagens confirmado, outras receitas operacionais, tributos, taxas e devoluções de taxas, entrega, despesas fixas/variáveis, depreciação registrada, resultado financeiro e outras rubricas explicitamente classificadas. Subtotais e percentuais sobre vendas registradas. Cálculo inteiro em centavos, por competência, incluindo pendentes e liquidados, excluindo cancelados/transferências.
- Compras de estoque e movimentos patrimoniais/financiamento explicitamente categorizados ficam fora da prévia de resultado, com ponte de reconciliação ao total dos lançamentos. Aquisições de equipamentos são tratadas como patrimoniais apenas com categoria explícita ou vínculo exato a bem cadastrado; casos ambíguos ficam em "a classificar" e entram no resultado parcial, nunca presumidos como lucro ou investimento. Novas categorias compartilham cadastro de lançamentos e orçamento.
- Mostra cobertura de unidades e pedidos, pedidos sem itens/valor, itens sem preço, vínculos não elegíveis, divergência agregada entre vendas registradas e pedidos entregues, e comparação do CMV por produto. Depreciação gerencial calculada e outros custos diretos disponíveis como informação (não somados automaticamente), rateio não contado em duplicidade. Exportação CSV por competência com demonstrativo, ponte, detalhamento de categorias e pendências.
- Continua uma DRE parcial: não substitui escrituração contábil; não garante todos os custos/receitas/tributos registrados, não carrega automaticamente depreciação, perdas, provisões ou impostos, e resultado pode mudar após correções.

## Liquidação e conciliação de repasses agrupados
- Na conciliação bancária, crédito positivo importado ainda sem vínculo pode ser liquidado contra 1–50 parcelas pendentes selecionadas manualmente. Operadora, referência estável, comprovante e taxa efetivamente retida por parcela (zero explícito se nenhuma) são obrigatórios. Bruto menos taxas deve coincidir exatamente com crédito da mesma conta/data. Validação atômica, competência aberta, pedido entregue e data anterior ou igual ao crédito; qualquer erro desfaz toda a operação.
- Reutiliza os registros de recebíveis e taxas reais existentes, concilia todos os movimentos em uma única operação, preserva histórico de repasse e itens, bloqueia referência/extrato/parcela duplicados e protege também liquidações sem taxa contra edição. Desfazer conciliação não desfaz liquidação; é possível reconciliar novamente pelos movimentos existentes, mas correção de liquidação confirmada requer procedimento específico.
- Não há integração automática com APIs de bancos/adquirentes ou leitura de arquivos proprietários; o fluxo usa OFX/CSV bancário existente e conferência explícita de comprovante de operadora. Não inicia transferências ou devoluções, não calcula taxas presumidas ou aloca diferenças. Validar com comprovantes reais em homologação.

## Preparação das integrações PagBank e Stone
- Aba Financeiro > Adquirentes com cadastro por CNPJ já existente em Config. fiscal, conta opcional, identificador externo imutável, status de solicitação informado, referência de titularidade e histórico. PagBank: USER EDI, API v3.00; Stone: cliente direto, API v2, StoneCode ou PaymentProfileId + PoiType. Não armazena chaves, senhas ou tokens. Nenhum cadastro novo é presumido.
- Vinculação expressa do ID externo da transação e parcela ao recebível, unicidade por estabelecimento e por recebível ativo, revogação motivada; nenhuma associação automática por valor e data, CNPJ titular confirmado pelo operador. A conta é uma referência de cadastro, não um isolamento completo do razão por CNPJ.
- Entrada de eventos normalizados por CSV conferido, idempotente por estabelecimento e referência externa, validação de valores e data, identificação de liquidações, cancelamentos, antecipações e chargebacks, correspondência de ID/parcela. Não é importador dos layouts nativos e não cria movimento financeiro. A fonte API deverá usar contrato adaptado após homologação com amostras oficiais e validação dos layouts.
- Próxima etapa: solicitar token EDI PagBank próprio do CNPJ e chave do Portal Stone do mesmo titular, configurar cofre/backend, implementar leitores com paginação e confirmação VALIDADO D-1 no PagBank; Stone API v2 por identificador, arquivo compactado, chave Basic Auth com x-user-type: client e controle seguro de redirecionamento. Verificar limites e layouts, reconciliação de repasses com extrato e observabilidade em homologação. Não executar consultas reais até a autorização/credenciais serem provisionadas de forma segura. Documentação oficial: https://developer.pagbank.com.br/docs/edi e https://conciliacao.stone.com.br/reference/overview-da-api-cliente-stone .

### Conferência de documentos fiscais externos
- A aba Fiscal › Conferência fiscal revisa XML processado NF-e/NFC-e por CNPJ cadastrado, valida chave, protocolo informado, ambiente de produção, modelo, número, série, data e total.
- Vinculação opcional de saída a uma venda entregue de mesmo total, com unicidade ativa e histórico de revisão. A igualdade de valores não prova a identidade da venda; o administrador confirma a referência.
- Não é validação de assinatura digital, consulta online de situação/cancelamento ou autorização oficial. Sem alterações em estoque, caixa ou faturamento. A revogação local não cancela NF.
- Uma venda com XML vinculado bloqueia novos rascunhos internos.

### Eventos fiscais externos
- Cancelamento: importação de XML processado individual com retorno, chave, protocolo da nota original, titular, sequência, ambiente e status informado conferidos. Não é assinatura validada nem consulta oficial.
- Devolução: associa NF-e conferida com finalidade informada 4 à nota original explicitamente referenciada no XML (cabeçalho ou item), mesmo CNPJ e direção oposta. Permite múltiplas devoluções/parciais sem presumir valores estornáveis ou quantidades devolvidas; nenhum caixa ou estoque é alterado.
- O histórico inclui origem, operador, protocolo e revisão motivada; bloqueia duplicidades ativas e protege conferências associadas. Um evento de cancelamento externo aparece na venda vinculada e impede novas associações de devolução enquanto a evidência estiver ativa. Revisar vínculo não cancela nem restabelece qualquer documento perante a SEFAZ.
- Ainda não transmite eventos, não consulta situação fiscal em tempo real, não valida assinatura ou regras fiscais por operação. Fonte de leiaute: MOC NF-e/NFC-e e NT 2025.002 (referências a nível de nota ou item).

### Perfis de preparação e pré-validação fiscal
- Aba Fiscal › Emissor fiscal: perfis versionados de preparação para homologação, separados por CNPJ/modelo, série planejada sem reserva, fornecedor planejado, referência não secreta de credenciamento/CSC, validade informada do certificado e referência de revisão. Arquivamento motivado e histórico; nenhum segredo, chave privada ou token deve ser informado.
- Revisão local de rascunho por regime vigente (MEI CRT indicativo 4; Simples CRT indicativo 1, sujeito a confirmar regras e enquadramento), classificação dos itens por operação/vigência, CNPJ ativo informado, dados cadastrais, destinatário/modelo, data da venda e comparação do total e dos itens atuais. Sem preenchimento presumido de classificações ou tributos. Detecta ausência de dados e preserva a fotografia de cada revisão; exportação JSON interna, não XML oficial.
- Limites: não valida integralmente CFOP, NCM, CST/CSOSN, ICMS, PIS/COFINS, IBS/CBS, endereço do destinatário, descontos, frete ou meios de pagamento, nem credenciamento, CSC, validade criptográfica, certificado ou XSD. Mesmo sem pendências nas verificações implementadas, não há autorização para emitir. Próximo passo é selecionar integrador habilitado em SC e implementar cálculo/documento fiscal e integração real em homologação.
- Referências: SEF/SC NFC-e https://www.sef.sc.gov.br/saiba-mais/nfc-e-nota-fiscal-de-consumidor-eletronica ; NT 2024.001 CRT-MEI do Portal NF-e.

### Composição comercial e memória tributária
- Aba Fiscal › Composição fiscal: baseada no rascunho pré-validado, confere itens atuais e total comercial, informa explicitamente frete, descontos, outros acréscimos e troco. Rateio proporcional por valor bruto de item com diferenças cumulativas de arredondamento em centavos. Confere pagamentos declarados (inclusive mistos/a prazo); não confunde composição com recebível liquidado. Cashback e descontos originais aparecem como referência, sem tratamento presumido.
- Memória por item/tributo (ICMS, ICMS-ST, FCP, IPI, PIS, COFINS, IBS estadual/municipal, CBS, IS): base × alíquota informadas, valor informado ou não aplicável informado com fonte/revisão. Mantém cada versão e distingue ausência de informação de valor zero. Nenhuma alíquota/regra legal é inferida, nenhum total de tributos é adicionado ao comercial automaticamente.
- Ainda não calcula o total fiscal oficial, incidência, bases legais, créditos, benefícios, reduções, ST, reforma tributária, validação de XML ou autorização. A NT 2026.008 altera a composição do total fiscal em relação a versões anteriores; a integração futura deverá aplicar o leiaute vigente e validar com o integrador/contador. Nenhum movimento financeiro ou ajuste de estoque é gerado.

### Controle de homologação fiscal externa
- Aba Fiscal › Homologação fiscal: pacote JSON interno versionado, com CNPJ/modelo, composição, classificações, pagamento e última memória tributária de cada item/tributo, vNF informado pelo responsável. Não é formato de nenhum provedor; omite dados pessoais do destinatário, não inclui segredos e não gera chave/número/XML fiscal. Memória fiscal ausente e pendências da pré-validação impedem marcar envio externo.
- Estados auditados de preparação, envio externo informado, processamento, rejeição informada, resultado incerto, arquivamento de preparações/rejeições e evidência de autorização de teste. Bloqueia solicitação pendente duplicada, reenvio em estado incerto e referências externas reutilizadas. Alterações nas memórias após preparação exigem novo pacote.
- XML processado de homologação externo: conferência estrutural de tpAmb=2, CNPJ, modelo, série planejada, chave/dígito, protocolo/status informado e vNF revisado. Sem validação de assinatura, consulta online, identidade integral dos itens ou autenticação do integrador. Não importa o documento para produção, não cria conta, não baixa estoque, nem declara autorização oficial.
- Próximo bloqueio real: escolha/contratação de integrador habilitado e contrato de API/documentação, credenciais em cofre, validação do XML/XSD e testes com retorno autenticado. Em SC, para NFC-e confirme vínculo com desenvolvedor PAF credenciado conforme Ato DIAT 54/2026 e portal SEF/SC. Não usar pacote interno como payload de API.

### Retificação de baixas financeiras
- Corrige apenas registro incorreto, individualmente ou por repasse completo; não devolve dinheiro nem altera o pedido.
- Exige referência, motivo, ausência de conciliação ativa ou estorno e períodos abertos. Preserva snapshots, cancela taxas antigas, reabre parcelas e permite nova liquidação com o comprovante correto.
- Repasse histórico permanece para auditoria, separado de um novo repasse ativo; privilégios impedem alteração direta dos vínculos e movimentos de recebíveis.

### Retificação de estornos e cancelamentos
- Corrige cancelamento ou estorno registrado por engano; não solicita devolução, cobrança ou ajuste fiscal/estoque.
- Reabre a parcela cancelada ou cancela somente os movimentos de devolução incorretos, inclusive taxa estornada, preservando a baixa original.
- Exige referência, motivo e período aberto; bloqueia estorno conciliado e preserva registro e fotografias anteriores. Somente registros ativos contam para o limite de estornos; permite novo registro conferido.

### Retificação de custos de aquisição e produção
- Arquiva a fotografia de custo de compra ou lote incorreta, com motivo e referência, sem editar notas, transferir dinheiro ou alterar estoque físico. O mesmo item/lote pode ser recusteado com uma nova fotografia ativa.
- Exige competência aberta, bloqueia entradas físicas, lotes consumidores, CMV, rateios ou inventários valorizados potencialmente dependentes ativos. A retificação não reescreve outros custos históricos: se a retirada deslocar centavos alocados a outros lotes, revise os consumos posteriores primeiro.
- Novas entradas, CMV manual/assistido, rateios, estoque valorizado e agregações de produção usam somente registros ativos; histórico permanece disponível.

### Ajuste físico auditado de produtos acabados
- Contagem por lote de cozinha ou SKU de loja, com versão das linhas na prévia e no registro. Alteração posterior, mesmo com saldo final idêntico, invalida a aplicação. Inventários antigos sem versão exigem nova contagem.
- Aplicação separada no mesmo dia, admin-only e atômica. Na cozinha, valida o total de lotes contra o saldo consolidado e atualiza ambos, com log nativo por ajuste. Aumento só até a quantidade inicial não transferida e sem aumentar lote vencido; unidades sem lote conhecido usam entrada existente, não custo fictício.
- Na loja, somente coluna de estoque por tamanho válida com controle ativo. Não altera preço, ativação, outros tamanhos, pedido, transferência, produção ou movimentação financeira. Histórico aplicado é imutável; correção exige nova contagem.
