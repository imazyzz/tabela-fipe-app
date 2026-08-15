-- Analises de depreciacao sobre o dataset FIPE.
-- Rode uma de cada vez (no DBeaver, Cmd+Enter executa a query sob o cursor).


-- ===========================================================================
-- 0. BUSCAR UM MODELO  (rode esta ANTES da curva)
-- ===========================================================================
-- Descobre o nome exato como a FIPE grava, que quase nunca e o que a gente
-- digita ("VW - VolksWagen", nao "Volkswagen"). Copie o nome_modelo do
-- resultado para a query 1.
--
-- Usa o operador <% (word_similarity) do pg_trgm, que compara o termo contra
-- as PALAVRAS do nome e por isso tolera erro de digitacao: 'corola' encontra
-- 'Corolla XEi 2.0 Flex 16V Aut.'. O operador % (similarity), mais comum,
-- compara a string inteira e falharia aqui -- um termo curto tem similaridade
-- baixa com um nome longo, entao so acharia os modelos de nome curto.
-- O ILIKE no OR garante que substring exata sempre aparece, mesmo se a
-- similaridade ficar abaixo do limiar.

WITH busca AS (SELECT 'corola' AS termo)
SELECT v.codigo_fipe, v.nome_marca, v.nome_modelo, v.nome_combustivel,
       min(pa.ano_modelo) AS ano_ini,
       max(pa.ano_modelo) AS ano_fim,
       count(*)           AS anos_disponiveis,
       fipe.formata_brl(max(pa.valor_centavos)) AS valor_do_mais_novo
FROM fipe.precos_atuais pa
JOIN fipe.veiculos_completo v ON v.veiculo_id = pa.veiculo_id, busca b
WHERE b.termo <% v.nome_modelo
   OR v.nome_modelo ILIKE '%' || b.termo || '%'
GROUP BY 1, 2, 3, 4
ORDER BY word_similarity((SELECT termo FROM busca), v.nome_modelo) DESC,
         max(pa.ano_modelo) DESC
LIMIT 20;


-- ===========================================================================
-- 1. CURVA DE DEPRECIACAO DE UM MODELO
-- ===========================================================================
-- Quanto o veiculo retem do valor de novo conforme envelhece, medido no mes de
-- referencia mais recente. Troque apenas o texto da primeira linha.
--
-- PARTITION BY veiculo_id e essencial: uma busca como '%corolla%' casa varias
-- geracoes e versoes, e misturar elas numa curva so produz um resultado sem
-- significado. Particionando, cada versao ganha a propria curva. Confira a
-- coluna nome_modelo do resultado -- se aparecer mais de uma, refine a busca.

WITH busca AS (SELECT 'Corolla XEi 2.0' AS modelo),

curva AS (
    SELECT pa.veiculo_id, pa.nome_modelo, pa.ano_modelo,
           pa.ano_referencia - pa.ano_modelo AS idade,
           pa.valor_centavos
    FROM fipe.precos_atuais pa, busca b
    WHERE pa.nome_modelo ILIKE '%' || b.modelo || '%'
      -- ano_modelo NULL = zero km; fica de fora porque nao tem idade definida.
      AND pa.ano_modelo IS NOT NULL
      AND pa.valor_centavos > 0
)
SELECT
    nome_modelo,
    idade AS anos_de_uso,
    ano_modelo,
    fipe.formata_brl(valor_centavos) AS valor,
    -- Percentual sobre o exemplar MAIS NOVO existente desta versao, que so
    -- equivale a "% do valor de novo" se o modelo ainda for vendido zero km.
    -- Num modelo descontinuado (ex: Fit LX, fora de linha desde 2014) a base
    -- 100% e um carro ja com 12 anos -- a curva continua valida, mas e relativa.
    -- Compare a coluna idade com 0 para saber em que caso voce esta.
    round(100.0 * valor_centavos
          / first_value(valor_centavos) OVER (PARTITION BY veiculo_id ORDER BY idade),
          1) AS pct_do_mais_novo,
    -- Taxa ANUALIZADA, nao a diferenca bruta: a serie tem buracos (nem todo
    -- modelo existe em todo ano), e sem dividir pelo intervalo um salto de 2
    -- anos seria lido como perda de 1 ano. Daria um numero otimista e errado.
    round(((valor_centavos::numeric
            / lag(valor_centavos) OVER (PARTITION BY veiculo_id ORDER BY idade))
           ^ (1.0 / NULLIF(idade - lag(idade) OVER (PARTITION BY veiculo_id ORDER BY idade), 0))
           - 1) * 100, 1) AS perda_anual_pct
