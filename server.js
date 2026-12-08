import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { db, save, flush, bus, ROOT, THUMB_DIR } from './src/store.js';
import { addJob, cancelJob, retryJob, removeJob, clearFinished, recoverJobs, addToLibrary, pump, killAll } from './src/downloads.js';
import { addChannel, applyChannelOpts, removeChannel, scanChannel, startScheduler, vodState } from './src/scanner.js';
import { notify } from './src/notify.js';
import { sanitizeName, diskInfo, recycle, uid, parseTime, now, run, openFolder, revealFile, openWith } from './src/util.js';

const PORT = Number(process.env.PORT) || 8787;
const HOST = '127.0.0.1'; // only this PC
const PUBLIC = path.join(ROOT, 'public');
const VIDEO_EXT = new Set(['.mp4', '.mkv', '.ts', '.mov', '.webm', '.flv']);
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.png': 'image/png',
  '.mp4': 'video/mp4',
  '.mkv': 'video/x-matroska',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.ts': 'video/mp2t',
};

let disk = { freeGB: null, totalGB: null };
async function refreshDisk() {
  disk = await diskInfo(db.settings.downloadDir);
}
setInterval(refreshDisk, 10000);

function publicState() {
  const t = now();
  const found = db.found.map((f) => {
    const ch = db.channels.find((c) => c.login === f.channel);
    const base = f.streamStart || f.foundAt;
    return { ...f, state: vodState(f.vodId), expiresAt: base + (ch?.retentionDays || 14) * 86400 };
  });
  return {
    now: t,
    settings: db.settings,
    disk,
    jobs: db.jobs,
    videos: db.videos,
    channels: db.channels,
    found: found.sort((a, b) => (b.streamStart || b.foundAt) - (a.streamStart || a.foundAt)),
  };
}

// ---------- tiny router ----------
const routes = [];
const route = (method, pattern, handler) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)')) + '$');
  routes.push({ method, re, keys, handler });
};

function send(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

async function readBody(req) {
  let raw = '';
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 1e6) throw new Error('Body too large');
  }
  return raw ? JSON.parse(raw) : {};
}

const getVideo = (id) => {
  const v = db.videos.find((x) => x.id === id);
  if (!v) throw Object.assign(new Error('Video not found'), { status: 404 });
  return v;
};

// ---------- API ----------
route('GET', '/api/state', () => publicState());

route('POST', '/api/jobs', (p, body) => addJob(body));
route('POST', '/api/jobs/clear', () => (clearFinished(), { ok: true }));
route('POST', '/api/jobs/:id/cancel', (p) => (cancelJob(p.id), { ok: true }));
route('POST', '/api/jobs/:id/retry', (p) => (retryJob(p.id), { ok: true }));
route('DELETE', '/api/jobs/:id', (p) => (removeJob(p.id), { ok: true }));

route('PATCH', '/api/videos/:id', (p, body) => {
  const v = getVideo(p.id);
  if (body.title !== undefined) {
    const title = String(body.title).trim();
    if (!title) throw new Error('Name cannot be empty');
    if (body.renameFile !== false && fs.existsSync(v.filePath)) {
      const ext = path.extname(v.filePath);
      const target = path.join(path.dirname(v.filePath), sanitizeName(title) + ext);
      // Windows file names ignore case; Linux ones don't.
      const same = (a, b) => (process.platform === 'win32' ? a.toLowerCase() === b.toLowerCase() : a === b);
      if (!same(target, v.filePath)) {
        if (fs.existsSync(target)) throw new Error('A file with that name already exists');
        fs.renameSync(v.filePath, target);
      } else if (target !== v.filePath) fs.renameSync(v.filePath, target); // case-only change
      v.filePath = target;
    }
    v.title = title;
  }
  if (body.channel !== undefined) v.channel = String(body.channel).trim() || null;
  save();
  return v;
});

