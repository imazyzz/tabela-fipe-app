#!/usr/bin/env bash
# Abre um psql no container, lendo as credenciais do .env.
#
#   ./psql.sh                      # shell interativo
#   ./psql.sh -c "SELECT 1"        # comando unico
#   ./psql.sh --app                # conecta como app_rw (permissoes da aplicacao)
set -euo pipefail
cd "$(dirname "$0")"

set -a; . ./.env; set +a

usuario="${POSTGRES_USER:-postgres}"
senha="$POSTGRES_PASSWORD"
if [[ "${1:-}" == "--app" ]]; then
    usuario="app_rw"
    senha="$APP_DB_PASSWORD"
    shift
fi

exec docker compose exec -it -e PGPASSWORD="$senha" db \
    psql -U "$usuario" -d "${POSTGRES_DB:-veiculos}" "$@"
