#!/usr/bin/env node
// One-off: rebuild the IPC-adoption trend from the git history of the official index
// (gitlab.com/kicad/addons/repository, file packages-v1.json). Takes the last commit of
// each ISO week since --since, applies today's KiCad 11 rule to what was declared then,
// and merges the counts into data/history.json (nightly entries always win). It also
// fills data/first-seen.json with the first snapshot in which each version appeared.
//
//   node scripts/backfill-history.mjs --since 2025-01-01 [--cache DIR] [--out data]

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildBoard, historyEntry, upsertHistory } from '../js/core.mjs';
import { updateFirstSeen } from './lib/pipeline.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const UA = 'swig-cliff-data (+https://github.com/larcx-idea/swig-cliff)';
const PROJECT = 'kicad%2Faddons%2Frepository';
const FILE = 'packages-v1.json';
// Each request (including reading its body) is abandoned after this long.
const FETCH_TIMEOUT_MS = 90_000;
const timeout = () => AbortSignal.timeout(FETCH_TIMEOUT_MS);

function parseArgs(argv) {
  const a = { since: '2025-01-01', cache: null, out: path.join(ROOT, 'data') };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--since') a.since = argv[++i];
    else if (argv[i] === '--cache') a.cache = path.resolve(argv[++i]);
    else if (argv[i] === '--out') a.out = path.resolve(argv[++i]);
    else throw new Error(`Unknown option ${argv[i]}`);
  }
  return a;
}

async function getJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: timeout() });
  if (!res.ok) throw new Error(`GET ${url} -> ${res.status}`);
  return res.json();
}

export function isoWeek(date) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  const day = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - day);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return `${d.getUTCFullYear()}-W${String(Math.ceil(((d - yearStart) / 86400000 + 1) / 7)).padStart(2, '0')}`;
}

/** Keep the newest commit of each ISO week, oldest week first. */
export function pickWeekly(commits, since) {
  const byWeek = new Map();
  for (const c of commits) {
    const d = new Date(c.committed_date);
    if (!(d >= new Date(since))) continue;
    const w = isoWeek(d);
    const cur = byWeek.get(w);
    if (!cur || new Date(cur.committed_date) < d) byWeek.set(w, c);
  }
  return [...byWeek.values()].sort((a, b) => new Date(a.committed_date) - new Date(b.committed_date));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const commits = [];
  for (let page = 1; page < 50; page++) {
    const list = await getJson(`https://gitlab.com/api/v4/projects/${PROJECT}/repository/commits?path=${FILE}&per_page=100&page=${page}`);
    commits.push(...list);
    if (list.length < 100) break;
  }
  const picked = pickWeekly(commits, args.since);
  console.log(`${commits.length} commits touch ${FILE}; using ${picked.length} weekly snapshots since ${args.since}`);
  if (args.cache) await mkdir(args.cache, { recursive: true });

  const historyFile = path.join(args.out, 'history.json');
  const firstSeenFile = path.join(args.out, 'first-seen.json');
  let history = existsSync(historyFile) ? JSON.parse(await readFile(historyFile, 'utf8')) : [];
  let firstSeen = existsSync(firstSeenFile) ? JSON.parse(await readFile(firstSeenFile, 'utf8')) : null;

  for (const c of picked) {
    const date = new Date(c.committed_date).toISOString().slice(0, 10);
    const cacheFile = args.cache ? path.join(args.cache, `${c.id}.json`) : null;
    let text;
    if (cacheFile && existsSync(cacheFile)) text = await readFile(cacheFile, 'utf8');
    else {
      // Before March 2026 the same index was published as packages.json.
      let res;
      try {
        for (const name of [FILE, 'packages.json']) {
          res = await fetch(`https://gitlab.com/kicad/addons/repository/-/raw/${c.id}/${name}`, { headers: { 'User-Agent': UA }, signal: timeout() });
          if (res.ok) break;
        }
        if (!res.ok) {
          console.warn(`  skip ${date} ${c.id.slice(0, 10)}: ${res.status}`);
          continue;
        }
        text = await res.text();
      } catch (e) {
        // A stalled or failed snapshot is skipped, never written as zero counts.
        console.warn(`  skip ${date} ${c.id.slice(0, 10)}: ${e.name === 'TimeoutError' ? `timed out after ${FETCH_TIMEOUT_MS / 1000} s` : e.message}`);
        continue;
      }
      if (cacheFile) await writeFile(cacheFile, text);
    }
    let board;
    try {
      board = buildBoard(JSON.parse(text));
    } catch (e) {
      console.warn(`  skip ${date}: ${e.message}`);
      continue;
    }
    history = upsertHistory(history, historyEntry(board.counts, date, 'backfill', { index_commit: c.id.slice(0, 10) }));
    firstSeen = updateFirstSeen(firstSeen, board.rows, date);
    const k = board.counts;
    console.log(`  ${date}  plugins ${k.plugins}  ipc ${k.ipc}  swig ${k.swig}  check ${k['ipc-check'] + k.unknown}`);
  }
  firstSeen.meta.note = 'Dates are the first weekly index snapshot (backfill) or nightly run in which a version appeared.';
  await mkdir(args.out, { recursive: true });
  await writeFile(historyFile, JSON.stringify(history, null, 1) + '\n');
  await writeFile(firstSeenFile, JSON.stringify(firstSeen, null, 1) + '\n');
  console.log(`Wrote ${history.length} history entries.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(`backfill-history: ${e.message}`);
    process.exit(1);
  });
}
