// Index parsing and KiCad 11 runtime classification on a frozen, synthetic index fixture.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildBoard,
  classifyPackage,
  kicadVersionTuple,
  rangeForTarget,
  sortVersionsDesc,
  versionRuntime,
  parseForgeUrl,
  findRepo,
  filterRows,
  sortRows,
  statusExplain,
  STATUS,
} from '../js/core.mjs';

const index = JSON.parse(readFileSync(new URL('./fixtures/packages-v1.fixture.json', import.meta.url), 'utf8'));
const board = buildBoard(index);
const row = (id) => board.rows.find((r) => r.identifier === id);

test('board keeps plugins and fab packages, lists libraries and themes separately', () => {
  assert.equal(board.counts.plugins, 24);
  assert.deepEqual(board.other.map((o) => o.type).sort(), ['colortheme', 'library']);
  assert.ok(row('org.example.fabtype'), 'type "fab" (schema v2) counts as a plugin');
  assert.equal(row('org.example.fab').category, 'fab');
});

test('first entry wins for a duplicated identifier, entries without identifier are skipped', () => {
  assert.equal(row('org.example.ipc-plain').name, 'IPC Plain');
  assert.equal(board.rows.filter((r) => r.identifier === 'org.example.ipc-plain').length, 1);
  assert.ok(!board.rows.some((r) => r.name === 'No Identifier'));
});

test('status counts on the fixture', () => {
  assert.deepEqual(board.counts, { plugins: 24, ipc: 8, swig: 9, 'ipc-check': 5, unknown: 2 });
});

test('missing runtime counts as SWIG (PCM schema: assumed swig if absent)', () => {
  assert.deepEqual(versionRuntime({ version: '1' }), { declared: null, effective: 'swig', valid: true });
  assert.equal(row('org.example.absent').status, 'swig');
  assert.ok(row('org.example.absent').flags.includes('latest-runtime-absent'));
  assert.equal(row('org.example.swig-declared').status, 'swig');
  assert.ok(row('org.example.swig-declared').flags.includes('latest-declares-swig'));
});

test('plain IPC build is "ipc"', () => {
  const r = row('org.example.ipc-plain');
  assert.equal(r.status, 'ipc');
  assert.equal(r.ipc_version.version, '2.0');
  assert.deepEqual(r.flags, []);
});

test('package-level runtime is ignored, as KiCad reads runtime per version', () => {
  const r = row('org.example.pkg-level');
  assert.equal(r.status, 'swig');
  assert.ok(r.flags.includes('package-level-runtime-ignored'));
});

test('no versions (delisted) -> no IPC build, at risk, never "cannot tell"', () => {
  // Review repro: NextPCB, both PCBGOGO packages and "[Delisted] Length Matching" have an
  // empty versions list. There is nothing for KiCad 11 to update to, so they count as
  // "No IPC build in index", not "Unknown: check".
  const r = row('org.example.no-versions');
  assert.equal(r.status, 'swig');
  assert.deepEqual(r.flags, ['no-versions']);
  assert.equal(STATUS[r.status].atRisk, true);
  assert.match(statusExplain(r), /lists no versions/);
  assert.doesNotMatch(statusExplain(r), /cannot tell/);
  assert.equal(classifyPackage({ identifier: 'x', versions: [] }).status, 'swig');
  assert.equal(classifyPackage({ identifier: 'x' }).status, 'swig');
  assert.equal(classifyPackage({ identifier: 'x', versions: 'nope' }).status, 'swig');
  assert.equal(classifyPackage({ identifier: 'x', versions: [null, 7] }).status, 'swig');
  assert.deepEqual(classifyPackage({ identifier: 'x', runtime: 'ipc', versions: [] }).flags, ['package-level-runtime-ignored', 'no-versions']);
});

test('unrecognised runtime values (wrong case, null) -> unknown, never ipc', () => {
  assert.equal(row('org.example.runtime-upper').status, 'unknown');
  assert.equal(row('org.example.runtime-null').status, 'unknown');
  for (const bad of ['IPC', ' ipc', 'ipc ', 'python', '', null, 1, true]) {
    assert.notEqual(classifyPackage({ versions: [{ version: '1', kicad_version: '9.0', runtime: bad }] }).status, 'ipc', String(bad));
  }
});

test('IPC builds whose declared range excludes 11.0 -> check', () => {
  for (const id of ['org.example.ipc-max10', 'org.example.ipc-max10-99', 'org.example.ipc-min12', 'org.example.badrange']) {
    assert.equal(row(id).status, 'ipc-check', id);
  }
  assert.ok(row('org.example.ipc-max10').flags.includes('ipc-range-excludes-11'));
  assert.ok(row('org.example.badrange').flags.includes('version-string-invalid'));
  assert.equal(row('org.example.ipc-max11').status, 'ipc', 'max "11" means 11.999.999 to KiCad');
});

