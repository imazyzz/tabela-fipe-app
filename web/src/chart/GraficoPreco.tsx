import {
  AREA,
  LAYOUT,
  calcularDominio,
  construirPath,
  distribuirRotulos,
  escalaX,
  escalaY,
  marcasX,
  marcasY,
  type Dominio,
  type Serie,
} from './escala';
import { moeda, moedaCurta, mesAno } from '@/lib/formato';

/**
 * Dados que o cursor precisa do lado do cliente: a geometria do gráfico e, por
 * série, um valor por mês (null nos buracos). Compacto de propósito — nomes de
 * campo de uma letra e centavos como inteiro; são ~11 KB crus que o gzip reduz a
 * poucos KB.
 */
function dadosDoCursor(series: Serie[], d: Dominio) {
  return {
    vw: LAYOUT.largura,
    x0: AREA.x0,
    w: AREA.largura,
    y0: AREA.y0,
    h: AREA.altura,
    t0: d.t0,
    t1: d.t1,
    v0: d.v0,
    v1: d.v1,
    series: series.map((s) => {
      const porMes = new Map(s.pontos.map((p) => [p.t, p.valor]));
      const v: (number | null)[] = [];
      for (let t = d.t0; t <= d.t1; t++) v.push(porMes.get(t) ?? null);
      return { r: s.rotulo, s: s.slot, v };
    }),
  };
}

/**
 * Server Component: devolve o <svg> com os paths já calculados.
 *
 * O gráfico em si é estático — nenhuma biblioteca de chart, nenhum React no
 * cliente. O único JavaScript é o cursor em [public/cursor.js](../../public/cursor.js),
 * 6 KB servidos como arquivo estático e cacheados entre navegações, que
 * acrescenta leitura mês a mês. Sem ele a página continua completa:
 * linhas, rótulos diretos, legenda e a tabela com todos os valores — que é
 * também o que satisfaz a regra de contraste, já que três das cinco cores da
 * paleta ficam abaixo de 3:1 no tema claro.
 */
