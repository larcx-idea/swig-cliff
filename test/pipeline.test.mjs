// Data job: outputs, history, first-seen dates, GitHub carry-over, and the offline CLI.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { buildOutputs, updateFirstSeen, mergeGithub, sha256Hex } from '../scripts/lib/pipeline.mjs';
import { enrichGithub, ISSUE_TITLE_RE, createClient } from '../scripts/lib/github.mjs';
import { upsertHistory, historyEntry } from '../js/core.mjs';
import { pickWeekly, isoWeek } from '../scripts/backfill-history.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const indexText = readFileSync(path.join(ROOT, 'test/fixtures/packages-v1.fixture.json'), 'utf8');
const index = JSON.parse(indexText);
const source = { packages_url: 'fixture', sha256: sha256Hex(indexText), update_time_utc: '2026-11-26 11:02:05' };

test('buildOutputs writes counts, history and first-seen', () => {
  const out = buildOutputs({ index, source, now: '2026-11-29T05:00:00.000Z' });
  assert.equal(out.data.counts.plugins, 24);
  assert.equal(out.data.target_kicad, '11.0');
  assert.equal(out.history.length, 1);
  assert.deepEqual(out.history[0], { date: '2026-11-29', source: 'nightly', plugins: 24, ipc: 8, swig: 9, check: 7, index_updated: '2026-11-26 11:02:05' });
  const p = out.data.plugins.find((x) => x.identifier === 'org.example.ipc-plain');
  assert.deepEqual(p.first_seen.latest, { date: '2026-11-29', on_or_before: true });
  assert.equal(out.data.github.complete, false, 'no GitHub run is reported as incomplete');
});

test('refuses to write an empty board or a sudden collapse in plugin count', () => {
  assert.throws(() => buildOutputs({ index: { packages: [] }, source, now: '2026-11-29T00:00:00Z' }), /no plugins/);
  const previous = { counts: { plugins: 116 } };
  assert.throws(() => buildOutputs({ index, source, previous, now: '2026-11-29T00:00:00Z' }), /fell from 116 to 24/);
  assert.equal(buildOutputs({ index, source, previous, now: '2026-11-29T00:00:00Z', force: true }).data.counts.plugins, 24);
  assert.throws(() => buildOutputs({ index: { nope: 1 }, source, now: '2026-11-29T00:00:00Z' }), /packages/);
});

test('first-seen keeps the earliest date and marks pre-history versions', () => {
  const rows = [{ identifier: 'a', versions: [{ version: '1' }] }];
  let fs = updateFirstSeen(null, rows, '2026-11-29');
  fs = updateFirstSeen(fs, [{ identifier: 'a', versions: [{ version: '1' }, { version: '2' }] }], '2026-12-01');
  assert.equal(fs.versions['a@1'], '2026-11-29');
  assert.equal(fs.versions['a@2'], '2026-12-01');
  fs = updateFirstSeen(fs, rows, '2025-01-03');
  assert.equal(fs.versions['a@1'], '2025-01-03');
  assert.equal(fs.meta.earliest_snapshot, '2025-01-03');
});

test('history: nightly entries win over backfill for the same day, list stays sorted', () => {
  let h = [];
  h = upsertHistory(h, historyEntry({ plugins: 2, ipc: 1, swig: 1, 'ipc-check': 0, unknown: 0 }, '2026-11-29', 'nightly'));
  h = upsertHistory(h, historyEntry({ plugins: 9, ipc: 9, swig: 0, 'ipc-check': 0, unknown: 0 }, '2026-11-29', 'backfill'));
  h = upsertHistory(h, historyEntry({ plugins: 1, ipc: 0, swig: 1, 'ipc-check': 0, unknown: 0 }, '2025-01-01', 'backfill'));
  assert.deepEqual(h.map((x) => [x.date, x.source, x.plugins]), [['2025-01-01', 'backfill', 1], ['2026-11-29', 'nightly', 2]]);
});

test('GitHub values carry over when a repo was not refreshed, and are dropped when the repo changes', () => {
  const row = { identifier: 'x', repo: { host: 'github', owner: 'o', name: 'r' } };
  const prevRow = { identifier: 'x', repo: { host: 'github', owner: 'o', name: 'r' }, github: { stars: 5, fetched_at: 'old', issues: [{ number: 1 }] } };
  assert.equal(mergeGithub(row, new Map(), prevRow).stars, 5);
  const fresh = new Map([['o/r', { full_name: 'o/r', stars: 7, fetched_at: 'new', issues: [] }]]);
  const merged = mergeGithub(row, fresh, prevRow);
  assert.equal(merged.stars, 7);
  assert.deepEqual(merged.issues, [{ number: 1 }], 'issues carried over when the issue search did not run');
  const moved = { identifier: 'x', repo: { host: 'github', owner: 'o', name: 'other' } };
  assert.equal(mergeGithub(moved, new Map(), prevRow), null);
  assert.equal(mergeGithub({ identifier: 'x', repo: { host: 'gitlab', owner: 'o', name: 'r' } }, fresh, prevRow), null);
});

