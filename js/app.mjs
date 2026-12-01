// SWIG Cliff page. All rendering uses textContent/attributes, never innerHTML with data.
// Text that comes from outside the app (the index, GitHub, alternatives.yaml, the user's
// file) is put in elements marked data-ext, so tests can check the app's own wording
// separately from whatever authors write.
import {
  STATUS,
  FLAG_TEXT,
  USER_CATEGORY,
  TARGET_LABEL,
  altsFor,
  buildLookup,
  daysBetween,
  filterRows,
  folderKey,
  ipcLimitText,
  isUnmatchedItem,
  nonIpcVersionsHint,
  findInstalledJson,
  parsePastedList,
  parseInstalledPackages,
  pastedLineLeftover,
  applyPastedLeftover,
  pastedLines,
  kicadVersionFolders,
  SKIP_TEXT,
  skippedNeedsLook,
  sortRows,
  statusExplain,
  summarizeUser,
  userCategoryLabel,
  userReportText,
  userVerdict,
} from './core.mjs';

const PREFS_KEY = 'swig-cliff:v1:prefs';
// The banner shows once the data is 3 days old (the nightly job runs every day).
const STALE_DAYS = 3;
const GLYPH = { 'ipc-limited': '◇', ipc: '◆', swig: '✕', 'ipc-check': '?', unknown: '?', 'no-ipc': '✕', update: '↑', check: '?', 'ipc-declared': '◆' };

export const PATHS = {
  windows: {
    label: 'Windows',
    settings: (v) => `%APPDATA%\\kicad\\${v}\\installed_packages.json`,
    plugins: (v) => `Documents\\KiCad\\${v}\\3rdparty\\plugins`,
    howto: 'Paste the settings path into the File Explorer address bar. Your Documents folder may be inside OneDrive.',
  },
  macos: {
    label: 'macOS',
    settings: (v) => `~/Library/Preferences/kicad/${v}/installed_packages.json`,
    plugins: (v) => `~/Documents/KiCad/${v}/3rdparty/plugins`,
    howto: 'In Finder or the file picker, press Cmd+Shift+G and paste the path (Library is hidden by default).',
  },
  linux: {
    label: 'Linux',
    settings: (v) => `~/.config/kicad/${v}/installed_packages.json`,
    plugins: (v) => `~/.local/share/kicad/${v}/3rdparty/plugins`,
    howto: 'Press Ctrl+H in the file picker to show hidden folders, or type the path.',
  },
  flatpak: {
    label: 'Linux (Flatpak)',
    settings: (v) => `~/.var/app/org.kicad.KiCad/config/kicad/${v}/installed_packages.json`,
    plugins: (v) => `~/.var/app/org.kicad.KiCad/data/kicad/${v}/3rdparty/plugins`,
    howto: 'Press Ctrl+H in the file picker to show hidden folders, or type the path.',
  },
};

// ------------------------------------------------------------------ helpers

function h(doc, tag, attrs = {}, ...children) {
  const e = doc.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const c of children.flat()) {
    if (c === null || c === undefined || c === false) continue;
    e.append(typeof c === 'string' || typeof c === 'number' ? doc.createTextNode(String(c)) : c);
  }
  return e;
}

/** An element holding text from outside the app (index, GitHub, curated list, user file). */
function ext(doc, tag, attrs = {}, ...children) {
  return h(doc, tag, { ...attrs, 'data-ext': true }, ...children);
}

function safeUrl(u) {
  try {
    const x = new URL(String(u));
    return x.protocol === 'https:' || x.protocol === 'http:' ? x.href : null;
  } catch {
    return null;
  }
}

function link(doc, href, text) {
  const url = safeUrl(href);
  if (!url) return doc.createTextNode(text);
  return h(doc, 'a', { href: url, rel: 'noopener noreferrer', target: '_blank' }, text);
}

function chip(doc, kind, label) {
  return h(doc, 'span', { class: `chip ${kind}` }, h(doc, 'span', { class: 'g', 'aria-hidden': 'true' }, GLYPH[kind] || ''), label);
}

function statusChip(doc, status) {
  return chip(doc, status, STATUS[status]?.label || status);
}

/** A board row's status chip. An IPC build that is only testing or only for some systems gets its own chip. */
function rowStatusChip(doc, row) {
  const limit = ipcLimitText(row);
  return limit ? chip(doc, 'ipc-limited', `${STATUS.ipc.label} (${limit})`) : statusChip(doc, row.status);
}

/** "IPC build in index (testing only)" as plain text, for the user's rows. */
function rowStatusText(row) {
  const limit = ipcLimitText(row);
  return `${STATUS[row.status]?.label || row.status}${limit ? ` (${limit})` : ''}`;
}

function fmtDate(iso) {
  if (!iso) return '';
  return String(iso).slice(0, 10);
}

function readPrefs(win) {
  try {
    const raw = win.localStorage.getItem(PREFS_KEY);
    const p = raw ? JSON.parse(raw) : {};
    return p && typeof p === 'object' ? p : {};
  } catch {
    return {};
  }
}

function writePrefs(win, prefs) {
  try {
    win.localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
  } catch {
    /* storage may be blocked; preferences are only a convenience */
  }
}

