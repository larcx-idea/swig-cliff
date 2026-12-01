// Every pasted line with anything but spaces, commas and semicolons on it ends in exactly one of three places: a row tied to a plugin, the
// "Lines we could not match" list, or the "skipped" list of listing noise. A line may only be
// skipped when it has an exact listing shape, holds no plugin identifier or folder name, and
// every path on it ends in a container folder (plugins, 3rdparty, scripting, a KiCad version).
// These tests pin the fifth review's repros and fuzz many listing formats with a fixed seed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import {
  buildBoard,
  buildLookup,
  parsePastedList,
  listingLine,
  summarizeUser,
  userReportText,
  userVerdict,
  skippedNeedsLook,
  isContainerFolder,
  looksLikeJson,
  folderKey,
  cleanText,
  SKIP_TEXT,
} from '../js/core.mjs';

const fx = (name) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const board = buildBoard(JSON.parse(fx('packages-v1.fixture.json')));
const lookup = buildLookup(board.rows, board.other);
const FOLDERS = board.rows.map((r) => folderKey(r.identifier));

/**
 * Parse a paste and check the three-bucket rule: every non-empty line is either in `skipped`
 * (exactly once, and then nowhere else) or gives at least one result.
 */
function parse(text) {
  const out = parsePastedList(text, lookup);
  const lines = text.split(/\r\n|\r|\n/);
  const skippedNs = out.skipped.map((x) => x.n);
  assert.equal(new Set(skippedNs).size, skippedNs.length, 'a line is skipped at most once');
  const resultNs = new Set(out.results.map((r) => r.n));
  lines.forEach((line, k) => {
    const n = k + 1;
    // Lines with only spaces, commas, semicolons or invisible characters have nothing to check.
    if (!line.replace(/[\s,;\u00AD\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u2064\u2066-\u2069\uFEFF]/g, '')) return;
    const inSkipped = skippedNs.includes(n);
    assert.ok(inSkipped !== resultNs.has(n), `line ${n} must be in exactly one bucket: ${JSON.stringify(line)}`);
  });
  return out;
}
const matchedIds = (results) => results.filter((r) => r.match).map((r) => r.match.row.identifier);
const unmatchedInputs = (results) => results.filter((r) => !r.match).map((r) => r.input);

function summaryOf(text) {
  const { results, skipped } = parse(text);
  const items = results
    .filter((r) => !(r.match && r.match.kind === 'other'))
    .map((r) =>
      r.match
        ? { identifier: r.match.row.identifier, name: r.match.row.name, input: r.input, ...userVerdict({ entry: null, row: r.match.row, how: r.how }) }
        : { identifier: '', name: r.input, input: r.input, category: 'check', reason: 'Not recognised.', notes: [], status: 'unrecognized' },
    );
  const seen = new Set();
  const deduped = items.filter((it) => !it.identifier || (!seen.has(it.identifier) && seen.add(it.identifier)));
  return { results, skipped, items: deduped, summary: summarizeUser(deduped, '2026-11-29', { skipped }) };
}

const W9 = 'C:\\Users\\jo\\Documents\\KiCad\\9.0\\3rdparty\\plugins';

// ---------------------------------------------------------------- fifth review repros

test('review repro (a): Select-Object Name, FullName with a hand-copied folder lists that folder', () => {
  const sel = [
    'Name                          FullName',
    '----                          --------',
    `org_example_ipc-plain         ${W9}\\org_example_ipc-plain`,
    `my_hand_copied_swig_plugin    ${W9}\\my_hand_copied_swig_plugin`,
  ].join('\r\n');
  const r = summaryOf(sel);
  assert.deepEqual(matchedIds(r.results), ['org.example.ipc-plain']);
  assert.deepEqual(unmatchedInputs(r.results), [`${W9}\\my_hand_copied_swig_plugin`], 'one entry per row, never the header');
  assert.deepEqual(r.skipped.map((x) => x.line), ['Name                          FullName', '----                          --------']);
  assert.equal(r.summary.counts.total, 1);
  assert.equal(r.summary.counts.unmatched, 1);
  assert.match(r.summary.headline, /We could not match 1 entry you gave to a plugin/);
  assert.ok(r.summary.lines.includes('2 lines were skipped as listing headers, footers or column rows, or as files or folders inside another folder in tree output. They are not counted; the page lists them under the results, so check them if one of them holds a plugin.'));
  // Every row of 300 generated Select-Object listings lands as a row or an entry to check.
  for (let k = 0; k < 300; k++) {
    const unknown = `hand_copied_${k}_x`;
    const known = FOLDERS[k % FOLDERS.length];
    const t = ['Name        FullName', '----        --------', `${known}  ${W9}\\${known}`, `${unknown}  ${W9}\\${unknown}`].join('\n');
    const p = parse(t);
    assert.ok(p.results.some((x) => !x.match && x.input.includes(unknown)), t);
    assert.ok(!p.skipped.some((x) => x.line.includes(unknown)), t);
  }
});

