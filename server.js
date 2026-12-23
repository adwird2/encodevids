// EncodeVids MVP — platform encoding video (upload -> HLS multi-kualitas -> embed)
// Zero dependency: hanya Node.js built-in + ffmpeg/ffprobe di PATH.
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const { URL } = require('url');

const PORT = parseInt(process.env.PORT || '3000', 10);
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || ''; // kosong = mode dev terbuka
const MAX_UPLOAD_MB = parseInt(process.env.MAX_UPLOAD_MB || '2048', 10);
const CONCURRENCY = Math.max(1, parseInt(process.env.ENCODE_CONCURRENCY || '1', 10));
const KEEP_ORIGINAL = process.env.KEEP_ORIGINAL === '1';

const ROOT = __dirname;
const DATA = path.join(ROOT, 'data');
const UPLOADS = path.join(DATA, 'uploads');
const OUTPUT = path.join(DATA, 'output');
const DB_FILE = path.join(DATA, 'videos.json');
for (const d of [DATA, UPLOADS, OUTPUT]) fs.mkdirSync(d, { recursive: true });

// ---------- database sederhana (JSON) ----------
let videos = [];
try { videos = JSON.parse(fs.readFileSync(DB_FILE, 'utf8')); } catch { videos = []; }
function save() {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(videos, null, 2));
  fs.renameSync(tmp, DB_FILE);
}
const find = (id) => videos.find((v) => v.id === id);

// Video yang terputus saat server mati -> antrekan ulang
for (const v of videos) if (v.status === 'encoding') { v.status = 'queued'; v.progress = 0; }
save();

// ---------- util ----------
function send(res, code, body, type = 'application/json') {
  const data = type === 'application/json' ? JSON.stringify(body) : body;
  res.writeHead(code, { 'Content-Type': type, 'Access-Control-Allow-Origin': '*' });
  res.end(data);
}
function authed(req) {
  if (!ADMIN_TOKEN) return true;
  const h = req.headers['authorization'] || '';
  return h === `Bearer ${ADMIN_TOKEN}` || req.headers['x-api-key'] === ADMIN_TOKEN;
}
function publicVideo(v, req) {
  const base = `http://${req.headers.host}`;
  return {
    ...v,
    hlsUrl: v.status === 'done' ? `${base}/files/${v.id}/master.m3u8` : null,
    thumbUrl: v.thumb ? `${base}/files/${v.id}/thumb.jpg` : null,
    embedUrl: `${base}/embed/${v.id}`,
    embedCode: `<iframe src="${base}/embed/${v.id}" width="854" height="480" frameborder="0" allowfullscreen></iframe>`,
  };
}
function run(cmd, args, onStderr) {
  return new Promise((resolve, reject) => {
    const p = spawn(cmd, args);
    let out = '', err = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => { err += d; if (onStderr) onStderr(d.toString()); });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve({ out, err }) : reject(new Error(`${cmd} exit ${code}: ${err.slice(-600)}`))));
  });
}
async function probe(file) {
  const { out } = await run('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height,codec_name', '-show_entries', 'format=duration',
    '-of', 'json', file]);
  const j = JSON.parse(out);
  if (!j.streams || !j.streams.length) throw new Error('Tidak ada stream video');
  return {
    width: j.streams[0].width, height: j.streams[0].height,
    codec: j.streams[0].codec_name, duration: parseFloat(j.format.duration || '0'),
  };
}

// ---------- encoding ----------
const LADDER = [
  { h: 2160, kbps: 12000 }, { h: 1440, kbps: 8000 }, { h: 1080, kbps: 4500 },
  { h: 720, kbps: 2500 }, { h: 480, kbps: 1000 }, { h: 360, kbps: 600 }, { h: 240, kbps: 350 },
];

