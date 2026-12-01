// The user headline and the Copy-as-text summary account for every row.
//
// Review repro (third review): rows marked Check were left out of the headline, so a list in
// which every row was Check read "0 of your 3 plugins have no IPC build in the index as of
// ...". The headline is now built from one bucket count (countUserBuckets) and names every
// bucket with rows in it. These tests walk every board status in STATUS, every way a user
// row can be made from it (pasted or from the file, every system and KiCad version, every
// installed runtime) and every user category, and check that no list ever reads as all-clear.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  STATUS,
  USER_CATEGORY,
  buildBoard,
  countUserBuckets,
  summarizeUser,
  userBucket,
  userHeadline,
  userReportText,
  userVerdict,
  pastedLineLeftover,
  applyPastedLeftover,
} from '../js/core.mjs';

const index = JSON.parse(readFileSync(new URL('./fixtures/packages-v1.fixture.json', import.meta.url), 'utf8'));
const { rows } = buildBoard(index);
const AS_OF = '2026-11-29';

// "0 of your N plugins have no IPC build ..." with nothing else named: the all-clear shape.
const ALL_CLEAR_RE = /^(?:Of your 1 plugin, 0 have|0 of your \d+ plugins have) no IPC build in the index as of [^,;]*; index status is what authors declared, not a test\.$/;

const OFFICIAL = { repository_name: 'KiCad official repository', repository_id: '46f88614eade3439' };
const swigInstalled = { version: '0.1', runtime: null, kicad_version: '6.0', kicad_version_max: null, status: 'stable' };
function fileEntry(row, installed_runtime) {
  const ipcV = row?.ipc_version && row.ipc_version.runtime === 'ipc' ? row.ipc_version : { version: '1.0', runtime: 'ipc', kicad_version: '9.0', kicad_version_max: null, status: 'stable' };
  const installed_version = installed_runtime === 'ipc' ? ipcV : installed_runtime === 'unknown' ? null : swigInstalled;
  return { identifier: row?.identifier ?? 'com.example.elsewhere', name: 'x', type: 'plugin', current_version: installed_version?.version ?? '9.9', ...OFFICIAL, pinned: false, installed_runtime, installed_version, notes: [], folder_only: false, duplicates: 0 };
}

/** Every user row the page can make from one board row (or from no row: not in the index). */
function variants(row) {
  const out = [];
  for (const os of [null, 'linux', 'macos', 'windows']) {
    for (const kicad of [null, '8.0', '9.0', '10.0', '10.99']) {
      if (row) for (const how of ['identifier', 'case', 'name']) out.push({ label: `paste ${how} os=${os} kicad=${kicad}`, args: { entry: null, row, source: 'paste', how, os, kicad } });
      for (const rt of ['ipc', 'swig-declared', 'swig-assumed', 'swig-unrecognized', 'unknown']) {
        out.push({ label: `file ${rt} os=${os} kicad=${kicad}`, args: { entry: fileEntry(row, rt), row, source: 'file', how: 'identifier', os, kicad } });
      }
    }
  }
  return out;
}

function item(row, args) {
  return { identifier: row?.identifier ?? 'com.example.elsewhere', name: row?.name ?? 'Elsewhere', ...userVerdict(args), alternatives: [] };
}

/** The checks every summary must pass, whatever is in it. */
function assertAccountsForEveryRow(items, label, skipped = []) {
  const s = summarizeUser(items, AS_OF, { skipped });
  const c = s.counts;
  // The categories add up to the total, and every item is in exactly one bucket.
  assert.equal(Object.keys(USER_CATEGORY).reduce((a, k) => a + c[k], 0), c.total, label);
  assert.equal(c.total + c.unmatched, items.length, label);
  assert.doesNotMatch(s.headline, ALL_CLEAR_RE, `${label}: ${s.headline}`);
  // Every bucket with rows (or skipped lines) in it is named in the headline with its count.
  for (const k of Object.keys(USER_CATEGORY)) {
    if (!c[k]) continue;
    if (k !== 'no-ipc') assert.ok(s.headline.includes(USER_CATEGORY[k].headline(c[k], c)), `${label}: ${k} missing from "${s.headline}"`);
    assert.ok(s.parts.some((p) => p.bucket === k && p.n === c[k]), `${label}: ${k} not in parts`);
  }
  if (c.total) assert.match(s.headline, new RegExp(`^(?:Of your 1 plugin, ${c['no-ipc']} (?:has|have)|${c['no-ipc']} of your ${c.total} plugins (?:has|have)) no IPC build`), label);
  if (c.unmatched) assert.match(s.headline, new RegExp(`${c.unmatched} (?:entry|entries) you gave`), label);
  if (c.skipped) assert.match(s.headline, new RegExp(`${c.skipped} pasted lines? (?:was|were) skipped`), label);
  // Copy as text carries the same headline, right under its title line.
  const report = userReportText(items, s, AS_OF, { skipped });
  assert.equal(report.split('\n')[1], s.headline, label);
  // At-risk rows are never described as fine.
  assert.doesNotMatch([s.headline, ...s.lines].join(' '), /\b(ready|safe|all good|no problems|guaranteed)\b/i, label);
  return s;
}

