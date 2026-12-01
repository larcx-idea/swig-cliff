// SWIG Cliff core logic. Shared by the web page (browser) and the data scripts (Node 22).
// No DOM access and no network access in this file.
//
// The rules below follow KiCad's own source (kicad/pcm/pcm.cpp on master, 2026-11):
//  - a plugin version whose "runtime" is absent or "swig" uses the SWIG runtime
//    (PCM v1 schema: "Assumed to be swig if absent");
//  - on master (KiCad 11), PreparePackage() marks every SWIG-runtime plugin version
//    incompatible, and also any version whose kicad_version is above, or whose
//    kicad_version_max is below, the running KiCad version.
// We only report what authors declared in the index. Nothing here tests a plugin.

export const TARGET_LABEL = '11.0';
export const TARGET = [11, 0, 0];
export const OFFICIAL_REPOSITORY_URL = 'https://repository.kicad.org/repository.json';
// KiCad stores repository ids as the first 16 hex chars of sha256(repository URL).
export const OFFICIAL_REPOSITORY_ID = '46f88614eade3439';
export const OFFICIAL_REPOSITORY_NAME = 'KiCad official repository';
export const ALL_PLATFORMS = ['linux', 'macos', 'windows'];

// Pattern from the PCM v1 schema for kicad_version / kicad_version_max.
const KICAD_VERSION_RE = /^\d{1,2}(\.\d{1,2}(\.\d{1,2})?)?$/;

export const STATUS = {
  ipc: {
    label: 'IPC build in index',
    short: 'IPC build in index',
    atRisk: false,
    explain: 'At least one version in the official index declares runtime "ipc" and a KiCad version range that includes 11.0. This is what the author declared, not a test.',
  },
  swig: {
    label: 'No IPC build in index',
    short: 'No IPC build',
    atRisk: true,
    explain: 'No version in the official index declares runtime "ipc". KiCad treats a missing runtime as SWIG, and KiCad 11 marks SWIG plugins incompatible.',
    // Shown instead of `explain` when the index lists no versions at all (often a delisted plugin).
    explainNoVersions:
      'The official index lists no versions for this package (it may have been delisted), so KiCad 11 has no IPC build to install or update to. An installed copy keeps whatever runtime it had, which for an older plugin is SWIG.',
  },
  'ipc-check': {
    label: 'Check: IPC build range',
    short: 'Check',
    atRisk: true,
    explain: 'An IPC build is declared, but its declared KiCad version range or status means KiCad 11.0 may not offer it. Check with the author.',
  },
  unknown: {
    label: 'Unknown: check',
    short: 'Check',
    atRisk: true,
    explain: 'A version in the index declares a runtime value KiCad does not recognise, so we cannot tell what the author meant. Check with the author.',
  },
};

export const STATUS_ORDER = ['swig', 'unknown', 'ipc-check', 'ipc'];

export const FLAG_TEXT = {
  'no-versions': 'The index lists no versions for this package (it may have been delisted). There is no IPC build to install or update to.',
  'runtime-unrecognized': 'A version declares a runtime value KiCad does not recognise.',
  'package-level-runtime-ignored':
    'The package sets "runtime" at package level. KiCad reads runtime per version, so versions without it count as SWIG.',
  'latest-runtime-absent': 'The newest version declares no runtime. The PCM schema says a missing runtime means SWIG.',
  'latest-declares-swig': 'The newest version declares runtime "swig".',
  'ipc-not-stable': 'The IPC build is marked testing or development.',
  'ipc-platforms-limited': 'The IPC build is declared only for some operating systems.',
  'newest-version-not-ipc': 'The newest version is not an IPC build. KiCad 11 would offer the newest compatible version instead.',
  'ipc-range-excludes-11': 'The IPC build declares a KiCad version range that does not include 11.0.',
  'ipc-deprecated-only': 'The only IPC builds that fit 11.0 are marked deprecated.',
  'version-string-invalid': 'A KiCad version string does not match the PCM schema, so the range cannot be read.',
};

// ---------------------------------------------------------------- versions

function atoi(s) {
  const m = /^\s*([+-]?\d+)/.exec(String(s ?? ''));
  return m ? parseInt(m[1], 10) : 0;
}

/** KiCad's parse_version_tuple(): major always parsed, missing minor/patch take `deflt`. */
export function kicadVersionTuple(str, deflt) {
  const tokens = String(str ?? '').split('.');
  return [atoi(tokens[0]), tokens.length > 1 ? atoi(tokens[1]) : deflt, tokens.length > 2 ? atoi(tokens[2]) : deflt];
}

export function cmpTuple(a, b) {
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}

/** Package version sort key, as in PreparePackage(): (epoch, major, minor, patch). */
export function packageVersionKey(v) {
  const t = String(v?.version ?? '').split('.');
  const epoch = Number.isInteger(v?.version_epoch) ? v.version_epoch : 0;
  return [epoch, atoi(t[0]), t.length > 1 ? atoi(t[1]) : 0, t.length > 2 ? atoi(t[2]) : 0];
}

export function sortVersionsDesc(versions) {
  return versions
    .map((v, i) => ({ v, i }))
    .sort((a, b) => cmpTuple(packageVersionKey(b.v), packageVersionKey(a.v)) || a.i - b.i)
    .map((x) => x.v);
}

/** Runtime as declared and as KiCad would treat it. */
export function versionRuntime(v) {
  if (!v || typeof v !== 'object' || !Object.prototype.hasOwnProperty.call(v, 'runtime') || v.runtime === undefined) {
    return { declared: null, effective: 'swig', valid: true };
  }
  if (v.runtime === 'ipc') return { declared: 'ipc', effective: 'ipc', valid: true };
  if (v.runtime === 'swig') return { declared: 'swig', effective: 'swig', valid: true };
  return { declared: v.runtime === null ? 'null' : String(v.runtime), effective: null, valid: false };
}

/** Would KiCad 11.0 accept this version's declared range? */
export function rangeForTarget(v, target = TARGET) {
  const min = v?.kicad_version;
  const max = v?.kicad_version_max;
  const minValid = typeof min === 'string' && KICAD_VERSION_RE.test(min);
  const maxValid = max === undefined || max === null || (typeof max === 'string' && KICAD_VERSION_RE.test(max));
  if (!minValid || !maxValid) return { valid: false, ok: false };
  const minOk = cmpTuple(kicadVersionTuple(min, 0), target) <= 0;
  const maxOk = max === undefined || max === null || cmpTuple(kicadVersionTuple(max, 999), target) >= 0;
  return { valid: true, ok: minOk && maxOk, minOk, maxOk };
}

function platformsOf(v) {
  return Array.isArray(v?.platforms) ? v.platforms.filter((p) => typeof p === 'string') : [];
}

export function summarizeVersion(v) {
  if (!v) return null;
  const rt = versionRuntime(v);
  const out = {
    version: String(v.version ?? ''),
    runtime: rt.declared, // as declared: "ipc", "swig", null (absent) or the odd value
    kicad_version: v.kicad_version ?? null,
    kicad_version_max: v.kicad_version_max ?? null,
    status: v.status ?? null,
  };
  const p = platformsOf(v);
  if (p.length) out.platforms = p;
  if (Number.isInteger(v.version_epoch)) out.version_epoch = v.version_epoch;
  return out;
}

// ---------------------------------------------------------------- packages

export function isPluginPackage(pkg) {
  return !!pkg && (pkg.type === 'plugin' || pkg.type === 'fab');
}

/**
 * Classify one index package for KiCad 11.0, using only declared metadata.
 * Returns { status, flags, latest, ipc_version, versions }.
 */
export function classifyPackage(pkg, target = TARGET) {
  const flags = [];
  if (pkg && Object.prototype.hasOwnProperty.call(pkg, 'runtime')) flags.push('package-level-runtime-ignored');
  const raw = Array.isArray(pkg?.versions) ? pkg.versions.filter((v) => v && typeof v === 'object') : [];
  if (raw.length === 0) {
    // Nothing in the index declares an IPC build, so there is nothing for KiCad 11 to
    // install or update to. This is "no IPC build", not "we cannot tell".
    flags.push('no-versions');
    return { status: 'swig', flags, latest: null, ipc_version: null, versions: [] };
  }
  const sorted = sortVersionsDesc(raw);
  const info = sorted.map((v) => ({ v, rt: versionRuntime(v), range: rangeForTarget(v, target) }));
  if (info.some((x) => !x.rt.valid)) flags.push('runtime-unrecognized');
  if (info.some((x) => !x.range.valid)) flags.push('version-string-invalid');

  const ipc = info.filter((x) => x.rt.effective === 'ipc');
  const ipcFit = ipc.filter((x) => x.range.valid && x.range.ok);
  const ipcUsable = ipcFit.filter((x) => x.v.status !== 'deprecated');
  let status;
  let ipcVersion = null;
  if (ipcUsable.length) {
    status = 'ipc';
    const best = ipcUsable[0];
    ipcVersion = best.v;
    if (best.v.status === 'testing' || best.v.status === 'development') flags.push('ipc-not-stable');
    const p = platformsOf(best.v);
    if (p.length && !ALL_PLATFORMS.every((x) => p.includes(x))) flags.push('ipc-platforms-limited');
    if (info[0].rt.effective !== 'ipc') flags.push('newest-version-not-ipc');
  } else if (ipc.length) {
    status = 'ipc-check';
    ipcVersion = ipc[0].v;
    if (ipcFit.length) flags.push('ipc-deprecated-only');
    else flags.push('ipc-range-excludes-11');
  } else if (info.some((x) => !x.rt.valid)) {
    status = 'unknown';
  } else {
    status = 'swig';
    flags.push(info[0].rt.declared === 'swig' ? 'latest-declares-swig' : 'latest-runtime-absent');
  }
  return {
    status,
    flags,
    latest: summarizeVersion(sorted[0]),
    ipc_version: summarizeVersion(ipcVersion),
    versions: sorted.map(summarizeVersion),
  };
}

/** The "why this status" text for a board row. */
export function statusExplain(row) {
  const s = STATUS[row?.status];
  if (!s) return '';
  if (row.status === 'swig' && (row.flags || []).includes('no-versions')) return s.explainNoVersions;
  return s.explain;
}

// ---------------------------------------------------------------- repositories

const GITHUB_RESERVED = new Set([
  'sponsors', 'orgs', 'apps', 'marketplace', 'features', 'topics', 'collections', 'settings', 'about', 'login', 'site', 'explore',
]);

/** Parse a forge URL into { host, owner, name, url } or null. */
export function parseForgeUrl(u) {
  let url;
  try {
    url = new URL(String(u).trim());
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol)) return null;
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const parts = url.pathname.split('/').filter(Boolean);
  if (host === 'github.com' || host === 'raw.githubusercontent.com' || host === 'codeload.github.com') {
    if (parts.length < 2 || GITHUB_RESERVED.has(parts[0].toLowerCase())) return null;
    const owner = parts[0];
    const name = parts[1].replace(/\.git$/i, '');
    if (!/^[A-Za-z0-9-]+$/.test(owner) || !/^[A-Za-z0-9._-]+$/.test(name)) return null;
    return { host: 'github', owner, name, url: `https://github.com/${owner}/${name}` };
  }
  if (host === 'gitlab.com' || host === 'codeberg.org' || host === 'bitbucket.org') {
    const cut = parts.indexOf('-');
    const repoParts = (cut >= 0 ? parts.slice(0, cut) : parts).map((p) => p.replace(/\.git$/i, ''));
    if (repoParts.length < 2 || ['api', 'uploads', 'users', 'groups', 'explore', 'help'].includes(repoParts[0].toLowerCase())) return null;
    const hostName = host.split('.')[0];
    const path = host === 'gitlab.com' ? repoParts.join('/') : repoParts.slice(0, 2).join('/');
    return { host: hostName, owner: repoParts[0], name: path.split('/').slice(1).join('/'), url: `https://${host}/${path}` };
  }
  return null;
}

const REPO_KEY_RE = /repo|source|code|^git(hub|lab)?$|github|gitlab/i;

/**
 * Pick the most likely source repository for a package.
 * Order: a resource whose key names a repository, then the forge that hosts the
 * newest download, then any forge link in resources, then the first web link.
 */
export function findRepo(pkg) {
  const res = pkg?.resources && typeof pkg.resources === 'object' ? Object.entries(pkg.resources) : [];
  const keyed = [];
  const other = [];
  for (const [k, v] of res) {
    if (typeof v !== 'string') continue;
    const f = parseForgeUrl(v);
    if (f && REPO_KEY_RE.test(k)) keyed.push(f);
    else if (f) other.push(f);
  }
  const versions = Array.isArray(pkg?.versions) ? sortVersionsDesc(pkg.versions.filter((v) => v && typeof v === 'object')) : [];
  const dl = versions.map((v) => parseForgeUrl(v.download_url)).filter(Boolean);
  const pick = keyed[0] || dl[0] || other[0];
  if (pick) return pick;
  for (const [, v] of res) {
    if (typeof v !== 'string') continue;
    try {
      const url = new URL(v.trim());
      if (/^https?:$/.test(url.protocol)) return { host: 'other', owner: null, name: null, url: url.href };
    } catch {
      /* ignore */
    }
  }
  return null;
}

/** Build a board row from an index package (no GitHub data yet). */
export function boardRow(pkg, target = TARGET) {
  const c = classifyPackage(pkg, target);
  const row = {
    identifier: String(pkg.identifier),
    name: String(pkg.name ?? pkg.identifier),
    description: typeof pkg.description === 'string' ? pkg.description.split('\n')[0].slice(0, 200) : '',
    type: pkg.type,
    category: pkg.type === 'fab' || pkg.category === 'fab' ? 'fab' : 'general',
    author: pkg.author?.name ?? null,
    license: pkg.license ?? null,
    tags: Array.isArray(pkg.tags) ? pkg.tags.filter((t) => typeof t === 'string').slice(0, 12) : [],
    repo: findRepo(pkg),
    ...c,
  };
  return row;
}

export function countStatuses(rows) {
  const counts = { plugins: rows.length, ipc: 0, swig: 0, 'ipc-check': 0, unknown: 0 };
  for (const r of rows) counts[r.status] = (counts[r.status] ?? 0) + 1;
  return counts;
}

/** Turn a parsed packages index into board rows plus a light list of other packages. */
export function buildBoard(index, target = TARGET) {
  if (!index || !Array.isArray(index.packages)) throw new Error('Index has no "packages" array');
  const rows = [];
  const other = [];
  const seen = new Set();
  for (const pkg of index.packages) {
    if (!pkg || typeof pkg !== 'object' || typeof pkg.identifier !== 'string') continue;
    if (seen.has(pkg.identifier)) continue; // KiCad keeps one entry per identifier
    seen.add(pkg.identifier);
    if (isPluginPackage(pkg)) rows.push(boardRow(pkg, target));
    else other.push({ identifier: pkg.identifier, name: String(pkg.name ?? pkg.identifier), type: String(pkg.type ?? 'unknown') });
  }
  rows.sort((a, b) => a.identifier.localeCompare(b.identifier));
  other.sort((a, b) => a.identifier.localeCompare(b.identifier));
  return { rows, other, counts: countStatuses(rows) };
}

// ---------------------------------------------------------------- board ordering

