# Aplicação: histórico de preço por veículo

Uma aplicação web sobre o banco já carregado por [load.py](load.py): busca um
veículo, abre a página dele e vê a curva de preço FIPE de 2001-01 a 2026-08,
uma linha por ano-modelo.

Não existe uma API HTTP no meio. O que o README chama de "backend de aplicação"
é o próprio Postgres, e a app fala com ele direto via Drizzle. Uma camada REST
aqui só transformaria um `SELECT` de 1,2 ms num round-trip de rede que devolve o
mesmo dado em JSON para ser re-serializado em HTML.

## Stack

| Camada | Escolha | Por quê |
|---|---|---|
| Framework | Next.js 15, App Router, React Server Components | O Server Component consulta o Postgres e devolve HTML. Sem `fetch`, sem JSON, sem estado de loading no cliente. |
| ORM / query builder | Drizzle (`drizzle-orm/node-postgres`) | Tipagem derivada do schema, SQL previsível (sem N+1 escondido) e migrations que tocam **só** o schema `app`. |
| Driver | `pg` (node-postgres) com `Pool` | Processo Node de longa duração, pool nativo. Sem driver serverless — não há Lambda no caminho. |
| Gráfico | `<svg>` gerado no servidor | O `<path d="...">` sai pronto do servidor. Nenhuma biblioteca de chart no bundle. |
| Estilo | CSS Modules ou Tailwind | Indiferente ao desenho; escolha por gosto. |
| Runtime | Node 22 no container, `output: 'standalone'` | Imagem final de ~150 MB, sem `node_modules` de build. |

## Arquitetura

```
navegador
   │  HTML (sem JS de chart)
   ▼
Next.js — Server Component
   │  drizzle.select() → SQL
   ▼
Postgres  fipe.*  (read-only, role app_rw)
          app.*   (tabelas da aplicação, migrations do Drizzle)
```

Local: `localhost:5433`, o container que já está de pé.
VPS: mesma `docker-compose`, com a app como segundo serviço falando com `db:5432`
pela rede interna do Compose. Só o que muda é a `DATABASE_URL`.

## A armadilha: `fipe.veiculos.id` não é estável

