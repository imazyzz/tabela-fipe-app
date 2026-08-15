-- Indices, views e materialized view.
--
-- Roda por ultimo: criar indices depois da carga e muito mais rapido do que
-- manter os indices atualizados durante 9,5M de INSERTs.


-- ---------------------------------------------------------------- indices

-- Busca por codigo FIPE (o identificador que o usuario final conhece).
CREATE INDEX veiculos_codigo_fipe_idx ON fipe.veiculos (codigo_fipe);

-- Navegacao por marca -> modelos.
CREATE INDEX veiculos_marca_idx ON fipe.veiculos (marca_id, nome_modelo);

-- Busca textual tolerante a erro de digitacao ("civic", "corola"). Sao apenas
-- ~11.571 linhas, entao o indice trigram e barato e resolve o caso de uso mais
-- comum de uma aplicacao de consulta.
CREATE INDEX veiculos_nome_modelo_trgm_idx
    ON fipe.veiculos USING gin (nome_modelo gin_trgm_ops);

-- Varredura por periodo de referencia ("tudo da tabela de agosto/2026").
-- A PK ja cobre o caminho inverso (historico de um veiculo).
CREATE INDEX precos_referencia_idx
    ON fipe.precos (ano_referencia, mes_referencia) INCLUDE (valor_centavos);


-- ------------------------------------------------------------------ views

-- Veiculo com as dimensoes resolvidas -- evita repetir os dois JOINs.
CREATE VIEW fipe.veiculos_completo AS
SELECT
    v.id            AS veiculo_id,
    v.codigo_fipe,
    v.tipo          AS tipo_veiculo,
    m.nome          AS nome_marca,
    v.nome_modelo,
    c.nome          AS nome_combustivel,
    v.combustivel   AS sigla_combustivel
FROM fipe.veiculos v
JOIN fipe.marcas m       ON m.id = v.marca_id
JOIN fipe.combustiveis c ON c.sigla = v.combustivel;

COMMENT ON VIEW fipe.veiculos_completo IS
    'fipe.veiculos com marca e combustivel resolvidos.';


-- Reproduz exatamente as 12 colunas do CSV original (fipex-prices-latest-merged.csv),
-- na mesma ordem e com os mesmos nomes. Serve para rodar sem alteracao qualquer
-- query escrita contra o dataset bruto -- inclusive os exemplos em
-- fipex/examples/duckdb.sql. A normalizacao nao custa nada em ergonomia.
CREATE VIEW fipe.precos_flat AS
SELECT
    vc.tipo_veiculo,
    vc.codigo_fipe,
    vc.nome_modelo,
    vc.nome_marca,
    vc.nome_combustivel,
    vc.sigla_combustivel,
    -- 32000 e a sentinela de zero km; no CSV a coluna vinha vazia.
    NULLIF(p.ano_modelo, 32000)          AS ano_modelo,
    (p.ano_modelo = 32000)               AS zero_km,
    p.valor_centavos,
    fipe.formata_brl(p.valor_centavos)   AS valor_formatado,
    p.mes_referencia,
    p.ano_referencia
FROM fipe.precos p
JOIN fipe.veiculos_completo vc ON vc.veiculo_id = p.veiculo_id;

COMMENT ON VIEW fipe.precos_flat IS
    'Mesmas 12 colunas do CSV original. Use para portar queries do dataset bruto.';


-- Ultimo periodo de referencia disponivel.
CREATE VIEW fipe.referencia_atual AS
SELECT ano_referencia, mes_referencia
FROM fipe.precos
ORDER BY ano_referencia DESC, mes_referencia DESC
LIMIT 1;


-- ----------------------------------------------------- materialized view

-- Uma aplicacao de consulta pergunta "quanto vale hoje" na esmagadora maioria
-- das vezes. Isolar o periodo mais recente (~40k linhas) evita tocar nos 9,5M
-- a cada consulta.
CREATE MATERIALIZED VIEW fipe.precos_atuais AS
SELECT
    p.veiculo_id,
    vc.codigo_fipe,
    vc.tipo_veiculo,
    vc.nome_marca,
    vc.nome_modelo,
    vc.nome_combustivel,
    -- ano_modelo_fipe carrega a sentinela crua (32000 = zero km) e nunca e NULL:
    -- REFRESH CONCURRENTLY exige um indice unico sobre colunas simples, e
    -- colunas nullable nao servem (NULLs contam como distintos entre si).
    p.ano_modelo                AS ano_modelo_fipe,
    NULLIF(p.ano_modelo, 32000) AS ano_modelo,
    (p.ano_modelo = 32000)      AS zero_km,
    p.valor_centavos,
    p.ano_referencia,
    p.mes_referencia
FROM fipe.precos p
JOIN fipe.veiculos_completo vc ON vc.veiculo_id = p.veiculo_id
JOIN fipe.referencia_atual  ra ON ra.ano_referencia = p.ano_referencia
                             AND ra.mes_referencia = p.mes_referencia;

-- UNIQUE permite REFRESH MATERIALIZED VIEW CONCURRENTLY (sem bloquear leitores).
CREATE UNIQUE INDEX precos_atuais_pkey
    ON fipe.precos_atuais (veiculo_id, ano_modelo_fipe);
CREATE INDEX precos_atuais_codigo_idx ON fipe.precos_atuais (codigo_fipe);
CREATE INDEX precos_atuais_marca_idx  ON fipe.precos_atuais (nome_marca, nome_modelo);
CREATE INDEX precos_atuais_modelo_trgm_idx
    ON fipe.precos_atuais USING gin (nome_modelo gin_trgm_ops);

COMMENT ON MATERIALIZED VIEW fipe.precos_atuais IS
    'Snapshot do periodo de referencia mais recente. Atualize com REFRESH MATERIALIZED VIEW CONCURRENTLY fipe.precos_atuais.';


-- ----------------------------------------------------------------- grants

GRANT SELECT, REFERENCES ON ALL TABLES IN SCHEMA fipe TO app_rw;

ANALYZE fipe.marcas;
ANALYZE fipe.combustiveis;
ANALYZE fipe.veiculos;
ANALYZE fipe.precos;
ANALYZE fipe.precos_atuais;