export function defaultSort(a, b) {
  const ra = STATUS[a.status]?.atRisk ? 0 : 1;
  const rb = STATUS[b.status]?.atRisk ? 0 : 1;
  if (ra !== rb) return ra - rb;
  const sa = a.github?.stars;
  const sb = b.github?.stars;
  const na = Number.isFinite(sa) ? sa : -1;
  const nb = Number.isFinite(sb) ? sb : -1;
  if (na !== nb) return nb - na;
  return a.name.localeCompare(b.name, 'en', { sensitivity: 'base' });
}

// ---------------------------------------------------------------- board filtering and sorting

export const STATUS_FILTERS = {
  all: () => true,
  'at-risk': (r) => !!STATUS[r.status]?.atRisk,
  'no-ipc': (r) => r.status === 'swig',
  check: (r) => r.status === 'ipc-check' || r.status === 'unknown',
  ipc: (r) => r.status === 'ipc',
};

export function filterRows(rows, f = {}, alternatives = {}) {
  const words = cleanText(f.q || '').toLowerCase().split(/\s+/).filter(Boolean);
  const statusFn = STATUS_FILTERS[f.status || 'all'] || STATUS_FILTERS.all;
  return rows.filter((r) => {
    if (!statusFn(r)) return false;
    const host = r.repo?.host === 'github' || r.repo?.host === 'gitlab' ? r.repo.host : 'other';
    if (f.host && f.host !== 'all' && host !== f.host) return false;
    if (f.category && f.category !== 'all' && r.category !== f.category) return false;
    if (f.hasAlt && !altsFor(alternatives, r.identifier).length) return false;
    if (f.hasIssue && !(r.github?.issues || []).length) return false;
    if (f.archived && !r.github?.archived) return false;
    if (words.length) {
      const hay = cleanText([r.name, r.identifier, r.description, r.author, ...(r.tags || [])].join(' ')).toLowerCase();
      if (!words.every((w) => hay.includes(w))) return false;
    }
    return true;
  });
}

const SORTERS = {
  name: (a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' }),
  status: (a, b) => STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status),
  stars: (a, b) => (Number.isFinite(a.github?.stars) ? a.github.stars : -1) - (Number.isFinite(b.github?.stars) ? b.github.stars : -1),
  pushed: (a, b) => String(a.github?.pushed_at || '').localeCompare(String(b.github?.pushed_at || '')),
  seen: (a, b) => String(a.first_seen?.latest?.date || '').localeCompare(String(b.first_seen?.latest?.date || '')),
  issues: (a, b) => (a.github?.issues?.length || 0) - (b.github?.issues?.length || 0),
};

/** key: 'default' or a SORTERS key; dir: 1 ascending, -1 descending. Stable. */
export function sortRows(rows, key = 'default', dir = 1) {
  const list = rows.map((r, i) => ({ r, i }));
  if (key === 'default' || !SORTERS[key]) list.sort((a, b) => defaultSort(a.r, b.r) || a.i - b.i);
  else list.sort((a, b) => dir * SORTERS[key](a.r, b.r) || defaultSort(a.r, b.r) || a.i - b.i);
  return list.map((x) => x.r);
}

// ---------------------------------------------------------------- text normalisation

