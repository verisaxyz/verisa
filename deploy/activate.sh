#!/bin/bash
# Run on the server as root. Asks for the OpenRouter key (hidden), tests it with one tiny
# real call, stores it in /opt/verisa/.env and starts the keeper. The key is never printed.
set -euo pipefail
ENVF=/opt/verisa/.env
read -rsp "OpenRouter API key (tidak akan tampil): " KEY; echo
[[ "$KEY" =~ ^sk-or-[A-Za-z0-9_-]+$ ]] || { echo "Format key salah (harus diawali sk-or-)."; exit 1; }
read -rp "Batas biaya per hari dalam USD [3]: " BUD; BUD=${BUD:-3}
[[ "$BUD" =~ ^[0-9]+(\.[0-9]+)?$ ]] || { echo "Batas biaya harus angka."; exit 1; }
CODE=$(printf 'header = "Authorization: Bearer %s"\n' "$KEY" | curl -s -m 60 -o /dev/null -w '%{http_code}' -K - \
  -H 'content-type: application/json' \
  -d '{"model":"minimax/minimax-m3","messages":[{"role":"user","content":"Say OK"}],"max_tokens":200}' \
  https://openrouter.ai/api/v1/chat/completions) || true
case "$CODE" in
  200) echo "Key valid." ;;
  401) echo "Key ditolak OpenRouter (401)."; exit 1 ;;
  402) echo "Saldo OpenRouter belum cukup (402)."; exit 1 ;;
  *) echo "Tes OpenRouter gagal (HTTP $CODE). Tidak ada yang diubah."; exit 1 ;;
esac
TMP=$(mktemp /opt/verisa/.env.XXXXXX)
grep -vE '^(OPENROUTER_API_KEY|DAILY_BUDGET_USD)=' "$ENVF" > "$TMP" || true
printf 'OPENROUTER_API_KEY=%s\nDAILY_BUDGET_USD=%s\n' "$KEY" "$BUD" >> "$TMP"
chown verisa:verisa "$TMP"; chmod 600 "$TMP"; mv "$TMP" "$ENVF"
systemctl restart verisa-web
systemctl enable verisa-keeper >/dev/null 2>&1
systemctl restart --no-block verisa-keeper
echo "Selesai. Validasi detektor berjalan, lalu epoch pertama dibuka otomatis."
