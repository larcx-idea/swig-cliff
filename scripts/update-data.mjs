#!/usr/bin/env node
// Nightly data job: fetch the official KiCad PCM index, classify every plugin for KiCad 11,
// add GitHub stars / last push / archived / open IPC-SWIG issue titles, and write data/*.json.
//
// Usage:
//   node scripts/update-data.mjs                 # live: index + GitHub (GITHUB_TOKEN optional)
//   node scripts/update-data.mjs --no-github     # index only, GitHub values carried over
//   node scripts/update-data.mjs --index-file test/fixtures/packages-v1.fixture.json --out /tmp/x --no-github
//   options: --out DIR (default data), --force (allow a big drop in plugin count), --now ISO

import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { OFFICIAL_REPOSITORY_URL } from '../js/core.mjs';
import { buildOutputs, sha256Hex } from './lib/pipeline.mjs';
import { enrichGithub } from './lib/github.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const UA = 'swig-cliff-data (+https://github.com/larcx-idea/swig-cliff)';
// KiCad 10.99 / 11 asks for the v2 repository format with this Accept header.
const ACCEPT_V2 = 'application/vnd.kicad.pcm.v2+json';
// Each request (including reading its body) is abandoned after this long, so a stalled
// server fails the job with a clear error instead of hanging until the job timeout.
export const FETCH_TIMEOUT_MS = 90_000;

function parseArgs(argv) {
  const a = { out: path.join(ROOT, 'data'), github: true, force: false, indexFile: null, now: null };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--no-github') a.github = false;
    else if (k === '--force') a.force = true;
    else if (k === '--out') a.out = path.resolve(argv[++i]);
    else if (k === '--index-file') a.indexFile = path.resolve(argv[++i]);
    else if (k === '--now') a.now = argv[++i];
    else if (k === '--help' || k === '-h') a.help = true;
    else throw new Error(`Unknown option ${k}`);
  }
  return a;
}

async function readJson(file, fallback) {
  if (!existsSync(file)) return fallback;
  return JSON.parse(await readFile(file, 'utf8'));
}

async function fetchText(url, accept) {
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA, ...(accept ? { Accept: accept } : {}) }, signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
    if (!res.ok) throw new Error(`GET ${url} -> ${res.status}`);
    return await res.text();
  } catch (e) {
    if (e?.name === 'TimeoutError' || e?.name === 'AbortError') throw new Error(`GET ${url} timed out after ${FETCH_TIMEOUT_MS / 1000} s`);
    throw e;
  }
}

export async function fetchIndex() {
  const repoText = await fetchText(OFFICIAL_REPOSITORY_URL, ACCEPT_V2);
  const repo = JSON.parse(repoText);
  const ref = repo.packages;
  if (!ref || typeof ref.url !== 'string') throw new Error('repository.json has no packages.url');
  let text = await fetchText(ref.url);
  let sha = sha256Hex(text);
  if (ref.sha256 && sha !== ref.sha256) {
    // The index and repository.json are updated together; retry once in case we raced it.
    await new Promise((r) => setTimeout(r, 15000));
    text = await fetchText(ref.url);
    sha = sha256Hex(text);
    if (sha !== ref.sha256) throw new Error(`packages sha256 mismatch: got ${sha}, repository.json says ${ref.sha256}. Not writing data.`);
  }
  return {
    index: JSON.parse(text),
    source: {
      repository_url: OFFICIAL_REPOSITORY_URL,
      packages_url: ref.url,
      sha256: sha,
      sha256_verified: !!ref.sha256,
      update_time_utc: ref.update_time_utc || null,
      schema_version: repo.schema_version || 1,
    },
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) {
    console.log('node scripts/update-data.mjs [--no-github] [--index-file FILE] [--out DIR] [--force] [--now ISO]');
    return;
  }
  const now = args.now || new Date().toISOString();
  let index;
  let source;
  if (args.indexFile) {
    const text = await readFile(args.indexFile, 'utf8');
    index = JSON.parse(text);
    source = { repository_url: null, packages_url: `file:${path.basename(args.indexFile)}`, sha256: sha256Hex(text), sha256_verified: false, update_time_utc: null, schema_version: null };
  } else {
    ({ index, source } = await fetchIndex());
  }
  await mkdir(args.out, { recursive: true });
  const dataFile = path.join(args.out, 'data.json');
  const historyFile = path.join(args.out, 'history.json');
  const firstSeenFile = path.join(args.out, 'first-seen.json');
  const previous = await readJson(dataFile, null);
  const history = await readJson(historyFile, []);
  const firstSeen = await readJson(firstSeenFile, null);

  let github = null;
  if (args.github) {
    const { buildBoard } = await import('../js/core.mjs');
    const repos = buildBoard(index).rows.filter((r) => r.repo?.host === 'github').map((r) => r.repo);
    const token = process.env.GITHUB_TOKEN || null;
    console.log(`GitHub: ${repos.length} repos, ${token ? 'with' : 'without'} a token`);
    github = await enrichGithub(repos, { token, now, log: (m) => console.log(`  ${m}`) });
    console.log(`GitHub: ${github.results.size} repos refreshed, complete=${github.complete}${github.errors.length ? `, errors: ${github.errors.join('; ')}` : ''}`);
  }

  const out = buildOutputs({ index, source, previous, history, firstSeen, github, now, force: args.force });
  await writeFile(dataFile, JSON.stringify(out.data, null, 1) + '\n');
  await writeFile(historyFile, JSON.stringify(out.history, null, 1) + '\n');
  await writeFile(firstSeenFile, JSON.stringify(out.firstSeen, null, 1) + '\n');
  const c = out.data.counts;
  console.log(`Wrote ${path.relative(process.cwd(), dataFile)}: ${c.plugins} plugins, ${c.ipc} IPC build in index, ${c.swig} no IPC build, ${c['ipc-check'] + c.unknown} check.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(`update-data: ${e.message}`);
    process.exit(1);
  });
}