// Soft hyphen, zero-width and joiner characters, and bidi marks, embeddings, overrides and
// isolates (U+061C, U+200E-200F, U+202A-202E, U+2066-2069).
const INVISIBLE_RE = /[\u00AD\u061C\u180E\u200B-\u200F\u2028\u2029\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g;

export function cleanText(s) {
  return String(s ?? '').normalize('NFKC').replace(INVISIBLE_RE, '');
}

// Hyphen and dash variants (U+2010 hyphen to U+2015 horizontal bar, U+2212 minus) that word
// processors and forums put in place of "-". NFKC leaves them as they are.
const DASH_RE = /[‐-―−]/g;
/** cleanText() plus dash variants turned into "-": the text a paste is matched on. */
export function pasteText(s) {
  return cleanText(s).replace(DASH_RE, '-');
}

export function folderKey(identifier) {
  return String(identifier).replace(/\./g, '_');
}

// Plugin names in the index may hold a dash variant too ("kisi – SI/PI checks"), so both sides
// of a name match use pasteText().
function nameKey(s) {
  return pasteText(s).toLowerCase().replace(/\s+/g, ' ').trim();
}

// ---------------------------------------------------------------- matching user input

/** Build lookup maps over board rows and other (non-plugin) packages. */
export function buildLookup(rows, other = []) {
  const byId = new Map();
  const byFolder = new Map();
  const byLower = new Map();
  const byName = new Map();
  const add = (map, key, item) => {
    if (!map.has(key)) map.set(key, []);
    if (!map.get(key).includes(item)) map.get(key).push(item);
  };
  const all = [...rows.map((r) => ({ kind: 'plugin', row: r })), ...other.map((o) => ({ kind: 'other', row: o }))];
  for (const item of all) {
    const id = item.row.identifier;
    byId.set(id, item);
    byFolder.set(folderKey(id), item);
    add(byLower, id.toLowerCase(), item);
    add(byLower, folderKey(id).toLowerCase(), item);
    add(byName, nameKey(item.row.name), item);
  }
  return { byId, byFolder, byLower, byName };
}

/** Match one token. Returns { item, how } or { candidates, how: 'ambiguous' } or null. */
export function matchToken(token, lookup) {
  const t = token.trim();
  if (!t) return null;
  if (lookup.byId.has(t)) return { item: lookup.byId.get(t), how: 'identifier' };
  if (lookup.byFolder.has(t)) return { item: lookup.byFolder.get(t), how: 'folder' };
  const lower = lookup.byLower.get(t.toLowerCase());
  if (lower && lower.length === 1) return { item: lower[0], how: 'case' };
  if (lower && lower.length > 1) return { candidates: lower, how: 'ambiguous' };
  const byName = lookup.byName.get(nameKey(t));
  if (byName && byName.length === 1) return { item: byName[0], how: 'name' };
  if (byName && byName.length > 1) return { candidates: byName, how: 'ambiguous' };
  return null;
}

const QUOTE_CHAR_RE = /[`'"“”‘’]/;
const SLASH_CHAR_RE = /[\\/]/;
/** Cut characters matching `re` from both ends (or the end only). A loop, so it is linear:
 * a regex such as /x+$/ is quadratic on a long run of x that is not at the end. */
function cutEdges(s, re, endOnly = false) {
  let a = 0;
  let b = s.length;
  if (!endOnly) while (a < b && re.test(s[a])) a++;
  while (b > a && re.test(s[b - 1])) b--;
  return s.slice(a, b);
}

/**
 * List bullets, an empty Markdown task box ("[ ]"), quotes, a single pair of [brackets] (cmd
 * `dir /w`) and trailing slashes. A checked box ("[x]") is not cut: it could be a folder named x
 * in `dir /w` output, so it stays a word to check.
 */
function stripListMarks(s) {
  let t = s.trim();
  t = t.replace(/^(?:[-*•‣◦·]+|\d+[.)])\s+/, '');
  t = t.replace(/^\[ ?\]\s+/, '');
  t = cutEdges(t, QUOTE_CHAR_RE).trim();
  const br = /^\[([^[\]]+)\]$/.exec(t);
  if (br) t = br[1].trim();
  t = cutEdges(t, SLASH_CHAR_RE, true);
  return t.trim();
}

function stripDecorations(s) {
  let t = stripListMarks(s);
  // Keep the last part of a path ("C:\Users\Jo Smith\...\plugins\com_x", "./com_x"), but do
  // not cut a line of several words at a date such as 11/29/2026. A line that holds several
  // paths is split into one piece per path before it gets here (splitPaths), so the cut
  // only drops the folders above one entry.
  if (/[\\/]/.test(t) && (!/\s/.test(t) || /^(?:[A-Za-z]:[\\/]|[\\/~.])/.test(t))) t = t.split(/[\\/]/).pop();
  return t.trim();
}

// Where a new path starts inside a line: whitespace, an optional quote, then a path root
// (/x, ~/, ./, ../, C:\ or C:/, \\server). "a / b" is not a path start, because the slash
// is followed by a space. "C:\Users\Jo Smith\..." is one path: "Smith\..." has no root.
const PATH_ROOT = String.raw`(?:[A-Za-z]:[\\/]|\\\\(?=[^\s\\])|~[\\/]|\.{1,2}[\\/]|\/(?=[^\s/]))`;
const PATH_BREAK_RE = new RegExp(String.raw`\s+(?=['"“‘]?${PATH_ROOT})`, 'u');
// A path root at the start of one whitespace-separated word.
const PATH_START_RE = new RegExp(String.raw`^['"“‘(]?${PATH_ROOT}`, 'u');

const OPEN_QUOTES = `'"“‘`;
const CLOSE_QUOTES = `'"”’`;
/** Split between two quoted parts: "'/My Disk/a' 'plugins/b'" (a loop, so it is linear). */
function splitQuoted(piece) {
  const out = [];
  let start = 0;
  for (let i = 1; i < piece.length - 1; i++) {
    if (/\s/.test(piece[i]) && CLOSE_QUOTES.includes(piece[i - 1]) && OPEN_QUOTES.includes(piece[i + 1])) {
      out.push(piece.slice(start, i));
      start = i + 1;
    }
  }
  out.push(piece.slice(start));
  return out.map((s) => s.trim()).filter(Boolean);
}

/**
 * Split one pasted piece that holds paths into one piece per path: at tabs and runs of two
 * or more spaces (the columns of `ls`), at a space before a new path root (`echo ./*`,
 * `ls -d /home/.../plugins/*`, Finder folders dragged into a terminal, two C:\ paths), and
 * between two quoted parts. A piece without a slash or backslash is returned as it is.
 */
function splitPaths(piece) {
  if (!/[\\/]/.test(piece)) return [piece];
  const out = [];
  for (const col of piece.split(/\t|\s{2,}/)) for (const p of col.split(PATH_BREAK_RE)) for (const q of splitQuoted(p.trim())) out.push(q);
  return out.length ? out : [piece];
}

/**
 * "name  C:\...\name" (PowerShell `Select-Object Name, FullName`): a name followed by a path
 * that ends in that same name is one entry, not two.
 */
function mergeNamePaths(parts) {
  const out = [];
  for (const p of parts) {
    const prev = out[out.length - 1];
    if (prev !== undefined && !/[\\/]/.test(prev) && /[\\/]/.test(p) && stripDecorations(p) === stripListMarks(prev)) out[out.length - 1] = p;
    else out.push(p);
  }
  return out;
}

// Folders that hold plugin folders and are never a plugin themselves: plugins, 3rdparty,
// scripting and a KiCad version folder (9.0, 10.99).
const CONTAINER_RE = /^(?:plugins|3rdparty|scripting|\d{1,2}\.\d{1,2})$/i;
export function isContainerFolder(name) {
  return CONTAINER_RE.test(String(name ?? '').trim());
}

// cmd prints "C:\...\plugins のディレクトリ" in Japanese, "... 的目录" in Chinese, "... 디렉터리" in Korean.
const DIR_HEADER_SUFFIXES = ['のディレクトリ', '的目录', '的目錄', '디렉터리'];

/** The last folder of a path, without quotes, trailing slashes or a cmd header suffix. */
function lastFolder(path) {
  let p = cutEdges(String(path).trim(), QUOTE_CHAR_RE).trim();
  for (const s of DIR_HEADER_SUFFIXES) {
    if (p.endsWith(s) && /\s/.test(p[p.length - s.length - 1] ?? '')) {
      p = p.slice(0, -s.length).trimEnd();
      break;
    }
  }
  p = cutEdges(p, SLASH_CHAR_RE, true);
  return p.slice(Math.max(p.lastIndexOf('/'), p.lastIndexOf('\\')) + 1).trim();
}

// A PCM folder name (identifier with dots as underscores) or a folder name like one:
// letters or digits joined by "_", "." or "-".
const FOLDER_NAME_RE = /^[\p{L}\p{N}]+(?:[._-][\p{L}\p{N}]+)+$/u;
/** Does this word (part of a path with spaces in it) end in something that looks like a plugin folder? */
function endsInFolderName(word) {
  if (!/[\\/]/.test(word)) return false;
  const f = lastFolder(word);
  return FOLDER_NAME_RE.test(f) && !isContainerFolder(f);
}

// Lone table or list punctuation ("|", "-") between words is not something to check.
const PUNCT_WORD_RE = /^[|│*•·:–—-]+$/u;

// ---- directory listings pasted into the check
// Every pasted line with anything but spaces, commas and semicolons on it ends in exactly one
// of three places: a row tied to a plugin, "Lines we could not match", or the "skipped" list.
// A line may be skipped only when it has one of the exact shapes below (a listing header,
// footer, column header, dash row, "." or "..", or a file or folder inside another folder in
// `tree` output), AND every path on it ends in a folder that holds plugin folders (plugins, 3rdparty, scripting, a KiCad version folder),
// AND (checked in parsePastedList) no word on it is a plugin identifier or folder name.
// Words followed by a path ("KiKit C:\...", "My Helper: ~/...") are never a header. Skipped
// lines are shown on the page and counted in the summary, so nothing disappears silently.

// Colour codes a terminal may leave in copied text (PowerShell 7 colours folder names).
// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1b\[[0-9;?]*[A-Za-z]/g;
// `ls -l`, `ls -la`, BusyBox, and PowerShell 7 on macOS/Linux (UnixMode column): a permission
// string first. The name comes after the time or year column (see lsName).
const LS_LONG_RE = /^[-dlcbpsD][rwxsStTlL-]{9}[@+.]?\s+\S/;
// Dates and times as cmd `dir` and PowerShell print them in common locales:
// 11/29/2026, 29.11.2026, 2026/11/29, 2026-11-29; 5:26 PM, 17:26, 오후 05:26.
const DATE = String.raw`\d{1,4}[./-]\d{1,2}[./-]\d{1,4}\.?`;
const TIME = String.raw`(?:[^\d\s]{1,4}\s*)?\d{1,2}[:.]\d{2}(?:[:.]\d{2})?(?:\s*(?:[AaPp]\.?\s?[Mm]\.?|[^\d\s<]{1,4}))?`;
// cmd `dir` entry: date, time, <DIR> (<REP> in French, <JUNCTION>, ...) or a size, then the name.
const DIR_ENTRY_RE = new RegExp(String.raw`^${DATE},?\s+${TIME}\s+(?:<[^>\s]{2,12}>|\d[\d.,\u00a0\u202f ]*)\s+(.+)$`, 'u');
// PowerShell Get-ChildItem (`dir`, `ls`, `gci` in PowerShell) entry: Mode (d-----, -a----, la---),
// LastWriteTime as date and time, Length for files only, then the name.
const PS_ENTRY_RE = new RegExp(String.raw`^[-darhsl]{5,6}\s+${DATE}\s+${TIME}\s+(?:\d+\s+)?(\S.*)$`, 'u');
// `tree` branches: "├── name", "└───name" (Windows), "|-- name", "`-- name", "+---name", "\---name".
// Group 1 is the indent before the branch, which tells how deep the entry is. The indent is
// one character class with one quantifier, so a line with a long run of spaces (such as a
// deeply indented line of JSON) is matched in linear time; never nest a quantifier over \s here.
const TREE_RE = /^([│|┃\s]*?)(?:[├└┣┗╠╚][─━═]+|[|`+\\]-{2,3})\s*(.*)$/u;
const TREE_LEAD_RE = /^[│|┃\s]*/u;
const TREE_BAR_RE = /[│|┃]/u;

/**
 * `tree /F` lists the files in a folder under a vertical bar, with no branch: bars and spaces,
 * the last bar followed by 1 to 8 spaces, then a name with no bar in it. Returns { name, lead }
 * (lead: the length of the indent) or null. Written without a regex over the indent so it runs
 * in linear time on any line.
 */
function treeFileName(raw) {
  const lead = TREE_LEAD_RE.exec(raw)[0];
  if (!TREE_BAR_RE.test(lead)) return null;
  const rest = raw.slice(lead.length);
  if (!rest || TREE_BAR_RE.test(rest)) return null;
  const lastBar = Math.max(lead.lastIndexOf('│'), lead.lastIndexOf('|'), lead.lastIndexOf('┃'));
  const gap = lead.length - lastBar - 1;
  if (gap < 1 || gap > 8) return null;
  const name = rest.trim();
  return name ? { name, lead: lead.length } : null;
}

// Dates such as 11/29/2026 hold slashes but are not paths.
const DATE_WORD_RE = new RegExp(String.raw`^${DATE},?$`, 'u');

/**
 * Does every path on this line end in a folder that holds plugin folders, with every other
 * slash inside a date? A path runs from a word that starts with a path root to the next such
 * word (paths may hold spaces: "C:\Users\Jo Smith\...\plugins"). Linear in the line length.
 */
function pathsEndInContainers(t) {
  if (!/[\\/]/.test(t)) return true;
  const spans = [];
  let span = null;
  for (const w of t.split(/\s+/)) {
    if (!w) continue;
    if (PATH_START_RE.test(w)) {
      span = [w];
      spans.push(span);
    } else if (span) {
      span.push(w);
    } else if (/[\\/]/.test(w) && !DATE_WORD_RE.test(w)) {
      return false;
    }
  }
  return spans.every((s) => isContainerFolder(lastFolder(s.join(' '))));
}

// cmd "Directory of C:\..." and PowerShell "Directory: C:\..." headers, word for word in common
// languages, followed by an absolute path. pathsEndInContainers() then requires that path to
// end in a container folder, so "KiKit: C:\...\plugins" or "com_x C:\...\my_plugin" never match.
const ABS_ROOT = String.raw`(?:[A-Za-z]:[\\/]|\\\\|\/|~[\\/])`;
const DIR_HEADER_RE = new RegExp(
  String.raw`^(?:directory\s+(?:of|di)|verzeichnis\s+von|r[ée]pertoire\s+de|directorio\s+de|pasta\s+de|diret[óo]rio\s+de|map\s+van|содержимое\s+папки|výpis\s+adresáře|innehåll\s+i\s+katalogen|(?:directory|verzeichnis|r[ée]pertoire|directorio|diret[óo]rio|каталог|katalog|ディレクトリ|目录|目錄|디렉터리|adresář|dizin|map)\s?[:：])\s*${ABS_ROOT}`,
  'iu',
);
/** The Japanese, Chinese and Korean cmd header: "C:\...\plugins のディレクトリ". */
function isSuffixDirHeader(t) {
  return /^(?:[A-Za-z]:\\|\\\\)/.test(t) && DIR_HEADER_SUFFIXES.some((s) => t.endsWith(s) && /\s/.test(t[t.length - s.length - 1] ?? ''));
}
// PowerShell `Select-Object Name, FullName` (or other properties) column header.
const PS_PROP = String.raw`(?:Name|FullName|BaseName|Extension|DirectoryName|Directory|Parent|Root|PSChildName|PSPath|PSParentPath|PSIsContainer|Mode|UnixMode|Attributes|User|Group|Size|Length|LastWriteTime(?:Utc)?|CreationTime(?:Utc)?|LastAccessTime(?:Utc)?|LinkType|LinkTarget|Target|Exists)`;
const PS_PROPERTY_HEADER_RE = new RegExp(String.raw`^${PS_PROP}(?:\s+${PS_PROP})+$`, 'i');
const PS_ONE_PROP_RE = new RegExp(String.raw`^${PS_PROP}$`, 'i');

const LISTING_NOISE_RE = [
  /^\.{1,2}$/, // "." and ".." (ls -a, find, tree root)
  /^[A-Za-z]:\.?$/, // Windows `tree` root, "C:."
  /^[│|┃\s]+$/u, // a `tree` line holding only vertical bars
  /^(?:total|insgesamt|итого|合計|总计|总用量|totale|totaal|razem|celkem|yhteensä|toplam)\s+\d+(?:[.,]\d+)?[KMGTkmgt]?$/iu, // ls -l header
  /^(?:Unix)?Mode\s+(?:(?:User|Group|LastWriteTime|Length|Size)\s+)*Name$/i, // PowerShell column header
  PS_PROPERTY_HEADER_RE, // PowerShell Select-Object column header ("Name   FullName")
  /^\d+\s+director(?:y|ies)(?:,\s*\d+\s+files?)?$/i, // Unix `tree` footer
  // Windows `tree` header, alone or with "for volume <label>" (labels are at most 32 characters).
  /^(?:Folder PATH listing(?:\s+for\s+volume\s+\S.{0,40})?|Auflistung der Ordnerpfade(?:\s+für\s+Volume\s+\S.{0,40})?|Structure du dossier(?:\s+pour\s+le\s+volume\s+\S.{0,40})?|Listado de rutas de carpetas(?:\s+para\s+el\s+volumen\s+\S.{0,40})?|Elenco del percorso delle cartelle(?:\s+per\s+il\s+volume\s+\S.{0,40})?|Listagem de caminhos de pastas(?:\s+para\s+o\s+volume\s+\S.{0,40})?)$/i,
  /^Total Files Listed:?$/i, // dir /s
  DIR_HEADER_RE, // "Directory of C:\..." (cmd), "Directory: C:\..." (PowerShell)
  // cmd `dir /w` puts folders in [brackets]; a row of only [.] and [..] is not an entry.
  /^\[\.{1,2}\](?:\s+\[\.{1,2}\])*$/,
];
// cmd "Volume in drive C has no label." in common languages: the line starts with cmd's own
// volume phrase and the drive letter ("Volume in drive C", "Datenträger in Laufwerk C:",
// "Le volume dans le lecteur C", "ドライブ C", "驱动器 C", "C 드라이브"); the volume label follows.
const VOLUME_LINE_RE = /^(?:volume\s+in\s+(?:drive|laufwerk|station)|datenträger\s+in\s+laufwerk|le\s+volume\s+dans\s+le\s+lecteur|el\s+volumen\s+de\s+la\s+unidad|il\s+volume\s+nell['’]unità|o\s+volume\s+na\s+unidade|том\s+в\s+устройстве|wolumin\s+w\s+stacji|svazek\s+v\s+jednotce|ドライブ|驱动器|磁碟機)\s*[A-Z]:?(?=[\s.。]|$)|^[A-Z]\s*드라이브/iu;
// cmd "Volume Serial Number is 1234-ABCD", "Volumeseriennummer: 1234-ABCD", ...: a serial-number
// word, and the serial number at the end of the line (Japanese adds "です").
const SERIAL_END_RE = /(?:^|[\s:：])[0-9A-F]{4}-[0-9A-F]{4}(?:\s*です)?$/iu;
const SERIAL_WORD_RE = /serial|s[eé]rie|seriennummer|volumenummer|シリアル|серийн|seryjny|序列|序號|일련|sériov/iu;
// cmd footer: "0 File(s) 0 bytes", "3 Verzeichnis(se), 12.345 Bytes frei", "0 個のファイル 0 バイト",
// "3 个目录 12,345,678,901 可用字节": a count, a file or folder word, a number, a byte word and at
// most two more words, so a numbered line such as "2. PCB Heatmap 1.2" is not a footer. A space
// inside a number is only taken when a digit follows, so no two quantifiers overlap (linear time).
// No regex lookbehind here or anywhere in the page's code: Safari before 16.4 cannot parse one,
// and the whole module would fail to load.
const FOOTER_NUM = String.raw`\d(?:[\d.,]|[\u00a0\u202f ](?=\d))*`;
const FOOTER_RE = new RegExp(
  String.raw`^${FOOTER_NUM}\s+(?:個の|个)?(?:file|dir|datei|verzeichnis|fichier|rép|archivo|arquivo|pasta|bestand|map|файл|пап|plik|katalog|ファイル|ディレクトリ|文件|目录)\S*\s+${FOOTER_NUM}\s*\S*?(?:bytes?|octets?|байт|bajt|バイト|字节|位元組)\S*(?:\s+\S+){0,2}$`,
  'iu',
);

/** Does this line have the exact shape of a header, footer or column row of a directory listing? */
function isListingNoise(t) {
  if (LISTING_NOISE_RE.some((re) => re.test(t))) return true;
  if (/^[-=_|:+\s]{3,}$/.test(t) && /[-=]{2,}/.test(t)) return true; // ---- rows under a header
  if (!/\s/.test(t)) return false; // every rule below needs a line of several words
  if (isSuffixDirHeader(t)) return true;
  if (t.length > 160) return false; // the rules below describe short cmd lines
  if (VOLUME_LINE_RE.test(t)) return true;
  if (SERIAL_WORD_RE.test(t) && SERIAL_END_RE.test(t)) return true;
  if (FOOTER_RE.test(t)) return true;
  return false;
}

const TIME_WORD_RE = /^\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?$/;
/**
 * The name in an `ls -l` line (and PowerShell 7's UnixMode layout): everything after the time
 * (or year) column, so a hand-copied folder name with spaces in it is kept whole. The time
 * must follow a day number, a short month word or a date. PowerShell 7 prints the size after
 * the date; GNU --time-style=long-iso prints it before. A symlink's " -> target" is cut with
 * \s->\s (not \s+->\s+), which stays linear on long runs of spaces. Falls back to the last
 * word. Returns { name, at }: `at` is where the unrecognised part of the line starts (the
 * name, or with no known date, the column after the permissions). Linear in the line length.
 */
function lsName(t) {
  const base = t.replace(/\s->\s.*$/, '').trim();
  const toks = [];
  const re = /\S+/g;
  let m;
  while ((m = re.exec(base))) toks.push({ s: m[0], at: m.index });
  const isDay = (x) => /^\d{1,2}\.?$/.test(x);
  const isMonth = (x) => /^\p{L}{2,5}\.?$/u.test(x) || /^\d{1,2}月$/u.test(x);
  for (let i = 4; i < toks.length - 1; i++) {
    const w = toks[i].s;
    const prev = toks[i - 1].s;
    // The date before the time or year: "2026-11-29" or "11/29/2026" (column 3 or later), or
    // "Nov 29" / "29. Nov" (columns 3 and 4 or later, after links, owner, group and size).
    const prevIsDate = DATE_WORD_RE.test(prev);
    const monthDay = i >= 5 && ((isDay(prev) && isMonth(toks[i - 2].s)) || (isMonth(prev) && isDay(toks[i - 2].s)));
    if (!prevIsDate && !monthDay) continue;
    if (!TIME_WORD_RE.test(w) && !(/^\d{4}$/.test(w) && monthDay)) continue;
    let j = i + 1;
    if (j < toks.length - 1 && /^[+-]\d{4}$/.test(toks[j].s)) j++; // --time-style=full-iso zone
    if (prevIsDate && !/^\d+$/.test(toks[i - 2].s) && j < toks.length - 1 && /^\d+$/.test(toks[j].s)) j++; // PowerShell 7 size
    return { name: base.slice(toks[j].at).trim(), at: toks[j].at };
  }
  // No date the page knows: the name is the last word, but only the permission column is
  // recognised, so the tail (`at`) starts right after it and every other column is kept.
  return toks.length ? { name: toks[toks.length - 1].s, at: toks.length > 1 ? toks[1].at : 0 } : { name: base, at: 0 };
}

/**
 * Cut a cmd junction's " [target]" from the end of a `dir` name: "com_x [D:\elsewhere\x]".
 * A loop, not /\s+\[[^\]]*\]$/, which is quadratic on a long line.
 */
function cutJunctionTarget(name) {
  if (!name.endsWith(']')) return name;
  const prevClose = name.lastIndexOf(']', name.length - 2);
  for (let j = Math.max(prevClose + 1, 1); j < name.length - 1; j++) {
    if (name[j] === '[' && /\s/.test(name[j - 1])) return name.slice(0, j).trimEnd();
  }
  return name;
}

/**
 * If a line is part of a directory listing, return { skip: true, why } for header/footer
 * noise, or { name, tail } for an entry (`tree` entries also get { tree: true, depth, file }).
 * `tail` is the line from the name to its end, so it keeps a symlink's "-> target" or a
 * junction's "[target]"; everything before it is a recognised listing column (permissions,
 * links, owner, size, date, time, <DIR>, tree branches).
 * Otherwise null. A line is noise only when it has an exact listing shape and every path on
 * it ends in a container folder; parsePastedList() also keeps any noise line that holds a
 * plugin identifier or folder name.
 */
export function listingLine(line) {
  // trimEnd(), not .replace(/\s+$/, ''): that regex is quadratic on a long run of spaces
  // that is not at the end of the line.
  const raw = String(line ?? '').replace(ANSI_RE, '').trimEnd();
  const t = raw.trim();
  if (!t) return null;
  const pathsOk = pathsEndInContainers(t);
  if (pathsOk && isListingNoise(t)) return { skip: true, why: 'listing' };
  let name = null;
  let tail = null;
  let m;
  let file;
  if (LS_LONG_RE.test(t)) {
    const ls = lsName(t);
    name = ls.name;
    tail = t.slice(ls.at);
  } else if ((m = PS_ENTRY_RE.exec(t))) {
    // Group 1 runs to the end of the line, so it is the tail.
    name = m[1].trim();
    tail = m[1];
  } else if ((m = DIR_ENTRY_RE.exec(t))) {
    name = cutJunctionTarget(m[1]).trim(); // junction "[target]"
    tail = m[1];
  } else if ((m = TREE_RE.exec(raw))) {
    const nm = m[2].replace(/\s->\s.*$/, '').trim();
    if (!nm || ((nm === '.' || nm === '..') && pathsOk)) return { skip: true, why: 'listing' };
    return { name: nm, tail: m[2], tree: true, depth: m[1].length, file: false };
  } else if ((file = treeFileName(raw))) {
    // `tree /F` indents a folder's files 4 characters deeper than the folder's own branch,
    // the same as its subfolders, so the file sits at that depth.
    return { name: file.name, tail: file.name, tree: true, depth: file.lead - 4, file: true };
  }
  if (name === null) return null;
  if ((name === '.' || name === '..') && pathsOk) return { skip: true, why: 'listing' };
  return { name, tail };
}

/** Why a pasted line was skipped, in words. */
export const SKIP_TEXT = {
  listing: 'directory-listing header, footer or column row',
  nested: 'a file or folder inside another folder in tree output',
  container: 'a folder that holds plugin folders (plugins, 3rdparty, scripting or a KiCad version folder) in tree output',
  'tree-root': 'the top folder of tree output',
};

/**
 * Should the list of skipped lines be shown open? Yes when a skipped line holds a path or a
 * word that looks like a file or folder name, or is a name from `tree` output.
 */
export function skippedNeedsLook(skipped) {
  return (Array.isArray(skipped) ? skipped : []).some((x) => {
    if (!x || x.why !== 'listing') return true;
    const line = String(x.line ?? '');
    return line.split(/\s+/).some((w) => PATH_START_RE.test(w)) || /[\p{L}\p{N}]_|_[\p{L}\p{N}]|\p{L}\.\p{L}/u.test(line);
  });
}

/** The summary sentence for skipped lines, or null when none were skipped. */
export function skippedLine(n) {
  if (!n) return null;
  return n === 1
    ? '1 line was skipped as a listing header, footer or column row, or as a file or folder inside another folder in tree output. It is not counted; the page lists it under the results, so check it if it holds a plugin.'
    : `${n} lines were skipped as listing headers, footers or column rows, or as files or folders inside another folder in tree output. They are not counted; the page lists them under the results, so check them if one of them holds a plugin.`;
}

// Splits on whatever can sit next to a name in a listing line: spaces, punctuation, slashes.
const TOKEN_SPLIT_RE = /[\s,;|()[\]<>{}"'`“”‘’\\/:：*=]+/u;
const TOKEN_EDGE_RE = /[.,:;!?]/;

/**
 * Parse a pasted list of identifiers, plugin folder names or exact plugin names.
 * Returns { results, skipped }. Every line with anything but spaces, commas and semicolons on it
 * ends in exactly one of two lists, with its 1-based line number `n`:
 *  - `results`: pieces of the line that matched a package, or matched nothing or more than one
 *    (the page lists those under "Lines we could not match"). A line gives one or more pieces.
 *  - `skipped`: the whole line, only when it has an exact directory-listing shape (header,
 *    footer, column row, "." or ".."; see listingLine), or is a file or folder inside a
 *    non-container folder in `tree` output, or is the path printed above `tree` output; and
 *    holds no plugin identifier or folder name, and no path that ends in anything but a
 *    container folder (plugins, 3rdparty, scripting, a KiCad version folder).
 * An `ls -la`, `dir` or Get-ChildItem line counts as its folder name only, so listing columns
 * never become rows.
 */
export function parsePastedList(text, lookup) {
  const cleaned = pasteText(text).replace(ANSI_RE, '');
  const info = [];
  cleaned.split(/\r\n|\r|\n/).forEach((line, k) => {
    if (line.trim()) info.push({ line, n: k + 1, listed: listingLine(line) });
  });
  const exactMatch = (name) => {
    const m = matchToken(stripDecorations(name), lookup);
    return m && m.item && (m.how === 'identifier' || m.how === 'folder') ? m : null;
  };
  // Is any word on the line a package identifier or folder name (in any case), or a one-word
  // package name such as KiKit? Such a line is never skipped, whatever its shape.
  const isPackageToken = (tok) => {
    const t = cutEdges(tok, TOKEN_EDGE_RE);
    return !!t && (lookup.byId.has(t) || lookup.byFolder.has(t) || lookup.byLower.has(t.toLowerCase()) || lookup.byName.has(nameKey(t)));
  };
  const holdsPackageToken = (s) => String(s).split(TOKEN_SPLIT_RE).some(isPackageToken);
  // `tree` output: a stack of the folders above the current entry, each { depth, container,
  // inside } (inside: it is, or is inside, a package folder from the index). An entry may be
  // skipped as a plugin folder's content only when its folder is not a container and either
  // that folder is a known package folder, or the entry is a file (`tree /F`) or looks like
  // plugin content (a code or asset file, resources, __pycache__, ...). Anything else, at the
  // top, inside plugins, 3rdparty, scripting or a KiCad version folder, or inside a folder we
  // do not know, is an entry to check.
  const stack = [];
  let inTree = false;
  const parentAt = (depth) => {
    while (stack.length && stack[stack.length - 1].depth >= depth) stack.pop();
    return stack.length ? stack[stack.length - 1] : null;
  };
  const isContent = (name, parent, file) =>
    !!parent && !parent.container && !/[\\/]/.test(name) && !holdsPackageToken(name) && (parent.inside || file || looksLikePluginContent(name));
  // Each piece is { text, exactOnly, n }. exactOnly marks a piece cut from a line that held
  // several paths or columns: it counts only on an exact identifier, folder or case match,
  // never on a plugin name, so words next to a path never turn into a match.
  const pieces = [];
  const skipped = [];
  info.forEach(({ line, n, listed }, i) => {
    const shown = line.trim();
    if (listed?.skip) {
      if (!holdsPackageToken(shown)) {
        skipped.push({ line: shown, why: listed.why, n });
        return;
      }
      listed = null; // read it as a plain line
    }
    if (listed?.tree) {
      inTree = true;
      const parent = parentAt(listed.depth);
      const content = isContent(listed.name, parent, listed.file);
      const container = !listed.file && isContainerFolder(listed.name) && !holdsPackageToken(listed.name);
      if (!listed.file) stack.push({ depth: listed.depth, container, inside: content ? parent.inside : holdsPackageToken(listed.name) });
      if (content) skipped.push({ line: shown, why: 'nested', n });
      else if (container && !(parent && parent.inside)) skipped.push({ line: shown, why: 'container', n });
      else pieces.push({ text: listed.name, n });
      return;
    }
    if (inTree && !listed && /^\s{2,}\S/.test(line) && !/\s\S/.test(shown)) {
      // `tree /F` prints the files of the last folder indented with spaces and no bar, 4
      // characters deeper than that folder's branch.
      const parent = parentAt(line.length - line.trimStart().length - 4);
      if (isContent(shown, parent, true)) skipped.push({ line: shown, why: 'nested', n });
      else pieces.push({ text: shown, n });
      return;
    }
    stack.length = 0;
    inTree = false;
    if (listed?.name) {
      pieces.push({ text: listed.name, n });
      return;
    }
    if (PS_ONE_PROP_RE.test(shown) && /^-{2,}$/.test(info[i + 1]?.line.trim() ?? '') && !holdsPackageToken(shown)) {
      // A one-column PowerShell header ("Name" over "----", from Select-Object Name).
      skipped.push({ line: shown, why: 'listing', n });
      return;
    }
    if (info[i + 1]?.listed?.tree && /[\\/]/.test(shown)) {
      // The path printed above `tree` output is the folder the tree lists. Skipped when it is a
      // container such as ~/.local/share/kicad/9.0/3rdparty/plugins; otherwise it is an entry
      // to check, and the tree's top entries are inside it.
      if (isTreeRootPath(shown) && !holdsPackageToken(shown)) {
        skipped.push({ line: shown, why: 'tree-root', n });
        return;
      }
      if (!/\s/.test(stripListMarks(shown)) || PATH_START_RE.test(shown)) {
        const root = lastFolder(shown);
        inTree = true;
        stack.push({ depth: -Infinity, container: isContainerFolder(root), inside: holdsPackageToken(root) });
      }
    }
    for (const p of line.split(/[,;]/)) {
      if (!p.trim()) continue;
      const split = splitPaths(p.trim());
      for (const s of mergeNamePaths(split)) pieces.push({ text: s, exactOnly: split.length > 1, n });
    }
  });
  const results = [];
  const wordResults = (words, n) =>
    words.map((p) => {
      const x = exactMatch(p);
      return x ? { input: p, match: x.item, how: x.how, n } : { input: p, match: null, how: 'unrecognized', n };
    });
  for (const { text: piece, exactOnly, n } of pieces) {
    const token = stripDecorations(piece);
    if (!token) {
      results.push({ input: piece, match: null, how: 'unrecognized', n });
      continue;
    }
    // A path with spaces in it is read as one path, unless a word before its last word is
    // itself exactly a plugin folder or identifier, or ends in something shaped like a plugin
    // folder ("./my_plugin plugins/com_x"). Then the piece may hold several entries, and every
    // word is checked on its own, so nothing before the last slash is dropped.
    const pre = stripListMarks(piece);
    const words = pre.split(/\s+/).filter((p) => p && !PUNCT_WORD_RE.test(p));
    if (/[\\/]/.test(pre) && words.length > 1 && words.slice(0, -1).some((w) => exactMatch(w) || endsInFolderName(w))) {
      results.push(...wordResults(words, n));
      continue;
    }
    const m = matchToken(token, lookup);
    if (m && m.item && !(exactOnly && m.how === 'name')) {
      results.push({ input: piece, match: m.item, how: m.how, n });
      continue;
    }
    if (m && m.how === 'ambiguous') {
      results.push({ input: piece, match: null, how: 'ambiguous', candidates: m.candidates.map((c) => c.row.identifier), n });
      continue;
    }
    // A line like `ls` output: several identifiers or folder names separated by spaces.
    // Only exact identifier/folder matches count here, so prose never turns into matches;
    // every other word on such a line is listed as unrecognised, not dropped.
    // Lone table or list punctuation ("|", "-") between the words is not something to check;
    // a single word left over (such as "com_x" from "com_x |") is tried on its own.
    const parts = token.split(/\s+/).filter((p) => p && !PUNCT_WORD_RE.test(p));
    if (parts.length > 1 || (parts.length === 1 && parts[0] !== token)) {
      const ms = wordResults(parts, n);
      if (ms.some((r) => r.match)) {
        results.push(...ms);
        continue;
      }
    }
    results.push({ input: piece, match: null, how: 'unrecognized', n });
  }
  return { results, skipped };
}

// Files and folders that a plugin folder holds, never a plugin themselves.
const CONTENT_FILE_RE = /\.(?:py[cdiw]?|png|svg|jpe?g|gif|ico|bmp|webp|json|txt|md|rst|cfg|ini|toml|ya?ml|xml|html?|css|js|kicad_\w+|zip|so|dll|dylib|sh|bat|cmd|ps1|lock|pdf|csv|log|mo|po|qm|ui|in)$/i;
const CONTENT_DIR_RE = /^(?:__pycache__|\.git|\.github|\.vscode|resources?|icons?|images?|img|lib|libs|src|docs?|tests?|locale|translations?|assets|bin|vendor|third_party|dist|build|templates?|fonts?|venv|\.venv|site-packages|LICEN[CS]E|README|CHANGELOG|COPYING|AUTHORS|Makefile)$/i;
function looksLikePluginContent(name) {
  return CONTENT_FILE_RE.test(name) || CONTENT_DIR_RE.test(name);
}

/** Is this line only a path that ends in a container folder (printed above `tree` output)? */
function isTreeRootPath(t) {
  if (!/[\\/]/.test(t)) return false;
  if (PATH_START_RE.test(t)) return pathsEndInContainers(t);
  return !/\s/.test(t) && isContainerFolder(lastFolder(t));
}

/** The pasted lines as parsePastedList() reads them; a result's line is pastedLines(text)[n - 1]. */
export function pastedLines(text) {
  return pasteText(text).replace(ANSI_RE, '').split(/\r\n|\r|\n/);
}

const VERSION_FOLDER_RE = /^(\d{1,2})\.(\d{1,2})$/;
/**
 * The KiCad version folders named in a pasted text, as "9.0" or "10.99", in order and each once.
 * A path segment counts when it is major.minor and it sits right below a folder named "kicad"
 * (any case: ~/.local/share/kicad/9.0, Documents\KiCad\9.0, %APPDATA%\kicad\9.0) or right above
 * 3rdparty or scripting (9.0/3rdparty/plugins), with a major version from 5 to 30. A version
 * written in prose ("KiCad 9.0") is not a folder and does not count. Linear in the text length.
 */
export function kicadVersionFolders(text) {
  const segs = cleanText(text).replace(ANSI_RE, '').split(/[\\/]+/);
  const out = [];
  for (let i = 0; i < segs.length; i++) {
    let s = cutEdges(segs[i].trim(), QUOTE_CHAR_RE).trim();
    // The last segment may carry a cmd header suffix or other words after the folder.
    if (i === segs.length - 1) s = cutEdges(s.split(/\s+/)[0] || '', QUOTE_CHAR_RE);
    const m = VERSION_FOLDER_RE.exec(s);
    if (!m || i === 0 && segs.length === 1) continue;
    const prev = i > 0 ? cutEdges(segs[i - 1].trim().split(/\s+/).pop() || '', QUOTE_CHAR_RE) : '';
    const next = i + 1 < segs.length ? cutEdges(segs[i + 1].trim().split(/\s+/)[0] || '', QUOTE_CHAR_RE) : '';
    if (!/^kicad$/i.test(prev) && !/^(?:3rdparty|scripting)$/i.test(next)) continue;
    // KiCad has used version folders since 5.99/6.0; anything far outside that is not one.
    const major = parseInt(m[1], 10);
    if (major < 5 || major > 30) continue;
    const v = `${major}.${parseInt(m[2], 10)}`;
    if (!out.includes(v)) out.push(v);
  }
  return out;
}

// What may be left on a matched line without meaning anything: spaces, and the punctuation
// that separates names in lists, tables, quotes and paths. Any other character (a letter, a
// digit, a symbol such as a check mark) is text we did not read.
const SEPARATORS_ONLY_RE = /^[\s.,;:!?'"`()[\]{}<>|/\\_*•·‣◦\-–—…=+~#“”‘’«»„\u2500-\u257F]*$/u;
/**
 * Is `before` (the path in front of a plugin folder) KiCad's PCM plugin folder: a path that
 * ends in 3rdparty/plugins, or a relative path that is just plugins/ (as `ls -d plugins/*` run
 * in 3rdparty prints it)? Then the folders in it are a location, not text about the plugin.
 */
function isPcmPluginsPath(before) {
  const segs = cutEdges(String(before).trim(), QUOTE_CHAR_RE).split(/[\\/]+/).filter((x) => x && x !== '.');
  if (!segs.length || !/^plugins$/i.test(segs[segs.length - 1])) return false;
  return segs.length === 1 || /^3rdparty$/i.test(segs[segs.length - 2]);
}

/**
 * The part of a matched text that is not the package itself: marks, numbers, quotes and
 * brackets around it, and the folders above it in a path. Those folders count as read only
 * when they end in KiCad's 3rdparty/plugins (isPcmPluginsPath), as in a listing of that folder;
 * any other path ("~/backup/2.4.1/com_x", "scripting/plugins/com_x") is kept as text we did not
 * read. Separator punctuation in what is returned is ignored by the caller.
 */
function matchedTextLeftover(input) {
  const core = stripDecorations(input);
  const i = core ? input.lastIndexOf(core) : -1;
  if (i < 0) return input; // not found: keep it all; the names are cut from it later
  const before = input.slice(0, i);
  const after = input.slice(i + core.length);
  return `${/[\\/]/.test(before) && isPcmPluginsPath(before) ? '' : before} ${after}`;
}

/**
 * The text on a pasted line that we did not read, or '' when there is none.
 *
 * Starts from the line (for an `ls -l`, `dir`, Get-ChildItem or `tree` line, from the entry's
 * name on, so the recognised columns before it are not counted), cuts `inputs` (the texts that
 * matched a package on the line, in line order, each once, keeping any part of them that is not
 * the package: see matchedTextLeftover) and then every copy of `names` (the identifiers and
 * folder names of those packages). Whatever is left that is not a space or separator
 * punctuation is returned, spaces collapsed.
 *
 * This is structural, not a word list: any leftover word or number counts, whatever it says,
 * so "2.4.1.", "v.2.4.1", "2.4.1rc1", "(legacy)", "(S W I G)", "old" or a list number "1."
 * all count the same. Linear in the line length for the inputs; `names` holds at most two
 * texts per package.
 */
export function pastedLineLeftover(line, inputs = [], names = []) {
  let rest = String(line ?? '').replace(ANSI_RE, '');
  const listed = listingLine(rest);
  if (listed && !listed.skip && typeof listed.tail === 'string') rest = listed.tail;
  // Each matched text where it sits, left to right. A text not found from the cursor on is
  // cut everywhere below, with the names.
  const later = [];
  let out = '';
  let at = 0;
  for (const s of Array.isArray(inputs) ? inputs : []) {
    if (typeof s !== 'string' || !s) continue;
    const i = rest.indexOf(s, at);
    if (i < 0) {
      later.push(s);
      continue;
    }
    out += `${rest.slice(at, i)} ${matchedTextLeftover(s)} `;
    at = i + s.length;
  }
  rest = out + rest.slice(at);
  for (const s of [...new Set(later)].sort((a, b) => b.length - a.length)) {
    if (rest.includes(s)) rest = rest.split(s).join(` ${matchedTextLeftover(s)} `);
  }
  const every = [...new Set((Array.isArray(names) ? names : []).filter((s) => typeof s === 'string' && s))].sort((a, b) => b.length - a.length);
  for (const s of every) if (rest.includes(s)) rest = rest.split(s).join(' ');
  if (SEPARATORS_ONLY_RE.test(rest)) return '';
  return rest.replace(/\s+/g, ' ').trim();
}

/**
 * Apply the leftover text of pasted line `n` (from pastedLineLeftover) to a row tied to a
 * plugin. Text we did not read can only make a row less sure, never more: the row gets a note
 * that quotes it, and a row that would show "IPC declared" or "Check: IPC build in index,
 * confirm your installed version" becomes a plain Check, with a reason that says why. Other
 * results (No IPC build, Update needed, Check) keep their result and get the note. Returns the row.
 * (A pasted row is never "IPC declared" or any other calm result in the first place: a paste
 * cannot show which version is installed. This only adds information.)
 */
export function applyPastedLeftover(it, leftover, n = null) {
  if (!it || !leftover) return it;
  const shown = leftover.length > 80 ? `${leftover.slice(0, 80)}…` : leftover;
  const where = n ? `Line ${n}` : 'The line you pasted';
  const note = `${where} also holds text we did not read ("${shown}"), so we cannot tell which version you have installed. Check which version you have installed.`;
  if (!Array.isArray(it.notes)) it.notes = [];
  if (!it.notes.includes(note)) it.notes.push(note);
  if (it.ipcConfirm || it.category === 'ipc-declared') {
    it.category = 'check';
    it.ipcConfirm = false;
    it.qualifier = null;
    it.reason = it.ipcBuild
      ? `An IPC build (${it.ipcBuild}) is in the index, but the line you pasted also holds text we did not read, so we cannot tell which version you have installed. Check that it is ${it.ipcBuild} or another IPC build.`
      : 'The line you pasted also holds text we did not read, so we cannot tell which version you have installed. Check which version you have installed.';
  }
  return it;
}

/** The matches of parsePastedList() only (kept for callers that do not show skipped lines). */
export function parseIdentifierList(text, lookup) {
  return parsePastedList(text, lookup).results;
}

/**
 * A user row that could not be tied to a plugin: a pasted line that matched nothing or more
 * than one plugin, or a file entry with no identifier, or with no plugin type and not in the
 * index. These are never counted in "of your N plugins"; the page lists them separately.
 */
export function isUnmatchedItem(it) {
  return !!it && (it.status === 'unrecognized' || it.status === 'unreadable');
}

// ---------------------------------------------------------------- installed_packages.json

const KNOWN_NON_PLUGIN_TYPES = new Set(['library', 'colortheme', 'datasource']);

/** Installed runtimes that KiCad 11 treats as SWIG. */
export const SWIG_INSTALLED = new Set(['swig-declared', 'swig-assumed', 'swig-unrecognized']);
export function isSwigInstall(runtime) {
  return SWIG_INSTALLED.has(runtime);
}

/** Does the text look like JSON the user meant as installed_packages.json? */
export function looksLikeJson(text) {
  // "[" only counts when JSON follows it, so a cmd `dir /w` entry such as "[com_x]" is a list.
  // A number counts only when a comma or "]" follows it, so "[3dmodels]" is a list too.
  // A closing "]" (as in "[]", "[ ]" or "[1]") counts only when nothing but "," "]" "}" or the
  // end of the text follows it, so a Markdown task list ("[ ] com.x") or a numbered reference
  // ("[1] com.x") is a list, not broken JSON.
  return /^[\s\uFEFF\u00AD\u200B-\u200F\u2060-\u2064]*(?:\{|\[\s*(?:[{["]|(?:-?\d+(?:\.\d+)?\s*)?\](?=\s*(?:[,\]}]|$))|-?\d+(?:\.\d+)?\s*,|true|false|null|$))/.test(String(text ?? ''));
}

// Keys only installed_packages.json has (or a package index: "packages": [ ... ]).
const INSTALLED_JSON_SIGNAL_RE = /"(?:current_version|install_timestamp|repository_id|repository_name)"\s*:|"packages"\s*:\s*\[/;
const EDGE_CHAR_RE = /[\s\uFEFF\u00AD\u200B-\u200F\u2060-\u2064]/;
/** Trim whitespace and invisible characters at both ends (a loop, so it is linear). */
function trimEdges(s) {
  let a = 0;
  let b = s.length;
  while (a < b && EDGE_CHAR_RE.test(s[a])) a++;
  while (b > a && EDGE_CHAR_RE.test(s[b - 1])) b--;
  return s.slice(a, b);
}

/** The refusal shown when a paste holds installed_packages.json and other text as well. */
export const MIXED_INPUT_ERROR =
  'Your paste mixes installed_packages.json with other text. Paste either the whole file on its own (or drop the file), or a plain list of plugins \u2014 not both. Nothing was checked.';

// A Markdown code fence around the file: an opening line of three or more backticks, with no
// language name or one that says JSON or plain text, and a closing line of backticks only. Any
// other word after the backticks (it could be a plugin name) is text, not a fence.
const OPEN_FENCE_RE = /^(`{3,})[ \t]*(?:json[c5]?|javascript|js|text|txt|plaintext)?$/i;
const CLOSE_FENCE_RE = /^(`{3,})$/;

/** Is `before` + JSON + `after` the JSON alone or inside one code fence (and nothing else)? */
function onlyFenceAround(before, after) {
  const b = trimEdges(before);
  const a = trimEdges(after);
  if (!b && !a) return true;
  const open = OPEN_FENCE_RE.exec(b);
  const close = CLOSE_FENCE_RE.exec(a);
  return !!open && !!close && close[1].length >= open[1].length;
}

/** The JSON inside one code fence that spans the whole (trimmed) text, or null. */
function unfence(whole) {
  const lines = whole.split(/\r\n|\r|\n/);
  if (lines.length < 3) return null;
  if (!onlyFenceAround(lines[0], lines[lines.length - 1])) return null;
  return trimEdges(lines.slice(1, -1).join('\n'));
}

/** { ok, value } for JSON.parse(s). */
function tryJson(s) {
  try {
    return { ok: true, value: JSON.parse(s) };
  } catch {
    return { ok: false };
  }
}

/** An object with a "packages" list: installed_packages.json, or a package index. */
function isPackagesObject(j) {
  return !!j && typeof j === 'object' && !Array.isArray(j) && Array.isArray(j.packages);
}

/**
 * Every matched { ... } pair in `src`, as [open, close] positions, in one linear pass with a
 * stack. A stray brace outside a balanced object never breaks the pairs inside it. With
 * `strings`, braces inside "..." are skipped while a brace is open (prose outside any brace
 * is not read as JSON strings).
 */
function bracePairs(src, strings) {
  const stack = [];
  const out = [];
  let inStr = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (inStr) {
      if (c === '\\') i++;
      else if (c === '"') inStr = false;
      continue;
    }
    if (strings && c === '"' && stack.length) inStr = true;
    else if (c === '{') stack.push(i);
    else if (c === '}' && stack.length) out.push([stack.pop(), i]);
  }
  return out;
}

/**
 * Find a complete JSON object with a "packages" list (installed_packages.json, or a package
 * index) anywhere in `src`, also with other text, stray braces or quotes around it. Returns
 * { start, end } (end inclusive) or null. Tries the largest candidates first, with a bounded
 * amount of JSON.parse work, so a huge or hostile paste cannot freeze the page.
 */
function findPackagesObject(src) {
  const keys = [];
  const keyRe = /"packages"\s*:/g;
  for (let m = keyRe.exec(src); m; m = keyRe.exec(src)) keys.push(m.index);
  if (!keys.length) return null;
  // Is there a "packages" key strictly between a and b? (keys is sorted)
  const holdsKey = (a, b) => {
    let lo = 0;
    let hi = keys.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (keys[mid] <= a) lo = mid + 1;
      else hi = mid;
    }
    return lo < keys.length && keys[lo] < b;
  };
  const seen = new Set();
  const cands = [];
  for (const strings of [true, false]) {
    for (const [a, b] of bracePairs(src, strings)) {
      const k = `${a}:${b}`;
      if (seen.has(k) || !holdsKey(a, b)) continue;
      seen.add(k);
      cands.push([a, b]);
    }
  }
  cands.sort((x, y) => y[1] - y[0] - (x[1] - x[0]) || x[0] - y[0]);
  let budget = 4 * src.length + 1e6;
  let tries = 0;
  for (const [a, b] of cands) {
    if (tries++ >= 64 || budget <= 0) break;
    budget -= b - a + 1;
    const j = tryJson(src.slice(a, b + 1));
    if (j.ok && isPackagesObject(j.value)) return { start: a, end: b };
  }
  return null;
}

/**
 * Find installed_packages.json in what the user gave. Returns
 *  - { kind: 'json', text } when the text is JSON on its own, or JSON inside one code fence
 *    (```json ... ```) with nothing else around it;
 *  - { kind: 'mixed', error } when the text holds a complete installed_packages.json (an object
 *    with a "packages" list) and any other text as well: a line such as "Here is my file:",
 *    plugin names, paths, versions or a second fence. Nothing in it is checked, so text next to
 *    the file can never sit beside a calm result;
 *  - { kind: 'broken', error } when the text carries installed_packages.json keys but no
 *    complete JSON (a partial copy). It is never read as a list of plugin names;
 *  - { kind: 'list' } otherwise.
 */
export function findInstalledJson(text) {
  const src = String(text ?? '');
  const isJson = looksLikeJson(src);
  if (!isJson && !INSTALLED_JSON_SIGNAL_RE.test(src)) return { kind: 'list' };
  const whole = trimEdges(src);
  const fenced = unfence(whole);
  for (const t of fenced === null ? [whole] : [whole, fenced]) {
    const j = tryJson(t);
    if (!j.ok) continue;
    // Valid JSON that is not itself an object with a "packages" list, but holds one (such as
    // [ {file}, "com.github.x" ]), is the file with other text around it.
    if (!isPackagesObject(j.value) && findPackagesObject(t)) return { kind: 'mixed', error: MIXED_INPUT_ERROR };
    return { kind: 'json', text: t };
  }
  const obj = findPackagesObject(src);
  if (obj) {
    // A fence that sits on the same line as the first { or the last } ("```json {" or "}```").
    if (onlyFenceAround(src.slice(0, obj.start), src.slice(obj.end + 1))) return { kind: 'json', text: src.slice(obj.start, obj.end + 1) };
    return { kind: 'mixed', error: MIXED_INPUT_ERROR };
  }
  // Starts like JSON: let parseInstalledPackages() report the JSON error it finds.
  if (isJson) return { kind: 'json', text: whole };
  return {
    kind: 'broken',
    error:
      'This looks like part of KiCad\'s installed_packages.json (it has keys such as "packages" or "current_version"), but it is not complete, valid JSON, so nothing was checked. Drop the file itself, or paste all of it, from the first { to the last }.',
  };
}

function installedRuntimeOf(entry) {
  const pkg = entry.package;
  const notes = [];
  const current = typeof entry.current_version === 'string' ? entry.current_version : null;
  const versions = Array.isArray(pkg.versions) ? pkg.versions.filter((v) => v && typeof v === 'object') : [];
  const v = current === null ? null : versions.find((x) => String(x.version) === current);
  // KiCad writes entries for package folders it found without metadata: version "0.0",
  // repository "<unknown>", no download URL, and no type (saved as "invalid").
  // Their "runtime" means nothing.
  const folderOnly =
    entry.repository_name === '<unknown>' || (current === '0.0' && (!v || !v.download_url) && !v?.runtime);
  if (folderOnly) {
    notes.push('folder-only-entry');
    return { runtime: 'unknown', version: null, notes, folderOnly: true };
  }
  if (!v) {
    notes.push('installed-version-not-in-metadata');
    return { runtime: 'unknown', version: null, notes };
  }
  const rt = versionRuntime(v);
  if (!rt.valid) {
    // KiCad reads a runtime value it does not know as the first value of its enum, which
    // is SWIG (pcm_data.h), so KiCad 11 treats this install as SWIG.
    notes.push('runtime-unrecognized');
    return { runtime: 'swig-unrecognized', version: summarizeVersion(v), notes };
  }
  if (rt.effective === 'ipc') {
    const range = rangeForTarget(v);
    if (!range.valid || !range.ok) notes.push('installed-ipc-range-excludes-11');
    return { runtime: 'ipc', version: summarizeVersion(v), notes };
  }
  return { runtime: rt.declared === 'swig' ? 'swig-declared' : 'swig-assumed', version: summarizeVersion(v), notes };
}

/**
 * Parse installed_packages.json text.
 * Returns { ok:false, error } or { ok:true, plugins, nonPlugins, untyped, problems }.
 * Nothing is dropped: entries without an identifier come back in `problems`, and
 * entries whose type is missing or not one KiCad's PCM uses for packages (folder-only
 * entries are saved as "invalid") come back in `untyped`, so the caller can look their
 * identifier up in the index before deciding.
 */
export function parseInstalledPackages(text) {
  const src = String(text ?? '').replace(/^\uFEFF/, '');
  let json;
  try {
    json = JSON.parse(src);
  } catch (e) {
    return { ok: false, error: `This is not valid JSON (${e.message}). Nothing was checked.` };
  }
  if (!json || typeof json !== 'object' || Array.isArray(json) || !Array.isArray(json.packages)) {
    return {
      ok: false,
      error: 'This JSON has no "packages" list, so it does not look like KiCad\'s installed_packages.json. Nothing was checked.',
    };
  }
  const isObj = (e) => e && typeof e === 'object' && !Array.isArray(e);
  const looksLikeIndex =
    !json.packages.some((e) => isObj(e) && 'package' in e) && json.packages.some((e) => isObj(e) && 'identifier' in e && 'versions' in e);
  if (looksLikeIndex) {
    return {
      ok: false,
      error: 'This looks like a PCM package index (a list of packages), not installed_packages.json (a list of installations). Nothing was checked.',
    };
  }
  const plugins = [];
  const nonPlugins = [];
  const untyped = [];
  const problems = [];
  const byId = new Map();
  json.packages.forEach((entry, i) => {
    const pkg = entry && typeof entry === 'object' ? entry.package : null;
    if (!pkg || typeof pkg !== 'object' || typeof pkg.identifier !== 'string' || !cleanText(pkg.identifier).trim()) {
      problems.push({ index: i, reason: 'Entry has no package identifier.', raw: entry });
      return;
    }
    const identifier = cleanText(pkg.identifier).trim();
    const type = typeof pkg.type === 'string' ? pkg.type : null;
    const base = {
      identifier,
      name: typeof pkg.name === 'string' && pkg.name.trim() ? pkg.name : identifier,
      type,
      current_version: typeof entry.current_version === 'string' ? entry.current_version : null,
      repository_name: typeof entry.repository_name === 'string' ? entry.repository_name : null,
      repository_id: typeof entry.repository_id === 'string' ? entry.repository_id : null,
      pinned: entry.pinned === true,
    };
    if (type && KNOWN_NON_PLUGIN_TYPES.has(type)) {
      nonPlugins.push(base);
      return;
    }
    if (byId.has(identifier)) {
      byId.get(identifier).duplicates += 1;
      return;
    }
    const inst = installedRuntimeOf({ ...entry, package: pkg });
    const item = {
      ...base,
      installed_runtime: inst.runtime,
      installed_version: inst.version,
      notes: inst.notes,
      folder_only: !!inst.folderOnly,
      duplicates: 0,
    };
    byId.set(identifier, item);
    if (type === 'plugin' || type === 'fab') {
      plugins.push(item);
    } else {
      item.index = i;
      item.type_unrecognized = true;
      untyped.push(item);
    }
  });
  return { ok: true, plugins, nonPlugins, untyped, problems };
}

// ---------------------------------------------------------------- per-user verdicts

const plural = (n, one, many) => (n === 1 ? one : many);

// Every category carries the words the headline uses for it, so the headline names every
// category with rows in it (summarizeUser) and a new category cannot be left out of it.
// atRisk: false only where the user's own file and the index both declare an IPC build.
// Each headline takes the bucket's count and the whole count object (countUserBuckets), whose
// sub-counts ('update-inferred', 'update-inferred-path', 'check-ipc-confirm',
// 'ipc-declared-unlisted') make the wording match the evidence.
//
// There is no "IPC build in index" result for a user row. Where the installed version is not
// known (any pasted plugin, or a file entry whose installed runtime is unknown), a plugin with an
// IPC build in the index is a Check ("Check: IPC build in index, confirm your installed
// version", flagged ipcConfirm), counted under Check. The only calm result is "IPC declared",
// which needs installed_packages.json to record an installed version that declares "ipc".
const inferredFrom = (all, fromPath) => {
  if (!fromPath) return 'the KiCad version you chose';
  if (fromPath >= all) return 'the KiCad version folder named in your paste';
  return 'the KiCad version you chose or the KiCad version folder named in your paste';
};
export const USER_CATEGORY = {
  'no-ipc': { label: 'No IPC build', order: 0, atRisk: true, headline: (n) => `${n} ${plural(n, 'has', 'have')} no IPC build` },
  update: {
    label: 'Update needed',
    order: 1,
    atRisk: true,
    headline: (n, c = {}) => {
      // A pasted plugin's installed version is not known; it is inferred from a KiCad version
      // (the one chosen on the page, or a KiCad version folder named in a pasted path).
      const inferred = Math.min(n, Number(c['update-inferred']) || 0);
      const src = inferredFrom(inferred, Math.min(inferred, Number(c['update-inferred-path']) || 0));
      const lead = `${n} ${plural(n, 'needs', 'need')} an update because the version you have installed is`;
      if (inferred === n) return `${lead} likely SWIG, inferred from ${src}`;
      if (inferred) return `${lead} SWIG (for ${inferred} of them, likely SWIG, inferred from ${src})`;
      return `${lead} SWIG`;
    },
  },
  check: {
    label: 'Check',
    order: 2,
    atRisk: true,
    headline: (n, c = {}) => {
      const lead = `${n} ${plural(n, 'needs', 'need')} a check`;
      const conf = Math.min(n, Number(c['check-ipc-confirm']) || 0);
      if (!conf) return lead;
      const tail = `an IPC build in the index, but we cannot see which version you have installed, so check ${plural(conf, 'it', 'each')}`;
      if (conf === n) return `${lead} (${plural(n, 'it has', 'they have')} ${tail})`;
      return `${lead} (${conf} of them ${plural(conf, 'has', 'have')} ${tail})`;
    },
  },
  'ipc-declared': {
    label: 'IPC declared',
    order: 3,
    atRisk: false,
    headline: (n, c = {}) => {
      // A plugin that is not in the official index is described by its own metadata only.
      const unlisted = Math.min(n, Number(c['ipc-declared-unlisted']) || 0);
      const lead = `${n} ${plural(n, 'declares', 'declare')} runtime "ipc"`;
      if (unlisted === n) return `${lead} in your installed version's own metadata (not in the official index)`;
      if (unlisted) return `${lead} in your installed version (${unlisted} of them only in its own metadata, not in the official index)`;
      return `${lead} in both the index and your installed version`;
    },
  },
};

const NOTE_TEXT = {
  'folder-only-entry': 'KiCad found this package folder but has no metadata for it, so the installed runtime is unknown.',
  'installed-version-not-in-metadata': 'The installed version is not described in the file, so its runtime is unknown.',
  'runtime-unrecognized': 'The installed version declares a runtime value KiCad does not recognise. KiCad reads an unrecognised runtime as SWIG.',
  'installed-ipc-range-excludes-11': 'The installed IPC version declares a KiCad range that may not include 11.0.',
};
export { NOTE_TEXT };

// Object.hasOwn needs Safari 15.4; this works in every browser the page supports.
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// Version status order of KiCad's PCM_PACKAGE_VERSION_STATUS enum (invalid = 0).
const VERSION_STATUS_RANK = { stable: 1, testing: 2, development: 3, deprecated: 4 };
// Own keys only: a status such as "constructor" in a user's file must not reach Object.prototype.
const statusRank = (s) => (typeof s === 'string' && hasOwn(VERSION_STATUS_RANK, s) ? VERSION_STATUS_RANK[s] : 0);

/** The alternatives listed for an identifier. Own keys only, always an array. */
export function altsFor(alternatives, id) {
  if (!alternatives || typeof alternatives !== 'object' || typeof id !== 'string' || !hasOwn(alternatives, id)) return [];
  const a = alternatives[id];
  return Array.isArray(a) ? a : [];
}

// The first KiCad version built from master after SWIG was removed (the 10.99 nightlies).
const SWIG_REMOVED_FROM = [10, 99, 0];

/** "KiCad 10.0 or newer" / "KiCad 6.0 to 9.0" for a version's declared range. */
export function rangeText(v) {
  if (!v || !v.kicad_version) return 'an unreadable KiCad range';
  return v.kicad_version_max ? `KiCad ${v.kicad_version} to ${v.kicad_version_max}` : `KiCad ${v.kicad_version} or newer`;
}

/**
 * Does a version's declared range admit a running KiCad given as "9.0" or "10.99"?
 * The user picks a major.minor, not a patch release, so: 'yes' for every patch release,
 * 'no' for none, 'patch' when it depends on the patch release, 'unknown' if unreadable.
 */
export function rangeAdmitsKicad(v, kicad) {
  const lo = rangeForTarget(v, kicadVersionTuple(kicad, 0));
  const hi = rangeForTarget(v, kicadVersionTuple(kicad, 999));
  if (!lo.valid) return 'unknown';
  if (lo.ok && hi.ok) return 'yes';
  if (!lo.ok && !hi.ok) return 'no';
  return 'patch';
}

/**
 * Would the PCM of a running KiCad (`kicad`, e.g. "9.0"; null if unknown) on `os` (null if
 * unknown) mark this index version compatible? Follows PreparePackage() (pcm.cpp): the
 * platform list, the declared KiCad range and, on master (10.99 and later), the runtime.
 * Returns 'yes' | 'no' | 'patch' | 'unknown'.
 */
export function compatibleOn(v, kicad = null, os = null) {
  const p = platformsOf(v);
  if (os && p.length && !p.includes(os)) return 'no';
  if (!kicad) return 'unknown';
  // In a version summary, runtime null means "absent", which is SWIG. Anything but "ipc"
  // is SWIG to KiCad (an unrecognised value reads as the first enum value, SWIG).
  if (cmpTuple(kicadVersionTuple(kicad, 0), SWIG_REMOVED_FROM) >= 0 && v?.runtime !== 'ipc') return 'no';
  return rangeAdmitsKicad(v, kicad);
}

/**
 * Would KiCad's Plugin and Content Manager offer `target` as an update to `installed`?
 * GetPackageUpdateVersion() (pcm.cpp) only offers a version that is compatible with the
 * running KiCad, newer than the installed one, and not less stable
 * (installed.status >= target.status), so a stable install is never offered a testing build.
 * `kicad` is the running KiCad ("9.0"); when it is null the compatibility term is skipped.
 * Returns { offered: true } or
 * { offered: false, why: 'kicad-version' | 'status' | 'not-newer' | 'unknown' }.
 */
export function pcmOffersUpdate(installed, target, kicad = null) {
  if (!installed || !target) return { offered: false, why: 'unknown' };
  if (kicad && compatibleOn(target, kicad, null) === 'no') return { offered: false, why: 'kicad-version' };
  if (statusRank(installed.status) < statusRank(target.status)) return { offered: false, why: 'status' };
  if (cmpTuple(packageVersionKey(installed), packageVersionKey(target)) >= 0) return { offered: false, why: 'not-newer' };
  return { offered: true };
}

/**
 * The version GetPackageUpdateVersion() would offer: the newest version that may be
 * compatible on this KiCad and OS, is not less stable than the install, and is newer.
 */
export function pcmUpdateCandidate(installed, versions, { kicad = null, os = null } = {}) {
  if (!installed || !Array.isArray(versions)) return null;
  for (const v of sortVersionsDesc(versions.filter((x) => x && typeof x === 'object'))) {
    if (compatibleOn(v, kicad, os) === 'no') continue;
    if (statusRank(installed.status) < statusRank(v.status)) continue;
    if (cmpTuple(packageVersionKey(installed), packageVersionKey(v)) >= 0) continue;
    return v;
  }
  return null;
}

/**
 * The IPC builds in a board row that KiCad 11 could install, newest first: runtime "ipc",
 * a declared range that includes 11.0, and not deprecated (as in classifyPackage()).
 */
export function usableIpcBuilds(row, target = TARGET) {
  const list = Array.isArray(row?.versions) ? row.versions : [];
  const usable = list.filter((v) => v && v.runtime === 'ipc' && v.status !== 'deprecated' && rangeForTarget(v, target).ok);
  if (usable.length) return usable;
  return row?.ipc_version && row.status === 'ipc' ? [row.ipc_version] : [];
}

function coversOs(v, os) {
  const p = platformsOf(v);
  if (!p.length || ALL_PLATFORMS.every((x) => p.includes(x))) return true;
  return !!os && p.includes(os);
}

const OS_LABEL = { linux: 'Linux', macos: 'macOS', windows: 'Windows' };

/**
 * "testing only", "Windows only", "testing, Windows only" for a set of IPC builds, or null
 * when one of them is a stable build declared for every system.
 */
function buildLimitText(builds) {
  const list = (builds || []).filter(Boolean);
  if (!list.length) return null;
  if (list.some((v) => v.status === 'stable' && coversOs(v, null))) return null;
  const bits = [];
  if (!list.some((v) => v.status === 'stable')) bits.push([...new Set(list.map((v) => v.status || 'no status'))].join(' or '));
  if (!list.some((v) => coversOs(v, null))) bits.push([...new Set(list.flatMap((v) => platformsOf(v)))].map((p) => OS_LABEL[p] || p).join(', '));
  return bits.length ? `${bits.join(', ')} only` : 'no stable build for every system';
}

/**
 * For a board row with status "ipc": null when the index has a stable IPC build for every
 * system that fits 11.0, otherwise a short qualifier such as "testing only" or "Windows only",
 * so a limited IPC build never shows the same chip as a stable one for every system.
 */
export function ipcLimitText(row) {
  if (!row || row.status !== 'ipc') return null;
  return buildLimitText(usableIpcBuilds(row));
}

/**
 * A short hint for a board row that declares an IPC build but also lists versions that are not
 * IPC builds (runtime "swig", missing, or a value KiCad does not know, all of which KiCad treats
 * as SWIG): an installed copy may be one of those. Versions are newest first. Null otherwise.
 */
export function nonIpcVersionsHint(row) {
  if (!row || (row.status !== 'ipc' && row.status !== 'ipc-check')) return null;
  const versions = Array.isArray(row.versions) ? row.versions.filter((v) => v && typeof v === 'object') : [];
  const firstIpc = versions.findIndex((v) => v.runtime === 'ipc');
  if (firstIpc < 0 || !versions.some((v) => v.runtime !== 'ipc')) return null;
  return firstIpc === 0
    ? 'Some older versions in the index are SWIG: check which version you have installed.'
    : 'Some versions in the index, including the newest, are SWIG: check which version you have installed.';
}

// The IPC plugin API arrived in KiCad 9.0; KiCad 8 and older cannot run any IPC plugin.
const IPC_API_FROM = [9, 0, 0];
/** Can the chosen KiCad ("8.0", "9.0", ...) run IPC plugins at all? True when unknown. */
export function kicadHasIpcApi(kicad) {
  return !kicad || cmpTuple(kicadVersionTuple(kicad, 999), IPC_API_FROM) >= 0;
}
function noIpcApiText(kicad) {
  return `KiCad ${kicad} cannot run IPC plugins (the IPC plugin API arrived in KiCad 9.0)`;
}

function manualInstallSteps(v, when = 'After you upgrade KiCad') {
  return `${when}, uninstall the plugin in the Plugin and Content Manager, then select it again, pick version ${v} in its list of versions and click Install.`;
}

function onMasterKicad(kicad) {
  return !!kicad && cmpTuple(kicadVersionTuple(kicad, 0), SWIG_REMOVED_FROM) >= 0;
}

/**
 * The by-hand swap from a working SWIG install to IPC build `v`. Before KiCad 11 the SWIG
 * version still runs, so the swap can wait for the upgrade; on master (10.99) it is due now.
 */
function swapStepsFor(v, kicad) {
  if (onMasterKicad(kicad)) return manualInstallSteps(v, `KiCad ${kicad} already marks SWIG plugins incompatible. Now`);
  return `You can keep the version you have until you upgrade KiCad. ${manualInstallSteps(v)}`;
}

/** What to do with a SWIG install once KiCad is upgraded, given the IPC build to end up with. */
function afterUpgradeText(have, target, v) {
  const later = pcmOffersUpdate(have, target);
  if (later.offered) return 'After you upgrade KiCad, update the plugin in its Plugin and Content Manager.';
  if (later.why === 'status') {
    return `After you upgrade KiCad, its Plugin and Content Manager will still not offer a ${target.status} version as an update to ${have?.status ? `a ${have.status}` : 'your'} install. ${manualInstallSteps(v, 'Then')}`;
  }
  if (later.why === 'not-newer') {
    return `After you upgrade KiCad, its Plugin and Content Manager will not offer it as an update, because it is not newer than your installed version. ${manualInstallSteps(v, 'Then')}`;
  }
  return `After you upgrade KiCad, install version ${v} in its Plugin and Content Manager.`;
}

/**
 * For an installed IPC version: a reason it may not be "IPC declared" on the chosen KiCad,
 * or null. KiCad 8 cannot run IPC plugins, and a declared range that leaves out the chosen
 * KiCad means the file or the version choice does not add up.
 */
function installedIpcProblem(installedVersion, kicad) {
  if (!kicad) return null;
  if (!kicadHasIpcApi(kicad)) return `${noIpcApiText(kicad)}. Check which KiCad version you run (Help > About KiCad).`;
  const fit = rangeAdmitsKicad(installedVersion, kicad);
  if (fit === 'no' || fit === 'unknown') {
    return `Your installed version declares ${rangeText(installedVersion)}, which does not include the KiCad ${kicad} chosen above. Check which KiCad version you run (Help > About KiCad) and which folder the file came from.`;
  }
  return null;
}

/**
 * Decide one user row. `entry` is an installed plugin (from installed_packages.json)
 * or a pasted match. `row` is the board row for the same identifier, or null.
 * Only structured metadata decides; free text never makes a row look better.
 */
export function userVerdict({ entry = null, row = null, source = 'file', how = 'identifier', os = null, kicad = null }) {
  const notes = [];
  const installed = entry ? entry.installed_runtime : null; // null when the user pasted ids
  if (entry?.notes) for (const n of entry.notes) notes.push(NOTE_TEXT[n] || n);
  if (how === 'case') notes.push('Matched ignoring upper/lower case. Check that this is the plugin you meant.');
  if (how === 'name') notes.push('Matched by plugin name. Check that this is the plugin you meant.');
  if (entry && entry.repository_name && entry.repository_name !== '<unknown>' && entry.repository_name !== OFFICIAL_REPOSITORY_NAME && entry.repository_id !== OFFICIAL_REPOSITORY_ID) {
    notes.push(`Installed from "${entry.repository_name}", not the official repository. The official index status may not match your copy.`);
  }
  if (entry?.duplicates) notes.push(`Listed ${entry.duplicates + 1} times in the file.`);

  let category;
  let reason;
  let qualifier = null; // e.g. "testing only", shown next to "IPC build in index"
  let ipcBuild = null; // the IPC build KiCad 11 would use here, for a row with status "ipc"
  let inferredSwig = false; // "Update needed" worked out from the KiCad version chosen, not read from a file
  let ipcConfirm = false; // Check: an IPC build is in the index, but the installed version is not known
  const status = row ? row.status : 'not-in-index';
  const fuzzy = how === 'case' || how === 'name';

  if (status === 'swig') {
    category = 'no-ipc';
    reason = row.flags?.includes('no-versions')
      ? 'The official index lists no versions for this plugin (it may have been delisted), so there is no IPC build to update to.'
      : `No IPC build in the official index (newest: ${row.latest?.version ?? '?'}).`;
  } else if (status === 'ipc') {
    // The IPC build KiCad 11 would install on this system: the newest usable one whose
    // platform list covers the chosen OS (or covers every OS when none is chosen).
    const usable = usableIpcBuilds(row);
    const target = usable.find((x) => coversOs(x, os)) || null;
    const v = target?.version ?? '?';
    ipcBuild = target?.version ?? null;
    if (!target) {
      const plats = [...new Set(usable.flatMap((x) => platformsOf(x)))];
      const vs = usable.slice(0, 3).map((x) => x.version).join(', ') || '?';
      const one = usable.length <= 1;
      const builds = one ? `The IPC build (${vs}) is` : `The IPC builds (${vs}) are`;
      if (os && installed !== 'ipc') {
        // KiCad 11 on this OS is sure not to offer any IPC build. The same rule holds for a
        // SWIG install, an install whose runtime is unknown and a pasted identifier: the
        // Plugin and Content Manager on this OS could not have installed the IPC build either.
        category = 'no-ipc';
        const have = isSwigInstall(installed)
          ? `Your installed ${entry.installed_version?.version ?? 'version'} is SWIG. `
          : entry
            ? 'The runtime of your installed version is unknown. '
            : '';
        const copy = entry ? '' : `, and a copy installed through the Plugin and Content Manager on ${os} is not an IPC build`;
        reason = `${have}${builds} declared only for ${plats.join(', ')}, not ${os}, so KiCad 11 on ${os} will not offer ${one ? 'it' : 'them'}${copy}. Counted as no IPC build. Check with the author.`;
      } else {
        category = 'check';
        reason = os
          ? `${builds} declared only for ${plats.join(', ')}, not ${os}.`
          : `${builds} declared only for ${plats.join(', ')}. Choose your system above to check ${one ? 'it' : 'them'}.`;
      }
    } else if (isSwigInstall(installed)) {
      category = 'update';
      const have = entry.installed_version;
      const start = `An IPC build (${v}) is in the index, but your installed ${have?.version ?? 'version'} is SWIG.`;
      const offer = pcmOffersUpdate(have, target, kicad);
      if (!kicadHasIpcApi(kicad)) {
        // KiCad 8 or older: no IPC build can run, so never suggest changing a working plugin now.
        reason = `${start} ${noIpcApiText(kicad)}, so there is nothing to change while you stay on KiCad ${kicad}. ${afterUpgradeText(have, target, v)}`;
      } else if (offer.offered) {
        reason = onMasterKicad(kicad)
          ? `${start} KiCad ${kicad} already marks SWIG plugins incompatible. Update it in the Plugin and Content Manager.`
          : `${start} Update it in the Plugin and Content Manager before you upgrade.`;
        const cand = pcmUpdateCandidate(have, row.versions, { kicad, os });
        if (cand && cand.version !== target.version && !usable.includes(cand)) {
          notes.push(`The Plugin and Content Manager may offer version ${cand.version} as the update instead, because it is newer${cand.runtime === 'ipc' ? '' : ' and is not an IPC build'}. Make sure you end up with ${v}.`);
        }
        if (entry.pinned) notes.push('This package is pinned, so KiCad will not offer the update until you unpin it.');
      } else if (offer.why === 'kicad-version') {
        // The running KiCad cannot install this build at all, so never suggest uninstalling
        // a working plugin now. Say what to do after the upgrade instead.
        reason = `${start} That build declares ${rangeText(target)}, so the Plugin and Content Manager in KiCad ${kicad} will not offer it, and there is nothing to change while you stay on KiCad ${kicad}. ${afterUpgradeText(have, target, v)}`;
      } else if (offer.why === 'status') {
        reason = `${start} The IPC build is marked ${target.status}, and the Plugin and Content Manager does not offer a ${target.status} version as an update to ${have?.status ? `a ${have.status}` : 'your'} install. ${swapStepsFor(v, kicad)}`;
      } else if (offer.why === 'not-newer') {
        reason = `${start} The IPC build is not newer than your installed version, so the Plugin and Content Manager will not offer it as an update. ${swapStepsFor(v, kicad)}`;
      } else {
        reason = `${start} ${swapStepsFor(v, kicad)}`;
      }
    } else if (installed === 'ipc' && !(entry.notes || []).includes('installed-ipc-range-excludes-11') && !fuzzy && !installedIpcProblem(entry.installed_version, kicad)) {
      category = 'ipc-declared';
      reason = `Your installed ${entry.installed_version?.version ?? 'version'} and the index both declare runtime "ipc".`;
    } else if (installed === 'ipc') {
      category = 'check';
      const problem = installedIpcProblem(entry.installed_version, kicad);
      reason = problem ? `Your installed version declares "ipc". ${problem}` : `Your installed version declares "ipc", but see the note below.`;
    } else {
      // Pasted identifiers (the installed version is not known), or a file entry whose installed
      // runtime is unknown.
      const forMe = usable.filter((x) => coversOs(x, os));
      // Can the KiCad chosen above install (and run) any IPC build KiCad 11 would use here?
      const installableNow = !kicad || (kicadHasIpcApi(kicad) && forMe.some((x) => compatibleOn(x, kicad, os) !== 'no'));
      const after = `After you upgrade KiCad, update the plugin to version ${v} in its Plugin and Content Manager. If the update is not offered, uninstall the plugin, then select it again, pick version ${v} in its list of versions and click Install.`;
      if (!installableNow) {
        // The copy the user has now cannot be that build, so never show "IPC build in index"
        // and "make sure you have installed that version" here.
        const anyIpcNow = kicadHasIpcApi(kicad) && (row.versions || []).some((x) => x && x.runtime === 'ipc' && compatibleOn(x, kicad, os) !== 'no');
        const why = kicadHasIpcApi(kicad)
          ? `it declares ${rangeText(target)}, so the Plugin and Content Manager in KiCad ${kicad} will not install it`
          : noIpcApiText(kicad);
        if (!entry && !anyIpcNow) {
          category = 'update';
          inferredSwig = true;
          const now = kicadHasIpcApi(kicad)
            ? `The index has no IPC build KiCad ${kicad} can install, so a copy installed through its Plugin and Content Manager is SWIG.`
            : `Any copy that runs in KiCad ${kicad} is SWIG.`;
          reason = `An IPC build (${v}) is in the index, but ${why}. ${now} There is nothing to change while you stay on KiCad ${kicad}. ${after}`;
        } else {
          category = 'check';
          const older = anyIpcNow ? ` KiCad ${kicad} can install an older IPC build, but KiCad 11 would not use it.` : '';
          reason = `An IPC build (${v}) is in the index, but ${why}, so the copy you have now is not that build.${older} Check which version you have installed. ${after}`;
        }
      } else {
        // The installed version is not known (a paste never shows it; a file entry whose runtime
        // is unknown does not say). The copy may be any version in the index, SWIG ones too, so
        // there is no calm result here: it is a Check that names the IPC builds to confirm.
        category = 'check';
        ipcConfirm = true;
        reason = confirmIpcReason(row, forMe, entry);
        if (kicad && compatibleOn(target, kicad, null) === 'no') {
          notes.push(`That build declares ${rangeText(target)}, so you can only install it after you upgrade from KiCad ${kicad}.`);
        }
        // The IPC builds this system could install are all testing (or development) builds.
        if (!forMe.some((x) => x.status === 'stable')) qualifier = `${[...new Set(forMe.map((x) => x.status || 'no status'))].join(' or ')} only`;
      }
    }
    if (target && kicad && rangeAdmitsKicad(target, kicad) === 'patch') {
      notes.push(`The IPC build declares ${rangeText(target)}. Whether your KiCad ${kicad} release can install it depends on its exact version (Help > About KiCad).`);
    }
    if (target && (target.status === 'testing' || target.status === 'development')) notes.push('The IPC build is marked testing or development.');
  } else if (status === 'ipc-check' || status === 'unknown') {
    if (isSwigInstall(installed)) {
      // The installed copy is SWIG and the index has nothing KiCad 11 is sure to offer:
      // count it as at risk, not as "we cannot tell".
      category = 'no-ipc';
      const have = entry.installed_version?.version ?? 'version';
      reason =
        status === 'ipc-check'
          ? `Your installed ${have} is SWIG. The index has an IPC build (${row.ipc_version?.version ?? '?'}), but its declared KiCad range or status means KiCad 11.0 may not offer it, so it is counted as no IPC build. Check with the author.`
          : `Your installed ${have} is SWIG, and the index entry declares a runtime value KiCad does not recognise, so there is no IPC build KiCad can use. Check with the author.`;
    } else if (!entry && !(kicadHasIpcApi(kicad) && (row.versions || []).some((x) => x && x.runtime === 'ipc' && compatibleOn(x, kicad, os) !== 'no'))) {
      // Pasted identifiers, the same rule as a SWIG install in the file: the KiCad and system
      // chosen above cannot install any IPC build in the index, so a copy installed through
      // the Plugin and Content Manager is SWIG to KiCad, and KiCad 11 may not offer an IPC build.
      category = 'no-ipc';
      if (status === 'unknown') {
        reason = 'No version in the index declares runtime "ipc", and one declares a runtime value KiCad does not recognise, which KiCad reads as SWIG. So a copy installed through the Plugin and Content Manager is SWIG to KiCad. Counted as no IPC build. Check with the author.';
      } else {
        const where = [kicad ? `KiCad ${kicad}` : null, os ? `on ${os}` : null].filter(Boolean).join(' ') || 'your KiCad';
        const why = kicadHasIpcApi(kicad) ? `the Plugin and Content Manager in ${where}, as chosen above, will not install any IPC build in the index` : noIpcApiText(kicad);
        reason = `The index has an IPC build (${row.ipc_version?.version ?? '?'}), but ${why}, so a copy installed through it is SWIG. The IPC build's declared KiCad range or status also means KiCad 11.0 may not offer it. Counted as no IPC build. Check with the author.`;
      }
    } else {
      category = 'check';
      reason = STATUS[status].explain;
    }
  } else {
    // Not in the official index.
    if (isSwigInstall(installed)) {
      category = 'no-ipc';
      reason = 'Not in the official index. Your installed copy is SWIG according to its own metadata.';
    } else if (installed === 'ipc' && !(entry.notes || []).includes('installed-ipc-range-excludes-11') && !installedIpcProblem(entry.installed_version, kicad)) {
      category = 'ipc-declared';
      qualifier = 'not in the official index';
      reason = 'Not in the official index. Your installed copy declares runtime "ipc" in its own metadata; nothing else we have describes it.';
    } else if (installed === 'ipc') {
      category = 'check';
      const problem = installedIpcProblem(entry.installed_version, kicad);
      reason = `Not in the official index. Your installed copy declares runtime "ipc" in its own metadata. ${problem || 'See the note below.'}`;
    } else {
      category = 'check';
      reason = 'Not in the official index and no usable metadata. Check with the author.';
    }
  }
  return { category, reason, notes, status, qualifier, ipcBuild, inferredSwig, ipcConfirm };
}

/** "KiCad 6.0 or newer"-style range text for a list of versions: once when they share it. */
function versionsWithRanges(list) {
  const ranges = [...new Set(list.map(rangeText))];
  if (ranges.length === 1) return `${list.map((x) => x.version).join(', ')} (${list.length === 1 ? 'declared for' : 'each declared for'} ${ranges[0]})`;
  return list.map((x) => `${x.version} (${rangeText(x)})`).join(', ');
}

/** How KiCad reads a version summary's runtime, in words, for a version that is not IPC. */
function nonIpcRuntimeText(v) {
  if (v.runtime === null || v.runtime === undefined) return 'no runtime, which KiCad reads as SWIG';
  if (v.runtime === 'swig') return 'runtime swig';
  return `runtime ${JSON.stringify(String(v.runtime))}, which KiCad reads as SWIG`;
}

/**
 * The reason on a Check row for a plugin with an IPC build in the index whose installed version
 * is not known: the IPC builds to confirm (with their declared KiCad range), the newest version
 * in the index that is not an IPC build, and how to confirm which version is installed.
 */
function confirmIpcReason(row, builds, entry) {
  const shown = builds.slice(0, 4);
  const older = builds.length - shown.length;
  const more = older ? `, and ${older} older IPC ${plural(older, 'build', 'builds')}` : '';
  const parts = [`IPC ${plural(builds.length, 'build', 'builds')} in the index: ${versionsWithRanges(shown)}${more}.`];
  const nonIpc = (Array.isArray(row?.versions) ? row.versions : []).filter((x) => x && x.runtime !== 'ipc');
  if (nonIpc.length) {
    parts.push(`The index also lists versions that are not IPC builds (newest: ${nonIpc[0].version}, ${nonIpcRuntimeText(nonIpc[0])}), so the copy you have may be one of those.`);
  }
  if (!entry) {
    parts.push(
      "A paste cannot show which version you have installed. To confirm, open KiCad's Plugin and Content Manager, find this plugin in its Installed tab and check that its version is one of the IPC builds above; or drop your installed_packages.json here instead, which records the installed version and its runtime.",
    );
  } else {
    parts.push(
      "Your installed_packages.json does not record an installed version we can read for this entry (see the note below), so we cannot tell whether your copy is one of those builds. To confirm, find this plugin in the Plugin and Content Manager's Installed tab and check its version. If it is not listed there, it was copied in by hand; installing it through the Plugin and Content Manager is how to get one of the IPC builds above.",
    );
  }
  return parts.join(' ');
}

/** The label for a user row's result, e.g. "Check: IPC build in index (testing only), confirm your installed version". */
export function userCategoryLabel(it) {
  if (it?.ipcConfirm) return `Check: IPC build in index${it.qualifier ? ` (${it.qualifier})` : ''}, confirm your installed version`;
  const base = USER_CATEGORY[it?.category]?.label ?? 'Check';
  return it?.qualifier ? `${base} (${it.qualifier})` : base;
}

/**
 * The bucket a user row is counted in: its category when that is one of USER_CATEGORY,
 * "unmatched" for a row not tied to a plugin, and "check" for anything else (a category with
 * no entry in USER_CATEGORY), so every row is counted somewhere and none is left out.
 */
export function userBucket(it) {
  if (isUnmatchedItem(it)) return 'unmatched';
  return typeof it?.category === 'string' && hasOwn(USER_CATEGORY, it.category) ? it.category : 'check';
}

/**
 * Count a user's rows by bucket: one count per USER_CATEGORY key, plus `unmatched` (rows not
 * tied to a plugin), `skipped` (pasted lines skipped as listing noise) and `total` (rows tied
 * to a plugin, the "of your N plugins"). The USER_CATEGORY counts always add up to `total`.
 */
export function countUserBuckets(items, skipped = 0) {
  const counts = { total: 0, unmatched: 0, skipped: Array.isArray(skipped) ? skipped.length : Number(skipped) || 0 };
  for (const k of Object.keys(USER_CATEGORY)) counts[k] = 0;
  // Sub-counts used only for wording; they are not buckets and are not added to the total.
  counts['update-inferred'] = 0;
  counts['update-inferred-path'] = 0;
  counts['check-ipc-confirm'] = 0;
  counts['ipc-declared-unlisted'] = 0;
  for (const it of items) {
    const b = userBucket(it);
    counts[b] += 1;
    if (b !== 'unmatched') counts.total += 1;
    if (b === 'update' && it.inferredSwig) counts['update-inferred'] += 1;
    if (b === 'update' && it.inferredSwig && it.kicadFrom === 'path') counts['update-inferred-path'] += 1;
    if (b === 'check' && it.ipcConfirm) counts['check-ipc-confirm'] += 1;
    if (b === 'ipc-declared' && it.status === 'not-in-index') counts['ipc-declared-unlisted'] += 1;
  }
  return counts;
}

/** The parts after the headline's lead: one part gives ", and a"; more give ", a, b, and c". */
function andList(parts) {
  if (!parts.length) return '';
  if (parts.length === 1) return `, and ${parts[0]}`;
  return `, ${parts.slice(0, -1).join(', ')}, and ${parts[parts.length - 1]}`;
}

/**
 * The headline of a user check, built from countUserBuckets() alone. It names the "no IPC
 * build" count, then every other category with rows in it (in USER_CATEGORY order), then the
 * rows we could not match and the lines that were skipped, so every row is accounted for and
 * a list of at-risk rows can never read as "0 of your N plugins have no IPC build" alone.
 * Returns { headline, parts }: parts lists each bucket named, with its count.
 */
export function userHeadline(counts, asOf) {
  const parts = [];
  const entries = (n) => `${n} ${plural(n, 'entry', 'entries')}`;
  let headline;
  if (counts.total === 0 && counts.unmatched === 0) {
    headline = 'No plugins found in what you gave, so nothing was checked.';
  } else if (counts.total === 0) {
    headline = `None of the ${entries(counts.unmatched)} you gave matched a plugin in the official index, so nothing was checked.`;
    parts.push({ bucket: 'unmatched', n: counts.unmatched });
  } else {
    const nNo = counts['no-ipc'];
    const lead = counts.total === 1 ? `Of your 1 plugin, ${nNo} ${plural(nNo, 'has', 'have')}` : `${nNo} of your ${counts.total} plugins ${plural(nNo, 'has', 'have')}`;
    parts.push({ bucket: 'no-ipc', n: nNo });
    const more = [];
    for (const [k, c] of Object.entries(USER_CATEGORY)) {
      if (k === 'no-ipc' || !counts[k]) continue;
      more.push(c.headline(counts[k], counts));
      parts.push({ bucket: k, n: counts[k] });
    }
    const u = counts.unmatched;
    const rest = u
      ? ` We could not match ${entries(u)} you gave to a plugin. ${plural(u, 'It is', 'They are')} not counted here and ${plural(u, 'is', 'are')} listed separately, so check ${plural(u, 'it', 'them')}.`
      : '';
    if (u) parts.push({ bucket: 'unmatched', n: u });
    headline = `${lead} no IPC build in the index as of ${asOf}${andList(more)}; index status is what authors declared, not a test.${rest}`;
  }
  const s = counts.skipped;
  if (s) {
    headline += ` ${s} pasted ${plural(s, 'line was', 'lines were')} skipped as ${plural(s, 'a listing header or a tree entry', 'listing headers or tree entries')} and ${plural(s, 'is', 'are')} not counted; ${plural(s, 'it is', 'they are')} listed below the results, so check ${plural(s, 'it', 'them')}.`;
    parts.push({ bucket: 'skipped', n: s });
  }
  return { headline, parts };
}

/**
 * Plain-English summary for a user's list. Never says "ready".
 * `kicad` is the KiCad version the update advice was worked out for, if known.
 * Only rows tied to a plugin are counted in "of your N plugins". Rows that could not be
 * matched (isUnmatchedItem) are never part of that total; the headline says how many there
 * are and that they need a check (see userHeadline, which names every bucket), and the page lists them separately.
 * `skipped` is the list (or the number) of pasted lines skipped as listing noise; when there
 * are any, a line says how many, so a skipped line is never only in a collapsed list.
 */
export function summarizeUser(items, asOf, { kicad = null, skipped = 0 } = {}) {
  const counts = countUserBuckets(items, skipped);
  const { unmatched } = counts;
  const nSkipped = counts.skipped;
  const { headline, parts } = userHeadline(counts, asOf);
  const lines = [];
  if (counts.total === 0 && unmatched > 0) {
    lines.push(`${unmatched === 1 ? 'It is' : 'They are'} listed under "could not match", so you can check ${unmatched === 1 ? 'it' : 'them'}.`);
    lines.push('Paste plugin identifiers (like com.github.yaqwsx.kikit), plugin folder names from 3rdparty/plugins, or the whole installed_packages.json.');
  } else if (counts.total > 0) {
    if (counts.update) {
      const inferred = counts['update-inferred'];
      const fromPath = counts['update-inferred-path'];
      const known = counts.update - inferred;
      // Rows worked out for a KiCad version folder named in a pasted path, not the version chosen.
      const pathRows = items.some((it) => !isUnmatchedItem(it) && it.kicadFrom === 'path');
      const worked = pathRows
        ? ` (worked out for the KiCad version folder named in your paste where there is one${kicad ? `, otherwise for KiCad ${kicad}, the version chosen on the page` : ''}; each such row says so)`
        : kicad
          ? ` (worked out for KiCad ${kicad}, the version chosen on the page)`
          : '';
      const how = `Each row says when and how to update${worked}.`;
      if (known) lines.push(`${known} ${known === 1 ? 'has' : 'have'} an IPC build in the index, but the version you have installed is SWIG. ${how}`);
      if (inferred) {
        const src = inferredFrom(inferred, fromPath);
        const who = !fromPath ? 'the KiCad version you chose' : fromPath >= inferred ? 'the KiCad version named in your paste' : 'the KiCad version you chose (or the one named in your paste)';
        lines.push(
          `${inferred} ${inferred === 1 ? 'has' : 'have'} an IPC build in the index that ${who} cannot install, so a copy installed through its Plugin and Content Manager is likely SWIG. We inferred this from ${src}; we cannot see which version you have installed. ${how}`,
        );
      }
    }
    const confirm = counts['check-ipc-confirm'];
    const otherChecks = counts.check - confirm;
    if (otherChecks) lines.push(`${otherChecks} need${otherChecks === 1 ? 's' : ''} a manual check (see the notes on each row).`);
    if (confirm) {
      lines.push(
        `${confirm} ${confirm === 1 ? 'has' : 'have'} an IPC build in the index, but we cannot see which version you have installed, so ${confirm === 1 ? 'it is' : 'they are'} counted as Check. Confirm each one: find it in the Installed tab of KiCad's Plugin and Content Manager and compare its version with the IPC builds its row names, or drop your installed_packages.json here, which records the installed version and its runtime.`,
      );
    }
    const unlisted = counts['ipc-declared-unlisted'];
    const listed = counts['ipc-declared'] - unlisted;
    if (listed) lines.push(`${listed} declare${listed === 1 ? 's' : ''} runtime "ipc" in both the index and your installed version.`);
    if (unlisted) {
      lines.push(`${unlisted} ${unlisted === 1 ? 'is' : 'are'} not in the official index; ${unlisted === 1 ? 'its' : 'their'} installed copy declares runtime "ipc" in its own metadata, which nothing else we have checks.`);
    }
  }
  if (nSkipped) lines.push(skippedLine(nSkipped));
  // Folder-only entries (KiCad found a 3rdparty/plugins folder without metadata) that are not
  // in the index stay out of the total, but are named here as needing a manual check.
  const folders = items.filter((it) => isUnmatchedItem(it) && it.folderOnly).length;
  if (folders) {
    lines.push(`${folders === 1 ? '1 entry we could not match is a folder' : `${folders} entries we could not match are folders`} KiCad found in 3rdparty/plugins without metadata, usually copied there by hand. ${folders === 1 ? 'It needs' : 'They need'} a manual check with the author.`);
  }
  if (kicad && !kicadHasIpcApi(kicad)) {
    lines.push(`You chose KiCad ${kicad}. ${noIpcApiText(kicad)}, so a plugin can only move to an IPC build after you upgrade to KiCad 9.0 or newer.`);
  }
  lines.push(
    'Plugins you copied by hand into KiCad\'s scripting/plugins folder (beside 3rdparty in your KiCad user folder) are not in installed_packages.json and are not checked here. KiCad\'s development branch (the future KiCad 11) has dropped SWIG support for those too. Folders copied by hand into 3rdparty/plugins do appear in installed_packages.json, as entries with no metadata, and the file check lists them as entries to check.',
  );
  return { counts, headline, lines, parts };
}

function oneLine(s) {
  return cleanText(s).replace(/\s+/g, ' ').trim();
}

/** "Check: IPC build range" for an alternative's own live index status, or null if unknown. */
function altStatusText(a) {
  if (!a || !a.identifier || a.index_status === undefined) return null;
  if (a.index_status === 'not-in-index' || a.index_status === null) return 'not in the official index';
  if (typeof a.index_status !== 'string' || !hasOwn(STATUS, a.index_status)) return 'unknown';
  return `${STATUS[a.index_status].label}${typeof a.index_limit === 'string' && a.index_limit ? ` (${a.index_limit})` : ''}`;
}

/**
 * Text a forum helper can paste. It keeps the caveats the page shows next to each
 * alternative (how much it covers, when it was checked, its own index status, its note),
 * and labels issue links as what they are: open issues or PRs whose title matched.
 * Rows that could not be matched come last, under their own heading, outside the total.
 */
export function userReportText(items, summary, asOf, { skipped = [] } = {}) {
  const out = [];
  out.push(`SWIG Cliff check (index as of ${asOf})`);
  out.push(summary.headline);
  for (const l of summary.lines) out.push(`- ${l}`);
  out.push('');
  const order = Object.keys(USER_CATEGORY);
  const counted = items.filter((it) => !isUnmatchedItem(it));
  const unmatched = items.filter(isUnmatchedItem);
  const sorted = [...counted].sort((a, b) => order.indexOf(a.category) - order.indexOf(b.category) || a.name.localeCompare(b.name));
  for (const it of sorted) {
    out.push(`[${userCategoryLabel(it)}] ${it.name} (${it.identifier || it.input}): ${it.reason}`);
    for (const n of it.notes || []) out.push(`    note: ${n}`);
    for (const i of Array.isArray(it.porting) ? it.porting : []) {
      out.push(`    open ${i.is_pr ? 'PR' : 'issue'} #${i.number} (title mentions IPC, SWIG or KiCad 11): ${i.url}`);
    }
    for (const a of Array.isArray(it.alternatives) ? it.alternatives : []) {
      const meta = [a.kind, a.covers ? `covers ${a.covers}` : null, a.checked ? `checked ${a.checked}` : null].filter(Boolean).join(', ');
      out.push(`    maybe: ${oneLine(a.name)} (${meta}) ${a.url}`);
      const st = altStatusText(a);
      if (st) out.push(`        its own index status now: ${st}`);
      if (a.note) out.push(`        ${oneLine(a.note)}`);
    }
  }
  if (unmatched.length) {
    if (sorted.length) out.push('');
    out.push(`Could not match, not counted above (${unmatched.length}); check these:`);
    for (const it of unmatched) {
      out.push(`[Check] ${oneLine(it.input || it.name || it.identifier || '?')}: ${it.reason}`);
      for (const n of it.notes || []) out.push(`    note: ${n}`);
    }
  }
  if (Array.isArray(skipped) && skipped.length) {
    // The summary lines above already give the count; list the lines themselves so a reader
    // of the copied text can check them too.
    out.push('');
    if (!summary.lines.some((l) => /skipped as (?:a )?listing header/.test(l))) out.push(`- ${skippedLine(skipped.length)}`);
    out.push(`Skipped as listing headers, not counted (${skipped.length}):`);
    const MAX = 40;
    for (const x of skipped.slice(0, MAX)) out.push(`    ${oneLine(x.line).slice(0, 200)} (${SKIP_TEXT[x.why] || x.why})`);
    if (skipped.length > MAX) out.push(`    ... and ${skipped.length - MAX} more`);
  }
  return out.join('\n');
}

// ---------------------------------------------------------------- history

export function upsertHistory(history, entry) {
  const list = Array.isArray(history) ? history.filter((h) => h && h.date !== entry.date) : [];
  const existing = Array.isArray(history) ? history.find((h) => h && h.date === entry.date) : null;
  // A nightly snapshot replaces a backfilled one for the same day, never the reverse.
  if (existing && existing.source === 'nightly' && entry.source !== 'nightly') return history;
  list.push(entry);
  list.sort((a, b) => a.date.localeCompare(b.date));
  return list;
}

export function historyEntry(counts, date, source, extra = {}) {
  return {
    date,
    source,
    plugins: counts.plugins,
    ipc: counts.ipc,
    swig: counts.swig,
    check: (counts['ipc-check'] ?? 0) + (counts.unknown ?? 0),
    ...extra,
  };
}

// ---------------------------------------------------------------- dates

export function daysBetween(isoA, isoB) {
  const a = Date.parse(isoA);
  const b = Date.parse(isoB);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.floor((b - a) / 86400000);
}