async function loadJson(fetchFn, url) {
  const res = await fetchFn(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}

// ------------------------------------------------------------------ state

export async function boot({ doc, win, fetchFn, now = () => Date.now() }) {
  const $ = (id) => doc.getElementById(id);
  const state = {
    data: null,
    alternatives: {},
    history: [],
    lookup: null,
    byId: new Map(),
    sort: { key: 'default', dir: 1 },
    open: new Set(),
    prefs: readPrefs(win),
    lastCheck: null,
    stale: false,
    file: null, // { text, path } of the last file read into the box
    banners: new Map(),
    fetchFn,
    now,
  };

  setupTabs(doc, win);

  try {
    state.data = await loadJson(fetchFn, 'data/data.json');
    if (!state.data || !Array.isArray(state.data.plugins)) throw new Error('data/data.json has no plugin list');
  } catch (e) {
    showBanner(doc, state, 'data', `Could not load the plugin data (${e.message}). The board and the check cannot work without it, so nothing here says any plugin is fine. If you opened index.html straight from disk, serve the folder instead (see the README).`, true);
    $('asof').textContent = 'No data loaded.';
    $('hero-big').textContent = 'No data loaded.';
    setupCheck(doc, win, state);
    return state;
  }
  try {
    const alt = await loadJson(fetchFn, 'data/alternatives.json');
    state.alternatives = alt && alt.plugins && typeof alt.plugins === 'object' ? alt.plugins : {};
  } catch {
    state.alternatives = {};
    showBanner(doc, state, 'alternatives', 'Could not load the list of known alternatives. Statuses are unaffected; the alternatives column is empty.', false);
  }
  try {
    const hist = await loadJson(fetchFn, 'data/history.json');
    state.history = Array.isArray(hist) ? hist : [];
  } catch {
    state.history = [];
  }
  for (const p of state.data.plugins) state.byId.set(p.identifier, p);
  state.lookup = buildLookup(state.data.plugins, state.data.other_packages || []);

  renderHeader(doc, win, state);
  renderTrend(doc, state);
  let lastWidth = doc.getElementById('trend').clientWidth;
  let timer = null;
  const maybeRedraw = () => {
    const w = doc.getElementById('trend').clientWidth;
    if (w && Math.abs(w - lastWidth) > 40) {
      lastWidth = w;
      renderTrend(doc, state);
    }
  };
  win.addEventListener('swig-cliff:tab', maybeRedraw);
  win.addEventListener('resize', () => {
    win.clearTimeout(timer);
    timer = win.setTimeout(maybeRedraw, 150);
  });
  setupBoard(doc, state);
  setupCheck(doc, win, state);
  return state;
}

/** Show one banner message by key. Messages with other keys stay, so none hides another. */
function showBanner(doc, state, key, text, isError) {
  state.banners.set(key, { text, isError });
  const list = [...state.banners.values()];
  const b = doc.getElementById('banner');
  b.hidden = false;
  b.className = list.some((x) => x.isError) ? 'banner error' : 'banner';
  b.textContent = list.map((x) => x.text).join(' ');
}

/**
 * The stale-data warning, or null while the data is fresh. Worked out from the clock each
 * time it is called (at load and on every Check), so a tab left open for days still warns.
 */
function staleText(state) {
  const age = daysBetween(state.data?.generated_at, new Date(state.now()).toISOString());
  if (age !== null && age < STALE_DAYS) return null;
  return `This data was fetched ${age === null ? 'at an unknown time' : `${age} days ago`}. The nightly update may have stopped, so statuses may be out of date. Check the plugin's own page before relying on it.`;
}

function checkStale(doc, state) {
  const text = staleText(state);
  if (text) showBanner(doc, state, 'stale', text, false);
  return text;
}

export function asOfDate(data) {
  return fmtDate(data?.generated_at) || 'an unknown date';
}

function renderHeader(doc, win, state) {
  const d = state.data;
  const c = d.counts || {};
  const asof = asOfDate(d);
  const idx = d.index?.update_time_utc ? `; official index last updated ${d.index.update_time_utc} UTC` : '';
  doc.getElementById('asof').textContent = `Data fetched ${asof}${idx}. Judged against KiCad ${d.target_kicad || TARGET_LABEL}.`;
  checkStale(doc, state);
  const big = doc.getElementById('hero-big');
  big.textContent = '';
  const more = (c['ipc-check'] || 0) + (c.unknown || 0);
  big.append(
    h(doc, 'strong', {}, String(c.swig ?? '?')),
    ` of ${c.plugins ?? '?'} PCM plugins ${c.swig === 1 ? 'has' : 'have'} no IPC build in the index as of ${asof}`,
    more ? `, and ${more} more ${more === 1 ? 'needs' : 'need'} a check.` : '.',
  );
  const stats = doc.getElementById('hero-stats');
  stats.textContent = '';
  const limited = d.plugins.filter((p) => ipcLimitText(p)).length;
  stats.append(
    statusChip(doc, 'swig'), ` ${c.swig ?? 0}`,
    chip(doc, 'check', 'Check'), ` ${(c['ipc-check'] || 0) + (c.unknown || 0)}`,
    statusChip(doc, 'ipc'), ` ${c.ipc ?? 0}`,
    limited ? h(doc, 'span', { class: 'small' }, ` (${limited} of them only testing or only for some systems)`) : null,
  );
}

// ------------------------------------------------------------------ tabs

function setupTabs(doc, win) {
  const tabs = [...doc.querySelectorAll('[role="tab"]')];
  const select = (id, focus) => {
    for (const t of tabs) {
      const on = t.id === id;
      t.setAttribute('aria-selected', on ? 'true' : 'false');
      t.tabIndex = on ? 0 : -1;
      doc.getElementById(t.getAttribute('aria-controls')).hidden = !on;
      if (on && focus) t.focus();
    }
    win.dispatchEvent(new win.Event('swig-cliff:tab'));
  };
  const fromHash = () => select(win.location.hash === '#check' ? 'tab-check' : 'tab-board', false);
  tabs.forEach((t, i) => {
    t.addEventListener('click', () => {
      select(t.id, false);
      const hash = t.id === 'tab-check' ? '#check' : '#board';
      try {
        win.history.replaceState(null, '', hash);
      } catch {
        win.location.hash = hash;
      }
    });
    t.addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const next = tabs[(i + (e.key === 'ArrowRight' ? 1 : tabs.length - 1)) % tabs.length];
      select(next.id, true);
    });
  });
  win.addEventListener('hashchange', fromHash);
  fromHash();
}

// ------------------------------------------------------------------ trend chart

const SERIES = [
  { key: 'swig', label: 'No IPC build', color: 'var(--series-swig)', dash: null },
  { key: 'ipc', label: 'IPC build in index', color: 'var(--series-ipc)', dash: null },
  { key: 'check', label: 'Check', color: 'var(--series-check)', dash: '5 4' },
];

function niceMax(v) {
  if (v <= 10) return 10;
  const step = v <= 50 ? 10 : v <= 200 ? 25 : 50;
  return Math.ceil(v / step) * step;
}

