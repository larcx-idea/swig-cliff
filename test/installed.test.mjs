// installed_packages.json fixtures for each OS, pasted identifier lists, and per-user verdicts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  buildBoard,
  buildLookup,
  parseInstalledPackages,
  parseIdentifierList,
  userVerdict,
  summarizeUser,
  userReportText,
  looksLikeJson,
  cleanText,
  classifyPackage,
  pcmOffersUpdate,
  pcmUpdateCandidate,
  rangeAdmitsKicad,
  compatibleOn,
  altsFor,
  listingLine,
  parsePastedList,
  isUnmatchedItem,
  ipcLimitText,
  kicadHasIpcApi,
  findInstalledJson,
  MIXED_INPUT_ERROR,
  userCategoryLabel,
  kicadVersionFolders,
} from '../js/core.mjs';

const fx = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const board = buildBoard(JSON.parse(fx('packages-v1.fixture.json')));
const byId = new Map(board.rows.map((r) => [r.identifier, r]));
const lookup = buildLookup(board.rows, board.other);

function verdicts(text, os = null) {
  const p = parseInstalledPackages(text);
  assert.equal(p.ok, true, p.error);
  return {
    parsed: p,
    v: Object.fromEntries(p.plugins.map((e) => [e.identifier, userVerdict({ entry: e, row: byId.get(e.identifier) || null, os })])),
  };
}

test('Windows KiCad 9 file with CRLF line endings', () => {
  const { parsed, v } = verdicts(fx('installed/windows-kicad9.json'));
  assert.equal(parsed.plugins.length, 2);
  assert.equal(parsed.nonPlugins.length, 1);
  assert.equal(v['org.example.absent'].category, 'no-ipc');
  assert.equal(v['org.example.ipc-plain'].category, 'update', 'installed 1.0 is SWIG although 2.0 is IPC');
});

test('Windows file with a UTF-8 byte order mark parses the same', () => {
  const a = parseInstalledPackages(fx('installed/windows-kicad9.json'));
  const b = parseInstalledPackages(fx('installed/windows-kicad9-bom.json'));
  assert.equal(b.ok, true);
  assert.deepEqual(b.plugins.map((p) => p.identifier), a.plugins.map((p) => p.identifier));
  assert.equal(looksLikeJson('\uFEFF  {"packages": []}'), true);
});

test('macOS KiCad 10 file: ipc declared, update, OS-limited build, pinned, duplicate', () => {
  const { parsed, v } = verdicts(fx('installed/macos-kicad10.json'), 'macos');
  assert.equal(v['org.example.ipc-plain'].category, 'ipc-declared');
  assert.equal(parsed.plugins.find((p) => p.identifier === 'org.example.ipc-plain').duplicates, 1);
  assert.match(v['org.example.ipc-plain'].notes.join(' '), /Listed 2 times/);
  assert.equal(v['org.example.newest-swig'].category, 'update', 'installed 3.0 declares swig; index has IPC 2.0');
  assert.equal(v['org.example.ipc-testing-windows'].category, 'check', 'IPC build only declared for windows');
  assert.equal(v['org.example.swig-declared'].category, 'no-ipc');
  assert.equal(parsed.nonPlugins.length, 1);
});

test('OS-limited IPC build with no OS chosen is a check; on the listed OS it is declared', () => {
  const none = verdicts(fx('installed/macos-kicad10.json'), null).v;
  assert.equal(none['org.example.ipc-testing-windows'].category, 'check');
  assert.match(none['org.example.ipc-testing-windows'].reason, /Choose your system/);
  const win = verdicts(fx('installed/macos-kicad10.json'), 'windows').v;
  assert.equal(win['org.example.ipc-testing-windows'].category, 'ipc-declared');
  assert.match(win['org.example.ipc-testing-windows'].notes.join(' '), /testing or development/);
});

test('Linux KiCad 10 file: local install, folder-only entry, unreadable entries are kept', () => {
  const { parsed, v } = verdicts(fx('installed/linux-kicad10.json'));
  assert.equal(v['com.example.local-thing'].category, 'no-ipc');
  assert.match(v['com.example.local-thing'].notes.join(' '), /Local file/);
  assert.equal(v['com.example.local-ipc'].category, 'ipc-declared');
  assert.equal(v['com.example.handcopied'].category, 'check', 'folder-only entry has no real metadata');
  assert.equal(parsed.plugins.find((p) => p.identifier === 'com.example.handcopied').installed_runtime, 'unknown');
  assert.equal(parsed.problems.length, 1, 'missing identifier is reported, not dropped');
  assert.deepEqual(parsed.untyped.map((u) => u.identifier), ['com.example.weird'], 'type "invalid" is kept for an index lookup, not dropped');
  assert.equal(v['org.example.absent'].category, 'no-ipc');
});

test('Flatpak KiCad 10.99 file: "fab" type, odd runtime, installed version missing from metadata', () => {
  const { parsed, v } = verdicts(fx('installed/flatpak-kicad10_99.json'), 'linux');
  assert.equal(parsed.plugins.length, 4);
  assert.equal(v['org.example.fabtype'].category, 'ipc-declared');
  assert.equal(v['org.example.fab'].category, 'no-ipc');
  // Installed runtime "IPC" (capitals): KiCad reads an unknown runtime string as SWIG.
  assert.equal(parsed.plugins.find((p) => p.identifier === 'org.example.runtime-upper').installed_runtime, 'swig-unrecognized');
  assert.equal(v['org.example.runtime-upper'].category, 'no-ipc');
  assert.equal(parsed.plugins.find((p) => p.identifier === 'org.example.ipc-plain').installed_runtime, 'unknown');
  // IPC in index but installed version unknown: never "declared", and no calm result either.
  assert.equal(v['org.example.ipc-plain'].category, 'check', 'IPC in index but installed version unknown: a check');
  assert.equal(v['org.example.ipc-plain'].ipcConfirm, true);
});

test('empty, libraries-only and malformed files never produce a reassuring count', () => {
  const empty = parseInstalledPackages(fx('installed/empty.json'));
  assert.equal(empty.ok, true);
  assert.equal(empty.plugins.length, 0);
  const s = summarizeUser([], '2026-11-29');
  assert.match(s.headline, /No plugins found/);
  assert.doesNotMatch(s.headline, /\b0 of\b/);
  const libs = parseInstalledPackages(fx('installed/only-libraries.json'));
  assert.equal(libs.plugins.length, 0);
  assert.equal(libs.nonPlugins.length, 2);
  const idx = parseInstalledPackages(fx('packages-v1.fixture.json'));
  assert.equal(idx.ok, false);
  assert.match(idx.error, /package index/);
  const unmatched = summarizeUser([{ category: 'check', status: 'unrecognized', name: 'x', reason: 'r', notes: [] }], '2026-11-29');
  assert.match(unmatched.headline, /nothing was checked/);
  assert.doesNotMatch(unmatched.headline, /\b0 of\b/);
  for (const bad of ['', 'not json', '[]', '{"packages": {}}', '{"pkgs": []}', 'null', '{"packages": [] ', '[{"package": {}}]']) {
    const r = parseInstalledPackages(bad);
    assert.equal(r.ok, false, bad);
    assert.match(r.error, /Nothing was checked/);
  }
});

test('an IPC entry whose installed range excludes 11 is a check', () => {
  const entry = {
    current_version: '1.0',
    repository_id: '46f88614eade3439',
    repository_name: 'KiCad official repository',
    package: { identifier: 'org.example.ipc-plain', type: 'plugin', versions: [{ version: '1.0', status: 'stable', kicad_version: '9.0', kicad_version_max: '10.0', runtime: 'ipc' }] },
  };
  const parsed = parseInstalledPackages(JSON.stringify({ packages: [entry] }));
  const v = userVerdict({ entry: parsed.plugins[0], row: byId.get('org.example.ipc-plain') });
  assert.equal(v.category, 'check');
});

test('pasted identifiers, folder names, names, case and invisible characters', () => {
  const text = [
    'org.example.ipc-plain',
    'org_example_absent',
    '  - org.example.swig-declared  ',
    'C:\\Users\\me\\Documents\\KiCad\\9.0\\3rdparty\\plugins\\org_example_newest-swig\\',
    'org.example.\u200bpkg-level',
    'ORG.EXAMPLE.IPC-MAX11',
    'Fab Type V2',
    'Via Tool',
    'org.example.case',
    'ORG.EXAMPLE.CASE',
    'I have kikit but not freerouting',
    'org.example.library',
    'org.example.ipc-plain org.example.absent',
  ].join('\n');
  const res = parseIdentifierList(text, lookup);
  const by = (input) => res.filter((r) => r.input.includes(input));
  assert.equal(by('org.example.ipc-plain')[0].match.row.identifier, 'org.example.ipc-plain');
  assert.equal(by('org_example_absent')[0].how, 'folder');
  assert.equal(by('swig-declared')[0].match.row.identifier, 'org.example.swig-declared');
  assert.equal(by('newest-swig')[0].match.row.identifier, 'org.example.newest-swig');
  assert.equal(res.find((r) => r.match?.row.identifier === 'org.example.pkg-level').how, 'identifier');
  assert.equal(by('IPC-MAX11')[0].how, 'case');
  assert.equal(by('Fab Type V2')[0].how, 'name');
  assert.equal(by('Via Tool')[0].how, 'ambiguous');
  assert.equal(res.find((r) => r.input === 'org.example.case').how, 'identifier');
  assert.equal(by('ORG.EXAMPLE.CASE')[0].how, 'ambiguous');
  assert.equal(by('kikit')[0].how, 'unrecognized', 'prose is never parsed into matches');
  assert.equal(by('org.example.library')[0].match.kind, 'other');
  assert.equal(res.filter((r) => r.match && ['org.example.ipc-plain', 'org.example.absent'].includes(r.match.row.identifier)).length, 4);
  assert.equal(cleanText('a\u00ADb\uFEFFc'), 'abc');
});

test('a pasted folder listing keeps every word: exact matches plus unrecognised leftovers', () => {
  const res = parseIdentifierList('org_example_absent  hand_copied_thing\torg.example.ipc-plain', lookup);
  assert.deepEqual(res.map((r) => [r.input, r.how]), [['org_example_absent', 'folder'], ['hand_copied_thing', 'unrecognized'], ['org.example.ipc-plain', 'identifier']]);
  const prose = parseIdentifierList('Via Tool works fine for me', lookup);
  assert.deepEqual(prose.map((r) => r.how), ['unrecognized'], 'names inside prose are not matched');
  const nameLine = parseIdentifierList('Fab Type V2 is broken', lookup);
  assert.deepEqual(nameLine.map((r) => r.how), ['unrecognized']);
});

