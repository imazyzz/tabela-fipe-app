import { and, asc, eq, inArray } from 'drizzle-orm';
import { db } from '@/db';
import { precos, precosAtuais } from '@/db/schema/fipe';

export type PontoHistorico = {
  anoModelo: number;
  anoReferencia: number;
  mesReferencia: number;
  valorCentavos: number;
};

/**
 * Histórico completo de preço de um veículo, opcionalmente restrito a alguns
 * anos-modelo.
 *
 * Este é o caminho que a PK de fipe.precos já otimiza —
 * (veiculo_id, ano_modelo, ano_referencia, mes_referencia) é exatamente a ordem
 * que o gráfico precisa, então o plano é um index scan sem SORT. Medido no pior
 * veículo do dataset (39 anos-modelo, 6.522 pontos): 1,2 ms, 71 buffers.
 */
export async function historicoPreco(
  veiculoId: number,
  anosModelo?: number[],
): Promise<PontoHistorico[]> {
  const filtro =
    anosModelo && anosModelo.length > 0
      ? and(eq(precos.veiculoId, veiculoId), inArray(precos.anoModelo, anosModelo))
      : eq(precos.veiculoId, veiculoId);

  return db
    .select({
      anoModelo: precos.anoModelo,
      anoReferencia: precos.anoReferencia,
      mesReferencia: precos.mesReferencia,
      valorCentavos: precos.valorCentavos,
    })
    .from(precos)
    .where(filtro)
    .orderBy(asc(precos.anoModelo), asc(precos.anoReferencia), asc(precos.mesReferencia));
}

/**
 * Preço do mês de referência mais recente, por ano-modelo.
 *
 * Sai da materialized view (50.838 linhas) em vez dos 9,5 M da tabela de fatos.
 */
export async function precoAtualPorAno(veiculoId: number) {
  return db
    .select({
      anoModeloFipe: precosAtuais.anoModeloFipe,
      valorCentavos: precosAtuais.valorCentavos,
      anoReferencia: precosAtuais.anoReferencia,
      mesReferencia: precosAtuais.mesReferencia,
    })
    .from(precosAtuais)
    .where(eq(precosAtuais.veiculoId, veiculoId))
    .orderBy(asc(precosAtuais.anoModeloFipe));
}
