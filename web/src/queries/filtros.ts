import { and, asc, eq, sql } from 'drizzle-orm';
import { db } from '@/db';
import { marcas, precos, tiposVeiculo, veiculos, combustiveis } from '@/db/schema/fipe';

/** Um veículo do dataset, já com a chave de URL calculada. */
export type VeiculoOpcao = {
  /** Estável entre cargas mensais: `codigo|combustível|ordinal`. */
  chave: string;
  codigoFipe: string;
  nomeModelo: string;
  combustivel: string;
  nomeCombustivel: string;
  /** Só existe dentro desta requisição — nunca persista nem coloque em URL. */
  veiculoId: number;
};

/** `carro`, `moto`, `caminhão`. */
export async function listarTipos(): Promise<string[]> {
  const linhas = await db.select({ tipo: tiposVeiculo.tipo }).from(tiposVeiculo).orderBy(asc(tiposVeiculo.tipo));
  return linhas.map((l) => l.tipo);
}

/** Marcas que têm ao menos um veículo do tipo pedido. 234 no total. */
export async function listarMarcas(tipo: string): Promise<string[]> {
  const linhas = await db
    .selectDistinct({ nome: marcas.nome })
    .from(veiculos)
    .innerJoin(marcas, eq(marcas.id, veiculos.marcaId))
    .where(eq(veiculos.tipo, tipo))
    .orderBy(asc(marcas.nome));
  return linhas.map((l) => l.nome);
}

/**
 * Veículos de uma marca, com a chave de URL.
 *
 * O `ordinal` desempata os 13 casos em que (código, tipo, marca, combustível)
 * ainda aponta para mais de uma linha — nomes de modelo que diferem só por
 * pontuação, resquício da consolidação de renomeações da FIPE. Ordenamos por
 * nome_modelo e numeramos: a chave fica determinística sem depender do `id`,
 * que a carga mensal reatribui.
 */
export async function listarVeiculos(tipo: string, marca: string): Promise<VeiculoOpcao[]> {
  const linhas = await db
    .select({
      veiculoId: veiculos.id,
      codigoFipe: veiculos.codigoFipe,
      nomeModelo: veiculos.nomeModelo,
      combustivel: veiculos.combustivel,
      nomeCombustivel: combustiveis.nome,
    })
    .from(veiculos)
    .innerJoin(marcas, eq(marcas.id, veiculos.marcaId))
    .innerJoin(combustiveis, eq(combustiveis.sigla, veiculos.combustivel))
    .where(and(eq(veiculos.tipo, tipo), eq(marcas.nome, marca)))
    .orderBy(asc(veiculos.nomeModelo), asc(veiculos.combustivel), asc(veiculos.codigoFipe));

  const vistos = new Map<string, number>();
  return linhas.map((l) => {
    const base = `${l.codigoFipe}|${l.combustivel.trim()}`;
    const ordinal = vistos.get(base) ?? 0;
    vistos.set(base, ordinal + 1);
    return { ...l, combustivel: l.combustivel.trim(), chave: `${base}|${ordinal}` };
  });
}

/** Anos-modelo com preço para este veículo, do mais recente para o mais antigo. */
export async function listarAnos(veiculoId: number): Promise<number[]> {
  const linhas = await db
    .selectDistinct({ ano: precos.anoModelo })
    .from(precos)
    .where(eq(precos.veiculoId, veiculoId))
    .orderBy(sql`1 DESC`);
  return linhas.map((l) => l.ano);
}
