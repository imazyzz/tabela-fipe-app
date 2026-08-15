/**
 * Aritmética do gráfico — sem React, sem DOM, sem SVG.
 *
 * Fica separado de propósito: um gráfico errado é difícil de depurar olhando, e
 * esta é a única parte com conta de verdade. Tudo aqui é função pura.
 */

export const LAYOUT = {
  largura: 900,
  altura: 380,
  margemEsq: 76,
  margemDir: 112,
  margemTopo: 20,
  margemBase: 36,
} as const;

export const AREA = {
  x0: LAYOUT.margemEsq,
  y0: LAYOUT.margemTopo,
  largura: LAYOUT.largura - LAYOUT.margemEsq - LAYOUT.margemDir,
  altura: LAYOUT.altura - LAYOUT.margemTopo - LAYOUT.margemBase,
} as const;

/** Quantas séries o gráfico aceita: a paleta categórica tem 8 slots. */
export const MAX_SLOTS = 8;

export type Ponto = { t: number; valor: number; ano: number; mes: number };

export type Serie = {
  anoModelo: number;
  rotulo: string;
  /** Índice na paleta, 0-7. Deriva do ano-modelo, não da ordem de exibição. */
  slot: number;
  pontos: Ponto[];
  primeiro: Ponto;
  ultimo: Ponto;
  variacao: number | null;
};

/** Índice temporal contínuo em meses. jan/2001 e fev/2001 diferem em 1. */
export function indiceMes(ano: number, mes: number): number {
  return ano * 12 + (mes - 1);
}

export function deIndiceMes(t: number): { ano: number; mes: number } {
  return { ano: Math.floor(t / 12), mes: (t % 12) + 1 };
}

type LinhaBruta = {
  anoModelo: number;
  anoReferencia: number;
  mesReferencia: number;
  valorCentavos: number;
};

/**
 * Agrupa as linhas do banco em séries, uma por ano-modelo.
 *
 * `todosOsAnos` é a lista completa de anos-modelo do veículo, do mais recente
 * para o mais antigo. A cor sai da posição nessa lista, não da posição entre as
 * séries visíveis — assim filtrar um ano não repinta os outros.
 */
export function montarSeries(
  linhas: LinhaBruta[],
  todosOsAnos: number[],
  rotular: (anoModelo: number) => string,
): Serie[] {
  const porAno = new Map<number, Ponto[]>();

  for (const l of linhas) {
    const lista = porAno.get(l.anoModelo) ?? [];
    lista.push({
      t: indiceMes(l.anoReferencia, l.mesReferencia),
      valor: l.valorCentavos,
      ano: l.anoReferencia,
      mes: l.mesReferencia,
    });
    porAno.set(l.anoModelo, lista);
  }

  const series: Serie[] = [];
  for (const [anoModelo, pontos] of porAno) {
    pontos.sort((a, b) => a.t - b.t);
    const posicao = todosOsAnos.indexOf(anoModelo);
    const primeiro = pontos[0];
    const ultimo = pontos[pontos.length - 1];
    series.push({
      anoModelo,
      rotulo: rotular(anoModelo),
      slot: (posicao < 0 ? 0 : posicao) % MAX_SLOTS,
      pontos,
      primeiro,
      ultimo,
      variacao: primeiro.valor > 0 ? (ultimo.valor - primeiro.valor) / primeiro.valor : null,
    });
  }

  // Mais recente primeiro, igual à lista de anos.
  return series.sort((a, b) => b.anoModelo - a.anoModelo);
}

export type Dominio = { t0: number; t1: number; v0: number; v1: number; passoV: number };

/** Passo "redondo" (1, 2, 5 × potência de 10) para caber ~`alvo` marcas. */
function passoAgradavel(intervalo: number, alvo: number): number {
  if (intervalo <= 0) return 1;
  const bruto = intervalo / alvo;
  const magnitude = 10 ** Math.floor(Math.log10(bruto));
  const normalizado = bruto / magnitude;
  const passo = normalizado <= 1 ? 1 : normalizado <= 2 ? 2 : normalizado <= 5 ? 5 : 10;
  return passo * magnitude;
}

/**
 * Domínio do gráfico, com o eixo Y encostado em múltiplos do passo.
 *
 * O eixo Y não começa em zero. Isto é uma linha temporal, não uma barra: com 25
 * anos de inflação embutida, ancorar em zero achataria os últimos anos contra o
 * topo e esconderia exatamente a variação que o leitor veio ver. Os valores do
 * eixo ficam sempre visíveis para que a faixa seja explícita.
 */
