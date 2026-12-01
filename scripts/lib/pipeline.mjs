// Turns a fetched PCM index (plus last night's data) into data.json, history.json and
// first-seen.json. Pure functions: all network and file access lives in the callers.

import { createHash } from 'node:crypto';
import { buildBoard, historyEntry, upsertHistory, TARGET_LABEL } from '../../js/core.mjs';
import { repoKey } from './github.mjs';

export const DATA_SCHEMA = 1;

export function sha256Hex(text) {
  return createHash('sha256').update(text).digest('hex');
}

export function versionKey(identifier, version) {
  return `${identifier}@${version}`;
}

/** Record the first date each plugin version was seen in the index. */
export function updateFirstSeen(firstSeen, rows, date) {
  const out = {
    meta: { ...(firstSeen?.meta || {}) },
    versions: { ...(firstSeen?.versions || {}) },
  };
  if (!out.meta.earliest_snapshot || date < out.meta.earliest_snapshot) out.meta.earliest_snapshot = date;
  for (const r of rows) {
    for (const v of r.versions) {
      const k = versionKey(r.identifier, v.version);
      if (!out.versions[k] || date < out.versions[k]) out.versions[k] = date;
    }
  }
  return out;
}

function firstSeenFor(firstSeen, identifier, version) {
  if (!version) return null;
  const d = firstSeen?.versions?.[versionKey(identifier, version)];
  if (!d) return null;
  return { date: d, on_or_before: d === firstSeen?.meta?.earliest_snapshot };
}

/**
 * Merge fresh GitHub results with last night's values. A repo we could not refresh
 * keeps its old numbers (and old fetched_at), so a rate limit never blanks the board.
 */
export function mergeGithub(row, fresh, previousRow) {
  if (!row.repo || row.repo.host !== 'github') return null;
  const key = repoKey(row.repo);
  const prev = previousRow?.github && previousRow.repo && repoKey(previousRow.repo) === key ? previousRow.github : null;
  const f = fresh ? fresh.get(key) : undefined;
  if (!f) return prev || null;
  if (f.not_found) return { not_found: true, fetched_at: f.fetched_at, issues: [] };
  const merged = {
    full_name: f.full_name,
    url: f.url,
    stars: f.stars,
    pushed_at: f.pushed_at,
    archived: f.archived,
    fork: f.fork,
    fetched_at: f.fetched_at,
    issues: f.issues_fetched_at ? f.issues : prev?.issues || [],
    issues_fetched_at: f.issues_fetched_at || prev?.issues_fetched_at || null,
  };
  if (f.moved_from) merged.moved_from = f.moved_from;
  return merged;
}

/**
 * Build the outputs. `index` is the parsed packages JSON; `source` describes where it
 * came from. Throws if the result looks broken compared with last night.
 */
export function buildOutputs({ index, source, previous = null, history = [], firstSeen = null, github = null, now, force = false }) {
  const generatedAt = now;
  const date = generatedAt.slice(0, 10);
  const { rows, other, counts } = buildBoard(index);
  if (counts.plugins === 0) throw new Error('The index has no plugins; refusing to write an empty board.');
  const prevCount = previous?.counts?.plugins;
  if (!force && Number.isFinite(prevCount) && prevCount > 20 && counts.plugins < prevCount * 0.5) {
    throw new Error(`Plugin count fell from ${prevCount} to ${counts.plugins}; refusing to overwrite (use --force if this is real).`);
  }
  const fs2 = updateFirstSeen(firstSeen, rows, date);
  const prevById = new Map((previous?.plugins || []).map((p) => [p.identifier, p]));
  const plugins = rows.map((r) => {
    const out = { ...r };
    const gh = mergeGithub(r, github?.results, prevById.get(r.identifier));
    if (gh) out.github = gh;
    out.first_seen = {
      latest: firstSeenFor(fs2, r.identifier, r.latest?.version),
      ipc: firstSeenFor(fs2, r.identifier, r.ipc_version?.version),
    };
    return out;
  });
  const data = {
    schema: DATA_SCHEMA,
    generated_at: generatedAt,
    target_kicad: TARGET_LABEL,
    index: source,
    counts,
    github: github
      ? { complete: !!github.complete, errors: github.errors?.slice(0, 20) || [], fetched_at: generatedAt }
      : { complete: false, errors: ['GitHub enrichment skipped for this run; values are carried over from the previous run.'], fetched_at: previous?.github?.fetched_at || null },
    plugins,
    other_packages: other,
  };
  const newHistory = upsertHistory(history, historyEntry(counts, date, 'nightly', { index_updated: source?.update_time_utc || null }));
  return { data, history: newHistory, firstSeen: fs2 };
}
