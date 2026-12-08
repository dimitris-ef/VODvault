import { db, save, changed } from './store.js';
import { listChannelVods, normalizeLogin } from './twitch.js';
import { addJob } from './downloads.js';
import { notify } from './notify.js';
import { uid, now } from './util.js';

const KEEP_FOUND_PER_CHANNEL = 60;

export function addChannel(opts) {
  const login = normalizeLogin(opts.login);
  if (db.channels.some((c) => c.login === login)) throw new Error(`${login} is already in your list`);
  const ch = {
    id: uid(),
    login,
    enabled: true,
    intervalMin: 60,
    autoDownload: false,
    backfill: false,
    minDurationMin: 0,
    keyword: '',
    retentionDays: 14,
    lastScan: null,
    lastError: null,
    firstScanDone: false,
    addedAt: now(),
  };
  applyChannelOpts(ch, opts);
  db.channels.push(ch);
  save();
  scanChannel(ch).catch(() => {});
  return ch;
}

export function applyChannelOpts(ch, o) {
  if (o.enabled !== undefined) ch.enabled = !!o.enabled;
  if (o.intervalMin !== undefined) ch.intervalMin = Math.max(5, Number(o.intervalMin) || 60);
  if (o.autoDownload !== undefined) ch.autoDownload = !!o.autoDownload;
  if (o.backfill !== undefined) ch.backfill = !!o.backfill;
  if (o.minDurationMin !== undefined) ch.minDurationMin = Math.max(0, Number(o.minDurationMin) || 0);
  if (o.keyword !== undefined) ch.keyword = String(o.keyword).trim();
  if (o.retentionDays !== undefined) ch.retentionDays = Math.max(1, Number(o.retentionDays) || 14);
}

export function removeChannel(id) {
  const ch = db.channels.find((c) => c.id === id);
  if (!ch) throw new Error('Channel not found');
  db.channels = db.channels.filter((c) => c.id !== id);
  db.found = db.found.filter((f) => f.channel !== ch.login);
  save();
}

function passesFilters(ch, v) {
  if (ch.minDurationMin && v.duration && v.duration < ch.minDurationMin * 60) return false;
  if (ch.keyword) {
    const words = ch.keyword.split(',').map((w) => w.trim().toLowerCase()).filter(Boolean);
    if (words.length && !words.some((w) => v.title.toLowerCase().includes(w))) return false;
  }
  return true;
}

/** A VOD whose end is within ~20 min of now is probably still being streamed. */
function looksLive(v) {
  if (v.processing) return true;
  if (v.streamStart && v.duration) return v.streamStart + v.duration > now() - 20 * 60;
  return false;
}

export function vodState(vodId) {
  if (db.videos.some((x) => x.vodId === vodId)) return 'saved';
  const job = db.jobs.find((j) => j.vodId === vodId);
  if (job) return job.status === 'done' ? 'saved' : job.status;
  return null;
}

export async function scanChannel(ch) {
  if (ch.scanning) return;
  ch.scanning = true;
  changed();
  const fresh = [];
  try {
    const vods = await listChannelVods(ch.login, 20);
    for (const v of vods) {
      let f = db.found.find((x) => x.vodId === v.vodId);
      const isNew = !f;
      if (isNew) {
        f = { ...v, channel: ch.login, foundAt: now(), ignored: false };
        db.found.push(f);
      } else {
        Object.assign(f, { title: v.title, duration: v.duration, processing: v.processing });
        if (v.thumbnail) f.thumbnail = v.thumbnail;
        if (v.streamStart) f.streamStart = v.streamStart;
      }
      f.live = looksLive(v);

      const wanted = passesFilters(ch, f) && !f.ignored;
      // On the first scan, existing VODs are only listed unless "backfill" is on.
      const eligible = ch.firstScanDone || ch.backfill;
      if (isNew && wanted && ch.firstScanDone) fresh.push(f);

      if (ch.autoDownload && wanted && eligible && !f.live && !vodState(f.vodId)) {
        addJob({
          input: f.url,
          channel: ch.login,
          title: f.title,
          streamStart: f.streamStart,
          duration: f.duration,
          thumbnail: f.thumbnail,
          auto: true,
        });
      }
    }
    // Trim old entries.
    const mine = db.found.filter((f) => f.channel === ch.login).sort((a, b) => (b.streamStart || b.foundAt) - (a.streamStart || a.foundAt));
    const drop = new Set(mine.slice(KEEP_FOUND_PER_CHANNEL).map((f) => f.vodId));
    if (drop.size) db.found = db.found.filter((f) => !drop.has(f.vodId));

    ch.firstScanDone = true;
    ch.lastError = null;
    if (fresh.length && db.settings.notifyNewVods) {
      notify(
        `${ch.login}: ${fresh.length} new VOD${fresh.length > 1 ? 's' : ''}`,
        ch.autoDownload ? `Downloading: ${fresh[0].title}` : fresh[0].title,
      );
    }
  } catch (e) {
    ch.lastError = e.message;
  } finally {
    ch.lastScan = now();
    ch.scanning = false;
    save();
  }
}

/** Every 30s, scan any channel that is due. One at a time to stay gentle on Twitch. */
let ticking = false;
async function tick() {
  if (ticking) return;
  ticking = true;
  try {
    for (const ch of db.channels) {
      if (!ch.enabled) continue;
      if (!ch.lastScan || now() - ch.lastScan >= ch.intervalMin * 60) await scanChannel(ch);
    }
  } finally {
    ticking = false;
  }
}

export function startScheduler() {
  for (const ch of db.channels) ch.scanning = false;
  setInterval(tick, 30000);
  setTimeout(tick, 3000);
}
