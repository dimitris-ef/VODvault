import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { db, save, changed, THUMB_DIR } from './store.js';
import { classifyInput, resolveVod } from './twitch.js';
import { notify } from './notify.js';
import { uid, now, sanitizeName, parseTime, fmtDate, diskInfo, uniquePath, probeDuration, makeThumb } from './util.js';

const ACTIVE = ['resolving', 'downloading'];
const running = new Map(); // jobId -> ChildProcess

/** Called once at startup: anything that was mid-download when the app closed is marked interrupted. */
export function recoverJobs() {
  for (const j of db.jobs) {
    if (ACTIVE.includes(j.status)) {
      j.status = 'failed';
      j.error = 'Interrupted (app was closed). Press Retry.';
      if (j.partPath) fs.rm(j.partPath, { force: true }, () => {});
    }
  }
  save();
}

/**
 * opts: { input, name?, start?, end?, channel?, title?, streamStart?, duration?, thumbnail?, auto? }
 */
export function addJob(opts) {
  const src = classifyInput(opts.input);
  const start = parseTime(opts.start);
  const end = parseTime(opts.end);
  if (start != null && end != null && end <= start) throw new Error('End time must be after start time');
  const destDir = opts.destDir ? String(opts.destDir).trim() : null;
  if (destDir && !path.isAbsolute(destDir)) throw new Error('Save-to folder must be a full path like C:\\Videos');

  const job = {
    id: uid(),
    createdAt: now(),
    status: 'queued',
    source: src.url,
    sourceType: src.type,
    vodId: src.vodId || opts.vodId || null,
    name: opts.name?.trim() || null,
    title: opts.title || null,
    channel: opts.channel || src.channel || null,
    streamStart: opts.streamStart || src.streamStart || null,
    thumbnail: opts.thumbnail || null,
    totalDuration: opts.duration || null,
    start,
    end,
    auto: !!opts.auto,
    destDir,
    progress: null,
    error: null,
  };
  db.jobs.unshift(job);
  save();
  pump();
  return job;
}

export function cancelJob(id) {
  const job = db.jobs.find((j) => j.id === id);
  if (!job) throw new Error('Job not found');
  job.canceled = true;
  const proc = running.get(id);
  if (proc) proc.kill();
  else if (!['done', 'failed', 'canceled'].includes(job.status)) job.status = 'canceled';
  save();
}

export function retryJob(id) {
  const job = db.jobs.find((j) => j.id === id);
  if (!job) throw new Error('Job not found');
  if (!['failed', 'canceled'].includes(job.status)) throw new Error('Only failed or canceled jobs can be retried');
  Object.assign(job, { status: 'queued', error: null, progress: null, canceled: false });
  if (job.sourceType === 'twitch') job.m3u8 = null; // Twitch stream links expire, fetch a fresh one
  save();
  pump();
}

export function removeJob(id) {
  const job = db.jobs.find((j) => j.id === id);
  if (job && (ACTIVE.includes(job.status) || job.status === 'queued')) throw new Error('Cancel it first');
  db.jobs = db.jobs.filter((j) => j.id !== id);
  save();
}

/** On app exit: stop ffmpeg processes so they don't keep running in the background. */
export function killAll() {
  for (const [id, proc] of running) {
    const job = db.jobs.find((j) => j.id === id);
    if (job) {
      job.status = 'failed';
      job.error = 'Interrupted (app was closed). Press Retry.';
    }
    proc.kill();
  }
}

export function clearFinished() {
  db.jobs = db.jobs.filter((j) => !['done', 'canceled'].includes(j.status));
  save();
}

let pumping = false;
export async function pump() {
  if (pumping) return;
  pumping = true;
  try {
    const s = db.settings;
    let slots = s.maxConcurrent - db.jobs.filter((j) => ACTIVE.includes(j.status)).length;
    const waiting = db.jobs.filter((j) => j.status === 'queued' || j.status === 'waiting-disk').reverse(); // oldest first
    if (!waiting.length || slots <= 0) return;

    for (const job of waiting) {
      const { freeGB } = await diskInfo(jobDir(job));
      if (freeGB != null && freeGB < s.minFreeGB) {
        if (job.status !== 'waiting-disk') {
          job.status = 'waiting-disk';
          job.error = `Waiting: only ${freeGB.toFixed(1)} GB free (limit ${s.minFreeGB} GB)`;
          notify('Downloads paused', `Drive is low on space (${freeGB.toFixed(1)} GB free).`);
        }
        continue;
      }
      if (slots <= 0) break;
      slots--;
      job.error = null;
      startJob(job); // not awaited
    }
    save();
  } finally {
    pumping = false;
  }
}

/** Where a job's file goes: its own "save to" folder, else <download folder>\<channel>. */
function jobDir(job) {
  if (job.destDir) return job.destDir;
  const base = db.settings.downloadDir;
  return job.channel ? path.join(base, sanitizeName(job.channel)) : base;
}

function defaultName(job) {
  const parts = [];
  if (job.channel) parts.push(job.channel);
  if (job.streamStart) parts.push(fmtDate(job.streamStart));
  if (job.title) parts.push(job.title);
  if (!parts.length) parts.push(`VOD ${fmtDate(now())}`);
  let name = parts.join(' - ');
  if (job.start != null || job.end != null) {
    const t = (sec) => [Math.floor(sec / 3600), Math.floor((sec % 3600) / 60), Math.floor(sec % 60)].map((n) => String(n).padStart(2, '0')).join('-');
    name += ` [${t(job.start ?? 0)} to ${job.end != null ? t(job.end) : 'end'}]`;
  }
  return name;
}