test('every board status in STATUS has a fixture row, so the walk below covers it', () => {
  for (const status of Object.keys(STATUS)) assert.ok(rows.some((r) => r.status === status), status);
});

test('a list made only of one board status never reads as all-clear (every system, KiCad version, runtime)', () => {
  let n = 0;
  for (const status of [...Object.keys(STATUS), 'not-in-index']) {
    const ofStatus = status === 'not-in-index' ? [null] : rows.filter((r) => r.status === status);
    for (const row of ofStatus) {
      for (const { label, args } of variants(row)) {
        const one = item(row, args);
        assertAccountsForEveryRow([one], `${status} ${row?.identifier} ${label}`);
        // Three plugins of the same status, the same way.
        const three = [0, 1, 2].map((i) => ({ ...item(row, args), identifier: `${one.identifier}.${i}` }));
        assertAccountsForEveryRow(three, `${status} x3 ${row?.identifier} ${label}`);
        n += 1;
      }
    }
    // Every row of this status together, pasted with no system chosen and from a SWIG install.
    if (status !== 'not-in-index') {
      assertAccountsForEveryRow(ofStatus.map((row) => item(row, { entry: null, row, source: 'paste' })), `${status} all pasted`);
      assertAccountsForEveryRow(ofStatus.map((row) => item(row, { entry: fileEntry(row, 'swig-assumed'), row, source: 'file', kicad: '10.0' })), `${status} all SWIG installs`);
    }
  }
  assert.ok(n > 1000, `walked ${n} cases`);
});

test('a list made only of one user category, or of a category added later, names it in the headline', () => {
  for (const k of [...Object.keys(USER_CATEGORY), 'some-future-category', 'constructor']) {
    for (const count of [1, 2]) {
      const items = Array.from({ length: count }, (_, i) => ({ identifier: `a${i}`, name: `A${i}`, category: k, reason: 'r', notes: [] }));
      const s = assertAccountsForEveryRow(items, `${k} x${count}`);
      // A category with no entry in USER_CATEGORY is counted as a check, never dropped.
      const bucket = Object.prototype.hasOwnProperty.call(USER_CATEGORY, k) ? k : 'check';
      assert.equal(userBucket(items[0]), bucket);
      assert.equal(s.counts[bucket], count, k);
      if (bucket === 'no-ipc') assert.match(s.headline, new RegExp(`^(?:Of your 1 plugin, 1 has|2 of your 2 plugins have) no IPC build`));
    }
  }
});

