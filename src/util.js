import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
export const now = () => Math.floor(Date.now() / 1000);

/** Make a string safe to use as a Windows file name. */
export function sanitizeName(s) {
  const clean = String(s ?? '')
    .toWellFormed()
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[. ]+$/, '')
    .slice(0, 150);
  return clean || 'video';
}

/** "1:23:45" | "83:00" | "90" -> seconds. Empty -> null. */
export function parseTime(s) {
  if (s == null || String(s).trim() === '') return null;
  const parts = String(s).trim().split(':').map(Number);
  if (parts.length > 3 || parts.some((p) => !Number.isFinite(p) || p < 0)) {
    throw new Error(`Bad time "${s}". Use h:mm:ss, mm:ss or seconds.`);
  }
  return parts.reduce((acc, p) => acc * 60 + p, 0);
}

export function fmtDate(ts) {
  const d = new Date(ts * 1000);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Run a program (no shell), collect output. */
export function run(cmd, args, { timeout = 120000 } = {}) {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => {
      proc.kill();
      reject(new Error(`${path.basename(cmd)} timed out`));
    }, timeout);
    proc.stdout.on('data', (d) => (stdout += d));
    proc.stderr.on('data', (d) => (stderr += d));
    proc.on('error', (e) => {
      clearTimeout(timer);
      reject(new Error(`Could not run ${cmd}: ${e.message}`));
    });
    proc.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

/** Free / total space of the drive holding `dir`, in GB. */
export async function diskInfo(dir) {
  try {
    let probe = dir;
    while (!fs.existsSync(probe) && path.dirname(probe) !== probe) probe = path.dirname(probe);
    const s = await fs.promises.statfs(probe);
    return {
      freeGB: (s.bavail * s.bsize) / 1e9,
      totalGB: (s.blocks * s.bsize) / 1e9,
    };
  } catch {
    return { freeGB: null, totalGB: null };
  }
}

/** Pick "name.mp4", or "name (2).mp4" if taken. */
export function uniquePath(dir, base, ext) {
  let p = path.join(dir, base + ext);
  for (let i = 2; fs.existsSync(p) || fs.existsSync(p.slice(0, -ext.length) + '.part' + ext); i++) {
    p = path.join(dir, `${base} (${i})${ext}`);
  }
  return p;
}

export async function probeDuration(ffprobe, file) {
  try {
    const { stdout } = await run(ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { timeout: 60000 });
    const d = parseFloat(stdout);
    return Number.isFinite(d) ? d : null;
  } catch {
    return null;
  }
}

export async function makeThumb(ffmpeg, file, out, duration) {
  const at = duration ? Math.min(120, duration * 0.1) : 5;
  try {
    const { code } = await run(ffmpeg, ['-y', '-v', 'error', '-ss', String(at), '-i', file, '-frames:v', '1', '-vf', 'scale=480:-2', '-q:v', '4', out], { timeout: 60000 });
    return code === 0 && fs.existsSync(out);
  } catch {
    return false;
  }
}

/** Send a file to the Recycle Bin / Trash. Returns 'recycled', or 'deleted' if no trash is available. */
export async function recycle(file) {
  if (process.platform !== 'win32') {
    if (globalThis.vvHost?.trash) {
      await globalThis.vvHost.trash(file);
      return 'recycled';
    }
    if (process.platform === 'linux') {
      const r = await run('gio', ['trash', file], { timeout: 30000 }).catch(() => null);
      if (r?.code === 0) return 'recycled';
    }
    await fs.promises.rm(file, { force: true });
    return 'deleted';
  }
  const script =
    "Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile($env:VV_FILE, 'OnlyErrorDialogs', 'SendToRecycleBin')";
  await new Promise((resolve, reject) => {
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
      windowsHide: true,
      env: { ...process.env, VV_FILE: file },
    });
    let err = '';
    p.stderr.on('data', (d) => (err += d));
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err.trim() || 'Recycle failed'))));
  });
  return 'recycled';
}

/** Open a folder in the system file manager. */
export function openFolder(dir) {
  if (globalThis.vvHost?.openPath) return void globalThis.vvHost.openPath(dir);
  if (process.platform === 'win32') return void spawn('explorer.exe', [dir], { detached: true, stdio: 'ignore' }).unref();
  openWith(dir);
}

/** Show a file selected in the system file manager (Linux browser mode just opens its folder). */
export function revealFile(file) {
  if (globalThis.vvHost?.showItem) return void globalThis.vvHost.showItem(file);
  if (process.platform === 'win32') {
    return void spawn('explorer.exe', [`/select,"${file}"`], { windowsVerbatimArguments: true, detached: true, stdio: 'ignore' }).unref();
  }
  openWith(path.dirname(file));
}

/** Open a URL or folder with the system's default handler. */
export function openWith(target) {
  const [cmd, args] =
    process.platform === 'win32' ? ['cmd.exe', ['/c', 'start', '', target]] : process.platform === 'darwin' ? ['open', [target]] : ['xdg-open', [target]];
  const p = spawn(cmd, args, { detached: true, stdio: 'ignore' });
  p.on('error', () => {});
  p.unref();
}
