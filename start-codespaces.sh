#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")"
if [ ! -f .admin_token ]; then
  head -c 18 /dev/urandom | base64 | tr -d '/+=' > .admin_token
fi
export ADMIN_TOKEN="$(cat .admin_token)"
export PORT="${PORT:-3000}"
echo "==============================================="
echo "EncodeVids jalan di port $PORT"
echo "Admin token kamu: $ADMIN_TOKEN"
echo "Buka tab PORTS di VS Code, klik ikon globe"
echo "di port 3000 untuk membuka situsnya."
echo "==============================================="
exec node server.js