test('review repro: a list of only Check rows names them; mixed lists name every bucket in order', () => {
  const checks = ['a', 'b', 'c'].map((id) => ({ identifier: id, name: id, category: 'check', reason: 'r', notes: [] }));
  assert.equal(
    summarizeUser(checks, AS_OF).headline,
    '0 of your 3 plugins have no IPC build in the index as of 2026-11-29, and 3 need a check; index status is what authors declared, not a test.',
  );
  assert.equal(
    summarizeUser(checks.slice(0, 1), AS_OF).headline,
    'Of your 1 plugin, 0 have no IPC build in the index as of 2026-11-29, and 1 needs a check; index status is what authors declared, not a test.',
  );
  // 'confirm': a Check whose plugin has an IPC build in the index but whose installed version is
  // not known (a pasted plugin). It is counted under Check, and the headline says why.
  const mixed = ['no-ipc', 'update', 'update', 'check', 'confirm', 'ipc-declared'].map((category, i) => ({ identifier: `p${i}`, name: `P${i}`, ...(category === 'confirm' ? { category: 'check', ipcConfirm: true } : { category }), reason: 'r', notes: [] }));
  mixed.push({ identifier: '', name: 'zz', input: 'zz', category: 'check', status: 'unrecognized', reason: 'r', notes: [] });
  const s = summarizeUser(mixed, AS_OF, { skipped: [{ line: 'total 8', why: 'listing' }] });
  assert.equal(
    s.headline,
    '1 of your 6 plugins has no IPC build in the index as of 2026-11-29, 2 need an update because the version you have installed is SWIG, 2 need a check (1 of them has an IPC build in the index, but we cannot see which version you have installed, so check it), and 1 declares runtime "ipc" in both the index and your installed version; index status is what authors declared, not a test. We could not match 1 entry you gave to a plugin. It is not counted here and is listed separately, so check it. 1 pasted line was skipped as a listing header or a tree entry and is not counted; it is listed below the results, so check it.',
  );
  assert.deepEqual(s.parts.map((p) => [p.bucket, p.n]), [['no-ipc', 1], ['update', 2], ['check', 2], ['ipc-declared', 1], ['unmatched', 1], ['skipped', 1]]);
  // There is no "IPC build in index" bucket for a user row any more; an old category name falls back to Check.
  assert.equal(Object.keys(USER_CATEGORY).includes('ipc-in-index'), false);
  assert.equal(countUserBuckets([{ identifier: 'q', name: 'q', category: 'ipc-in-index', reason: 'r', notes: [] }]).check, 1);
});

test('skipped lines are named in the headline in every branch, including when nothing matched', () => {
  const skipped = [{ line: 'total 8', why: 'listing' }, { line: '----', why: 'listing' }];
  assert.match(summarizeUser([], AS_OF, { skipped }).headline, /^No plugins found in what you gave, so nothing was checked\. 2 pasted lines were skipped/);
  const none = summarizeUser([{ identifier: '', name: 'x', input: 'x', category: 'check', status: 'unrecognized', reason: 'r', notes: [] }], AS_OF, { skipped });
  assert.match(none.headline, /^None of the 1 entry you gave matched a plugin in the official index, so nothing was checked\. 2 pasted lines were skipped/);
  assertAccountsForEveryRow([{ identifier: 'a', name: 'a', category: 'ipc-declared', reason: 'r', notes: [] }], 'ipc-declared + skipped', skipped);
});

test('countUserBuckets and userHeadline agree with summarizeUser', () => {
  const items = ['check', 'no-ipc', 'odd'].map((category, i) => ({ identifier: `x${i}`, name: 'x', category, reason: 'r', notes: [] }));
  const c = countUserBuckets(items, 3);
  assert.deepEqual({ ...c }, { total: 3, unmatched: 0, skipped: 3, 'no-ipc': 1, update: 0, check: 2, 'ipc-declared': 0, 'update-inferred': 0, 'update-inferred-path': 0, 'check-ipc-confirm': 0, 'ipc-declared-unlisted': 0 });
  assert.equal(userHeadline(c, AS_OF).headline, summarizeUser(items, AS_OF, { skipped: 3 }).headline);
});

