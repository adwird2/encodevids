#!/usr/bin/env bash
# Jalankan DI DALAM mesin InstaBox, dari folder encodevids (di /data agar persisten).
set -euo pipefail
cd "$(dirname "$0")"

command -v ffmpeg >/dev/null || { sudo apt-get update && sudo apt-get install -y ffmpeg; }
command -v node   >/dev/null || { echo "Node.js tidak ditemukan di template ini"; exit 1; }

# Token admin: pakai env ADMIN_TOKEN, atau buat & simpan sekali
if [ -z "${ADMIN_TOKEN:-}" ]; then
  if [ -f .admin_token ]; then ADMIN_TOKEN="$(cat .admin_token)";
  else ADMIN_TOKEN="$(head -c 24 /dev/urandom | base64 | tr -d '/+=' | head -c 32)";
       printf '%s' "$ADMIN_TOKEN" > .admin_token; chmod 600 .admin_token; fi
fi
export ADMIN_TOKEN PORT="${PORT:-3000}" MAX_UPLOAD_MB="${MAX_UPLOAD_MB:-2048}"

# Restart server
if [ -f server.pid ] && kill -0 "$(cat server.pid)" 2>/dev/null; then kill "$(cat server.pid)"; sleep 1; fi
nohup node server.js > server.log 2>&1 &
echo $! > server.pid
sleep 1
curl -fs "http://localhost:${PORT}/api/health" && echo
echo "EncodeVids jalan di port ${PORT}. Admin token: ${ADMIN_TOKEN}"
echo "Publish URL publik (di dalam mesin):  instabox-port publish ${PORT}"
echo "atau dari komputermu:                 instabox port publish <nama-mesin> ${PORT}"