test('pasted ids never reach "ipc-declared"; fuzzy matches are checks', () => {
  // A paste cannot show the installed version: an exact match is a Check that names the IPC build.
  const exact = userVerdict({ entry: null, row: byId.get('org.example.ipc-plain'), how: 'identifier' });
  assert.equal(exact.category, 'check');
  assert.equal(exact.ipcConfirm, true);
  assert.equal(userCategoryLabel(exact), 'Check: IPC build in index, confirm your installed version');
  const fuzzy = userVerdict({ entry: null, row: byId.get('org.example.ipc-plain'), how: 'case' });
  assert.equal(fuzzy.category, 'check');
  const byName = userVerdict({ entry: null, row: byId.get('org.example.ipc-plain'), how: 'name' });
  assert.equal(byName.category, 'check');
  const swig = userVerdict({ entry: null, row: byId.get('org.example.absent'), how: 'case' });
  assert.equal(swig.category, 'no-ipc', 'fuzzy matches may still raise a caution');
  const notIndexed = userVerdict({ entry: null, row: null });
  assert.equal(notIndexed.category, 'check');
});

test('summary wording: counts, required caveat, never "ready" or "safe"', () => {
  const items = [
    { category: 'no-ipc', name: 'A', identifier: 'a', reason: 'r', notes: [] },
    { category: 'update', name: 'B', identifier: 'b', reason: 'r', notes: [] },
    { category: 'ipc-declared', name: 'C', identifier: 'c', reason: 'r', notes: [] },
    { category: 'check', name: 'D', identifier: 'd', reason: 'r', notes: ['n'] },
  ];
  const s = summarizeUser(items, '2026-11-29');
  assert.equal(
    s.headline,
    '1 of your 4 plugins has no IPC build in the index as of 2026-11-29, 1 needs an update because the version you have installed is SWIG, 1 needs a check, and 1 declares runtime "ipc" in both the index and your installed version; index status is what authors declared, not a test.',
  );
  assert.ok(s.lines.some((l) => /copied by hand/.test(l)));
  const all = [s.headline, ...s.lines, userReportText(items, s, '2026-11-29')].join('\n');
  assert.doesNotMatch(all, /\b(ready|safe|compatible|no problems|all good|fine)\b/i);
  const zero = summarizeUser([{ category: 'ipc-declared', name: 'C', identifier: 'c', reason: 'r', notes: [] }], '2026-11-29');
  assert.equal(zero.headline, 'Of your 1 plugin, 0 have no IPC build in the index as of 2026-11-29, and 1 declares runtime "ipc" in both the index and your installed version; index status is what authors declared, not a test.');
  const one = summarizeUser([{ category: 'no-ipc', name: 'A', identifier: 'a', reason: 'r', notes: [] }], '2026-11-29');
  assert.match(one.headline, /^Of your 1 plugin, 1 has no IPC build/);
  assert.match(zero.headline, /not a test/);
  assert.ok(zero.lines.some((l) => /copied by hand/.test(l)), 'the hand-installed caveat is always there');
});

// ---------------------------------------------------------------- review regressions

function installedEntry(identifier, versions, current, extra = {}) {
  return {
    current_version: current,
    install_timestamp: 1,
    pinned: false,
    repository_id: '46f88614eade3439',
    repository_name: 'KiCad official repository',
    ...extra,
    package: { name: identifier, identifier, type: 'plugin', author: { name: 'x' }, license: 'MIT', resources: {}, description: '', description_full: '', versions },
  };
}
const swigV = (version, extra = {}) => ({ version, status: 'stable', kicad_version: '8.0', download_url: 'https://example.org/x.zip', ...extra });

test('SWIG installs of delisted, IPC-range and odd-runtime plugins count in the headline', () => {
  // Review repro: SWIG installs of NextPCB, PCBGOGO and onekiwi (all with no versions in
  // the index) gave "0 of your 3 plugins have no IPC build". The same shape on fixtures:
  const file = JSON.stringify({
    packages: [
      installedEntry('org.example.no-versions', [swigV('1.0')], '1.0'), // delisted, runtime absent
      installedEntry('org.example.ipc-max10', [swigV('0.2', { runtime: 'swig' })], '0.2'), // IPC build only up to 10.0
      installedEntry('org.example.runtime-null', [swigV('0.9')], '0.9'), // index runtime null
    ],
  });
  const { v } = verdicts(file);
  assert.equal(v['org.example.no-versions'].category, 'no-ipc');
  assert.match(v['org.example.no-versions'].reason, /lists no versions/);
  assert.equal(v['org.example.ipc-max10'].category, 'no-ipc');
  assert.match(v['org.example.ipc-max10'].reason, /may not offer it/);
  assert.equal(v['org.example.runtime-null'].category, 'no-ipc');
  const items = Object.entries(v).map(([identifier, x]) => ({ identifier, name: identifier, ...x }));
  const s = summarizeUser(items, '2026-11-29');
  assert.match(s.headline, /^3 of your 3 plugins have no IPC build/);
});

test('without a SWIG install, IPC-range index entries stay a check while the chosen KiCad can install the IPC build', () => {
  assert.equal(userVerdict({ entry: null, row: byId.get('org.example.ipc-max10') }).category, 'check');
  assert.equal(userVerdict({ entry: null, row: byId.get('org.example.ipc-max10'), kicad: '10.0' }).category, 'check');
  // KiCad 9.0 cannot install the IPC build (it declares 10.0 to 10.0), so a pasted copy is SWIG:
  // the same as a SWIG install in the file, "No IPC build".
  const k9 = userVerdict({ entry: null, row: byId.get('org.example.ipc-max10'), kicad: '9.0' });
  assert.equal(k9.category, 'no-ipc');
  assert.match(k9.reason, /will not install any IPC build in the index, so a copy installed through it is SWIG/);
  assert.equal(userVerdict({ entry: null, row: byId.get('org.example.ipc-max10'), kicad: '8.0' }).category, 'no-ipc');
  // An odd runtime with no IPC build anywhere: KiCad reads it as SWIG, so a pasted copy is SWIG.
  const odd = userVerdict({ entry: null, row: byId.get('org.example.runtime-null') });
  assert.equal(odd.category, 'no-ipc');
  assert.match(odd.reason, /KiCad reads as SWIG/);
  assert.equal(userVerdict({ entry: null, row: byId.get('org.example.no-versions') }).category, 'no-ipc', 'pasted id of a delisted plugin');
  const { v } = verdicts(JSON.stringify({ packages: [installedEntry('org.example.ipc-max10', [swigV('0.3', { runtime: 'ipc', kicad_version: '10.0', kicad_version_max: '10.0' })], '0.3')] }));
  assert.equal(v['org.example.ipc-max10'].category, 'check', 'installed IPC copy with a range excluding 11');
});

test('installed runtime "IPC" or other odd values on an IPC plugin -> update, never "IPC build in index"', () => {
  for (const odd of ['IPC', 'python', null, 1]) {
    const { parsed, v } = verdicts(JSON.stringify({ packages: [installedEntry('org.example.ipc-plain', [swigV('1.0', { runtime: odd, kicad_version: '6.0' })], '1.0')] }));
    assert.equal(parsed.plugins[0].installed_runtime, 'swig-unrecognized', String(odd));
    assert.equal(v['org.example.ipc-plain'].category, 'update', String(odd));
    assert.match(v['org.example.ipc-plain'].notes.join(' '), /reads an unrecognised runtime as SWIG/);
  }
});

test('Update needed explains when the PCM will not offer the IPC build as an update', () => {
  // KiCad's GetPackageUpdateVersion() only offers a newer version whose status is not
  // less stable than the installed one, so a stable SWIG install never sees a testing build.
  assert.deepEqual(pcmOffersUpdate({ version: '1.0', status: 'stable' }, { version: '2.0', status: 'stable' }), { offered: true });
  assert.deepEqual(pcmOffersUpdate({ version: '1.0', status: 'stable' }, { version: '2.0', status: 'testing' }), { offered: false, why: 'status' });
  assert.deepEqual(pcmOffersUpdate({ version: '1.0', status: 'testing' }, { version: '2.0', status: 'testing' }), { offered: true });
  assert.deepEqual(pcmOffersUpdate({ version: '3.0', status: 'stable' }, { version: '2.0', status: 'stable' }), { offered: false, why: 'not-newer' });
  assert.deepEqual(pcmOffersUpdate({ version: '1.10', status: 'stable' }, { version: '1.9', status: 'stable' }), { offered: false, why: 'not-newer' });

  // Testing-only IPC build (like tracklayer, KiPNG, kisi, z2ems, pcb2fritzing, velatrace).
  const testing = verdicts(JSON.stringify({ packages: [installedEntry('org.example.ipc-testing-windows', [swigV('0.1')], '0.1')] }), 'windows').v['org.example.ipc-testing-windows'];
  assert.equal(testing.category, 'update');
  assert.match(testing.reason, /marked testing/);
  assert.match(testing.reason, /does not offer a testing version as an update to a stable install/);
  assert.match(testing.reason, /uninstall the plugin.*pick version 0\.2/);
  assert.doesNotMatch(testing.reason, /Update it in the Plugin and Content Manager/);

  // Installed SWIG 3.0 is newer than the IPC 2.0 build.
  const older = verdicts(fx('installed/macos-kicad10.json'), 'macos').v['org.example.newest-swig'];
  assert.equal(older.category, 'update');
  assert.match(older.reason, /not newer than your installed version/);
  assert.match(older.reason, /pick version 2\.0/);

  // Plain case: the PCM does offer it.
  const plain = verdicts(fx('installed/windows-kicad9.json')).v['org.example.ipc-plain'];
  assert.match(plain.reason, /Update it in the Plugin and Content Manager before you upgrade/);

  // A newer SWIG release above the IPC build: the PCM may offer that one instead.
  const row = { identifier: 'n', status: 'ipc', ...classifyPackage({ versions: [swigV('3.0', { kicad_version: '9.0' }), { ...swigV('2.0', { kicad_version: '9.0' }), runtime: 'ipc' }, swigV('1.0')] }) };
  const p = parseInstalledPackages(JSON.stringify({ packages: [installedEntry('n', [swigV('1.0')], '1.0')] })).plugins[0];
  const nv = userVerdict({ entry: p, row });
  assert.equal(nv.category, 'update');
  assert.match(nv.notes.join(' '), /may offer version 3\.0 as the update instead, because it is newer and is not an IPC build/);
});

test('folder-only entries as KiCad writes them (type "invalid") are looked up, not dropped', () => {
  // pcm.cpp's folder fallback never sets package.type, so installed_packages.json stores
  // "invalid"; the identifier is the folder name with "_" turned into ".".
  const parsed = parseInstalledPackages(fx('installed/folder-only-invalid.json'));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.plugins.length, 0);
  assert.equal(parsed.problems.length, 0);
  assert.deepEqual(parsed.untyped.map((u) => [u.identifier, u.type, u.folder_only, u.installed_runtime]), [
    ['org.example.absent', 'invalid', true, 'unknown'],
    ['org.example.ipc-plain', 'invalid', true, 'unknown'],
    ['org.example.library', 'invalid', true, 'unknown'],
    ['com.example.nowhere', 'invalid', true, 'unknown'],
    ['org.example.under.score', 'invalid', true, 'unknown'],
  ]);
});