test('pasted-line leftover: structural, linear on a long line, and never the matched text itself', () => {
  const ids = ['org.example.ipc-plain', 'org_example_ipc-plain'];
  // Whatever is left counts, whatever it says (review repros (a) to (d)).
  for (const [line, left] of [
    ['org.example.ipc-plain version 2.4.1.', 'version 2.4.1.'],
    ['I have org.example.ipc-plain 2.4.1.', 'I have 2.4.1.'],
    ['org.example.ipc-plain v.2.4.1', 'v.2.4.1'],
    ['org.example.ipc-plain 2.4.1rc1', '2.4.1rc1'],
    ['org.example.ipc-plain 2.4.1b', '2.4.1b'],
    ['org.example.ipc-plain (legacy)', '(legacy)'],
    ['org.example.ipc-plain (old version)', '(old version)'],
    ['org.example.ipc-plain (not updated)', '(not updated)'],
    ['org.example.ipc-plain (S W I G)', '(S W I G)'],
    ['org.example.ipc-plain ✗', '✗'],
    ['org.example.ipc-plain 2.0', '2.0'],
    ['org.example.ipc-plain (KiCad 9.0)', '(KiCad 9.0)'],
    // A list number cannot be told apart from a version, so it is leftover text too.
    ['1. org.example.ipc-plain', '1.'],
    ['74. / org.example.ipc-plain', '74. /'],
    // Another path on the line is text we did not read for this row.
    ['~/.local/share/kicad/9.0/3rdparty/plugins/org_example_ipc-plain C:\\KiCad\\10.0\\plugins\\my_copy', 'C:\\KiCad\\10.0\\plugins\\my_copy'],
  ]) {
    const input = line.includes('/') ? '~/.local/share/kicad/9.0/3rdparty/plugins/org_example_ipc-plain' : 'org.example.ipc-plain';
    assert.equal(pastedLineLeftover(line, [input], ids), left, line);
  }
  // Folders above the plugin folder count as read only when they end in KiCad's
  // 3rdparty/plugins (or are just plugins/); any other path is text we did not read.
  for (const [input, left] of [
    ['C:\\old-swig\\plugins\\org_example_ipc-plain', 'C:\\old-swig\\plugins\\'],
    ['~/.local/share/kicad/9.0/scripting/plugins/org_example_ipc-plain', '~/.local/share/kicad/9.0/scripting/plugins/'],
    ['~/backup/2.4.1/org_example_ipc-plain', '~/backup/2.4.1/'],
    ['~/backup/2.4/org_example_ipc-plain', '~/backup/2.4/'],
    ['C:\\swig\\org_example_ipc-plain', 'C:\\swig\\'],
    ['74. / org_example_ipc-plain', '74. /'],
    ['~/.local/share/kicad/9.0/3rdparty/plugins/org_example_ipc-plain', ''],
    ['C:\\Users\\Jo Smith\\Documents\\KiCad\\9.0\\3rdparty\\plugins\\org_example_ipc-plain', ''],
    ['plugins/org_example_ipc-plain/', ''],
    ["'/My Disk/KiCad/9.0/3rdparty/plugins/org_example_ipc-plain'", ''],
    ["'/My Disk/plugins/org_example_ipc-plain'", "'/My Disk/plugins/ '"],
    ['./org_example_ipc-plain', ''],
  ]) {
    assert.equal(pastedLineLeftover(input, [input], ids), left, input);
  }
  // Nothing but the match, list marks, quotes, brackets, table bars and listing columns: nothing left.
  for (const [line, inputs] of [
    ['org.example.ipc-plain', ['org.example.ipc-plain']],
    ['- org.example.ipc-plain', ['org.example.ipc-plain']],
    ['| `org.example.ipc-plain` |', ['`org.example.ipc-plain`']],
    ['"org_example_ipc-plain",', ['"org_example_ipc-plain"']],
    ['[org_example_ipc-plain]    [org_example_absent]', ['[org_example_ipc-plain]', '[org_example_absent]']],
    ['29.11.2026  17:26    <DIR>          org_example_ipc-plain', ['org_example_ipc-plain']],
    ['d-----        11/29/2026   5:26 PM                org_example_ipc-plain', ['org_example_ipc-plain']],
    ['drwxr-xr-x@  9 jo  staff   288 Nov 29 10:00 org_example_ipc-plain', ['org_example_ipc-plain']],
    ['├── org_example_ipc-plain', ['org_example_ipc-plain']],
    ['./org_example_absent  ./org_example_ipc-plain', ['./org_example_absent', './org_example_ipc-plain']],
    // Select-Object Name, FullName: the name column is the folder name, cut with the names.
    ['org_example_ipc-plain   C:\\x\\3rdparty\\plugins\\org_example_ipc-plain', ['C:\\x\\3rdparty\\plugins\\org_example_ipc-plain']],
  ]) {
    assert.equal(pastedLineLeftover(line, inputs, [...ids, 'org.example.absent', 'org_example_absent']), '', line);
  }
  // A listing line's symlink target or junction target is not a recognised column.
  assert.equal(pastedLineLeftover('lrwxr-xr-x  1 jo  staff  40 Nov 29 10:00 org_example_ipc-plain -> /dev/src/x', ['org_example_ipc-plain'], ids), '-> /dev/src/x');
  assert.equal(pastedLineLeftover('11/29/2026  10:00 AM    <JUNCTION>     org_example_ipc-plain [D:\\elsewhere\\x]', ['org_example_ipc-plain'], ids), '[D:\\elsewhere\\x]');
  // Linear time on long lines.
  for (const long of ['a'.repeat(50000), `${'1.'.repeat(25000)}`, `org.example.ipc-plain${' '.repeat(50000)}x`, 'org.example.ipc-plain '.repeat(2500), `org.example.ipc-plain ${Array.from({ length: 6000 }, (_, i) => `1.${i}`).join(' ')} swig`]) {
    const t = performance.now();
    pastedLineLeftover(long, ['org.example.ipc-plain'], ids);
    assert.ok(performance.now() - t < 2000, long.slice(0, 20));
  }
  // Applying it: only "Check: IPC build in index, confirm your installed version" and IPC declared
  // change (to a plain Check); the reason and a quoting note say why.
  const mk = (category, ipcConfirm = false) => ({ category, ipcConfirm, reason: 'r', notes: [], qualifier: 'testing only', ipcBuild: '2.0' });
  const it = applyPastedLeftover(mk('check', true), 'version 2.4.1.', 3);
  assert.equal(it.category, 'check');
  assert.equal(it.ipcConfirm, false);
  assert.equal(it.qualifier, null);
  assert.match(it.reason, /^An IPC build \(2\.0\) is in the index, but the line you pasted also holds text we did not read/);
  assert.deepEqual(it.notes, ['Line 3 also holds text we did not read ("version 2.4.1."), so we cannot tell which version you have installed. Check which version you have installed.']);
  assert.equal(applyPastedLeftover(mk('ipc-declared'), 'x').category, 'check');
  for (const k of ['no-ipc', 'update', 'check']) assert.equal(applyPastedLeftover(mk(k), 'x').category, k);
  assert.equal(applyPastedLeftover(mk('check', true), '').ipcConfirm, true);
  assert.match(applyPastedLeftover(mk('check'), 'y'.repeat(200)).notes[0], /\("y{80}…"\)/);
});

