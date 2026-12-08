import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';

export const ROOT = path.resolve(import.meta.dirname, '..');
// The installed app sets VV_DATA_DIR (its app folder is read-only); otherwise data lives next to the code.
export const DATA_DIR = process.env.VV_DATA_DIR ? path.resolve(process.env.VV_DATA_DIR) : path.join(ROOT, 'data');
export const THUMB_DIR = path.join(DATA_DIR, 'thumbs');
const DB_FILE = path.join(DATA_DIR, 'db.json');

fs.mkdirSync(THUMB_DIR, { recursive: true });

// Default: C:\Users\<you>\Videos\VOD Vault. Change it any time in Settings.
const DEFAULT_DOWNLOAD_DIR = path.join(os.homedir(), 'Videos', 'VOD Vault');

const DEFAULT_SETTINGS = {
  downloadDir: DEFAULT_DOWNLOAD_DIR,
  closeToTray: process.platform !== 'linux', // many Linux desktops (e.g. GNOME) hide tray icons
  maxConcurrent: 2,
  minFreeGB: 20, // don't start new downloads below this
  stopFreeGB: 2, // stop running downloads below this
  notifications: true,
  notifyNewVods: true,
  recycleOnDelete: true,
  forceIPv4: true,
  cookiesBrowser: '',
  cookiesFile: '',
  ffmpegPath: 'ffmpeg',
  ffprobePath: 'ffprobe',
  ytdlpPath: 'yt-dlp',
};

function load() {
  let data = {};
  try {
    data = JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
  } catch {
    /* first run */
  }
  const settings = { ...DEFAULT_SETTINGS, ...(data.settings || {}) };
  return {
    settings,
    jobs: data.jobs || [],
    videos: data.videos || [],
    channels: data.channels || [],
    found: data.found || [],
  };
}

export const db = load();
export const bus = new EventEmitter();

let saveTimer = null;
export function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(flush, 300);
  changed();
}

export function flush() {
  clearTimeout(saveTimer);
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 1));
  fs.renameSync(tmp, DB_FILE);
}

let changeTimer = null;
/** Tell connected browsers that state changed (throttled). */
export function changed() {
  if (changeTimer) return;
  changeTimer = setTimeout(() => {
    changeTimer = null;
    bus.emit('changed');
  }, 250);
}