// ---------------------------------------------------------------- second review regressions

// Version list of com.github.jOaSbA.via-stitching in the index on 2026-11-29 (shortened):
// every IPC build declares kicad_version 10.0, the SWIG builds declare 6.0 to 9.0.
const VIA_STITCHING = [
  { version: '4.0.0', runtime: 'ipc', kicad_version: '10.0', status: 'stable', download_url: 'https://example.org/4.zip' },
  { version: '2.0.0', runtime: 'ipc', kicad_version: '10.0', status: 'stable', download_url: 'https://example.org/2.zip' },
  { version: '1.3.0', runtime: 'swig', kicad_version: '6.0', kicad_version_max: '9.0', status: 'stable', download_url: 'https://example.org/13.zip' },
  { version: '1.2.2', runtime: 'swig', kicad_version: '6.0', kicad_version_max: '9.0', status: 'stable', download_url: 'https://example.org/122.zip' },
  { version: '1.1.0', runtime: 'ipc', kicad_version: '10.0', status: 'stable', download_url: 'https://example.org/11.zip' },
];
const viaRow = (versions = VIA_STITCHING) => ({ identifier: 'v.s', name: 'Via Stitching', ...classifyPackage({ versions }) });
const viaInstall = (current = '1.3.0', versions = VIA_STITCHING) =>
  parseInstalledPackages(JSON.stringify({ packages: [installedEntry('v.s', versions, current)] })).plugins[0];

test('update advice follows the running KiCad: a KiCad 9 PCM never offers a 10.0-only IPC build', () => {
  // Review repro: a SWIG install of via-stitching 1.3.0 (KiCad 6.0 to 9.0) was told
  // "Update it in the Plugin and Content Manager before you upgrade" on KiCad 9.
  const k9 = userVerdict({ entry: viaInstall(), row: viaRow(), kicad: '9.0' });
  assert.equal(k9.category, 'update');
  assert.match(k9.reason, /declares KiCad 10\.0 or newer, so the Plugin and Content Manager in KiCad 9\.0 will not offer it/);
  assert.match(k9.reason, /nothing to change while you stay on KiCad 9\.0/);
  assert.match(k9.reason, /After you upgrade KiCad, update the plugin in its Plugin and Content Manager/);
  assert.doesNotMatch(k9.reason, /Update it in the Plugin and Content Manager before you upgrade/);
  assert.doesNotMatch(k9.reason, /uninstall/i);

  const k10 = userVerdict({ entry: viaInstall(), row: viaRow(), kicad: '10.0' });
  assert.equal(k10.category, 'update');
  assert.match(k10.reason, /Update it in the Plugin and Content Manager before you upgrade/);
  assert.deepEqual(k10.notes, [], 'on 10.0 the PCM offers 4.0.0 itself; no SWIG release is newer');
  const nightly = userVerdict({ entry: viaInstall(), row: viaRow(), kicad: '10.99' });
  assert.match(nightly.reason, /KiCad 10\.99 already marks SWIG plugins incompatible\. Update it in the Plugin and Content Manager\./);

  assert.deepEqual(pcmOffersUpdate({ version: '1.3.0', status: 'stable' }, { version: '4.0.0', status: 'stable', kicad_version: '10.0' }, '9.0'), { offered: false, why: 'kicad-version' });
  assert.deepEqual(pcmOffersUpdate({ version: '1.3.0', status: 'stable' }, { version: '4.0.0', status: 'stable', kicad_version: '10.0' }, '10.0'), { offered: true });
  assert.deepEqual(pcmOffersUpdate({ version: '1.3.0', status: 'stable' }, { version: '4.0.0', status: 'stable', kicad_version: '10.0' }), { offered: true }, 'no KiCad version: term skipped');
});

test('a testing-only IPC build the running KiCad cannot install never tells you to uninstall now', () => {
  // Review repro: the same case with a testing-only IPC build told a KiCad 9 user to
  // uninstall a plugin that works on KiCad 9.
  const versions = VIA_STITCHING.map((v) => (v.runtime === 'ipc' ? { ...v, status: 'testing' } : v));
  const k9 = userVerdict({ entry: viaInstall('1.3.0', versions), row: viaRow(versions), kicad: '9.0' });
  assert.equal(k9.category, 'update');
  assert.doesNotMatch(k9.reason, /Before you upgrade, uninstall/);
  assert.match(k9.reason, /nothing to change while you stay on KiCad 9\.0/);
  assert.match(k9.reason, /After you upgrade KiCad, its Plugin and Content Manager will still not offer a testing version as an update to a stable install\. Then, uninstall/);
  // Review: the swap from a working stable SWIG install to a testing IPC build can wait for the
  // upgrade, so the user keeps a working plugin until then. On a nightly it is due now.
  const k10 = userVerdict({ entry: viaInstall('1.3.0', versions), row: viaRow(versions), kicad: '10.0' });
  assert.equal(k10.category, 'update');
  assert.match(k10.reason, /You can keep the version you have until you upgrade KiCad\. After you upgrade KiCad, uninstall the plugin/);
  assert.doesNotMatch(k10.reason, /Before you upgrade/);
  const nightly = userVerdict({ entry: viaInstall('1.3.0', versions), row: viaRow(versions), kicad: '10.99' });
  assert.match(nightly.reason, /KiCad 10\.99 already marks SWIG plugins incompatible\. Now, uninstall the plugin/);
  const noKicad = userVerdict({ entry: viaInstall('1.3.0', versions), row: viaRow(versions) });
  assert.match(noKicad.reason, /You can keep the version you have until you upgrade KiCad\./);
});

test('range checks for the chosen KiCad: patch-level minimums, nightlies and the SWIG rule on master', () => {
  assert.equal(rangeAdmitsKicad({ kicad_version: '10.0' }, '9.0'), 'no');
  assert.equal(rangeAdmitsKicad({ kicad_version: '9.0' }, '9.0'), 'yes');
  assert.equal(rangeAdmitsKicad({ kicad_version: '9.0.3' }, '9.0'), 'patch');
  assert.equal(rangeAdmitsKicad({ kicad_version: '6.0', kicad_version_max: '9.0' }, '10.0'), 'no');
  assert.equal(rangeAdmitsKicad({ kicad_version: '10.0', kicad_version_max: '10.99' }, '10.99'), 'yes');
  assert.equal(rangeAdmitsKicad({ kicad_version: '11.0' }, '10.99'), 'no');
  assert.equal(compatibleOn({ kicad_version: '6.0', runtime: null }, '10.99'), 'no', 'SWIG is incompatible on master');
  assert.equal(compatibleOn({ kicad_version: '6.0', runtime: 'swig' }, '10.0'), 'yes');
  assert.equal(compatibleOn({ kicad_version: '6.0', runtime: 'ipc', platforms: ['windows'] }, '10.0', 'macos'), 'no');
  // A KiPNG-style IPC build declaring 9.0.0 is fine; one declaring 9.0.3 gets a note on 9.0.
  const versions = [{ version: '2.0', runtime: 'ipc', kicad_version: '9.0.3', status: 'stable' }, swigV('1.0', { kicad_version: '6.0' })];
  const row = { identifier: 'p', name: 'p', ...classifyPackage({ versions }) };
  const entry = parseInstalledPackages(JSON.stringify({ packages: [installedEntry('p', versions, '1.0')] })).plugins[0];
  const v = userVerdict({ entry, row, kicad: '9.0' });
  assert.equal(v.category, 'update');
  assert.match(v.notes.join(' '), /declares KiCad 9\.0\.3 or newer\. Whether your KiCad 9\.0 release can install it depends on its exact version/);
  // On a nightly the PCM never offers a newer SWIG release instead of the IPC build.
  const n = classifyPackage({ versions: [swigV('3.0', { kicad_version: '9.0' }), { ...swigV('2.0', { kicad_version: '9.0' }), runtime: 'ipc' }, swigV('1.0')] });
  assert.equal(pcmUpdateCandidate({ version: '1.0', status: 'stable' }, n.versions, { kicad: '10.99' }).version, '2.0');
  assert.equal(pcmUpdateCandidate({ version: '1.0', status: 'stable' }, n.versions, { kicad: '10.0' }).version, '3.0');
});

test('pasted id of an IPC build the chosen KiCad cannot install is "Update needed", never "IPC build in index"', () => {
  // Review: with KiCad 9.0 chosen and every IPC build declaring 10.0 or newer, the row said
  // "IPC build in index" and "make sure you have installed that version". The copy a KiCad 9.0
  // PCM installed cannot be that build.
  const v = userVerdict({ entry: null, row: viaRow(), kicad: '9.0' });
  assert.equal(v.category, 'update');
  assert.match(v.reason, /declares KiCad 10\.0 or newer, so the Plugin and Content Manager in KiCad 9\.0 will not install it/);
  assert.match(v.reason, /The index has no IPC build KiCad 9\.0 can install, so a copy installed through its Plugin and Content Manager is SWIG/);
  assert.match(v.reason, /nothing to change while you stay on KiCad 9\.0\. After you upgrade KiCad, update the plugin to version 4\.0\.0/);
  assert.doesNotMatch(v.reason, /Make sure you have installed that version/);
  assert.equal(v.qualifier, null);
  // An older IPC build that KiCad 9.0 can install but KiCad 11 would not use: a check.
  const older = [{ version: '0.9', runtime: 'ipc', kicad_version: '9.0', kicad_version_max: '9.99', status: 'stable' }, ...VIA_STITCHING];
  const o = userVerdict({ entry: null, row: viaRow(older), kicad: '9.0' });
  assert.equal(o.category, 'check');
  assert.match(o.reason, /so the copy you have now is not that build\. KiCad 9\.0 can install an older IPC build, but KiCad 11 would not use it\. Check which version you have installed/);
  // A file entry whose installed runtime is unknown (it may have been copied by hand) stays a check.
  const folder = parseInstalledPackages(JSON.stringify({ packages: [{ package: { identifier: 'v.s', type: 'plugin', versions: [] }, current_version: '0.0', repository_name: '<unknown>' }] })).plugins[0];
  assert.equal(userVerdict({ entry: folder, row: viaRow(), kicad: '9.0' }).category, 'check');
  // On 10.0 the build can be installed, but a paste cannot show which version is installed:
  // "Check: IPC build in index, confirm your installed version", never a calm result.
  const k10 = userVerdict({ entry: null, row: viaRow(), kicad: '10.0' });
  assert.equal(k10.category, 'check');
  assert.equal(k10.ipcConfirm, true);
  assert.deepEqual(k10.notes, []);
  // An older IPC build that fits both 9.0 and 11 is installable on 9.0: the same Check, with a
  // note that the newest one needs an upgrade.
  const both = [VIA_STITCHING[0], { version: '1.9', runtime: 'ipc', kicad_version: '9.0', status: 'stable' }];
  const b = userVerdict({ entry: null, row: viaRow(both), kicad: '9.0' });
  assert.equal(b.category, 'check');
  assert.equal(b.ipcConfirm, true);
  assert.match(b.notes.join(' '), /declares KiCad 10\.0 or newer, so you can only install it after you upgrade from KiCad 9\.0/);
});

