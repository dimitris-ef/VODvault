// VOD Vault front-end. Plain JS, no build step.
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
let S = null; // latest server state

// ---------- helpers ----------
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
function fmtDur(sec) {
  if (sec == null || !isFinite(sec)) return '–';
  sec = Math.max(0, Math.floor(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}
function fmtSize(b) {
  if (!b) return '0 MB';
  return b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : `${(b / 1e6).toFixed(0)} MB`;
}
const fmtDate = (ts) => (ts ? new Date(ts * 1000).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '');
function ago(ts) {
  if (!ts) return 'never';
  const d = Math.max(0, (S?.now ?? Date.now() / 1000) - ts);
  if (d < 60) return 'just now';
  if (d < 3600) return `${Math.floor(d / 60)} min ago`;
  if (d < 86400) return `${Math.floor(d / 3600)} h ago`;
  return `${Math.floor(d / 86400)} d ago`;
}
function intervalLabel(m) {
  return m < 60 ? `${m} min` : m % 1440 === 0 ? `${m / 1440} day${m > 1440 ? 's' : ''}` : `${m / 60} h`;
}

async function api(method, url, body) {
  const res = await fetch(url, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}
async function act(fn, okMsg) {
  try {
    const r = await fn();
    if (okMsg) toast(typeof okMsg === 'function' ? okMsg(r) : okMsg);
    return r;
  } catch (e) {
    toast(e.message, true);
  }
}
function toast(msg, bad = false) {
  const el = document.createElement('div');
  el.className = 'toast' + (bad ? ' bad' : '');
  el.textContent = msg;
  $('#toasts').append(el);
  setTimeout(() => el.remove(), bad ? 7000 : 3500);
}

// ---------- modal (confirm / small forms) ----------
function modal({ title, html = '', fields = [], ok = 'OK', danger = false }) {
  const dlg = $('#modal');
  $('#modal-title').textContent = title;
  const body = $('#modal-body');
  body.innerHTML = html;
  for (const f of fields) {
    const wrap = document.createElement('label');
    if (f.type === 'checkbox') {
      wrap.className = 'check';
      wrap.innerHTML = `<input type="checkbox" name="${f.name}" ${f.value ? 'checked' : ''}/> ${esc(f.label)}`;
    } else if (f.type === 'select') {
      wrap.innerHTML = `${esc(f.label)}<select name="${f.name}">${f.options
        .map(([v, l]) => `<option value="${esc(v)}" ${String(v) === String(f.value) ? 'selected' : ''}>${esc(l)}</option>`)
        .join('')}</select>`;
    } else {
      wrap.innerHTML = `${esc(f.label)}<input name="${f.name}" type="${f.type || 'text'}" value="${esc(f.value ?? '')}" placeholder="${esc(f.placeholder || '')}"/>`;
    }
    body.append(wrap);
  }
  const okBtn = $('#modal-ok');
  okBtn.textContent = ok;
  okBtn.className = danger ? 'primary danger' : 'primary';
  okBtn.style.background = danger ? 'var(--bad)' : '';
  okBtn.style.borderColor = danger ? 'var(--bad)' : '';
  dlg.returnValue = '';
  dlg.showModal();
  const first = body.querySelector('input:not([type=checkbox])');
  if (first) { first.focus(); first.select(); }
  return new Promise((resolve) => {
    dlg.addEventListener('close', function onClose() {
      dlg.removeEventListener('close', onClose);
      if (dlg.returnValue !== 'ok') return resolve(null);
      const out = {};
      for (const f of fields) {
        const el = body.querySelector(`[name="${f.name}"]`);
        out[f.name] = f.type === 'checkbox' ? el.checked : el.value;
      }
      resolve(out);
    });
  });
}

// ---------- tabs ----------
function showTab(name) {
  $$('#tabs button').forEach((b) => b.classList.toggle('active', b.dataset.tab === name));
  $$('.tab').forEach((t) => t.classList.toggle('active', t.id === `tab-${name}`));
  history.replaceState(null, '', `#${name}`);
  if (name === 'settings') fillSettings();
}
$('#tabs').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-tab]');
  if (b) showTab(b.dataset.tab);
});

// ---------- render (each section only redraws when its data changed) ----------
const lastKey = {};
function draw(section, key, fn) {
  if (lastKey[section] === key) return;
  lastKey[section] = key;
  fn();
}

