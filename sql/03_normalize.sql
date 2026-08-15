-- Normalizacao: fipe_staging.raw -> tabelas modeladas.
--
-- Roda DEPOIS do COPY. Tudo em INSERT ... SELECT, dentro do servidor: nenhuma
-- linha trafega pelo cliente.


-- ------------------------------------------------- guardas de integridade

-- O CSV de origem tem 83 linhas duplicadas exatas. Duplicata identica e
-- inofensiva (o DISTINCT ON abaixo absorve), mas duas linhas com a mesma chave
-- e valores diferentes significariam que a modelagem esta errada -- a escolha
-- do DISTINCT ON seria arbitraria e silenciosa. Entao verificamos, em vez de
-- confiar na inspecao feita no dataset de hoje.
DO $$
DECLARE
    conflitos bigint;
BEGIN
    SELECT count(*) INTO conflitos FROM (
        SELECT 1
        FROM fipe_staging.raw
        GROUP BY codigo_fipe, tipo_veiculo, nome_marca, nome_modelo,
                 sigla_combustivel, ano_modelo, ano_referencia, mes_referencia
        HAVING count(DISTINCT valor_centavos) > 1
    ) x;

    IF conflitos > 0 THEN
        RAISE EXCEPTION
            'Dataset tem % chave(s) de veiculo/ano/referencia com valores divergentes. '
            'A chave primaria de fipe.precos assume que essa combinacao e unica; '
            'investigue antes de carregar.', conflitos;
    END IF;
END
$$;

-- ano_modelo so pode ser vazio quando zero_km e true (verificado: correlacao
-- 1:1 em 506.004 linhas). Se essa premissa cair, a sentinela 32000 passa a
-- misturar zero-km com ano desconhecido.
DO $$
DECLARE
    divergentes bigint;
BEGIN
    SELECT count(*) INTO divergentes
    FROM fipe_staging.raw
    WHERE (ano_modelo = '') IS DISTINCT FROM (zero_km = 'true');

    IF divergentes > 0 THEN
        RAISE EXCEPTION
            '% linha(s) onde ano_modelo vazio nao corresponde a zero_km=true. '
            'A sentinela ano_modelo=32000 depende dessa equivalencia.', divergentes;
    END IF;
END
$$;


-- ------------------------------------------------------------- dimensoes

INSERT INTO fipe.marcas (nome)
SELECT DISTINCT nome_marca
FROM fipe_staging.raw
ORDER BY 1;

INSERT INTO fipe.combustiveis (sigla, nome)
SELECT DISTINCT sigla_combustivel, nome_combustivel
FROM fipe_staging.raw
ORDER BY 1;

-- Um veiculo e a combinacao (codigo FIPE, marca, modelo, combustivel, tipo). O
-- codigo FIPE sozinho nao basta: 13 codigos aparecem com mais de um nome de
-- modelo e 9 com mais de uma marca ao longo do historico.
INSERT INTO fipe.veiculos (codigo_fipe, tipo, marca_id, nome_modelo, combustivel)
SELECT DISTINCT
    r.codigo_fipe,
    r.tipo_veiculo,
    m.id,
    r.nome_modelo,
    r.sigla_combustivel
FROM fipe_staging.raw r
JOIN fipe.marcas m ON m.nome = r.nome_marca
ORDER BY 1, 2, 3, 4, 5;


-- ----------------------------------------------------------------- fatos

INSERT INTO fipe.precos (
    veiculo_id, ano_modelo, ano_referencia, mes_referencia, valor_centavos
)
SELECT DISTINCT ON (v.id, s.ano_modelo, s.ano_referencia, s.mes_referencia)
    v.id,
    s.ano_modelo,
    s.ano_referencia,
    s.mes_referencia,
    s.valor_centavos
FROM (
    SELECT
        r.codigo_fipe,
        r.tipo_veiculo,
        r.nome_marca,
        r.nome_modelo,
        r.sigla_combustivel,
        -- ano_modelo vazio == zero km. Normalizamos para 32000, o codigo que a
        -- propria FIPE usa para veiculos zero km, mantendo a PK livre de NULLs.
        CASE WHEN r.ano_modelo = '' THEN 32000::smallint
             ELSE r.ano_modelo::smallint END  AS ano_modelo,
        r.ano_referencia::smallint            AS ano_referencia,
        r.mes_referencia::smallint            AS mes_referencia,
        r.valor_centavos::bigint              AS valor_centavos
    FROM fipe_staging.raw r
) s
JOIN fipe.marcas   m ON m.nome = s.nome_marca
JOIN fipe.veiculos v ON v.codigo_fipe = s.codigo_fipe
                    AND v.marca_id    = m.id
                    AND v.nome_modelo = s.nome_modelo
                    AND v.combustivel = s.sigla_combustivel
                    AND v.tipo        = s.tipo_veiculo
ORDER BY v.id, s.ano_modelo, s.ano_referencia, s.mes_referencia;

DROP SCHEMA fipe_staging CASCADE;
