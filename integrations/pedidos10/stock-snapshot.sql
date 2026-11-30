-- Pedidos10: fonte de disponibilidade (somente leitura, sem alteração de estoque).
-- Os códigos de integração existentes são EANs; TD/SO/CO são prefixos dos nomes.
WITH catalogo AS (
  SELECT id, nome, substring(nome FROM '^(TD[0-9]{2}|SO[0-9]{2}|CO[0-9]{2})') AS codigo,
    tipo_produto, ativo, visivel_online, controle_estoque,
    estoque_200g, estoque_300g, estoque_400g, updated_at
  FROM public.produtos
  WHERE (tipo_produto = 'marmita' AND nome ~ '^TD[0-9]{2} - ')
     OR (tipo_produto = 'sopa' AND nome ~ '^SO[0-9]{2} - ')
     OR (tipo_produto = 'complemento' AND nome ~ '^CO[0-9]{2} - ')
), variantes AS (
  SELECT c.*, v.gramatura, v.quantidade
  FROM catalogo c
  CROSS JOIN LATERAL (VALUES
    (200, c.estoque_200g, c.tipo_produto = 'marmita'),
    (300, c.estoque_300g, c.tipo_produto = 'marmita'),
    (400, c.estoque_400g, c.tipo_produto IN ('marmita','sopa')),
    (150, c.estoque_200g, c.tipo_produto = 'complemento')
  ) v(gramatura, quantidade, aplicavel)
  WHERE v.aplicavel
), conferido AS (
  SELECT *, count(*) OVER (PARTITION BY codigo, gramatura) AS ocorrencias
  FROM variantes
)
SELECT codigo, gramatura, nome, id AS produto_id, quantidade,
  CASE
    WHEN ocorrencias <> 1 OR controle_estoque IS DISTINCT FROM TRUE OR quantidade IS NULL THEN 'REVISAR'
    WHEN ativo IS DISTINCT FROM TRUE OR visivel_online IS DISTINCT FROM TRUE OR quantidade <= 0 THEN 'INDISPONIVEL'
    ELSE 'DISPONIVEL'
  END AS disponibilidade_desejada,
  updated_at
FROM conferido
ORDER BY codigo, gramatura;