test('SWIG install + IPC build only for other systems + a chosen OS counts as no IPC build', () => {
  // Review repro: an OS-limited IPC build plus a SWIG install, with a chosen OS the build
  // does not cover, gave "Check", although KiCad 11 is sure not to offer it.
  const file = JSON.stringify({ packages: [installedEntry('org.example.ipc-testing-windows', [swigV('0.1')], '0.1')] });
  const mac = verdicts(file, 'macos').v['org.example.ipc-testing-windows'];
  assert.equal(mac.category, 'no-ipc');
  assert.match(mac.reason, /declared only for windows, not macos, so KiCad 11 on macos will not offer it/);
  const s = summarizeUser([{ identifier: 'x', name: 'x', ...mac }], '2026-11-29');
  assert.match(s.headline, /^Of your 1 plugin, 1 has no IPC build/);
  assert.equal(verdicts(file, null).v['org.example.ipc-testing-windows'].category, 'check', 'no OS chosen: still a check');
  assert.equal(verdicts(file, 'windows').v['org.example.ipc-testing-windows'].category, 'update');
  // Review repro: a pasted id gave "Check" here, although the Plugin and Content Manager on
  // macOS could not have installed the IPC build either. It is "No IPC build" now, as in the file.
  const pasted = userVerdict({ entry: null, row: byId.get('org.example.ipc-testing-windows'), os: 'macos' });
  assert.equal(pasted.category, 'no-ipc');
  assert.match(pasted.reason, /declared only for windows, not macos, so KiCad 11 on macos will not offer it, and a copy installed through the Plugin and Content Manager on macos is not an IPC build\. Counted as no IPC build/);
  assert.equal(userVerdict({ entry: null, row: byId.get('org.example.ipc-testing-windows'), os: null }).category, 'check', 'no OS chosen: a check');
  // An install whose runtime is unknown (version missing from the file) on macOS: no IPC build too.
  const unknownRt = parseInstalledPackages(JSON.stringify({ packages: [installedEntry('org.example.ipc-testing-windows', [swigV('0.1')], '9.9')] })).plugins[0];
  assert.equal(unknownRt.installed_runtime, 'unknown');
  assert.equal(userVerdict({ entry: unknownRt, row: byId.get('org.example.ipc-testing-windows'), os: 'macos' }).category, 'no-ipc');
  // An installed IPC copy on a system the index does not list stays a check, never "no IPC build".
  const ipcCopy = parseInstalledPackages(JSON.stringify({ packages: [installedEntry('org.example.ipc-testing-windows', [{ version: '0.2', runtime: 'ipc', kicad_version: '10.0', status: 'testing' }], '0.2')] })).plugins[0];
  assert.equal(userVerdict({ entry: ipcCopy, row: byId.get('org.example.ipc-testing-windows'), os: 'macos' }).category, 'check');
});

test('an older IPC build for every system is used when the newest IPC build is OS-limited', () => {
  const versions = [
    { version: '3.0', runtime: 'ipc', kicad_version: '9.0', status: 'stable', platforms: ['windows'] },
    { version: '2.0', runtime: 'ipc', kicad_version: '9.0', status: 'stable' },
    swigV('1.0', { kicad_version: '6.0' }),
  ];
  const row = { identifier: 'o', name: 'o', ...classifyPackage({ versions }) };
  const entry = parseInstalledPackages(JSON.stringify({ packages: [installedEntry('o', versions, '1.0')] })).plugins[0];
  for (const os of ['macos', null]) {
    const v = userVerdict({ entry, row, os, kicad: '10.0' });
    assert.equal(v.category, 'update', String(os));
    assert.match(v.reason, /An IPC build \(2\.0\) is in the index/, String(os));
  }
  const win = userVerdict({ entry, row, os: 'windows', kicad: '10.0' });
  assert.match(win.reason, /An IPC build \(3\.0\) is in the index/);
});

test('headline names plugins that need an update, so an all-update list never reads as "0 of 3" alone', () => {
  const items = ['a', 'b', 'c'].map((id) => ({ category: 'update', name: id, identifier: id, reason: 'r', notes: [] }));
  const s = summarizeUser(items, '2026-11-29', { kicad: '10.0' });
  assert.equal(s.headline, '0 of your 3 plugins have no IPC build in the index as of 2026-11-29, and 3 need an update because the version you have installed is SWIG; index status is what authors declared, not a test.');
  assert.match(s.lines.join(' '), /worked out for KiCad 10\.0/);
  assert.doesNotMatch([s.headline, ...s.lines].join(' '), /\b(ready|safe|compatible|no problems|all good|fine)\b/i);
});