function render() {
  if (!S) return;
  renderHeader();
  renderSaveTo();
  renderJobs();
  renderLibrary();
  renderChannels();
  renderFound();
  if (player.video) renderMarks();
}

function renderHeader() {
  const { freeGB, totalGB } = S.disk;
  const d = $('#disk');
  if (freeGB != null) {
    const pctUsed = totalGB ? (1 - freeGB / totalGB) * 100 : 0;
    d.classList.toggle('low', freeGB < S.settings.minFreeGB);
    d.innerHTML = `${freeGB.toFixed(0)} GB free of ${totalGB.toFixed(0)} GB<div class="bar"><i style="width:${pctUsed.toFixed(1)}%"></i></div>`;
  }
  const active = S.jobs.filter((j) => ['queued', 'resolving', 'downloading', 'waiting-disk'].includes(j.status)).length;
  $('#cnt-downloads').textContent = active || '';
  $('#cnt-library').textContent = S.videos.length || '';
  const expiring = S.found.filter((f) => !f.ignored && f.state !== 'saved' && f.expiresAt - S.now < 3 * 86400 && f.expiresAt > S.now).length;
  $('#cnt-channels').textContent = expiring || '';
}

const STATUS_LABEL = {
  queued: 'Queued', resolving: 'Getting stream…', downloading: 'Downloading', done: 'Done',
  failed: 'Failed', canceled: 'Canceled', 'waiting-disk': 'Waiting for disk space',
};

function renderJobs() {
  draw('jobs', JSON.stringify([S.jobs, S.videos.length]), () => {
    const el = $('#jobs');
    if (!S.jobs.length) {
      el.innerHTML = `<div class="empty">No downloads yet. Paste a link above, or add a channel to auto-download.</div>`;
      return;
    }
    el.innerHTML = S.jobs.map((j) => {
      const p = j.progress || {};
      const pct = p.duration ? Math.min(100, (p.outTime / p.duration) * 100) : null;
      let stats = [];
      if (j.status === 'downloading') {
        stats.push(`${fmtDur(p.outTime)}${p.duration ? ' / ' + fmtDur(p.duration) : ''}`);
        stats.push(fmtSize(p.size));
        if (p.speed) stats.push(`${p.speed.toFixed(1)}× speed`);
        if (pct && p.outTime > 5 && p.speed) stats.push(`~${fmtDur((p.duration - p.outTime) / p.speed)} left`);
        if (pct && p.outTime > 30) stats.push(`≈ ${fmtSize((p.size / p.outTime) * p.duration)} total`);
      } else {
        if (j.channel) stats.push(esc(j.channel));
        if (j.totalDuration) stats.push(fmtDur(j.totalDuration));
        if (j.start != null || j.end != null) stats.push(`part ${fmtDur(j.start || 0)} → ${j.end != null ? fmtDur(j.end) : 'end'}`);
        stats.push(ago(j.finishedAt || j.createdAt));
      }
      const name = j.name || [j.channel, j.title].filter(Boolean).join(' - ') || j.source;
      const vid = j.videoId && S.videos.find((v) => v.id === j.videoId);
      const thumb = vid?.thumb ? `/thumbs/${vid.thumb}` : j.thumbnail;
      const active = ['queued', 'resolving', 'downloading', 'waiting-disk'].includes(j.status);
      const bar = j.status === 'downloading' || j.status === 'resolving'
        ? `<div class="progress ${pct == null ? 'indet' : ''}"><i style="width:${pct ?? 0}%"></i></div>` : '';
      return `<div class="item" data-id="${j.id}">
        <div class="thumb" style="${thumb ? `background-image:url('${esc(thumb)}')` : ''}"></div>
        <div class="body">
          <div class="title" title="${esc(j.source)}">${esc(name)}</div>
          <div class="meta"><span class="chip ${j.status}">${STATUS_LABEL[j.status] || j.status}</span>
            ${j.auto ? '<span class="chip auto">auto</span>' : ''}
            ${stats.map((s) => `<span>${s}</span>`).join('')}</div>
          ${bar}
          ${j.error ? `<div class="err">${esc(j.error)}</div>` : ''}
        </div>
        <div class="actions">
          ${j.status === 'done' && vid ? `<button data-act="play" data-vid="${vid.id}">▶ Play</button>` : ''}
          ${['failed', 'canceled'].includes(j.status) ? `<button data-act="retry">Retry</button>` : ''}
          ${active ? `<button class="danger" data-act="cancel">Cancel</button>` : `<button class="ghost icon" data-act="remove" title="Remove from list">✕</button>`}
        </div>
      </div>`;
    }).join('');
  });
}