test('review repro (b): an exact plugin folder before a C:\\ path is never skipped', () => {
  for (const line of [
    `org_example_absent ${W9}\\my_plugin`,
    `org_example_absent, ${W9}\\my_plugin`,
    'org_example_absent C:/Users/jo/Documents/KiCad/9.0/3rdparty/plugins/my_plugin',
    `org.example.absent ${W9}\\my_plugin`,
  ]) {
    const r = summaryOf(`org_example_ipc-plain\n${line}`);
    assert.equal(r.skipped.length, 0, line);
    assert.deepEqual(matchedIds(r.results), ['org.example.ipc-plain', 'org.example.absent'], line);
    assert.equal(unmatchedInputs(r.results).length, 1, line);
    assert.match(unmatchedInputs(r.results)[0], /my_plugin$/, line);
    assert.match(r.summary.headline, /^1 of your 2 plugins has no IPC build/, line);
    assert.match(r.summary.headline, /We could not match 1 entry/, line);
  }
});

test('review repro (c): a label or prose before a path goes to "could not match", never skipped', () => {
  const c1 = summaryOf('org_example_ipc-plain\nMy Helper: ~/Documents/KiCad/9.0/3rdparty/plugins/com_example_helper');
  assert.equal(c1.skipped.length, 0);
  assert.deepEqual(unmatchedInputs(c1.results), ['My Helper:', '~/Documents/KiCad/9.0/3rdparty/plugins/com_example_helper']);
  assert.match(c1.summary.headline, /We could not match 2 entries/);
  const c2 = summaryOf(`org_example_ipc-plain\nI also have KiKit and InteractiveHtmlBom copied into ${W9}`);
  assert.equal(c2.skipped.length, 0);
  assert.deepEqual(unmatchedInputs(c2.results), ['I also have KiKit and InteractiveHtmlBom copied into', W9]);
  assert.match(c2.summary.headline, /We could not match 2 entries/);
  // The old rules skipped any "label: absolute path" line and any "words C:\path" line.
  for (const line of [
    'Freerouting: /home/jo/.local/share/kicad/9.0/3rdparty/plugins/app_x',
    'KiKit: C:\\Users\\jo\\Documents\\KiCad\\9.0\\3rdparty\\plugins',
    'Notes \\\\server\\share\\kicad\\my_plugin',
    'My plugins: ~/kicad/stuff',
    'Directory: C:\\Users\\jo\\Documents\\KiCad\\9.0\\3rdparty\\plugins\\my_unknown_folder',
    ' Directory of C:\\Users\\jo\\Documents\\my_unknown_folder',
  ]) {
    assert.equal(listingLine(line), null, line);
    const p = parse(line);
    assert.equal(p.skipped.length, 0, line);
    assert.ok(p.results.length >= 1, line);
  }
});