export function renderTrend(doc, state) {
  const box = doc.getElementById('trend');
  const legend = doc.getElementById('trend-legend');
  const table = doc.getElementById('trend-table');
  box.textContent = '';
  legend.textContent = '';
  table.textContent = '';
  const pts = state.history.filter((p) => p && /^\d{4}-\d{2}-\d{2}$/.test(p.date)).sort((a, b) => a.date.localeCompare(b.date));
  if (pts.length < 2) {
    box.append(h(doc, 'p', { class: 'small' }, 'Not enough history yet to draw a trend.'));
    return;
  }
  const backfilled = pts.filter((p) => p.source === 'backfill');
  const nightly = pts.filter((p) => p.source !== 'backfill');
  const sub = doc.getElementById('trend-sub');
  sub.textContent = `Plugins by declared runtime, judged by the KiCad 11 rule. ${backfilled.length ? `Weekly snapshots from the index's git history (${backfilled[0].date} to ${backfilled[backfilled.length - 1].date})` : ''}${backfilled.length && nightly.length ? ', then ' : ''}${nightly.length ? `${nightly.length} nightly run${nightly.length === 1 ? '' : 's'}` : ''}.`;
  for (const s of SERIES) {
    legend.append(h(doc, 'span', { class: 'key' }, h(doc, 'span', { class: `sw${s.dash ? ' dash' : ''}`, style: `background:${s.color}` }), s.label));
  }

  const W = Math.max(300, Math.round(box.clientWidth || 820));
  const narrow = W < 560;
  const H = narrow ? 220 : 260;
  const m = { l: 34, r: narrow ? 34 : 150, t: 10, b: 26 };
  const t0 = Date.parse(pts[0].date);
  const t1 = Date.parse(pts[pts.length - 1].date);
  const span = Math.max(1, t1 - t0);
  const ymax = niceMax(Math.max(...pts.map((p) => Math.max(p.swig || 0, p.ipc || 0, p.check || 0, 1))));
  const x = (d) => m.l + ((Date.parse(d) - t0) / span) * (W - m.l - m.r);
  const y = (v) => m.t + (1 - v / ymax) * (H - m.t - m.b);
  const NS = 'http://www.w3.org/2000/svg';
  const s = (tag, attrs = {}) => {
    const e = doc.createElementNS(NS, tag);
    for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
    return e;
  };
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'img', 'aria-label': `Line chart: plugins with no IPC build, with an IPC build, and needing a check, ${pts[0].date} to ${pts[pts.length - 1].date}. The same numbers are in the table below.` });
  const grid = s('g', { class: 'grid' });
  const axis = s('g', { class: 'axis' });
  const ticks = 5;
  for (let i = 0; i <= ticks; i++) {
    const v = (ymax / ticks) * i;
    grid.append(s('line', { x1: m.l, x2: W - m.r, y1: y(v), y2: y(v) }));
    const t = s('text', { x: m.l - 6, y: y(v) + 4, 'text-anchor': 'end' });
    t.textContent = String(Math.round(v));
    axis.append(t);
  }
  const startYear = new Date(t0).getUTCFullYear();
  const endYear = new Date(t1).getUTCFullYear();
  let firstTick = true;
  for (let yr = startYear; yr <= endYear; yr++) {
    for (const mo of narrow ? [0, 6] : [0, 3, 6, 9]) {
      const d = Date.UTC(yr, mo, 1);
      if (d < t0 || d > t1) continue;
      const iso = new Date(d).toISOString().slice(0, 10);
      const t = s('text', { x: x(iso), y: H - 8, 'text-anchor': 'middle' });
      const mon = new Date(d).toLocaleString('en', { month: 'short', timeZone: 'UTC' });
      t.textContent = mo === 0 ? String(yr) : firstTick ? `${mon} ${yr}` : mon;
      firstTick = false;
      axis.append(t);
    }
  }
  svg.append(grid, axis);
  const last = pts[pts.length - 1];
  const labelYs = [];
  for (const ser of SERIES) {
    const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p.date).toFixed(1)},${y(p[ser.key] || 0).toFixed(1)}`).join(' ');
    const path = s('path', { d, fill: 'none', stroke: ser.color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round' });
    if (ser.dash) path.setAttribute('stroke-dasharray', ser.dash);
    svg.append(path);
    let ly = y(last[ser.key] || 0) + 4;
    for (const prev of labelYs) if (Math.abs(prev - ly) < 14) ly = prev + 14;
    labelYs.push(ly);
    const lbl = s('text', { x: W - m.r + 8, y: ly, class: 'lbl' });
    lbl.textContent = narrow ? String(last[ser.key] || 0) : `${ser.label} ${last[ser.key] || 0}`;
    svg.append(lbl);
  }
  const cross = s('line', { y1: m.t, y2: H - m.b, stroke: 'var(--muted)', 'stroke-width': 1, visibility: 'hidden' });
  svg.append(cross);
  const hit = s('rect', { x: m.l, y: m.t, width: W - m.l - m.r, height: H - m.t - m.b, fill: 'transparent' });
  svg.append(hit);
  box.append(svg);
  const tip = h(doc, 'div', { class: 'tooltip', hidden: true });
  box.append(tip);
  const showAt = (clientX) => {
    const rect = svg.getBoundingClientRect();
    if (!rect.width) return;
    const vx = ((clientX - rect.left) / rect.width) * W;
    let best = pts[0];
    for (const p of pts) if (Math.abs(x(p.date) - vx) < Math.abs(x(best.date) - vx)) best = p;
    cross.setAttribute('x1', x(best.date));
    cross.setAttribute('x2', x(best.date));
    cross.setAttribute('visibility', 'visible');
    tip.textContent = '';
    tip.append(h(doc, 'div', { class: 'd' }, `${best.date}${best.source === 'backfill' ? ' (weekly snapshot)' : ''}`));
    for (const ser of SERIES) tip.append(h(doc, 'div', { class: 'row' }, h(doc, 'span', {}, ser.label), h(doc, 'strong', {}, String(best[ser.key] ?? 0))));
    tip.append(h(doc, 'div', { class: 'row' }, h(doc, 'span', {}, 'Plugins in index'), h(doc, 'strong', {}, String(best.plugins ?? 0))));
    tip.hidden = false;
    const px = (x(best.date) / W) * rect.width;
    tip.style.left = `${Math.min(Math.max(0, px + 12), rect.width - 190)}px`;
    tip.style.top = '8px';
  };
  hit.addEventListener('mousemove', (e) => showAt(e.clientX));
  hit.addEventListener('touchstart', (e) => e.touches[0] && showAt(e.touches[0].clientX), { passive: true });
  hit.addEventListener('mouseleave', () => {
    tip.hidden = true;
    cross.setAttribute('visibility', 'hidden');
  });

  table.append(h(doc, 'thead', {}, h(doc, 'tr', {}, ['Date', 'Source', 'Plugins', 'No IPC build', 'IPC build in index', 'Check'].map((t) => h(doc, 'th', { scope: 'col' }, t)))));
  const tb = h(doc, 'tbody');
  for (const p of [...pts].reverse()) {
    tb.append(h(doc, 'tr', {}, h(doc, 'td', {}, p.date), h(doc, 'td', {}, p.source === 'backfill' ? 'weekly snapshot' : 'nightly'), h(doc, 'td', { class: 'num' }, String(p.plugins)), h(doc, 'td', { class: 'num' }, String(p.swig)), h(doc, 'td', { class: 'num' }, String(p.ipc)), h(doc, 'td', { class: 'num' }, String(p.check))));
  }
  table.append(tb);
}

// ------------------------------------------------------------------ board

function readFilters(doc) {
  return {
    q: doc.getElementById('f-q').value,
    status: doc.getElementById('f-status').value,
    category: doc.getElementById('f-category').value,
    host: doc.getElementById('f-host').value,
    hasAlt: doc.getElementById('f-alt').checked,
    hasIssue: doc.getElementById('f-issue').checked,
    archived: doc.getElementById('f-archived').checked,
  };
}

function setupBoard(doc, state) {
  const ids = ['f-q', 'f-status', 'f-category', 'f-host', 'f-alt', 'f-issue', 'f-archived'];
  for (const id of ids) doc.getElementById(id).addEventListener(id === 'f-q' ? 'input' : 'change', () => renderBoard(doc, state));
  for (const th of doc.querySelectorAll('#board th[data-sort]')) {
    th.querySelector('button').addEventListener('click', () => {
      const key = th.dataset.sort;
      if (state.sort.key === key) state.sort.dir = -state.sort.dir;
      else state.sort = { key, dir: key === 'stars' || key === 'issues' || key === 'pushed' ? -1 : 1 };
      renderBoard(doc, state);
    });
  }
  const gh = state.data.github || {};
  const note = doc.getElementById('gh-note');
  note.textContent = gh.complete
    ? `GitHub numbers fetched ${fmtDate(gh.fetched_at)}. Plugins hosted elsewhere have no star or issue data.`
    : `GitHub numbers were not fully refreshed in the last run${gh.fetched_at ? ` (last GitHub fetch attempt ${fmtDate(gh.fetched_at)})` : ''}; some may be older. Plugins hosted elsewhere have no star or issue data.`;
  renderBoard(doc, state);
}

export function renderBoard(doc, state) {
  const rows = sortRows(filterRows(state.data.plugins, readFilters(doc), state.alternatives), state.sort.key, state.sort.dir);
  for (const th of doc.querySelectorAll('#board th[data-sort]')) {
    th.removeAttribute('aria-sort');
    if (th.dataset.sort === state.sort.key) th.setAttribute('aria-sort', state.sort.dir > 0 ? 'ascending' : 'descending');
  }
  doc.getElementById('f-count').textContent = `Showing ${rows.length} of ${state.data.plugins.length} plugins`;
  const tbody = doc.querySelector('#board tbody');
  tbody.textContent = '';
  if (!rows.length) {
    tbody.append(h(doc, 'tr', {}, h(doc, 'td', { colspan: 8 }, 'No plugins match these filters.')));
    return;
  }
  for (const r of rows) {
    const alts = altsFor(state.alternatives, r.identifier);
    const issues = r.github?.issues || [];
    const open = state.open.has(r.identifier);
    const detailId = `d-${r.identifier.replace(/[^A-Za-z0-9_-]/g, '_')}`;
    const latest = r.latest;
    const rt = latest ? (latest.runtime === null ? 'no runtime (= SWIG)' : `runtime ${latest.runtime}`) : 'no versions';
    const toggle = h(doc, 'button', { class: 'expander', type: 'button', 'aria-expanded': open ? 'true' : 'false', 'aria-controls': detailId }, open ? 'Hide' : 'Details');
    toggle.addEventListener('click', () => {
      if (state.open.has(r.identifier)) state.open.delete(r.identifier);
      else state.open.add(r.identifier);
      renderBoard(doc, state);
    });
    const gh = r.github;
    tbody.append(
      h(doc, 'tr', {},
        h(doc, 'td', {},
          ext(doc, 'div', { class: 'pname' }, r.repo ? link(doc, r.repo.url, r.name) : r.name),
          ext(doc, 'div', { class: 'pid' }, r.identifier),
          r.description ? ext(doc, 'div', { class: 'pdesc' }, r.description) : null),
        h(doc, 'td', {}, rowStatusChip(doc, r), nonIpcVersionsHint(r) ? h(doc, 'div', { class: 'small swig-hint' }, nonIpcVersionsHint(r)) : null, r.category === 'fab' ? h(doc, 'div', { class: 'small' }, 'fabrication') : null),
        h(doc, 'td', {}, latest ? h(doc, 'div', {}, latest.version) : null, h(doc, 'div', { class: 'small' }, rt)),
        h(doc, 'td', { class: 'num' }, gh && Number.isFinite(gh.stars) ? String(gh.stars) : h(doc, 'span', { class: 'small' }, r.repo?.host === 'github' ? (gh?.not_found ? 'not found' : 'n/a') : '—')),
        h(doc, 'td', { class: 'nowrap' }, gh?.pushed_at ? fmtDate(gh.pushed_at) : '—', gh?.archived ? h(doc, 'div', {}, chip(doc, 'check', 'archived')) : null),
        h(doc, 'td', {}, issues.length ? issues.slice(0, 2).map((i) => h(doc, 'div', { class: 'small', title: i.title }, link(doc, i.url, `${i.is_pr ? 'PR' : 'Issue'} #${i.number}`), ' ', ext(doc, 'span', {}, i.title.length > 60 ? `${i.title.slice(0, 57)}...` : i.title))) : '—', issues.length > 2 ? h(doc, 'div', { class: 'small' }, `+${issues.length - 2} more`) : null),
        h(doc, 'td', {}, alts.length ? alts.slice(0, 2).map((a) => h(doc, 'div', { class: 'small' }, ext(doc, 'span', {}, link(doc, a.url, a.name)), ` (${a.kind})`)) : '—', alts.length > 2 ? h(doc, 'div', { class: 'small' }, `+${alts.length - 2} more`) : null),
        h(doc, 'td', {}, toggle),
      ),
    );
    if (open) tbody.append(h(doc, 'tr', { class: 'detail', id: detailId }, h(doc, 'td', { colspan: 8 }, detailBlock(doc, state, r))));
  }
}