route('DELETE', '/api/videos/:id', async (p, body) => {
  const v = getVideo(p.id);
  let fileResult = 'kept';
  if (body.deleteFile !== false && fs.existsSync(v.filePath)) {
    if (db.settings.recycleOnDelete) {
      fileResult = await recycle(v.filePath);
    } else {
      await fs.promises.rm(v.filePath, { force: true });
      fileResult = 'deleted';
    }
  }
  if (v.thumb) fs.rm(path.join(THUMB_DIR, v.thumb), { force: true }, () => {});
  db.videos = db.videos.filter((x) => x.id !== v.id);
  save();
  return { ok: true, file: fileResult };
});

route('POST', '/api/videos/:id/reveal', (p) => {
  const v = getVideo(p.id);
  if (!fs.existsSync(v.filePath)) throw new Error('File is missing on disk');
  revealFile(v.filePath);
  return { ok: true };
});

route('POST', '/api/videos/:id/bookmarks', (p, body) => {
  const v = getVideo(p.id);
  const t = typeof body.t === 'number' ? body.t : parseTime(body.t);
  if (t == null) throw new Error('Missing time');
  const b = { id: uid(), t: Math.max(0, t), note: String(body.note || '').trim().slice(0, 300), createdAt: now() };
  v.bookmarks = [...(v.bookmarks || []), b].sort((a, c) => a.t - c.t);
  save();
  return b;
});

route('DELETE', '/api/videos/:id/bookmarks/:bid', (p) => {
  const v = getVideo(p.id);
  v.bookmarks = (v.bookmarks || []).filter((b) => b.id !== p.bid);
  save();
  return { ok: true };
});

route('POST', '/api/videos/import', async () => {
  const root = db.settings.downloadDir;
  const known = new Set(db.videos.map((v) => v.filePath.toLowerCase()));
  const files = [];
  const walk = (dir, depth) => {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory() && depth < 2) walk(full, depth + 1);
      else if (e.isFile() && VIDEO_EXT.has(path.extname(e.name).toLowerCase()) && !/\.part\.\w+$/.test(e.name) && !known.has(full.toLowerCase())) {
        files.push({ full, channel: depth > 0 ? path.basename(dir) : null });
      }
    }
  };
  walk(root, 0);
  for (const f of files) await addToLibrary(f.full, { channel: f.channel });
  return { imported: files.length };
});

route('POST', '/api/channels', (p, body) => addChannel(body));
route('PATCH', '/api/channels/:id', (p, body) => {
  const ch = db.channels.find((c) => c.id === p.id);
  if (!ch) throw new Error('Channel not found');
  applyChannelOpts(ch, body);
  save();
  return ch;
});
route('DELETE', '/api/channels/:id', (p) => (removeChannel(p.id), { ok: true }));
route('POST', '/api/channels/:id/scan', (p) => {
  const ch = db.channels.find((c) => c.id === p.id);
  if (!ch) throw new Error('Channel not found');
  scanChannel(ch);
  return { ok: true };
});

route('POST', '/api/found/:vodId/download', (p, body) => {
  const f = db.found.find((x) => x.vodId === p.vodId);
  if (!f) throw new Error('VOD not found');
  const state = vodState(f.vodId);
  if (state && state !== 'failed' && state !== 'canceled') throw new Error(`Already ${state}`);
  return addJob({
    input: f.url,
    channel: f.channel,
    title: f.title,
    streamStart: f.streamStart,
    duration: f.duration,
    thumbnail: f.thumbnail,
    start: body.start,
    end: body.end,
  });
});
route('POST', '/api/found/:vodId/ignore', (p, body) => {
  const f = db.found.find((x) => x.vodId === p.vodId);
  if (!f) throw new Error('VOD not found');
  f.ignored = body.ignored !== false;
  save();
  return f;
});