$('#jobs').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  const id = b.closest('[data-id]').dataset.id;
  const a = b.dataset.act;
  if (a === 'play') return openPlayer(b.dataset.vid);
  if (a === 'cancel') {
    const ok = await modal({ title: 'Cancel this download?', html: '<p>The partly downloaded file will be removed.</p>', ok: 'Cancel download', danger: true });
    if (ok) act(() => api('POST', `/api/jobs/${id}/cancel`));
  }
  if (a === 'retry') act(() => api('POST', `/api/jobs/${id}/retry`));
  if (a === 'remove') act(() => api('DELETE', `/api/jobs/${id}`));
});
$('#clear-finished').addEventListener('click', () => act(() => api('POST', '/api/jobs/clear')));

// ---------- folders ----------
async function pickFolder(current, title) {
  const r = await act(() => api('POST', '/api/pick-folder', { current, title }));
  return r?.path || null;
}

// "Save to" for downloads added from this form. null = default download folder.
let saveTo = null;
function renderSaveTo() {
  const el = $('#saveto-path');
  el.classList.toggle('custom', !!saveTo);
  el.textContent = saveTo || `${S.settings.downloadDir}\\<channel>`;
  el.title = saveTo ? 'Only for downloads you add here' : 'Default download folder (change it in Settings)';
  $('#saveto-reset').classList.toggle('hidden', !saveTo);
}
$('#saveto-change').addEventListener('click', async () => {
  const p = await pickFolder(saveTo || S.settings.downloadDir, 'Save downloads to…');
  if (p) { saveTo = p; renderSaveTo(); }
});
$('#saveto-reset').addEventListener('click', () => { saveTo = null; renderSaveTo(); });

$('#browse-dir').addEventListener('click', async () => {
  const input = $('#settings-form').elements.downloadDir;
  const p = await pickFolder(input.value, 'Choose the download folder');
  if (!p) return;
  input.value = p;
  await act(() => api('PATCH', '/api/settings', { downloadDir: p }), `Downloads will go to ${p}`);
});
$('#open-dir').addEventListener('click', () => act(() => api('POST', '/api/open-folder', { path: $('#settings-form').elements.downloadDir.value })));

api('GET', '/api/host').then((h) => $('#desktop-settings').classList.toggle('hidden', !h.desktop)).catch(() => {});

// add download
$('#toggle-part').addEventListener('click', () => $('#part-row').classList.toggle('hidden'));
$('#add-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const el = f.elements;
  const body = { input: el.input.value, name: el.name.value, start: el.start.value, end: el.end.value, destDir: saveTo };
  const r = await act(() => api('POST', '/api/jobs', body), 'Added to the queue');
  if (r) { f.reset(); $('#part-row').classList.add('hidden'); }
});