test('issue title filter: IPC API yes, IPC-2581 / IPC-D-356 no', () => {
  for (const t of ['Migrate to KiCad 9.0 IPC API', 'KiCad Python swig api is removed from v11', 'Support KiCad 11', 'kicad11 support', 'Port to IPC']) assert.ok(ISSUE_TITLE_RE.test(t), t);
  for (const t of ['Add IPC-2581 export', 'IPC-D-356 netlist', 'IPC 7351 footprint names', 'Typo in README']) assert.ok(!ISSUE_TITLE_RE.test(t), t);
});

function fakeFetch(handler) {
  const calls = [];
  const fn = async (url, opts) => {
    calls.push(url);
    const r = handler(new URL(url), opts, calls.length);
    return {
      status: r.status ?? 200,
      ok: (r.status ?? 200) === 200,
      headers: { get: (k) => (r.headers || {})[k.toLowerCase()] ?? null },
      json: async () => r.body,
    };
  };
  return { fn, calls };
}

test('enrichGithub batches searches, falls back for missing repos, filters issue titles', async () => {
  const repos = Array.from({ length: 12 }, (_, i) => ({ owner: 'o', name: `r${i}` }));
  const { fn, calls } = fakeFetch((u) => {
    if (u.pathname === '/search/repositories') {
      const names = [...u.searchParams.get('q').matchAll(/repo:(\S+)/g)].map((m) => m[1]).filter((n) => n !== 'o/r3');
      return { body: { items: names.map((n) => ({ full_name: n, html_url: `https://github.com/${n}`, stargazers_count: 10, pushed_at: '2026-11-01T00:00:00Z', archived: n === 'o/r1', fork: false })) } };
    }
    if (u.pathname === '/repos/o/r3') return { body: { full_name: 'o/renamed', html_url: 'https://github.com/o/renamed', stargazers_count: 3, pushed_at: null, archived: false, fork: false } };
    if (u.pathname === '/search/issues') {
      const inQuery = new Set([...u.searchParams.get('q').matchAll(/repo:(\S+)/g)].map((m) => m[1]));
      return { body: { items: [
        { number: 5, title: 'Port to the IPC API', html_url: 'https://github.com/o/r0/issues/5', repository_url: 'https://api.github.com/repos/o/r0' },
        { number: 6, title: 'Add IPC-2581 export', html_url: 'https://github.com/o/r0/issues/6', repository_url: 'https://api.github.com/repos/o/r0' },
        { number: 7, title: 'SWIG removal', html_url: 'https://github.com/o/renamed/pull/7', repository_url: 'https://api.github.com/repos/o/renamed', pull_request: {} },
      ].filter((it) => inQuery.has(it.repository_url.replace('https://api.github.com/repos/', ''))) } };
    }
    return { status: 404, body: {} };
  });
  const res = await enrichGithub(repos, { client: createClient({ fetchFn: fn, minInterval: 0, sleep: async () => {} }), now: 'T' });
  assert.equal(res.complete, true);
  assert.equal(calls.filter((c) => c.includes('/search/repositories')).length, 2, '12 repos -> 2 searches');
  assert.equal(res.results.get('o/r1').archived, true);
  assert.equal(res.results.get('o/r3').full_name, 'o/renamed');
  assert.equal(res.results.get('o/r3').moved_from, 'o/r3');
  assert.deepEqual(res.results.get('o/r0').issues.map((i) => i.number), [5]);
  assert.equal(res.results.get('o/r3').issues[0].is_pr, true);
  assert.equal(res.results.get('o/r0').issues_fetched_at, 'T');
});

test('enrichGithub marks the run incomplete when an issue search returns 404 or 422', async () => {
  // Review note: the error was recorded but complete stayed true, so the page said "GitHub
  // numbers fetched <date>" while the issue lists of those repos were carried over.
  for (const status of [404, 422]) {
    const { fn } = fakeFetch((u) => {
      if (u.pathname === '/search/repositories') return { body: { items: [{ full_name: 'o/r', html_url: 'https://github.com/o/r', stargazers_count: 1, pushed_at: null, archived: false, fork: false }] } };
      if (u.pathname === '/search/issues') return { status, body: {} };
      return { status: 404, body: {} };
    });
    const res = await enrichGithub([{ owner: 'o', name: 'r' }], { client: createClient({ fetchFn: fn, minInterval: 0, sleep: async () => {} }), now: 'T' });
    assert.equal(res.complete, false, String(status));
    assert.match(res.errors.join(' '), new RegExp(`issue search returned ${status}`));
    assert.equal(res.results.get('o/r').issues_fetched_at, undefined, 'the earlier issue list is carried over');
    assert.equal(res.results.get('o/r').stars, 1, 'repository numbers are still refreshed');
  }
});