route('PATCH', '/api/settings', async (p, body) => {
  const s = db.settings;
  if (body.downloadDir !== undefined) {
    const dir = String(body.downloadDir).trim();
    if (!path.isAbsolute(dir)) throw new Error('Download folder must be a full path like C:\\Videos\\VOD Vault');
    fs.mkdirSync(dir, { recursive: true });
    s.downloadDir = dir;
  }
  for (const k of ['maxConcurrent', 'minFreeGB', 'stopFreeGB']) {
    if (body[k] !== undefined) {
      const n = Number(body[k]);
      if (!Number.isFinite(n) || n < 0) throw new Error(`Bad value for ${k}`);
      s[k] = k === 'maxConcurrent' ? Math.min(6, Math.max(1, Math.round(n))) : n;
    }
  }
  for (const k of ['notifications', 'notifyNewVods', 'recycleOnDelete', 'forceIPv4', 'closeToTray']) if (body[k] !== undefined) s[k] = !!body[k];
  for (const k of ['ffmpegPath', 'ffprobePath', 'ytdlpPath', 'cookiesBrowser', 'cookiesFile']) {
    if (body[k] !== undefined) s[k] = String(body[k]).trim();
  }
  save();
  await refreshDisk();
  pump();
  return s;
});

// Native "choose folder" window. The desktop app provides its own; browser mode uses a Windows dialog or zenity on Linux.
route('POST', '/api/pick-folder', async (p, body) => {
  const start = body.current && fs.existsSync(body.current) ? body.current : db.settings.downloadDir;
  if (globalThis.vvHost?.pickFolder) return { path: await globalThis.vvHost.pickFolder(start, body.title) };
  if (process.platform === 'win32') return { path: await pickFolderWindows(start, body.title) };
  return { path: await pickFolderZenity(start, body.title) };
});

route('POST', '/api/open-folder', (p, body) => {
  const dir = String(body.path || db.settings.downloadDir);
  if (!path.isAbsolute(dir)) throw new Error('Bad folder');
  fs.mkdirSync(dir, { recursive: true });
  openFolder(dir);
  return { ok: true };
});

route('GET', '/api/host', () => ({ desktop: !!globalThis.vvHost }));

route('POST', '/api/test-notify', () => (notify('VOD Vault', 'Notifications are working.', { force: true }), { ok: true }));

function pickFolderWindows(start, title = 'Choose a folder') {
  const script = `
Add-Type -AssemblyName System.Windows.Forms
$owner = New-Object System.Windows.Forms.Form -Property @{TopMost = $true; ShowInTaskbar = $false}
$d = New-Object System.Windows.Forms.FolderBrowserDialog
$d.Description = $env:VV_TITLE
$d.UseDescriptionForTitle = $true
$d.SelectedPath = $env:VV_START
$d.ShowNewFolderButton = $true
if ($d.ShowDialog($owner) -eq 'OK') { [Console]::Out.Write($d.SelectedPath) }`;
  return new Promise((resolve, reject) => {
    const p = spawn('powershell.exe', ['-NoProfile', '-STA', '-Command', script], {
      windowsHide: true,
      env: { ...process.env, VV_START: start, VV_TITLE: title },
    });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.on('error', reject);
    p.on('close', () => resolve(out.trim() || null));
  });
}

async function pickFolderZenity(start, title = 'Choose a folder') {
  const r = await run('zenity', ['--file-selection', '--directory', `--title=${title}`, `--filename=${path.join(start, path.sep)}`], { timeout: 3600000 }).catch(() => null);
  if (!r) throw new Error('No folder picker available here. Type the full folder path in the box instead.');
  return r.code === 0 ? r.stdout.trim() || null : null;
}

