# Estado atual do banco

Levantado em 14/08/2026 contra o container `fipe-postgres` em execução, não a
partir dos arquivos em [sql/](sql/). Todos os números abaixo vieram de consulta
ao banco.

Postgres 17-alpine · database `veiculos` · **1066 MB** · porta 5433 no host
Extensões: `pg_trgm` 1.6, `plpgsql` 1.0
Referência mais recente carregada: **2026-08**

## Mapa dos objetos

| Objeto | Tipo | Linhas | Dados | Índices | Total |
|---|---|---:|---:|---:|---:|
| `fipe.precos` | tabela | 9.478.122 | 472 MB | 570 MB | **1042 MB** |
| `fipe.veiculos` | tabela | 11.571 | 968 kB | 3,0 MB | 4,0 MB |
| `fipe.marcas` | tabela | 234 | 16 kB | 48 kB | 80 kB |
| `fipe.combustiveis` | tabela | 7 | 8 kB | 32 kB | 48 kB |
| `fipe.tipos_veiculo` | tabela | 3 | 8 kB | 16 kB | 32 kB |
| `fipe.precos_atuais` | matview | 50.838 | 6,0 MB | 5,7 MB | 11,8 MB |
| `fipe.veiculos_completo` | view | — | 0 | 0 | 0 |
| `fipe.precos_flat` | view | — | 0 | 0 | 0 |
| `fipe.referencia_atual` | view | — | 0 | 0 | 0 |
| `app.*` | — | **vazio, 0 tabelas** | | | |