test('only exact listing shapes are skipped, and only when every path ends in a container folder', () => {
  const noise = [
    'Directory: C:\\Users\\jo\\Documents\\KiCad\\9.0\\3rdparty\\plugins',
    '    Directory: /home/jo/.local/share/kicad/10.0/3rdparty/plugins',
    ' Directory of C:\\Users\\Jo Smith\\Documents\\KiCad\\9.0\\3rdparty\\plugins',
    ' Verzeichnis von C:\\Users\\jo\\Documents\\KiCad\\9.0\\3rdparty',
    ' Directory of C:\\Users\\jo\\Documents\\KiCad\\9.0',
    ' C:\\Users\\jo\\plugins のディレクトリ',
    'Name    FullName',
    'Mode                 LastWriteTime         Length Name',
    '----    --------',
    'total 16',
    ' Volume in drive C has no label.',
    ' Volume Serial Number is 1234-ABCD',
    '               0 File(s)              0 bytes',
    '11/29/2026  10:00 AM    <DIR>          .',
  ];
  for (const line of noise) {
    assert.equal(listingLine(line)?.skip, true, line);
    assert.equal(parse(line).skipped.length, 1, line);
  }
  // A serial-number shape without a serial-number word is not a header.
  for (const line of ['KiKit 1234-ABCD', 'my plugin abcd-1234']) assert.equal(listingLine(line), null, line);
  // A noise-shaped line that holds a plugin identifier or folder name is read as a plain line.
  for (const line of ['Directory: C:\\x\\plugins org_example_absent', 'total 16 org.example.absent', '0 File(s) org_example_absent 0 bytes']) {
    const p = parse(line);
    assert.equal(p.skipped.length, 0, line);
    assert.ok(matchedIds(p.results).includes('org.example.absent'), line);
  }
  for (const c of ['plugins', '3rdparty', 'scripting', '9.0', '10.99', 'Plugins']) assert.equal(isContainerFolder(c), true, c);
  for (const c of ['kicad', 'my_plugins', '9', 'org_example_absent', '']) assert.equal(isContainerFolder(c), false, c);
});

test('tree output: only entries inside a non-container folder are skipped', () => {
  // `tree 3rdparty`: a hand-copied folder inside plugins is a folder to check, not a nested file.
  const third = parse(['.', '├── plugins', '│   ├── org_example_absent', '│   │   └── __init__.py', '│   └── hand_copied_thing', '└── footprints'].join('\n'));
  assert.deepEqual(matchedIds(third.results), ['org.example.absent']);
  assert.deepEqual(unmatchedInputs(third.results), ['hand_copied_thing', 'footprints']);
  assert.deepEqual(third.skipped.map((x) => [x.line, x.why]), [['.', 'listing'], ['├── plugins', 'container'], ['│   │   └── __init__.py', 'nested']]);
  // A one-word plugin name keeps a noise-shaped line: free text can only keep a line, never hide it.
  assert.equal(parse(' Volume in drive C is KiKit Thing').skipped.length, 1, 'KiKit is not a plugin name in the fixture');
  assert.equal(parse(' Volume in drive C is Ready').skipped.length, 1);
  const named = buildLookup([...board.rows, { ...board.rows[0], identifier: 'org.example.kikit', name: 'KiKit' }], board.other);
  assert.equal(parsePastedList(' Volume in drive C is KiKit', named).skipped.length, 0);
  const oneCol = parsePastedList('Name\n----\nKiKit', named);
  assert.deepEqual(oneCol.skipped.map((x) => x.line), ['Name', '----'], '"Name" over "----" is a one-column header');
  assert.deepEqual(oneCol.results.map((x) => x.match?.row.identifier), ['org.example.kikit']);
  assert.deepEqual(parse('Name\n----\norg_example_absent\nhand_copied_thing').skipped.map((x) => x.line), ['Name', '----']);
  assert.deepEqual(parse('Name\n- org_example_absent').skipped, [], 'a list bullet is not a header rule');
  // A tree root path that does not end in a container folder is listed, not skipped; its
  // files are its content. A folder inside it that does not look like plugin content is listed.
  const root = parse(['/home/jo/kicad/my_plugin_dir', '├── __init__.py', '├── resources', '│   └── icon.png', '└── another_plugin'].join('\n'));
  assert.deepEqual(unmatchedInputs(root.results), ['/home/jo/kicad/my_plugin_dir', 'another_plugin']);
  assert.deepEqual(root.skipped.map((x) => x.line), ['├── __init__.py', '├── resources', '│   └── icon.png']);
  // Inside a known plugin folder everything is its content; inside an unknown folder (maybe a
  // container we do not know, such as plugins_backup) only files and plugin-content names are.
  const nested = parse(['.', '├── org_example_absent', '│   ├── weird_subdir', '│   │   └── x', '│   └── __init__.py', '└── plugins_backup', '    ├── hand_copied_thing', '    │   └── __init__.py', '    └── notes.txt'].join('\n'));
  assert.deepEqual(matchedIds(nested.results), ['org.example.absent']);
  assert.deepEqual(unmatchedInputs(nested.results), ['plugins_backup', 'hand_copied_thing']);
  assert.deepEqual(nested.skipped.map((x) => x.line.trim()), ['.', '│   ├── weird_subdir', '│   │   └── x', '│   └── __init__.py', '│   └── __init__.py', '└── notes.txt']);
  // `tree` of a plugin folder itself: the path above names it, and its files are its content.
  const own = parse(['~/.local/share/kicad/9.0/3rdparty/plugins/org_example_absent', '├── __init__.py', '└── weird_subdir'].join('\n'));
  assert.deepEqual(matchedIds(own.results), ['org.example.absent']);
  assert.deepEqual(own.skipped.map((x) => x.line), ['├── __init__.py', '└── weird_subdir']);
  const okRoot = parse(['~/.local/share/kicad/9.0/3rdparty/plugins', '├── org_example_absent', '└── hand_copied_thing'].join('\n'));
  assert.deepEqual(okRoot.skipped.map((x) => x.why), ['tree-root']);
  // A paste that starts inside a folder has no parent for those lines, so they are listed.
  const partial = parse(['│   ├── __init__.py', '│   └── hand_copied_thing', '├── org_example_absent'].join('\n'));
  assert.equal(partial.skipped.length, 0);
});

