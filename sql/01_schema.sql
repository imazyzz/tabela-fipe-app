-- Schema do dataset fipeX.
--
-- Estrutura: um unico database hospeda os dados publicos da FIPE (schema `fipe`,
-- read-only, recarregado por inteiro a cada referencia mensal) e a aplicacao
-- (schema `app`). Ficam no mesmo database de proposito: Postgres nao faz JOIN
-- entre databases, e a aplicacao vai querer cruzar suas tabelas com fipe.veiculos.

CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE SCHEMA IF NOT EXISTS fipe;
CREATE SCHEMA IF NOT EXISTS app;

-- O schema public fica vazio; nada deve ser criado nele.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;


-- ---------------------------------------------------------------- dimensoes

CREATE TABLE fipe.marcas (
    id    smallint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    nome  text NOT NULL UNIQUE
);

CREATE TABLE fipe.combustiveis (
    sigla  char(1) PRIMARY KEY,
    nome   text NOT NULL UNIQUE
);

CREATE TABLE fipe.tipos_veiculo (
    tipo text PRIMARY KEY
);
INSERT INTO fipe.tipos_veiculo (tipo) VALUES ('carro'), ('moto'), ('caminhão');

-- Um veiculo e a combinacao (codigo FIPE, marca, modelo, combustivel, tipo).
-- O codigo FIPE sozinho nao serve como chave: 13 codigos aparecem com mais de
-- um nome de modelo e 9 com mais de uma marca ao longo do historico.
CREATE TABLE fipe.veiculos (
    id           integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    codigo_fipe  text     NOT NULL,
    tipo         text     NOT NULL REFERENCES fipe.tipos_veiculo,
    marca_id     smallint NOT NULL REFERENCES fipe.marcas,
    nome_modelo  text     NOT NULL,
    combustivel  char(1)  NOT NULL REFERENCES fipe.combustiveis,
    CONSTRAINT veiculos_natural_key
        UNIQUE (codigo_fipe, marca_id, nome_modelo, combustivel, tipo)
);


-- -------------------------------------------------------------------- fatos

-- ano_modelo = 32000 significa "zero km" (sentinela da propria FIPE). No CSV de
-- origem esse caso vem com ano_modelo vazio e zero_km = true -- as duas colunas
-- sao perfeitamente redundantes (506.004 linhas, correlacao 1:1), entao guardamos
-- apenas ano_modelo e derivamos zero_km na view. Isso mantem a PK sem NULLs.
CREATE TABLE fipe.precos (
    veiculo_id      integer  NOT NULL REFERENCES fipe.veiculos,
    ano_modelo      smallint NOT NULL,
    ano_referencia  smallint NOT NULL,
    mes_referencia  smallint NOT NULL,
    valor_centavos  bigint   NOT NULL,
    CONSTRAINT precos_pkey
        PRIMARY KEY (veiculo_id, ano_modelo, ano_referencia, mes_referencia),
    CONSTRAINT precos_mes_valido  CHECK (mes_referencia BETWEEN 1 AND 12),
    CONSTRAINT precos_ano_valido  CHECK (ano_referencia BETWEEN 1990 AND 2100),
    CONSTRAINT precos_valor_valido CHECK (valor_centavos >= 0)
);


-- ----------------------------------------------------------------- utilidade

-- Reproduz o formato "R$ 1.234,56" da coluna valor_formatado do CSV. Nao
-- persistimos aquela coluna: e funcao pura de valor_centavos, e materializa-la
-- custaria ~200 MB de texto repetido.
CREATE OR REPLACE FUNCTION fipe.formata_brl(centavos bigint)
RETURNS text
LANGUAGE sql
IMMUTABLE
PARALLEL SAFE
RETURNS NULL ON NULL INPUT
AS $$
    -- ',' e '.' no formato sao literais (deterministicos); 'G' e 'D' seriam
    -- dependentes de locale. Geramos "10,258.00" e trocamos para "10.258,00".
    SELECT 'R$ ' || translate(
        to_char(centavos / 100.0, 'FM999,999,999,990.00'),
        ',.', '.,'
    );
$$;

COMMENT ON FUNCTION fipe.formata_brl IS
    'Formata centavos como moeda brasileira, ex: 1025800 -> "R$ 10.258,00".';


-- --------------------------------------------------------------------- roles

-- Role da aplicacao: dona do schema `app`, somente leitura no schema `fipe`.
-- E essa separacao que garante que a app nunca corrompe os dados publicos e que
-- o schema `fipe` pode ser recarregado inteiro todo mes sem risco.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_rw') THEN
        CREATE ROLE app_rw LOGIN;
    END IF;
END
$$;

-- REFERENCES junto com SELECT: sem ele a aplicacao nao consegue criar uma chave
-- estrangeira apontando para fipe.veiculos, que e justamente o motivo de os dois
-- schemas viverem no mesmo database. REFERENCES nao permite alterar dado algum.
GRANT USAGE ON SCHEMA fipe TO app_rw;
GRANT SELECT, REFERENCES ON ALL TABLES IN SCHEMA fipe TO app_rw;
ALTER DEFAULT PRIVILEGES IN SCHEMA fipe
    GRANT SELECT, REFERENCES ON TABLES TO app_rw;

GRANT USAGE, CREATE ON SCHEMA app TO app_rw;
ALTER SCHEMA app OWNER TO app_rw;

COMMENT ON SCHEMA fipe IS
    'Dados publicos da Tabela FIPE (CC0). Read-only para a aplicacao; recarregado por inteiro a cada referencia mensal.';
COMMENT ON SCHEMA app IS
    'Reservado para as tabelas da aplicacao. Pode dar JOIN direto em fipe.*';