Os índices custam **mais que os dados** em `fipe.precos` (570 MB contra 472 MB).
Isso é intencional e é o que faz a consulta do gráfico rodar em milissegundos —
mas é a primeira coisa a revisar se a VPS tiver disco apertado (veja
[Índices](#índices)).

## Tabela a tabela

### `fipe.precos` — o fato, 9.478.122 linhas

Um preço por (veículo, ano-modelo, mês de referência).

| Coluna | Tipo | |
|---|---|---|
| `veiculo_id` | `integer` | NOT NULL → `fipe.veiculos(id)` |
| `ano_modelo` | `smallint` | NOT NULL · **32000 = zero km** |
| `ano_referencia` | `smallint` | NOT NULL · CHECK 1990–2100 |
| `mes_referencia` | `smallint` | NOT NULL · CHECK 1–12 |
| `valor_centavos` | `bigint` | NOT NULL · CHECK ≥ 0 |

```
3604 | 1997 | 2026 | 8 | 1896200      -- Civic 1997, ago/2026, R$ 18.962,00
```

**PK `(veiculo_id, ano_modelo, ano_referencia, mes_referencia)`.** A ordem das
colunas não é acidental: é exatamente a ordem em que a página de detalhe quer ler
os dados, então o gráfico sai de um index scan sem `SORT`.

Cobertura temporal: **308 meses**, de `2001-01` a `2026-08`, sem buracos no
conjunto de períodos.

Distribuição por tipo de veículo:

| Tipo | Veículos | Preços |
|---|---:|---:|
| carro | 7.547 | 5.831.745 |
| caminhão | 1.997 | 2.154.885 |
| moto | 2.027 | 1.491.492 |

Séries distintas (veículo × ano-modelo): **59.449**. Mediana de 148 pontos por
série, máximo 308. Mediana de 4 anos-modelo por veículo, máximo 39.

Maior valor do dataset: `976574400` (R$ 9.765.744,00) — quatro ordens de grandeza
abaixo de `Number.MAX_SAFE_INTEGER`, então `bigint` pode virar `number` em JS sem
risco.

### `fipe.veiculos` — 11.571 linhas

| Coluna | Tipo | |
|---|---|---|
| `id` | `integer` | PK, `GENERATED ALWAYS AS IDENTITY` — **não é estável** |
| `codigo_fipe` | `text` | NOT NULL · não é único |
| `tipo` | `text` | NOT NULL → `tipos_veiculo` |
| `marca_id` | `smallint` | NOT NULL → `marcas` |
| `nome_modelo` | `text` | NOT NULL |
| `combustivel` | `char(1)` | NOT NULL → `combustiveis` |

```
3604 | 014003-1 | carro | 101 | Civic Sedan EX/ EXS Aut. 4p/ Del-Sol 2p | g
```

A chave real é a UNIQUE `(codigo_fipe, marca_id, nome_modelo, combustivel,
tipo)`. `codigo_fipe` sozinho não serve: são 11.359 códigos distintos para 11.571
veículos — **207 códigos apontam para mais de um veículo**, até 3. Mesmo
`(codigo_fipe, tipo, combustivel)` ainda colide em 22 casos.

### `fipe.marcas` — 234 linhas

`id` (`smallint`, IDENTITY, PK) · `nome` (`text`, UNIQUE).

As oito maiores por número de veículos: Fiat 626, VW - VolksWagen 616,
GM - Chevrolet 589, Mercedes-Benz 565, Ford 528, BMW 464, SCANIA 433, Renault 338.

### `fipe.combustiveis` — 7 linhas

`sigla` (`char(1)`, PK) · `nome` (`text`, UNIQUE). O conteúdo inteiro:

| Sigla | Nome | Veículos |
|---|---|---:|
| `g` | Gasolina | 5.693 |
| `d` | Diesel | 3.075 |
| `f` | Flex | 1.941 |
| `h` | Híbrido | 338 |
| `l` | Elétrico | 324 |
| `e` | Álcool | 174 |
| `n` | Gás Natural | 26 |

### `fipe.tipos_veiculo` — 3 linhas

`tipo` (`text`, PK): `carro`, `moto`, `caminhão`. Note o acento — vai na URL e no
`WHERE`.

## Views

### `fipe.precos_atuais` (materialized) — 50.838 linhas, 11,8 MB

Snapshot do mês mais recente com marca, modelo e combustível já resolvidos. É a
tabela que a busca e as listagens devem usar: **50.838 linhas em vez de 9,5 M**,
e cabe inteira em memória.

12 colunas: `veiculo_id`, `codigo_fipe`, `tipo_veiculo`, `nome_marca`,
`nome_modelo`, `nome_combustivel`, `ano_modelo_fipe`, `ano_modelo`, `zero_km`,
`valor_centavos`, `ano_referencia`, `mes_referencia`.

```
1 | 001001-4 | carro | Fiat | Fiorino Furgão 1.5 mpi / i.e | 1995 | 1995 | f | 870700
```

`ano_modelo_fipe` carrega a sentinela crua (32000) e nunca é NULL; `ano_modelo` é
o mesmo com 32000 → NULL; `zero_km` é o booleano derivado. A redundância existe
porque `REFRESH CONCURRENTLY` exige índice único sobre colunas não-nuláveis.

**Não se atualiza sozinha.** Depois de cada carga mensal:
`REFRESH MATERIALIZED VIEW CONCURRENTLY fipe.precos_atuais;`

### `fipe.veiculos_completo`

`fipe.veiculos` com marca e combustível resolvidos — 7 colunas. Evita repetir os
dois JOINs.

### `fipe.precos_flat`

As 12 colunas do CSV original, mesmos nomes e ordem, com `valor_formatado`
calculado por `fipe.formata_brl()`. Serve para rodar sem alteração queries
escritas contra o dataset bruto. **A aplicação não deve usá-la**: ela dá JOIN
sobre os 9,5 M e formata moeda em SQL.

### `fipe.referencia_atual`

Uma linha: `(2026, 8)`.

### `fipe.formata_brl(bigint) → text`

`IMMUTABLE`, `PARALLEL SAFE`. `1025800 → "R$ 10.258,00"`.

## Índices

| Índice | Tamanho | Atende |
|---|---:|---|
| `precos_pkey` | 285 MB | **Histórico de um veículo** — a consulta do gráfico |
| `precos_referencia_idx` | 285 MB | "Tudo da tabela de um mês X" |
| `precos_atuais_modelo_trgm_idx` | 2,9 MB | Busca textual (GIN trigram) |
| `precos_atuais_pkey` | 1,1 MB | UNIQUE, habilita `REFRESH CONCURRENTLY` |
| `precos_atuais_marca_idx` | 1,0 MB | Marca → modelos, com preço de hoje |
| `precos_atuais_codigo_idx` | 728 kB | Lookup por código FIPE no mês atual |
| `veiculos_nome_modelo_trgm_idx` | 1000 kB | Busca textual em todo o histórico |
| `veiculos_natural_key` | 848 kB | **URL → `veiculo_id`** (UNIQUE) |
| `veiculos_marca_idx` | 608 kB | Navegação marca → modelos |
| `veiculos_codigo_fipe_idx` | 368 kB | Lookup por código FIPE |
| `veiculos_pkey` | 272 kB | PK |
| dimensões | 128 kB | PKs e UNIQUEs de marcas/combustíveis/tipos |

`precos_referencia_idx` custa **285 MB para uma rota que a aplicação planejada
não tem**: "mostre a tabela inteira de março/2019". O mês atual já é servido por
`precos_atuais`. Se o disco da VPS apertar, é o candidato óbvio — 285 MB, um
`DROP INDEX`, e nenhuma consulta do desenho atual muda de plano. Só derrube
depois de confirmar que nenhuma análise em [sql/analises.sql](sql/analises.sql)
depende dele.

## Roles e permissões

Verificado no banco, não deduzido do SQL:

| Schema | Dono | `app_rw` USAGE | `app_rw` CREATE |
|---|---|---|---|
| `fipe` | `postgres` | sim | **não** |
| `app` | **`app_rw`** | sim | sim |
| `public` | `pg_database_owner` | sim | **não** |

`app_rw` tem `SELECT` + `REFERENCES` em todos os objetos de `fipe`, **incluindo a
materialized view** (`has_table_privilege` = true; ela não aparece no
`information_schema` porque matviews não são padrão SQL — a permissão existe).

Testes de isolamento, executados agora:

```
app_rw pode SELECT fipe.precos_atuais  → sim (50838 linhas)
app_rw pode INSERT em fipe.precos      → não
app_rw pode DELETE em fipe.veiculos    → não
app_rw pode CREATE em public           → não
```

Conexão da aplicação:
`postgresql://app_rw:<APP_DB_PASSWORD>@localhost:5433/veiculos`

`max_connections` = 100, com 6 em uso. Um pool de 10 na aplicação é folgado.

---

# Como este banco está preparado para a aplicação

## Cada consulta da app já tem um índice, medido

Estas são as quatro consultas que a aplicação de
[APLICACAO.md](APLICACAO.md) faz, rodadas agora contra o banco:

**1. URL → `veiculo_id`** (resolver `/veiculo/014003-1/honda-civic...`)

```
Index Scan using veiculos_natural_key  (rows=1)
Buffers: shared hit=5 · Execution Time: 0.095 ms
```

O único ponto fraco é a marca: `Seq Scan on marcas` descartando 100 linhas. Sobre
234 linhas em 2 páginas isso é mais rápido que um índice, e o planner está certo.

**2. Histórico do gráfico** — no pior veículo do dataset (39 anos-modelo):

```
Index Scan using precos_pkey  (rows=6522)
Buffers: shared hit=71 · Execution Time: 1.192 ms
```

71 páginas de buffer para 6.522 pontos, zero heap fetches fora do índice, sem
`SORT` — a PK já entrega na ordem do gráfico. O caso mediano lê ~600 pontos.

**3. Busca textual** — `precos_atuais_modelo_trgm_idx` (GIN) atende `ILIKE
'%civic%'`, o caso em que um B-tree é inútil. Sobre 50.838 linhas.

**4. Preço de hoje / listagens** — `precos_atuais` inteira tem 6 MB de dados e
fica em `shared_buffers` (1 GB configurado). Nenhuma listagem toca os 9,5 M.

Não há consulta planejada da aplicação que caia em seq scan sobre `fipe.precos`.

## O schema `app` está vazio e é seu

Zero tabelas. `app_rw` é o **dono** do schema, com `CREATE` — então o
`drizzle-kit migrate` roda com a mesma credencial da aplicação, sem superusuário
no deploy.

E o motivo de `app` e `fipe` viverem no mesmo database: `app_rw` tem
`REFERENCES` em `fipe`, então JOIN entre os dois schemas é um JOIN comum, e
tabelas suas (favoritos, alertas, uma série de IPCA para deflacionar preços)
cruzam com a FIPE sem sair do banco.

## O que ainda falta fazer

**1. Nada em `app` deve referenciar `fipe.veiculos(id)`.** `id` é
`GENERATED ALWAYS AS IDENTITY` e a carga mensal roda `DROP SCHEMA fipe CASCADE`
([load.py:203](load.py#L203)): os IDs são reatribuídos e o `CASCADE` remove
silenciosamente qualquer FK vinda de `app`, deixando as linhas apontando para
outros veículos. Guarde a chave natural. Detalhado em
[APLICACAO.md](APLICACAO.md#a-armadilha-fipeveiculosid-não-é-estável).

**2. `REFRESH MATERIALIZED VIEW CONCURRENTLY fipe.precos_atuais`** precisa entrar
no procedimento mensal. Sem isso a busca serve preços do mês anterior sem
sinalizar erro.

**3. `search_path`.** O padrão de `app_rw` é `"$user", public` — ou seja, nenhum
dos dois schemas úteis. Toda query precisa qualificar `fipe.` / `app.`. O Drizzle
faz isso automaticamente via `pgSchema()`, então na prática só afeta SQL escrito à
mão e sessões de `psql`.

**4. Memória dimensionada para carga, não para servir.** `shared_buffers=1GB`,
`work_mem=128MB`, `maintenance_work_mem=1GB` em
[docker-compose.yml](docker-compose.yml#L20) foram escolhidos para ingerir 9,5 M
linhas. Numa VPS pequena rodando app + banco, `work_mem=128MB` por operação de
ordenação é agressivo. Revise antes do deploy.

**5. `synchronous_commit=off`** está ligado. Aceitável para dados públicos
recarregáveis; deixa de ser quando `app.*` guardar dados de usuário que não podem
sumir num crash. Nesse momento, ligue de volta.

## Checklist de prontidão

| | |
|---|---|
| Dados carregados e validados | pronto — 9.478.122 linhas, 308 meses |
| Índices para as rotas da app | pronto — nenhuma consulta em seq scan |
| Role de aplicação isolada | pronto — verificado agora |
| Schema `app` disponível | pronto — vazio, `app_rw` é dono |
| Snapshot do mês atual | pronto — `precos_atuais`, 50.838 linhas |
| Chave estável para URLs | **decisão pendente** — usar chave natural |
| Rotina mensal com `REFRESH` | **falta** |
| Tuning para servir consultas | **falta** — revisar antes da VPS |

## Divergências com o README

- [README.md:78](README.md#L78) estima `fipe.precos_atuais` em "~40k linhas"; a
  contagem real é **50.838**.
- [README.md:70](README.md#L70) diz "~1 GB (472 MB de dados, 570 MB de índices)"
  — confere para `fipe.precos`; o database inteiro está em **1066 MB**.
- O exemplo de `app.favoritos` em [README.md:47](README.md#L47) usa
  `REFERENCES fipe.veiculos`, que não sobrevive à carga mensal (item 1 acima).