// ---------- library ----------
function renderLibrary() {
  const q = $('#lib-search').value.trim().toLowerCase();
  const ch = $('#lib-channel').value;
  const sort = $('#lib-sort').value;
  draw('library', JSON.stringify([S.videos, q, ch, sort]), () => {
    const channels = [...new Set(S.videos.map((v) => v.channel).filter(Boolean))].sort();
    const sel = $('#lib-channel');
    sel.innerHTML = `<option value="">All channels</option>` + channels.map((c) => `<option ${c === ch ? 'selected' : ''}>${esc(c)}</option>`).join('');

    let vids = S.videos.filter((v) =>
      (!ch || v.channel === ch) &&
      (!q || [v.title, v.channel, v.sourceTitle, ...(v.bookmarks || []).map((b) => b.note)].join(' ').toLowerCase().includes(q)));
    const by = {
      new: (a, b) => (b.streamStart || b.addedAt) - (a.streamStart || a.addedAt),
      old: (a, b) => (a.streamStart || a.addedAt) - (b.streamStart || b.addedAt),
      size: (a, b) => b.size - a.size,
      long: (a, b) => (b.duration || 0) - (a.duration || 0),
      name: (a, b) => a.title.localeCompare(b.title),
    };
    vids.sort(by[sort]);
    const total = vids.reduce((s, v) => s + (v.size || 0), 0);
    $('#lib-total').textContent = `${vids.length} video${vids.length === 1 ? '' : 's'} · ${fmtSize(total)}`;

    $('#library').innerHTML = vids.length ? vids.map((v) => `
      <div class="card" data-id="${v.id}">
        <div class="cover" data-act="play" style="${v.thumb ? `background-image:url('/thumbs/${esc(v.thumb)}')` : ''}">
          <span class="dur">${fmtDur(v.duration)}</span>
          ${v.bookmarks?.length ? `<span class="marks-badge">★ ${v.bookmarks.length}</span>` : ''}
        </div>
        <div class="info">
          <div class="title" title="${esc(v.filePath)}">${esc(v.title)}</div>
          <div class="meta">${[v.channel && esc(v.channel), fmtDate(v.streamStart || v.addedAt), fmtSize(v.size)].filter(Boolean).join(' · ')}</div>
        </div>
        <div class="actions">
          <button data-act="play">▶ Watch</button>
          <button data-act="rename">Rename</button>
          <button data-act="reveal" title="Show in file manager">Folder</button>
          <button data-act="delete" class="danger">Delete</button>
        </div>
      </div>`).join('')
      : `<div class="empty" style="grid-column:1/-1">${S.videos.length ? 'Nothing matches your search.' : 'Your library is empty. Finished downloads show up here — or press “Import folder” to add videos you already have.'}</div>`;
  });
}
['input', 'change'].forEach((ev) => {
  $('#lib-search').addEventListener(ev, renderLibrary);
  $('#lib-channel').addEventListener(ev, renderLibrary);
  $('#lib-sort').addEventListener(ev, renderLibrary);
});

$('#library').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const id = b.closest('[data-id]').dataset.id;
  const v = S.videos.find((x) => x.id === id);
  const a = b.dataset.act;
  if (a === 'play') openPlayer(id);
  if (a === 'reveal') act(() => api('POST', `/api/videos/${id}/reveal`));
  if (a === 'rename') {
    const r = await modal({
      title: 'Rename video',
      fields: [
        { name: 'title', label: 'Name', value: v.title },
        { name: 'channel', label: 'Channel', value: v.channel || '' },
        { name: 'renameFile', label: 'Also rename the file on disk', type: 'checkbox', value: true },
      ],
      ok: 'Save',
    });
    if (r) act(() => api('PATCH', `/api/videos/${id}`, r), 'Renamed');
  }
  if (a === 'delete') {
    const where = S.settings.recycleOnDelete ? 'moved to the Recycle Bin / Trash' : '<b>permanently deleted</b>';
    const r = await modal({
      title: 'Delete this video?',
      html: `<p><b>${esc(v.title)}</b> (${fmtSize(v.size)})</p><p>The file will be ${where}.</p>`,
      fields: [{ name: 'keepFile', label: 'Only remove from library, keep the file', type: 'checkbox', value: false }],
      ok: 'Delete',
      danger: true,
    });
    if (r) act(() => api('DELETE', `/api/videos/${id}`, { deleteFile: !r.keepFile }), (res) =>
      res.file === 'recycled' ? 'Moved to Recycle Bin / Trash' : res.file === 'deleted' ? 'Deleted' : 'Removed from library');
  }
});
$('#import-btn').addEventListener('click', () =>
  act(() => api('POST', '/api/videos/import'), (r) => (r.imported ? `Imported ${r.imported} video(s)` : 'No new videos found in the download folder')));

// ---------- player + bookmarks ----------
const player = { video: null };
const pv = $('#player-video');
function openPlayer(id) {
  const v = S.videos.find((x) => x.id === id);
  if (!v) return toast('Video not found', true);
  player.video = id;
  $('#player-title').textContent = v.title;
  pv.src = `/media/${id}`;
  lastKey.marks = null;
  renderMarks();
  $('#player').showModal();
  pv.play().catch(() => {});
}
$('#player').addEventListener('close', () => {
  pv.pause();
  pv.removeAttribute('src');
  pv.load();
  player.video = null;
});
$('#player [data-close]').addEventListener('click', () => $('#player').close());
pv.addEventListener('timeupdate', () => ($('#mark-time').textContent = fmtDur(pv.currentTime)));