test('summary, page list and copied text all say how many lines were skipped', () => {
  const one = summarizeUser([], '2026-11-29', { skipped: [{ line: 'total 8', why: 'listing' }] });
  assert.ok(one.lines.includes('1 line was skipped as a listing header, footer or column row, or as a file or folder inside another folder in tree output. It is not counted; the page lists it under the results, so check it if it holds a plugin.'));
  assert.equal(one.counts.skipped, 1);
  const none = summarizeUser([], '2026-11-29');
  assert.ok(!none.lines.some((l) => /skipped/.test(l)));
  const p = summaryOf(['total 16', 'drwxr-xr-x@  4 someone  staff   128 Nov 29 10:00 .', 'drwxr-xr-x@  9 someone  staff   288 Nov 29 10:00 org_example_absent'].join('\n'));
  const text = userReportText(p.items, p.summary, '2026-11-29', { skipped: p.skipped });
  assert.match(text, /\n- 2 lines were skipped as listing headers/);
  assert.match(text, /\nSkipped as listing headers, not counted \(2\):\n {4}total 16 \(directory-listing header, footer or column row\)\n {4}drwxr-xr-x@ 4 someone staff 128 Nov 29 10:00 \. \(/);
  // The list opens when a skipped line holds a path or a file or folder name.
  assert.equal(skippedNeedsLook(p.skipped), false);
  assert.equal(skippedNeedsLook([{ line: 'Directory: C:\\x\\plugins', why: 'listing' }]), true);
  assert.equal(skippedNeedsLook([{ line: '│   └── __init__.py', why: 'nested' }]), true);
  assert.equal(skippedNeedsLook([{ line: 'drwxr-xr-x 2 jo_smith staff 64 Nov 29 10:00 .', why: 'listing' }]), true);
  assert.equal(skippedNeedsLook([{ line: ' Volume Serial Number is 1234-ABCD', why: 'listing' }]), false);
});

test('linear time: a long cmd junction line, header-shaped lines and quoted paths', () => {
  const lines = [
    `11/29/2026  05:26 PM    <DIR>  ${' [a'.repeat(30000)}`,
    `11/29/2026  05:26 PM    <JUNCTION>  x ${'[a] '.repeat(20000)}[b]`,
    `Directory: C:\\${'a b '.repeat(20000)}`,
    `${"'a' ".repeat(20000)}/x`,
    `"/${'a '.repeat(30000)}" '/b'`,
    `Name ${'FullName '.repeat(10000)}x`,
    `x ${'Volume Serial 1234-ABCD '.repeat(5000)}`,
  ];
  let worst = 0;
  for (const line of lines) {
    const t0 = performance.now();
    parsePastedList(line, lookup);
    worst = Math.max(worst, performance.now() - t0);
  }
  // A load-tolerant bound: the quadratic cases this guards against took many seconds. The
  // nightly data job and the Pages deploy run these tests, so a tight bound would flake there.
  assert.ok(worst < 2000, `slowest line took ${worst.toFixed(0)} ms`);
  // The junction strip keeps its result.
  assert.deepEqual(matchedIds(parse('11/29/2026  10:00 AM    <JUNCTION>     org_example_absent [D:\\elsewhere\\x]').results), ['org.example.absent']);
});

test('no regex lookbehind in the page code (Safari before 16.4 cannot parse it), no Object.hasOwn', () => {
  for (const f of readdirSync(new URL('../js/', import.meta.url))) {
    const src = readFileSync(new URL(`../js/${f}`, import.meta.url), 'utf8');
    assert.doesNotMatch(src, /\(\?<[=!]/, f);
    assert.doesNotMatch(src, /Object\.hasOwn\(/, f);
  }
  // A bracketed folder name that starts with a digit or "-" is a list, not JSON.
  for (const t of ['[3dmodels]', '[-x-]', '[.]  [..]']) assert.equal(looksLikeJson(t), false, t);
  for (const t of ['[1, 2]', '[ {"a": 1} ]', '[]', '[-1]']) assert.equal(looksLikeJson(t), true, t);
});

// ---------------------------------------------------------------- seeded fuzz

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

const SYL = ['ka', 'zu', 'mo', 'ri', 'tex', 'vor', 'lin', 'qua', 'bex', 'dro', 'pli', 'smu'];
function makeUnknown(r, k, spaces) {
  const w = () => SYL[Math.floor(r() * SYL.length)] + SYL[Math.floor(r() * SYL.length)];
  const forms = [
    () => `my_${w()}_${k}`,
    () => `${w()}${k}Tool`,
    () => `kicad-${w()}-${k}`,
    () => `com_${w()}_${w()}${k}`,
    () => `org.${w()}.${w()}${k}`,
    () => `prüf_${w()}${k}`,
    () => `${w().toUpperCase()}_${k}`,
  ];
  if (spaces) forms.push(() => `Hand ${w()} ${k}`, () => `${w()} copy ${k}`);
  for (;;) {
    const name = forms[Math.floor(r() * forms.length)]();
    if (!lookup.byLower.has(name.toLowerCase()) && !lookup.byName.has(name.toLowerCase())) return name;
  }
}

const PREFIX = {
  linux: '/home/jo/.local/share/kicad/9.0/3rdparty/plugins',
  mac: '~/Documents/KiCad/10.0/3rdparty/plugins',
  mac2: '/Users/Jo Smith/Documents/KiCad/9.0/3rdparty/plugins',
  win: 'C:\\Users\\Jo Smith\\Documents\\KiCad\\9.0\\3rdparty\\plugins',
  winfwd: 'C:/Users/jo/Documents/KiCad/9.0/3rdparty/plugins',
  unc: '\\\\server\\home\\kicad\\9.0\\3rdparty\\plugins',
};
const join = (pre, n) => (pre.includes('\\') ? `${pre}\\${n}` : `${pre}/${n}`);
const pad = (s, w) => s + ' '.repeat(Math.max(2, w - s.length));

// Each format: (names, r) => text. `spaces` says whether a name may hold a space in it.
const FORMATS = {
  plain: { spaces: true, make: (ns) => ns.join('\n') },
  commas: { spaces: true, make: (ns) => ns.join(', ') },
  lsColumns: { spaces: false, make: (ns) => ns.map((n) => pad(n, 30)).join('') },
  lsLong: {
    spaces: true,
    make: (ns) => ['total 24', 'drwxr-xr-x@  4 jo  staff   128 Nov 29 10:00 .', 'drwxr-xr-x@  6 jo  staff   192 Nov 29 09:58 ..', ...ns.map((n) => `drwxr-xr-x@  9 jo  staff   288 Nov 29 10:00 ${n}`)].join('\n'),
  },
  echoDot: { spaces: false, make: (ns) => ns.map((n) => `./${n}`).join(' ') },
  absLines: { spaces: true, make: (ns, r) => ns.map((n) => join(Object.values(PREFIX)[Math.floor(r() * 6)], n)).join('\n') },
  absOneLine: { spaces: false, make: (ns, r) => ns.map((n) => join(Object.values(PREFIX)[Math.floor(r() * 6)], n)).join(' ') },
  quoted: { spaces: true, make: (ns) => ns.map((n) => `'${PREFIX.mac2}/${n}'`).join(' ') },
  cmdDir: {
    spaces: true,
    make: (ns) =>
      [' Volume in drive C has no label.', ' Volume Serial Number is 1234-ABCD', '', ` Directory of ${PREFIX.win}`, '', '11/29/2026  10:00 AM    <DIR>          .', '11/29/2026  10:00 AM    <DIR>          ..', ...ns.map((n) => `11/29/2026  10:00 AM    <DIR>          ${n}`), `               0 File(s)              0 bytes`, `               ${ns.length + 2} Dir(s)  12,345,678,901 bytes free`].join('\r\n'),
  },
  cmdDirDe: {
    spaces: true,
    make: (ns) => [' Datenträger in Laufwerk C: ist Windows', ' Volumeseriennummer: 1234-ABCD', ` Verzeichnis von ${PREFIX.win}`, ...ns.map((n) => `29.11.2026  17:26    <DIR>          ${n}`), '               0 Datei(en),              0 Bytes'].join('\r\n'),
  },
  cmdDirJa: {
    spaces: true,
    make: (ns) => [' ドライブ C のボリューム ラベルがありません。', ' ボリューム シリアル番号は 1234-ABCD です', ` ${PREFIX.win} のディレクトリ`, ...ns.map((n) => `2026/11/29  17:26    <DIR>          ${n}`), '               0 個のファイル                   0 バイト'].join('\r\n'),
  },
  dirWide: { spaces: false, make: (ns) => [` Directory of ${PREFIX.win}`, '[.]   [..]', ns.map((n) => pad(`[${n}]`, 34)).join('')].join('\r\n') },
  ps5: {
    spaces: true,
    make: (ns) => ['', `    Directory: ${PREFIX.win}`, '', 'Mode                 LastWriteTime         Length Name', '----                 -------------         ------ ----', ...ns.map((n) => `d-----        11/29/2026   5:26 PM                ${n}`)].join('\r\n'),
  },
  ps7Unix: {
    spaces: true,
    make: (ns) => [`   Directory: ${PREFIX.linux}`, 'UnixMode   User             Group                 LastWriteTime           Size Name', '--------   ----             -----                 -------------           ---- ----', ...ns.map((n) => `drwxr-xr-x jo               staff               11/29/2026 17:26            128 ${n}`)].join('\n'),
  },
  selectObject: { spaces: true, make: (ns) => ['Name                          FullName', '----                          --------', ...ns.map((n) => `${pad(n, 30)}${PREFIX.win}\\${n}`)].join('\r\n') },
  formatWide: { spaces: false, make: (ns) => [`    Directory: ${PREFIX.win}`, '', ns.map((n) => pad(`[${n}]`, 34)).join('')].join('\n') },
  treeUnix: {
    spaces: true,
    make: (ns, r) => {
      const out = [PREFIX.linux];
      ns.forEach((n, i) => {
        const last = i === ns.length - 1;
        out.push(`${last ? '└──' : '├──'} ${n}`);
        if (r() < 0.5) out.push(`${last ? '    ' : '│   '}└── __init__.py`);
      });
      out.push('', `${ns.length} directories, 3 files`);
      return out.join('\n');
    },
  },
  tree3rdparty: {
    spaces: true,
    make: (ns) => ['.', '├── plugins', ...ns.map((n, i) => `│   ${i === ns.length - 1 ? '└──' : '├──'} ${n}`), '└── footprints'].join('\n'),
  },
  treeWin: {
    spaces: true,
    make: (ns) => {
      const out = ['Folder PATH listing for volume Windows', 'Volume serial number is 1234-ABCD', 'C:.'];
      ns.forEach((n, i) => {
        const last = i === ns.length - 1;
        out.push(`${last ? '└───' : '├───'}${n}`, `${last ? '    ' : '│   '}    __init__.py`);
      });
      return out.join('\r\n');
    },
  },
  treeUnknownParent: {
    spaces: true,
    make: (ns) => ['.', '├── org_example_absent', '│   └── __init__.py', '└── plugins_old', ...ns.map((n, i) => `    ${i === ns.length - 1 ? '└──' : '├──'} ${n}`)].join('\n'),
  },
  find: { spaces: true, make: (ns) => ['.', ...ns.map((n) => `./${n}`)].join('\n') },
  namePathUnix: { spaces: false, make: (ns) => ns.map((n) => `${n}  ${PREFIX.linux}/${n}`).join('\n') },
  labelPath: { spaces: true, make: (ns) => ns.map((n, i) => `Plugin ${i + 1}: ${join(PREFIX.mac, n)}`).join('\n') },
  prose: { spaces: false, make: (ns) => `I also have ${ns.join(' and ')} copied into ${PREFIX.win}` },
  markdown: { spaces: true, make: (ns) => ['| Name | Folder |', '|---|---|', ...ns.map((n, i) => `| Plugin ${i} | ${n} |`)].join('\n') },
};

test('seeded fuzz: every unknown folder lands as a row or an entry to check, never skipped', () => {
  for (const seed of [1, 2, 3]) {
    const r = rng(seed);
    let k = 0;
    for (let round = 0; round < 40; round++) {
      for (const [fmt, { spaces, make }] of Object.entries(FORMATS)) {
        const count = 1 + Math.floor(r() * 4);
        const names = [];
        const unknown = [];
        const known = [];
        for (let j = 0; j < count; j++) {
          if (r() < 0.5) {
            const f = FOLDERS[Math.floor(r() * FOLDERS.length)];
            if (!known.includes(f)) {
              known.push(f);
              names.push(f);
            }
          } else {
            const u = makeUnknown(r, k++, spaces);
            unknown.push(u);
            names.push(u);
          }
        }
        const text = make(names, r);
        const where = `seed ${seed}, ${fmt}: ${JSON.stringify(text).slice(0, 300)}`;
        const { results, skipped } = parse(text);
        for (const u of unknown) {
          assert.ok(results.some((x) => !x.match && x.input.includes(u)), `unknown ${u} must be listed to check; ${where}`);
          assert.ok(!skipped.some((x) => x.line.includes(u)), `unknown ${u} was skipped; ${where}`);
        }
        const ids = matchedIds(results);
        for (const f of known) {
          const id = board.rows.find((row) => folderKey(row.identifier) === f).identifier;
          assert.ok(ids.includes(id), `known ${f} must be matched; ${where}`);
          assert.ok(!skipped.some((x) => x.line.split(/[\s[\]|,\\/]+/).includes(f)), `known ${f} was skipped; ${where}`);
        }
      }
    }
  }
});

test('seeded fuzz: random words next to an absolute path are never skipped', () => {
  const r = rng(7);
  const words = ['Directory', 'Name', 'Volume', 'total', 'KiKit', 'my', 'plugin', 'files', 'of', 'in', 'Freerouting', 'copied', 'into', 'bytes', 'Mode', 'Folder', 'PATH'];
  for (let k = 0; k < 2000; k++) {
    const n = 1 + Math.floor(r() * 4);
    const lead = Array.from({ length: n }, () => words[Math.floor(r() * words.length)]).join(' ');
    const sep = [' ', ': ', ', ', '  '][Math.floor(r() * 4)];
    const folder = `unk_${k}`;
    const pre = Object.values(PREFIX)[Math.floor(r() * 6)];
    const line = `${lead}${sep}${join(pre, folder)}`;
    const { results, skipped } = parse(line);
    assert.equal(skipped.length, 0, line);
    assert.ok(results.some((x) => !x.match && x.input.includes(folder)), line);
  }
});

test('ls -l and PowerShell 7 rows keep a folder name with spaces whole', () => {
  const rows = {
    'drwxr-xr-x  2 jo  staff   64 Nov 29 10:00 my plugin copy': 'my plugin copy',
    'drwxr-xr-x+ 9 someone staff 288 Nov  2  2025 hand copied': 'hand copied',
    'drwxr-xr-x 2 jo jo 4096 2026-11-29 10:00 my thing': 'my thing',
    'drwxr-xr-x 2 jo jo 4096 2026-11-29 10:00:00.000000000 +0100 my thing': 'my thing',
    'drwxr-xr-x jo               staff               11/29/2026 17:26            128 my thing': 'my thing',
    'drwxr-xr-x 2 jo staff 64 29. Nov 10:00 my thing': 'my thing',
    'lrwxr-xr-x 1 jo staff 40 Nov 29 10:00 my link -> /elsewhere/x': 'my link',
    'drwxr-xr-x 2 jo staff 64 Nov 29 10:00 org_example_absent': 'org_example_absent',
  };
  for (const [line, name] of Object.entries(rows)) assert.equal(listingLine(line)?.name, name, line);
  assert.deepEqual(matchedIds(parse('drwxr-xr-x 2 jo staff 64 Nov 29 10:00 org_example_absent').results), ['org.example.absent']);
});

test('seeded fuzz: a plugin folder or identifier anywhere in a noise-shaped line keeps the line', () => {
  const r = rng(11);
  const shapes = [
    'Directory: C:\\Users\\jo\\Documents\\KiCad\\9.0\\3rdparty\\plugins',
    ' Directory of C:\\Users\\jo\\Documents\\KiCad\\9.0\\3rdparty\\plugins',
    'Name    FullName',
    'Mode                 LastWriteTime         Length Name',
    'total 16',
    ' Volume in drive C has no label.',
    ' Volume Serial Number is 1234-ABCD',
    '               0 File(s)              0 bytes',
    '               4 Dir(s)  12,345,678,901 bytes free',
    'Folder PATH listing for volume Windows',
    '3 directories, 2 files',
    '11/29/2026  10:00 AM    <DIR>          .',
  ];
  for (let k = 0; k < 1500; k++) {
    const shape = shapes[Math.floor(r() * shapes.length)];
    const row = board.rows[Math.floor(r() * board.rows.length)];
    const token = r() < 0.5 ? folderKey(row.identifier) : row.identifier;
    const words = shape.split(' ');
    const at = Math.floor(r() * (words.length + 1));
    const line = [...words.slice(0, at), token, ...words.slice(at)].join(' ');
    const { results, skipped } = parse(line);
    assert.equal(skipped.length, 0, line);
    assert.ok(results.length >= 1, line);
  }
});

// ---------------------------------------------------------------- sixth review nits

test('tree /F inside an unknown top folder: the file is skipped with an accurate reason, the folder is listed', () => {
  const absent = FOLDERS.find((f) => f === 'org_example_absent');
  const text = ['C:\\KICAD-PLUGINS', '│   round_tracks.py', '│', `└───${absent}`].join('\r\n');
  const { results, skipped, summary } = summaryOf(text);
  assert.deepEqual(matchedIds(results), ['org.example.absent']);
  assert.deepEqual(unmatchedInputs(results), ['C:\\KICAD-PLUGINS'], 'the top folder is listed to check');
  const file = skipped.find((x) => x.line.includes('round_tracks.py'));
  assert.equal(file.why, 'nested');
  assert.equal(SKIP_TEXT.nested, 'a file or folder inside another folder in tree output');
  assert.doesNotMatch(SKIP_TEXT.nested, /plugin folder/, 'the folder is not known to be a plugin folder');
  assert.equal(skippedNeedsLook(skipped), true, 'the skipped list opens');
  assert.match(summary.headline, /We could not match 1 entry/);
  assert.ok(summary.lines.some((l) => /inside another folder in tree output/.test(l)));
});

test('bidi isolates and the Arabic letter mark are stripped like other invisible characters', () => {
  assert.equal(cleanText('\u2066a\u2067b\u2068c\u2069\u061Cd'), 'abcd');
  for (const text of ['\u2066org.example.ipc-plain\u2069', '\u061Corg_example_ipc-plain', 'org.example.\u2068ipc-plain']) {
    const { results } = parse(text);
    assert.deepEqual(matchedIds(results), ['org.example.ipc-plain'], JSON.stringify(text));
  }
});

test('a line of only commas or semicolons gives nothing; every other line still lands in a bucket', () => {
  const { results, skipped } = parse(',\n;;\n , ; \norg_example_absent,\n;my_thing;');
  assert.deepEqual(matchedIds(results), ['org.example.absent']);
  assert.deepEqual(unmatchedInputs(results), ['my_thing']);
  assert.equal(skipped.length, 0);
});
