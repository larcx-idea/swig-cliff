// The committed data files and alternatives.yaml are valid and consistent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validateAlternatives, loadAlternatives, latestLocalDate } from '../scripts/build-alternatives.mjs';
import { STATUS } from '../js/core.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => JSON.parse(readFileSync(path.join(ROOT, f), 'utf8'));
const data = read('data/data.json');
const history = read('data/history.json');

test('data.json: shape and counts add up', () => {
  assert.equal(data.schema, 1);
  assert.ok(Date.parse(data.generated_at));
  assert.equal(data.counts.plugins, data.plugins.length);
  const sum = ['ipc', 'swig', 'ipc-check', 'unknown'].reduce((a, k) => a + data.counts[k], 0);
  assert.equal(sum, data.counts.plugins);
  for (const p of data.plugins) {
    assert.ok(STATUS[p.status], `${p.identifier} has a known status`);
    assert.equal(typeof p.identifier, 'string');
    if (p.status === 'ipc') assert.equal(p.ipc_version.runtime, 'ipc', p.identifier);
    if (p.status === 'swig') assert.ok(p.versions.every((v) => v.runtime === null || v.runtime === 'swig'), p.identifier);
  }
  const ids = data.plugins.map((p) => p.identifier);
  assert.equal(new Set(ids).size, ids.length, 'no duplicate identifiers');
});

test('data.json: plugins with no versions in the index count as no IPC build', () => {
  // Delisted entries (an empty versions list) have nothing for KiCad 11 to install, so they
  // are at risk and counted in the headline, never "Unknown: check".
  for (const p of data.plugins.filter((x) => x.versions.length === 0)) {
    assert.equal(p.status, 'swig', p.identifier);
    assert.ok(p.flags.includes('no-versions'), p.identifier);
  }
});

/**
 * Is this packages URL on infrastructure the KiCad project controls? The nightly job takes
 * the URL from repository.kicad.org/repository.json and checks the file's sha256, so this
 * only guards against a repository.json that points somewhere unexpected. It accepts any
 * kicad.org host and the KiCad group on gitlab.com, so a move inside KiCad's own
 * infrastructure does not stop the nightly commit.
 */