function renderMarks() {
  const v = S.videos.find((x) => x.id === player.video);
  if (!v) return;
  draw('marks', JSON.stringify(v.bookmarks), () => {
    const list = v.bookmarks || [];
    $('#marks').innerHTML = list.length
      ? list.map((b) => `<div class="mark" data-t="${b.t}" data-bid="${b.id}"><span class="t">${fmtDur(b.t)}</span><span class="n">${esc(b.note) || '<span class="hint">no note</span>'}</span><button title="Delete bookmark">✕</button></div>`).join('')
      : `<p class="hint">No bookmarks yet. Pause on a good moment, type a note and press ＋ (or press B).</p>`;
  });
}
$('#marks').addEventListener('click', (e) => {
  const m = e.target.closest('.mark');
  if (!m) return;
  if (e.target.closest('button')) return act(() => api('DELETE', `/api/videos/${player.video}/bookmarks/${m.dataset.bid}`));
  pv.currentTime = Number(m.dataset.t);
  pv.play().catch(() => {});
});
$('#mark-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const note = e.target.note.value;
  const r = await act(() => api('POST', `/api/videos/${player.video}/bookmarks`, { t: Math.floor(pv.currentTime), note }), `Bookmarked ${fmtDur(pv.currentTime)}`);
  if (r) e.target.reset();
});
document.addEventListener('keydown', (e) => {
  if (!player.video || e.target.matches('input, select, textarea')) return;
  if (e.key === 'b' || e.key === 'B') { e.preventDefault(); $('#mark-form').requestSubmit(); }
});

// ---------- channels ----------
function renderChannels() {
  draw('channels', JSON.stringify([S.channels, Math.floor(S.now / 60)]), () => {
    const el = $('#channels');
    if (!S.channels.length) {
      el.innerHTML = `<div class="empty">No channels yet. Add one above and VOD Vault will check it for new VODs on a timer.</div>`;
      return;
    }
    el.innerHTML = S.channels.map((c) => {
      const found = S.found.filter((f) => f.channel === c.login);
      const saved = found.filter((f) => f.state === 'saved').length;
      const next = c.lastScan ? c.lastScan + c.intervalMin * 60 - S.now : 0;
      const rules = [
        c.autoDownload ? '<span class="chip auto">auto-download</span>' : '<span class="chip">notify only</span>',
        `every ${intervalLabel(c.intervalMin)}`,
        c.minDurationMin ? `≥ ${c.minDurationMin} min` : '',
        c.keyword ? `title has “${esc(c.keyword)}”` : '',
        `VODs kept ${c.retentionDays} d`,
      ].filter(Boolean);
      return `<div class="item channel ${c.enabled ? '' : 'paused'}" data-id="${c.id}">
        <div class="avatar">${esc(c.login[0])}</div>
        <div class="body">
          <div class="title"><a href="https://www.twitch.tv/${esc(c.login)}" target="_blank" rel="noopener" style="color:inherit">${esc(c.login)}</a>
            ${c.enabled ? '' : '<span class="chip">paused</span>'} ${c.scanning ? '<span class="chip queued">scanning…</span>' : ''}</div>
          <div class="meta">${rules.map((r) => `<span>${r}</span>`).join('')}</div>
          <div class="meta"><span>${found.length} VODs found · ${saved} saved</span><span>last check ${ago(c.lastScan)}</span>
            ${c.enabled && c.lastScan ? `<span>next in ${next > 0 ? fmtDur(next) : 'a moment'}</span>` : ''}</div>
          ${c.lastError ? `<div class="err">${esc(c.lastError)}</div>` : ''}
        </div>
        <div class="actions">
          <button data-act="scan" ${c.scanning ? 'disabled' : ''}>Scan now</button>
          <button data-act="edit">Edit</button>
          <button data-act="toggle">${c.enabled ? 'Pause' : 'Resume'}</button>
          <button data-act="remove" class="danger ghost icon" title="Remove channel">✕</button>
        </div>
      </div>`;
    }).join('');
  });
}

const RETENTION_OPTS = [[7, '7 days (regular)'], [14, '14 days (affiliate)'], [60, '60 days (partner)']];
const INTERVAL_OPTS = [[15, '15 min'], [30, '30 min'], [60, '1 hour'], [180, '3 hours'], [360, '6 hours'], [720, '12 hours'], [1440, '24 hours']];

