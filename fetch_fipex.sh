#!/usr/bin/env bash
# Baixa os arquivos consolidados do dataset fipeX (~2 GB no total).
#
# Eles nao ficam no Git: cada CSV tem 913 MB e o GitHub rejeita qualquer arquivo
# acima de 100 MB. Os dumps mensais em fipex/2026/ esses sim estao versionados.
#
# Fonte: https://huggingface.co/datasets/alanwgt/fipex-veiculos-brasil (CC0-1.0)
set -euo pipefail

BASE="https://huggingface.co/datasets/alanwgt/fipex-veiculos-brasil/resolve/main"
DESTINO="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)/fipex"

# load.py so precisa do -merged.csv. Os outros tres sao opcionais.
ARQUIVOS=(
  fipex-prices-latest-merged.csv
  fipex-prices-latest-merged.parquet
  fipex-prices-latest.csv
  fipex-prices-latest.parquet
)

mkdir -p "$DESTINO"
for arquivo in "${ARQUIVOS[@]}"; do
  if [[ -f "$DESTINO/$arquivo" ]]; then
    echo "ja existe, pulando: $arquivo"
    continue
  fi
  echo "baixando: $arquivo"
  curl -fL --progress-bar -o "$DESTINO/$arquivo" "$BASE/$arquivo?download=true"
done

echo "pronto, em $DESTINO"
