import { db } from './store.js';
import { run } from './util.js';

/** Returns {type:'twitch', vodId, url} | {type:'direct', url} or throws. */
export function classifyInput(input) {
  const s = String(input || '').trim();
  const vod = s.match(/twitch\.tv\/(?:[^/]+\/)?videos?\/(\d+)/i) || s.match(/^v?(\d{6,})$/);
  if (vod) return { type: 'twitch', vodId: vod[1], url: `https://www.twitch.tv/videos/${vod[1]}` };
  if (/^https?:\/\//i.test(s)) {
    // Twitch CDN links look like .../<hash>_<channel>_<streamId>_<unixTime>/chunked/index-dvr.m3u8
    const m = s.match(/\/[0-9a-f]+_([a-z0-9_]+?)_\d+_(\d{10})\//i);
    return { type: 'direct', url: s, channel: m ? m[1].toLowerCase() : null, streamStart: m ? Number(m[2]) : null };
  }
  throw new Error('Paste an m3u8 link or a Twitch VOD link (twitch.tv/videos/...)');
}

export function normalizeLogin(input) {
  const s = String(input || '').trim();
  const m = s.match(/twitch\.tv\/([a-zA-Z0-9_]{2,25})/i) || s.match(/^@?([a-zA-Z0-9_]{2,25})$/);
  if (!m) throw new Error('Enter a channel name like "channelname" or its twitch.tv link');
  return m[1].toLowerCase();
}

function ytdlpBaseArgs() {
  const s = db.settings;
  const args = ['--no-update', '--no-warnings', '--ignore-config'];
  // Some networks have broken IPv6 to Twitch: lookups then hang ~3 min instead of ~3 s.
  if (s.forceIPv4) args.push('--force-ipv4');
  if (s.cookiesFile) args.push('--cookies', s.cookiesFile);
  else if (s.cookiesBrowser) args.push('--cookies-from-browser', s.cookiesBrowser);
  return args;
}

function friendlyError(stderr) {
  const msg = (stderr.match(/ERROR: .*/g) || [stderr.trim().split('\n').pop() || 'yt-dlp failed']).pop();
  if (/subscriber-only/i.test(msg)) {
    return 'Subscriber-only VOD. Set your browser login (cookies) in Settings, or paste the m3u8 link by hand.';
  }
  if (/does not exist|404/i.test(msg)) return 'VOD not found (deleted or expired?)';
  return msg.replace(/^ERROR:\s*/, '').slice(0, 300);
}

/** Stream start time is embedded in Twitch VOD thumbnail paths: ..._<login>_<streamId>_<unixTime>//thumb/ */
function streamStartFromThumb(thumb) {
  const m = String(thumb || '').match(/_(\d{10})\/+thumb\//);
  return m ? Number(m[1]) : null;
}

/** Get the playable m3u8 + metadata for one Twitch VOD. */
export async function resolveVod(url) {
  const { code, stdout, stderr } = await run(db.settings.ytdlpPath, [...ytdlpBaseArgs(), '-J', '--no-playlist', url], { timeout: 180000 });
  if (code !== 0) throw new Error(friendlyError(stderr));
  const j = JSON.parse(stdout);
  const fmts = (j.formats || []).filter((f) => f.url && String(f.protocol || '').startsWith('m3u8') && f.vcodec !== 'none');
  fmts.sort((a, b) => (a.height || 0) - (b.height || 0) || (a.tbr || 0) - (b.tbr || 0));
  const best = fmts.pop();
  const m3u8 = best?.url || j.url;
  if (!m3u8) throw new Error('No playable stream found for this VOD');
  return {
    m3u8,
    vodId: String(j.id || '').replace(/^v/, ''),
    title: j.title,
    channel: (j.uploader_id || j.uploader || '').toLowerCase() || null,
    streamStart: j.timestamp || streamStartFromThumb(j.thumbnail),
    duration: j.duration || null,
    thumbnail: j.thumbnail || null,
    isLive: !!j.is_live,
  };
}

/** List a channel's most recent past broadcasts (no highlights/uploads). */
export async function listChannelVods(login, limit = 20) {
  const url = `https://www.twitch.tv/${login}/videos?filter=archives&sort=time`;
  const { code, stdout, stderr } = await run(
    db.settings.ytdlpPath,
    [...ytdlpBaseArgs(), '--flat-playlist', '-J', '--playlist-end', String(limit), url],
    { timeout: 120000 },
  );
  if (code !== 0) throw new Error(friendlyError(stderr));
  const j = JSON.parse(stdout);
  return (j.entries || []).map((e) => {
    const thumb = e.thumbnail || '';
    return {
      vodId: String(e.id || '').replace(/^v/, ''),
      url: e.url,
      title: e.title || '(untitled)',
      duration: e.duration || null,
      thumbnail: /404_processing/.test(thumb) ? null : thumb || null,
      streamStart: streamStartFromThumb(thumb),
      processing: /404_processing/.test(thumb),
    };
  });
}