// ---------- files ----------
function serveFile(req, res, file, { range = false } = {}) {
  fs.stat(file, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404);
      return res.end('Not found');
    }
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    const m = range && req.headers.range && /bytes=(\d*)-(\d*)/.exec(req.headers.range);
    if (m) {
      let start = m[1] ? Number(m[1]) : st.size - Number(m[2]);
      let end = m[1] && m[2] ? Number(m[2]) : st.size - 1;
      if (!m[1]) end = st.size - 1;
      if (start >= st.size || start > end) {
        res.writeHead(416, { 'Content-Range': `bytes */${st.size}` });
        return res.end();
      }
      end = Math.min(end, st.size - 1);
      res.writeHead(206, {
        'Content-Type': type,
        'Content-Range': `bytes ${start}-${end}/${st.size}`,
        'Accept-Ranges': 'bytes',
        'Content-Length': end - start + 1,
      });
      fs.createReadStream(file, { start, end }).pipe(res);
    } else {
      res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Accept-Ranges': range ? 'bytes' : 'none' });
      fs.createReadStream(file).pipe(res);
    }
  });
}

const sseClients = new Set();
bus.on('changed', () => {
  if (!sseClients.size) return;
  const data = `data: ${JSON.stringify(publicState())}\n\n`;
  for (const res of sseClients) res.write(data);
});

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const p = decodeURIComponent(url.pathname);

  // Only accept requests addressed to this machine (blocks DNS-rebinding from web pages).
  const host = (req.headers.host || '').split(':')[0];
  if (!['127.0.0.1', 'localhost'].includes(host)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  if (p === '/api/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    res.write(`data: ${JSON.stringify(publicState())}\n\n`);
    sseClients.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 25000);
    req.on('close', () => {
      clearInterval(ping);
      sseClients.delete(res);
    });
    return;
  }

  if (p.startsWith('/api/')) {
    // Reject cross-site writes (another website trying to drive this API).
    const origin = req.headers.origin;
    if (req.method !== 'GET' && origin && !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(origin)) {
      return send(res, 403, { error: 'Forbidden' });
    }
    for (const r of routes) {
      const m = r.method === req.method && r.re.exec(p);
      if (!m) continue;
      const params = Object.fromEntries(r.keys.map((k, i) => [k, m[i + 1]]));
      try {
        const body = req.method === 'GET' ? {} : await readBody(req);
        return send(res, 200, await r.handler(params, body));
      } catch (e) {
        return send(res, e.status || 400, { error: e.message });
      }
    }
    return send(res, 404, { error: 'Unknown API route' });
  }

  if (p.startsWith('/media/')) {
    const v = db.videos.find((x) => x.id === p.slice(7));
    if (!v) {
      res.writeHead(404);
      return res.end();
    }
    return serveFile(req, res, v.filePath, { range: true });
  }

  if (p.startsWith('/thumbs/')) {
    const name = path.basename(p);
    return serveFile(req, res, path.join(THUMB_DIR, name));
  }

  const file = path.join(PUBLIC, p === '/' ? 'index.html' : path.normalize(p).replace(/^([/\\])+/, ''));
  if (!file.startsWith(PUBLIC)) {
    res.writeHead(403);
    return res.end();
  }
  serveFile(req, res, file);
});

export const APP_URL = `http://127.0.0.1:${PORT}`;

/**
 * Start everything. Resolves 'started', or 'already-running' if another copy owns the port
 * (then that copy does the downloading and we just show its page).
 */
export function startServer() {
  return new Promise((resolve, reject) => {
    server.once('error', (e) => (e.code === 'EADDRINUSE' ? resolve('already-running') : reject(e)));
    server.listen(PORT, HOST, async () => {
      recoverJobs();
      await refreshDisk();
      startScheduler();
      pump();
      console.log(`\n  VOD Vault running:  ${APP_URL}\n  Downloads folder:   ${db.settings.downloadDir}\n`);
      resolve('started');
    });
  });
}

/** Stop downloads cleanly and save. */
export function shutdown() {
  killAll();
  flush();
}

// Run directly with `node server.js` (browser mode).
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename);
if (isMain) {
  const state = await startServer();
  if (state === 'already-running') console.log(`VOD Vault is already running at ${APP_URL}`);
  else console.log('  Close this window to stop it.\n');
  if (process.argv.includes('--open')) openWith(APP_URL);
  if (state === 'already-running') process.exit(0);
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    process.on(sig, () => {
      shutdown();
      process.exit(0);
    });
  }
}