async function encode(v) {
  const src = path.join(UPLOADS, v.file);
  const outDir = path.join(OUTPUT, v.id);
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });

  const meta = await probe(src);
  v.width = meta.width; v.height = meta.height; v.duration = Math.round(meta.duration);
  let renditions = LADDER.filter((r) => r.h <= meta.height && r.h <= (v.maxHeight || 2160));
  if (!renditions.length) renditions = [{ h: meta.height - (meta.height % 2), kbps: 800 }];
  v.renditions = renditions.map((r) => `${r.h}p`);
  save();

  // thumbnail
  const ss = Math.max(0, Math.min(2, meta.duration * 0.1));
  await run('ffmpeg', ['-y', '-ss', String(ss), '-i', src, '-frames:v', '1',
    '-vf', 'scale=640:-2', path.join(outDir, 'thumb.jpg')]).catch(() => {});
  v.thumb = fs.existsSync(path.join(outDir, 'thumb.jpg'));
  save();

  const totalWork = renditions.length;
  for (let i = 0; i < renditions.length; i++) {
    const r = renditions[i];
    const dir = path.join(outDir, `${r.h}p`);
    fs.mkdirSync(dir, { recursive: true });
    await run('ffmpeg', [
      '-y', '-i', src,
      '-vf', `scale=-2:${r.h}`,
      '-c:v', 'libx264', '-preset', process.env.ENCODE_PRESET || 'veryfast', '-profile:v', 'main',
      '-crf', '23', '-maxrate', `${r.kbps}k`, '-bufsize', `${r.kbps * 2}k`,
      '-g', '48', '-keyint_min', '48', '-sc_threshold', '0',
      '-c:a', 'aac', '-b:a', r.h <= 360 ? '96k' : '128k', '-ac', '2',
      '-f', 'hls', '-hls_time', '6', '-hls_playlist_type', 'vod',
      '-hls_segment_filename', path.join(dir, 'seg_%04d.ts'),
      path.join(dir, 'index.m3u8'),
    ], (chunk) => {
      const m = chunk.match(/time=(\d+):(\d+):([\d.]+)/);
      if (m && meta.duration > 0) {
        const t = (+m[1]) * 3600 + (+m[2]) * 60 + parseFloat(m[3]);
        v.progress = Math.min(99, Math.round(((i + t / meta.duration) / totalWork) * 100));
        save();
      }
    });
  }

  // master playlist (adaptive bitrate)
  const lines = ['#EXTM3U', '#EXT-X-VERSION:3'];
  for (const r of renditions) {
    const w = Math.round((meta.width * r.h) / meta.height / 2) * 2;
    lines.push(`#EXT-X-STREAM-INF:BANDWIDTH=${(r.kbps + 128) * 1000},RESOLUTION=${w}x${r.h}`);
    lines.push(`${r.h}p/index.m3u8`);
  }
  fs.writeFileSync(path.join(outDir, 'master.m3u8'), lines.join('\n') + '\n');

  if (!KEEP_ORIGINAL) fs.rmSync(src, { force: true });
  v.status = 'done'; v.progress = 100; v.error = null; v.finishedAt = new Date().toISOString();
  save();
}

// ---------- antrean ----------
const queue = [];
let active = 0;
function enqueue(v) { if (!queue.includes(v.id)) queue.push(v.id); pump(); }
function pump() {
  while (active < CONCURRENCY && queue.length) {
    const v = find(queue.shift());
    if (!v || v.status === 'done') continue;
    active++;
    v.status = 'encoding'; v.progress = 0; v.error = null; save();
    encode(v)
      .catch((e) => { v.status = 'failed'; v.error = String(e.message || e).slice(0, 500); save(); })
      .finally(() => { active--; pump(); });
  }
}
for (const v of videos) if (v.status === 'queued') enqueue(v);

