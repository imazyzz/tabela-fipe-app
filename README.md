# Tabela FIPE

Compare monthly FIPE reference prices for different model years of the same Brazilian car, motorcycle or truck, then look up the exact value for any month on the chart.

![Five model years of the fictional Aurora 1.6 plotted from January 2022 to December 2026](docs/readme/compare.png)

## Compare model years

The screenshots use a fictional vehicle and synthetic prices. In December 2026, the 2024 Aurora is listed at R$ 85.677,00. How much less would the 2022 model cost at the same reference date?

1. Choose the vehicle type, make and model under **Veículo**, **Marca** and **Modelo**. Click **Filtrar** (apply filters) after each selection. The chart starts with up to five of the newest model years.
2. Set **Ano-modelo** (model year) to **2022** and apply the filter. The green line keeps its color, and the headline now shows R$ 74.937,00.
3. Expand **Ver os 60 meses em tabela** (view 60 months as a table). The December row confirms a **R$ 10.740,00** difference for the same month.

<p align="center">
  <img src="docs/readme/compare-mobile.png" width="42%" alt="Mobile comparison with five model years and the December 2026 price for the 2024 Aurora">
  <img src="docs/readme/monthly-table.png" width="42%" alt="Mobile view filtered to 2022 with the December 2026 price and monthly table expanded">
</p>

Each line follows a **model year**. The horizontal axis shows the **reference month** when FIPE published a price. Values are nominal Brazilian reais, without inflation adjustment. A gap means the dataset has no quote for that month. The [chart logic](web/src/chart/escala.ts) starts a fresh line segment when quotes resume, and the [tests](web/src/chart/escala.test.ts) cover gaps and color stability.

The filters submit a GET form, so you can bookmark the result. Next.js renders the SVG and table on the server. With JavaScript enabled, focus the chart and use the arrow keys to inspect individual months. The [web guide](web/README.md) covers deployment and keyboard controls.

## System design

[![The Python loader builds two PostgreSQL datasets from fipeX. Next.js queries the history for the chart and the latest month for the headline price.](docs/readme/system-design.svg)](docs/readme/system-design.svg)

**Why store the latest month twice?** The chart needs every available month for the selected model years. The headline needs one price from the latest reference month. Building a [materialized view](sql/04_indexes.sql) during import lets the [web queries](web/src/queries/historico.ts) look up that price directly. The trade-off is extra storage and a rebuild when new prices arrive.

**How does the chart stay in order?** The [primary key](sql/01_schema.sql) starts with vehicle ID and model year, followed by reference year and month. That order matches the filters and the chart’s time axis, so PostgreSQL can read each series in chronological order through the same index.

## Run locally

Use a fresh checkout, Docker with Compose, Bash, curl, Python 3.11+ with venv, and Node.js 24 with npm. The Compose project uses port `5433`, container `fipe-postgres` and volume `fipe_pgdata`. Start with those names and the port available. The download takes about 2 GB, plus space for PostgreSQL and the build.

### 1. Set local credentials

From the repository root, generate separate passwords for PostgreSQL and the application. Run this once in a fresh checkout. The commands write both ignored environment files and use the default database name and port.

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -r requirements.txt
python - <<'PY'
from pathlib import Path
from secrets import token_hex

app = token_hex(24)
with Path(".env").open("x") as db:
    db.write(f"POSTGRES_PASSWORD={token_hex(24)}\nAPP_DB_PASSWORD={app}\n")
with Path("web/.env.local").open("x") as web:
    web.write(f"DATABASE_URL=postgresql://app_rw:{app}@localhost:5433/veiculos\n")
PY
```

For manual configuration, see the [database template](.env.example) and [web template](web/.env.example). Use the same `APP_DB_PASSWORD` in the web connection string.

### 2. Load the price history

```bash
./fetch_fipex.sh
python load.py
python load.py --check
```

The [download script](fetch_fipex.sh) skips existing files. The [loader](load.py) starts PostgreSQL 17, reads `fipex/fipex-prices-latest-merged.csv`, runs the [SQL pipeline](sql/) and checks the result. The monthly files in [fipex/2026](fipex/2026/) cover January through August 2026. The merged file supplies the earlier history.

The August 2026 baseline in `ESPERADO` is **9,478,122 prices**, **11,571 vehicles** and **308 months** starting in January 2001. A newer download can trigger `DIVERGE` and exit code 1 after the import. Check the reported month and counts against the source before changing the baseline. Use `python load.py --check` to repeat validation on an existing database.

### 3. Start the app

```bash
cd web
npm ci
npm run dev
```

Open [localhost:3000](http://localhost:3000). To try the comparison with real data, select **Carro** (car), **Honda**, the **Civic** with FIPE code **014003-1**, then **1995**. Apply each filter in turn. The [August 2026 snapshot](fipex/2026/08/fipex-prices.csv) lists **R$ 17.723,00** for that model year. Look for the August row if the headline shows a later month.

## Check the numbers

From the repository root, run `./psql.sh --app` and paste this query to compare the table with the chart.

```sql
SELECT ano_referencia, mes_referencia, valor_formatado
FROM fipe.precos_flat
WHERE nome_marca = 'Honda' AND codigo_fipe = '014003-1'
  AND ano_modelo = 1995 AND ano_referencia = 2026 AND mes_referencia = 8;
```

PostgreSQL stores integer cents. The [views](sql/04_indexes.sql) expose formatted prices in `fipe.precos_flat` and keep the latest reference month in `fipe.precos_atuais`. The [history query](web/src/queries/historico.ts) reads the selected years from `fipe.precos`. The application role `app_rw` can read FIPE data and create foreign keys to it from the separate `app` schema.

For a monthly refresh, replace the merged CSV and run `python load.py --drop` from the root. This drops and rebuilds the entire `fipe` schema with `CASCADE`, which can remove dependent objects such as foreign keys in other schemas. Back up those definitions before reloading.

Run the web checks from the root after stopping the development server.

```bash
npm test --prefix web
npm run typecheck --prefix web
npm run build --prefix web
```

## Data and design

[fipeX](https://fipex.com.br) publishes the [vehicle dataset](fipex/README.md) under [CC0 1.0](fipex/LICENSE). The [database notes](BANCO.md), [application design](APLICACAO.md) and [sample SQL queries](sql/analises.sql) provide more detail in Portuguese.