async function startJob(job) {
  const s = db.settings;
  try {
    if (job.sourceType === 'twitch' && !job.m3u8) {
      job.status = 'resolving';
      changed();
      const info = await resolveVod(job.source);
      job.m3u8 = info.m3u8;
      job.title ||= info.title;
      job.channel ||= info.channel;
      job.streamStart ||= info.streamStart;
      job.totalDuration ||= info.duration;
      job.thumbnail ||= info.thumbnail;
      job.isLive = info.isLive;
      if (job.canceled) {
        job.status = 'canceled';
        return;
      }
    }

    const dir = jobDir(job);
    fs.mkdirSync(dir, { recursive: true });
    const finalPath = uniquePath(dir, sanitizeName(job.name || defaultName(job)), '.mp4');
    const partPath = finalPath.slice(0, -4) + '.part.mp4';
    job.partPath = partPath;

    const input = job.sourceType === 'twitch' ? job.m3u8 : job.source;
    const args = ['-hide_banner', '-y'];
    if (job.start != null) args.push('-ss', String(job.start));
    args.push('-i', input);
    if (job.end != null) args.push('-t', String(job.end - (job.start || 0)));
    // Copy streams as-is (no re-encode) and put the moov atom at the front for fast seeking.
    args.push('-map', '0:v:0', '-map', '0:a?', '-c', 'copy', '-movflags', '+faststart');
    args.push('-progress', 'pipe:1', '-nostats', partPath);

    const expected =
      job.end != null ? job.end - (job.start || 0) : job.totalDuration ? job.totalDuration - (job.start || 0) : null;
    job.status = 'downloading';
    job.progress = { outTime: 0, duration: expected, size: 0, speed: null, startedAt: now() };
    changed();

    const proc = spawn(s.ffmpegPath, args, { windowsHide: true });
    running.set(job.id, proc);
    let stderrTail = '';
    let stopReason = null;

    proc.stdout.on('data', (buf) => {
      const p = job.progress;
      for (const line of buf.toString().split(/\r?\n/)) {
        const [k, v] = line.split('=');
        if (k === 'out_time_us' || k === 'out_time_ms') {
          const t = Number(v) / 1e6; // ffmpeg reports both in microseconds
          if (Number.isFinite(t) && t >= 0) p.outTime = t;
        } else if (k === 'total_size') p.size = Number(v) || p.size;
        else if (k === 'speed') p.speed = parseFloat(v) || null;
      }
      changed();
    });
    proc.stderr.on('data', (buf) => {
      const text = buf.toString();
      stderrTail = (stderrTail + text).slice(-4000);
      if (!job.progress.duration) {
        const m = text.match(/Duration: (\d+):(\d+):(\d+(?:\.\d+)?)/);
        if (m) {
          const d = +m[1] * 3600 + +m[2] * 60 + +m[3];
          job.progress.duration = Math.max(0, d - (job.start || 0));
          if (job.end != null) job.progress.duration = Math.min(job.progress.duration, job.end - (job.start || 0));
        }
      }
    });

    // Disk guard while downloading.
    const guard = setInterval(async () => {
      const { freeGB } = await diskInfo(dir);
      if (freeGB != null && freeGB < s.stopFreeGB) {
        stopReason = `Stopped: drive almost full (${freeGB.toFixed(1)} GB free)`;
        proc.kill();
      }
    }, 10000);

    const code = await new Promise((resolve) => {
      proc.on('error', (e) => {
        stderrTail += `\n${e.message}`;
        resolve(-1);
      });
      proc.on('close', resolve);
    });
    clearInterval(guard);
    running.delete(job.id);

    if (job.canceled || stopReason || code !== 0) {
      fs.rm(partPath, { force: true }, () => {});
      if (job.canceled) job.status = 'canceled';
      else {
        job.status = 'failed';
        job.error = stopReason || lastError(stderrTail);
        notify('Download failed', `${job.name || defaultName(job)}: ${job.error}`);
      }
      return;
    }

    fs.renameSync(partPath, finalPath);
    job.partPath = null;
    const video = await addToLibrary(finalPath, {
      title: job.name || defaultName(job),
      channel: job.channel,
      vodId: job.vodId,
      streamStart: job.streamStart,
      source: job.source,
      sourceTitle: job.title,
    });
    job.status = 'done';
    job.videoId = video.id;
    job.finishedAt = now();
    notify('Download finished', video.title);
  } catch (e) {
    job.status = job.canceled ? 'canceled' : 'failed';
    job.error = e.message;
    if (!job.canceled) notify('Download failed', `${job.name || job.source}: ${e.message}`);
  } finally {
    save();
    setTimeout(pump, 200);
  }
}

function lastError(tail) {
  const lines = tail
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^(frame|size)=/.test(l));
  const err = lines.reverse().find((l) => /error|invalid|denied|forbidden|not found|403|404|failed/i.test(l));
  return (err || lines[0] || 'ffmpeg failed').slice(0, 300);
}

export async function addToLibrary(filePath, meta = {}) {
  const s = db.settings;
  const stat = fs.statSync(filePath);
  const duration = await probeDuration(s.ffprobePath, filePath);
  const id = uid();
  const thumbFile = `${id}.jpg`;
  const ok = await makeThumb(s.ffmpegPath, filePath, path.join(THUMB_DIR, thumbFile), duration);
  const video = {
    id,
    title: meta.title || path.basename(filePath, path.extname(filePath)),
    channel: meta.channel || null,
    vodId: meta.vodId || null,
    streamStart: meta.streamStart || null,
    source: meta.source || null,
    sourceTitle: meta.sourceTitle || null,
    filePath,
    size: stat.size,
    duration,
    addedAt: now(),
    thumb: ok ? thumbFile : null,
    bookmarks: [],
  };
  db.videos.unshift(video);
  save();
  return video;
}

// Keep checking so "waiting for disk space" jobs start again once space frees up.
setInterval(pump, 15000);