export function GraficoPreco({ series }: { series: Serie[] }) {
  if (series.length === 0) return null;

  const d = calcularDominio(series);
  const ticksY = marcasY(d);
  const ticksX = marcasX(d);

  // Rótulos de fim de linha, afastados só o suficiente para não se sobreporem.
  const ysBrutos = series.map((s) => escalaY(s.ultimo.valor, d));
  const ysRotulo = distribuirRotulos(ysBrutos);

  const primeiroPonto = series[0].pontos[0];
  const ultimoPonto = series[0].ultimo;

  return (
    <figure className="grafico">
      <figcaption className="grafico-descricao">
        Preço FIPE mês a mês, de {mesAno(primeiroPonto.ano, primeiroPonto.mes)} a{' '}
        {mesAno(ultimoPonto.ano, ultimoPonto.mes)}. Valores nominais, sem correção
        pela inflação.
      </figcaption>

      {series.length > 1 && (
        <ul className="legenda">
          {series.map((s) => (
            <li key={s.anoModelo} className="legenda-item" data-slot={s.slot}>
              <span className="legenda-chave" aria-hidden="true" />
              {s.rotulo}
            </li>
          ))}
        </ul>
      )}

      <div className="grafico-area">
        <svg
          viewBox={`0 0 ${LAYOUT.largura} ${LAYOUT.altura}`}
          width="100%"
          role="img"
          tabIndex={0}
          aria-label={`Histórico de preço para ${series.length} ano-modelo(s). Use as setas para percorrer os meses; os valores exatos também estão na tabela abaixo.`}
          className="grafico-svg"
        >
          {/* Grade: hairline sólida, um passo fora da superfície. */}
          <g className="grade">
            {ticksY.map((v) => (
              <line
                key={v}
                x1={AREA.x0}
                x2={AREA.x0 + AREA.largura}
                y1={escalaY(v, d).toFixed(1)}
                y2={escalaY(v, d).toFixed(1)}
              />
            ))}
          </g>

          {/* Eixo Y: os valores que os rótulos diretos não carregam. */}
          <g className="eixo-texto" textAnchor="end">
            {ticksY.map((v) => (
              <text key={v} x={AREA.x0 - 10} y={escalaY(v, d) + 4}>
                {moedaCurta(v)}
              </text>
            ))}
          </g>

          {/* Eixo X: anos redondos. */}
          <g className="eixo-texto" textAnchor="middle">
            {ticksX.map(({ t, ano }) => (
              <text key={ano} x={escalaX(t, d).toFixed(1)} y={AREA.y0 + AREA.altura + 22}>
                {ano}
              </text>
            ))}
          </g>

          <line
            className="linha-base"
            x1={AREA.x0}
            x2={AREA.x0 + AREA.largura}
            y1={AREA.y0 + AREA.altura}
            y2={AREA.y0 + AREA.altura}
          />

          {series.map((s, i) => (
            <g key={s.anoModelo} className="serie" data-slot={s.slot}>
              <path className="serie-linha" d={construirPath(s.pontos, d)} />

              {/* Marcador de fim: anel de 2px na cor da superfície para continuar
                  legível onde as linhas se cruzam. */}
              <circle
                className="serie-ponta"
                cx={escalaX(s.ultimo.t, d).toFixed(1)}
                cy={escalaY(s.ultimo.valor, d).toFixed(1)}
                r={4}
              />

              {/* Rótulo direto: texto em tinta, identidade no traço colorido ao
                  lado — cor de série nunca vira cor de texto. */}
              <line
                className="rotulo-chave"
                x1={AREA.x0 + AREA.largura + 10}
                x2={AREA.x0 + AREA.largura + 24}
                y1={ysRotulo[i].toFixed(1)}
                y2={ysRotulo[i].toFixed(1)}
              />
              <text
                className="rotulo-direto"
                x={AREA.x0 + AREA.largura + 30}
                y={ysRotulo[i] + 4}
              >
                {s.rotulo}
              </text>
            </g>
          ))}

          {/* Camada do cursor: a régua acha o mês, um ponto por série marca o
              valor. Fica oculta até o script ligar. */}
          <g className="cursor oculto" aria-hidden="true">
            <line
              className="cursor-regua"
              x1={AREA.x0}
              x2={AREA.x0}
              y1={AREA.y0}
              y2={AREA.y0 + AREA.altura}
            />
            {series.map((s) => (
              <circle key={s.anoModelo} className="cursor-ponto oculto" data-slot={s.slot} r={4.5} />
            ))}
          </g>
        </svg>

        {/* Tooltip: valor em destaque, nome da série em segundo plano — a
            hierarquia da legenda invertida, porque aqui o leitor já sabe qual
            série é e quer o número. */}
        <div className="dica" hidden role="status" aria-live="polite">
          <div className="dica-mes" />
          <ul className="dica-lista" />
        </div>
      </div>

      <script
        type="application/json"
        className="grafico-dados"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(dadosDoCursor(series, d)).replace(/</g, '\\u003c'),
        }}
      />
      <script src="/cursor.js" defer />
    </figure>
  );
}

/** A tabela-gêmea: todo valor do gráfico é legível sem depender de cor. */
export function TabelaPreco({ series }: { series: Serie[] }) {
  if (series.length === 0) return null;

  // Uma coluna por série, uma linha por mês de referência presente em qualquer uma.
  const meses = [...new Set(series.flatMap((s) => s.pontos.map((p) => p.t)))].sort((a, b) => b - a);
  const porSerie = series.map((s) => new Map(s.pontos.map((p) => [p.t, p])));

  return (
    <details className="tabela-caixa">
      <summary>
        Ver os {meses.length} meses em tabela
        <span className="tabela-dica"> — todos os valores, sem depender de cor</span>
      </summary>

      <div className="tabela-rolagem">
        <table className="tabela">
          <caption className="visualmente-oculto">
            Preço FIPE por mês de referência e ano-modelo
          </caption>
          <thead>
            <tr>
              <th scope="col">Referência</th>
              {series.map((s) => (
                <th key={s.anoModelo} scope="col">{s.rotulo}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {meses.map((t) => {
              const alguem = porSerie.find((m) => m.has(t))!.get(t)!;
              return (
                <tr key={t}>
                  <th scope="row">{mesAno(alguem.ano, alguem.mes)}</th>
                  {porSerie.map((m, i) => {
                    const p = m.get(t);
                    return (
                      <td key={series[i].anoModelo}>{p ? moeda(p.valor) : '—'}</td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </details>
  );
}