export function calcularDominio(series: Serie[]): Dominio {
  let t0 = Infinity, t1 = -Infinity, vMin = Infinity, vMax = -Infinity;

  for (const s of series) {
    for (const p of s.pontos) {
      if (p.t < t0) t0 = p.t;
      if (p.t > t1) t1 = p.t;
      if (p.valor < vMin) vMin = p.valor;
      if (p.valor > vMax) vMax = p.valor;
    }
  }

  if (!Number.isFinite(t0)) return { t0: 0, t1: 1, v0: 0, v1: 1, passoV: 1 };
  if (t1 === t0) t1 = t0 + 1;

  const amplitude = vMax - vMin || Math.max(vMax, 1);
  const folga = amplitude * 0.08;

  // O domínio é o intervalo dos dados com uma folga, e nada mais. As marcas do
  // eixo caem em múltiplos redondos DENTRO dele (ver marcasY) em vez de o
  // domínio ser esticado até a próxima marca: encostar o piso num múltiplo
  // arredondava para zero em séries longas e jogava fora um terço da altura.
  const v0 = Math.max(0, vMin - folga);
  const v1 = vMax + folga;

  return { t0, t1, v0, v1: v1 > v0 ? v1 : v0 + 1, passoV: passoAgradavel(v1 - v0, 6) };
}

export function escalaX(t: number, d: Dominio): number {
  return AREA.x0 + ((t - d.t0) / (d.t1 - d.t0)) * AREA.largura;
}

export function escalaY(valor: number, d: Dominio): number {
  return AREA.y0 + (1 - (valor - d.v0) / (d.v1 - d.v0)) * AREA.altura;
}

/** Múltiplos redondos do passo que caem dentro do domínio. */
export function marcasY(d: Dominio): number[] {
  const saida: number[] = [];
  const primeiro = Math.ceil(d.v0 / d.passoV) * d.passoV;
  for (let v = primeiro; v <= d.v1 + 1e-6; v += d.passoV) saida.push(Math.round(v));
  return saida;
}

/** Marcas do eixo X em janeiro de anos redondos, no máximo ~9 rótulos. */
export function marcasX(d: Dominio): { t: number; ano: number }[] {
  const anoInicial = deIndiceMes(d.t0).ano;
  const anoFinal = deIndiceMes(d.t1).ano;
  const passo = Math.max(1, Math.ceil(passoAgradavel(anoFinal - anoInicial, 8)));

  const saida: { t: number; ano: number }[] = [];
  const primeiro = Math.ceil(anoInicial / passo) * passo;
  for (let ano = primeiro; ano <= anoFinal; ano += passo) {
    const t = indiceMes(ano, 1);
    if (t >= d.t0 && t <= d.t1) saida.push({ t, ano });
  }
  return saida;
}

/**
 * `d` de um <path>.
 *
 * Quebra a linha quando há buraco: um veículo pode sumir da tabela por alguns
 * meses e voltar, e uma linha contínua inventaria uma reta no vazio. Coordenadas
 * com uma casa decimal — as outras catorze não movem um pixel e triplicam o
 * tamanho do HTML.
 */
export function construirPath(pontos: Ponto[], d: Dominio): string {
  const partes: string[] = [];
  let anterior: number | null = null;

  for (const p of pontos) {
    const x = escalaX(p.t, d).toFixed(1);
    const y = escalaY(p.valor, d).toFixed(1);
    const houveBuraco = anterior !== null && p.t - anterior > 1;
    partes.push(`${anterior === null || houveBuraco ? 'M' : 'L'}${x} ${y}`);
    anterior = p.t;
  }

  return partes.join(' ');
}

/**
 * Afasta verticalmente rótulos de fim de linha que colidiriam.
 *
 * Empilhar rótulos os desgruda das linhas, então isto só resolve sobreposição
 * exata: separa o mínimo necessário e mantém a ordem vertical original. Acima de
 * ~4 séries convergentes, a legenda e a tabela carregam a identidade.
 */
export function distribuirRotulos(ys: number[], alturaMinima = 14): number[] {
  const ordenados = ys.map((y, i) => ({ y, i })).sort((a, b) => a.y - b.y);
  let ultimo = -Infinity;

  for (const item of ordenados) {
    if (item.y - ultimo < alturaMinima) item.y = ultimo + alturaMinima;
    ultimo = item.y;
  }

  const saida = new Array<number>(ys.length);
  for (const item of ordenados) saida[item.i] = item.y;
  return saida;
}