function isKicadHostedUrl(u) {
  let url;
  try {
    url = new URL(String(u));
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
  const host = url.hostname.toLowerCase();
  if (host === 'kicad.org' || host.endsWith('.kicad.org')) return true;
  return host === 'gitlab.com' && url.pathname.toLowerCase().startsWith('/kicad/');
}

test('data.json: index provenance was verified', () => {
  assert.match(data.index.sha256, /^[0-9a-f]{64}$/);
  assert.equal(data.index.sha256_verified, true);
  assert.equal(data.index.repository_url, 'https://repository.kicad.org/repository.json');
  assert.ok(isKicadHostedUrl(data.index.packages_url), data.index.packages_url);
});

test('packages URL check: moves inside KiCad infrastructure pass, other hosts fail', () => {
  for (const ok of [
    'https://gitlab.com/kicad/addons/repository/-/raw/main/packages.json',
    'https://gitlab.com/kicad/addons/repository-v2/-/raw/main/packages.json',
    'https://repository.kicad.org/packages.json',
    'https://downloads.kicad.org/pcm/packages.json',
  ]) assert.ok(isKicadHostedUrl(ok), ok);
  for (const bad of [
    'http://gitlab.com/kicad/addons/repository/-/raw/main/packages.json',
    'https://gitlab.com/someone/kicad/packages.json',
    'https://gitlab.com.evil.example/kicad/x.json',
    'https://kicad.org.evil.example/x.json',
    'https://evilkicad.org/x.json',
    'https://user@repository.kicad.org/x.json',
    'file:packages.json',
    'not a url',
  ]) assert.ok(!isKicadHostedUrl(bad), bad);
});

test('history.json: sorted by date, one entry per day, totals consistent', () => {
  const dates = history.map((h) => h.date);
  assert.deepEqual(dates, [...dates].sort());
  assert.equal(new Set(dates).size, dates.length);
  for (const h of history) assert.equal(h.ipc + h.swig + h.check, h.plugins, h.date);
  const last = history[history.length - 1];
  assert.equal(last.plugins, data.counts.plugins);
});

test('alternatives.yaml validates and data/alternatives.json is in sync', async () => {
  const doc = await loadAlternatives(path.join(ROOT, 'alternatives.yaml'));
  const known = new Set(data.plugins.map((p) => p.identifier));
  const { errors, json } = validateAlternatives(doc, { knownIds: known });
  assert.deepEqual(errors, []);
  assert.deepEqual(read('data/alternatives.json'), json);
  // A plugin later delisted from the index is only a warning, so the nightly job never
  // stalls on it; the page simply has no row to show those alternatives on.
  for (const alts of Object.values(json.plugins)) {
    for (const a of alts) assert.match(a.source, /^https:\/\//);
  }
});

test('alternatives validation rejects bad entries', () => {
  const base = { kind: 'built-in', name: 'X', url: 'https://a.b', source: 'https://a.b', covers: 'partial', checked: '2026-11-01' };
  const bad = (alt, re) => {
    const { errors } = validateAlternatives({ plugins: { 'a.b.c': [alt] } }, { today: '2026-11-29' });
    assert.ok(errors.some((e) => re.test(e)), `${JSON.stringify(alt)} -> ${errors.join('; ')}`);
  };
  bad({ ...base, kind: 'magic' }, /kind/);
  bad({ ...base, url: 'http://insecure' }, /url/);
  bad({ ...base, source: 'javascript:alert(1)' }, /source/);
  bad({ ...base, covers: 'most' }, /covers/);
  bad({ ...base, checked: '2026-02-30' }, /checked/);
  bad({ ...base, checked: '2099-01-01' }, /future/);
  bad({ ...base, kind: 'ipc-plugin' }, /identifier/);
  bad({ ...base, kind: 'ipc-plugin', identifier: 'a.b.c' }, /own alternative/);
  bad({ ...base, identifier: 'x.y' }, /only for kind ipc-plugin/);
  bad({ ...base, verdict: 'ready' }, /unknown field/);
  assert.match(validateAlternatives({ plugins: [] }).errors[0], /plugins/);
  assert.match(validateAlternatives({ plugins: { 'a.b': [] } }).errors[0], /non-empty/);
  const ok = validateAlternatives({ plugins: { 'a.b.c': [base] } }, { today: '2026-11-29', knownIds: new Set() });
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.warnings.length, 1, 'unknown plugin is a warning, not an error');
});

test('alternatives: a "checked" date that is today somewhere on Earth (up to UTC+14) is not in the future', () => {
  // Review note: the check compared against today in UTC, so a contributor east of UTC who
  // wrote their own date failed CI on the same day.
  const base = { kind: 'built-in', name: 'X', url: 'https://a.b', source: 'https://a.b', covers: 'partial' };
  const at = Date.parse('2026-11-30T10:30:00Z'); // already 2026-12-01 in Kiribati (UTC+14)
  assert.equal(latestLocalDate(at), '2026-12-01');
  assert.equal(latestLocalDate(Date.parse('2026-11-30T09:59:59Z')), '2026-11-30');
  const errs = (checked) => validateAlternatives({ plugins: { 'a.b.c': [{ ...base, checked }] } }, { today: latestLocalDate(at) }).errors;
  assert.deepEqual(errs('2026-11-30'), []);
  assert.deepEqual(errs('2026-12-01'), []);
  assert.ok(errs('2026-12-02').some((e) => /future/.test(e)));
  // The default is the latest local date now, so today's local date always passes.
  assert.deepEqual(validateAlternatives({ plugins: { 'a.b.c': [{ ...base, checked: latestLocalDate() }] } }).errors, []);
});