FROM curva
ORDER BY nome_modelo, idade;


-- ===========================================================================
-- 2. RANKING: QUAIS MODELOS SEGURAM MELHOR O VALOR EM 5 ANOS
-- ===========================================================================
-- Esta e a analise com valor comercial: compara a retencao de valor entre
-- modelos, e nao a variacao de preco de um modelo no tempo. Como todos os
-- precos vem do MESMO mes de referencia, a inflacao afeta os dois lados da
-- divisao e se cancela -- o numero e real, nao nominal.

WITH pares AS (
    SELECT
        novo.nome_marca,
        novo.nome_modelo,
        novo.valor_centavos  AS valor_novo,
        usado.valor_centavos AS valor_5_anos,
        round(100.0 * usado.valor_centavos / novo.valor_centavos, 1) AS retencao_pct
    FROM fipe.precos_atuais novo
    JOIN fipe.precos_atuais usado
      ON usado.veiculo_id = novo.veiculo_id
     AND usado.ano_modelo = novo.ano_modelo - 5
    WHERE novo.tipo_veiculo = 'carro'
      AND novo.ano_modelo = novo.ano_referencia   -- o "zero km" do ano corrente
      AND novo.valor_centavos > 0
      AND usado.valor_centavos > 0
)
SELECT nome_marca, nome_modelo,
       fipe.formata_brl(valor_novo)   AS novo,
       fipe.formata_brl(valor_5_anos) AS com_5_anos,
       retencao_pct
FROM pares
ORDER BY retencao_pct DESC
LIMIT 25;


-- ===========================================================================
-- 3. FILTRO DE RUIDO: REAJUSTE POR FORMULA vs. MERCADO
-- ===========================================================================
-- Veiculos sem transacoes suficientes recebem correcao por indice em vez de
-- preco medido. Isso aparece como variacao percentual identica repetida por
-- varios meses seguidos -- e contamina qualquer ranking de "maior valorizacao".
-- Rode isto ANTES de confiar em qualquer sinal de valorizacao.

WITH variacoes AS (
    SELECT p.veiculo_id, p.ano_modelo,
           p.ano_referencia * 12 + p.mes_referencia AS periodo,
           round(100.0 * (p.valor_centavos - lag(p.valor_centavos)
                 OVER (PARTITION BY p.veiculo_id, p.ano_modelo
                       ORDER BY p.ano_referencia, p.mes_referencia))
                 / NULLIF(lag(p.valor_centavos)
                 OVER (PARTITION BY p.veiculo_id, p.ano_modelo
                       ORDER BY p.ano_referencia, p.mes_referencia), 0), 2) AS var_pct
    FROM fipe.precos p
    WHERE p.ano_referencia >= 2025 AND p.valor_centavos > 0
),
-- "Gaps and islands": a diferenca entre as duas numeracoes so se mantem
-- constante enquanto a variacao nao muda, o que identifica cada sequencia
-- CONSECUTIVA. Contar simplesmente quantos meses tiveram a mesma variacao nao
-- serve -- +1,00% em meses espalhados pelo ano e coincidencia; +1,00% em 12
-- meses seguidos e formula.
ilhas AS (
    SELECT veiculo_id, ano_modelo, var_pct,
           row_number() OVER (PARTITION BY veiculo_id, ano_modelo ORDER BY periodo)
         - row_number() OVER (PARTITION BY veiculo_id, ano_modelo, var_pct ORDER BY periodo)
             AS ilha
    FROM variacoes
    WHERE var_pct IS NOT NULL AND var_pct <> 0
)
SELECT v.nome_marca, v.nome_modelo, i.ano_modelo,
       i.var_pct  AS variacao_repetida,
       count(*)   AS meses_consecutivos
FROM ilhas i
JOIN fipe.veiculos_completo v ON v.veiculo_id = i.veiculo_id
GROUP BY v.nome_marca, v.nome_modelo, i.ano_modelo, i.var_pct, i.ilha
HAVING count(*) >= 4       -- 4+ meses SEGUIDOS com a mesma variacao = formula
ORDER BY count(*) DESC, abs(i.var_pct) DESC
LIMIT 25;