test('wording follows the evidence: inferred SWIG in paste mode, IPC declared outside the index', () => {
  const upd = (inferredSwig) => ({ identifier: `u${Math.random()}`, name: 'u', category: 'update', inferredSwig, reason: 'r', notes: [] });
  const pasted = summarizeUser([upd(true)], AS_OF, { kicad: '9.0' });
  assert.match(pasted.headline, /1 needs an update because the version you have installed is likely SWIG, inferred from the KiCad version you chose;/);
  assert.doesNotMatch([pasted.headline, ...pasted.lines].join(' '), /the version you have installed is SWIG\b/);
  assert.match(pasted.lines.join(' '), /We inferred this from the KiCad version you chose; we cannot see which version you have installed/);
  const file = summarizeUser([upd(false)], AS_OF);
  assert.match(file.headline, /1 needs an update because the version you have installed is SWIG;/);
  const mixed = summarizeUser([upd(false), upd(true)], AS_OF);
  assert.match(mixed.headline, /2 need an update because the version you have installed is SWIG \(for 1 of them, likely SWIG, inferred from the KiCad version you chose\)/);
  // IPC declared for a plugin that is not in the index never says "in both the index and ...".
  const decl = (status) => ({ identifier: `d${Math.random()}`, name: 'd', category: 'ipc-declared', status, reason: 'r', notes: [] });
  const own = summarizeUser([decl('not-in-index')], AS_OF);
  assert.doesNotMatch([own.headline, ...own.lines].join(' '), /both the index/);
  assert.match(own.headline, /1 declares runtime "ipc" in your installed version's own metadata \(not in the official index\)/);
  assert.match(own.lines.join(' '), /1 is not in the official index; its installed copy declares runtime "ipc" in its own metadata/);
  const both = summarizeUser([decl('ipc'), decl('not-in-index')], AS_OF);
  assert.match(both.headline, /2 declare runtime "ipc" in your installed version \(1 of them only in its own metadata, not in the official index\)/);
  assert.match(both.lines.join(' '), /1 declares runtime "ipc" in both the index and your installed version\./);
  // From a real file entry: the verdict carries the qualifier shown next to the chip.
  const v = userVerdict({ entry: fileEntry(null, 'ipc'), row: null, source: 'file', kicad: '10.0' });
  assert.equal(v.category, 'ipc-declared');
  assert.equal(v.qualifier, 'not in the official index');
});