test('copied text keeps the caveats on alternatives and labels issue links honestly', () => {
  // Review repro: Replicate Layout's text said "maybe: Layout Clone (ipc-plugin) URL" although
  // Layout Clone's own index entry is a check (Windows-only, testing, up to KiCad 10.0).
  const items = [
    {
      category: 'no-ipc',
      name: 'Replicate Layout',
      identifier: 'com.github.MitjaNemec.ReplicateLayout',
      reason: 'No IPC build in the official index (newest: 5.0.1).',
      notes: [],
      porting: [{ number: 100, url: 'https://github.com/example/x/pull/100', is_pr: true, title: 'Add KiCad 10 compatibility (SWIG plugins)' }],
      alternatives: [
        { kind: 'ipc-plugin', identifier: 'com.github.MEY-26.kicad-layout-clone', name: 'Layout Clone', url: 'https://github.com/MEY-26/kicad-layout-clone', covers: 'partial', checked: '2026-11-29', note: 'Windows-only\n  build so far.', index_status: 'ipc-check' },
        { kind: 'ipc-plugin', identifier: 'gone.plugin', name: 'Gone', url: 'https://example.org/g', covers: 'full', checked: '2026-11-01', index_status: 'not-in-index' },
        { kind: 'built-in', name: 'Built-in multichannel', url: 'https://docs.example.org/x', covers: 'partial', checked: '2026-11-29' },
      ],
    },
  ];
  const text = userReportText(items, summarizeUser(items, '2026-11-29'), '2026-11-29');
  assert.match(text, /maybe: Layout Clone \(ipc-plugin, covers partial, checked 2026-11-29\) https:\/\/github\.com\/MEY-26\/kicad-layout-clone/);
  assert.match(text, /its own index status now: Check: IPC build range/);
  assert.match(text, /Windows-only build so far\./);
  assert.match(text, /maybe: Gone \(ipc-plugin, covers full, checked 2026-11-01\)[^\n]*\n\s+its own index status now: not in the official index/);
  assert.match(text, /maybe: Built-in multichannel \(built-in, covers partial, checked 2026-11-29\)/);
  assert.match(text, /open PR #100 \(title mentions IPC, SWIG or KiCad 11\): https:\/\/github\.com\/example\/x\/pull\/100/);
  assert.doesNotMatch(text, /porting/i);
});

test('pasted `ls -la` and `dir` output: one row per folder, never one per column', () => {
  // Review repro: two plugin folders from `ls -la` gave "1 of your 18 plugins" plus rows
  // such as "drwxr-xr-x", "staff", "Nov" and "10:00".
  const ls = [
    'total 16',
    'drwxr-xr-x@  4 someone  staff   128 Nov 29 10:00 .',
    'drwxr-xr-x@  6 someone  staff   192 Nov 29 09:58 ..',
    'drwxr-xr-x@  9 someone  staff   288 Nov 29 10:00 org_example_absent',
    'drwxr-xr-x+  9 someone  staff   288 Nov  2  2025 hand_copied_thing',
    'lrwxr-xr-x   1 someone  staff    40 Nov 29 10:00 org_example_ipc-plain -> /elsewhere/org_example_ipc-plain',
  ].join('\n');
  const res = parseIdentifierList(ls, lookup);
  assert.deepEqual(res.map((r) => [r.input, r.how]), [['org_example_absent', 'folder'], ['hand_copied_thing', 'unrecognized'], ['org_example_ipc-plain', 'folder']]);
  const gnu = parseIdentifierList('drwxr-xr-x 2 someone someone 4096 2026-11-29 10:00 org_example_swig-declared', lookup);
  assert.deepEqual(gnu.map((r) => r.match?.row.identifier), ['org.example.swig-declared']);
  const dir = [
    ' Volume in drive C has no label.',
    ' Volume Serial Number is 1234-ABCD',
    '',
    ' Directory of C:\\Users\\someone\\Documents\\KiCad\\9.0\\3rdparty\\plugins',
    '',
    '11/29/2026  10:00 AM    <DIR>          .',
    '11/29/2026  10:00 AM    <DIR>          ..',
    '11/29/2026  10:00 AM    <DIR>          org_example_absent',
    '29.11.2026  10:00    <DIR>          hand_copied_thing',
    '               0 File(s)              0 bytes',
    '               4 Dir(s)  12,345,678,901 bytes free',
  ].join('\r\n');
  const d = parseIdentifierList(dir, lookup);
  assert.deepEqual(d.map((r) => [r.input, r.how]), [['org_example_absent', 'folder'], ['hand_copied_thing', 'unrecognized']]);
  // Plain lists are unchanged, and a listing line is never mistaken for one.
  assert.equal(listingLine('org.example.absent'), null);
  assert.equal(listingLine('org.example.absent, org.example.ipc-plain'), null);
  assert.deepEqual(parseIdentifierList('org.example.absent, org.example.ipc-plain', lookup).map((r) => r.how), ['identifier', 'identifier']);
});

test('identifiers that are Object.prototype keys never crash or pick up prototype values', () => {
  const alts = { 'a.b.c': [{ kind: 'built-in', name: 'X' }] };
  for (const k of ['constructor', '__proto__', 'toString', 'hasOwnProperty', 'valueOf']) assert.deepEqual(altsFor(alts, k), [], k);
  assert.equal(altsFor(alts, 'a.b.c').length, 1);
  assert.deepEqual(altsFor(JSON.parse('{"__proto__": [1]}'), '__proto__'), [1], 'an own "__proto__" key from JSON still works');
  // A user file whose installed status is a prototype key reads as "invalid" (rank 0).
  assert.deepEqual(pcmOffersUpdate({ version: '1.0', status: 'constructor' }, { version: '2.0', status: 'stable' }), { offered: false, why: 'status' });
  const file = JSON.stringify({ packages: ['constructor', '__proto__', 'toString'].map((id) => installedEntry(id, [swigV('1.0')], '1.0')) });
  const p = parseInstalledPackages(file);
  assert.deepEqual(p.plugins.map((x) => x.identifier), ['constructor', '__proto__', 'toString']);
  const items = p.plugins.map((e) => ({ identifier: e.identifier, name: e.name, ...userVerdict({ entry: e, row: null }), alternatives: altsFor({}, e.identifier) }));
  assert.doesNotThrow(() => userReportText(items, summarizeUser(items, '2026-11-29'), '2026-11-29'));
});

// ---------------------------------------------------------------- third review regressions
// Pasted text may only raise cautions. A pasted line or file entry that cannot be tied to a
// plugin is never counted in "of your N plugins"; it is listed separately.

/** Rows as the page builds them from a paste, then the summary over them. */
function pasteSummary(text) {
  const { results, skipped } = parsePastedList(text, lookup);
  const items = results
    .filter((r) => !(r.match && r.match.kind === 'other'))
    .map((r) =>
      r.match
        ? { identifier: r.match.row.identifier, name: r.match.row.name, input: r.input, ...userVerdict({ entry: null, row: r.match.row, how: r.how }) }
        : { identifier: '', name: r.input, input: r.input, category: 'check', reason: 'Not recognised.', notes: [], status: 'unrecognized' },
    );
  return { results, skipped, items, summary: summarizeUser(items, '2026-11-29') };
}
const matchedIds = (results) => results.filter((r) => r.match).map((r) => r.match.row.identifier);

test('PowerShell Get-ChildItem listing (en-US): one row per folder, header, dashes and times skipped', () => {
  // Review repro: 3 plugin folders gave "2 of your 15 plugins", with rows "Directory: C:\...",
  // the Mode/LastWriteTime/Length/Name header, the dashes, and "2026", "5:26", "PM" per entry.
  const ps = [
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
  const { results, skipped, summary } = pasteSummary(ps);
  assert.deepEqual(matchedIds(results), ['org.example.absent', 'org.example.swig-declared', 'org.example.ipc-plain']);
  assert.equal(results.length, 3, 'no column of the listing becomes a row');
  assert.equal(skipped.length, 3);
  assert.equal(summary.headline, '2 of your 3 plugins have no IPC build in the index as of 2026-11-29, and 1 needs a check (it has an IPC build in the index, but we cannot see which version you have installed, so check it); index status is what authors declared, not a test.');
  assert.doesNotMatch(summary.headline, /of your 15/);
});

test('PowerShell 7 listings: other date formats, link and file rows, and the UnixMode layout', () => {
  const win = [
    '    Directory: C:\\Users\\someone\\Documents\\KiCad\\9.0\\3rdparty\\plugins',
    'Mode                 LastWriteTime         Length Name',
    '----                 -------------         ------ ----',
    'd----          29.11.2026    17:26                org_example_absent',
    'la---          2026/11/29    17:26                org_example_ipc-plain',
    '-a---          11/29/2026     5:26 PM          1234 notes.txt',
    '    Verzeichnis: C:\\Users\\someone\\Documents\\KiCad\\9.0\\3rdparty\\plugins',
  ].join('\n');
  const w = parsePastedList(win, lookup);
  assert.deepEqual(matchedIds(w.results), ['org.example.absent', 'org.example.ipc-plain']);
  assert.deepEqual(w.results.filter((r) => !r.match).map((r) => r.input), ['notes.txt'], 'a file that is not a plugin is listed, not counted');
  assert.equal(w.skipped.length, 4);
  const unix = [
    '   Directory: /Users/someone/Documents/KiCad/9.0/3rdparty/plugins',
    'UnixMode   User             Group                 LastWriteTime           Size Name',
    '--------   ----             -----                 -------------           ---- ----',
    'drwxr-xr-x someone          staff               11/29/2026 17:26            128 org_example_absent',
  ].join('\n');
  const u = parsePastedList(unix, lookup);
  assert.deepEqual(u.results.map((r) => [r.input, r.how]), [['org_example_absent', 'folder']]);
  assert.equal(u.skipped.length, 3);
  // Colour codes copied from a PowerShell 7 terminal do not get in the way.
  const ansi = parsePastedList('d----          29.11.2026    17:26                \x1b[44;1morg_example_absent\x1b[0m', lookup);
  assert.deepEqual(matchedIds(ansi.results), ['org.example.absent']);
});

test('localized cmd dir listings: headers and footers skipped in ten languages besides English', () => {
  // Review repro: a German dir listing gave "1 of your 9".
  const listings = {
    de: [' Datenträger in Laufwerk C: ist Windows', ' Volumeseriennummer: 1234-ABCD', '', ' Verzeichnis von C:\\Users\\someone\\Documents\\KiCad\\9.0\\3rdparty\\plugins', '', '29.11.2026  17:26    <DIR>          .', '29.11.2026  17:26    <DIR>          ..', '29.11.2026  17:26    <DIR>          org_example_absent', '               0 Datei(en),              0 Bytes', '               3 Verzeichnis(se), 12.345.678.901 Bytes frei'],
    fr: [" Le volume dans le lecteur C n'a pas de nom.", ' Le numéro de série du volume est 1234-ABCD', ' Répertoire de C:\\Users\\someone\\plugins', '29/11/2026  17:26    <REP>          .', '29/11/2026  17:26    <REP>          org_example_absent', '               0 fichier(s)                0 octets', '               3 Rép(s)  12 345 678 901 octets libres'],
    es: [' El volumen de la unidad C no tiene etiqueta.', ' El número de serie del volumen es: 1234-ABCD', ' Directorio de C:\\Users\\someone\\plugins', '29/11/2026  17:26    <DIR>          org_example_absent', '               0 archivos              0 bytes', '               3 dirs  12.345.678.901 bytes libres'],
    ja: [' ドライブ C のボリューム ラベルがありません。', ' ボリューム シリアル番号は 1234-ABCD です', ' C:\\Users\\someone\\plugins のディレクトリ', '2026/11/29  17:26    <DIR>          org_example_absent', '               0 個のファイル                   0 バイト', '               3 個のディレクトリ  12,345,678,901 バイトの空き領域'],
    ru: [' Том в устройстве C не имеет метки.', ' Серийный номер тома: 1234-ABCD', ' Содержимое папки C:\\Users\\someone\\plugins', '29.11.2026  17:26    <DIR>          org_example_absent', '               0 файлов              0 байт', '               3 папок  12 345 678 901 байт свободно'],
    it: [" Il volume nell'unità C non ha etichetta.", ' Numero di serie del volume: 1234-ABCD', ' Directory di C:\\Users\\someone\\plugins', '29/11/2026  17:26    <DIR>          org_example_absent', '               0 File              0 byte', '               3 Directory  12.345.678.901 byte disponibili'],
    pt: [' O volume na unidade C não tem nome.', ' O Número de Série do Volume é 1234-ABCD', ' Pasta de C:\\Users\\someone\\plugins', '29/11/2026  17:26    <DIR>          org_example_absent', '               0 arquivo(s)              0 bytes', '               3 pasta(s)  12.345.678.901 bytes disponíveis'],
    nl: [' Volume in station C heeft geen naam.', ' Het volumenummer is 1234-ABCD', ' Map van C:\\Users\\someone\\plugins', '29-11-2026  17:26    <DIR>          org_example_absent', '               0 bestand(en)              0 bytes', '               3 map(pen)  12.345.678.901 bytes beschikbaar'],
    pl: [' Wolumin w stacji C nie ma etykiety.', ' Numer seryjny woluminu: 1234-ABCD', ' Katalog: C:\\Users\\someone\\plugins', '2026-11-29  17:26    <DIR>          org_example_absent', '               0 plik(ów)              0 bajtów', '               3 katalog(ów)  12 345 678 901 bajtów wolnych'],
    zh: [' 驱动器 C 中的卷没有标签。', ' 卷的序列号是 1234-ABCD', ' C:\\Users\\someone\\plugins 的目录', '2026/11/29  17:26    <DIR>          org_example_absent', '               0 个文件              0 字节', '               3 个目录 12,345,678,901 可用字节'],
  };
  for (const [lang, lines] of Object.entries(listings)) {
    const { results, summary } = pasteSummary(lines.join('\r\n'));
    assert.deepEqual(results.map((r) => [r.input, r.how]), [['org_example_absent', 'folder']], lang);
    assert.equal(summary.headline, 'Of your 1 plugin, 1 has no IPC build in the index as of 2026-11-29; index status is what authors declared, not a test.', lang);
  }
  // A junction keeps its folder name, not the "[target]" path after it.
  const j = parsePastedList('11/29/2026  10:00 AM    <JUNCTION>     org_example_absent [D:\\elsewhere\\x]', lookup);
  assert.deepEqual(matchedIds(j.results), ['org.example.absent']);
});

test('tree output: top-level folders count, branches, nested files and footers do not', () => {
  // Review repro: tree output ("├──" rows) gave "2 of your 7".
  const unix = ['.', '├── org_example_absent', '│   ├── __init__.py', '│   └── plugin.py', '├── org_example_swig-declared', '└── org_example_ipc-plain', '', '3 directories, 2 files'].join('\n');
  const u = pasteSummary(unix);
  assert.deepEqual(matchedIds(u.results), ['org.example.absent', 'org.example.swig-declared', 'org.example.ipc-plain']);
  assert.equal(u.results.length, 3);
  assert.equal(u.summary.headline, '2 of your 3 plugins have no IPC build in the index as of 2026-11-29, and 1 needs a check (it has an IPC build in the index, but we cannot see which version you have installed, so check it); index status is what authors declared, not a test.');
  assert.deepEqual(u.skipped.map((x) => x.why), ['listing', 'nested', 'nested', 'listing']);
  // GNU tree prints no-break spaces; --charset=ascii prints |-- and `--; the root path is skipped.
  const nbsp = parsePastedList('.\n├──\u00a0org_example_absent\n│\u00a0\u00a0 └──\u00a0plugin.py\n└──\u00a0hand_copied_thing', lookup);
  assert.deepEqual(nbsp.results.map((r) => [r.input, r.how]), [['org_example_absent', 'folder'], ['hand_copied_thing', 'unrecognized']]);
  const ascii = parsePastedList(['/home/someone/.local/share/kicad/9.0/3rdparty/plugins', '|-- org_example_absent', '|   `-- __init__.py', '`-- hand_copied_thing', '', '2 directories, 1 file'].join('\n'), lookup);
  assert.deepEqual(ascii.results.map((r) => [r.input, r.how]), [['org_example_absent', 'folder'], ['hand_copied_thing', 'unrecognized']]);
  assert.deepEqual(ascii.skipped.map((x) => x.why), ['tree-root', 'nested', 'listing']);
  // Windows tree /F, in Unicode and in the ASCII form.
  const win = ['Folder PATH listing for volume Windows', 'Volume serial number is 1234-ABCD', 'C:.', '│   notes.txt', '│', '├───org_example_absent', '│   │   __init__.py', '│   └───resources', '└───org_example_ipc-plain', '        __init__.py'].join('\r\n');
  const w = parsePastedList(win, lookup);
  // A file at the top of the listed folder is not inside a plugin folder (in scripting/plugins
  // a single .py file can be a plugin), so it is listed to check, never skipped.
  assert.deepEqual(w.results.map((r) => [r.input, r.how]), [['notes.txt', 'unrecognized'], ['org_example_absent', 'folder'], ['org_example_ipc-plain', 'folder']]);
  assert.deepEqual(w.skipped.map((x) => [x.line, x.why]), [
    ['Folder PATH listing for volume Windows', 'listing'],
    ['Volume serial number is 1234-ABCD', 'listing'],
    ['C:.', 'listing'],
    ['│', 'listing'],
    ['│   │   __init__.py', 'nested'],
    ['│   └───resources', 'nested'],
    ['__init__.py', 'nested'],
  ]);
  const wa = parsePastedList(['Folder PATH listing', 'C:.', '+---org_example_absent', '|   \\---resources', '\\---hand_copied_thing'].join('\n'), lookup);
  assert.deepEqual(wa.results.map((r) => [r.input, r.how]), [['org_example_absent', 'folder'], ['hand_copied_thing', 'unrecognized']]);
  // `tree 3rdparty`: plugin folders one level down still count when they match exactly.
  const third = parsePastedList(['.', '├── plugins', '│   ├── org_example_absent', '│   └── hand_copied_thing', '└── footprints'].join('\n'), lookup);
  assert.deepEqual(matchedIds(third.results), ['org.example.absent']);
});

test('unmatched pasted lines are listed but never counted as plugins', () => {
  const { items, summary } = pasteSummary(['org.example.absent', 'my favourite BOM plugin', '2026', '5:26', 'PM', 'Via Tool', 'Something: else'].join('\n'));
  assert.equal(summary.counts.total, 1, 'only the matched plugin is in the total');
  assert.equal(summary.counts.unmatched, 6, 'prose, stray columns and an ambiguous name are listed separately');
  assert.equal(items.filter(isUnmatchedItem).length, 6);
  assert.equal(
    summary.headline,
    'Of your 1 plugin, 1 has no IPC build in the index as of 2026-11-29; index status is what authors declared, not a test. We could not match 6 entries you gave to a plugin. They are not counted here and are listed separately, so check them.',
  );
  const text = userReportText(items, summary, '2026-11-29', { skipped: [{ line: 'total 8', why: 'listing' }] });
  assert.match(text, /\nCould not match, not counted above \(6\); check these:\n\[Check\] my favourite BOM plugin: /);
  assert.match(text, /\n- 1 line was skipped as a listing header, footer or column row/);
  assert.match(text, /\nSkipped as listing headers, not counted \(1\):\n {4}total 8 \(directory-listing header, footer or column row\)/);
  assert.doesNotMatch(text.split('Could not match')[0], /my favourite BOM plugin/, 'unmatched lines are not among the counted rows');
  assert.ok(text.indexOf('[No IPC build] Absent Runtime') < text.indexOf('Could not match'), 'counted rows come first');
  // Only unmatched lines: nothing is checked, and the count is never "0 of N".
  const none = pasteSummary('kikit\nfreerouting').summary;
  assert.match(none.headline, /^None of the 2 entries you gave matched a plugin/);
  assert.doesNotMatch(none.headline, /\b0 of\b/);
});

test('malformed installed_packages.json entries are listed separately, never counted', () => {
  // Review repro: malformed entries gave "1 of your 6".
  const file = JSON.stringify({
    packages: [null, 'x', {}, { package: null }, { package: { name: 'nameless' } }, installedEntry('org.example.absent', [swigV('1.2')], '1.2')],
  });
  const p = parseInstalledPackages(file);
  assert.equal(p.ok, true);
  assert.equal(p.plugins.length, 1);
  assert.equal(p.problems.length, 5);
  const items = [
    ...p.plugins.map((e) => ({ identifier: e.identifier, name: e.name, ...userVerdict({ entry: e, row: byId.get(e.identifier) }) })),
    ...p.problems.map((pr) => ({ identifier: '', name: `Entry ${pr.index + 1}`, input: `entry ${pr.index + 1}`, category: 'check', reason: pr.reason, notes: [], status: 'unreadable' })),
  ];
  const s = summarizeUser(items, '2026-11-29');
  assert.equal(s.counts.total, 1);
  assert.equal(s.counts.unmatched, 5);
  assert.match(s.headline, /^Of your 1 plugin, 1 has no IPC build/);
  assert.match(s.headline, /We could not match 5 entries you gave to a plugin/);
  assert.doesNotMatch(s.headline, /of your 6/);
});

test('listing rules never swallow plain identifiers, folder names or plugin names', () => {
  for (const line of [
    'org.example.absent',
    'org_example_absent',
    'Interactive Html Bom',
    'Volume Calculator V 2',
    '2 Layer Map Tool',
    'KiKit 1.6',
    'com.example.plugin-1234-abcd',
    'com.example.a, com.example.b',
    'C:\\Users\\Jo Smith\\Documents\\KiCad\\9.0\\3rdparty\\plugins\\org_example_absent\\',
    'C:/Users/someone/Documents/KiCad/9.0/3rdparty/plugins/org_example_absent',
    '/home/someone/.local/share/kicad/9.0/3rdparty/plugins/org_example_absent',
    '~/Documents/KiCad/9.0/3rdparty/plugins/org_example_absent',
  ]) {
    assert.equal(listingLine(line), null, line);
  }
  const res = parsePastedList('C:\\Users\\Jo Smith\\Documents\\KiCad\\9.0\\3rdparty\\plugins\\org_example_absent\\\n./org_example_ipc-plain\n| Absent | org.example.absent |\n|---|---|\nC:/Users/someone/plugins/org_example_swig-declared', lookup);
  assert.deepEqual(matchedIds(res.results), ['org.example.absent', 'org.example.ipc-plain', 'org.example.absent', 'org.example.swig-declared']);
  assert.deepEqual(res.results.filter((r) => !r.match).map((r) => r.input), ['Absent'], 'table pipes are not listed as entries');
});

test('KiCad 8 has no IPC API: no advice to update now, IPC installs are a check', () => {
  assert.equal(kicadHasIpcApi('8.0'), false);
  assert.equal(kicadHasIpcApi('9.0'), true);
  assert.equal(kicadHasIpcApi(null), true);
  const parsed = parseInstalledPackages(JSON.stringify({ packages: [
    installedEntry('org.example.ipc-plain', [swigV('1.0')], '1.0'),
    installedEntry('org.example.via-b', [swigV('1.0', { runtime: 'ipc', kicad_version: '6.0' })], '1.0'),
  ] }));
  const v = Object.fromEntries(parsed.plugins.map((e) => [e.identifier, userVerdict({ entry: e, row: byId.get(e.identifier), kicad: '8.0' })]));
  assert.equal(v['org.example.ipc-plain'].category, 'update');
  assert.match(v['org.example.ipc-plain'].reason, /KiCad 8\.0 cannot run IPC plugins \(the IPC plugin API arrived in KiCad 9\.0\)/);
  assert.match(v['org.example.ipc-plain'].reason, /nothing to change while you stay on KiCad 8\.0/);
  assert.doesNotMatch(v['org.example.ipc-plain'].reason, /Update it in the Plugin and Content Manager before you upgrade|uninstall the plugin in the Plugin and Content Manager, then/);
  assert.equal(v['org.example.via-b'].category, 'check', 'an IPC install on KiCad 8 does not add up');
  const pasted = userVerdict({ entry: null, row: byId.get('org.example.ipc-plain'), kicad: '8.0' });
  assert.equal(pasted.category, 'update', 'a pasted plugin on KiCad 8 cannot be running its IPC build');
  assert.match(pasted.reason, /KiCad 8\.0 cannot run IPC plugins \(the IPC plugin API arrived in KiCad 9\.0\)\. Any copy that runs in KiCad 8\.0 is SWIG\. There is nothing to change while you stay on KiCad 8\.0/);
  assert.doesNotMatch(pasted.reason, /Make sure you have installed that version/);
  const s = summarizeUser([{ category: 'update', name: 'x', identifier: 'x', reason: 'r', notes: [] }], '2026-11-29', { kicad: '8.0' });
  assert.ok(s.lines.some((l) => /You chose KiCad 8\.0\. KiCad 8\.0 cannot run IPC plugins/.test(l)));
});

test('"IPC declared" needs the installed IPC range to include the chosen KiCad', () => {
  const entry = (range) => parseInstalledPackages(JSON.stringify({ packages: [installedEntry('org.example.via-b', [swigV('1.0', { runtime: 'ipc', ...range })], '1.0')] })).plugins[0];
  const row = byId.get('org.example.via-b');
  assert.equal(userVerdict({ entry: entry({ kicad_version: '9.0' }), row, kicad: '10.0' }).category, 'ipc-declared');
  const tooNew = userVerdict({ entry: entry({ kicad_version: '10.0' }), row, kicad: '9.0' });
  assert.equal(tooNew.category, 'check');
  assert.match(tooNew.reason, /does not include the KiCad 9\.0 chosen above/);
  assert.equal(userVerdict({ entry: entry({ kicad_version: '9.0' }), row, kicad: null }).category, 'ipc-declared', 'no KiCad chosen: the range is not judged');
  // Not in the index either: same rule.
  const local = parseInstalledPackages(JSON.stringify({ packages: [installedEntry('com.example.local-ipc', [swigV('1.0', { runtime: 'ipc', kicad_version: '10.0' })], '1.0', { repository_name: 'Local file', repository_id: '' })] })).plugins[0];
  assert.equal(userVerdict({ entry: local, row: null, kicad: '9.0' }).category, 'check');
  assert.equal(userVerdict({ entry: local, row: null, kicad: '10.0' }).category, 'ipc-declared');
});

test('a testing-only or OS-limited IPC build is labelled, never shown like a stable build for every system', () => {
  assert.equal(ipcLimitText(byId.get('org.example.ipc-plain')), null);
  assert.equal(ipcLimitText(byId.get('org.example.ipc-testing-windows')), 'testing, Windows only');
  assert.equal(ipcLimitText(byId.get('org.example.absent')), null, 'only IPC rows get a qualifier');
  const row = (versions) => classifyPackage({ identifier: 'x', type: 'plugin', versions });
  const ipcV = (version, extra) => ({ version, kicad_version: '9.0', runtime: 'ipc', ...extra });
  assert.equal(ipcLimitText(row([ipcV('1.0', { status: 'testing' })])), 'testing only');
  assert.equal(ipcLimitText(row([ipcV('1.0', { status: 'stable', platforms: ['linux', 'macos'] })])), 'Linux, macOS only');
  assert.equal(ipcLimitText(row([ipcV('2.0', { status: 'testing' }), ipcV('1.0', { status: 'stable' })])), null, 'an older stable build for every system is enough');
  assert.equal(ipcLimitText(row([ipcV('2.0', { status: 'testing' }), ipcV('1.0', { status: 'stable', platforms: ['windows'] })])), 'no stable build for every system');
  const pasted = userVerdict({ entry: null, row: byId.get('org.example.ipc-testing-windows'), os: 'windows' });
  assert.equal(pasted.category, 'check');
  assert.equal(pasted.ipcConfirm, true);
  assert.equal(pasted.qualifier, 'testing only');
  const items = [{ identifier: 'org.example.ipc-testing-windows', name: 'IPC Testing Windows', ...pasted }];
  assert.match(userReportText(items, summarizeUser(items, '2026-11-29'), '2026-11-29'), /\[Check: IPC build in index \(testing only\), confirm your installed version\] IPC Testing Windows/);
  assert.equal(userVerdict({ entry: null, row: byId.get('org.example.ipc-plain') }).qualifier, null);
});

// ---------------------------------------------------------------- fourth review regressions
// A line with several paths must never lose any of them, the listing regexes must run in
// linear time, and installed_packages.json pasted with text around it is read as the file.

const P = '/home/someone/.local/share/kicad/9.0/3rdparty/plugins';
const W = 'C:\\Users\\Jo Smith\\Documents\\KiCad\\9.0\\3rdparty\\plugins';

test('several paths on one line: every plugin is counted, nothing is dropped silently', () => {
  // Review repro: `ls -d ./*` printed on one line gave "Of your 1 plugin, 0 have no IPC build"
  // with only the last folder; the two before it vanished from every list.
  const one = pasteSummary('./org_example_absent  ./org_example_swig-declared  ./org_example_ipc-plain');
  assert.deepEqual(matchedIds(one.results), ['org.example.absent', 'org.example.swig-declared', 'org.example.ipc-plain']);
  assert.equal(one.summary.headline, '2 of your 3 plugins have no IPC build in the index as of 2026-11-29, and 1 needs a check (it has an IPC build in the index, but we cannot see which version you have installed, so check it); index status is what authors declared, not a test.');
  const forms = {
    'echo ./*': './org_example_absent ./org_example_swig-declared ./org_example_ipc-plain',
    'ls -d in columns, absolute': `${P}/org_example_absent  ${P}/org_example_swig-declared\n${P}/org_example_ipc-plain`,
    'echo ~/...': '~/Documents/KiCad/9.0/3rdparty/plugins/org_example_absent ~/Documents/KiCad/9.0/3rdparty/plugins/org_example_swig-declared ~/x/org_example_ipc-plain',
    'Finder drag, escaped space': '/Users/someone/My\\ Docs/KiCad/9.0/3rdparty/plugins/org_example_absent /Users/someone/My\\ Docs/plugins/org_example_swig-declared /Users/someone/org_example_ipc-plain ',
    'Finder drag, quoted': "'/Users/someone/My Docs/plugins/org_example_absent' '/Users/someone/My Docs/plugins/org_example_swig-declared' \"/x/org_example_ipc-plain\"",
    'two C:\\ paths with a space in the user name': `${W}\\org_example_absent ${W}\\org_example_swig-declared ${W}\\org_example_ipc-plain`,
    'C:/ paths': 'C:/Users/someone/plugins/org_example_absent C:/Users/someone/plugins/org_example_swig-declared C:/x/org_example_ipc-plain',
    'UNC paths': '\\\\server\\share\\org_example_absent \\\\server\\share\\org_example_swig-declared \\\\server\\org_example_ipc-plain',
    'tab-separated': `${P}/org_example_absent\t${P}/org_example_swig-declared\t./org_example_ipc-plain`,
    'mixed ./ and relative': './plugins/org_example_absent plugins/org_example_swig-declared plugins/org_example_ipc-plain',
    'trailing slashes': './org_example_absent/ ./org_example_swig-declared/ ./org_example_ipc-plain/',
  };
  for (const [name, text] of Object.entries(forms)) {
    const r = pasteSummary(text);
    assert.deepEqual(matchedIds(r.results), ['org.example.absent', 'org.example.swig-declared', 'org.example.ipc-plain'], name);
    assert.equal(r.summary.counts.unmatched, 0, name);
    assert.match(r.summary.headline, /^2 of your 3 plugins have no IPC build/, name);
  }
  // Every plugin in the fixture index, paired with every other one, in each path form.
  const folders = board.rows.map((row) => row.identifier.replace(/\./g, '_'));
  for (let i = 0; i < folders.length; i++) {
    const a = folders[i];
    const b = folders[(i + 1) % folders.length];
    for (const text of [`./${a}  ./${b}`, `${P}/${a} ${P}/${b}`, `${W}\\${a} ${W}\\${b}`, `'/My Docs/${a}' '/My Docs/${b}'`]) {
      const r = parsePastedList(text, lookup);
      assert.equal(r.results.length, 2, text);
      assert.ok(r.results.every((x) => x.match || x.how === 'ambiguous'), text);
    }
  }
});

test('a folder on a several-path line that matches nothing is listed under "could not match"', () => {
  const r = pasteSummary('./hand_copied_thing ./org_example_ipc-plain');
  assert.deepEqual(matchedIds(r.results), ['org.example.ipc-plain']);
  assert.deepEqual(r.results.filter((x) => !x.match).map((x) => x.input), ['./hand_copied_thing']);
  assert.equal(r.summary.counts.unmatched, 1);
  assert.match(r.summary.headline, /We could not match 1 entry you gave to a plugin/);
  const text = userReportText(r.items, r.summary, '2026-11-29');
  assert.match(text, /Could not match, not counted above \(1\); check these:\n\[Check\] \.\/hand_copied_thing: /);
  // Words next to a path are never matched by plugin name; they are listed instead.
  const label = pasteSummary(`Via Tool ${P}/org_example_absent`);
  assert.deepEqual(matchedIds(label.results), ['org.example.absent']);
  assert.equal(label.summary.counts.unmatched, 1);
  const named = pasteSummary(`Fab Type V2 ./org_example_absent`);
  assert.deepEqual(matchedIds(named.results), ['org.example.absent'], 'a plugin name beside a path is not matched by name');
  // One path with spaces in it stays one entry, and "a / b" is not a path.
  const single = parsePastedList(`${W}\\org_example_absent\\`, lookup);
  assert.deepEqual(single.results.map((x) => [x.match?.row.identifier, x.how]), [['org.example.absent', 'folder']]);
  assert.deepEqual(parsePastedList('Via Tool / Fab Type V2', lookup).results.map((x) => x.how), ['unrecognized']);
  // Review: a ./ path followed by a relative path without ./ hid the first folder inside the
  // matched row's input. A word that ends in a folder-shaped name is now checked on its own.
  const mixed = parsePastedList('./my_plugin plugins/org_example_absent', lookup);
  assert.deepEqual(mixed.results.map((x) => [x.input, x.match?.row.identifier]), [['./my_plugin', undefined], ['plugins/org_example_absent', 'org.example.absent']]);
  // The quoted form from the review: two quoted paths, the first one with a space in it.
  const quoted = parsePastedList(`"/Volumes/My Disk/kicad/plugins/unknown_thing" 'plugins/org_example_absent'`, lookup);
  assert.deepEqual(quoted.results.map((x) => [x.input, x.match?.row.identifier]), [['"/Volumes/My Disk/kicad/plugins/unknown_thing"', undefined], ["'plugins/org_example_absent'", 'org.example.absent']]);
  // A markdown table cell with a path still finds the folder.
  const md = parsePastedList(`| Absent | ${P}/org_example_absent |`, lookup);
  assert.deepEqual(matchedIds(md.results), ['org.example.absent']);
});

test('a listing-looking line holding a plugin folder path is never skipped', () => {
  // Review: "label: absolute path" and "words then C:\ path" rules skipped data rows.
  const lines = [
    `Absent C:\\Users\\someone\\Documents\\KiCad\\9.0\\3rdparty\\plugins\\org_example_absent`,
    `IPC Plain: ${P}/org_example_ipc-plain`,
    `Directory: C:\\Users\\someone\\Documents\\KiCad\\9.0\\3rdparty\\plugins`,
    ` Directory of C:\\Users\\someone\\Documents\\KiCad\\9.0\\3rdparty\\plugins`,
  ];
  const r = parsePastedList(lines.join('\n'), lookup);
  assert.deepEqual(matchedIds(r.results), ['org.example.absent', 'org.example.ipc-plain']);
  assert.deepEqual(r.results.filter((x) => !x.match).map((x) => x.input), ['Absent', 'IPC Plain:'], 'the label words are listed, not dropped');
  assert.equal(r.skipped.length, 2, 'the folder headers are still skipped');
  // PowerShell `Get-ChildItem | Select-Object Name, FullName`: one plugin per row.
  const sel = [
    'Name                       FullName',
    '----                       --------',
    'org_example_absent         C:\\Users\\someone\\Documents\\KiCad\\9.0\\3rdparty\\plugins\\org_example_absent',
    'org_example_swig-declared  C:\\Users\\someone\\Documents\\KiCad\\9.0\\3rdparty\\plugins\\org_example_swig-declared',
  ].join('\r\n');
  const s = pasteSummary(sel);
  assert.deepEqual([...new Set(matchedIds(s.results))], ['org.example.absent', 'org.example.swig-declared']);
  assert.ok(!/No plugins found/.test(s.summary.headline));
});

test('numbered names are not cmd footers; dir /w and Format-Wide [brackets] are read', () => {
  // Review: FOOTER_WORD_RE matched "map" inside "Heatmap", so the line was skipped.
  for (const line of ['2. PCB Heatmap 1.2', '2. Map Tool 1.2', '3 Filet Tool 2.0', '10 Layer Map 2']) {
    assert.equal(listingLine(line), null, line);
    const r = pasteSummary(line);
    assert.equal(r.skipped.length, 0, line);
    assert.equal(r.summary.counts.unmatched, 1, line);
  }
  const dirW = [
    ' Volume in drive C has no label.',
    ' Volume Serial Number is 1234-ABCD',
    '',
    ' Directory of C:\\Users\\someone\\Documents\\KiCad\\9.0\\3rdparty\\plugins',
    '',
    '[.]                          [..]',
    '[org_example_absent]         [org_example_ipc-plain]',
    '[hand_copied_thing]',
    '               0 File(s)              0 bytes',
    '               5 Dir(s)  12,345,678,901 bytes free',
  ].join('\r\n');
  const d = pasteSummary(dirW);
  assert.deepEqual(matchedIds(d.results), ['org.example.absent', 'org.example.ipc-plain']);
  assert.deepEqual(d.results.filter((x) => !x.match).map((x) => x.input), ['[hand_copied_thing]']);
  assert.equal(d.skipped.length, 6);
  const fw = pasteSummary('    Directory: C:\\Users\\someone\\plugins\n\n[org_example_absent]    [org_example_swig-declared]');
  assert.deepEqual(matchedIds(fw.results), ['org.example.absent', 'org.example.swig-declared']);
  assert.equal(looksLikeJson('[org_example_absent]'), false, 'a bracketed folder name is a list, not JSON');
  assert.equal(looksLikeJson('[\n  {"packages": []}\n]'), true);
});

test('listing regexes run in linear time: long runs of spaces never freeze the page', () => {
  // Review repro: TREE_RE nested a quantifier over \s; 28 leading spaces took 0.8 to 10 s per
  // line, and KiCad writes installed_packages.json with 4-space indentation (24 and 28 spaces).
  for (const n of [24, 28, 40]) {
    const t0 = performance.now();
    assert.equal(listingLine(`${' '.repeat(n)}"kicad_version": "9.0",`), null);
    assert.ok(performance.now() - t0 < 500, `${n} spaces took ${performance.now() - t0} ms`); // the bug took 0.8 to 10 s
  }
  // Long lines of every shape the rules look at, each about 20,000 characters.
  const units = [' ', '\t', '│ ', '| ', 'a ', '1 ', '/', ' /', './', ' ./', 'C:\\', ' C:\\', '"', '\\\\', ' -> ', '[.] ', '11/29/2026 ', '0 File(s) '];
  const prefixes = ['', 'drwxr-xr-x ', 'd----- 11/29/2026 5:26 PM ', '├── ', '│   ', 'Directory of ', 'Directory: ', '0 ', '"packages": ['];
  let worst = 0;
  for (const pre of prefixes) {
    for (const u of units) {
      const line = `${pre}${u.repeat(Math.ceil(20000 / u.length))}x`;
      const t0 = performance.now();
      parsePastedList(line, lookup);
      findInstalledJson(line);
      worst = Math.max(worst, performance.now() - t0);
    }
  }
  // A load-tolerant bound (see buckets.test.mjs): the regressions this guards against took seconds.
  assert.ok(worst < 2000, `slowest 20,000-character line took ${worst.toFixed(0)} ms`);
});

test('installed_packages.json alone or in one code fence is read as the file; with any other text it is refused', () => {
  // Review repro (2026-11-30): the file with plugin names, paths or a version around it was read
  // as the file, and the text around it was only listed as "not checked" next to a calm
  // headline. Now any text outside the file (other than one code fence) refuses the whole paste.
  const file = JSON.stringify(
    { packages: [installedEntry('org.example.ipc-plain', [swigV('1.0')], '1.0'), installedEntry('org.example.absent', [swigV('1.2')], '1.2')] },
    null,
    4,
  );
  const fileOk = {
    plain: file,
    'code fence': '```json\n' + file + '\n```',
    'bare fence': '```\n' + file + '\n```',
    'fence with blank lines and CRLF': '```json\r\n\r\n' + file + '\r\n\r\n```\r\n',
    'closing fence right after the last brace': '```json\n' + file + '```',
    'four backticks': '````\n' + file + '\n````',
    'zero-width space first': `\u200b${file}`,
    'BOM first': `\uFEFF${file}`,
    'spaces around': `\n\n   ${file}   \n\n`,
  };
  for (const [name, text] of Object.entries(fileOk)) {
    const f = findInstalledJson(text);
    assert.equal(f.kind, 'json', name);
    assert.equal('ignored' in f, false, `${name}: no "text around it" path any more`);
    const p = parseInstalledPackages(f.text);
    assert.equal(p.ok, true, name);
    assert.deepEqual(p.plugins.map((x) => x.identifier), ['org.example.ipc-plain', 'org.example.absent'], name);
  }
  const mixed = {
    'leading line': `Here is my installed_packages.json:\n${file}`,
    'fence and words': 'My file:\n```json\n' + file + '\n```\nthanks',
    'identifier after': `${file}\ncom.github.yaqwsx.kikit`,
    'identifiers before': `com.github.yaqwsx.kikit\norg.openscopeproject.InteractiveHtmlBom\n${file}`,
    'path after a fence': '```json\n' + file + '\n```\n~/.local/share/kicad/10.0/3rdparty/plugins/com_github_yaqwsx_kikit',
    'version prose': `${file}\nVia Stitching is on 1.3.0 here`,
    'opening fence only': '```json\n' + file,
    'closing fence only': file + '\n```',
    'fence with a plugin name as its language': '```kikit\n' + file + '\n```',
    'two fences': '```\n```json\n' + file + '\n```\n```',
    'words inside the fence': '```json\nmy file:\n' + file + '\n```',
    'a single comma': `${file},`,
    'stray brace before': `oops { here\n${file}`,
    'stray brace and quote before': `he said "{ hi\n${file}`,
    'stray closing brace after': `${file}\n}`,
    'two copies of the file': `${file}\n${file}`,
  };
  for (const [name, text] of Object.entries(mixed)) {
    const f = findInstalledJson(text);
    assert.equal(f.kind, 'mixed', name);
    assert.equal(f.error, MIXED_INPUT_ERROR, name);
    assert.equal(f.text, undefined, `${name}: nothing to read`);
  }
  assert.equal(
    MIXED_INPUT_ERROR,
    'Your paste mixes installed_packages.json with other text. Paste either the whole file on its own (or drop the file), or a plain list of plugins \u2014 not both. Nothing was checked.',
  );
  // A partial copy (from "packages", or the entries alone) is refused, never read as a list.
  const fromPackages = file.slice(file.indexOf('"packages"'));
  const entriesOnly = file.slice(file.indexOf('{', file.indexOf('"packages"')), file.lastIndexOf(']'));
  for (const text of [fromPackages, `see:\n${entriesOnly}`, '"current_version": "1.0",\n"package": {']) {
    const f = findInstalledJson(text);
    assert.equal(f.kind, 'broken', text.slice(0, 40));
    assert.match(f.error, /not complete, valid JSON, so nothing was checked/);
  }
  // A plain list is still a list.
  for (const text of ['org.example.absent', 'org_example_absent\norg_example_ipc-plain', '[org_example_absent]', './org_example_absent ./org_example_ipc-plain']) {
    assert.equal(findInstalledJson(text).kind, 'list', text);
  }
});

test('finding the file inside a mixed paste stays fast on large and hostile input', () => {
  const file = JSON.stringify({ packages: [installedEntry('org.example.absent', [swigV('1.2')], '1.2')] });
  const hostile = [
    `${'{'.repeat(200000)}${file}`,
    `${file}${'}'.repeat(200000)}`,
    `${'{"packages": ['.repeat(20000)}${file}`,
    `${'{"packages": []} '.repeat(20000)}x`,
    `x ${'{"packages":'.repeat(50000)}`,
    `${'"'.repeat(100000)}{${file}`,
  ];
  let worst = 0;
  for (const text of hostile) {
    const t0 = performance.now();
    const f = findInstalledJson(text);
    worst = Math.max(worst, performance.now() - t0);
    assert.notEqual(f.kind, 'json', text.slice(0, 30));
  }
  // A load-tolerant bound (see buckets.test.mjs).
  assert.ok(worst < 2000, `slowest hostile paste took ${worst.toFixed(0)} ms`);
});

test('folder-only entries outside the total are named in the summary; the hand-copied caveat names the folder', () => {
  const items = [
    { category: 'no-ipc', name: 'A', identifier: 'a', reason: 'r', notes: [] },
    { category: 'check', name: 'h', identifier: 'h', input: 'h', reason: 'r', notes: [], status: 'unreadable', folderOnly: true },
  ];
  const s = summarizeUser(items, '2026-11-29');
  assert.ok(s.lines.some((l) => /^1 entry we could not match is a folder KiCad found in 3rdparty\/plugins without metadata, usually copied there by hand\. It needs a manual check/.test(l)), s.lines.join('\n'));
  const only = summarizeUser([items[1], { ...items[1], identifier: 'h2' }], '2026-11-29');
  assert.ok(only.lines.some((l) => /^2 entries we could not match are folders KiCad found in 3rdparty\/plugins/.test(l)));
  const caveat = s.lines.find((l) => /copied by hand/.test(l) && /scripting/.test(l));
  assert.match(caveat, /scripting\/plugins folder \(beside 3rdparty in your KiCad user folder\) are not in installed_packages\.json/);
  assert.match(caveat, /Folders copied by hand into 3rdparty\/plugins do appear in installed_packages\.json/);
});

test('KiCad version folders are read from pasted paths and listing headers, not from prose', () => {
  const cases = [
    ['~/.local/share/kicad/9.0/3rdparty/plugins/com_github_jOaSbA_via-stitching', ['9.0']],
    ['C:\\Users\\Jo Smith\\Documents\\KiCad\\9.0\\3rdparty\\plugins\\com_x', ['9.0']],
    ['    Directory: C:\\Users\\jo\\Documents\\KiCad\\9.0\\3rdparty\\plugins', ['9.0']],
    [' Directory of C:\\Users\\jo\\Documents\\KiCad\\10.0\\3rdparty\\plugins', ['10.0']],
    [' C:\\Users\\jo\\Documents\\KiCad\\9.0\\3rdparty\\plugins のディレクトリ', ['9.0']],
    ['~/.var/app/org.kicad.KiCad/data/kicad/10.99/3rdparty/plugins', ['10.99']],
    ['~/Documents/KiCad/9.0/3rdparty/plugins', ['9.0']],
    ['%APPDATA%\\kicad\\9.0\\installed_packages.json', ['9.0']],
    ["'/My Disk/KiCad/9.0/3rdparty/plugins/com_x'", ['9.0']],
    ['C:\\Users\\jo\\Documents\\KiCad\\9.0', ['9.0']],
    ['9.0/3rdparty/plugins/com_x', ['9.0']],
    ['~/kicad/09.00/3rdparty', ['9.0']],
    ['~/.local/share/kicad/9.0/3rdparty/plugins/a ~/.local/share/kicad/10.0/3rdparty/plugins/b', ['9.0', '10.0']],
    // Not a KiCad version folder.
    ['~/backup/2.4/com_x', []],
    ['~/backup/2.4.1/com_x', []],
    ['I run KiCad 9.0', []],
    ['app.freerouting.kicad-plugin 9.0', []],
    ['9.0', []],
    ['C:\\old\\9.0\\plugins\\com_x', []],
    ['~/kicad/1.0/3rdparty/plugins', []],
    ['~/kicad/0.0/3rdparty/plugins', []],
    ['', []],
  ];
  for (const [text, want] of cases) assert.deepEqual(kicadVersionFolders(text), want, text);
  // Linear in the line length.
  const t = performance.now();
  kicadVersionFolders(`${'kicad/9.0/'.repeat(20000)}x`);
  kicadVersionFolders('/'.repeat(100000));
  assert.ok(performance.now() - t < 2000);
});
