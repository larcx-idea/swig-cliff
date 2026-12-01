// The page itself, rendered in jsdom.
//
// Two kinds of test live here:
//  - Tests against the committed data/ files. The nightly data job runs `npm test` on fresh
//    data before it commits, so these check only structure that holds for any valid index
//    (counts add up, every row renders, the headline format). They never look at wording
//    that authors or GitHub users write, and never depend on a given plugin's status.
//  - Tests against synthetic data built from the fixture index. These pin down statuses and
//    the app's own wording, including with hostile author and issue text.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { boot, renderBoard, computeCheck } from '../js/app.mjs';
import { buildOutputs, sha256Hex } from '../scripts/lib/pipeline.mjs';
import { summarizeUser, userReportText, buildBoard, buildLookup, matchToken, cleanText, folderKey, userBucket, looksLikeJson, findInstalledJson, kicadVersionFolders, USER_CATEGORY, MIXED_INPUT_ERROR, nonIpcVersionsHint } from '../js/core.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const html = readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const realData = JSON.parse(readFileSync(path.join(ROOT, 'data/data.json'), 'utf8'));
const FORBIDDEN = /\b(ready|safe|all good|no problems|guaranteed)\b/i;

function makeFetch(overrides = {}) {
  return async (url) => {
    const key = String(url).replace(/^\.?\//, '');
    if (key in overrides) {
      const v = overrides[key];
      if (v === 404) return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
      const text = typeof v === 'string' ? v : JSON.stringify(v);
      return { ok: true, status: 200, json: async () => JSON.parse(text), text: async () => text };
    }
    const text = readFileSync(path.join(ROOT, key), 'utf8');
    return { ok: true, status: 200, json: async () => JSON.parse(text), text: async () => text };
  };
}

async function page({ overrides = {}, nowMs = Date.parse(realData.generated_at) + 3600e3, hash = '' } = {}) {
  const dom = new JSDOM(html, { url: `http://localhost/${hash}`, pretendToBeVisual: true });
  const doc = dom.window.document;
  const state = await boot({ doc, win: dom.window, fetchFn: makeFetch(overrides), now: () => nowMs });
  return { dom, doc, state, $: (id) => doc.getElementById(id) };
}

/**
 * Paste `text`, click Check and return the results' text. The KiCad version-folder notice
 * (#kicad-mismatch, shown above the results when a pasted path names another KiCad version) is
 * left out of the returned text, so a test can match the headline with ^; the tests of that
 * notice read ctx.$('kicad-mismatch') themselves.
 */
async function check(ctx, text) {
  ctx.$('paste').value = text;
  ctx.$('run').click();
  const notice = ctx.$('kicad-mismatch');
  const all = ctx.$('results').textContent;
  return notice ? all.replace(notice.textContent, '') : all;
}

function setOs(ctx, os) {
  ctx.$('os').value = os;
  ctx.$('os').dispatchEvent(new ctx.dom.window.Event('change'));
}

/** Page text written by the app itself: everything except elements marked data-ext. */
function appText(doc) {
  const body = doc.body.cloneNode(true);
  for (const e of body.querySelectorAll('[data-ext]')) e.remove();
  return body.textContent;
}

function boardRowCount(doc) {
  return [...doc.querySelectorAll('#board tbody tr')].filter((tr) => !tr.querySelector('td[colspan]')).length;
}

// ---------------------------------------------------------------- synthetic data

const FIXTURE_INDEX = readFileSync(path.join(ROOT, 'test/fixtures/packages-v1.fixture.json'), 'utf8');
const SYN_NOW = '2026-11-29T05:00:00.000Z';
const synNowMs = Date.parse(SYN_NOW) + 3600e3;

function syntheticSite({ hostile = false, extra = [] } = {}) {
  const index = JSON.parse(FIXTURE_INDEX);
  index.packages.push(...structuredClone(extra));
  if (hostile) {
    // Author-written text that must never break the build or the wording checks.
    index.packages.push({
      identifier: 'org.example.ready-safe',
      name: 'Ready Safe Gerbers',
      description: 'ready-to-print, thread-safe, all good, no problems, guaranteed',
      type: 'plugin',
      author: { name: 'Safe Author' },
      license: 'Guaranteed-1.0',
      tags: ['ready', 'safe'],
      resources: { repository: 'https://github.com/example/ready-safe' },
      versions: [{ version: '1.0', status: 'stable', kicad_version: '9.0', runtime: 'ipc', download_url: 'https://github.com/example/ready-safe/releases/download/v1/x.zip' }],
    });
    const plain = index.packages.find((p) => p.identifier === 'org.example.ipc-plain');
    plain.description = 'Ready for KiCad 11, safe to use.';
    plain.author = { name: 'All Good Ltd' };
  }
  const source = { packages_url: 'fixture', sha256: sha256Hex(FIXTURE_INDEX), sha256_verified: false, update_time_utc: '2026-11-26 11:02:05' };
  const out = buildOutputs({ index, source, now: SYN_NOW });
  const data = out.data;
  data.github = { complete: true, errors: [], fetched_at: SYN_NOW };
  const issue = (number, title) => ({ number, title, url: `https://github.com/example/x/issues/${number}`, is_pr: false });
  const gh = (stars, issues = []) => ({ full_name: 'example/x', url: 'https://github.com/example/x', stars, pushed_at: '2026-11-01T00:00:00Z', archived: false, fork: false, fetched_at: SYN_NOW, issues });
  for (const p of data.plugins) if (p.repo?.host === 'github') p.github = gh(10);
  const byId = (id) => data.plugins.find((p) => p.identifier === id);
  byId('org.example.absent').github = gh(500, [issue(1, 'Port to the IPC API')]);
  if (hostile) {
    // Review repro: an issue titled like this on an IPC row made the nightly gate fail.
    byId('org.example.ipc-plain').github = gh(50, [issue(2, 'Is this IPC build ready for KiCad 11?'), issue(3, 'Thread-safe IPC calls'), issue(4, 'SWIG removal: all good?')]);
    byId('org.example.ready-safe').github = gh(40, [issue(5, 'Guaranteed to work with KiCad 11? no problems so far')]);
  }
  const alt = (name, note) => ({ kind: 'built-in', name, url: 'https://docs.example.org/x', source: 'https://docs.example.org/x', covers: 'partial', checked: '2026-11-29', note });
  const alternatives = {
    source: 'alternatives.yaml',
    plugins: {
      'org.example.absent': [
        alt('Built-in thing', 'Does part of the job.'),
        { kind: 'ipc-plugin', identifier: 'org.example.ipc-plain', name: 'IPC Plain', url: 'https://github.com/example/ipc-plain', source: 'https://github.com/example/ipc-plain', covers: 'partial', checked: '2026-11-29' },
      ],
      ...(hostile ? { 'org.example.swig-declared': [alt('Ready replacement', 'Guaranteed safe, all good.')] } : {}),
    },
  };
  const history = [{ date: '2026-10-01', source: 'backfill', plugins: 20, ipc: 5, swig: 9, check: 6 }, ...out.history];
  return { 'data/data.json': data, 'data/alternatives.json': alternatives, 'data/history.json': history };
}

function installedEntry(identifier, versions, current, extra = {}, type = 'plugin') {
  return {
    current_version: current,
    install_timestamp: 1,
    pinned: false,
    repository_id: '46f88614eade3439',
    repository_name: 'KiCad official repository',
    ...extra,
    package: { name: identifier, identifier, type, author: { name: 'x' }, license: 'MIT', resources: {}, description: '', description_full: '', versions },
  };
}
const swigV = (version, extra = {}) => ({ version, status: 'stable', kicad_version: '8.0', download_url: 'https://example.org/x.zip', ...extra });

/** An installed_packages.json that reaches every user category on the fixture index. */
const SYN_INSTALLED = JSON.stringify({
  packages: [
    installedEntry('org.example.absent', [swigV('1.2')], '1.2'), // no IPC build
    installedEntry('org.example.ipc-plain', [swigV('1.0')], '1.0'), // update, offered by the PCM
    installedEntry('org.example.ipc-testing-windows', [swigV('0.1')], '0.1'), // OS-limited, testing-only IPC build
    installedEntry('org.example.newest-swig', [swigV('3.0', { runtime: 'swig' })], '3.0'), // IPC build older than the install
    installedEntry('org.example.via-b', [swigV('1.0', { runtime: 'ipc', kicad_version: '6.0' })], '1.0'), // IPC declared
    installedEntry('org.example.no-versions', [swigV('1.0')], '1.0'), // delisted
    installedEntry('org.example.ipc-max10', [swigV('0.2')], '0.2'), // IPC build only up to 10.0
    installedEntry('org.example.runtime-upper', [swigV('1.0', { runtime: 'IPC' })], '1.0'), // odd runtime
    installedEntry('com.example.local', [swigV('0.1')], '0.1', { repository_name: 'Local file', repository_id: '' }), // not in the index
    installedEntry('com.example.handcopied', [{ version: '0.0', status: 'stable', kicad_version: '10.0' }], '0.0', { repository_name: '<unknown>', repository_id: '' }),
    installedEntry('org.example.library', [swigV('1.0')], '1.0', {}, 'library'),
  ],
});

// ---------------------------------------------------------------- committed data (nightly gate)

test('committed data: board renders, counts add up, headline format holds', async () => {
  const ctx = await page();
  const c = realData.counts;
  const asof = realData.generated_at.slice(0, 10);
  assert.match(ctx.$('hero-big').textContent, new RegExp(`^${c.swig} of ${c.plugins} PCM plugins (have|has) no IPC build in the index as of ${asof}`));
  assert.equal(boardRowCount(ctx.doc), c.plugins);
  assert.equal(ctx.$('banner').hidden, true, 'fresh data: no banner');
  ctx.$('f-status').value = 'ipc';
  ctx.$('f-status').dispatchEvent(new ctx.dom.window.Event('change'));
  assert.equal(boardRowCount(ctx.doc), c.ipc);
  assert.ok(ctx.doc.querySelector('#trend svg'), 'trend chart drawn');
  // Every row expands without throwing.
  ctx.$('f-status').value = 'all';
  for (const p of ctx.state.data.plugins) ctx.state.open.add(p.identifier);
  renderBoard(ctx.doc, ctx.state);
  assert.equal(ctx.doc.querySelectorAll('#board tbody tr.detail').length, c.plugins);
});

test('committed data: default order puts at-risk plugins first, most stars first', async () => {
  const ctx = await page();
  const ids = [...ctx.doc.querySelectorAll('#board tbody tr')].map((tr) => tr.querySelector('.pid').textContent);
  const rows = ids.map((id) => realData.plugins.find((p) => p.identifier === id));
  const firstIpc = rows.findIndex((r) => r.status === 'ipc');
  const atRisk = firstIpc < 0 ? rows : rows.slice(0, firstIpc);
  assert.ok(rows.slice(atRisk.length).every((r) => r.status === 'ipc'), 'no at-risk row after the first IPC row');
  const stars = atRisk.map((r) => r.github?.stars ?? -1);
  assert.deepEqual(stars, [...stars].sort((a, b) => b - a));
});

test('committed data: sample file gives the headline and a row per plugin', async () => {
  const ctx = await page({ hash: '#check' });
  assert.equal(ctx.$('panel-check').hidden, false);
  const text = await check(ctx, readFileSync(path.join(ROOT, 'samples/installed_packages.sample.json'), 'utf8'));
  // The sample uses real identifiers, so the exact split follows the nightly data.
  // The folder-only entry (com_example_handcopied, not in the index, no type) is not known to
  // be a plugin, so it is listed under "could not match" and kept out of the total.
  const head = ctx.doc.querySelector('#results .result-head').textContent;
  const m = /^(\d+) of your 7 plugins (?:have|has) no IPC build in the index as of \d{4}-\d{2}-\d{2}(.*?); index status is what authors declared, not a test\. We could not match 1 entry you gave to a plugin\. It is not counted here and is listed separately, so check it\.$/.exec(head);
  assert.ok(m, head);
  const chips = [...ctx.doc.querySelectorAll('#results tbody .chip')].map((c) => c.textContent);
  assert.equal(chips.filter((c) => /No IPC build/.test(c)).length, Number(m[1]));
  // Every other result is named in the headline with its count, so the counts add up to 7.
  const named = [...m[2].matchAll(/(\d+) (?:needs? an update|needs? a check|ha(?:s|ve) an IPC build in the index|declares? runtime "ipc")/g)];
  assert.equal(Number(m[1]) + named.reduce((a, x) => a + Number(x[1]), 0), 7, head);
  const results = [...ctx.doc.querySelectorAll('#results tbody tr > td:nth-child(3) > .chip')].map((c) => c.textContent.replace(/^\W+/, '').replace(/ \(.*\)$/, ''));
  assert.equal(results.length, 7);
  assert.equal(named.length, new Set(results.filter((c) => c !== 'No IPC build')).size, head);
  const unmatched = ctx.$('unmatched');
  assert.ok(unmatched, 'the folder-only sample entry is listed separately');
  assert.match(unmatched.textContent, /Entries we could not read or match: check these \(1\)/);
  assert.match(unmatched.textContent, /com\.example\.handcopied/);
  assert.match(text, /copied by hand/);
  assert.match(text, /2 non-plugin packages/);
  assert.equal(ctx.doc.querySelectorAll('#results tbody tr').length, 7);
});

test('check: empty, whitespace, broken JSON and wrong JSON never show a count', async () => {
  const ctx = await page();
  for (const input of ['', '   \n  ', '{"packages": [', '{"plugins": []}', '[1,2]']) {
    const text = await check(ctx, input);
    assert.ok(ctx.doc.querySelector('#results .error-box'), JSON.stringify(input));
    assert.doesNotMatch(text, /of your/, JSON.stringify(input));
  }
});

test('check: an empty package list says nothing was found, not "0 of 0"', async () => {
  const ctx = await page();
  const text = await check(ctx, '{"packages": []}');
  assert.match(text, /No plugins found/);
  assert.doesNotMatch(text, /\b0 of\b/);
});

test('missing data: error banner, no counts, the check refuses to run', async () => {
  const ctx = await page({ overrides: { 'data/data.json': 404 } });
  assert.equal(ctx.$('banner').hidden, false);
  assert.match(ctx.$('banner').textContent, /Could not load the plugin data/);
  assert.doesNotMatch(ctx.$('hero-big').textContent, /\d+ of \d+/);
  const text = await check(ctx, 'com.github.yaqwsx.kikit');
  assert.match(text, /did not load/);
});

test('stale data shows a warning banner', async () => {
  const ctx = await page({ nowMs: Date.parse(realData.generated_at) + 10 * 86400e3 });
  assert.equal(ctx.$('banner').hidden, false);
  assert.match(ctx.$('banner').textContent, /10 days ago/);
});

test('plugin names and issue titles are rendered as text, not HTML', async () => {
  const evil = structuredClone(realData);
  evil.plugins[0].name = '<img src=x onerror="window.__pwned=1">';
  evil.plugins[0].github = { stars: 1e9, issues: [{ number: 1, title: '<script>window.__pwned=1</script>', url: 'javascript:alert(1)', is_pr: false }] };
  const ctx = await page({ overrides: { 'data/data.json': evil } });
  assert.equal(ctx.doc.querySelector('#board tbody img'), null);
  assert.equal(ctx.doc.querySelector('#board tbody script'), null);
  assert.ok(![...ctx.doc.querySelectorAll('a')].some((a) => a.getAttribute('href')?.startsWith('javascript:')));
  assert.equal(ctx.dom.window.__pwned, undefined);
});

test('OS choice is remembered under a slug-namespaced key', async () => {
  const ctx = await page();
  setOs(ctx, 'macos');
  assert.equal(JSON.parse(ctx.dom.window.localStorage.getItem('swig-cliff:v1:prefs')).os, 'macos');
  assert.match(ctx.$('paths').textContent, /Library\/Preferences\/kicad\/10\.0\/installed_packages\.json/);
});

// ---------------------------------------------------------------- synthetic data (statuses and wording)

test('synthetic: hero line grammar for one remaining check', async () => {
  const site = syntheticSite();
  site['data/data.json'].counts = { plugins: 3, ipc: 1, swig: 1, 'ipc-check': 1, unknown: 0 };
  const ctx = await page({ overrides: site, nowMs: synNowMs });
  assert.equal(ctx.$('hero-big').textContent, '1 of 3 PCM plugins has no IPC build in the index as of 2026-11-29, and 1 more needs a check.');
});

test('synthetic: board headline, counts and the delisted row', async () => {
  const ctx = await page({ overrides: syntheticSite(), nowMs: synNowMs });
  assert.equal(ctx.$('hero-big').textContent, '9 of 24 PCM plugins have no IPC build in the index as of 2026-11-29, and 7 more need a check.');
  ctx.$('f-q').value = 'org.example.no-versions';
  ctx.$('f-q').dispatchEvent(new ctx.dom.window.Event('input'));
  const rows = ctx.doc.querySelectorAll('#board tbody tr');
  assert.equal(rows.length, 1);
  assert.match(rows[0].textContent, /No IPC build in index/);
  assert.match(rows[0].textContent, /no versions/);
  rows[0].querySelector('button.expander').click();
  const detail = ctx.doc.querySelector('#board tbody tr.detail').textContent;
  assert.match(detail, /lists no versions for this package/);
  assert.doesNotMatch(detail, /cannot tell/);
});

test("synthetic: the app's own wording never reassures (board, details, file check, paste)", async () => {
  const ctx = await page({ overrides: syntheticSite(), nowMs: synNowMs });
  for (const p of ctx.state.data.plugins) ctx.state.open.add(p.identifier);
  renderBoard(ctx.doc, ctx.state);
  assert.doesNotMatch(appText(ctx.doc), FORBIDDEN);
  for (const os of ['', 'windows', 'macos', 'linux']) {
    setOs(ctx, os);
    await check(ctx, SYN_INSTALLED);
    assert.doesNotMatch(appText(ctx.doc), FORBIDDEN, `file, os=${os}`);
  }
  await check(ctx, 'org.example.ipc-plain\norg_example_absent\nORG.EXAMPLE.IPC-MAX11\nmy favourite BOM plugin\norg.example.no-versions');
  assert.doesNotMatch(appText(ctx.doc), FORBIDDEN, 'paste');
});

test('synthetic: hostile index and GitHub text renders but never trips the wording check', async () => {
  // Review repro: one issue titled "Is this IPC build ready for KiCad 11?" on an IPC row
  // failed the page test, which the nightly job runs before it commits.
  const ctx = await page({ overrides: syntheticSite({ hostile: true }), nowMs: synNowMs });
  for (const p of ctx.state.data.plugins) ctx.state.open.add(p.identifier);
  renderBoard(ctx.doc, ctx.state);
  const body = ctx.doc.body.textContent;
  for (const s of ['Is this IPC build ready for KiCad 11?', 'ready-to-print, thread-safe', 'Ready Safe Gerbers', 'Safe Author', 'Guaranteed-1.0', 'Ready replacement', 'Guaranteed safe, all good.']) {
    assert.ok(body.includes(s), `hostile text is shown as written: ${s}`);
  }
  assert.doesNotMatch(appText(ctx.doc), FORBIDDEN);
  await check(ctx, 'org.example.ready-safe\norg.example.ipc-plain\norg.example.swig-declared');
  assert.match(ctx.$('results').textContent, /Ready Safe Gerbers/);
  assert.doesNotMatch(appText(ctx.doc), FORBIDDEN);
});

test('synthetic: pasted prose and unknown names are listed as checks, not dropped', async () => {
  const ctx = await page({ overrides: syntheticSite(), nowMs: synNowMs });
  const text = await check(ctx, 'org.example.absent\nmy favourite BOM plugin\norg.example.ipc-plain');
  // The prose line is shown, but never counted as a plugin.
  assert.match(text, /^1 of your 2 plugins has no IPC build/);
  assert.match(text, /We could not match 1 entry you gave to a plugin/);
  assert.match(ctx.$('unmatched').textContent, /Lines we could not match: check these \(1\)/);
  assert.match(ctx.$('unmatched').textContent, /my favourite BOM plugin/);
  assert.match(ctx.$('unmatched').textContent, /Not recognised/);
  assert.equal(ctx.doc.querySelectorAll('#results tbody tr').length, 2);
  // A paste cannot show the installed version: the IPC plugin is a Check that names the build.
  assert.match(text, /Check: IPC build in index, confirm your installed version/);
  assert.match(text, /IPC build in the index: 2\.0 \(declared for KiCad 9\.0 or newer\)\./);
  assert.match(text, /find this plugin in its Installed tab and check that its version is one of the IPC builds above/);
  assert.doesNotMatch(text, /Make sure you have installed that version/);
});

test('synthetic: SWIG installs of delisted, IPC-range and odd-runtime plugins count as no IPC build', async () => {
  // Review repro: SWIG installs of NextPCB, PCBGOGO and onekiwi (no versions in the index)
  // gave "0 of your 3 plugins have no IPC build".
  const ctx = await page({ overrides: syntheticSite(), nowMs: synNowMs });
  const file = JSON.stringify({
    packages: [
      installedEntry('org.example.no-versions', [swigV('1.0')], '1.0'),
      installedEntry('org.example.ipc-max10', [swigV('0.2')], '0.2'),
      installedEntry('org.example.runtime-null', [swigV('0.9')], '0.9'),
    ],
  });
  const text = await check(ctx, file);
  assert.match(text, /^3 of your 3 plugins have no IPC build in the index/);
  const res = computeCheck(ctx.state, file, null);
  assert.deepEqual(res.items.map((i) => i.category), ['no-ipc', 'no-ipc', 'no-ipc']);
  assert.equal(summarizeUser(res.items, '2026-11-29').counts['no-ipc'], 3);
});

test('synthetic: every category of the file check, with the PCM update caveats', async () => {
  const ctx = await page({ overrides: syntheticSite(), nowMs: synNowMs });
  const res = computeCheck(ctx.state, SYN_INSTALLED, 'windows');
  const by = Object.fromEntries(res.items.map((i) => [i.identifier, i]));
  assert.equal(by['org.example.absent'].category, 'no-ipc');
  assert.equal(by['org.example.ipc-plain'].category, 'update');
  assert.match(by['org.example.ipc-plain'].reason, /Update it in the Plugin and Content Manager/);
  assert.equal(by['org.example.ipc-testing-windows'].category, 'update');
  assert.match(by['org.example.ipc-testing-windows'].reason, /does not offer a testing version as an update to a stable install/);
  assert.equal(by['org.example.newest-swig'].category, 'update');
  assert.match(by['org.example.newest-swig'].reason, /not newer than your installed version/);
  assert.equal(by['org.example.via-b'].category, 'ipc-declared');
  assert.equal(by['org.example.no-versions'].category, 'no-ipc');
  assert.equal(by['org.example.ipc-max10'].category, 'no-ipc');
  assert.equal(by['org.example.runtime-upper'].category, 'no-ipc');
  assert.equal(by['com.example.local'].category, 'no-ipc');
  assert.equal(by['com.example.handcopied'].category, 'check');
  setOs(ctx, 'windows');
  const text = await check(ctx, SYN_INSTALLED);
  // com.example.handcopied says type "plugin" in the file, so it is a plugin row (a check), counted.
  assert.match(text, /^5 of your 10 plugins have no IPC build/);
  assert.match(text, /1 non-plugin package/);
  assert.match(text, /unrecognised runtime = SWIG/);
});

test('synthetic: folder-only entries saved with type "invalid" are looked up in the index', async () => {
  const ctx = await page({ overrides: syntheticSite(), nowMs: synNowMs });
  const file = readFileSync(path.join(ROOT, 'test/fixtures/installed/folder-only-invalid.json'), 'utf8');
  const res = computeCheck(ctx.state, file, null);
  const by = Object.fromEntries(res.items.map((i) => [i.identifier, i]));
  assert.equal(by['org.example.absent'].category, 'no-ipc', 'official SWIG plugin found through its folder entry');
  assert.match(by['org.example.absent'].notes.join(' '), /type "invalid"/);
  // Installed version unknown (a folder KiCad found without metadata): never "IPC declared", and
  // no calm result either. It is a Check that names the IPC build to confirm.
  assert.equal(by['org.example.ipc-plain'].category, 'check', 'installed version unknown: never a calm result');
  assert.equal(by['org.example.ipc-plain'].ipcConfirm, true);
  assert.match(by['org.example.ipc-plain'].reason, /does not record an installed version we can read for this entry/);
  assert.equal(by['org_example.under_score'].category, 'no-ipc', 'matched by folder name');
  assert.match(by['org_example.under_score'].notes.join(' '), /Matched by folder name/);
  assert.equal(by['com.example.nowhere'].category, 'check');
  assert.equal(by['com.example.nowhere'].status, 'unreadable');
  assert.deepEqual(res.nonPlugins.map((n) => n.identifier), ['org.example.library']);
  assert.equal(res.problems.length, 0);
  const text = await check(ctx, file);
  // com.example.nowhere (type "invalid", not in the index) is listed separately, not counted.
  assert.match(text, /^2 of your 3 plugins have no IPC build/);
  assert.match(ctx.$('unmatched').textContent, /com\.example\.nowhere/);
});

test('synthetic: an OS-limited IPC build is a check until you choose that OS', async () => {
  const ctx = await page({ overrides: syntheticSite(), nowMs: synNowMs });
  setOs(ctx, 'macos');
  assert.match(await check(ctx, 'org.example.ipc-testing-windows'), /declared only for windows, not macos/);
  setOs(ctx, '');
  assert.match(ctx.$('results').textContent, /Choose your system above/);
});

// ---------------------------------------------------------------- second review regressions

function setKicad(ctx, v) {
  ctx.$('kver').value = v;
  ctx.$('kver').dispatchEvent(new ctx.dom.window.Event('change'));
}

test('synthetic: the KiCad version choice changes the update advice, not only the paths', async () => {
  // Review repro: #kver only changed the paths shown, so a KiCad 9 user was told to update
  // to an IPC build that declares KiCad 10.0 or newer.
  const ctx = await page({ overrides: syntheticSite(), nowMs: synNowMs, hash: '#check' });
  const file = JSON.stringify({ packages: [installedEntry('org.example.fabtype', [swigV('0.9', { kicad_version: '6.0' })], '0.9', {}, 'fab')] });
  setKicad(ctx, '9.0');
  let text = await check(ctx, file);
  assert.match(text, /in KiCad 9\.0 will not offer it/);
  assert.match(text, /nothing to change while you stay on KiCad 9\.0/);
  assert.match(text, /worked out for KiCad 9\.0/);
  assert.doesNotMatch(text, /Update it in the Plugin and Content Manager before you upgrade/);
  setKicad(ctx, '10.0');
  text = ctx.$('results').textContent; // re-run on change
  assert.match(text, /Update it in the Plugin and Content Manager before you upgrade/);
  assert.match(text, /worked out for KiCad 10\.0/);
  assert.match(text, /^0 of your 1 plugins|^Of your 1 plugin, 0 have no IPC build[^;]*, and 1 needs an update/);
});

test('synthetic: SWIG install of an IPC build only for other systems is "No IPC build" once you choose your OS', async () => {
  const ctx = await page({ overrides: syntheticSite(), nowMs: synNowMs, hash: '#check' });
  const file = JSON.stringify({ packages: [installedEntry('org.example.ipc-testing-windows', [swigV('0.1')], '0.1')] });
  setOs(ctx, 'macos');
  const text = await check(ctx, file);
  assert.match(text, /^Of your 1 plugin, 1 has no IPC build/);
  assert.match(text, /KiCad 11 on macos will not offer it/);
  setOs(ctx, '');
  assert.match(ctx.$('results').textContent, /Choose your system above/);
});

test('synthetic: Copy as text keeps the alternative caveats the page shows', async () => {
  const ctx = await page({ overrides: syntheticSite(), nowMs: synNowMs, hash: '#check' });
  await check(ctx, 'org.example.absent');
  const btn = [...ctx.doc.querySelectorAll('#results button')].find((b) => b.textContent === 'Copy as text');
  btn.click(); // jsdom has no clipboard, so the page falls back to a textarea
  await new Promise((r) => setTimeout(r, 0));
  const report = ctx.doc.querySelector('#results textarea').value;
  assert.match(report, /maybe: Built-in thing \(built-in, covers partial, checked 2026-11-29\)/);
  assert.match(report, /Does part of the job\./);
  assert.match(report, /maybe: IPC Plain \(ipc-plugin, covers partial, checked 2026-11-29\)[^\n]*\n\s+its own index status now: IPC build in index/);
  assert.match(report, /open issue #1 \(title mentions IPC, SWIG or KiCad 11\)/);
  assert.doesNotMatch(report, /porting:/);
  const res = computeCheck(ctx.state, 'org.example.absent', null, '10.0');
  assert.equal(userReportText(res.items, summarizeUser(res.items, '2026-11-29'), '2026-11-29').includes('its own index status now'), true);
});

test('synthetic: pasted `ls -la` output gives one row per plugin folder', async () => {
  const ctx = await page({ overrides: syntheticSite(), nowMs: synNowMs, hash: '#check' });
  const text = await check(ctx, [
    'total 16',
    'drwxr-xr-x@  4 someone  staff   128 Nov 29 10:00 .',
    'drwxr-xr-x@  6 someone  staff   192 Nov 29 09:58 ..',
    'drwxr-xr-x@  9 someone  staff   288 Nov 29 10:00 org_example_absent',
    'drwxr-xr-x@  9 someone  staff   288 Nov 29 10:00 org_example_ipc-plain',
  ].join('\n'));
  assert.match(text, /^1 of your 2 plugins has no IPC build/);
  assert.equal(ctx.doc.querySelectorAll('#results tbody tr').length, 2);
  // Listing columns never become rows; the skipped lines are shown in their own list.
  assert.doesNotMatch(ctx.doc.querySelector('#results table').textContent, /drwxr|staff|Nov 29/);
  assert.equal(ctx.$('unmatched'), null);
  assert.match(ctx.$('skipped').textContent, /^3 pasted lines were skipped as listing headers/);
  assert.equal(ctx.$('skipped').open, false, 'plain listing noise stays collapsed');
  assert.match(ctx.doc.querySelector('#results .result-lines').textContent, /3 lines were skipped as listing headers/);
});

test('synthetic: identifiers equal to Object.prototype keys render instead of crashing', async () => {
  const ctx = await page({ overrides: syntheticSite(), nowMs: synNowMs, hash: '#check' });
  const file = JSON.stringify({ packages: ['constructor', '__proto__', 'toString'].map((id) => installedEntry(id, [swigV('1.0')], '1.0')) });
  const text = await check(ctx, file);
  assert.equal(ctx.doc.querySelector('#results .error-box'), null);
  assert.match(text, /^3 of your 3 plugins have no IPC build/);
  assert.equal(ctx.doc.querySelectorAll('#results tbody tr').length, 3);
  assert.doesNotThrow(() => computeCheck(ctx.state, 'constructor\ntoString\n__proto__', null, '10.0'));
  ctx.$('f-alt').checked = true;
  ctx.$('f-alt').dispatchEvent(new ctx.dom.window.Event('change'));
  assert.ok(boardRowCount(ctx.doc) >= 1);
});

test('page wording: swig2ipc always carries its caveat, KiCad 11 is not presented as released, issue links are not called porting work', async () => {
  const ctx = await page({ overrides: syntheticSite(), nowMs: synNowMs });
  for (const p of ctx.state.data.plugins) ctx.state.open.add(p.identifier);
  renderBoard(ctx.doc, ctx.state);
  const links = [...ctx.doc.querySelectorAll('a[href="https://github.com/N-Combinator/swig2ipc"]')];
  assert.ok(links.length > 1);
  for (const a of links) assert.match(a.parentElement.textContent, /not reviewed/, a.parentElement.textContent.slice(0, 120));
  assert.match(ctx.doc.querySelector('.lede').textContent, /not released yet/);
  assert.doesNotMatch(appText(ctx.doc), /Porting work:|porting issue or PR|Porting issues \/ PRs/i);
  assert.match(appText(ctx.doc), /not every one is porting work/);
  await check(ctx, 'org.example.absent');
  assert.match(ctx.$('results').textContent, /Open issues or PRs whose title mentions IPC, SWIG or KiCad 11/);
});

// ---------------------------------------------------------------- third review regressions

/** The text "Copy as text" would put on the clipboard (jsdom has none, so the page shows a textarea). */
async function copiedText(ctx) {
  const btn = [...ctx.doc.querySelectorAll('#results button')].find((b) => b.textContent === 'Copy as text');
  btn.click();
  await new Promise((r) => setTimeout(r, 0));
  return ctx.doc.querySelector('#results textarea').value;
}

const PS_LISTING = [
  '',
  '    Directory: C:\\Users\\someone\\Documents\\KiCad\\9.0\\3rdparty\\plugins',
  '',
  '',
  'Mode                 LastWriteTime         Length Name',
  '----                 -------------         ------ ----',
  'd-----        11/29/2026   5:26 PM                org_example_absent',
  'd-----        11/29/2026   5:26 PM                org_example_swig-declared',
  'd-----        11/29/2026   5:26 PM                org_example_ipc-plain',
  '',
].join('\r\n');

test('synthetic: a PowerShell dir listing gives the right total on the page and in Copy as text', async () => {
  // Review repro: 3 plugin folders gave "2 of your 15 plugins" and 12 extra Check rows.
  const ctx = await page({ overrides: syntheticSite(), nowMs: synNowMs, hash: '#check' });
  const text = await check(ctx, PS_LISTING);
  assert.match(text, /^2 of your 3 plugins have no IPC build in the index as of 2026-11-29, and 1 needs a check \(it has an IPC build in the index, but we cannot see which version you have installed, so check it\); index status is what authors declared, not a test\. 3 pasted lines were skipped as listing headers or tree entries and are not counted; they are listed below the results, so check them\.Checked for KiCad 9\.0, from the KiCad version folder named in your paste \(KiCad 10\.0 is chosen in step 1\)\./);
  // The header names KiCad 9.0 and 10.0 is chosen: a notice sits above the results.
  assert.match(ctx.$('kicad-mismatch').textContent, /^Your paste mentions KiCad 9\.0 \(in a folder path\), but KiCad 10\.0 is chosen in step 1\./);
  assert.equal(ctx.doc.querySelectorAll('#results tbody tr').length, 3);
  assert.equal(ctx.$('unmatched'), null, 'nothing left over to check');
  assert.match(ctx.$('skipped').textContent, /^3 pasted lines were skipped as listing headers/);
  assert.match(ctx.$('skipped').textContent, /Directory: C:\\Users/);
  assert.equal(ctx.$('skipped').open, true, 'a skipped line holding a path opens the list');
  const report = await copiedText(ctx);
  assert.match(report, /^SWIG Cliff check \(index as of 2026-11-29\)\n2 of your 3 plugins have no IPC build/);
  assert.doesNotMatch(report, /\b(?:2026|5:26|PM|Mode|----)\b.*: Not recognised/);
  assert.match(report, /\n- 3 lines were skipped as listing headers/);
  assert.match(report, /\nSkipped as listing headers, not counted \(3\):\n {4}Directory: C:\\Users/);
});

test('synthetic: German dir, tree output and malformed file entries never inflate the total', async () => {
  const ctx = await page({ overrides: syntheticSite(), nowMs: synNowMs, hash: '#check' });
  const de = [' Datenträger in Laufwerk C: ist Windows', ' Volumeseriennummer: 1234-ABCD', '', ' Verzeichnis von C:\\Users\\someone\\Documents\\KiCad\\9.0\\3rdparty\\plugins', '', '29.11.2026  17:26    <DIR>          .', '29.11.2026  17:26    <DIR>          ..', '29.11.2026  17:26    <DIR>          org_example_absent', '               0 Datei(en),              0 Bytes', '               3 Verzeichnis(se), 12.345.678.901 Bytes frei'].join('\r\n');
  assert.match(await check(ctx, de), /^Of your 1 plugin, 1 has no IPC build/);
  assert.equal(ctx.doc.querySelectorAll('#results tbody tr').length, 1);
  const tree = ['.', '├── org_example_absent', '│   ├── __init__.py', '│   └── plugin.py', '├── org_example_swig-declared', '└── org_example_ipc-plain', '', '3 directories, 2 files'].join('\n');
  assert.match(await check(ctx, tree), /^2 of your 3 plugins have no IPC build/);
  assert.equal(ctx.doc.querySelectorAll('#results tbody tr').length, 3);
  const file = JSON.stringify({ packages: [null, 'x', {}, { package: null }, { package: { name: 'nameless' } }, installedEntry('org.example.absent', [swigV('1.2')], '1.2')] });
  const text = await check(ctx, file);
  assert.match(text, /^Of your 1 plugin, 1 has no IPC build[^.]*\. We could not match 5 entries you gave to a plugin\. They are not counted here and are listed separately, so check them\./);
  assert.equal(ctx.doc.querySelectorAll('#results tbody tr').length, 1);
  assert.match(ctx.$('unmatched').textContent, /Entries we could not read or match: check these \(5\)/);
  assert.equal(ctx.$('unmatched').querySelectorAll('.unmatched-list > li').length, 5);
  const report = await copiedText(ctx);
  assert.match(report, /Could not match, not counted above \(5\); check these:\n\[Check\] entry 1: Entry has no package identifier\./);
});

test('synthetic: an unmatched line is shown in its own block and is never a row of the total', async () => {
  const ctx = await page({ overrides: syntheticSite(), nowMs: synNowMs, hash: '#check' });
  const text = await check(ctx, 'org.example.ipc-plain\nsomething we have never heard of\nVia Tool');
  assert.match(text, /^Of your 1 plugin, 0 have no IPC build[^.]*\. We could not match 2 entries you gave to a plugin/);
  const block = ctx.$('unmatched').textContent;
  assert.match(block, /Lines we could not match: check these \(2\)/);
  assert.match(block, /something we have never heard of/);
  assert.match(block, /matches more than one plugin/);
  assert.equal(ctx.doc.querySelectorAll('#results tbody tr').length, 1);
  assert.doesNotMatch(appText(ctx.doc), FORBIDDEN);
});

test('synthetic: KiCad 8.0 can be chosen, and the advice says IPC plugins need KiCad 9.0 or newer', async () => {
  const ctx = await page({ overrides: syntheticSite(), nowMs: synNowMs, hash: '#check' });
  assert.ok([...ctx.$('kver').options].some((o) => o.value === '8.0'));
  setKicad(ctx, '8.0');
  assert.match(ctx.$('paths').textContent, /kicad\\8\.0\\installed_packages\.json/);
  const file = JSON.stringify({ packages: [installedEntry('org.example.ipc-plain', [swigV('1.0')], '1.0'), installedEntry('org.example.via-b', [swigV('1.0', { runtime: 'ipc', kicad_version: '6.0' })], '1.0')] });
  const text = await check(ctx, file);
  assert.match(text, /KiCad 8\.0 cannot run IPC plugins \(the IPC plugin API arrived in KiCad 9\.0\), so there is nothing to change while you stay on KiCad 8\.0/);
  assert.match(text, /You chose KiCad 8\.0\./);
  assert.doesNotMatch(text, /Update it in the Plugin and Content Manager before you upgrade/);
  assert.doesNotMatch(text, /IPC declared/);
  const res = computeCheck(ctx.state, file, null, '8.0');
  assert.deepEqual(res.items.map((i) => i.category), ['update', 'check']);
});

test('synthetic: testing-only or OS-limited IPC builds get their own chip on the board', async () => {
  const ctx = await page({ overrides: syntheticSite(), nowMs: synNowMs });
  const chipFor = (id) => {
    const tr = [...ctx.doc.querySelectorAll('#board tbody tr')].find((t) => t.querySelector('.pid')?.textContent === id);
    return tr.querySelector('.chip');
  };
  const limited = chipFor('org.example.ipc-testing-windows');
  assert.equal(limited.className, 'chip ipc-limited');
  assert.equal(limited.textContent, '◇IPC build in index (testing, Windows only)');
  const plain = chipFor('org.example.ipc-plain');
  assert.equal(plain.className, 'chip ipc');
  assert.equal(plain.textContent, '◆IPC build in index');
  assert.match(ctx.$('hero-stats').textContent, /\(1 of them only testing or only for some systems\)/);
  await check(ctx, 'org.example.ipc-testing-windows');
  setOs(ctx, 'windows');
  const results = ctx.$('results').textContent;
  assert.match(results, /IPC build in index \(testing only\)/);
  assert.match(results, /Index: IPC build in index \(testing, Windows only\)/);
});

test('stale-data banner shows from day 3, not day 4', async () => {
  const at = (days) => page({ nowMs: Date.parse(realData.generated_at) + days * 86400e3 + 60e3 });
  assert.equal((await at(2)).$('banner').hidden, true);
  const three = await at(3);
  assert.equal(three.$('banner').hidden, false);
  assert.match(three.$('banner').textContent, /3 days ago/);
});

// ---------------------------------------------------------------- fourth review regressions

test('synthetic: one-line `ls -d ./*` output counts every plugin on the page and in Copy as text', async () => {
  // Review repro: only the last folder on the line was counted; the others vanished.
  const ctx = await page({ overrides: syntheticSite(), nowMs: synNowMs, hash: '#check' });
  const text = await check(ctx, './org_example_absent  ./org_example_swig-declared  ./org_example_ipc-plain');
  assert.match(text, /^2 of your 3 plugins have no IPC build in the index as of 2026-11-29, and 1 needs a check \(it has an IPC build in the index, but we cannot see which version you have installed, so check it\); index status is what authors declared, not a test\./);
  assert.doesNotMatch(text, /also holds text we did not read/, 'another plugin\'s folder name on the line never cautions this row');
  assert.equal(ctx.doc.querySelectorAll('#results tbody tr').length, 3);
  assert.equal(ctx.$('unmatched'), null);
  const report = await copiedText(ctx);
  for (const name of ['Absent Runtime', 'Swig Declared', 'IPC Plain']) assert.match(report, new RegExp(`\\] ${name} \\(`));
  // Two C:\ paths with a space in the user name, plus a folder that matches nothing.
  const w = 'C:\\Users\\Jo Smith\\Documents\\KiCad\\9.0\\3rdparty\\plugins';
  const t2 = await check(ctx, `${w}\\org_example_absent ${w}\\my_hand_copied_plugin ${w}\\org_example_ipc-plain`);
  assert.match(t2, /^1 of your 2 plugins has no IPC build[^.]*\. We could not match 1 entry you gave to a plugin\./);
  assert.match(ctx.$('unmatched').textContent, /my_hand_copied_plugin/);
});

test('synthetic: installed_packages.json in a code fence is checked as the file; with a line of text around it the paste is refused', async () => {
  const ctx = await page({ overrides: syntheticSite(), nowMs: synNowMs, hash: '#check' });
  const pretty = JSON.stringify(JSON.parse(SYN_INSTALLED), null, 4);
  await check(ctx, pretty);
  const headline = ctx.doc.querySelector('#results .result-head').textContent;
  const rows = ctx.doc.querySelectorAll('#results tbody tr').length;
  assert.match(headline, /of your \d+ plugins/);
  for (const text of ['```json\n' + pretty + '\n```', '```\n' + pretty + '\n```', `\u200b${pretty}`]) {
    const t0 = Date.now();
    await check(ctx, text);
    assert.ok(Date.now() - t0 < 2000, 'no freeze');
    assert.equal(ctx.doc.querySelector('#results .result-head').textContent, headline, text.slice(0, 30));
    assert.equal(ctx.doc.querySelectorAll('#results tbody tr').length, rows);
    assert.doesNotMatch(ctx.$('results').textContent, /Lines we could not match/);
  }
  // A line of text before the file: nothing is checked, on the page or in Copy as text.
  const t0 = Date.now();
  const refused = await check(ctx, `Here is my installed_packages.json:\n${pretty}`);
  assert.ok(Date.now() - t0 < 2000, 'no freeze');
  assert.equal(refused, MIXED_INPUT_ERROR + 'Copy as text');
  assert.equal(ctx.$('results').querySelector('.error-box').textContent, MIXED_INPUT_ERROR);
  assert.equal(ctx.$('results').querySelector('.error-box').getAttribute('role'), 'alert');
  assert.equal(ctx.doc.querySelector('#results .result-head'), null);
  assert.equal(ctx.doc.querySelectorAll('#results tbody tr').length, 0);
  assert.equal(ctx.$('ignored'), null, 'the "did not check the text around it" note is gone');
  assert.equal(await copiedText(ctx), `SWIG Cliff check (index as of 2026-11-29)\n${MIXED_INPUT_ERROR}`);
  // Changing the KiCad version re-runs the check without freezing and still refuses.
  const t1 = Date.now();
  setKicad(ctx, '9.0');
  assert.ok(Date.now() - t1 < 2000);
  assert.equal(ctx.$('results').querySelector('.error-box').textContent, MIXED_INPUT_ERROR);
  assert.equal(ctx.doc.querySelector('#results .result-head'), null);
  // A partial copy is refused with a clear message, never read as a list.
  const partial = pretty.slice(pretty.indexOf('"packages"'));
  const text = await check(ctx, partial);
  assert.ok(ctx.doc.querySelector('#results .error-box'));
  assert.match(text, /looks like part of KiCad's installed_packages\.json/);
  assert.doesNotMatch(text, /of your/);
});

test('committed data: the sample in a code fence gives the same headline as the sample; with a leading line it is refused', async () => {
  const ctx = await page({ hash: '#check' });
  const sample = readFileSync(path.join(ROOT, 'samples/installed_packages.sample.json'), 'utf8');
  await check(ctx, sample);
  const headline = ctx.doc.querySelector('#results .result-head').textContent;
  for (const text of ['```json\n' + sample + '```', '```\n' + sample + '\n```']) {
    const t0 = Date.now();
    await check(ctx, text);
    assert.ok(Date.now() - t0 < 2000, 'no freeze');
    assert.equal(ctx.doc.querySelector('#results .result-head').textContent, headline);
  }
  await check(ctx, `Here is my installed_packages.json:\n${sample}`);
  assert.equal(ctx.$('results').querySelector('.error-box').textContent, MIXED_INPUT_ERROR);
  assert.equal(ctx.doc.querySelector('#results .result-head'), null);
  assert.equal(ctx.doc.querySelectorAll('#results tbody tr').length, 0);
});

test('synthetic: a pasted plugin whose IPC builds the chosen KiCad cannot install is "Update needed"', async () => {
  // Review: with KiCad 9.0 (or 8.0) chosen, the row said "IPC build in index" and "make sure
  // you have installed that version", although that KiCad cannot install that build.
  const ctx = await page({ overrides: syntheticSite(), nowMs: synNowMs, hash: '#check' });
  setKicad(ctx, '9.0');
  const text = await check(ctx, 'org.example.fabtype\norg.example.ipc-plain');
  const res = computeCheck(ctx.state, 'org.example.fabtype\norg.example.ipc-plain', null, '9.0');
  assert.deepEqual(res.items.map((i) => [i.identifier, i.category, !!i.ipcConfirm]), [['org.example.fabtype', 'update', false], ['org.example.ipc-plain', 'check', true]]);
  assert.match(text, /declares KiCad 10\.0 or newer, so the Plugin and Content Manager in KiCad 9\.0 will not install it/);
  setKicad(ctx, '8.0');
  const k8 = computeCheck(ctx.state, 'org.example.ipc-plain', null, '8.0');
  assert.equal(k8.items[0].category, 'update');
  assert.doesNotMatch(k8.items[0].reason, /Make sure you have installed that version/);
  assert.doesNotMatch(appText(ctx.doc), FORBIDDEN);
});

// ---------------------------------------------------------------- fifth review regressions

test('synthetic: Select-Object Name, FullName with a hand-copied folder lists it on the page and in Copy as text', async () => {
  // Review repro (a): the hand-copied folder went to a closed "skipped" list; the only
  // "could not match" entry was the "Name FullName" header.
  const ctx = await page({ overrides: syntheticSite(), nowMs: synNowMs, hash: '#check' });
  const W = 'C:\\Users\\jo\\Documents\\KiCad\\9.0\\3rdparty\\plugins';
  const text = await check(ctx, ['Name                          FullName', '----                          --------', `org_example_ipc-plain         ${W}\\org_example_ipc-plain`, `my_hand_copied_swig_plugin    ${W}\\my_hand_copied_swig_plugin`].join('\r\n'));
  assert.match(text, /^Of your 1 plugin, 0 have no IPC build[^.]*\. We could not match 1 entry you gave to a plugin\./);
  assert.match(ctx.$('unmatched').textContent, /my_hand_copied_swig_plugin/);
  assert.doesNotMatch(ctx.$('unmatched').textContent, /FullName/);
  assert.doesNotMatch(ctx.$('skipped').textContent, /my_hand_copied/);
  assert.match(ctx.doc.querySelector('#results .result-lines').textContent, /2 lines were skipped as listing headers/);
  const report = await copiedText(ctx);
  assert.match(report, /\nCould not match, not counted above \(1\); check these:\n\[Check\] C:\\Users\\jo\\[^\n]*my_hand_copied_swig_plugin: /);
  assert.match(report, /\n- 2 lines were skipped as listing headers/);
});

test('synthetic: an exact folder name before a path, a label or prose before a path: nothing is skipped', async () => {
  // Review repros (b) and (c).
  const ctx = await page({ overrides: syntheticSite(), nowMs: synNowMs, hash: '#check' });
  const W = 'C:\\Users\\jo\\Documents\\KiCad\\9.0\\3rdparty\\plugins';
  const b = await check(ctx, `org_example_ipc-plain\norg_example_absent ${W}\\my_plugin`);
  assert.match(b, /^1 of your 2 plugins has no IPC build[^.]*\. We could not match 1 entry/);
  assert.equal(ctx.$('skipped'), null);
  assert.equal(ctx.doc.querySelectorAll('#results tbody tr').length, 2);
  const c = await check(ctx, `org_example_ipc-plain\nMy Helper: ~/Documents/KiCad/9.0/3rdparty/plugins/com_example_helper\nI also have KiKit and InteractiveHtmlBom copied into ${W}`);
  assert.match(c, /^Of your 1 plugin, 0 have no IPC build[^.]*\. We could not match 4 entries/);
  assert.equal(ctx.$('skipped'), null);
  assert.match(ctx.$('unmatched').textContent, /com_example_helper/);
  assert.match(ctx.$('unmatched').textContent, /I also have KiKit and InteractiveHtmlBom copied into/);
  assert.doesNotMatch(appText(ctx.doc), FORBIDDEN);
});

test('committed data: Select-Object and "folder C:\\path" pastes count every plugin row (plugins picked at test time)', async () => {
  // Structure only: the plugins are picked from the current data, so the nightly gate never
  // depends on one plugin's status.
  const ctx = await page({ hash: '#check' });
  const ipc = realData.plugins.find((p) => p.status === 'ipc');
  const swig = realData.plugins.find((p) => p.status === 'swig');
  const W = 'C:\\Users\\jo\\Documents\\KiCad\\9.0\\3rdparty\\plugins';
  const f = (p) => p.identifier.replace(/\./g, '_');
  await check(ctx, ['Name          FullName', '----          --------', `${f(ipc)}  ${W}\\${f(ipc)}`, `my_hand_copied_swig_plugin  ${W}\\my_hand_copied_swig_plugin`].join('\r\n'));
  assert.match(ctx.doc.querySelector('#results .result-head').textContent, /^Of your 1 plugin, .* We could not match 1 entry you gave to a plugin\./);
  assert.match(ctx.$('unmatched').textContent, /my_hand_copied_swig_plugin/);
  await check(ctx, `${f(ipc)}\n${f(swig)} ${W}\\my_plugin`);
  assert.match(ctx.doc.querySelector('#results .result-head').textContent, /^\d+ of your 2 plugins .* We could not match 1 entry you gave to a plugin\./);
  assert.equal(ctx.doc.querySelectorAll('#results tbody tr').length, 2);
  assert.equal(ctx.$('skipped'), null);
});

test('synthetic: the skipped list opens when a skipped line holds a path or a name from tree output', async () => {
  const ctx = await page({ overrides: syntheticSite(), nowMs: synNowMs, hash: '#check' });
  await check(ctx, ['total 16', 'drwxr-xr-x@  9 jo  staff   288 Nov 29 10:00 org_example_absent'].join('\n'));
  assert.equal(ctx.$('skipped').open, false);
  assert.match(ctx.$('skipped').querySelector('summary').textContent, /^1 pasted line was skipped as listing headers/);
  await check(ctx, ['.', '├── org_example_absent', '│   └── __init__.py', '└── hand_copied_thing'].join('\n'));
  assert.equal(ctx.$('skipped').open, true);
  assert.match(ctx.$('unmatched').textContent, /hand_copied_thing/);
});

test('index.html shows an error when the page code cannot load, never "Loading data..." forever', async () => {
  // Review: a regex Safari before 16.4 cannot parse made core.mjs fail to load with no message.
  const loader = /<script type="module">([\s\S]*?)<\/script>/.exec(html)[1];
  assert.match(loader, /import\('\.\/js\/app\.mjs'\)/);
  assert.match(html, /<script nomodule>/);
  const dom = new JSDOM(html, { url: 'http://localhost/', runScripts: 'outside-only' });
  dom.window.__fakeImport = () => Promise.reject(new SyntaxError('Invalid regular expression: invalid group specifier name'));
  dom.window.eval(loader.replace("import('./js/app.mjs')", 'window.__fakeImport()'));
  await new Promise((r) => setTimeout(r, 0));
  const doc = dom.window.document;
  assert.equal(doc.getElementById('banner').hidden, false);
  assert.match(doc.getElementById('banner').textContent, /^The page could not start in this browser \(Invalid regular expression: invalid group specifier name\)\. Nothing here says any plugin is fine\./);
  assert.equal(doc.getElementById('hero-big').textContent, 'The page could not start, so nothing was loaded.');
  assert.equal(doc.getElementById('asof').textContent, 'Not loaded.', 'no "Loading data..." left on the page');
  assert.doesNotMatch(doc.getElementById('banner').textContent, FORBIDDEN);
});

// ---------------------------------------------------------------- sixth review regressions

/** Put text in the box the way a browser does when the user types or pastes (an input event). */
function typeInto(ctx, text) {
  ctx.$('paste').value = text;
  ctx.$('paste').dispatchEvent(new ctx.dom.window.Event('input', { bubbles: true }));
}
const headOf = (ctx) => ctx.doc.querySelector('#results .result-head')?.textContent ?? null;

test('synthetic: changing the KiCad version or system never re-shows results for text no longer in the box', async () => {
  // Review repro: check one IPC plugin, replace the box with that plugin plus a SWIG-only one,
  // do not click Check, change the KiCad version. The page re-rendered "Of your 1 plugin, 0
  // have no IPC build" for the old text under a box holding the new list.
  for (const change of [(ctx) => setKicad(ctx, '9.0'), (ctx) => setOs(ctx, 'macos')]) {
    // (a) The box changed without an input event (as a script or a test sets it): the re-run
    // reads what is in the box now.
    let ctx = await page({ overrides: syntheticSite(), nowMs: synNowMs, hash: '#check' });
    await check(ctx, 'org.example.ipc-plain');
    assert.match(headOf(ctx), /^Of your 1 plugin, 0 have no IPC build/);
    ctx.$('paste').value = 'org.example.ipc-plain\norg.example.absent';
    change(ctx);
    assert.match(headOf(ctx), /^1 of your 2 plugins has no IPC build/);
    assert.equal(ctx.doc.querySelectorAll('#results tbody tr').length, 2);

    // (b) The user types or pastes (an input event): the old results come down at once, with a
    // note to click Check, and no headline, table or Copy as text for the old text is left.
    ctx = await page({ overrides: syntheticSite(), nowMs: synNowMs, hash: '#check' });
    await check(ctx, 'org.example.ipc-plain');
    typeInto(ctx, 'org.example.ipc-plain\norg.example.absent');
    assert.equal(headOf(ctx), null);
    assert.equal(ctx.doc.querySelectorAll('#results tbody tr').length, 0);
    assert.ok(![...ctx.doc.querySelectorAll('#results button')].some((b) => b.textContent === 'Copy as text'));
    assert.match(ctx.$('results').textContent, /changed after the last check/);
    assert.match(ctx.$('results').textContent, /Click Check/);
    assert.doesNotMatch(ctx.$('results').textContent, /of your/i);
    assert.doesNotMatch(appText(ctx.doc), FORBIDDEN);
    // Then changing the version or system checks what is in the box now.
    change(ctx);
    assert.match(headOf(ctx), /^1 of your 2 plugins has no IPC build/);
    // And clicking Check after an edit does the same.
    typeInto(ctx, 'org.example.ipc-plain');
    assert.equal(headOf(ctx), null);
    ctx.$('run').click();
    assert.match(headOf(ctx), /^Of your 1 plugin, 0 have no IPC build/);
  }
});

test('synthetic: an emptied box, a cleared page or an untouched box never brings back old results', async () => {
  const ctx = await page({ overrides: syntheticSite(), nowMs: synNowMs, hash: '#check' });
  await check(ctx, 'org.example.ipc-plain');
  typeInto(ctx, '');
  assert.equal(headOf(ctx), null);
  setKicad(ctx, '9.0');
  assert.equal(headOf(ctx), null, 'an empty box is never re-checked into the old result');
  assert.match(ctx.$('results').textContent, /changed after the last check/);
  // Clear, then type without clicking Check: a version change does not check on its own.
  ctx.$('clear').click();
  typeInto(ctx, 'org.example.absent');
  setKicad(ctx, '10.0');
  assert.equal(ctx.$('results').textContent, '');
  // Typing the same text back (an undo) leaves the note up; Check brings the result back.
  await check(ctx, 'org.example.absent');
  typeInto(ctx, 'org.example.absent ');
  typeInto(ctx, 'org.example.absent');
  assert.equal(headOf(ctx), null);
  ctx.$('run').click();
  assert.match(headOf(ctx), /^Of your 1 plugin, 1 has no IPC build/);
});

test('synthetic: after a dropped-file error, a version change never shows the earlier text as if it were the file', async () => {
  const ctx = await page({ overrides: syntheticSite(), nowMs: synNowMs, hash: '#check' });
  await check(ctx, 'org.example.ipc-plain');
  const drop = new ctx.dom.window.Event('drop', { cancelable: true });
  Object.defineProperty(drop, 'dataTransfer', { value: { files: [{ size: 10 }, { size: 10 }] } });
  ctx.$('drop').dispatchEvent(drop);
  assert.match(ctx.$('results').textContent, /You dropped 2 files\. .*Nothing was checked\./);
  setKicad(ctx, '9.0');
  setOs(ctx, 'linux');
  assert.match(ctx.$('results').textContent, /You dropped 2 files\. .*Nothing was checked\./);
  assert.equal(headOf(ctx), null);
});

// ---------------------------------------------------------------- third review regressions

// The index entries from the review repros, as the official index declared them on 2026-11-29
// (frozen here, so the nightly data can change without changing these tests).
const REVIEW_PACKAGES = [
  ['vn.thanhduongvs.fanout-tool', 'Fanout Tool', [['1.0.0', 'stable', ['linux', 'windows']]]],
  ['vn.thanhduongvs.component-position', 'Component Position Exporter', [['1.0.1', 'stable', ['linux', 'windows']], ['1.0.0', 'stable', ['linux', 'windows']]]],
  ['com.github.f-blaze.velatrace', 'VelaTrace', [['0.1.0', 'testing', ['windows']]]],
].map(([identifier, name, vs]) => ({ identifier, name, type: 'plugin', versions: vs.map(([version, status, platforms]) => ({ version, status, platforms, runtime: 'ipc', kicad_version: '10.0' })) }));
REVIEW_PACKAGES.push({
  identifier: 'com.github.mey-26.kicad-layout-clone',
  name: 'Layout Clone',
  type: 'plugin',
  versions: ['0.3.6', '0.3.5', '0.3.4'].map((version) => ({ version, status: 'testing', platforms: ['windows'], runtime: 'ipc', kicad_version: '10.0', kicad_version_max: '10.0' })),
});
const headOf3 = (ctx) => ctx.doc.querySelector('#results .result-head')?.textContent;
const resultChips = (ctx) => [...ctx.doc.querySelectorAll('#results tbody tr > td:nth-child(3) > .chip')].map((c) => c.textContent.replace(/^\W+/, ''));

test('review repro (1): IPC builds only for other systems, pasted with macOS chosen, count as No IPC build in the headline', async () => {
  const ctx = await page({ overrides: syntheticSite({ extra: REVIEW_PACKAGES }), nowMs: synNowMs, hash: '#check' });
  setOs(ctx, 'macos');
  const paste = 'vn_thanhduongvs_fanout-tool\nvn_thanhduongvs_component-position\ncom_github_f-blaze_velatrace';
  await check(ctx, paste);
  // Before: "0 of your 3 plugins have no IPC build in the index as of 2026-11-29", with all three Check.
  assert.equal(headOf3(ctx), '3 of your 3 plugins have no IPC build in the index as of 2026-11-29; index status is what authors declared, not a test.');
  assert.deepEqual(resultChips(ctx), ['No IPC build', 'No IPC build', 'No IPC build']);
  assert.match(ctx.$('results').textContent, /declared only for linux, windows, not macos, so KiCad 11 on macos will not offer them, and a copy installed through the Plugin and Content Manager on macos is not an IPC build\. Counted as no IPC build/);
  const report = await copiedText(ctx);
  assert.match(report, /^SWIG Cliff check \(index as of 2026-11-29\)\n3 of your 3 plugins have no IPC build/);
  // No system chosen: each is a check, and the headline says so.
  setOs(ctx, '');
  assert.equal(headOf3(ctx), '0 of your 3 plugins have no IPC build in the index as of 2026-11-29, and 3 need a check; index status is what authors declared, not a test.');
  // Windows: all three have an IPC build for it (VelaTrace's is testing only).
  setOs(ctx, 'windows');
  assert.equal(headOf3(ctx), '0 of your 3 plugins have no IPC build in the index as of 2026-11-29, and 3 need a check (they have an IPC build in the index, but we cannot see which version you have installed, so check each); index status is what authors declared, not a test.');
  assert.deepEqual(resultChips(ctx).sort(), ['Check: IPC build in index (testing only), confirm your installed version', 'Check: IPC build in index, confirm your installed version', 'Check: IPC build in index, confirm your installed version']);
  // Linux: VelaTrace (Windows only) is No IPC build, the other two have an IPC build for Linux.
  setOs(ctx, 'linux');
  assert.match(headOf3(ctx), /^1 of your 3 plugins has no IPC build in the index as of 2026-11-29, and 2 need a check \(they have an IPC build in the index, but we cannot see which version you have installed, so check each\)/);
});

test('review repro (2): a pasted plugin whose IPC builds all stop at KiCad 10.0 is named as a check in the headline', async () => {
  const ctx = await page({ overrides: syntheticSite({ extra: REVIEW_PACKAGES }), nowMs: synNowMs, hash: '#check' });
  setOs(ctx, 'windows');
  await check(ctx, 'com_github_mey-26_kicad-layout-clone');
  // Before: "Of your 1 plugin, 0 have no IPC build in the index" and nothing else.
  assert.equal(headOf3(ctx), 'Of your 1 plugin, 0 have no IPC build in the index as of 2026-11-29, and 1 needs a check; index status is what authors declared, not a test.');
  assert.deepEqual(resultChips(ctx), ['Check']);
  // KiCad 9.0 cannot install those IPC builds (they declare 10.0 to 10.0), so a copy is SWIG:
  // "No IPC build", as for a SWIG install in the file.
  setKicad(ctx, '9.0');
  assert.match(headOf3(ctx), /^Of your 1 plugin, 1 has no IPC build in the index/);
  assert.match(ctx.$('results').textContent, /in KiCad 9\.0 on windows, as chosen above, will not install any IPC build in the index, so a copy installed through it is SWIG/);
  // macOS: no IPC build for it at all.
  setKicad(ctx, '10.0');
  setOs(ctx, 'macos');
  assert.match(headOf3(ctx), /^Of your 1 plugin, 1 has no IPC build in the index/);
});

test('review repro (3): an installed IPC copy whose range stops at 10.0 is named as a check in the headline', async () => {
  const ctx = await page({ overrides: syntheticSite({ extra: REVIEW_PACKAGES }), nowMs: synNowMs, hash: '#check' });
  setOs(ctx, 'windows');
  const file = JSON.stringify({ packages: [installedEntry('com.github.mey-26.kicad-layout-clone', [{ version: '0.3.6', runtime: 'ipc', kicad_version: '10.0', kicad_version_max: '10.0', status: 'testing', platforms: ['windows'], download_url: 'https://example.org/x.zip' }], '0.3.6')] });
  await check(ctx, file);
  assert.equal(headOf3(ctx), 'Of your 1 plugin, 0 have no IPC build in the index as of 2026-11-29, and 1 needs a check; index status is what authors declared, not a test.');
  assert.match(await copiedText(ctx), /\n\[Check\] Layout Clone \(com\.github\.mey-26\.kicad-layout-clone\)/);
});

test('committed data: OS-limited IPC builds pasted with a system they leave out are No IPC build (plugins picked at test time)', async () => {
  const ctx = await page({ hash: '#check' });
  // Plugins whose IPC builds for KiCad 11 are all declared for some systems only, and a system
  // none of them covers. The nightly data decides which plugins these are.
  const OSES = ['linux', 'macos', 'windows'];
  const limited = realData.plugins.filter((p) => p.status === 'ipc').map((p) => {
    const ipc = (p.versions || []).filter((v) => v.runtime === 'ipc' && v.status !== 'deprecated' && (v.kicad_version_max === null || Number.parseFloat(v.kicad_version_max) >= 11));
    const left = OSES.filter((os) => ipc.length && ipc.every((v) => Array.isArray(v.platforms) && v.platforms.length && !v.platforms.includes(os)));
    return { p, left };
  }).filter((x) => x.left.length);
  for (const os of OSES) {
    const picked = limited.filter((x) => x.left.includes(os)).map((x) => x.p);
    if (!picked.length) continue;
    setOs(ctx, os);
    await check(ctx, picked.map((p) => p.identifier).join('\n'));
    const n = picked.length;
    assert.match(headOf3(ctx), new RegExp(`^(?:Of your 1 plugin, 1 has|${n} of your ${n} plugins have) no IPC build in the index as of `), `${os}: ${headOf3(ctx)}`);
    assert.ok(resultChips(ctx).every((c) => c === 'No IPC build'), os);
  }
  // Every Check row in the data, pasted with no system chosen, is named in the headline.
  const checks = realData.plugins.filter((p) => p.status === 'ipc-check' || p.status === 'unknown');
  if (checks.length) {
    setOs(ctx, '');
    await check(ctx, checks.map((p) => p.identifier).join('\n'));
    assert.doesNotMatch(headOf3(ctx), /^(?:Of your 1 plugin, 0 have|0 of your \d+ plugins have) no IPC build in the index as of [^,;]*; index status/, headOf3(ctx));
  }
});

test('the stale-data banner is worked out again on every Check, so a tab left open for days still warns', async () => {
  const site = syntheticSite();
  let nowMs = synNowMs;
  const dom = new JSDOM(html, { url: 'http://localhost/#check', pretendToBeVisual: true });
  const doc = dom.window.document;
  await boot({ doc, win: dom.window, fetchFn: makeFetch(site), now: () => nowMs });
  const ctx = { dom, doc, $: (id) => doc.getElementById(id) };
  await check(ctx, 'org.example.ipc-plain');
  assert.equal(ctx.$('banner').hidden, true, 'fresh at load and at the first check');
  nowMs = synNowMs + 4 * 86400e3; // the tab stays open for four days
  await check(ctx, 'org.example.ipc-plain');
  assert.equal(ctx.$('banner').hidden, false);
  assert.match(ctx.$('banner').textContent, /This data was fetched 4 days ago/);
  assert.match(ctx.doc.querySelector('#results .result-lines').textContent, /^This data was fetched 4 days ago/);
  assert.match(await copiedText(ctx), /\n- This data was fetched 4 days ago/);
});

test('the stale-data banner keeps a banner that was already up', async () => {
  const site = syntheticSite();
  site['data/alternatives.json'] = 404;
  const ctx = await page({ overrides: site, nowMs: synNowMs + 5 * 86400e3 });
  assert.match(ctx.$('banner').textContent, /Could not load the list of known alternatives/);
  assert.match(ctx.$('banner').textContent, /fetched 5 days ago/);
});

// ---------------------------------------------------------------- seventh review regressions

// Freerouting and kicad2ant as the official index declared them on 2026-11-29 (frozen here, so
// the nightly data can change without changing these tests).
const FREEROUTING = {
  identifier: 'app.freerouting.kicad-plugin',
  name: 'Freerouting',
  type: 'plugin',
  versions: [
    ['2.6.0', 'ipc'], ['2.5.0', 'ipc'], ['2.4.1', null], ['2.3.0', null],
  ].map(([version, runtime]) => ({ version, status: 'stable', kicad_version: '6.0', ...(runtime ? { runtime } : {}), download_url: 'https://example.org/x.zip' })),
};
const KICAD2ANT = {
  identifier: 'com.github.sijah.kicad2ant',
  name: 'kicad2ant',
  type: 'plugin',
  versions: [
    { version: '2.0.0', status: 'stable', kicad_version: '10.0', runtime: 'ipc', download_url: 'https://example.org/x.zip' },
    { version: '1.0.0', status: 'stable', kicad_version: '10.0', kicad_version_max: '10.99', runtime: 'swig', download_url: 'https://example.org/x.zip' },
  ],
};

test('review repros (a)-(d): any other word or number on a matched pasted line turns "IPC build in index" into Check', async () => {
  const ctx = await page({ overrides: syntheticSite({ extra: [FREEROUTING, KICAD2ANT] }), nowMs: synNowMs, hash: '#check' });
  setOs(ctx, 'linux');
  setKicad(ctx, '10.0');
  const F = 'app.freerouting.kicad-plugin';
  const repros = [
    // (a) sentence-final period
    [`${F} version 2.4.1.`, 'Freerouting', 'version 2.4.1.'],
    [`I have ${F} 2.4.1.`, 'Freerouting', 'I have 2.4.1.'],
    ['com.github.sijah.kicad2ant 1.0.', 'kicad2ant', '1.0.'],
    // (b) "v." before the number
    [`${F} v.2.4.1`, 'Freerouting', 'v.2.4.1'],
    // (c) suffixes
    [`${F} 2.4.1rc1`, 'Freerouting', '2.4.1rc1'],
    [`${F} 2.4.1b`, 'Freerouting', '2.4.1b'],
    // (d) words that mean SWIG without spelling it
    [`${F} (legacy)`, 'Freerouting', '(legacy)'],
    [`${F} (old version)`, 'Freerouting', '(old version)'],
    [`${F} (not updated)`, 'Freerouting', '(not updated)'],
    [`${F} (S W I G)`, 'Freerouting', '(S W I G)'],
    // The earlier repros and the IPC build's own version: still text we did not read.
    [`${F} 2.4.1 (swig)`, 'Freerouting', '2.4.1 (swig)'],
    [`${F} 2.6.0`, 'Freerouting', '2.6.0'],
    [`${F} (KiCad 10.0)`, 'Freerouting', '(KiCad 10.0)'],
    [`- ${F} ✗`, 'Freerouting', '- ✗'],
    [`1. ${F}`, 'Freerouting', '1.'],
  ];
  for (const [line, name, left] of repros) {
    const text = await check(ctx, line);
    assert.deepEqual(resultChips(ctx), ['Check'], line);
    assert.doesNotMatch(text, /IPC build in index \(|has an IPC build in the index \(we cannot see/, line);
    assert.match(headOf3(ctx), /^Of your 1 plugin, 0 have no IPC build in the index as of 2026-11-29, and 1 needs a check;/, line);
    const row = ctx.doc.querySelector('#results tbody tr').textContent;
    assert.match(row, /but the line you pasted also holds text we did not read, so we cannot tell which version you have installed\. Check that it is 2\.\d\.0 or another IPC build\./, line);
    assert.doesNotMatch(row, /Make sure you have installed that version/, line);
    assert.ok(row.includes(`Line 1 also holds text we did not read ("${left}")`), `${line}: ${row}`);
    const report = await copiedText(ctx);
    assert.match(report, new RegExp(`\\n\\[Check\\] ${name} \\(`), line);
    assert.doesNotMatch(report, /\[IPC build in index/, line);
  }
  // Nothing else on the line, or only list marks, quotes, table bars and recognised listing
  // columns: no leftover note, but still never a calm result, because a paste cannot show the
  // installed version. The row is "Check: IPC build in index, confirm your installed version".
  const CONFIRM = 'Check: IPC build in index, confirm your installed version';
  const W = 'C:\\Users\\jo\\Documents\\KiCad\\10.0\\3rdparty\\plugins';
  for (const line of [F, `- ${F}`, `* ${F}`, `\`${F}\``, `| ${F} |`, `"${F}",`, 'app_freerouting_kicad-plugin', `${W}\\app_freerouting_kicad-plugin`,
    '29.11.2026  17:26    <DIR>          app_freerouting_kicad-plugin',
    'd-----        11/29/2026   5:26 PM                app_freerouting_kicad-plugin',
    'drwxr-xr-x@  9 jo  staff   288 Nov 29 10:00 app_freerouting_kicad-plugin',
    '├── app_freerouting_kicad-plugin',
    `app_freerouting_kicad-plugin   ${W}\\app_freerouting_kicad-plugin`]) {
    await check(ctx, line);
    assert.deepEqual(resultChips(ctx), [CONFIRM], line);
    assert.doesNotMatch(ctx.$('results').textContent, /holds text we did not read/, line);
  }
  // A path counts as read only when it ends in 3rdparty/plugins (or is just plugins/).
  for (const line of ['~/.local/share/kicad/10.0/3rdparty/plugins/app_freerouting_kicad-plugin', './app_freerouting_kicad-plugin', 'plugins/app_freerouting_kicad-plugin']) {
    await check(ctx, line);
    assert.deepEqual(resultChips(ctx), [CONFIRM], line);
    assert.doesNotMatch(ctx.$('results').textContent, /holds text we did not read/, line);
  }
  for (const line of ['~/backup/2.4.1/app_freerouting_kicad-plugin', '~/old-swig/app_freerouting_kicad-plugin', '74. / app_freerouting_kicad-plugin', 'C:\\old-swig\\plugins\\app_freerouting_kicad-plugin', '~/.local/share/kicad/10.0/scripting/plugins/app_freerouting_kicad-plugin']) {
    await check(ctx, line);
    assert.deepEqual(resultChips(ctx), ['Check'], line);
  }
  // Another plugin on the line is matched, not text we did not read.
  await check(ctx, `${F}, org.example.swig-declared`);
  assert.deepEqual(resultChips(ctx).sort(), [CONFIRM, 'No IPC build']);
  // A third word on such a line makes every plugin row on it a check.
  await check(ctx, `${F} org_example_ipc-plain my_hand_copied_plugin`);
  assert.deepEqual(resultChips(ctx), ['Check', 'Check']);
  // Free text never makes a row look better: a SWIG-only plugin stays No IPC build.
  await check(ctx, 'org.example.swig-declared 2.0 (ipc)');
  assert.deepEqual(resultChips(ctx), ['No IPC build']);
  assert.match(ctx.$('results').textContent, /Line 1 also holds text we did not read \("2\.0 \(ipc\)"\)/);
});

test('committed data: a pasted IPC plugin with any other word on its line is Check (plugins picked at test time)', async () => {
  const ctx = await page({ hash: '#check' });
  const ipc = realData.plugins.filter((p) => p.status === 'ipc').slice(0, 5);
  for (const p of ipc) {
    for (const extra of ['2.4.1.', 'v.1.0', '(legacy)', 'old']) {
      const res = computeCheck(ctx.state, `${p.identifier} ${extra}`, null, '10.0');
      const row = res.items.find((i) => i.identifier === p.identifier);
      assert.ok(row, p.identifier);
      assert.ok(!['ipc-in-index', 'ipc-declared'].includes(row.category), `${p.identifier} ${extra}: ${row.category}`);
      assert.ok(row.notes.some((n) => n.includes(`("${extra}")`)), `${p.identifier} ${extra}`);
    }
  }
});

/** A small seeded random generator (mulberry32), so a failure can be replayed. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test('fuzz (seeded): a matched line with any random leftover token is a plain Check (or worse) with a note quoting it', async () => {
  const site = syntheticSite({ extra: [FREEROUTING, KICAD2ANT] });
  const ctx = await page({ overrides: site, nowMs: synNowMs, hash: '#check' });
  const { rows } = buildBoard({ packages: site['data/data.json'].plugins.map((p) => ({ ...p })) });
  const lookup = buildLookup(rows);
  const ipcIds = ctx.state.data.plugins.filter((p) => p.status === 'ipc').map((p) => p.identifier);
  assert.ok(ipcIds.length >= 4);
  const r = rng(20261130);
  const pick = (list) => list[Math.floor(r() * list.length)];
  const digits = () => String(Math.floor(r() * 100));
  const WORDS = ['legacy', 'old', 'swig', 'SWIG', 'S W I G', 'not updated', 'version', 'ver', 'installed', 'ipc', 'IPC', 'ok', 'works', 'broken', 'beta', 'rc', 'dev', 'nightly', 'latest', 'stable', 'from', 'git', 'master', 'yes', 'no', 'x'];
  const UNICODE = ['é', 'ß', 'Ω', 'д', 'ж', '日本', '版', '旧', 'ü', '✓', '✗', '⚠', '★', '🙂', '٢', '²', '５', 'Ａ', '€', '℃', '½', 'ⅳ', 'ä̈'];
  const PUNCT = ['', '.', ',', ')', ':', '!', '?', ';', '…', '.)', ').', '"', "'"];
  const versionish = () => {
    const n = 1 + Math.floor(r() * 3);
    const core = Array.from({ length: n }, digits).join('.');
    return `${pick(['', 'v', 'v.', 'V', 'ver ', 'r', '#', '=', '@'])}${core}${pick(['', 'rc1', 'b', 'a2', '-beta', '+git', '-dev', '_1', 'x'])}`;
  };
  const tokenOf = () => {
    let t;
    switch (Math.floor(r() * 5)) {
      case 0: t = `${versionish()}${pick(PUNCT)}`; break;
      case 1: t = `${pick(WORDS)}${pick(PUNCT)}`; break;
      case 2: t = `${pick(UNICODE)}${r() < 0.5 ? pick(UNICODE) : ''}`; break;
      case 3: t = `${pick(['(', '[', '{', '<', '"', '“'])}${r() < 0.5 ? pick(WORDS) : versionish()}${pick([')', ']', '}', '>', '"', '”'])}${pick(PUNCT)}`; break;
      default: t = `${digits()}${pick(PUNCT)}`;
    }
    return t;
  };
  const SEP = [' ', '  ', '\t', ', ', ' | ', ' - ', ': ', ' (', ' — ', ' / '];
  let n = 0;
  let controls = 0;
  let errors = 0;
  for (let i = 0; i < 1500; i++) {
    const id = pick(ipcIds);
    const name = r() < 0.5 ? id : folderKey(id);
    let tok = tokenOf();
    // Keep only tokens that hold a letter, digit or symbol after the page's own clean-up, and
    // that do not themselves match a package (a second package on a line is not leftover text).
    const cleaned = cleanText(tok);
    if (!/[\p{L}\p{N}\p{S}]/u.test(cleaned) || matchToken(cleaned.trim(), lookup)) continue;
    const before = r() < 0.4;
    const line = `${pick(['', '- ', '* ', '1. ', '• ', '`'])}${before ? `${tok}${pick(SEP)}${name}` : `${name}${pick(SEP)}${tok}`}`;
    const os = pick([null, 'linux', 'macos', 'windows']);
    const kicad = pick([null, '9.0', '10.0', '10.99']);
    const res = computeCheck(ctx.state, line, os, kicad);
    if (res.error) {
      // A line that starts like JSON ("{rc1} ...") is refused with a message: nothing is counted.
      assert.match(res.error, /installed_packages\.json|JSON/, JSON.stringify(line));
      errors += 1;
      continue;
    }
    const rowsFor = res.items.filter((it) => it.identifier === id);
    assert.ok(rowsFor.length <= 1, `${JSON.stringify(line)} gives at most one row for ${id}`);
    if (!rowsFor.length) {
      // The identifier itself was not matched ("id:" with a colon glued on): the line is listed
      // under "could not match", which is a check, never a calm row.
      assert.ok(res.items.length && res.items.every((it) => it.status === 'unrecognized'), JSON.stringify(line));
      continue;
    }
    assert.ok(!['ipc-in-index', 'ipc-declared'].includes(rowsFor[0].category), `seed 20261130, case ${i}: ${JSON.stringify(line)} os=${os} kicad=${kicad} gave ${rowsFor[0].category}`);
    assert.ok(!rowsFor[0].ipcConfirm, `seed 20261130, case ${i}: ${JSON.stringify(line)}: leftover text makes it a plain Check`);
    assert.ok(rowsFor[0].notes.some((x) => /also holds text we did not read/.test(x)), `seed 20261130, case ${i}: ${JSON.stringify(line)}: a note quotes the text`);
    const s = summarizeUser(res.items, '2026-11-29', { kicad });
    assert.doesNotMatch(s.headline, /has an IPC build in the index \(we cannot see|have an IPC build in the index \(we cannot see|declares? runtime "ipc"/, JSON.stringify(line));
    n += 1;
    // Control: the same plugin alone on its line is "Check: IPC build in index, confirm your
    // installed version" with no leftover note, so the fuzz is not vacuous.
    const alone = computeCheck(ctx.state, name, os, kicad).items[0];
    if (alone?.ipcConfirm && !alone.notes.some((x) => /also holds text/.test(x))) controls += 1;
  }
  assert.ok(n > 1000, `ran ${n} cases (${errors} refused as broken JSON)`);
  assert.ok(controls > 200, `controls ${controls}`);
  // A few through the page itself (click Check), with the system and KiCad version chosen.
  setOs(ctx, 'linux');
  setKicad(ctx, '10.0');
  for (const line of ['app.freerouting.kicad-plugin 2.4.1.)', '`app_freerouting_kicad-plugin` (旧)', 'app.freerouting.kicad-plugin\t５.０', 'app.freerouting.kicad-plugin — ⚠']) {
    await check(ctx, line);
    assert.deepEqual(resultChips(ctx), ['Check'], line);
  }
});

test('review notes: IPC declared outside the index, inferred SWIG in paste mode, and the GitHub fetch label say only what is known', async () => {
  // A plugin not in the official index, installed from a local file, that declares "ipc".
  const ctx = await page({ overrides: syntheticSite({ extra: REVIEW_PACKAGES }), nowMs: synNowMs, hash: '#check' });
  setKicad(ctx, '10.0');
  const file = JSON.stringify({ packages: [installedEntry('com.example.foo', [{ version: '1.0', runtime: 'ipc', kicad_version: '9.0', status: 'stable', download_url: 'https://example.org/x.zip' }], '1.0', { repository_name: 'Local file', repository_id: '' })] });
  await check(ctx, file);
  assert.equal(headOf3(ctx), 'Of your 1 plugin, 0 have no IPC build in the index as of 2026-11-29, and 1 declares runtime "ipc" in your installed version\'s own metadata (not in the official index); index status is what authors declared, not a test.');
  assert.deepEqual(resultChips(ctx), ['IPC declared (not in the official index)']);
  assert.doesNotMatch(ctx.$('results').textContent, /both the index/);
  assert.doesNotMatch(await copiedText(ctx), /both the index/);
  // VelaTrace pasted with KiCad 9.0 on Windows: "Update needed", inferred, not read from a file.
  setOs(ctx, 'windows');
  setKicad(ctx, '9.0');
  await check(ctx, 'com.github.f-blaze.velatrace');
  assert.deepEqual(resultChips(ctx), ['Update needed']);
  assert.match(headOf3(ctx), /^Of your 1 plugin, 0 have no IPC build in the index as of 2026-11-29, and 1 needs an update because the version you have installed is likely SWIG, inferred from the KiCad version you chose;/);
  assert.doesNotMatch(ctx.$('results').textContent, /the version you have installed is SWIG\b/);
  // An incomplete GitHub run is never called a full fetch.
  const site = syntheticSite();
  site['data/data.json'].github = { complete: false, errors: ['x'], fetched_at: SYN_NOW };
  const ctx2 = await page({ overrides: site, nowMs: synNowMs });
  assert.match(ctx2.$('gh-note').textContent, /^GitHub numbers were not fully refreshed in the last run \(last GitHub fetch attempt [^)]+\)/);
  assert.doesNotMatch(ctx2.$('gh-note').textContent, /full fetch/);
});

// ---------------------------------------------------------------- paste mode has no calm result

// Via Stitching as the official index declared it on 2026-11-29 (shortened, frozen here): every
// IPC build needs KiCad 10.0 or newer; the only versions KiCad 9.0 can install are SWIG 1.x.
const VIA_STITCHING_PKG = {
  identifier: 'com.github.jOaSbA.via-stitching',
  name: 'Via Stitching',
  type: 'plugin',
  versions: [
    { version: '4.0.0', runtime: 'ipc', kicad_version: '10.0', status: 'stable' },
    { version: '3.0.3', runtime: 'ipc', kicad_version: '10.0', status: 'stable' },
    { version: '1.3.0', runtime: 'swig', kicad_version: '6.0', kicad_version_max: '9.0', status: 'stable' },
    { version: '1.2.2', runtime: 'swig', kicad_version: '6.0', kicad_version_max: '9.0', status: 'stable' },
    { version: '1.1.0', runtime: 'ipc', kicad_version: '10.0', status: 'stable' },
  ].map((v) => ({ ...v, download_url: 'https://example.org/x.zip' })),
};
const CONFIRM_LABEL = 'Check: IPC build in index, confirm your installed version';
/**
 * Result chips (the Result column of the user's rows) that use the calm, blue colours of an IPC
 * result. An alternative's own board status ("Its own index status now: IPC build in index")
 * is index data about another plugin, not a result, so it is not counted here.
 */
const calmChips = (ctx) => ctx.doc.querySelectorAll('#results tbody tr > td:nth-child(3) > .chip:is(.ipc, .ipc-declared, .ipc-in-index)');

test('review repros: a version on a line of its own never leaves a pasted plugin calm (Linux, KiCad 10.0)', async () => {
  // Before: each gave "[IPC build in index] ... Make sure you have installed that version." with no
  // note; the version line was only listed as "Not recognised as a plugin".
  const ctx = await page({ overrides: syntheticSite({ extra: [FREEROUTING] }), nowMs: synNowMs, hash: '#check' });
  setOs(ctx, 'linux');
  setKicad(ctx, '10.0');
  const F = 'app.freerouting.kicad-plugin';
  for (const paste of [`${F}\n2.4.1`, `${F}\n  installed: 2.4.1 (swig)`, `${F}\nversion 2.4.1 (not updated)`, `- ${F}\n  - 2.4.1`]) {
    const text = await check(ctx, paste);
    assert.deepEqual(resultChips(ctx), [CONFIRM_LABEL], paste);
    const chipEl = ctx.doc.querySelector('#results tbody tr > td:nth-child(3) > .chip');
    assert.equal(chipEl.className, 'chip check', `${paste}: Check colours`);
    assert.equal(calmChips(ctx).length, 0, paste);
    assert.match(headOf3(ctx), /^Of your 1 plugin, 0 have no IPC build in the index as of 2026-11-29, and 1 needs a check \(it has an IPC build in the index, but we cannot see which version you have installed, so check it\); index status is what authors declared, not a test\. We could not match 1 entry/, paste);
    const row = ctx.doc.querySelector('#results tbody tr').textContent;
    // The reason names the IPC builds and their KiCad range, the newest non-IPC version, and how to confirm.
    assert.match(row, /IPC builds in the index: 2\.6\.0, 2\.5\.0 \(each declared for KiCad 6\.0 or newer\)\./, paste);
    assert.match(row, /The index also lists versions that are not IPC builds \(newest: 2\.4\.1, no runtime, which KiCad reads as SWIG\), so the copy you have may be one of those\./, paste);
    assert.match(row, /find this plugin in its Installed tab and check that its version is one of the IPC builds above; or drop your installed_packages\.json here instead/, paste);
    assert.doesNotMatch(text, /Make sure you have installed that version/, paste);
    // The version line is still listed to check.
    assert.match(ctx.$('unmatched').textContent, /2\.4\.1/, paste);
    const report = await copiedText(ctx);
    assert.match(report, /\n\[Check: IPC build in index, confirm your installed version\] Freerouting \(app\.freerouting\.kicad-plugin\): IPC builds in the index: 2\.6\.0, 2\.5\.0/, paste);
    assert.doesNotMatch(report, /\[IPC build in index/, paste);
    assert.match(report, /\n- Checked for KiCad 10\.0, the version chosen in step 1\./, paste);
  }
});

test('review repros: a KiCad 9.0 folder in a pasted path or listing header is used, with a notice, when 10.0 is chosen', async () => {
  // Before: '~/.local/share/kicad/9.0/3rdparty/plugins/com_github_jOaSbA_via-stitching' with the page
  // default KiCad 10.0 gave "[IPC build in index] ... An IPC build (4.0.0) is in the index", though
  // every IPC build needs KiCad 10.0+ and the only 9.0 versions are SWIG 1.x.
  const ctx = await page({ overrides: syntheticSite({ extra: [VIA_STITCHING_PKG] }), nowMs: synNowMs, hash: '#check' });
  setOs(ctx, 'linux');
  assert.equal(ctx.$('kver').value, '10.0', 'the page default');
  const D = 'com_github_jOaSbA_via-stitching';
  const pastes = [
    `~/.local/share/kicad/9.0/3rdparty/plugins/${D}`,
    `C:\\Users\\jo\\Documents\\KiCad\\9.0\\3rdparty\\plugins\\${D}`,
    ['', '    Directory: C:\\Users\\jo\\Documents\\KiCad\\9.0\\3rdparty\\plugins', '', 'Mode                 LastWriteTime         Length Name', '----                 -------------         ------ ----', `d-----        11/29/2026   5:26 PM                ${D}`, ''].join('\r\n'),
    [' Directory of C:\\Users\\jo\\Documents\\KiCad\\9.0\\3rdparty\\plugins', '', `29.11.2026  17:26    <DIR>          ${D}`].join('\r\n'),
    ['/home/jo/.var/app/org.kicad.KiCad/data/kicad/9.0/3rdparty/plugins', `└── ${D}`].join('\n'),
  ];
  for (const paste of pastes) {
    const text = await check(ctx, paste);
    assert.deepEqual(resultChips(ctx), ['Update needed'], paste);
    assert.equal(calmChips(ctx).length, 0, paste);
    const notice = ctx.$('kicad-mismatch');
    assert.ok(notice, `${paste}: a notice`);
    assert.equal(notice.parentElement.id, 'results');
    assert.equal(notice, ctx.$('results').firstElementChild, `${paste}: the notice is at the top of the results`);
    assert.match(notice.textContent, /^Your paste mentions KiCad 9\.0 \(in a folder path\), but KiCad 10\.0 is chosen in step 1\. The rows below were worked out for KiCad 9\.0, the version in your paste/, paste);
    assert.match(headOf3(ctx), /^Of your 1 plugin, 0 have no IPC build in the index as of 2026-11-29, and 1 needs an update because the version you have installed is likely SWIG, inferred from the KiCad version folder named in your paste;/, paste);
    const row = ctx.doc.querySelector('#results tbody tr').textContent;
    assert.match(row, /An IPC build \(4\.0\.0\) is in the index, but it declares KiCad 10\.0 or newer, so the Plugin and Content Manager in KiCad 9\.0 will not install it/, paste);
    assert.match(row, /Worked out for KiCad 9\.0, the KiCad version folder named [^.]*, not the KiCad 10\.0 chosen in step 1\./, paste);
    assert.doesNotMatch(text, /An IPC build \(4\.0\.0\) is in the index\. Make sure/, paste);
    assert.match(text, /Checked for KiCad 9\.0, from the KiCad version folder named in your paste \(KiCad 10\.0 is chosen in step 1\)\./, paste);
    const report = await copiedText(ctx);
    assert.match(report, /^SWIG Cliff check \(index as of 2026-11-29\)\n[^\n]+\n- Your paste mentions KiCad 9\.0 \(in a folder path\), but KiCad 10\.0 is chosen in step 1\./, paste);
    assert.match(report, /\n\[Update needed\] Via Stitching \(/, paste);
  }
  // With 9.0 chosen, the same pastes give the same result, with no notice.
  setKicad(ctx, '9.0');
  for (const paste of pastes) {
    await check(ctx, paste);
    assert.deepEqual(resultChips(ctx), ['Update needed'], paste);
    assert.equal(ctx.$('kicad-mismatch'), null, paste);
    assert.match(headOf3(ctx), /likely SWIG, inferred from the KiCad version you chose;/, paste);
    assert.doesNotMatch(ctx.doc.querySelector('#results tbody tr').textContent, /Worked out for KiCad/, paste);
  }
  // A 10.0 folder with 9.0 chosen: the rows use 10.0 (Check: confirm), with a notice.
  await check(ctx, `~/.local/share/kicad/10.0/3rdparty/plugins/${D}`);
  assert.deepEqual(resultChips(ctx), [CONFIRM_LABEL]);
  assert.match(ctx.$('kicad-mismatch').textContent, /^Your paste mentions KiCad 10\.0 \(in a folder path\), but KiCad 9\.0 is chosen in step 1\./);
});

test('several KiCad version folders in one paste: a notice, and each row uses the folder on or above its line', async () => {
  const ctx = await page({ overrides: syntheticSite({ extra: [VIA_STITCHING_PKG] }), nowMs: synNowMs, hash: '#check' });
  setKicad(ctx, '10.0');
  const paste = [
    '~/.local/share/kicad/9.0/3rdparty/plugins/com_github_jOaSbA_via-stitching',
    '~/.local/share/kicad/10.0/3rdparty/plugins/org_example_ipc-plain',
    'org.example.absent',
  ].join('\n');
  await check(ctx, paste);
  assert.match(ctx.$('kicad-mismatch').textContent, /^Your paste mentions more than one KiCad version folder \(KiCad 9\.0 and KiCad 10\.0\), and KiCad 10\.0 is chosen in step 1\./);
  const res = computeCheck(ctx.state, paste, null, '10.0');
  assert.deepEqual(res.items.map((i) => [i.identifier, i.category, i.kicadUsed]), [
    ['com.github.jOaSbA.via-stitching', 'update', '9.0'],
    ['org.example.ipc-plain', 'check', '10.0'],
    ['org.example.absent', 'no-ipc', '10.0'],
  ]);
  assert.equal(calmChips(ctx).length, 0);
  // Prose that names a KiCad version is not a folder: no notice, the chosen version is used.
  await check(ctx, 'org.example.absent\nI run KiCad 9.0');
  assert.equal(ctx.$('kicad-mismatch'), null);
});

test('the KiCad version the paste check uses is shown next to the paste box', async () => {
  const ctx = await page({ overrides: syntheticSite(), nowMs: synNowMs, hash: '#check' });
  const box = ctx.$('paste-kver');
  assert.ok(box, 'an element beside the paste box');
  assert.ok(box.closest('.card').contains(ctx.$('paste')), 'in the same card as the paste box');
  assert.match(box.textContent, /^Checked for KiCad 10\.0 on any system \(change it in step 1\)\./);
  setKicad(ctx, '9.0');
  setOs(ctx, 'linux');
  assert.match(box.textContent, /^Checked for KiCad 9\.0 on Linux \(change it in step 1\)\./);
  assert.match(box.textContent, /names another KiCad version folder, such as kicad\/9\.0, rows from it are checked for that version, and a notice says so\./);
});

test('a Markdown task list or a numbered reference is a list, not broken JSON', async () => {
  const ctx = await page({ overrides: syntheticSite({ extra: [FREEROUTING] }), nowMs: synNowMs, hash: '#check' });
  for (const paste of ['[ ] app.freerouting.kicad-plugin', '- [ ] app.freerouting.kicad-plugin', '[x] app.freerouting.kicad-plugin', '[1] app.freerouting.kicad-plugin', '[ ] app.freerouting.kicad-plugin\n[ ] org.example.absent']) {
    assert.equal(looksLikeJson(paste), false, paste);
    assert.equal(findInstalledJson(paste).kind, 'list', paste);
    await check(ctx, paste);
    assert.equal(ctx.doc.querySelector('#results .error-box'), null, paste);
    assert.ok(resultChips(ctx).length >= 1, paste);
    assert.equal(calmChips(ctx).length, 0, paste);
  }
  // A checked box ("[x]") is not cut (dir /w could print a folder named x that way): it is
  // listed to check, and the row gets a note quoting it.
  await check(ctx, '[x] app.freerouting.kicad-plugin');
  assert.match(ctx.$('results').textContent, /Line 1 also holds text we did not read \("\[x\]"\)/);
  assert.match(ctx.$('unmatched').textContent, /\[x\]/);
  // An unchecked box is a list mark like "-": nothing left over, nothing unmatched.
  await check(ctx, '- [ ] app.freerouting.kicad-plugin');
  assert.equal(ctx.$('unmatched'), null);
  assert.deepEqual(resultChips(ctx), [CONFIRM_LABEL]);
  // Real JSON still starts like JSON.
  for (const json of ['[]', '[ ]', '[1, 2]', '[1]', '{"packages": []}', '[{"a": 1}]', '["x"]', '[\n]']) assert.equal(looksLikeJson(json), true, json);
});

test('fuzz (seeded): paste mode never gives a calm result, whatever is pasted', async () => {
  // Paste mode cannot see which version is installed, so no pasted row may be "IPC declared" or
  // the old "IPC build in index" result, and the headline never names one. Random pastes mix
  // identifiers and folder names of every board status, paths under random KiCad version folders,
  // listing lines, versions on lines of their own, prose and Markdown marks, with every system
  // and KiCad version choice. Run on the synthetic index and on the committed data.
  const synth = await page({ overrides: syntheticSite({ extra: [FREEROUTING, KICAD2ANT, VIA_STITCHING_PKG] }), nowMs: synNowMs, hash: '#check' });
  const real = await page({ hash: '#check' });
  const r = rng(20261201);
  const pick = (list) => list[Math.floor(r() * list.length)];
  const VERS = ['6.0', '7.0', '8.0', '9.0', '9.99', '10.0', '10.99', '11.0'];
  const lineFor = (ids) => {
    const id = pick(ids);
    const f = folderKey(id);
    switch (Math.floor(r() * 12)) {
      case 0: return id;
      case 1: return f;
      case 2: return `~/.local/share/kicad/${pick(VERS)}/3rdparty/plugins/${f}`;
      case 3: return `C:\\Users\\jo\\Documents\\KiCad\\${pick(VERS)}\\3rdparty\\plugins\\${f}`;
      case 4: return `    Directory: C:\\Users\\jo\\Documents\\KiCad\\${pick(VERS)}\\3rdparty\\plugins`;
      case 5: return `d-----        11/29/2026   5:26 PM                ${f}`;
      case 6: return `drwxr-xr-x@  9 jo  staff   288 Nov 29 10:00 ${f}`;
      case 7: return pick(['2.4.1', '  - 1.0', 'installed: 2.0 (ipc)', 'version 4.0.0', 'IPC', 'works fine', 'v3']);
      case 8: return `${pick(['- ', '* ', '1. ', '- [ ] ', '[x] ', ''])}${pick([id, f])}`;
      case 9: return `├── ${f}`;
      case 10: return `${id} ${pick(['2.6.0', '(ipc)', 'ok', 'KiCad 10.0'])}`;
      default: return pick(['', 'Name', '----', 'total 16', `${f}  ${folderKey(pick(ids))}`]);
    }
  };
  let cases = 0;
  let confirms = 0;
  for (const ctx of [synth, real]) {
    const ids = ctx.state.data.plugins.map((p) => p.identifier);
    for (let i = 0; i < 600; i++) {
      const paste = Array.from({ length: 1 + Math.floor(r() * 5) }, () => lineFor(ids)).join(pick(['\n', '\r\n']));
      const os = pick([null, 'linux', 'macos', 'windows']);
      const kicad = pick(['8.0', '9.0', '10.0', '10.99', null]);
      const res = computeCheck(ctx.state, paste, os, kicad);
      if (res.error) continue;
      assert.equal(res.mode, 'paste', JSON.stringify(paste));
      for (const it of res.items) {
        assert.ok(!['ipc-in-index', 'ipc-declared'].includes(it.category), `seed 20261201, case ${i}: ${JSON.stringify(paste)} os=${os} kicad=${kicad}: ${it.identifier} gave ${it.category}`);
        assert.ok(!['ipc-in-index', 'ipc-declared'].includes(userBucket(it)));
        if (it.ipcConfirm) {
          confirms += 1;
          assert.equal(it.category, 'check');
        }
      }
      const s = summarizeUser(res.items, '2026-11-29', { kicad });
      assert.doesNotMatch(s.headline, /declares? runtime "ipc"|have an IPC build in the index \(we cannot see|has an IPC build in the index \(we cannot see/, JSON.stringify(paste));
      assert.equal(s.counts['ipc-declared'], 0);
      cases += 1;
    }
  }
  assert.ok(cases > 1000, `ran ${cases} cases`);
  assert.ok(confirms > 100, `the Check-confirm path ran ${confirms} times`);
  // A few through the page itself: no calm chip in the results.
  setOs(synth, 'linux');
  for (const paste of ['org.example.ipc-plain', 'org_example_ipc-plain\norg.example.via-b', 'app.freerouting.kicad-plugin\n2.4.1', '~/.local/share/kicad/10.0/3rdparty/plugins/com_github_jOaSbA_via-stitching']) {
    await check(synth, paste);
    assert.equal(calmChips(synth).length, 0, paste);
    assert.ok(resultChips(synth).length >= 1, paste);
  }
});

test('file mode still gives the calm "IPC declared" for a real IPC install, and a check when the installed version is unknown', async () => {
  const ctx = await page({ overrides: syntheticSite({ extra: [VIA_STITCHING_PKG] }), nowMs: synNowMs, hash: '#check' });
  setOs(ctx, 'linux');
  setKicad(ctx, '10.0');
  const ipc4 = { version: '4.0.0', runtime: 'ipc', kicad_version: '10.0', status: 'stable', download_url: 'https://example.org/x.zip' };
  const file = JSON.stringify({ packages: [installedEntry('com.github.jOaSbA.via-stitching', [ipc4], '4.0.0')] });
  await check(ctx, file);
  assert.deepEqual(resultChips(ctx), ['IPC declared']);
  assert.equal(ctx.doc.querySelector('#results tbody tr > td:nth-child(3) > .chip').className, 'chip ipc-declared');
  assert.equal(calmChips(ctx).length, 1, 'the calm-chip check used by the paste tests does see a calm chip');
  assert.equal(headOf3(ctx), 'Of your 1 plugin, 0 have no IPC build in the index as of 2026-11-29, and 1 declares runtime "ipc" in both the index and your installed version; index status is what authors declared, not a test.');
  assert.equal(ctx.$('kicad-mismatch'), null, 'a pasted file has no path, so no version-folder notice');
  assert.doesNotMatch(ctx.$('results').textContent, /A paste cannot show which KiCad you run/, 'the paste-mode line is for pastes only');
  assert.match(ctx.$('results').querySelector('.result-lines li').textContent, /^Checked for KiCad 10\.0, the version chosen in step 1\. installed_packages\.json does not say which KiCad version it belongs to/);
  // The same plugin as a folder KiCad found without metadata: its installed version is unknown.
  const folderOnly = JSON.stringify({ packages: [{ current_version: '0.0', install_timestamp: 1, pinned: false, repository_id: '<unknown>', repository_name: '<unknown>', package: { identifier: 'com.github.jOaSbA.via-stitching', name: 'Via Stitching', type: 'invalid', versions: [{ version: '0.0' }] } }] });
  await check(ctx, folderOnly);
  assert.deepEqual(resultChips(ctx), [CONFIRM_LABEL]);
  assert.equal(calmChips(ctx).length, 0);
  assert.match(ctx.$('results').textContent, /does not record an installed version we can read for this entry/);
  // The old calm user category is gone, so it cannot come back by accident.
  assert.equal(Object.keys(USER_CATEGORY).includes('ipc-in-index'), false);
});

// ---------------------------------------------------------------- eighth review: mixed pastes are refused

/** installed_packages.json whose only entry is Via Stitching 4.0.0, installed as an IPC build. */
const VIA_IPC_FILE = JSON.stringify(
  { packages: [installedEntry('com.github.jOaSbA.via-stitching', [{ version: '4.0.0', runtime: 'ipc', kicad_version: '10.0', status: 'stable', download_url: 'https://example.org/x.zip' }], '4.0.0')] },
  null,
  4,
);

/** Assert that the page refused the whole paste: the refusal, no headline, no rows, no calm chip. */
async function assertRefused(ctx, label) {
  const box = ctx.$('results').querySelector('.error-box');
  assert.ok(box, `${label}: refused`);
  assert.equal(box.textContent, MIXED_INPUT_ERROR, label);
  assert.equal(ctx.doc.querySelector('#results .result-head'), null, `${label}: no headline`);
  assert.equal(ctx.doc.querySelectorAll('#results tbody tr').length, 0, `${label}: no rows`);
  assert.equal(calmChips(ctx).length, 0, label);
  assert.equal(ctx.$('ignored'), null, label);
  assert.equal(ctx.$('kicad-mismatch'), null, label);
  assert.doesNotMatch(ctx.$('results').textContent, /of your|IPC declared|declares runtime/, label);
  assert.equal(await copiedText(ctx), `SWIG Cliff check (index as of ${asOfOf(ctx)})\n${MIXED_INPUT_ERROR}`, `${label}: Copy as text`);
}
const asOfOf = (ctx) => ctx.state.data.generated_at.slice(0, 10);

const REVIEW8_REPROS = [
  ['plugin identifiers, then the file', `com.github.yaqwsx.kikit\norg.openscopeproject.InteractiveHtmlBom\n${VIA_IPC_FILE}`],
  ['the file, then an identifier', `${VIA_IPC_FILE}\ncom.github.yaqwsx.kikit`],
  ['a fenced file between prose naming plugins and a 10.0 path', 'My plugins: KiKit, Interactive Html Bom\n```json\n' + VIA_IPC_FILE + '\n```\n~/.local/share/kicad/10.0/3rdparty/plugins/com_github_yaqwsx_kikit'],
  ['prose with a contradicting version after the file', `${VIA_IPC_FILE}\nVia Stitching is on 1.3.0 here`],
  ['prose with a contradicting version before the file', `Via Stitching is on 1.3.0 here\n${VIA_IPC_FILE}`],
];

test('review repros (8): installed_packages.json with plugin names, paths or a version around it is refused, with no headline or rows (KiCad 10.0, Linux)', async () => {
  // Before: headline 'Of your 1 plugin, 0 have no IPC build ..., and 1 declares runtime "ipc" ...'
  // and a blue "IPC declared" chip, with KiKit and Interactive Html Bom only in small print.
  const real = await page({ hash: '#check' });
  const synth = await page({ overrides: syntheticSite({ extra: [VIA_STITCHING_PKG] }), nowMs: synNowMs, hash: '#check' });
  for (const ctx of [real, synth]) {
    setOs(ctx, 'linux');
    setKicad(ctx, '10.0');
    // The file on its own is read as the file (so each repro really holds a valid file).
    await check(ctx, VIA_IPC_FILE);
    assert.ok(ctx.doc.querySelector('#results .result-head'));
    assert.equal(ctx.doc.querySelectorAll('#results tbody tr').length, 1);
    for (const [label, paste] of REVIEW8_REPROS) {
      await check(ctx, paste);
      await assertRefused(ctx, label);
      const res = computeCheck(ctx.state, paste, 'linux', '10.0');
      assert.equal(res.error, MIXED_INPUT_ERROR, label);
      assert.equal(res.mixed, true, label);
      assert.equal(res.items, undefined, `${label}: no rows at all`);
    }
  }
  // The same file inside a bare ``` fence, with nothing else, still works.
  await check(synth, '```\n' + VIA_IPC_FILE + '\n```');
  assert.deepEqual(resultChips(synth), ['IPC declared']);
  assert.match(headOf3(synth), /^Of your 1 plugin, 0 have no IPC build/);
});

test('fuzz (seeded): a valid installed_packages.json wrapped in any non-empty text is always refused', async () => {
  // Random text before, after, or on both sides of a valid file: identifiers and folder names
  // (of every board status), paths under KiCad version folders, prose, versions, Markdown marks,
  // braces, quotes, JSON fragments, a second copy of the file, fences around words, and
  // Unicode. Whatever it says, nothing is checked.
  const synth = await page({ overrides: syntheticSite({ extra: [FREEROUTING, KICAD2ANT, VIA_STITCHING_PKG] }), nowMs: synNowMs, hash: '#check' });
  const real = await page({ hash: '#check' });
  const r = rng(20261202);
  const pick = (list) => list[Math.floor(r() * list.length)];
  const sample = readFileSync(path.join(ROOT, 'samples/installed_packages.sample.json'), 'utf8');
  const FILES = [VIA_IPC_FILE, JSON.stringify(JSON.parse(VIA_IPC_FILE)), SYN_INSTALLED, JSON.stringify(JSON.parse(SYN_INSTALLED), null, 2), sample];
  const VERS = ['6.0', '8.0', '9.0', '10.0', '10.99'];
  const PROSE = ['Here is my installed_packages.json:', 'My plugins:', 'thanks!', 'Via Stitching is on 1.3.0 here', 'I also use KiKit', 'see below', 'and these:', 'KiCad 9.0', 'not sure about this one', 'Ich nutze auch', '我的插件', 'ok', '-', '...', ',', ';', '#', '>', '|', 'x'];
  const content = (ids) => {
    const id = pick(ids);
    const f = folderKey(id);
    switch (Math.floor(r() * 14)) {
      case 0: return id;
      case 1: return f;
      case 2: return `~/.local/share/kicad/${pick(VERS)}/3rdparty/plugins/${f}`;
      case 3: return `C:\\Users\\Jo Smith\\Documents\\KiCad\\${pick(VERS)}\\3rdparty\\plugins\\${f}`;
      case 4: return pick(['1.3.0', '2.4.1', 'v3', '4.0.0 (swig)', 'installed: 1.2.2', 'version 1.0']);
      case 5: return pick(PROSE);
      case 6: return `${pick(['- ', '* ', '1. ', '- [ ] ', '[x] ', '> '])}${pick([id, f, pick(PROSE)])}`;
      case 7: return pick(['{', '}', '{ }', '{x}', '"', "'", '`', '``', '[', ']', '[]', '{"a": 1}', '"packages": [', '"current_version": "1.3.0"', '{"packages": []}']);
      case 8: return '```kikit';
      case 9: return '```json\nnotes\n```';
      case 10: return pick(['é', 'Ω', '日本', '✓', '⚠', '🙂', '５', '\u2014', '\u2010']);
      case 11: return `${id} ${pick(['2.6.0', '(ipc)', 'ok', 'KiCad 10.0', 'is SWIG'])}`;
      case 12: return pick(FILES);
      default: return `Directory: C:\\Users\\jo\\Documents\\KiCad\\${pick(VERS)}\\3rdparty\\plugins`;
    }
  };
  const SEP = ['\n', '\r\n', ' ', '\t', '', '\n\n', '\u200b\n'];
  const side = (ids) => Array.from({ length: 1 + Math.floor(r() * 3) }, () => content(ids)).join(pick(SEP));
  let cases = 0;
  for (const ctx of [synth, real]) {
    const ids = ctx.state.data.plugins.map((p) => p.identifier);
    for (let i = 0; i < 800; i++) {
      const file = pick(FILES);
      const where = pick(['before', 'after', 'both']);
      const before = where === 'after' ? '' : side(ids);
      const after = where === 'before' ? '' : side(ids);
      // Sometimes put the file in a fence too: a fence never makes other text acceptable.
      const fence = r() < 0.3;
      const body = fence ? `\`\`\`json\n${file}\n\`\`\`` : file;
      const paste = `${before}${before ? pick(SEP) : ''}${body}${after ? pick(SEP) : ''}${after}`;
      const os = pick([null, 'linux', 'macos', 'windows']);
      const kicad = pick(['8.0', '9.0', '10.0', '10.99', null]);
      const label = `seed 20261202, case ${i}: ${JSON.stringify(paste.slice(0, 120))}…${JSON.stringify(paste.slice(-120))}`;
      const res = computeCheck(ctx.state, paste, os, kicad);
      assert.equal(res.error, MIXED_INPUT_ERROR, label);
      assert.equal(res.items, undefined, label);
      cases += 1;
    }
  }
  assert.ok(cases >= 1600, `ran ${cases} cases`);
  // A few through the page itself, including Copy as text.
  setOs(synth, 'linux');
  for (const paste of [`com.github.jOaSbA.via-stitching\n${VIA_IPC_FILE}`, `${VIA_IPC_FILE}\n{`, `"${VIA_IPC_FILE}"`, `[${VIA_IPC_FILE}, "org.example.absent"]`]) {
    await check(synth, paste);
    await assertRefused(synth, paste.slice(0, 40));
  }
});

test('file mode: the result says which KiCad version it was checked for; a dropped file whose path names another version folder gets a notice', async () => {
  const ctx = await page({ overrides: syntheticSite({ extra: [VIA_STITCHING_PKG] }), nowMs: synNowMs, hash: '#check' });
  setOs(ctx, 'linux');
  setKicad(ctx, '10.0');
  const swig13 = { version: '1.3.0', runtime: 'swig', kicad_version: '6.0', kicad_version_max: '9.0', status: 'stable', download_url: 'https://example.org/x.zip' };
  const file = JSON.stringify({ packages: [installedEntry('com.github.jOaSbA.via-stitching', [swig13], '1.3.0')] });
  const drop = async (name, relPath) => {
    const f = new ctx.dom.window.File([file], name, { type: 'application/json' });
    if (relPath !== undefined) Object.defineProperty(f, 'webkitRelativePath', { value: relPath });
    const ev = new ctx.dom.window.Event('drop', { cancelable: true, bubbles: true });
    Object.defineProperty(ev, 'dataTransfer', { value: { files: [f] } });
    ctx.$('results').textContent = '';
    ctx.$('drop').dispatchEvent(ev);
    for (let k = 0; k < 200 && !ctx.$('results').textContent; k++) await new Promise((res) => setTimeout(res, 5));
  };
  const firstLine = () => ctx.$('results').querySelector('.result-lines li').textContent;
  // A dropped file with only a name: the line, no notice. The rows keep the existing behaviour.
  await drop('installed_packages.json');
  assert.equal(ctx.$('paste').value, file);
  assert.equal(ctx.$('kicad-mismatch'), null);
  assert.match(firstLine(), /^Checked for KiCad 10\.0, the version chosen in step 1\. installed_packages\.json does not say which KiCad version it belongs to \(KiCad keeps one in each version's settings folder, such as kicad\/10\.0\/\), so if your file came from another version's folder, choose that version in step 1 and check again\.$/);
  assert.deepEqual(resultChips(ctx), ['Update needed']);
  const rowFor10 = ctx.doc.querySelector('#results tbody tr').textContent;
  // A file picked with its folder path (webkitRelativePath) under kicad/9.0, with 10.0 chosen.
  await drop('installed_packages.json', 'kicad/9.0/installed_packages.json');
  const notice = ctx.$('kicad-mismatch');
  assert.ok(notice, 'version-folder notice');
  assert.equal(notice.getAttribute('role'), 'alert');
  assert.equal(notice.textContent, 'The file you gave is in a KiCad 9.0 folder (kicad/9.0/installed_packages.json), but KiCad 10.0 is chosen in step 1. The rows below were worked out for KiCad 10.0. If you run KiCad 9.0 (Help > About KiCad), choose it in step 1.');
  assert.match(firstLine(), /^Checked for KiCad 10\.0, the version chosen in step 1\./);
  assert.equal(ctx.doc.querySelector('#results tbody tr').textContent, rowFor10, 'rows still worked out for the chosen version');
  const report = await copiedText(ctx);
  assert.match(report, /^SWIG Cliff check \(index as of 2026-11-29\)\n[^\n]+\n- The file you gave is in a KiCad 9\.0 folder[^\n]+\n- Checked for KiCad 10\.0, the version chosen in step 1\./);
  // The same folder as the chosen version: no notice.
  setKicad(ctx, '9.0');
  assert.equal(ctx.$('kicad-mismatch'), null);
  assert.match(firstLine(), /^Checked for KiCad 9\.0, the version chosen in step 1\./);
  // Once the box no longer holds the file's text, its path no longer applies.
  setKicad(ctx, '10.0');
  assert.ok(ctx.$('kicad-mismatch'));
  await check(ctx, `${file}\n`);
  assert.equal(ctx.$('kicad-mismatch'), null);
  assert.match(firstLine(), /^Checked for KiCad 10\.0/);
});

test('dash variants in a pasted identifier, folder name or plugin name are read as "-"', async () => {
  const DASHED = { identifier: 'org.example.dash-name', name: 'Dash \u2013 Name Tool', type: 'plugin', versions: [{ version: '1.0', status: 'stable', kicad_version: '8.0', download_url: 'https://example.org/x.zip' }] };
  const ctx = await page({ overrides: syntheticSite({ extra: [FREEROUTING, DASHED] }), nowMs: synNowMs, hash: '#check' });
  setOs(ctx, 'linux');
  setKicad(ctx, '10.0');
  for (const d of ['\u2010', '\u2011', '\u2012', '\u2013', '\u2014', '\u2015', '\u2212', '\uFE63', '\uFF0D']) {
    for (const paste of [`app.freerouting.kicad${d}plugin`, `app_freerouting_kicad${d}plugin`]) {
      const res = computeCheck(ctx.state, paste, 'linux', '10.0');
      assert.deepEqual(res.items.map((i) => [i.identifier, i.category, !!i.ipcConfirm]), [['app.freerouting.kicad-plugin', 'check', true]], JSON.stringify(paste));
      assert.equal(res.items[0].notes.length, 0, `${JSON.stringify(paste)}: nothing left over`);
    }
  }
  // The index name holds an en dash; a paste with "-" or an en dash matches it by name.
  for (const paste of ['Dash - Name Tool', 'Dash \u2013 Name Tool', 'dash \u2014 name tool']) {
    const res = computeCheck(ctx.state, paste, 'linux', '10.0');
    assert.deepEqual(res.items.map((i) => [i.identifier, i.category]), [['org.example.dash-name', 'no-ipc']], paste);
  }
  // Through the page: still a check, never calm.
  await check(ctx, 'app.freerouting.kicad\u2010plugin');
  assert.deepEqual(resultChips(ctx), [CONFIRM_LABEL]);
  assert.equal(calmChips(ctx).length, 0);
});

test('board: an IPC plugin that also lists SWIG versions says so under its chip', async () => {
  const site = syntheticSite({ extra: [FREEROUTING, VIA_STITCHING_PKG] });
  const ctx = await page({ overrides: site, nowMs: synNowMs });
  const hintFor = (id) => {
    const tr = [...ctx.doc.querySelectorAll('#board tbody tr')].find((t) => t.querySelector('.pid')?.textContent === id);
    return tr.querySelector('.swig-hint')?.textContent ?? null;
  };
  assert.equal(hintFor('com.github.jOaSbA.via-stitching'), 'Some older versions in the index are SWIG: check which version you have installed.');
  assert.equal(hintFor('app.freerouting.kicad-plugin'), 'Some older versions in the index are SWIG: check which version you have installed.');
  const row = (id) => ctx.state.data.plugins.find((p) => p.identifier === id);
  for (const p of ctx.state.data.plugins) {
    const shown = hintFor(p.identifier);
    assert.equal(shown, nonIpcVersionsHint(p), p.identifier);
    if (p.status === 'swig') assert.equal(shown, null, `${p.identifier}: no hint on a row with no IPC build`);
    if (p.status === 'ipc' && p.versions.every((v) => v.runtime === 'ipc')) assert.equal(shown, null, `${p.identifier}: every version is IPC`);
  }
  // Newest version not IPC: the hint says the newest is SWIG too.
  assert.equal(nonIpcVersionsHint({ ...row('com.github.jOaSbA.via-stitching'), versions: [{ version: '5.0', runtime: null }, ...row('com.github.jOaSbA.via-stitching').versions] }), 'Some versions in the index, including the newest, are SWIG: check which version you have installed.');
  assert.doesNotMatch(appText(ctx.doc), FORBIDDEN);
});

test('committed data: every IPC row that lists versions that are not IPC builds has the board hint, and no other row does', async () => {
  const ctx = await page();
  const withHint = [...ctx.doc.querySelectorAll('#board tbody tr')].filter((tr) => tr.querySelector('.swig-hint')).map((tr) => tr.querySelector('.pid').textContent).sort();
  const expected = realData.plugins.filter((p) => ['ipc', 'ipc-check'].includes(p.status) && p.versions.some((v) => v.runtime === 'ipc') && p.versions.some((v) => v.runtime !== 'ipc')).map((p) => p.identifier).sort();
  assert.deepEqual(withHint, expected);
});