// ---------- HTTP ----------
const CHUNK_SIZE = Math.max(1, parseInt(process.env.CHUNK_MB || '8', 10)) * 1024 * 1024;
const pendingUploads = new Map();
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css',
  '.m3u8': 'application/vnd.apple.mpegurl', '.ts': 'video/mp2t', '.jpg': 'image/jpeg', '.mp4': 'video/mp4' };

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const p = url.pathname;
  try {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': 'authorization,x-api-key,x-filename,content-type', 'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS' });
      return res.end();
    }
    if (p === '/' || p === '/index.html')
      return send(res, 200, fs.readFileSync(path.join(ROOT, 'public', 'index.html')), 'text/html');
    if (p.startsWith('/embed/'))
      return send(res, 200, fs.readFileSync(path.join(ROOT, 'public', 'embed.html')), 'text/html');
    if (p === '/api/health') return send(res, 200, { ok: true, queue: queue.length, active });
    if (p === '/api/config') return send(res, 200, { authRequired: !!ADMIN_TOKEN, maxUploadMB: MAX_UPLOAD_MB, concurrency: CONCURRENCY });

    // file hasil encode (HLS + thumbnail) — publik via ID acak, seperti embed EarnVids
    if (p.startsWith('/files/')) {
      const rel = decodeURIComponent(p.slice('/files/'.length));
      const file = path.normalize(path.join(OUTPUT, rel));
      if (!file.startsWith(OUTPUT) || !fs.existsSync(file) || fs.statSync(file).isDirectory())
        return send(res, 404, { error: 'not found' });
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
        'Access-Control-Allow-Origin': '*', 'Cache-Control': 'public, max-age=86400' });
      return fs.createReadStream(file).pipe(res);
    }

    if (p === '/api/videos' && req.method === 'GET') {
      if (!authed(req)) return send(res, 401, { error: 'unauthorized' });
      return send(res, 200, videos.slice().reverse().map((v) => publicVideo(v, req)));
    }

    // Upload chunked 8 MiB per potong — supaya file besar tetap bisa lewat
    // proxy dengan batas body kecil (mis. InstaBox free: maks 32 MiB per request).
    const cm = p.match(/^\/api\/uploads\/([\w-]+)\/(chunk|complete)$/);
    if (p === '/api/uploads/init' && req.method === 'POST') {
      if (!authed(req)) return send(res, 401, { error: 'unauthorized' });
      let body = '';
      req.on('data', (d) => { body += d; if (body.length > 65536) req.destroy(); });
      req.on('end', () => {
        try {
          const j = JSON.parse(body || '{}');
          const totalSize = parseInt(j.totalSize, 10);
          if (!totalSize || totalSize > MAX_UPLOAD_MB * 1024 * 1024)
            return send(res, 413, { error: `Ukuran tidak valid / melebihi ${MAX_UPLOAD_MB} MB` });
          const id = crypto.randomBytes(9).toString('base64url');
          const part = path.join(UPLOADS, `${id}.part`);
          fs.writeFileSync(part, '');
          pendingUploads.set(id, { id, part, received: 0, totalSize,
            filename: String(j.filename || 'video.mp4'), title: String(j.title || ''),
            maxHeight: parseInt(j.maxHeight || '2160', 10) });
          send(res, 201, { uploadId: id, chunkSize: CHUNK_SIZE });
        } catch (e) { send(res, 400, { error: String(e.message || e) }); }
      });
      return;
    }
    if (cm && req.method === 'POST') {
      if (!authed(req)) return send(res, 401, { error: 'unauthorized' });
      const up = pendingUploads.get(cm[1]);
      if (!up) return send(res, 404, { error: 'upload tidak ditemukan (server restart?)' });
      const action = cm[2];
      if (action === 'chunk') {
        const index = parseInt(url.searchParams.get('index') || '0', 10);
        if (up.received !== index * CHUNK_SIZE)
          return send(res, 409, { error: `chunk tidak urut: server sudah terima ${up.received} byte`, received: up.received });
        let size = 0;
        const ws = fs.createWriteStream(up.part, { flags: 'a' });
        req.on('data', (d) => { size += d.length; });
        req.pipe(ws);
        ws.on('finish', () => {
          up.received += size;
          if (up.received > up.totalSize) {
            pendingUploads.delete(up.id); fs.rmSync(up.part, { force: true });
            return send(res, 413, { error: 'melebihi ukuran yang dideklarasikan' });
          }
          send(res, 200, { received: up.received, totalSize: up.totalSize });
        });
        return;
      }
      // complete
      if (up.received !== up.totalSize)
        return send(res, 409, { error: `belum lengkap: ${up.received}/${up.totalSize} byte` });
      pendingUploads.delete(up.id);
      const ext = (path.extname(up.filename).toLowerCase() || '.mp4').replace(/[^.a-z0-9]/g, '');
      const file = `${up.id}${ext}`;
      const dest = path.join(UPLOADS, file);
      fs.renameSync(up.part, dest);
      try {
        const meta = await probe(dest);
        const v = { id: up.id, file, title: up.title || up.filename.replace(/\.[^.]+$/, ''),
          originalName: up.filename, size: up.totalSize, status: 'queued', progress: 0,
          maxHeight: up.maxHeight, width: meta.width, height: meta.height,
          duration: Math.round(meta.duration), renditions: [], thumb: false, error: null,
          createdAt: new Date().toISOString() };
        videos.push(v); save(); enqueue(v);
        return send(res, 201, publicVideo(v, req));
      } catch (e) {
        fs.rmSync(dest, { force: true });
        return send(res, 400, { error: 'File bukan video yang valid: ' + e.message });
      }
    }

    // Upload: body = file mentah (bukan multipart), header x-filename
    // curl -X POST --data-binary @video.mp4 -H "x-filename: video.mp4" -H "x-api-key: TOKEN" "http://host/api/videos?title=Judul&maxHeight=1080"
    if (p === '/api/videos' && req.method === 'POST') {
      if (!authed(req)) return send(res, 401, { error: 'unauthorized' });
      const rawName = decodeURIComponent(req.headers['x-filename'] || 'video.mp4');
      const ext = (path.extname(rawName).toLowerCase() || '.mp4').replace(/[^.a-z0-9]/g, '');
      const id = crypto.randomBytes(9).toString('base64url');
      const file = `${id}${ext}`;
      const dest = path.join(UPLOADS, file);
      const limit = MAX_UPLOAD_MB * 1024 * 1024;
      let size = 0, aborted = false;
      const ws = fs.createWriteStream(dest);
      req.on('data', (chunk) => {
        size += chunk.length;
        if (size > limit && !aborted) { aborted = true; ws.destroy(); fs.rmSync(dest, { force: true }); send(res, 413, { error: `File melebihi ${MAX_UPLOAD_MB} MB` }); req.destroy(); }
      });
      req.pipe(ws);
      ws.on('finish', async () => {
        if (aborted) return;
        try {
          const meta = await probe(dest); // validasi benar-benar video
          const v = {
            id, file, title: url.searchParams.get('title') || rawName.replace(/\.[^.]+$/, ''),
            originalName: rawName, size, status: 'queued', progress: 0,
            maxHeight: parseInt(url.searchParams.get('maxHeight') || '2160', 10),
            width: meta.width, height: meta.height, duration: Math.round(meta.duration),
            renditions: [], thumb: false, error: null, createdAt: new Date().toISOString(),
          };
          videos.push(v); save(); enqueue(v);
          send(res, 201, publicVideo(v, req));
        } catch (e) {
          fs.rmSync(dest, { force: true });
          send(res, 400, { error: 'File bukan video yang valid: ' + e.message });
        }
      });
      return;
    }

    const m = p.match(/^\/api\/videos\/([\w-]+)(\/reencode)?$/);
    if (m) {
      const v = find(m[1]);
      if (!v) return send(res, 404, { error: 'not found' });
      if (req.method === 'GET') return send(res, 200, publicVideo(v, req));
      if (!authed(req)) return send(res, 401, { error: 'unauthorized' });
      if (req.method === 'DELETE') {
        videos = videos.filter((x) => x.id !== v.id); save();
        fs.rmSync(path.join(OUTPUT, v.id), { recursive: true, force: true });
        fs.rmSync(path.join(UPLOADS, v.file), { force: true });
        return send(res, 200, { ok: true });
      }
      if (req.method === 'POST' && m[2]) {
        if (!fs.existsSync(path.join(UPLOADS, v.file)))
          return send(res, 409, { error: 'File original sudah dihapus (KEEP_ORIGINAL=0), upload ulang untuk re-encode.' });
        v.status = 'queued'; v.progress = 0; save(); enqueue(v);
        return send(res, 200, publicVideo(v, req));
      }
    }
    send(res, 404, { error: 'not found' });
  } catch (e) {
    send(res, 500, { error: String(e.message || e) });
  }
});

server.listen(PORT, () => {
  console.log(`EncodeVids jalan di http://localhost:${PORT}`);
  if (!ADMIN_TOKEN) console.log('PERINGATAN: ADMIN_TOKEN kosong — dashboard & upload terbuka (mode dev).');
});