$('#channels').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  const id = b.closest('[data-id]').dataset.id;
  const c = S.channels.find((x) => x.id === id);
  const a = b.dataset.act;
  if (a === 'scan') act(() => api('POST', `/api/channels/${id}/scan`), `Checking ${c.login}…`);
  if (a === 'toggle') act(() => api('PATCH', `/api/channels/${id}`, { enabled: !c.enabled }));
  if (a === 'remove') {
    const ok = await modal({ title: `Remove ${c.login}?`, html: '<p>Stops scanning this channel. Videos you already downloaded stay in your library.</p>', ok: 'Remove', danger: true });
    if (ok) act(() => api('DELETE', `/api/channels/${id}`));
  }
  if (a === 'edit') {
    const r = await modal({
      title: `Edit ${c.login}`,
      fields: [
        { name: 'intervalMin', label: 'Check every', type: 'select', options: INTERVAL_OPTS, value: c.intervalMin },
        { name: 'autoDownload', label: 'Auto-download new VODs', type: 'checkbox', value: c.autoDownload },
        { name: 'retentionDays', label: 'Twitch keeps VODs for', type: 'select', options: RETENTION_OPTS, value: c.retentionDays },
        { name: 'minDurationMin', label: 'Minimum length (minutes)', type: 'number', value: c.minDurationMin },
        { name: 'keyword', label: 'Title must contain (comma = any of)', value: c.keyword },
      ],
      ok: 'Save',
    });
    if (r) act(() => api('PATCH', `/api/channels/${id}`, r), 'Saved');
  }
});

$('#channel-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  const body = {
    login: f.login.value, intervalMin: f.intervalMin.value, autoDownload: f.autoDownload.checked,
    backfill: f.backfill.checked, retentionDays: f.retentionDays.value, minDurationMin: f.minDurationMin.value, keyword: f.keyword.value,
  };
  const r = await act(() => api('POST', '/api/channels', body), (c) => `Added ${c.login} — scanning now`);
  if (r) f.login.value = '';
});

// ---------- found VODs ----------
const FOUND_STATE = {
  saved: ['saved', 'Saved'], queued: ['queued', 'Queued'], resolving: ['resolving', 'Starting'], downloading: ['downloading', 'Downloading'],
  failed: ['failed', 'Failed'], canceled: ['', 'Canceled'], 'waiting-disk': ['waiting-disk', 'Waiting for disk'],
};
function renderFound() {
  const ch = $('#found-channel').value;
  const hide = $('#found-hide-saved').checked;
  draw('found', JSON.stringify([S.found, ch, hide, Math.floor(S.now / 600)]), () => {
    const channels = S.channels.map((c) => c.login);
    $('#found-channel').innerHTML = `<option value="">All channels</option>` + channels.map((c) => `<option ${c === ch ? 'selected' : ''}>${esc(c)}</option>`).join('');

    const list = S.found.filter((f) => (!ch || f.channel === ch) && (!hide || (!f.ignored && f.state !== 'saved')));
    const urgent = S.found.filter((f) => !f.ignored && f.state !== 'saved' && f.expiresAt > S.now && f.expiresAt - S.now < 3 * 86400);
    $('#expiry-banner').innerHTML = urgent.length
      ? `<div class="banner">⚠ ${urgent.length} VOD${urgent.length > 1 ? 's' : ''} you haven't saved will be deleted by Twitch within 3 days.</div>` : '';

    $('#found').innerHTML = list.length ? list.map((f) => {
      const left = f.expiresAt - S.now;
      const days = Math.floor(left / 86400);
      let exp = '';
      if (f.state !== 'saved') {
        if (left <= 0) exp = '<span class="chip expiring">probably expired</span>';
        else if (left < 3 * 86400) exp = `<span class="chip expiring">expires in ${days ? days + ' d' : Math.ceil(left / 3600) + ' h'}</span>`;
        else exp = `<span class="chip expires" title="Estimated from the channel's VOD storage setting">expires in ~${days} d</span>`;
      }
      const st = f.live ? ['live', 'Live / still processing'] : FOUND_STATE[f.state];
      const canDl = !f.live && (!f.state || f.state === 'failed' || f.state === 'canceled');
      return `<div class="item" data-vod="${esc(f.vodId)}">
        <div class="thumb" style="${f.thumbnail ? `background-image:url('${esc(f.thumbnail)}')` : ''}"></div>
        <div class="body">
          <div class="title"><a href="${esc(f.url)}" target="_blank" rel="noopener" style="color:inherit">${esc(f.title)}</a></div>
          <div class="meta">
            ${st ? `<span class="chip ${st[0]}">${st[1]}</span>` : '<span class="chip">New</span>'}
            ${f.ignored ? '<span class="chip">ignored</span>' : ''} ${exp}
            <span>${esc(f.channel)}</span><span>${fmtDate(f.streamStart || f.foundAt)}</span><span>${fmtDur(f.duration)}</span>
          </div>
        </div>
        <div class="actions">
          ${f.state === 'saved' ? `<button data-act="watch">▶ Watch</button>` : ''}
          ${canDl ? `<button class="primary" data-act="download">Download</button><button data-act="part" title="Download only part">✂ Part</button>` : ''}
          ${f.state !== 'saved' ? `<button class="ghost" data-act="ignore">${f.ignored ? 'Unignore' : 'Ignore'}</button>` : ''}
        </div>
      </div>`;
    }).join('') : `<div class="empty">${S.found.length ? 'Nothing new — everything is saved or ignored.' : 'VODs from your channels will appear here after a scan.'}</div>`;
  });
}
$('#found-channel').addEventListener('change', renderFound);
$('#found-hide-saved').addEventListener('change', renderFound);