test('deprecated-only IPC build -> check', () => {
  const r = row('org.example.ipc-deprecated');
  assert.equal(r.status, 'ipc-check');
  assert.ok(r.flags.includes('ipc-deprecated-only'));
});

test('newer SWIG release over an older IPC build: still ipc, flagged', () => {
  const r = row('org.example.newest-swig');
  assert.equal(r.status, 'ipc');
  assert.equal(r.latest.version, '3.0');
  assert.equal(r.ipc_version.version, '2.0');
  assert.ok(r.flags.includes('newest-version-not-ipc'));
});

test('testing and OS-limited IPC builds are flagged', () => {
  const r = row('org.example.ipc-testing-windows');
  assert.equal(r.status, 'ipc');
  assert.ok(r.flags.includes('ipc-not-stable'));
  assert.ok(r.flags.includes('ipc-platforms-limited'));
  assert.deepEqual(r.ipc_version.platforms, ['windows']);
});

test('versions are sorted like KiCad: numeric parts and epoch', () => {
  assert.equal(row('org.example.unsorted').latest.version, '1.10');
  assert.equal(row('org.example.epoch').latest.version, '0.1');
  assert.deepEqual(sortVersionsDesc([{ version: '1.9' }, { version: '1.10' }, { version: '1.2' }]).map((v) => v.version), ['1.10', '1.9', '1.2']);
});

test('KiCad version tuples and the 11.0 range check', () => {
  assert.deepEqual(kicadVersionTuple('10', 999), [10, 999, 999]);
  assert.deepEqual(kicadVersionTuple('9.0.8', 0), [9, 0, 8]);
  assert.equal(rangeForTarget({ kicad_version: '9.0' }).ok, true);
  assert.equal(rangeForTarget({ kicad_version: '11.0' }).ok, true);
  assert.equal(rangeForTarget({ kicad_version: '11.0.1' }).ok, false);
  assert.equal(rangeForTarget({ kicad_version: '9.0', kicad_version_max: '10.0' }).ok, false);
  assert.equal(rangeForTarget({ kicad_version: '9.0', kicad_version_max: '11.0' }).ok, true);
  assert.equal(rangeForTarget({ kicad_version: '9', kicad_version_max: '10.99' }).ok, false);
  assert.equal(rangeForTarget({ kicad_version: 'nine' }).valid, false);
  assert.equal(rangeForTarget({}).valid, false);
});

test('repository detection', () => {
  assert.deepEqual(parseForgeUrl('https://github.com/yaqwsx/KiKit/releases/download/v1/x.zip'), { host: 'github', owner: 'yaqwsx', name: 'KiKit', url: 'https://github.com/yaqwsx/KiKit' });
  assert.equal(parseForgeUrl('https://github.com/sponsors/bennymeg'), null);
  assert.equal(parseForgeUrl('https://gitlab.com/api/v4/projects/1/packages/generic/x/1/x.zip'), null);
  assert.equal(parseForgeUrl('https://gitlab.com/a/b/c/-/raw/main/x').url, 'https://gitlab.com/a/b/c');
  assert.equal(parseForgeUrl('https://codeberg.org/jaseg/kicoil.git').url, 'https://codeberg.org/jaseg/kicoil');
  assert.equal(parseForgeUrl('javascript:alert(1)'), null);
  assert.equal(parseForgeUrl('not a url'), null);
  assert.equal(row('org.example.fab').repo.url, 'https://gitlab.com/example/group/fab-tool', 'keyed resource beats sponsors link');
  assert.equal(findRepo({ resources: { homepage: 'https://example.org/x' } }).host, 'other');
  assert.equal(findRepo({ resources: { homepage: 'mailto:a@b.c' } }), null);
  assert.equal(findRepo({}), null);
});

test('board filtering and default order: at-risk first, then stars', () => {
  const rows = board.rows.map((r, i) => ({ ...r, github: { stars: i } }));
  const sorted = sortRows(rows);
  const firstIpc = sorted.findIndex((r) => r.status === 'ipc');
  assert.ok(sorted.slice(0, firstIpc).every((r) => STATUS[r.status].atRisk));
  assert.ok(sorted.slice(firstIpc).every((r) => r.status === 'ipc'));
  assert.ok(sorted[0].github.stars >= sorted[1].github.stars);
  assert.equal(filterRows(rows, { status: 'ipc' }).length, 8);
  assert.equal(filterRows(rows, { status: 'check' }).length, 7);
  assert.equal(filterRows(rows, { status: 'at-risk' }).length, 16);
  assert.equal(filterRows(rows, { q: 'IPC  PLAIN' }).length, 1);
  assert.equal(filterRows(rows, { q: 'ipc​plain' }).length, 0);
  assert.equal(filterRows(rows, { host: 'gitlab' }).length, 1);
  assert.equal(filterRows(rows, { category: 'fab' }).length, 2);
  assert.equal(filterRows(rows, { hasAlt: true }, { 'org.example.absent': [{}] }).length, 1);
});
