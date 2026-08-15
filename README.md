# Dataset FIPE em Postgres

Sobe um Postgres em Docker e carrega o dataset [fipeX](https://fipex.com.br)
(9,5 milhões de preços de veículos, 2001-01 a 2026-08) num schema modelado,
pronto para servir de backend de aplicação.

## Como subir

```bash
cp .env.example .env          # ajuste as senhas
./fetch_fipex.sh              # baixa o CSV consolidado, ~2 GB
pip install -r requirements.txt
python load.py                # ~2 minutos
```

O `fetch_fipex.sh` existe porque os arquivos consolidados do fipeX (913 MB cada
CSV) não cabem no Git: o GitHub rejeita qualquer arquivo acima de 100 MB. Os
dumps mensais em `fipex/2026/` esses sim estão versionados, e o consolidado é
só a concatenação deles.

O `load.py` sobe o container, aplica o schema, ingere o CSV e valida o
resultado. Ele se recusa a rodar sobre dados já carregados — use `--drop` para
recarregar do zero e `--check` para só validar.

## Conexão

```
postgresql://app_rw:<APP_DB_PASSWORD>@localhost:5433/veiculos
```

Porta 5433 porque a 54322 já está ocupada pelo Supabase local.

## Estrutura

```
database veiculos
├── schema fipe   ← dados da FIPE, read-only, recarregado por inteiro todo mês
├── schema app    ← suas tabelas
└── schema public ← vazio, CREATE revogado
```

Os dois schemas ficam **no mesmo database de propósito**: Postgres não faz JOIN
entre databases (só via `postgres_fdw`, que é lento e chato). Como sua aplicação
vai querer cruzar as tabelas dela com as da FIPE, separar em dois databases
transformaria um JOIN comum numa chamada de rede.

A role `app_rw` é dona do schema `app` e tem apenas `SELECT` + `REFERENCES` no
schema `fipe`. Ou seja: a aplicação pode consultar e criar chaves estrangeiras
apontando para `fipe.veiculos`, mas não consegue alterar nem apagar nada lá.

```sql
-- funciona: FK entre schemas
CREATE TABLE app.favoritos (
    id         serial PRIMARY KEY,
    veiculo_id int NOT NULL REFERENCES fipe.veiculos,
    apelido    text
);

-- funciona: JOIN direto
SELECT f.apelido, vc.nome_marca, vc.nome_modelo,
       fipe.formata_brl(pa.valor_centavos) AS valor_hoje
FROM app.favoritos f
JOIN fipe.veiculos_completo vc ON vc.veiculo_id = f.veiculo_id
JOIN fipe.precos_atuais    pa ON pa.veiculo_id = f.veiculo_id;
```

## Tabelas

| Objeto | Linhas | O que é |
|---|---:|---|
| `fipe.precos` | 9.478.122 | Fato: um preço por (veículo, ano do modelo, mês de referência) |
| `fipe.veiculos` | 11.571 | Código FIPE + marca + modelo + combustível + tipo |
| `fipe.marcas` | 234 | |
| `fipe.combustiveis` | 7 | |

Total: ~1 GB (472 MB de dados, 570 MB de índices).

### Views

| View | Para quê |
|---|---|
| `fipe.precos_flat` | As **mesmas 12 colunas do CSV original**, mesmos nomes e ordem. Use para portar qualquer query escrita contra o dataset bruto, inclusive os exemplos em [fipex/examples/duckdb.sql](fipex/examples/duckdb.sql), sem alteração. |
| `fipe.veiculos_completo` | `fipe.veiculos` com marca e combustível resolvidos |
| `fipe.precos_atuais` | *Materialized view* só com o mês de referência mais recente (~40k linhas). Uma app pergunta "quanto vale hoje" na maior parte das vezes; isso evita tocar nos 9,5M. |
| `fipe.referencia_atual` | O período mais recente disponível |

`fipe.formata_brl(centavos)` reproduz o `valor_formatado` do CSV
(`1025800 → "R$ 10.258,00"`). A coluna não é persistida por ser função pura de
`valor_centavos` — materializá-la custaria ~200 MB de texto repetido.

### Duas decisões de modelagem que valem saber

**`ano_modelo = 32000` significa zero km.** No CSV, veículos zero km vêm com
`ano_modelo` vazio e `zero_km = true` — as duas colunas são perfeitamente
redundantes (506.004 linhas, correlação 1:1). Guardamos só `ano_modelo`, usando
32000, que é o código da própria FIPE, o que mantém a chave primária sem
`NULL`s. As views expõem `ano_modelo` como `NULL` e um booleano `zero_km`, como
no original.

**A chave do veículo é composta, não o código FIPE.** 13 códigos aparecem com
mais de um nome de modelo e 9 com mais de uma marca ao longo do histórico, então
a chave natural é (código, marca, modelo, combustível, tipo).

## Consultas de exemplo

```sql
-- Histórico completo de preço de um veículo (0,2 ms, 308 meses)
SELECT p.ano_referencia, p.mes_referencia, fipe.formata_brl(p.valor_centavos)
FROM fipe.veiculos v
JOIN fipe.precos p ON p.veiculo_id = v.id
WHERE v.codigo_fipe = '014003-1' AND p.ano_modelo = 1995
ORDER BY p.ano_referencia, p.mes_referencia;

-- Busca textual tolerante a erro de digitação (índice trigram)
SELECT codigo_fipe, nome_marca, nome_modelo, ano_modelo,
       fipe.formata_brl(valor_centavos)
FROM fipe.precos_atuais
WHERE nome_modelo ILIKE '%civic%'
ORDER BY valor_centavos DESC LIMIT 20;
```

## Atualização mensal

Quando a FIPE publicar uma nova referência:

```bash
# substitua fipex/fipex-prices-latest-merged.csv pelo novo arquivo, e:
python load.py --drop
```

O schema `fipe` é recarregado por inteiro; o schema `app` não é tocado. As
contagens esperadas ficam em `ESPERADO` no topo do [load.py](load.py) — atualize
com os valores que o próprio script reporta.

## Verificação feita

- **Paridade com o CSV**: total de registros, marcas únicas (234), veículos
  únicos (11.359) e intervalo de períodos batem com o arquivo original. A única
  diferença são 83 linhas duplicadas exatas do CSV, removidas na carga (foi
  verificado que nenhuma carregava valor divergente).
- **`fipe.formata_brl`**: testada contra os **616.465** pares distintos
  (`valor_centavos`, `valor_formatado`) do CSV — zero divergências.
- **Planos de execução**: histórico de um veículo usa index scan nos dois lados
  (13 páginas, 0,2 ms); busca textual usa o índice trigram (0,3 ms). Nenhum seq
  scan sobre os 9,5M.
- **Isolamento**: `app_rw` lê `fipe`, cria FK para `fipe.veiculos` e cria tabelas
  em `app`; `INSERT`/`DELETE` em `fipe` e `CREATE` em `public` são recusados.

## O que não está carregado

- A versão `original` do dataset (nomes de modelo como publicados em cada
  período, sem consolidação de renomeações) e os dumps mensais em `fipex/2026/`.
  Ambos são redundantes com o histórico consolidado; o schema comporta os dois
  depois, se precisar rastrear renomeações.
- `fipe.precos` não é particionada — 9,5M linhas é pequeno para Postgres.

## Se um dia virar serviço separado

Faz sentido expor a FIPE como serviço próprio quando aparecer um **segundo**
consumidor, ou se você quiser deployar/versionar separado. Para uma aplicação só,
é uma camada de rede a mais para resolver um problema que ainda não existe — e
você perde o JOIN.

O custo de adiar é baixo: o schema `fipe` é read-only e autocontido, então a
fronteira já está desenhada. Extrair depois é mover um schema, não redesenhar.
