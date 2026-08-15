import { GraficoPreco, TabelaPreco } from '@/chart/GraficoPreco';
import { montarSeries } from '@/chart/escala';
import { listarAnos, listarMarcas, listarTipos, listarVeiculos } from '@/queries/filtros';
import { historicoPreco, precoAtualPorAno } from '@/queries/historico';
import { mesAno, moeda, rotuloAno } from '@/lib/formato';

/** Quantos anos-modelo o gráfico desenha quando nenhum ano é escolhido. */
const SERIES_PADRAO = 5;

type Busca = { tipo?: string; marca?: string; v?: string; ano?: string };

export default async function Pagina({ searchParams }: { searchParams: Promise<Busca> }) {
  const params = await searchParams;

  const tipos = await listarTipos();
  const tipo = tipos.includes(params.tipo ?? '') ? params.tipo! : 'carro';

  const marcas = await listarMarcas(tipo);
  // Trocar de tipo invalida a marca anterior: cai para "nenhuma", não para erro.
  const marca = marcas.includes(params.marca ?? '') ? params.marca! : '';

  const opcoes = marca ? await listarVeiculos(tipo, marca) : [];
  const veiculo = opcoes.find((o) => o.chave === params.v) ?? null;

  const anos = veiculo ? await listarAnos(veiculo.veiculoId) : [];
  const anoEscolhido = anos.includes(Number(params.ano)) ? Number(params.ano) : null;

  // Sem ano escolhido, os cinco mais recentes. A cor sai da posição em `anos`
  // (lista completa), então escolher um ano não repinta os outros.
  const anosNoGrafico = anoEscolhido !== null ? [anoEscolhido] : anos.slice(0, SERIES_PADRAO);

  const linhas = veiculo ? await historicoPreco(veiculo.veiculoId, anosNoGrafico) : [];
  const series = montarSeries(linhas, anos, rotuloAno);

  const atuais = veiculo ? await precoAtualPorAno(veiculo.veiculoId) : [];
  const destaque =
    atuais.find((a) => a.anoModeloFipe === (anoEscolhido ?? anos[0])) ?? atuais.at(-1) ?? null;

  return (
    <main className="pagina">
      <header className="cabecalho">
        <h1>Preço FIPE, mês a mês</h1>
        <p>
          Filtre até o modelo e veja o histórico completo desde 2001. Dados da
          tabela FIPE; {anos.length > 0 && `${anos.length} anos-modelo neste veículo.`}
        </p>
      </header>

      {/* Uma linha de filtros, acima de tudo que ela filtra. Formulário GET:
          funciona com JavaScript desligado e cada resultado tem URL própria. */}
      <form className="filtros" method="get" action="/">
        <div className="campo">
          <label htmlFor="tipo">Veículo</label>
          <select id="tipo" name="tipo" defaultValue={tipo}>
            {tipos.map((t) => (
              <option key={t} value={t}>
                {t[0].toUpperCase() + t.slice(1)}
              </option>
            ))}
          </select>
        </div>

        <div className="campo">
          <label htmlFor="marca">Marca</label>
          <select id="marca" name="marca" defaultValue={marca}>
            <option value="">Escolha uma marca…</option>
            {marcas.map((m) => (
              <option key={m} value={m}>{m}</option>
            ))}
          </select>
        </div>

        <div className="campo campo-modelo">
          <label htmlFor="v">Modelo</label>
          <select id="v" name="v" defaultValue={veiculo?.chave ?? ''} disabled={!marca}>
            <option value="">
              {marca ? 'Escolha um modelo…' : 'Escolha a marca primeiro'}
            </option>
            {opcoes.map((o) => (
              <option key={o.chave} value={o.chave}>
                {o.nomeModelo} · {o.nomeCombustivel} · {o.codigoFipe}
              </option>
            ))}
          </select>
        </div>

        <div className="campo">
          <label htmlFor="ano">Ano-modelo</label>
          <select id="ano" name="ano" defaultValue={anoEscolhido ?? ''} disabled={!veiculo}>
            <option value="">
              {veiculo ? `Os ${Math.min(SERIES_PADRAO, anos.length)} mais recentes` : 'Escolha o modelo'}
            </option>
            {anos.map((a) => (
              <option key={a} value={a}>{rotuloAno(a)}</option>
            ))}
          </select>
        </div>

        <button className="botao" type="submit">Filtrar</button>

        <p className="aviso-js">
          Cada filtro precisa de um clique em <strong>Filtrar</strong>: a página
          inteira funciona sem JavaScript, inclusive o gráfico.
        </p>
      </form>

      {series.length > 0 && veiculo ? (
        <section className="cartao">
          <div className="resumo">
            <h2>
              {marca} {veiculo.nomeModelo}
            </h2>
            {destaque && (
              <div className="valor-hoje">
                <span className="valor-hoje-rotulo">
                  {rotuloAno(destaque.anoModeloFipe)} em{' '}
                  {mesAno(destaque.anoReferencia, destaque.mesReferencia)}
                </span>
                {moeda(destaque.valorCentavos)}
              </div>
            )}
          </div>

          <p className="resumo-meta">
            Código FIPE {veiculo.codigoFipe} · {veiculo.nomeCombustivel} ·{' '}
            {tipo[0].toUpperCase() + tipo.slice(1)}
            {series.length > 1 && ` · ${series.length} anos-modelo no gráfico`}
          </p>

          <GraficoPreco series={series} />
          <TabelaPreco series={series} />

          <p className="nota">
            Os valores são nominais, em reais correntes de cada mês. Numa série de
            25 anos a inflação sozinha empurra a curva para cima — uma linha que
            sobe não significa que o veículo valorizou.
            {anos.length > SERIES_PADRAO && anoEscolhido === null && (
              <>
                {' '}Este veículo tem {anos.length} anos-modelo e o gráfico mostra
                os {SERIES_PADRAO} mais recentes; escolha um ano no filtro para ver
                os demais.
              </>
            )}
          </p>
        </section>
      ) : (
        <section className="cartao">
          <p className="vazio">
            {!marca
              ? 'Escolha uma marca para começar.'
              : !veiculo
                ? `${opcoes.length} modelos em ${marca}. Escolha um para ver o histórico.`
                : 'Nenhum preço encontrado para este filtro.'}
          </p>
        </section>
      )}
    </main>
  );
}
