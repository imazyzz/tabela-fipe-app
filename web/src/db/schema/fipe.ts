/**
 * Espelha o schema `fipe` definido em ../../../sql/01_schema.sql e 04_indexes.sql.
 *
 * Estas declarações existem SÓ para tipar as queries. O schema `fipe` é criado e
 * recarregado pelo load.py; o Drizzle nunca deve migrá-lo — é o que garante o
 * `schemaFilter: ['app']` no drizzle.config.ts.
 */
import { pgSchema, integer, smallint, bigint, text, char, boolean } from 'drizzle-orm/pg-core';

export const fipe = pgSchema('fipe');

export const marcas = fipe.table('marcas', {
  id: smallint('id').primaryKey(),
  nome: text('nome').notNull(),
});

export const combustiveis = fipe.table('combustiveis', {
  sigla: char('sigla', { length: 1 }).primaryKey(),
  nome: text('nome').notNull(),
});

export const tiposVeiculo = fipe.table('tipos_veiculo', {
  tipo: text('tipo').primaryKey(),
});

export const veiculos = fipe.table('veiculos', {
  // ATENÇÃO: `id` é GENERATED ALWAYS AS IDENTITY e a carga mensal roda
  // DROP SCHEMA fipe CASCADE — os ids são reatribuídos. Ele serve dentro de uma
  // requisição e nada mais: nunca vá para uma URL nem para uma tabela em `app`.
  id: integer('id').primaryKey(),
  codigoFipe: text('codigo_fipe').notNull(),
  tipo: text('tipo').notNull(),
  marcaId: smallint('marca_id').notNull(),
  nomeModelo: text('nome_modelo').notNull(),
  combustivel: char('combustivel', { length: 1 }).notNull(),
});

export const precos = fipe.table('precos', {
  veiculoId: integer('veiculo_id').notNull(),
  // 32000 é a sentinela da FIPE para zero km.
  anoModelo: smallint('ano_modelo').notNull(),
  anoReferencia: smallint('ano_referencia').notNull(),
  mesReferencia: smallint('mes_referencia').notNull(),
  // mode:'number' em vez do string padrão: o maior valor do dataset é
  // 976.574.400, quatro ordens de grandeza abaixo de Number.MAX_SAFE_INTEGER.
  valorCentavos: bigint('valor_centavos', { mode: 'number' }).notNull(),
});

/** Materialized view do mês de referência mais recente (50.838 linhas). */
export const precosAtuais = fipe
  .view('precos_atuais', {
    veiculoId: integer('veiculo_id').notNull(),
    codigoFipe: text('codigo_fipe').notNull(),
    tipoVeiculo: text('tipo_veiculo').notNull(),
    nomeMarca: text('nome_marca').notNull(),
    nomeModelo: text('nome_modelo').notNull(),
    nomeCombustivel: text('nome_combustivel').notNull(),
    anoModeloFipe: smallint('ano_modelo_fipe').notNull(),
    anoModelo: smallint('ano_modelo'),
    zeroKm: boolean('zero_km').notNull(),
    valorCentavos: bigint('valor_centavos', { mode: 'number' }).notNull(),
    anoReferencia: smallint('ano_referencia').notNull(),
    mesReferencia: smallint('mes_referencia').notNull(),
  })
  .existing();

/** Uma linha com o período mais recente carregado. */
export const referenciaAtual = fipe
  .view('referencia_atual', {
    anoReferencia: smallint('ano_referencia').notNull(),
    mesReferencia: smallint('mes_referencia').notNull(),
  })
  .existing();

/** Sentinela da FIPE para veículo zero km, gravada na coluna ano_modelo. */
export const ZERO_KM = 32000;
