# EncodeVids (MVP)

Platform seperti EarnVids, tapi **khusus encoding** — tanpa monetisasi/iklan/katalog publik.
Upload video → otomatis di-encode jadi **HLS adaptive bitrate** (240p–4K sesuai resolusi sumber)
→ dapat link HLS + kode embed untuk dipasang di website mana pun.

## Fitur yang sudah jalan
- Upload drag & drop (semua format yang didukung ffmpeg: MP4, MKV, MOV, AVI, WebM, dll.)
- Validasi file pakai ffprobe, batas ukuran upload, antrean encoding + progress %
- Encode H.264/AAC multi-kualitas, segmen HLS 6 detik, master playlist, thumbnail otomatis
- Dashboard: status, putar, copy embed, copy link HLS, hapus
- Player embed `/embed/<id>` (HLS.js, adaptive quality)
- API + admin token (`x-api-key` / `Authorization: Bearer`)
- Zero dependency Node — cukup Node.js + ffmpeg

## Jalankan lokal
```bash
ADMIN_TOKEN=ganti-token-rahasia node server.js
# buka http://localhost:3000
```

## Jalankan pakai Docker (disarankan untuk VPS)
```bash
ADMIN_TOKEN=ganti-token-rahasia docker compose up -d --build
```

## Konfigurasi (environment)
| Variabel | Default | Keterangan |
|---|---|---|
| `PORT` | 3000 | Port HTTP |
| `ADMIN_TOKEN` | (kosong) | Token dashboard/upload/API. **Wajib diisi di server publik.** |
| `MAX_UPLOAD_MB` | 2048 | Batas ukuran file |
| `ENCODE_CONCURRENCY` | 1 | Video di-encode bersamaan (CPU-bound; naikkan sesuai core) |
| `KEEP_ORIGINAL` | 0 | `1` = simpan file original (perlu untuk re-encode) |

## API
```bash
# Upload (body = file mentah)
curl -X POST --data-binary @video.mp4 \
  -H "x-filename: video.mp4" -H "x-api-key: TOKEN" \
  "http://localhost:3000/api/videos?title=Judul&maxHeight=1080"

curl -H "x-api-key: TOKEN" http://localhost:3000/api/videos        # daftar
curl http://localhost:3000/api/videos/<id>                          # status 1 video
curl -X DELETE -H "x-api-key: TOKEN" http://localhost:3000/api/videos/<id>
```

## Deploy ke VPS (garis besar)
1. VPS Ubuntu, install Docker. Encoding itu CPU-bound: mulai 4 vCPU / 8 GB RAM, disk besar untuk `data/`.
2. `docker compose up -d`, lalu pasang Nginx/Caddy sebagai reverse proxy + HTTPS (Let's Encrypt).
   Di Nginx naikkan `client_max_body_size 2048M;` dan matikan buffering upload (`proxy_request_buffering off;`).
3. Arahkan domain (mis. `encode.domainmu.com`) ke VPS.

## Roadmap kalau mau diskalakan jadi layanan publik
- **Storage**: pindah `data/output` ke S3 / Cloudflare R2 + CDN (bandwidth HLS itu biaya terbesar)
- **Worker terpisah**: antrean Redis/BullMQ, beberapa mesin encoder, web server tetap ringan
- **Multi-user**: akun, kuota storage/menit encoding, billing (per menit encode / per GB)
- **Fitur EarnVids lain**: remote upload dari URL, subtitle, folder, statistik views, direct link
- **Codec**: opsi H.265/AV1 (file lebih kecil, encode jauh lebih lama), watermark, signed URL/DRM
- **Keamanan publik**: rate limit, scan file, DMCA/takedown, moderasi

> Catatan: nama "EncodeVids" hanya placeholder — ganti dengan brand & domain sendiri,
> jangan pakai nama/logo EarnVids.

## Deploy di InstaBox (instabox.sh)
Bisa, dengan catatan penting:
- Mesin default 4 vCPU / 8 GiB, disk persisten 20 GiB di `/data` — cukup untuk encoding 1 video sekaligus.
- **Free plan: upload lewat URL publik maks 32 MiB** (paid: 5 GiB), idle pause 30 menit
  (URL publik membangunkan mesin lagi), max run 120–480 menit, bandwidth keluar ~50 Mbit/s setelah burst.
  Cocok buat demo/uji coba, bukan produksi.
- Paid (Pro $20/bln + usage): matikan idle pause (`instabox auto-suspend <mesin> 0`).
  Mesin 4/8 nyala 24/7 ≈ $26/bln usage + $20 Pro, belum egress ($0.02/GiB).
  Untuk streaming publik jangka panjang, VPS biasa + CDN biasanya jauh lebih murah.
- Disk 20 GiB cepat penuh: HLS ladder 1080p ≈ 4,3 GB/jam video. Pindahkan hasil ke R2/S3 kalau serius.

Langkah:
```bash
# di komputermu
npx instabox@latest sh            # login + buat mesin
instabox cp encodevids-mvp.zip <mesin>:/data/home/
instabox exec <mesin> -- bash -lc 'cd /data/home && unzip -o encodevids-mvp.zip && cd encodevids && ./deploy-instabox.sh'
instabox port publish <mesin> 3000   # dapat URL HTTPS publik
```
Setelah mesin di-stop manual, jalankan lagi `./deploy-instabox.sh` saat start (proses tidak auto-start).

## Pemakaian pribadi di InstaBox free
Sudah ditambah **upload chunked 8 MiB** (otomatis untuk file >24 MiB di dashboard),
jadi batas body 32 MiB di free plan tidak lagi menghalangi upload video besar.
Rekomendasi setting pribadi: maks 720p/1080p (hemat disk 20 GiB), 1 encode bersamaan,
biarkan idle-pause aktif (mesin bangun saat URL dibuka) supaya tetap gratis.

## Alternatif tanpa kartu kredit
- **GitHub Codespaces** (gratis, tanpa kartu): akun personal free dapat 120 core-hours/bln
  (= 60 jam mesin 2-core) + 15 GB storage. Push folder ini ke repo GitHub, buka Codespace
  (`.devcontainer` sudah disiapkan, ffmpeg terinstall otomatis), jalankan
  `ADMIN_TOKEN=... node server.js`, lalu buat port 3000 jadi Public.
  Kekurangan: situs hanya hidup selama Codespace jalan (idle timeout maks 4 jam, sesi maks 12 jam).
- **HP Android (Termux)**: `pkg install nodejs ffmpeg cloudflared unzip`, unzip proyek ini,
  `bash start-termux.sh`. Dapat URL publik sementara trycloudflare. HP harus tetap nyala & dicas.
- **VPS lokal bayar QRIS/e-wallet**: provider Indonesia banyak yang terima QRIS tanpa kartu kredit,
  kisaran Rp65–105rb/bln untuk 2 vCPU/2–4 GB/40–60 GB (cek IP publik dedicated, bukan NAT, dan reputasi provider).
  Ini opsi paling beneran untuk situs online 24/7.
- **Render/Railway free**: tanpa kartu, tapi cuma 0.1 CPU/512 MB dan disk ephemeral — tidak layak untuk encoding.