test('enrichGithub stops cleanly on a long rate limit and reports it incomplete', async () => {
  const { fn } = fakeFetch(() => ({ status: 403, headers: { 'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 3600) }, body: {} }));
  const res = await enrichGithub([{ owner: 'o', name: 'r' }], { client: createClient({ fetchFn: fn, minInterval: 0, sleep: async () => {} }), now: 'T' });
  assert.equal(res.complete, false);
  assert.equal(res.results.size, 0);
  assert.match(res.errors.join(' '), /rate limit/);
});

test('enrichGithub passes a timeout signal and stops cleanly when GitHub keeps timing out', async () => {
  const signals = [];
  const fn = async (url, opts) => {
    signals.push(opts?.signal);
    throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
  };
  const res = await enrichGithub([{ owner: 'o', name: 'r' }], { client: createClient({ fetchFn: fn, minInterval: 0, sleep: async () => {} }), now: 'T' });
  assert.equal(res.complete, false);
  assert.equal(res.results.size, 0);
  assert.match(res.errors.join(' '), /timed out 3 times/);
  assert.equal(signals.length, 3, 'retried, then gave up');
  assert.ok(signals.every((s) => s instanceof AbortSignal), 'every request carries a timeout signal');
});

test('enrichGithub stops cleanly on a GitHub outage (5xx) or network errors, so the index data is still written', async () => {
  // Review note: a 5xx after two retries, or ECONNRESET, threw a plain Error, so update-data
  // exited 1 and that night's index refresh was lost too.
  const { fn: down } = fakeFetch(() => ({ status: 503, body: {} }));
  const a = await enrichGithub([{ owner: 'o', name: 'r' }], { client: createClient({ fetchFn: down, minInterval: 0, sleep: async () => {} }), now: 'T' });
  assert.equal(a.complete, false);
  assert.match(a.errors.join(' '), /GitHub API 503 3 times/);
  let n = 0;
  const reset = async () => {
    n += 1;
    throw Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNRESET' } });
  };
  const b = await enrichGithub([{ owner: 'o', name: 'r' }], { client: createClient({ fetchFn: reset, minInterval: 0, sleep: async () => {} }), now: 'T' });
  assert.equal(b.complete, false);
  assert.match(b.errors.join(' '), /network error 3 times/);
  assert.equal(n, 3, 'retried, then gave up');
  // The whole build still writes data, with the GitHub part marked not fully refreshed.
  const index = JSON.parse(readFileSync(path.join(ROOT, 'test/fixtures/packages-v1.fixture.json'), 'utf8'));
  const out = buildOutputs({ index, source: { packages_url: 'fixture', sha256: 'x', update_time_utc: null }, github: b, now: '2026-11-30T05:00:00.000Z' });
  assert.equal(out.data.github.complete, false);
  assert.equal(out.data.plugins.length, 24);
});

test('the data scripts give every fetch a timeout', () => {
  const read = (f) => readFileSync(path.join(ROOT, f), 'utf8');
  for (const f of ['scripts/update-data.mjs', 'scripts/backfill-history.mjs', 'scripts/lib/github.mjs']) {
    // Every fetch call sits on one line and passes `signal:` on that same line.
    const lines = read(f).split('\n').filter((l) => /\bawait fetch(?:Fn)?\(/.test(l));
    assert.ok(lines.length > 0, f);
    for (const l of lines) assert.match(l, /signal: (?:AbortSignal\.timeout\(|timeout\(\))/, `${f}: ${l.trim()}`);
  }
});

test('backfill picks the newest commit per ISO week', () => {
  const commits = [
    { id: 'a', committed_date: '2025-01-06T10:00:00Z' },
    { id: 'b', committed_date: '2025-01-08T10:00:00Z' },
    { id: 'c', committed_date: '2025-01-13T10:00:00Z' },
    { id: 'z', committed_date: '2024-12-30T10:00:00Z' },
  ];
  assert.deepEqual(pickWeekly(commits, '2025-01-01').map((c) => c.id), ['b', 'c']);
  assert.equal(isoWeek(new Date('2025-01-01T00:00:00Z')), '2025-W01');
});

test('CLI runs offline on the fixture index and writes all three files', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'swig-cliff-'));
  try {
    const out = execFileSync(process.execPath, [path.join(ROOT, 'scripts/update-data.mjs'), '--index-file', path.join(ROOT, 'test/fixtures/packages-v1.fixture.json'), '--no-github', '--out', dir, '--now', '2026-11-29T05:00:00Z'], { encoding: 'utf8' });
    assert.match(out, /24 plugins, 8 IPC build in index, 9 no IPC build, 7 check/);
    for (const f of ['data.json', 'history.json', 'first-seen.json']) assert.ok(existsSync(path.join(dir, f)), f);
    const data = JSON.parse(readFileSync(path.join(dir, 'data.json'), 'utf8'));
    assert.equal(data.index.sha256_verified, false);
    // A second run against a much smaller index is refused and leaves the data alone.
    const small = path.join(dir, 'small.json');
    writeFileSync(small, JSON.stringify({ packages: index.packages.slice(0, 2) }));
    const before = readFileSync(path.join(dir, 'data.json'), 'utf8');
    assert.throws(() => execFileSync(process.execPath, [path.join(ROOT, 'scripts/update-data.mjs'), '--index-file', small, '--no-github', '--out', dir], { encoding: 'utf8', stdio: 'pipe' }));
    assert.equal(readFileSync(path.join(dir, 'data.json'), 'utf8'), before);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
