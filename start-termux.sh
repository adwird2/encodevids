#!/data/data/com.termux/files/usr/bin/bash
# EncodeVids di HP Android via Termux — tanpa kartu, tanpa server.
# Sekali saja:  pkg install nodejs ffmpeg cloudflared unzip
# Lalu di folder encodevids:  bash start-termux.sh
set -e
cd "$(dirname "$0")"
termux-wake-lock 2>/dev/null || true   # cegah HP tidur saat encode

if [ -z "${ADMIN_TOKEN:-}" ]; then
  if [ -f .admin_token ]; then ADMIN_TOKEN="$(cat .admin_token)";
  else ADMIN_TOKEN="$(head -c 24 /dev/urandom | base64 | tr -d '/+=' | head -c 32)";
       printf '%s' "$ADMIN_TOKEN" > .admin_token; chmod 600 .admin_token; fi
fi
export ADMIN_TOKEN PORT="${PORT:-3000}" ENCODE_PRESET="${ENCODE_PRESET:-superfast}"
echo "Admin token: $ADMIN_TOKEN"
echo "Lokal: http://localhost:$PORT"

node server.js &
SERVER_PID=$!
trap 'kill $SERVER_PID; termux-wake-unlock 2>/dev/null || true' EXIT

# URL publik sementara (trycloudflare) supaya bisa dibuka dari perangkat lain.
# URL berubah tiap restart. Tanpa cloudflared, cukup pakai alamat lokal/WiFi.
if command -v cloudflared >/dev/null; then
  cloudflared tunnel --url "http://localhost:$PORT"
else
  echo "cloudflared tidak ada, jalan lokal saja. Ctrl+C untuk berhenti."
  wait $SERVER_PID
fi
