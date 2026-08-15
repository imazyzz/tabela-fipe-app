#!/usr/bin/env python3
"""Carrega o dataset fipeX no Postgres.

Sobe o container (se preciso), aplica o schema, ingere o TSV via COPY
server-side e normaliza tudo dentro do banco.

Uso:
    python load.py              # carga completa (falha se ja houver dados)
    python load.py --drop       # recria o schema fipe do zero
    python load.py --check      # so valida o que ja esta carregado
"""

from __future__ import annotations

import argparse
import os
import subprocess
import sys
import time
from pathlib import Path

import psycopg
import psycopg.sql
from dotenv import load_dotenv

RAIZ = Path(__file__).parent
SQL = RAIZ / "sql"

# Caminho do CSV *dentro do container* (./fipex montado read-only em /data).
# COPY server-side le o arquivo direto do disco, sem empurrar 913 MB pelo
# cliente Python.
CSV_NO_CONTAINER = "/data/fipex-prices-latest-merged.csv"
CSV_NO_HOST = RAIZ / "fipex" / "fipex-prices-latest-merged.csv"

# Valores esperados, apurados por inspecao do dataset. Servem de guarda contra
# uma carga silenciosamente parcial. Ao trocar o dataset por uma referencia
# nova, esses numeros mudam -- veja --check, que reporta o valor real.
ESPERADO = {
    "precos": 9_478_122,
    "veiculos": 11_571,
    "periodos": 308,
}


def log(msg: str) -> None:
    print(f"  {msg}", flush=True)


def etapa(msg: str) -> float:
    print(f"\n=> {msg}", flush=True)
    return time.monotonic()


def fim(inicio: float) -> None:
    log(f"ok ({time.monotonic() - inicio:.1f}s)")


def docker(*args: str, **kwargs) -> subprocess.CompletedProcess:
    return subprocess.run(
        ["docker", "compose", *args], cwd=RAIZ, check=True, **kwargs
    )


def sobe_container() -> None:
    inicio = etapa("Subindo o Postgres")
    docker("up", "-d")

    # docker compose up -d retorna antes do healthcheck passar.
    for _ in range(60):
        r = subprocess.run(
            ["docker", "inspect", "-f", "{{.State.Health.Status}}", "fipe-postgres"],
            capture_output=True,
            text=True,
        )
        if r.stdout.strip() == "healthy":
            fim(inicio)
            return
        time.sleep(2)

    sys.exit("erro: o container nao ficou saudavel em 120s. Veja: docker compose logs db")


def conecta(dbname: str | None = None) -> psycopg.Connection:
    return psycopg.connect(
        host="localhost",
        port=os.environ.get("POSTGRES_PORT", "5433"),
        dbname=dbname or os.environ.get("POSTGRES_DB", "veiculos"),
        user=os.environ.get("POSTGRES_USER", "postgres"),
        password=os.environ["POSTGRES_PASSWORD"],
        autocommit=True,
    )


def roda_sql(conn: psycopg.Connection, arquivo: str) -> None:
    inicio = etapa(f"Aplicando {arquivo}")
    conn.execute((SQL / arquivo).read_text())
    fim(inicio)


def ja_carregado(conn: psycopg.Connection) -> bool:
    existe = conn.execute("SELECT to_regclass('fipe.precos')").fetchone()[0]
    if not existe:
        return False
    return conn.execute("SELECT EXISTS (SELECT 1 FROM fipe.precos)").fetchone()[0]


def copia_csv(conn: psycopg.Connection) -> None:
    inicio = etapa("Ingerindo o CSV (COPY server-side)")
    if not CSV_NO_HOST.exists():
        sys.exit(f"erro: {CSV_NO_HOST} nao encontrado.")
    log(f"{CSV_NO_HOST.stat().st_size / 1e9:.2f} GB de {CSV_NO_HOST.name}")

    # FORMAT text, nao csv: o arquivo tem 67 linhas com aspas duplas soltas em
    # nomes de modelo, que o parser CSV trataria como delimitador de campo. O
    # risco inverso do formato text -- barra invertida como escape -- nao existe
    # aqui: o arquivo nao tem nenhuma.
    #
    # Sem NULL '': em FORMAT text o marcador de NULL e \N, entao campo vazio
    # chega como string vazia. Isso importa porque ano_modelo vazio significa
    # zero km, e 03_normalize.sql testa exatamente por ''.
    conn.execute(
        f"COPY fipe_staging.raw FROM '{CSV_NO_CONTAINER}' "
        "WITH (FORMAT text, DELIMITER E'\\t', HEADER true)"
    )
    linhas = conn.execute("SELECT count(*) FROM fipe_staging.raw").fetchone()[0]
    log(f"{linhas:,} linhas em staging")
    fim(inicio)