`fipe.veiculos.id` é `GENERATED ALWAYS AS IDENTITY`, e a atualização mensal roda
`DROP SCHEMA fipe CASCADE` ([load.py:203](load.py#L203)) antes de recarregar. Os
IDs são reatribuídos na ordem do `INSERT ... SELECT` de
[03_normalize.sql:70](sql/03_normalize.sql#L70) — um único veículo novo no meio
da lista desloca todos os seguintes.

Duas consequências, as duas silenciosas:

**1. `veiculo_id` não pode aparecer na URL.** `/veiculo/6991` apontaria para um
carro diferente depois da carga do mês que vem. Links salvos, compartilhados e
indexados apodrecem sem erro nenhum.

**2. A FK sugerida no README é uma armadilha.** O exemplo
`app.favoritos.veiculo_id REFERENCES fipe.veiculos` do
[README.md:47](README.md#L47) funciona — até o `--drop`. Aí o `CASCADE` derruba a
*constraint* (não a tabela `app.favoritos`), a carga termina com sucesso, e as
linhas de favoritos passam a apontar para IDs recém-gerados de outros veículos.
Ninguém recebe um erro; o usuário só vê que favoritou um Civic e agora tem uma
Hilux.

**Como a app resolve:** as tabelas de `app` guardam a **chave natural**, não o
ID. E a URL usa `codigo_fipe` + um slug de desambiguação:

```
/veiculo/014003-1/honda-civic-lx-1-6-gasolina
```

`codigo_fipe` sozinho não basta: 207 códigos apontam para mais de um veículo (até
3), e mesmo `codigo_fipe + tipo + combustível` ainda colide em 22 casos — os
mesmos renomes que motivaram a chave composta do schema. O slug (marca + modelo +
combustível) fecha a diferença. Quando o código resolve para um veículo só
(11.152 dos 11.359), a rota curta `/veiculo/014003-1` redireciona 308 para a
canônica.

```ts
// app/schema.ts — chave natural, imune ao --drop
export const favoritos = app.table('favoritos', {
  id:          serial('id').primaryKey(),
  codigoFipe:  text('codigo_fipe').notNull(),
  tipo:        text('tipo').notNull(),
  nomeMarca:   text('nome_marca').notNull(),
  nomeModelo:  text('nome_modelo').notNull(),
  combustivel: char('combustivel', { length: 1 }).notNull(),
  anoModelo:   smallint('ano_modelo').notNull(),  // 32000 = zero km
  apelido:     text('apelido'),
}, (t) => [
  unique().on(t.codigoFipe, t.tipo, t.nomeMarca, t.nomeModelo, t.combustivel, t.anoModelo),
]);
```

Custa um JOIN de 5 colunas em vez de 1. Em troca, a carga mensal deixa de ser um
evento que pode corromper dados do usuário — vira o que o README promete que ela
é: recarregar um schema read-only sem tocar em `app`.

## Drizzle sobre um schema que ele não controla

O ponto delicado é que `fipe` é gerido pelo SQL do repositório e `app` pelo
Drizzle. Os dois convivem no mesmo `drizzle.config.ts` desde que as migrations
enxerguem só um deles:

```ts
// drizzle.config.ts
export default defineConfig({
  schema: './src/db/schema/*.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: { url: process.env.DATABASE_URL! },
  schemaFilter: ['app'],   // <- sem isto, drizzle-kit gera DROP TABLE em fipe.*
});
```

`schemaFilter: ['app']` é obrigatório. Sem ele, o `drizzle-kit generate` compara
o banco inteiro com os arquivos TS, não encontra `fipe.precos` declarada como
gerenciada e escreve uma migration que a derruba. A role `app_rw` recusaria o
comando, mas a migration quebrada fica no repositório.

As tabelas de `fipe` são declaradas mesmo assim — só para tipar as queries:

```ts
// src/db/schema/fipe.ts — reflete sql/01_schema.sql; nunca migrado pelo Drizzle
export const fipe = pgSchema('fipe');

export const veiculos = fipe.table('veiculos', {
  id:          integer('id').primaryKey(),
  codigoFipe:  text('codigo_fipe').notNull(),
  tipo:        text('tipo').notNull(),
  marcaId:     smallint('marca_id').notNull(),
  nomeModelo:  text('nome_modelo').notNull(),
  combustivel: char('combustivel', { length: 1 }).notNull(),
});

export const precos = fipe.table('precos', {
  veiculoId:     integer('veiculo_id').notNull(),
  anoModelo:     smallint('ano_modelo').notNull(),
  anoReferencia: smallint('ano_referencia').notNull(),
  mesReferencia: smallint('mes_referencia').notNull(),
  valorCentavos: bigint('valor_centavos', { mode: 'number' }).notNull(),
});

// Views existentes: declaradas, nunca criadas pelo Drizzle.
export const precosAtuais = fipe.view('precos_atuais', { /* ... */ }).existing();
```

`mode: 'number'` em vez do `string` padrão do `bigint`: o maior
`valor_centavos` do dataset é 976.574.400 (R$ 9.765.744,00), quatro ordens de
grandeza abaixo de `Number.MAX_SAFE_INTEGER`. Trabalhar com `string` aqui só
adicionaria conversões antes de cada `Math.min`.

Se preferir não escrever isso à mão: `drizzle-kit pull` gera os dois schemas a
partir do banco. Ainda assim mantenha o `schemaFilter` — `pull` resolve o
primeiro dia, `schemaFilter` resolve todos os outros.

## Rotas

**Implementado** ([web/](web/)): uma rota só, dirigida por filtros em query
string. Cada combinação de filtros tem URL própria, compartilhável e estável
entre cargas mensais.

| Rota | O que faz |
|---|---|
| `/` | Filtros (tipo, marca, modelo, ano-modelo) + o gráfico. |
| `/?tipo=&marca=` | Popula o seletor de modelos daquela marca. |
| `/?tipo=&marca=&v=código\|comb\|ordinal` | **A página do gráfico**, 5 anos-modelo. |
| `/?…&ano=1995` | Um ano-modelo só. |

O formulário é `method="get"`: funciona com JavaScript desligado, e cada
resultado é uma URL. Trocar de marca invalida o modelo anterior — o servidor
descarta o parâmetro em vez de errar.

**Ainda não implementado**, se um dia a navegação por catálogo fizer falta: busca
textual por trigram (`/busca?q=civic`) e páginas de marca. As consultas e os
índices para as duas já existem — veja [BANCO.md](BANCO.md#índices).

## A query do gráfico

Uma só, e ela é o caminho que a PK de `fipe.precos` já otimiza — `(veiculo_id,
ano_modelo, ano_referencia, mes_referencia)` é exatamente a ordem que o gráfico
quer ler:

```sql
SELECT p.ano_modelo, p.ano_referencia, p.mes_referencia, p.valor_centavos
FROM fipe.precos p
WHERE p.veiculo_id = $1
ORDER BY p.ano_modelo, p.ano_referencia, p.mes_referencia;
```

Medido no pior veículo do dataset (39 anos-modelo, 6.522 pontos):

```
Index Scan using precos_pkey  (actual time=0.035..0.831 rows=6522)
  Buffers: shared hit=71
Execution Time: 1.192 ms
```

71 páginas de buffer, zero I/O de heap fora do índice. O caso mediano é bem
menor: 4 anos-modelo, 148 pontos por série.

Em Drizzle, com a resolução da chave natural embutida:

```ts
const historico = await db
  .select({
    anoModelo:     precos.anoModelo,
    anoReferencia: precos.anoReferencia,
    mesReferencia: precos.mesReferencia,
    valorCentavos: precos.valorCentavos,
  })
  .from(precos)
  .innerJoin(veiculos, eq(veiculos.id, precos.veiculoId))
  .innerJoin(marcas, eq(marcas.id, veiculos.marcaId))
  .where(and(eq(veiculos.codigoFipe, codigo), eq(veiculos.nomeModelo, modelo), ...))
  .orderBy(precos.anoModelo, precos.anoReferencia, precos.mesReferencia);
```

### Quantas séries desenhar

59.449 séries (veículo × ano-modelo) no dataset; a mediana de um veículo é 4,
mas a cauda vai a 39. Desenhar 39 linhas num gráfico é ilegível *e* pesado.

Padrão: os **5 anos-modelo mais recentes**, os outros ficam atrás de links que
mudam a query string — `?anos=1995,1996`. Continua sendo zero JavaScript: o
seletor é uma lista de `<a>`, e cada combinação é uma URL cacheável por si.

Zero km entra como a série `32000`, rotulada `0 km` — nunca "ano 32000".

## O SVG no servidor

Não há biblioteca. A conversão de série para `path` é aritmética:

```ts
function paraPath(pontos: Ponto[], vb: ViewBox): string {
  const x = (p: Ponto) =>
    ((p.anoReferencia * 12 + p.mesReferencia - tMin) / (tMax - tMin)) * vb.w;
  const y = (p: Ponto) =>
    vb.h - ((p.valorCentavos - vMin) / (vMax - vMin)) * vb.h;

  return pontos
    .map((p, i) => `${i ? 'L' : 'M'}${x(p).toFixed(1)} ${y(p).toFixed(1)}`)
    .join(' ');
}
```

Detalhes que importam:

- **`toFixed(1)`.** Coordenadas com 15 casas decimais triplicam o tamanho do
  `path` sem mudar um pixel na tela.
- **`viewBox` + `width="100%"`.** O SVG é responsivo sem media query e sem JS.
- **Sem downsample.** 308 pontos mensais num gráfico de ~900 px dão 3 px por
  ponto; jogar pontos fora não economizaria nada relevante e perderia os degraus
  reais da tabela.
- **Hover.** Implementado como crosshair + tooltip em
  [web/public/cursor.js](web/public/cursor.js): 6 kB de JavaScript à mão, sem
  biblioteca. A régua encosta no mês com dado mais próximo e o tooltip lista
  **todas** as séries daquele mês, então o ponteiro nunca precisa acertar uma
  linha. Funciona por teclado com as mesmas informações. Sem JavaScript o
  gráfico continua inteiro — o tooltip acrescenta leitura rápida, nunca acesso
  exclusivo a um dado.
- **Tema escuro.** `stroke="currentColor"` e `prefers-color-scheme` no CSS; o SVG
  não precisa saber de tema.

## Orçamento de peso

Medido no build, não estimado:

| Item | Tamanho |
|---|---|
| Runtime do Next.js (first load compartilhado) | **103 kB** |
| JS específico da página, no bundle React | **123 B** |
| Biblioteca de chart | **0** |
| Cursor do gráfico (`public/cursor.js`, estático e cacheado) | 6,0 kB |
| Página do gráfico na rede (3 séries × 308 meses) | **51 kB gzip** |
| — a mesma, sem compressão | 232 kB |

O "0 KB de JS" da decisão vale para o **gráfico**, não para a página: o App
Router carrega o runtime dele mesmo numa rota sem um único Client Component. Se
esse baseline incomodar, o caminho é trocar de framework (Astro), não de
biblioteca de gráfico — nenhuma escolha de chart mexe nesses 103 kB. O que a
decisão compra é que o gráfico não *adiciona* 100-250 KB em cima, e que a página
funciona inteira com JavaScript desligado.

Uma surpresa que só apareceu ao medir: **68% do HTML não comprimido é payload
RSC** — o App Router serializa a árvore renderizada de novo dentro de
`<script>self.__next_f.push(...)</script>` para o router do cliente. Dos 215 kB,
o `<main>` de verdade são 67 kB e o payload são 146 kB. Gzip absorve quase tudo
(44 kB na rede), mas o custo é proporcional ao tamanho do DOM — e o maior
contribuinte é a tabela de 308 linhas, que não é opcional (é o que garante que
todo valor é legível sem depender de cor).

## Cache

Os dados mudam **uma vez por mês**. Isso é um presente: praticamente tudo pode
ser ISR com validade longa.

```ts
// app/veiculo/[codigo]/[slug]/page.tsx
export const revalidate = 86400;   // 24 h
```

Não use `generateStaticParams` para pré-renderizar tudo: 11.571 veículos × as
combinações de `?anos=` explodem o build. Deixe o ISR preencher sob demanda — o
primeiro acesso custa 1,2 ms de banco.

Depois do `python load.py --drop` mensal, invalide de uma vez. O mais simples que
funciona é reiniciar o container da app (`docker compose restart app`), que
esvazia o cache do ISR. Se preferir sem downtime, um endpoint protegido:

```ts
// app/api/revalidate/route.ts  — chamado ao fim da carga mensal
if (req.headers.get('x-token') !== process.env.REVALIDATE_TOKEN)
  return new Response('não', { status: 401 });
revalidateTag('fipe');
```

E `REFRESH MATERIALIZED VIEW CONCURRENTLY fipe.precos_atuais` no mesmo passo —
sem isso, a busca continua mostrando os preços do mês anterior.

## Busca

Vai em `fipe.precos_atuais` (~40 k linhas, já com marca/modelo/preço resolvidos),
não na tabela de 9,5 M:

```sql
SELECT codigo_fipe, nome_marca, nome_modelo, ano_modelo, valor_centavos
FROM fipe.precos_atuais
WHERE nome_modelo ILIKE '%' || $1 || '%'
ORDER BY valor_centavos DESC
LIMIT 20;
```

O índice `precos_atuais_modelo_trgm_idx` atende o `ILIKE` com curinga dos dois
lados, que é o caso em que um B-tree não serve para nada. Para tolerar erro de
digitação de verdade ("corola"), troque por `similarity(nome_modelo, $1) > 0.3`
com `ORDER BY similarity(...) DESC` — mesmo índice.

Formatação de moeda: use `fipe.formata_brl(valor_centavos)` no SQL ou
`Intl.NumberFormat('pt-BR')` no servidor. Não faça no cliente — é JS a mais para
produzir o mesmo texto.

## Deploy na VPS

A app entra na `docker-compose.yml` que já existe, como segundo serviço:

```yaml
  app:
    build: ./web
    environment:
      DATABASE_URL: postgresql://app_rw:${APP_DB_PASSWORD}@db:5432/veiculos
    ports: ["3000:3000"]
    depends_on:
      db: { condition: service_healthy }
```

`db:5432`, não `localhost:5433` — dentro da rede do Compose o mapeamento de porta
do host não existe. É a única diferença real entre rodar local e na VPS, e é por
isso que a conexão fica isolada num único módulo:

```ts
// src/db/index.ts
export const db = drizzle(new Pool({
  connectionString: process.env.DATABASE_URL,
  max: 10,
}));
```

Na VPS, ajuste também os parâmetros de memória do Postgres em
[docker-compose.yml](docker-compose.yml#L20): `shared_buffers=1GB` e
`maintenance_work_mem=1GB` foram dimensionados para a carga em lote de 9,5 M
linhas, não para servir consultas. Numa VPS pequena isso pode ser mais RAM do que
a máquina tem.

## Estrutura

```
web/
├── src/
│   ├── app/
│   │   ├── page.tsx
│   │   ├── busca/page.tsx
│   │   └── veiculo/[codigo]/[slug]/page.tsx
│   ├── db/
│   │   ├── index.ts              # Pool + drizzle
│   │   ├── schema/fipe.ts        # espelha sql/*.sql — nunca migrado
│   │   └── schema/app.ts         # migrado pelo Drizzle
│   ├── queries/
│   │   ├── historico.ts
│   │   └── busca.ts
│   └── chart/
│       ├── escala.ts             # domínio → viewBox
│       └── GraficoPreco.tsx      # Server Component, devolve <svg>
├── drizzle/                      # migrations, só schema app
├── drizzle.config.ts
└── Dockerfile
```

`src/queries/` separado dos componentes de propósito: são as funções que a
página de detalhe e um eventual endpoint JSON compartilhariam, e são o lugar
onde a chave natural vira `veiculo_id` — em um ponto só.

## Estado da implementação

Feito, em [web/](web/):

1. ✅ Projeto Next.js 15, `drizzle-orm` + `pg` + `drizzle-kit`.
2. ✅ `src/db/schema/fipe.ts` e o `schemaFilter: ['app']`.
3. ✅ `queries/` — filtros e histórico, validados contra `./psql.sh --app`.
4. ✅ `chart/escala.ts` com 11 testes (`npm run test`).
5. ✅ A página: filtros + SVG + tabela-gêmea, temas claro e escuro.
6. ✅ [Dockerfile](web/Dockerfile) com `output: 'standalone'`.

Falta:

7. Busca textual por trigram — os índices já existem.
8. `schema/app.ts` + primeira migration, quando houver favoritos.
9. O serviço `app` no `docker-compose.yml` da raiz (o YAML está no
   [README do web](web/README.md#produção-o-que-roda-na-vps)).

Os passos 3 e 4 antes do 5 não foram cerimônia: o primeiro render tinha o eixo Y
ancorado em zero, desperdiçando um terço da altura, e foi olhando o PNG que isso
apareceu — o teste que hoje trava essa regressão veio depois.

## Ressalvas conhecidas

**Preço nominal.** A FIPE publica em reais correntes. Uma curva de 2001 a 2026
sobe puxada pela inflação mesmo em carros que se desvalorizaram muito — o
gráfico, lido ingenuamente, mente. Duas saídas: rotular o eixo como "R$
nominais", ou criar `app.ipca (ano, mes, indice)` e oferecer um toggle "valores
de hoje". A segunda é melhor e é exatamente o tipo de tabela que justifica os
dois schemas no mesmo database — vira um JOIN, não uma chamada de rede. Fica
fora do escopo inicial por depender de uma série externa.

**Séries com buracos.** Um veículo pode sumir da tabela por alguns meses e
voltar. Uma `<path>` contínua inventa uma reta no vazio. Quebre o path quando o
intervalo entre dois pontos for maior que um mês.

**Não são só carros.** `fipe.tipos_veiculo` tem `carro`, `moto` e `caminhão`.
Nada no desenho muda, mas a busca e as URLs devem carregar o tipo, ou um
`014003-1` de moto e um de carro brigam pela mesma rota.

**`REFRESH` da materialized view.** Ela não se atualiza sozinha. Se a busca
mostrar preços antigos depois da carga mensal, é esse o motivo.
