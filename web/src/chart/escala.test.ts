/**
 * Testes da aritmética do gráfico. Rode com:  node --test src/chart/escala.test.ts
 *
 * Escala é a única parte do gráfico com conta de verdade, e um gráfico errado é
 * difícil de depurar olhando — por isso ela é testada e o resto não é.
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  AREA,
  calcularDominio,
  construirPath,
  distribuirRotulos,
  escalaX,
  escalaY,
  indiceMes,
  marcasX,
  marcasY,
  montarSeries,
} from './escala.ts';

const rotular = (a: number) => (a === 32000 ? '0 km' : String(a));

function linha(anoModelo: number, ano: number, mes: number, centavos: number) {
  return { anoModelo, anoReferencia: ano, mesReferencia: mes, valorCentavos: centavos };
}

test('indiceMes é contínuo na virada do ano', () => {
  assert.equal(indiceMes(2026, 1) - indiceMes(2025, 12), 1);
  assert.equal(indiceMes(2001, 2) - indiceMes(2001, 1), 1);
});

test('a cor sai do ano-modelo, não da ordem de exibição', () => {
  const todos = [2020, 2019, 2018, 2017];

  const tudo = montarSeries(
    todos.map((a) => linha(a, 2026, 8, 1000)),
    todos,
    rotular,
  );
  const slotDe2018 = tudo.find((s) => s.anoModelo === 2018)!.slot;

  // Mesmo ano-modelo sozinho no gráfico: mesma cor de antes.
  const soUm = montarSeries([linha(2018, 2026, 8, 1000)], todos, rotular);
  assert.equal(soUm[0].slot, slotDe2018);
  assert.equal(slotDe2018, 2);
});

test('zero km vira "0 km", nunca "ano 32000"', () => {
  const s = montarSeries([linha(32000, 2026, 8, 1000)], [32000], rotular);
  assert.equal(s[0].rotulo, '0 km');
});

test('o domínio não é esticado até zero quando os dados estão longe dele', () => {
  const linhas = [linha(2020, 2001, 1, 1_600_000), linha(2020, 2026, 8, 6_300_000)];
  const d = calcularDominio(montarSeries(linhas, [2020], rotular));

  assert.ok(d.v0 > 1_000_000, `piso ${d.v0} deveria ficar perto do mínimo, não em zero`);
  assert.ok(d.v1 >= 6_300_000);

  // E as marcas caem em múltiplos redondos dentro do domínio.
  const marcas = marcasY(d);
  assert.ok(marcas.length >= 3 && marcas.length <= 9, `marcas demais/de menos: ${marcas.length}`);
  for (const m of marcas) {
    assert.equal(m % d.passoV, 0, `${m} não é múltiplo do passo ${d.passoV}`);
    assert.ok(m >= d.v0 && m <= d.v1, `${m} fora do domínio`);
  }
});

test('as escalas mapeiam o domínio na área de desenho', () => {
  const d = calcularDominio(
    montarSeries([linha(2020, 2001, 1, 100), linha(2020, 2026, 8, 900)], [2020], rotular),
  );

  assert.equal(escalaX(d.t0, d).toFixed(1), AREA.x0.toFixed(1));
  assert.equal(escalaX(d.t1, d).toFixed(1), (AREA.x0 + AREA.largura).toFixed(1));
  // Y é invertido: valor maior fica mais em cima (y menor).
  assert.ok(escalaY(d.v1, d) < escalaY(d.v0, d));
  assert.equal(escalaY(d.v1, d).toFixed(1), AREA.y0.toFixed(1));
});

test('a linha quebra no buraco em vez de inventar uma reta', () => {
  const linhas = [
    linha(2020, 2020, 1, 100),
    linha(2020, 2020, 2, 110),
    // faltam mar e abr
    linha(2020, 2020, 5, 130),
  ];
  const series = montarSeries(linhas, [2020], rotular);
  const d = calcularDominio(series);
  const path = construirPath(series[0].pontos, d);

  assert.equal((path.match(/M/g) ?? []).length, 2, `esperava 2 sub-paths: ${path}`);
  assert.equal((path.match(/L/g) ?? []).length, 1);
});

test('sem buraco, um sub-path só', () => {
  const pontos = [1, 2, 3, 4].map((m) => linha(2020, 2020, m, 100 * m));
  const series = montarSeries(pontos, [2020], rotular);
  const path = construirPath(series[0].pontos, calcularDominio(series));

  assert.equal((path.match(/M/g) ?? []).length, 1);
  assert.equal((path.match(/L/g) ?? []).length, 3);
});

test('coordenadas têm uma casa decimal — as outras catorze não movem um pixel', () => {
  const series = montarSeries(
    [linha(2020, 2020, 1, 3331), linha(2020, 2020, 2, 7777)],
    [2020],
    rotular,
  );
  const path = construirPath(series[0].pontos, calcularDominio(series));
  for (const n of path.match(/[\d.]+/g) ?? []) {
    const casas = n.split('.')[1]?.length ?? 0;
    assert.ok(casas <= 1, `${n} tem ${casas} casas decimais`);
  }
});

test('rótulos que colidiriam são afastados, mantendo a ordem', () => {
  const saida = distribuirRotulos([100, 102, 104], 14);
  assert.deepEqual(saida, [100, 114, 128]);

  // Já separados: ninguém se mexe.
  assert.deepEqual(distribuirRotulos([100, 200, 300], 14), [100, 200, 300]);

  // A ordem vertical original é preservada mesmo com a entrada fora de ordem.
  const fora = distribuirRotulos([200, 100], 14);
  assert.ok(fora[1] < fora[0]);
});

test('o eixo X marca anos redondos, no máximo ~9 rótulos', () => {
  const linhas = [linha(2020, 2001, 1, 100), linha(2020, 2026, 8, 200)];
  const marcas = marcasX(calcularDominio(montarSeries(linhas, [2020], rotular)));

  assert.ok(marcas.length <= 9, `${marcas.length} rótulos é demais`);
  assert.ok(marcas.length >= 3);
  for (const m of marcas) assert.equal(m.t, indiceMes(m.ano, 1));
});

test('série de um ponto só não quebra a escala', () => {
  const series = montarSeries([linha(2020, 2026, 8, 5000)], [2020], rotular);
  const d = calcularDominio(series);
  assert.ok(Number.isFinite(d.v0) && Number.isFinite(d.v1) && d.v1 > d.v0);
  assert.ok(Number.isFinite(escalaY(5000, d)));
});