def define_senha_app(conn: psycopg.Connection) -> None:
    senha = os.environ.get("APP_DB_PASSWORD")
    if not senha:
        log("APP_DB_PASSWORD nao definida; role app_rw fica sem senha")
        return
    # ALTER ROLE e comando utilitario: nao aceita parametro vinculado. sql.Literal
    # faz o escape corretamente -- nunca montar essa string com f-string.
    conn.execute(
        psycopg.sql.SQL("ALTER ROLE app_rw PASSWORD {}").format(
            psycopg.sql.Literal(senha)
        )
    )
    log("senha da role app_rw definida")


def valida(conn: psycopg.Connection) -> bool:
    inicio = etapa("Validando")
    real = {
        "precos": conn.execute("SELECT count(*) FROM fipe.precos").fetchone()[0],
        "veiculos": conn.execute("SELECT count(*) FROM fipe.veiculos").fetchone()[0],
        "periodos": conn.execute(
            "SELECT count(*) FROM ("
            "  SELECT DISTINCT ano_referencia, mes_referencia FROM fipe.precos"
            ") x"
        ).fetchone()[0],
    }

    ok = True
    for chave, esperado in ESPERADO.items():
        marca = "ok " if real[chave] == esperado else "DIVERGE"
        if real[chave] != esperado:
            ok = False
        log(f"{marca}  {chave:10s} {real[chave]:>12,}  (esperado {esperado:,})")

    ref = conn.execute("SELECT * FROM fipe.referencia_atual").fetchone()
    log(f"      referencia mais recente: {ref[0]}-{ref[1]:02d}")

    # relkind r/m apenas: pg_total_relation_size ja soma os indices da tabela,
    # entao incluir as relacoes de indice (relkind='i') contaria em dobro.
    tamanho = conn.execute(
        "SELECT pg_size_pretty(sum(pg_total_relation_size(c.oid)))"
        "  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace"
        " WHERE n.nspname = 'fipe' AND c.relkind IN ('r', 'm')"
    ).fetchone()[0]
    log(f"      tamanho do schema fipe: {tamanho}")

    if not ok:
        log("")
        log("Contagens divergem do esperado. Se voce trocou o dataset por uma")
        log("referencia mais nova, atualize ESPERADO em load.py com os valores acima.")
    fim(inicio)
    return ok


def main() -> int:
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--drop", action="store_true", help="recria o schema fipe do zero")
    p.add_argument("--check", action="store_true", help="so valida o que ja esta carregado")
    args = p.parse_args()

    load_dotenv(RAIZ / ".env")
    if "POSTGRES_PASSWORD" not in os.environ:
        sys.exit("erro: POSTGRES_PASSWORD nao definida. Copie .env.example para .env.")

    inicio_total = time.monotonic()
    sobe_container()

    with conecta() as conn:
        if args.check:
            return 0 if valida(conn) else 1

        if args.drop:
            inicio = etapa("Removendo o schema fipe existente")
            conn.execute("DROP SCHEMA IF EXISTS fipe CASCADE")
            conn.execute("DROP SCHEMA IF EXISTS fipe_staging CASCADE")
            fim(inicio)
        elif ja_carregado(conn):
            sys.exit(
                "erro: fipe.precos ja tem dados. Use --drop para recarregar do zero "
                "ou --check para validar."
            )

        roda_sql(conn, "01_schema.sql")
        define_senha_app(conn)
        roda_sql(conn, "02_staging.sql")
        copia_csv(conn)
        roda_sql(conn, "03_normalize.sql")
        roda_sql(conn, "04_indexes.sql")

        ok = valida(conn)

    porta = os.environ.get("POSTGRES_PORT", "5433")
    db = os.environ.get("POSTGRES_DB", "veiculos")
    print(f"\nPronto em {time.monotonic() - inicio_total:.0f}s.")
    print(f"  postgresql://app_rw:***@localhost:{porta}/{db}")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