function altItem(doc, state, a) {
  const live = a.identifier ? state.byId.get(a.identifier) : null;
  return h(doc, 'li', {},
    ext(doc, 'span', {}, link(doc, a.url, a.name)),
    ` `,
    h(doc, 'span', { class: 'meta' }, `${a.kind}, covers ${a.covers}, checked ${a.checked}`),
    a.identifier ? h(doc, 'div', {}, 'Its own index status now: ', live ? rowStatusChip(doc, live) : chip(doc, 'check', 'not in index')) : null,
    a.note ? ext(doc, 'div', { class: 'small' }, a.note) : null,
    h(doc, 'div', { class: 'meta' }, 'Source: ', ext(doc, 'span', {}, link(doc, a.source, safeUrl(a.source) ? new URL(a.source).hostname : 'link'))),
  );
}

function detailBlock(doc, state, r) {
  const flags = r.flags || [];
  const alts = altsFor(state.alternatives, r.identifier);
  const issues = r.github?.issues || [];
  const vt = h(doc, 'table', { class: 'versions' },
    h(doc, 'thead', {}, h(doc, 'tr', {}, ['Version', 'Runtime', 'KiCad min', 'KiCad max', 'Status', 'Systems'].map((t) => h(doc, 'th', { scope: 'col' }, t)))),
    h(doc, 'tbody', {}, (r.versions || []).slice(0, 12).map((v) => h(doc, 'tr', {},
      h(doc, 'td', {}, v.version), h(doc, 'td', {}, v.runtime === null ? '(none) = swig' : v.runtime), h(doc, 'td', {}, v.kicad_version ?? ''), h(doc, 'td', {}, v.kicad_version_max ?? ''), h(doc, 'td', {}, v.status ?? ''), h(doc, 'td', {}, (v.platforms || ['all']).join(', '))))));
  const seen = r.first_seen?.latest;
  return h(doc, 'div', { class: 'detail-grid' },
    h(doc, 'div', {},
      h(doc, 'h4', {}, 'Why this status'),
      h(doc, 'p', { class: 'small' }, statusExplain(r)),
      flags.length ? h(doc, 'ul', { class: 'flags' }, flags.map((f) => h(doc, 'li', {}, f === 'ipc-platforms-limited' && r.ipc_version?.platforms ? `${FLAG_TEXT[f]} (${r.ipc_version.platforms.join(', ')})` : FLAG_TEXT[f] || f))) : null,
      seen ? h(doc, 'p', { class: 'small' }, `Newest version in the index ${seen.on_or_before ? 'on or before' : 'since'} ${seen.date}.`) : null,
      r.repo ? h(doc, 'p', { class: 'small' }, 'Repository: ', ext(doc, 'span', {}, link(doc, r.repo.url, r.repo.url.replace(/^https:\/\//, '')))) : h(doc, 'p', { class: 'small' }, 'No repository link in the index.'),
      r.author ? h(doc, 'p', { class: 'small' }, 'Author (per index): ', ext(doc, 'span', {}, r.author), r.license ? '; license ' : null, r.license ? ext(doc, 'span', {}, r.license) : null) : null,
    ),
    h(doc, 'div', {}, h(doc, 'h4', {}, 'Versions in the index (newest first)'), vt, (r.versions || []).length > 12 ? h(doc, 'p', { class: 'small' }, `${r.versions.length - 12} older versions not shown.`) : null),
    h(doc, 'div', {},
      h(doc, 'h4', {}, 'Open issues and PRs mentioning IPC, SWIG or KiCad 11'),
      issues.length ? h(doc, 'ul', {}, issues.map((i) => h(doc, 'li', { class: 'small' }, link(doc, i.url, `${i.is_pr ? 'PR' : 'Issue'} #${i.number}`), ' ', ext(doc, 'span', {}, i.title)))) : h(doc, 'p', { class: 'small' }, r.repo?.host === 'github' ? 'None found by title search.' : 'Not searched (not on GitHub).'),
      h(doc, 'h4', { style: 'margin-top:10px' }, 'Known alternatives'),
      alts.length ? h(doc, 'ul', { class: 'altlist' }, alts.map((a) => altItem(doc, state, a))) : h(doc, 'p', { class: 'small' }, 'None listed yet. Know one? Add it to alternatives.yaml with a pull request.'),
      STATUS[r.status]?.atRisk ? h(doc, 'p', { class: 'small' }, 'Porting help for authors: ', link(doc, 'https://dev-docs.kicad.org/en/apis-and-binding/ipc-api/for-addon-developers/', 'IPC API guide'), ' (KiCad docs) and ', link(doc, 'https://github.com/N-Combinator/swig2ipc', 'swig2ipc'), ' (a new, small third-party tool that we have not reviewed).') : null,
    ),
  );
}

// ------------------------------------------------------------------ check mine

/** The KiCad version (and system) the check uses, shown next to the paste box. */
function renderPasteKver(doc) {
  const el = doc.getElementById('paste-kver');
  if (!el) return;
  const osSel = doc.getElementById('os');
  const v = doc.getElementById('kver').value;
  const osLabel = osSel.value ? osSel.options[osSel.selectedIndex]?.textContent : null;
  el.textContent = '';
  el.append(
    'Checked for ',
    h(doc, 'strong', {}, `KiCad ${v}`),
    osLabel ? ` on ${osLabel}` : ' on any system',
    ' (change it in step 1). installed_packages.json and a paste cannot show which KiCad you run, so the file is always checked for this version. If a pasted path or listing header names another KiCad version folder, such as kicad/9.0, rows from it are checked for that version, and a notice says so.',
  );
}

function renderPaths(doc, state) {
  renderPasteKver(doc);
  const os = doc.getElementById('os').value;
  const v = doc.getElementById('kver').value;
  const box = doc.getElementById('paths');
  box.textContent = '';
  const list = os ? [os] : Object.keys(PATHS);
  for (const key of list) {
    const p = PATHS[key];
    box.append(
      h(doc, 'h3', {}, p.label),
      h(doc, 'div', { class: 'small' }, 'installed_packages.json:'),
      h(doc, 'div', { class: 'pathbox' }, p.settings(v)),
      h(doc, 'div', { class: 'small' }, 'PCM plugin folders (one per plugin, named after its identifier with dots as underscores):'),
      h(doc, 'div', { class: 'pathbox' }, p.plugins(v)),
    );
    if (os) box.append(h(doc, 'p', { class: 'small' }, p.howto));
  }
}

function setupCheck(doc, win, state) {
  const osSel = doc.getElementById('os');
  const vSel = doc.getElementById('kver');
  if (state.prefs.os && [...osSel.options].some((o) => o.value === state.prefs.os)) osSel.value = state.prefs.os;
  if (state.prefs.kicad && [...vSel.options].some((o) => o.value === state.prefs.kicad)) vSel.value = state.prefs.kicad;
  const paste = doc.getElementById('paste');
  // state.lastCheck is the text the results on screen describe (null when no results are on
  // screen), and state.stale is true while the "text changed, click Check" note is up. A
  // dropped or loaded file is copied into the box before it is checked, so the box is always
  // what a re-run reads: never the text of an earlier check.
  const onPref = () => {
    state.prefs = { os: osSel.value, kicad: vSel.value };
    writePrefs(win, state.prefs);
    renderPaths(doc, state);
    if (state.lastCheck === null && !state.stale) return; // nothing on screen to update
    if (paste.value.trim()) runCheck(doc, state, paste.value);
    else showStale(doc, state);
  };
  osSel.addEventListener('change', onPref);
  vSel.addEventListener('change', onPref);
  renderPaths(doc, state);

  // Typing, pasting or dropping text into the box takes down results for the old text at once,
  // so a result never sits under a box that holds something else.
  paste.addEventListener('input', () => {
    if (state.lastCheck !== null && paste.value !== state.lastCheck) showStale(doc, state);
  });
  const run = () => runCheck(doc, state, paste.value);
  // An error about a file or the sample: nothing on screen describes the box, so a later
  // version or system change must not re-check the box as if it were that file.
  const fail = (msg) => {
    state.lastCheck = null;
    state.stale = false;
    renderError(doc, msg);
  };
  doc.getElementById('run').addEventListener('click', run);
  doc.getElementById('clear').addEventListener('click', () => {
    paste.value = '';
    state.file = null;
    state.lastCheck = null;
    state.stale = false;
    doc.getElementById('results').textContent = '';
    doc.getElementById('file').value = '';
  });
  doc.getElementById('sample').addEventListener('click', async () => {
    try {
      const res = await state.fetchFn('samples/installed_packages.sample.json', { cache: 'no-cache' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      paste.value = await res.text();
      state.file = null;
      run();
    } catch (e) {
      fail(`Could not load the sample (${e.message}).`);
    }
  });
  const readFile = (file) => {
    if (!file) return;
    if (file.size > 5 * 1024 * 1024) {
      fail(`That file is ${(file.size / 1048576).toFixed(1)} MB, which is far larger than an installed_packages.json. Nothing was checked.`);
      return;
    }
    const reader = new win.FileReader();
    reader.onload = () => {
      paste.value = String(reader.result || '');
      // Browsers usually give only the file name (webkitRelativePath is empty unless a folder
      // was picked, which this page does not offer).
      state.file = { text: paste.value, path: String(file.webkitRelativePath || file.name || '') };
      run();
    };
    reader.onerror = () => fail('Could not read that file. Nothing was checked.');
    reader.readAsText(file);
  };
  doc.getElementById('file').addEventListener('change', (e) => readFile(e.target.files && e.target.files[0]));
  const drop = doc.getElementById('drop');
  drop.addEventListener('dragover', (e) => {
    e.preventDefault();
    drop.classList.add('over');
  });
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', (e) => {
    e.preventDefault();
    drop.classList.remove('over');
    const files = e.dataTransfer && e.dataTransfer.files;
    if (files && files.length > 1) {
      fail(`You dropped ${files.length} files. Drop only installed_packages.json. Nothing was checked.`);
      return;
    }
    readFile(files && files[0]);
  });
}

function renderError(doc, msg, report = null) {
  const out = doc.getElementById('results');
  out.textContent = '';
  const box = h(doc, 'div', { class: 'error-box', role: 'alert' }, msg);
  out.append(box);
  // A refused check has a Copy as text button too, so a forum helper copies the refusal
  // itself, never an earlier result.
  if (report) out.append(h(doc, 'div', { class: 'row-actions' }, copyButton(doc, out, report)));
}

/** A "Copy as text" button for `report`; without clipboard access it shows the text in `host`. */
function copyButton(doc, host, report) {
  const btn = h(doc, 'button', { class: 'btn small', type: 'button' }, 'Copy as text');
  btn.addEventListener('click', async () => {
    try {
      await doc.defaultView.navigator.clipboard.writeText(report);
      btn.textContent = 'Copied';
    } catch {
      const ta = h(doc, 'textarea', { readonly: true, 'aria-label': 'Report text' });
      ta.value = report;
      host.append(ta);
      ta.select();
      btn.textContent = 'Select the text below and copy it';
    }
  });
  return btn;
}

/** Take down results that describe text no longer in the box. The box itself is never touched. */
function showStale(doc, state) {
  state.lastCheck = null;
  if (state.stale) return;
  state.stale = true;
  const out = doc.getElementById('results');
  out.textContent = '';
  out.append(h(doc, 'div', { class: 'notice-box', id: 'stale', role: 'status' },
    'The text in step 2 changed after the last check, so the results for the earlier text were taken down. Click Check to check what is in the box now.'));
}

/**
 * Find an installed entry in the index by exact identifier. Folder-only entries get their
 * identifier from the folder name with "_" turned into ".", so also try the folder key.
 */
function findInIndex(state, entry) {
  const exact = state.lookup.byId.get(entry.identifier);
  if (exact) return { kind: exact.kind, row: exact.row };
  if (entry.folder_only) {
    const byFolder = state.lookup.byFolder.get(folderKey(entry.identifier));
    if (byFolder) return { kind: byFolder.kind, row: byFolder.row, note: `Matched by folder name to ${byFolder.row.identifier}.` };
  }
  return null;
}

/**
 * The alternatives for a plugin, each with the alternative's own live index status
 * (for an IPC plugin in the index), so the copied text keeps the same caveats as the page.
 */
function altsWithStatus(state, id) {
  return altsFor(state.alternatives, id).map((a) => {
    if (!a || !a.identifier) return a;
    const live = state.byId.get(a.identifier);
    return { ...a, index_status: live ? live.status : 'not-in-index', index_limit: live ? ipcLimitText(live) : null };
  });
}

/**
 * Build the user's rows from whatever they gave. Exported for tests.
 * `os` is the chosen system ('windows' | 'macos' | 'linux' | null) and `kicad` the KiCad
 * version the user runs now ("10.0", "9.0", "10.99"; null if unknown).
 */
export function computeCheck(state, text, os, kicad = null) {
  if (!state.data) return { error: 'The plugin data did not load, so nothing can be checked.' };
  const items = [];
  const nonPlugins = [];
  const problems = [];
  if (!String(text || '').trim()) return { error: 'Nothing to check yet. Drop your installed_packages.json, paste it, or paste plugin identifiers.' };
  // installed_packages.json on its own, or inside one code fence. A paste that mixes the file
  // with any other text (a line such as "Here is my file:", plugin names, paths, versions) is
  // refused as a whole: nothing in it is checked, so text next to the file can never sit beside
  // a calm result. A partial copy of the file is refused too, never read as a list of names.
  const found = findInstalledJson(text);
  if (found.kind === 'mixed') return { error: found.error, mixed: true };
  if (found.kind === 'broken') return { error: found.error };
  if (found.kind === 'json') {
    const parsed = parseInstalledPackages(found.text);
    if (!parsed.ok) return { error: parsed.error };
    const fileItem = (p, row, extraNotes = []) => {
      const v = userVerdict({ entry: p, row, source: 'file', how: 'identifier', os, kicad });
      v.notes.push(...extraNotes);
      const id = row?.identifier || p.identifier;
      return { identifier: id, name: row?.name || p.name, installed: p.installed_version?.version || p.current_version || null, installedRuntime: p.installed_runtime, ...v, alternatives: altsWithStatus(state, id), porting: (row?.github?.issues || []).slice(0, 3) };
    };
    for (const p of parsed.plugins) {
      // The file says plugin: only a plugin row in the index can describe it.
      const hit = findInIndex(state, p);
      const plugin = hit && hit.kind === 'plugin' ? hit : null;
      items.push(fileItem(p, plugin?.row || null, plugin?.note ? [plugin.note] : []));
    }
    // Entries with no usable type. KiCad saves folders it found without metadata with type
    // "invalid", so look the identifier up before deciding; never drop them.
    for (const u of parsed.untyped) {
      const hit = findInIndex(state, u);
      const typeNote = `The file gives this package type ${JSON.stringify(u.type)}${u.folder_only ? ', which is how KiCad saves folders it found without metadata' : ''}.`;
      if (hit && hit.kind === 'plugin') {
        items.push(fileItem(u, hit.row, [`${typeNote} The official index lists it as a plugin.`, ...(hit.note ? [hit.note] : [])]));
      } else if (hit && hit.kind === 'other') {
        nonPlugins.push({ identifier: hit.row.identifier, name: hit.row.name, type: hit.row.type });
      } else {
        const reason = u.folder_only
          ? 'KiCad found a folder for this package but has no metadata or type for it, and the identifier is not in the official index. If it is a plugin, check it with its author.'
          : `Unrecognised package type ${JSON.stringify(u.type)}, and the identifier is not in the official index. We could not check this entry.`;
        items.push({ identifier: u.identifier, name: u.name, input: u.identifier, installed: null, category: 'check', reason, notes: u.duplicates ? [`Listed ${u.duplicates + 1} times in the file.`] : [], status: 'unreadable', folderOnly: !!u.folder_only, alternatives: [] });
      }
    }
    for (const n of parsed.nonPlugins) nonPlugins.push(n);
    for (const pr of parsed.problems) {
      items.push({ identifier: pr.identifier || '', name: pr.identifier || `Entry ${pr.index + 1}`, input: pr.identifier || `entry ${pr.index + 1}`, installed: null, category: 'check', reason: `${pr.reason} We could not check this entry.`, notes: [], status: 'unreadable', alternatives: [] });
    }
    return { items, nonPlugins, problems, skipped: [], mode: 'file' };
  }
  const { results: matches, skipped } = parsePastedList(text, state.lookup);
  const lines = pastedLines(text);
  const kicadFor = pastedKicadVersions(lines, kicad);
  // A pasted row never gets a calm result in the first place: a paste cannot show which version
  // is installed, so a plugin with an IPC build in the index is "Check: IPC build in index,
  // confirm your installed version" (userVerdict). On top of that, on a line that matched a
  // package, cut what matched (the matched texts, and the identifiers and folder names of the
  // packages matched there) and the recognised listing columns. If any word or number is left,
  // whatever it says ("2.4.1.", "(legacy)", "v.2.4.1"), the row gets a note quoting the text and
  // becomes a plain Check. Leftover text never makes a row look better.
  const onLine = new Map();
  for (const m of matches) {
    if (!m.match) continue;
    const r = m.match.row;
    if (!onLine.has(m.n)) onLine.set(m.n, { inputs: [], names: [] });
    const o = onLine.get(m.n);
    o.inputs.push(m.input);
    o.names.push(r.identifier, folderKey(r.identifier));
  }
  const leftoverOf = new Map();
  const leftover = (n) => {
    if (!leftoverOf.has(n)) leftoverOf.set(n, pastedLineLeftover(lines[n - 1], onLine.get(n)?.inputs, onLine.get(n)?.names));
    return leftoverOf.get(n);
  };
  const caution = (it, m) => applyPastedLeftover(it, leftover(m.n), m.n);
  const seen = new Map();
  for (const m of matches) {
    if (m.match && m.match.kind === 'other') {
      nonPlugins.push({ identifier: m.match.row.identifier, name: m.match.row.name, type: m.match.row.type });
      continue;
    }
    if (m.match) {
      const id = m.match.row.identifier;
      const use = kicadFor.forMatch(m);
      if (seen.has(id)) {
        const first = seen.get(id);
        first.notes.push(`Also matched by "${m.input}".`);
        if (use.kicad !== first.kicadUsed) {
          first.notes.push(`Line ${m.n} lists it under ${use.kicad ? `KiCad ${use.kicad}` : 'no KiCad version'}, but this row was worked out for ${first.kicadUsed ? `KiCad ${first.kicadUsed}` : 'no KiCad version'}. Check which KiCad you run it in.`);
        }
        caution(first, m);
        continue;
      }
      const v = userVerdict({ entry: null, row: m.match.row, source: 'paste', how: m.how, os, kicad: use.kicad });
      const it = { identifier: id, name: m.match.row.name, installed: null, installedRuntime: null, ...v, input: m.input, alternatives: altsWithStatus(state, id), porting: (m.match.row.github?.issues || []).slice(0, 3), kicadUsed: use.kicad, kicadFrom: use.from };
      if (use.from === 'path' && use.kicad !== kicad) {
        it.notes.unshift(`Worked out for KiCad ${use.kicad}, the KiCad version folder named ${use.where}${kicad ? `, not the KiCad ${kicad} chosen in step 1` : ''}.`);
      }
      caution(it, m);
      seen.set(id, it);
      items.push(it);
    } else {
      const cands = m.candidates ? ` It matches more than one plugin: ${m.candidates.join(', ')}.` : '';
      // Never counted as a plugin: listed separately as a line we could not match.
      items.push({ identifier: '', name: m.input, input: m.input, installed: null, category: 'check', reason: `Not recognised as a plugin in the official index.${cands} Check the spelling, or search the board.`, notes: [], status: 'unrecognized', alternatives: [] });
    }
  }
  return { items, nonPlugins, problems: [], skipped, mode: 'paste', kicadInfo: kicadFor.info(items) };
}

/**
 * The KiCad version each pasted match is worked out for. A paste cannot show which KiCad the
 * user runs, but a pasted path or listing header may name a KiCad version folder
 * (~/.local/share/kicad/9.0/..., Directory: C:\...\KiCad\9.0\3rdparty\plugins). Then:
 *  - a match whose own text or line names one version folder uses it;
 *  - otherwise the nearest line above that names one version folder;
 *  - otherwise, when the whole paste names exactly one version folder, that one;
 *  - otherwise the KiCad version chosen in step 1 (`chosen`).
 * forMatch(m) returns { kicad, from: 'path' | 'choice', where }. info(items) returns
 * { chosen, mentioned, used, notice }: `notice` is the warning text when the paste names a
 * version folder other than the chosen one, or several version folders, else null.
 */
export function pastedKicadVersions(lines, chosen) {
  const perLine = lines.map((l) => kicadVersionFolders(l));
  const mentioned = [...new Set(perLine.flat())];
  const nearestAbove = [];
  let last = null;
  perLine.forEach((vs, i) => {
    nearestAbove[i] = last;
    if (vs.length === 1) last = { v: vs[0], n: i + 1 };
  });
  const firstLine = (v) => perLine.findIndex((vs) => vs.includes(v)) + 1;
  // A version folder that is the chosen version changes nothing, so it counts as the choice.
  const forMatch = (m) => {
    const r = pick(m);
    return r.kicad === chosen ? { kicad: chosen, from: 'choice', where: null } : r;
  };
  const pick = (m) => {
    const own = kicadVersionFolders(m.input || '');
    if (own.length === 1) return { kicad: own[0], from: 'path', where: `in the path you pasted on line ${m.n}` };
    const line = perLine[m.n - 1] || [];
    if (line.length === 1) return { kicad: line[0], from: 'path', where: `on line ${m.n}` };
    const above = nearestAbove[m.n - 1];
    if (line.length === 0 && above) return { kicad: above.v, from: 'path', where: `on line ${above.n}, above it in your paste` };
    if (line.length === 0 && mentioned.length === 1) return { kicad: mentioned[0], from: 'path', where: `on line ${firstLine(mentioned[0])} of your paste` };
    return { kicad: chosen, from: 'choice', where: null };
  };
  const info = (items) => {
    const used = [...new Set(items.filter((it) => !isUnmatchedItem(it) && it.kicadUsed !== undefined).map((it) => it.kicadUsed))];
    let notice = null;
    const list = (vs) => vs.map((v) => `KiCad ${v}`).join(' and ');
    if (mentioned.length > 1) {
      notice = `Your paste mentions more than one KiCad version folder (${list(mentioned)})${chosen ? `, and KiCad ${chosen} is chosen in step 1` : ''}. Each row was worked out for the version folder on its line, or the nearest one above it${chosen ? `; a row with neither was worked out for KiCad ${chosen}` : ''}. ${chosen ? `Each row worked out for a version other than KiCad ${chosen} has a note that says which` : "Each row's note says which version it used"}. Check that every row matches the KiCad you run that plugin in, or paste one KiCad version folder at a time.`;
    } else if (mentioned.length === 1 && chosen && mentioned[0] !== chosen) {
      notice = `Your paste mentions KiCad ${mentioned[0]} (in a folder path), but KiCad ${chosen} is chosen in step 1. The rows below were worked out for KiCad ${mentioned[0]}, the version in your paste, and each says so. If you run KiCad ${chosen} (Help > About KiCad), paste the plugins folder of KiCad ${chosen} instead; if you run KiCad ${mentioned[0]}, choose it in step 1.`;
    }
    return { chosen, mentioned, used, notice };
  };
  return { forMatch, info };
}

function runCheck(doc, state, text) {
  state.lastCheck = text;
  state.stale = false;
  const os = doc.getElementById('os').value || null;
  const osKey = os === 'flatpak' ? 'linux' : os;
  const kicad = doc.getElementById('kver').value || null;
  const res = computeCheck(state, text, osKey, kicad);
  const out = doc.getElementById('results');
  out.textContent = '';
  const asof = asOfDate(state.data);
  if (res.error) {
    renderError(doc, res.error, state.data ? `SWIG Cliff check (index as of ${asof})\n${res.error}` : null);
    return;
  }
  const summary = summarizeUser(res.items, asof, { kicad, skipped: res.skipped || [] });
  // Say which KiCad version the rows were worked out for. A paste cannot show which KiCad the
  // user runs, so warn when the paste names another KiCad version folder (or several).
  // installed_packages.json does not say either, and browsers usually give the page only the
  // file's name. If a browser does pass a path (webkitRelativePath) that names another KiCad
  // version folder, a notice says so. The file's rows stay worked out for the chosen version.
  const kinfo = res.kicadInfo || null;
  const finfo = res.mode === 'file' ? fileKicadInfo(state.file && state.file.text === text ? state.file.path : '', kicad) : null;
  if (res.mode === 'paste') summary.lines.unshift(checkedForText(kinfo, kicad));
  if (finfo) summary.lines.unshift(finfo.checked);
  // Old data is warned about at the top of the page and in the result (and its copied text).
  const stale = checkStale(doc, state);
  if (stale) summary.lines.unshift(stale);
  // The version-folder warning sits above the results on the page, and first in the copied text.
  const notice = kinfo?.notice || finfo?.notice || null;
  if (notice) out.append(h(doc, 'div', { class: 'notice-box', id: 'kicad-mismatch', role: 'alert' }, notice));
  const reportSummary = notice ? { ...summary, lines: [notice, ...summary.lines] } : summary;
  const card = h(doc, 'div', { class: 'card' });
  card.append(h(doc, 'p', { class: 'result-head' }, summary.headline));
  card.append(h(doc, 'ul', { class: 'result-lines' }, summary.lines.map((l) => h(doc, 'li', {}, l))));
  if (res.items.length && res.items.some((i) => i.category === 'update' || i.ipcConfirm || i.category === 'ipc-declared')) {
    card.append(h(doc, 'p', { class: 'small' }, 'IPC plugins only run when Preferences > Plugins > Enable KiCad API is on. KiCad 11 may change further before release.'));
  }
  const report = userReportText(res.items, reportSummary, asof, { skipped: res.skipped || [] });
  card.append(h(doc, 'div', { class: 'row-actions' }, copyButton(doc, card, report)));
  out.append(card);

  // Only rows tied to a plugin go in the table and the total. Lines or entries we could not
  // match are listed in their own block below, never dropped and never counted.
  const counted = res.items.filter((i) => !isUnmatchedItem(i));
  const unmatched = res.items.filter(isUnmatchedItem);
  if (counted.length) {
    const order = Object.keys(USER_CATEGORY);
    const sorted = [...counted].sort((a, b) => order.indexOf(a.category) - order.indexOf(b.category) || a.name.localeCompare(b.name));
    const table = h(doc, 'table', { class: 'board' },
      h(doc, 'thead', {}, h(doc, 'tr', {}, ['Plugin', res.mode === 'file' ? 'Installed' : 'You gave', 'Result', 'What we found'].map((t) => h(doc, 'th', { scope: 'col' }, t)))),
      h(doc, 'tbody', {}, sorted.map((it) => {
        const row = it.identifier ? state.byId.get(it.identifier) : null;
        return h(doc, 'tr', {},
          h(doc, 'td', {}, ext(doc, 'div', { class: 'pname' }, row?.repo ? link(doc, row.repo.url, it.name) : it.name), it.identifier ? ext(doc, 'div', { class: 'pid' }, it.identifier) : null),
          h(doc, 'td', {}, res.mode === 'file' ? [ext(doc, 'span', {}, it.installed || '?'), it.installedRuntime ? ` (${runtimeText(it.installedRuntime)})` : ''] : ext(doc, 'span', {}, it.input || '')),
          h(doc, 'td', {}, chip(doc, it.category, userCategoryLabel(it)), row ? h(doc, 'div', { class: 'small' }, 'Index: ', rowStatusText(row)) : null),
          h(doc, 'td', {},
            h(doc, 'div', {}, it.reason),
            it.notes?.length ? h(doc, 'ul', { class: 'notes' }, it.notes.map((n) => h(doc, 'li', {}, n))) : null,
            row?.github?.issues?.length ? h(doc, 'div', { class: 'small' }, 'Open issues or PRs whose title mentions IPC, SWIG or KiCad 11: ', ...row.github.issues.slice(0, 3).flatMap((i, k) => [k ? ', ' : '', link(doc, i.url, `${i.is_pr ? 'PR' : 'issue'} #${i.number}`)])) : null,
            it.alternatives?.length ? h(doc, 'div', {}, h(doc, 'div', { class: 'small' }, 'May replace it (check it covers your use):'), h(doc, 'ul', { class: 'altlist' }, it.alternatives.map((a) => altItem(doc, state, a)))) : null,
          ),
        );
      })));
    out.append(h(doc, 'div', { class: 'table-scroll' }, table));
  }
  if (unmatched.length) {
    const file = res.mode === 'file';
    out.append(h(doc, 'div', { class: 'card unmatched', id: 'unmatched' },
      h(doc, 'h3', {}, `${file ? 'Entries we could not read or match' : 'Lines we could not match'}: check these (${unmatched.length})`),
      h(doc, 'p', { class: 'small' }, file
        ? 'These entries in the file have no identifier, or have no plugin type and are not in the official index. They are not counted in the total above. If one of them is a plugin, check it with its author.'
        : 'Each pasted line, or part of a line (a comma-separated part, a path, or the words next to a path), that did not match exactly one plugin in the official index. None of them are counted in the total above. Check the spelling, or search the board.'),
      h(doc, 'ul', { class: 'unmatched-list' }, unmatched.map((it) => h(doc, 'li', {},
        chip(doc, 'check', 'Check'), ' ',
        ext(doc, 'code', {}, it.input || it.name || it.identifier || '?'),
        h(doc, 'div', { class: 'small' }, it.reason),
        it.notes?.length ? h(doc, 'ul', { class: 'notes' }, it.notes.map((n) => h(doc, 'li', {}, n))) : null)))));
  }
  if (res.skipped?.length) {
    // Open when a skipped line holds a path, a file or folder name, or a name from tree output.
    const n = res.skipped.length;
    out.append(h(doc, 'details', { class: 'more', id: 'skipped', open: skippedNeedsLook(res.skipped) },
      h(doc, 'summary', {}, `${n} pasted ${n === 1 ? 'line was' : 'lines were'} skipped as listing headers, footers or column rows, or files or folders inside another folder in tree output (not counted; check ${n === 1 ? 'it' : 'them'})`),
      h(doc, 'ul', {}, res.skipped.map((x) => h(doc, 'li', { class: 'small' }, ext(doc, 'code', {}, x.line), ` (${SKIP_TEXT[x.why] || x.why})`)))));
  }
  if (res.nonPlugins.length) {
    out.append(h(doc, 'details', { class: 'more' },
      h(doc, 'summary', {}, `${res.nonPlugins.length} non-plugin package${res.nonPlugins.length === 1 ? '' : 's'} (libraries, color themes) are not affected by the SWIG rule`),
      h(doc, 'ul', {}, res.nonPlugins.map((n) => h(doc, 'li', { class: 'small' }, ext(doc, 'span', {}, n.name), ' (', ext(doc, 'span', {}, n.identifier), `, ${n.type || 'unknown type'})`)))));
  }
}

/**
 * For installed_packages.json: { checked, notice }. `checked` is the "Checked for KiCad 10.0"
 * line. The file does not say which KiCad version it belongs to, so the rows are always worked
 * out for the version chosen in step 1. `path` is the file's path or name when the browser
 * gives one (usually only the name); when it names a KiCad version folder other than the
 * chosen one, `notice` says so.
 */
export function fileKicadInfo(path, chosen) {
  const named = path ? kicadVersionFolders(path) : [];
  const other = named.filter((v) => v !== chosen);
  const checked = chosen
    ? `Checked for KiCad ${chosen}, the version chosen in step 1. installed_packages.json does not say which KiCad version it belongs to (KiCad keeps one in each version's settings folder, such as kicad/${chosen}/), so if your file came from another version's folder, choose that version in step 1 and check again.`
    : 'Checked without a KiCad version. installed_packages.json does not say which KiCad version it belongs to, so choose the KiCad you run in step 1 and check again.';
  let notice = null;
  if (chosen && other.length) {
    notice = `The file you gave is in a KiCad ${other.join(' and ')} folder (${path}), but KiCad ${chosen} is chosen in step 1. The rows below were worked out for KiCad ${chosen}. If you run KiCad ${other[0]} (Help > About KiCad), choose it in step 1.`;
  }
  return { checked, notice, named };
}

/** "Checked for KiCad 10.0, the version chosen in step 1." for a paste, or the versions used. */
export function checkedForText(kinfo, chosen) {
  const used = (kinfo?.used || []).filter(Boolean);
  const other = used.filter((v) => v !== chosen);
  if (!other.length) return chosen ? `Checked for KiCad ${chosen}, the version chosen in step 1. A paste cannot show which KiCad you run.` : 'Checked without a KiCad version.';
  const kc = (vs) => vs.map((v) => `KiCad ${v}`).join(' and ');
  const folders = `the KiCad version folder${other.length > 1 ? 's' : ''} named in your paste`;
  if (other.length === used.length) {
    return `Checked for ${kc(other)}, from ${folders}${chosen ? ` (KiCad ${chosen} is chosen in step 1)` : ''}. Each row says which version it was worked out for.`;
  }
  return `Checked for ${kc(used)}: ${kc(other)} from ${folders}, and KiCad ${chosen}, chosen in step 1, for the other rows. Each row from a version folder says so.`;
}

function runtimeText(rt) {
  return { ipc: 'IPC', 'swig-declared': 'SWIG', 'swig-assumed': 'no runtime = SWIG', 'swig-unrecognized': 'unrecognised runtime = SWIG', unknown: 'runtime unknown' }[rt] || rt;
}