$('#found').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  const vodId = b.closest('[data-vod]').dataset.vod;
  const f = S.found.find((x) => x.vodId === vodId);
  const a = b.dataset.act;
  if (a === 'download') act(() => api('POST', `/api/found/${vodId}/download`, {}), 'Added to the queue');
  if (a === 'ignore') act(() => api('POST', `/api/found/${vodId}/ignore`, { ignored: !f.ignored }));
  if (a === 'watch') {
    const v = S.videos.find((x) => x.vodId === vodId);
    if (v) openPlayer(v.id);
  }
  if (a === 'part') {
    const r = await modal({
      title: 'Download only part',
      html: `<p>${esc(f.title)} — ${fmtDur(f.duration)} long</p>`,
      fields: [
        { name: 'start', label: 'From (h:mm:ss)', placeholder: '0:00:00' },
        { name: 'end', label: 'To (h:mm:ss, empty = end)', placeholder: fmtDur(f.duration) },
      ],
      ok: 'Download part',
    });
    if (r) act(() => api('POST', `/api/found/${vodId}/download`, r), 'Added to the queue');
  }
});

// ---------- settings ----------
function fillSettings() {
  if (!S) return;
  const f = $('#settings-form');
  for (const [k, v] of Object.entries(S.settings)) {
    const el = f.elements[k];
    if (!el) continue;
    if (el.type === 'checkbox') el.checked = !!v;
    else el.value = v ?? '';
  }
}
$('#settings-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const f = e.target;
  const body = {};
  for (const el of f.elements) {
    if (!el.name) continue;
    body[el.name] = el.type === 'checkbox' ? el.checked : el.value;
  }
  act(() => api('PATCH', '/api/settings', body), 'Settings saved');
});
$('#test-notify').addEventListener('click', () => act(() => api('POST', '/api/test-notify'), 'Sent — check the bottom-right of your screen'));

// ---------- live updates ----------
function connect() {
  const es = new EventSource('/api/events');
  es.onmessage = (e) => {
    const first = !S;
    S = JSON.parse(e.data);
    render();
    if (first && location.hash.slice(1) === 'settings') fillSettings();
  };
  es.onerror = () => {
    es.close();
    $('#disk').innerHTML = '<span style="color:var(--bad)">App not running — start VOD Vault</span>';
    setTimeout(connect, 3000);
  };
}
// Ticks relative times ("5 min ago", expiry countdowns) between server pushes.
setInterval(() => { if (S) { S.now += 15; render(); } }, 15000);

const TABS = ['downloads', 'library', 'channels', 'settings'];
const fromHash = () => TABS.includes(location.hash.slice(1)) && showTab(location.hash.slice(1));
window.addEventListener('hashchange', fromHash);
fromHash();
connect();
