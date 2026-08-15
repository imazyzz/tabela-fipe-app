-- Tabela de staging que recebe o TSV bruto via COPY server-side.
--
-- Roda ANTES do COPY; 03_normalize.sql roda depois.

DROP SCHEMA IF EXISTS fipe_staging CASCADE;
CREATE SCHEMA fipe_staging;

-- UNLOGGED: nao gera WAL. O staging e descartavel, entao abrir mao da
-- durabilidade aqui acelera bastante a ingestao de 913 MB.
-- Todas as colunas como text: o COPY nunca falha por conversao de tipo, e a
-- validacao acontece em 03_normalize.sql, onde da para reportar o problema.
CREATE UNLOGGED TABLE fipe_staging.raw (
    tipo_veiculo       text,
    codigo_fipe        text,
    nome_modelo        text,
    nome_marca         text,
    nome_combustivel   text,
    sigla_combustivel  text,
    ano_modelo         text,
    zero_km            text,
    valor_centavos     text,
    valor_formatado    text,
    mes_referencia     text,
    ano_referencia     text
);
