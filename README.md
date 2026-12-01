# SWIG Cliff

**Find out now which of your KiCad plugins have no IPC build, before KiCad 11 drops SWIG plugins.** (KiCad 11 is not released yet; the rule used here comes from KiCad's development branch.) SWIG Cliff is a static web page with two parts:

- **All plugins:** a board of every plugin in the official Plugin and Content Manager (PCM) index. It shows whether each plugin declares an IPC build, how the count has changed over time, and links to open issues and PRs that mention IPC or SWIG, forks and built-in replacements.
- **Check my plugins:** drop in KiCad's `installed_packages.json`, or paste plugin identifiers, to get your own list with what to do about each plugin.

A nightly GitHub Action refreshes the data. There is no account, no server and no tracking.

> Index status is what plugin authors declared in the official index, not a test. SWIG Cliff never says a plugin is "ready". It only reports whether a version declares `runtime: ipc` with a KiCad version range that includes 11.0.

## The problem

KiCad is replacing its SWIG-based Python API (`import pcbnew`) with a new IPC API. Every PCM plugin is affected:

- KiCad's developer docs say the SWIG bindings are deprecated as of 9.0 and that "the current plan is to remove the SWIG bindings in KiCad 11.0": <https://dev-docs.kicad.org/en/apis-and-binding/pcbnew/>
- On the KiCad developers list, core developer Jon Evans reported in March 2026 that SWIG support had been removed from the development branch, and that nightly users see an alert that SWIG plugins are no longer compatible: <https://groups.google.com/a/kicad.org/g/devlist/c/26mkQwTpJac>
- In KiCad's own source (master, `kicad/pcm/pcm.cpp`), any plugin version whose `runtime` is absent or `swig` is marked incompatible. The PCM schema says runtime is "Assumed to be swig if absent": <https://go.kicad.org/pcm/schemas/v1>
- On the forum, a user suggested that if someone put together a list of the legacy plugins that need updating, people with AI coding tools could try porting them (thread "Maintenance Period for KiCad 10", Nov 2026): <https://forum.kicad.info/t/72459>. That thread does not mention KiCad 11. In another thread, a user on the 10.99 nightly asked how to run the Interactive HTML BOM IPC forks. It took 21 posts, help from three other forum members and a bug fix in the IPC Python wrapper before one of the forks worked: <https://forum.kicad.info/t/72548>

The data on 2026-11-29 (index last updated 2026-11-26): of the 116 plugins in the official index, **90 have no IPC build**. That includes 5 entries that list no versions at all (two GitLab-hosted NextPCB plugins, two PCBGOGO plugins, and one named "[Delisted] Length Matching"), so there is nothing to update to. Another 1 needs a check: it declares an IPC build only up to KiCad 10.0. 25 declare an IPC build. The at-risk list includes KiKit, Interactive Html Bom, Replicate Layout, the JLC Fabrication Toolkit and both PCBWay plugins. We found no other list that covers the whole index; [swig2ipc](https://github.com/N-Combinator/swig2ipc) checks one plugin's source at a time.

**Who it is for**

- Hobbyist and small-shop PCB designers who rely on PCM plugins for panelising, BOMs, fab outputs and layout replication, and want to know before they upgrade.
- Volunteers looking for popular plugins with no IPC build that they could help port. The board's default order puts the most-starred at-risk plugins first.
- Plugin authors, who get linked to KiCad's [IPC API guide](https://dev-docs.kicad.org/en/apis-and-binding/ipc-api/for-addon-developers/) and to [swig2ipc](https://github.com/N-Combinator/swig2ipc), a tool that maps SWIG calls in plugin source to IPC equivalents. swig2ipc is a new third-party project (first published in September 2026) that we have not reviewed.
- Forum helpers who answer "my plugin vanished" posts. The check has a **Copy as text** button.

## Quickstart (60 seconds)

**Online:** open the GitHub Pages site, <https://larcx-idea.github.io/swig-cliff/>. Go to **Check my plugins** (or open `#check`) and click **Try a sample**.

**On your computer** (any static server works; the page loads `data/*.json`, so opening `index.html` from disk does not work):

```bash
git clone https://github.com/larcx-idea/swig-cliff.git
cd swig-cliff
python3 -m http.server 8000      # or: npx serve .
# open http://localhost:8000/#check and click "Try a sample"
```

**Check your own install:** the file is in KiCad's *settings* folder, not in `3rdparty`:

| System | installed_packages.json |
|---|---|
| Windows | `%APPDATA%\kicad\<version>\installed_packages.json` |
| macOS | `~/Library/Preferences/kicad/<version>/installed_packages.json` |
| Linux | `~/.config/kicad/<version>/installed_packages.json` |
| Linux (Flatpak) | `~/.var/app/org.kicad.KiCad/config/kicad/<version>/installed_packages.json` |

`<version>` is `9.0`, `10.0` and so on. If you set `KICAD_CONFIG_HOME`, the file is under that folder instead. The paths come from KiCad's source (`PATHS::GetUserSettingsPath()` in `pcm.cpp`) and KiCad's docs (<https://docs.kicad.org/10.0/en/kicad/kicad.html#config-file-location>). You can also paste the folder names from `3rdparty/plugins` (for example `com_github_yaqwsx_kikit`). The page reads the file in your browser and sends it nowhere.

**Run the tests** (Node 22):

```bash
npm ci
npm test
```

**Refresh the data yourself** (the nightly Action does this):

```bash
node scripts/update-data.mjs                 # index + GitHub; set GITHUB_TOKEN to go faster
node scripts/update-data.mjs --no-github     # index only; GitHub numbers carried over
node scripts/build-alternatives.mjs          # after editing alternatives.yaml
node scripts/backfill-history.mjs --since 2025-01-01 --cache .cache/index   # one-off trend rebuild
```

Without a token, the GitHub part takes about 3 minutes because it uses the search API, which allows 10 requests a minute.

## Examples

The bundled sample (`samples/installed_packages.sample.json`) gives this with **Copy as text** (KiCad 10.0 chosen, shortened):

```text
SWIG Cliff check (index as of 2026-11-29)
5 of your 7 plugins have no IPC build in the index as of 2026-11-29, 1 needs an update because the version you have installed is SWIG, and 1 declares runtime "ipc" in both the index and your installed version; index status is what authors declared, not a test. We could not match 1 entry you gave to a plugin. It is not counted here and is listed separately, so check it.
- Checked for KiCad 10.0, the version chosen in step 1. installed_packages.json does not say which KiCad version it belongs to (KiCad keeps one in each version's settings folder, such as kicad/10.0/), so if your file came from another version's folder, choose that version in step 1 and check again.
- 1 has an IPC build in the index, but the version you have installed is SWIG. Each row says when and how to update (worked out for KiCad 10.0, the version chosen on the page).
- 1 declares runtime "ipc" in both the index and your installed version.
- 1 entry we could not match is a folder KiCad found in 3rdparty/plugins without metadata, usually copied there by hand. It needs a manual check with the author.
- Plugins you copied by hand into KiCad's scripting/plugins folder (beside 3rdparty in your KiCad user folder) are not in installed_packages.json and are not checked here. KiCad's development branch (the future KiCad 11) has dropped SWIG support for those too. Folders copied by hand into 3rdparty/plugins do appear in installed_packages.json, as entries with no metadata, and the file check lists them as entries to check.

[No IPC build] KiKit (com.github.yaqwsx.kikit): No IPC build in the official index (newest: 1.6.0).
    open issue #814 (title mentions IPC, SWIG or KiCad 11): https://github.com/yaqwsx/KiKit/issues/814
[No IPC build] Replicate Layout (com.github.MitjaNemec.ReplicateLayout): No IPC build in the official index (newest: 5.0.1).
    maybe: Multichannel layout: Tools > Multi-Channel > Repeat Layout (KiCad 9+) (built-in, covers partial, checked 2026-11-29) https://docs.kicad.org/10.0/en/pcbnew/pcbnew.html#multichannel
        Copies the placement and routing of one channel to identical channels. The workflow differs: each channel needs a placement rule area.
    maybe: Layout Clone (ipc-plugin, covers partial, checked 2026-11-29) https://github.com/MEY-26/kicad-layout-clone
        its own index status now: Check: IPC build range
        Copies repeated-circuit placement. When checked, the index declared it Windows only, testing, and KiCad 10.0 at most, so it may not be offered in KiCad 11.
[Update needed] Freerouting (app.freerouting.kicad-plugin): An IPC build (2.6.0) is in the index, but your installed 2.4.1 is SWIG. Update it in the Plugin and Content Manager before you upgrade.
[IPC declared] Via Stitching (com.github.jOaSbA.via-stitching): Your installed 4.0.0 and the index both declare runtime "ipc".

Could not match, not counted above (1); check these:
[Check] com.example.handcopied: KiCad found a folder for this package but has no metadata or type for it, and the identifier is not in the official index. If it is a plugin, check it with its author.
```

Pasting identifiers works too: `com_github_yaqwsx_kikit`, `Interactive Html Bom` or `app.freerouting.kicad-plugin`, one per line. Paths work as well, also several on one line, as `ls -d ./*`, `echo ~/.../plugins/*` or folders dragged from Finder into a terminal print them: the line is split at each path start (`/`, `~/`, `./`, `../`, `C:\`, `\\server`) and at tabs and runs of two or more spaces, and each path counts as its last folder. Words next to a path on such a line are only matched by exact identifier or folder name, never by plugin name. You can also paste a listing of `3rdparty/plugins`: `ls -la`, `tree` (Unix or Windows, Unicode or ASCII), `dir` or `dir /w` in cmd (its header and footer are recognised word for word: the volume line, the serial number, the folder path and the file and byte counts; tested on English, German, French, Spanish, Italian, Portuguese, Dutch, Russian, Polish, Japanese and Chinese samples written from Windows' usual wording, not captured from every Windows language), or `dir`/`ls`/`Get-ChildItem` (also `Format-Wide` and `Select-Object Name, FullName`) in PowerShell 5 or 7. Each entry counts as its folder name; in `ls -l` output a folder name with spaces is read from after the date and time columns. Markdown lists work too: a bullet (`-`, `*`, `1.`) or an unchecked task box (`[ ]`) in front of a name is a list mark, and a line starting `[ ] name` or `[1] name` is read as a list, not as broken JSON. A checked box (`[x]`) is not cut, because `dir /w` could print a folder named `x` that way: the `x` is listed to check and the row gets a note. Hyphen and dash variants that word processors and forums put in place of `-` (U+2010 to U+2015, such as an en dash, and the minus sign U+2212) are read as `-` before matching, so `app.freerouting.kicad‐plugin` with a Unicode hyphen matches Freerouting.

**Every pasted line ends in one of three places** (a line holding only spaces, commas or semicolons has nothing to check and gives nothing): a row tied to a plugin (counted in "of your N plugins"), **Lines we could not match** (listed, and counted in the headline), or the list of **skipped** lines. A line is skipped only when all three of these hold:

- it has the exact shape of a listing header, footer or column row (`total 16`, `Mode  LastWriteTime  Length  Name`, `Name  FullName`, `----`, ` Directory of C:\...`, `Directory: C:\...`, the cmd volume, serial-number and byte-count lines, `.` and `..`), or it is a file or folder inside another folder in `tree` output (see below for which ones), or a `plugins`, `3rdparty`, `scripting` or KiCad version folder in `tree` output;
- every path on it ends in `plugins`, `3rdparty`, `scripting` or a KiCad version folder such as `9.0`;
- no word on it is a package identifier, a package folder name or a one-word package name from the index.

So words followed by a path are skipped only as one of the folder headers above, and only when the path ends in one of those folders. `KiKit C:\...\my_plugin`, `My Helper: ~/.../com_example_helper` or a forum sentence ending in a path is never skipped: each part is a plugin row or a line to check. In `tree` output, a folder inside a folder we do not know is listed to check, because that folder might hold plugins; only files and plugin-content names (`__init__.py`, `resources`, `__pycache__`, ...) are skipped there. That includes a file directly inside the top folder of a `tree /F` listing when that folder is not `plugins`, `3rdparty`, `scripting` or a KiCad version folder (for example `round_tracks.py` under `C:\KICAD-PLUGINS`): the file is skipped, and the top folder itself is listed to check, so the headline says something could not be matched and the skipped list opens. Run `tree` in `3rdparty/plugins` or `scripting/plugins` itself to have each file there listed to check. When anything is skipped, the headline and the summary say how many lines were skipped, and **Copy as text** lists the skipped lines. On the page they sit in a list under the results, which opens by itself when a skipped line holds a path, a file or folder name, or a name from `tree` output.

**Paste the file on its own, or a list, never both.** You can paste `installed_packages.json` on its own, or inside one Markdown code fence (a line of three or more backticks before it, with no language name or one of `json`, `jsonc`, `json5`, `js`, `javascript`, `text`, `txt` or `plaintext`, and a line of at least as many backticks after it; the backticks may also sit on the same line as the first `{` or the last `}`), and it is read as the file. If the paste holds the file and anything else, such as a line like "Here is my file:", plugin names, folder paths, a version or a second fence, nothing is checked. The page shows no headline and no rows, only this message (**Copy as text** gives the same message under its usual first line, `SWIG Cliff check (index as of ...)`):

```text
Your paste mixes installed_packages.json with other text. Paste either the whole file on its own (or drop the file), or a plain list of plugins — not both. Nothing was checked.
```

This is on purpose: the file can give the calm **IPC declared** result, so text next to it (which might name a plugin with no IPC build, or contradict the installed version) must never sit beside that result unread. The page finds the file anywhere in the paste, also with stray braces or quotes around it; JSON that wraps the file (such as `[ {file}, "com.x" ]`) counts as other text too. A partial copy of the file (for example starting at `"packages"`) is refused with its own message; it is never read as a list of names.

**Only lines that match a plugin are counted in "of your N plugins".** A pasted line (or comma-separated part of a line) that matches no plugin, or more than one, goes in its own block, **Lines we could not match: check these**. The headline says how many there are, and they are never counted as plugins. The same goes for `installed_packages.json` entries that have no identifier, or that have no plugin type and are not in the index (**Entries we could not read or match: check these**). For example, a PowerShell `dir` of three folders, one of them copied by hand, gives:

```text
2 of your 2 plugins have no IPC build in the index as of 2026-11-29; index status is what authors declared, not a test. We could not match 1 entry you gave to a plugin. It is not counted here and is listed separately, so check it. 3 pasted lines were skipped as listing headers or tree entries and are not counted; they are listed below the results, so check them.
- Your paste mentions KiCad 9.0 (in a folder path), but KiCad 10.0 is chosen in step 1. The rows below were worked out for KiCad 9.0, the version in your paste, and each says so. If you run KiCad 10.0 (Help > About KiCad), paste the plugins folder of KiCad 10.0 instead; if you run KiCad 9.0, choose it in step 1.
- Checked for KiCad 9.0, from the KiCad version folder named in your paste (KiCad 10.0 is chosen in step 1). Each row says which version it was worked out for.
- 3 lines were skipped as listing headers, footers or column rows, or as files or folders inside another folder in tree output. They are not counted; the page lists them under the results, so check them if one of them holds a plugin.
...
Could not match, not counted above (1); check these:
[Check] my_hand_copied_plugin: Not recognised as a plugin in the official index. Check the spelling, or search the board.

Skipped as listing headers, not counted (3):
    Directory: C:\Users\someone\Documents\KiCad\9.0\3rdparty\plugins (directory-listing header, footer or column row)
    Mode LastWriteTime Length Name (directory-listing header, footer or column row)
    ---- ------------- ------ ---- (directory-listing header, footer or column row)
```

**A paste never gives a calm result.** A paste cannot show which version of a plugin you have installed. The copy you have may be an older SWIG version (on 2026-11-29, 8 of the 25 plugins with an IPC build also listed versions in the index that are not IPC builds), or a copy from somewhere else. So a pasted plugin that has an IPC build in the index is shown as **Check: IPC build in index, confirm your installed version**, in the Check colour, and is counted under Check in the headline ("1 needs a check (it has an IPC build in the index, but we cannot see which version you have installed, so check it)"). Its row names the IPC builds with their declared KiCad range and the newest version in the index that is not an IPC build, and says how to confirm: find the plugin in the **Installed** tab of KiCad's Plugin and Content Manager and compare its version, or drop `installed_packages.json`, which records the installed version and its runtime. For example, `app.freerouting.kicad-plugin` with `2.4.1` on the next line gives (KiCad 10.0, Copy as text, shortened):

```text
Of your 1 plugin, 0 have no IPC build in the index as of 2026-11-29, and 1 needs a check (it has an IPC build in the index, but we cannot see which version you have installed, so check it); index status is what authors declared, not a test. We could not match 1 entry you gave to a plugin. It is not counted here and is listed separately, so check it.
- Checked for KiCad 10.0, the version chosen in step 1. A paste cannot show which KiCad you run.
...
[Check: IPC build in index, confirm your installed version] Freerouting (app.freerouting.kicad-plugin): IPC builds in the index: 2.6.0, 2.5.0 (each declared for KiCad 6.0 or newer). The index also lists versions that are not IPC builds (newest: 2.4.1, no runtime, which KiCad reads as SWIG), so the copy you have may be one of those. A paste cannot show which version you have installed. To confirm, open KiCad's Plugin and Content Manager, find this plugin in its Installed tab and check that its version is one of the IPC builds above; or drop your installed_packages.json here instead, which records the installed version and its runtime.

Could not match, not counted above (1); check these:
[Check] 2.4.1: Not recognised as a plugin in the official index. Check the spelling, or search the board.
```

The only calm result in **Check my plugins** is **IPC declared**, and only `installed_packages.json` can give it. (The board of all plugins still shows **IPC build in index** for a plugin: that is the index status, not a claim about your copy.) The same Check is used for a file entry whose installed version cannot be read (a folder KiCad found without metadata, or an installed version the file does not describe).

**KiCad version folders in a paste.** A paste cannot show which KiCad you run, so the check uses the KiCad version chosen in step 1 (shown under the paste box as "Checked for KiCad 10.0 ..."). But if a pasted path or listing header names a KiCad version folder (a `major.minor` folder, with a major version from 5 to 30, right below a folder named `kicad`, as in `~/.local/share/kicad/9.0/...`, `Documents\KiCad\9.0\...`, `Directory: C:\...\KiCad\9.0\3rdparty\plugins`, or right above `3rdparty` or `scripting`), the rows are worked out for that version instead: a row uses the folder named in its own path or on its own line, else the nearest one above it, else, when the paste names only one version folder, that one. When that differs from the version chosen in step 1, or the paste names several version folders, a notice at the top of the results says so ("Your paste mentions KiCad 9.0 (in a folder path), but KiCad 10.0 is chosen in step 1. ..."), it is the first line under the headline in **Copy as text**, and each row worked out for another version has a note that says which folder it used. For example, `~/.local/share/kicad/9.0/3rdparty/plugins/com_github_jOaSbA_via-stitching` with KiCad 10.0 chosen is **Update needed** ("likely SWIG, inferred from the KiCad version folder named in your paste"), because every IPC build of Via Stitching declares KiCad 10.0 or newer, and the only versions KiCad 9.0 can install are SWIG. A version written in prose (`I run KiCad 9.0`) is not a folder and is not used.

**KiCad version for the file.** `installed_packages.json` does not say which KiCad version it belongs to (KiCad keeps one in each version's settings folder), so its rows are always worked out for the version chosen in step 1, and the first line under the headline (also in **Copy as text**) says so: "Checked for KiCad 10.0, the version chosen in step 1. installed_packages.json does not say which KiCad version it belongs to ...". Current browsers give a page only the name of a dropped or chosen file, not its folder, so the page cannot tell which version folder it came from: choose your KiCad version in step 1 before you check, for a dropped file and a pasted one alike. (The page does look at the file's path when a browser passes one, as `webkitRelativePath`; if that path names a version folder other than the chosen one, such as `kicad/9.0/installed_packages.json` with 10.0 chosen, a notice at the top of the results says so, and the rows are still worked out for the chosen version. The tests cover this with a simulated path; we have not seen a browser pass one for this page's drop area or file button.)

**The headline accounts for every row.** It gives the number with no IPC build, then names every other result that has rows in it, with its count: **Update needed**, **Check** (saying how many of the checks are plugins with an IPC build in the index whose installed version we cannot see) and **IPC declared**, then the lines or entries we could not match and the pasted lines that were skipped. So a list that is all **Check** reads "0 of your 3 plugins have no IPC build in the index as of ..., and 3 need a check", never "0 of your 3 plugins" alone. **Copy as text** starts with the same headline. The tests walk every board status, every way a row can be made from it (pasted or from the file, every system, KiCad version and installed runtime) and every result, and fail if any list reads as "0 of your N plugins have no IPC build" with nothing else named.

**Anything else on a pasted line is quoted in a note.** On a line that matched a plugin, the page cuts what matched (the identifier, folder name or path, plus the identifiers and folder names of every package matched on that line), the separators around it (spaces, commas, quotes, brackets, `|`, bullets such as `-`) and the recognised columns of an `ls -l`, `dir`, Get-ChildItem or `tree` line (permissions, links, owner, group, size, date, time, `<DIR>`, tree branches). If any word, number or symbol is left, whatever it says, a row on that line that would be **Check: IPC build in index, confirm your installed version** becomes a plain **Check**, its reason says the line holds text we did not read, and a note quotes that text, for example `Line 1 also holds text we did not read ("version 2.4.1."), so we cannot tell which version you have installed.` This is a rule about what is left on the line, not a list of words. So `2.4.1.`, `v.2.4.1`, `2.4.1rc1`, `(legacy)`, `(S W I G)`, the IPC build's own version, `KiCad 9.0`, a list number such as `1.`, a symlink or junction target, and a hand-copied folder on the same line all count the same. Folders above a plugin folder in a path count as read only when they end in KiCad's `3rdparty/plugins` (or are just `plugins/` or `./`), so `~/.local/share/kicad/10.0/3rdparty/plugins/com_x`, `plugins/com_x` and `./com_x` get no note, but `~/backup/2.4.1/com_x`, `C:\old\plugins\com_x` and `scripting/plugins/com_x` do. Leftover text never makes a row look better: a line such as `<identifier> 2.0 (ipc)` for a plugin with no IPC build in the index is still **No IPC build**, with the note. The note is extra information only: a pasted row is never calm with or without it. A version on a line of its own (under the plugin, or as a sub-bullet) is not tied to the plugin above it; it is listed under **Lines we could not match**, and the plugin row is a check anyway. Each leftover word is also listed under **Lines we could not match**, so that count can be larger than the number of real entries.

Issue and PR links are open issues and PRs whose **title** mentions IPC, SWIG or KiCad 11. Not every one is porting work (for example, a PR that adds KiCad 10 support to the SWIG plugin also matches).

## How a status is decided

KiCad 11's rule is taken from KiCad's source on master (`PreparePackage()` and `UsesSWIGRuntime()` in `kicad/pcm/pcm.cpp`). For each plugin (type `plugin`, or `fab` in the v2 schema) in the official index:

| Board status | When |
|---|---|
| **IPC build in index** | At least one version declares `runtime: ipc`, its `kicad_version` is 11.0 or lower, its `kicad_version_max` (if any) is 11.0 or higher, and it is not marked `deprecated`. Flags note testing-only builds, builds declared only for some operating systems, and a newest release that is not IPC. If none of those IPC builds is a stable build for every system, the board shows a separate dashed chip, such as **IPC build in index (testing only)** or **(Windows only)**. It still counts as IPC build in index; on 2026-11-29 that applied to 8 of the 25. When the index also lists versions that are not IPC builds (runtime `swig`, missing or unrecognised), the row says "Some older versions in the index are SWIG: check which version you have installed." under its chip (or "Some versions in the index, including the newest, are SWIG" when the newest is one of them), because a copy you installed earlier may be one of those; on 2026-11-29 that applied to 8 of the 25 as well, among them Freerouting and Via Stitching. |
| **No IPC build in index** | Every version's runtime is `swig` or missing, or the index lists no versions at all (for example a delisted plugin). A missing runtime means SWIG (PCM schema). A `runtime` key at package level is ignored, because KiCad reads it per version. |
| **Check: IPC build range** | An IPC build exists, but its declared range excludes 11.0 (for example `kicad_version_max: 10.0` or `10.99`), the range string is not valid, or the only fitting IPC build is deprecated. |
| **Unknown: check** | A version declares a runtime value KiCad does not recognise (for example `"IPC"` in capitals or `null`). |

On your own list, an installed version is read from the package snapshot KiCad keeps in `installed_packages.json`:

- **No IPC build** also covers a SWIG install of a plugin whose index entry has no IPC build KiCad 11 is sure to offer (an IPC build whose range stops at 10.0, an unrecognised runtime, or, once you choose your system, IPC builds declared only for other systems). An installed runtime KiCad does not recognise counts as SWIG, because KiCad reads it that way.
- A pasted plugin gets the same rules where the copy you have can be worked out. If the KiCad version and system you chose cannot install any IPC build in the index (for example Layout Clone, whose IPC builds declared KiCad 10.0 to 10.0 and Windows only on 2026-11-29, pasted with KiCad 9.0 or with macOS chosen), a copy installed through the Plugin and Content Manager is SWIG, so the row is **No IPC build**. The same goes for a plugin with no IPC build at all and a runtime value KiCad does not recognise (KiCad reads it as SWIG). If the chosen KiCad can install such an IPC build, the row is **Check**.
- **Update needed** means the index has an IPC build but your installed version is SWIG. KiCad's Plugin and Content Manager only offers an update that is compatible with the KiCad you run now, newer than what you have and not less stable (`GetPackageUpdateVersion()` in `pcm.cpp`). The page works this out for the KiCad version you choose in step 1 (8.0, 9.0, 10.0 or the 10.99 nightly; 10.0 unless you change it):
  - KiCad 8.0 cannot run IPC plugins, because the IPC plugin API arrived in KiCad 9.0. With 8.0 chosen, the row says so, says there is nothing to change while you stay on 8.0, and says what to do after you upgrade. KiCad 7 and older are not in the list; the same applies to them.
  - If the IPC build declares a KiCad range your current KiCad is outside (for example an IPC build for KiCad 10.0 or newer while you run 9.0), the row says there is nothing to change while you stay on that version, and what to do after you upgrade. It never tells you to uninstall a plugin that still works.
  - When the IPC build is marked testing and your install is stable, or the IPC build is older than your install, the row tells you to uninstall the plugin and install that version by hand after you upgrade KiCad, and says you can keep the version you have until then. With the 10.99 nightly chosen, where SWIG plugins are already incompatible, it says to do it now.
  - A pasted plugin (no installed version known) whose IPC builds the KiCad you chose cannot install is **Update needed**: with KiCad 8.0, any copy that runs is SWIG; with 9.0 and IPC builds that declare 10.0 or newer, the index has no IPC build that KiCad can install, so a copy installed through its Plugin and Content Manager is SWIG. Because this is inferred from a KiCad version, not read from your file, the headline says the version you have installed is "likely SWIG, inferred from the KiCad version you chose" (or "from the KiCad version folder named in your paste", when a pasted path named one; see above). If that KiCad can install an older IPC build that KiCad 11 would not use, the row is **Check**. If it can install an IPC build KiCad 11 would use, the row is **Check: IPC build in index, confirm your installed version**, because the copy you have may still be an older SWIG version.
  - If a newer non-IPC version would be offered first, a note says so.
- Entries KiCad created for folders it found without metadata (`"<unknown>"` repository, version `0.0`, saved with type `"invalid"`) are looked up in the index by identifier and folder name. Their installed runtime is unknown, so they never reach **IPC declared**: one whose plugin has an IPC build in the index is **Check: IPC build in index, confirm your installed version**, and one that is not in the index is **Check**.
- **IPC declared** needs your installed version to declare runtime `ipc` with a KiCad range that includes 11.0 and the KiCad version you chose (and, for a plugin in the index, the index to have an IPC build too). If the range leaves out the KiCad version you chose, or you chose KiCad 8.0, the row is **Check**. A plugin that is not in the official index (installed from a local file or another repository) is shown as **IPC declared (not in the official index)**, and the headline says it declares runtime "ipc" in your installed version's own metadata, never "in both the index and your installed version".
- If you choose your system, the newest IPC build declared for it (or for every system) is the one checked. With no IPC build for your system, the row is **No IPC build** for a SWIG install, an install whose runtime is unknown and a pasted plugin alike, because the Plugin and Content Manager on that system could not have installed the IPC build either. Only an installed copy that declares runtime `ipc` stays **Check** (the file and the system you chose do not add up). If you choose nothing, only IPC builds declared for every system count, and a plugin whose IPC builds are all OS-limited is **Check**.

## Data

- `data/data.json`: one row per plugin, with status, flags, versions, repository link, GitHub stars, last push, archived flag, open issue and PR titles that mention IPC, SWIG or KiCad 11 (IPC-2581 and similar standards are excluded), and the date each version first appeared.
- `data/history.json`: counts per day. Entries before the first nightly run are rebuilt from weekly snapshots of the index's git history (<https://gitlab.com/kicad/addons/repository>), judged by today's rule.
- `data/first-seen.json`: the first snapshot in which each plugin version appeared. Versions already present in the earliest snapshot (2025-01-03) are shown as "on or before".
- `alternatives.yaml`: hand-curated built-in features, IPC plugins, forks and PRs that may replace a plugin, each with a source link and a check date. `data/alternatives.json` is built from it.

The nightly job fetches `repository.kicad.org/repository.json` with KiCad 11's `Accept` header, then fetches the packages file it names and checks its sha256. It refuses to write anything if the hash does not match, the plugin count drops by half, or the tests fail. Every request has a timeout (90 seconds for the index files, 30 seconds per GitHub request). If GitHub keeps timing out, keeps returning server errors (5xx) or network errors such as a reset connection (three tries each), hits a long rate limit, or an issue search fails (for example with HTTP 422), the job still writes the index data, carries the old GitHub numbers or issue lists over and marks them as not fully refreshed; the board then names the date of the last GitHub fetch attempt instead of calling it a full fetch. Any other unexpected GitHub status (such as 401 for a bad token) still stops the run, and the page's stale-data banner appears after 3 days. The GitHub Pages deploy runs the tests first and does not deploy if they fail. The page shows a warning banner once the data is 3 or more days old. It works this out again on every **Check**, so a tab left open for days still warns, and the warning is then also the first line of the result and of **Copy as text**. The tests also require the packages file to be on a host the KiCad project runs (a `kicad.org` host or the KiCad group on gitlab.com), so a move inside KiCad's own infrastructure does not stop the nightly commit. The tests that look at the fresh data check its structure only, so wording in plugin descriptions or GitHub issue titles can never block the nightly commit; the page's own wording is tested on synthetic data.

The `data/` files contain facts (identifiers, names, versions, runtimes) and one-line descriptions taken from the KiCad official addon index. That index is published in a GPL-3.0 repository, so check its terms before you reuse `data/` outside this project.

## Limitations (honest list)

- **Declared, not tested.** An IPC build in the index can still fail. A SWIG plugin may already have a working IPC port on GitHub that is not in the index yet. The board shows open issues and PRs that mention IPC or SWIG, and known forks, separately for that reason.
- **KiCad 11 is not released.** The rule comes from KiCad master as of November 2026 and the comparison is against 11.0.0. If KiCad changes the rule before release, the board will be wrong until this code is updated.
- **Update advice is read from KiCad's source, not tested in KiCad.** The "uninstall and install that version" steps follow the Plugin and Content Manager's code on master; we have not clicked through them in every KiCad version. The advice depends on the KiCad version you choose (10.0 unless you change it), because the page cannot read it from `installed_packages.json`; a file from KiCad 9.0 checked with 10.0 chosen gets advice for 10.0 (the result's first line names the version used). Only major.minor is chosen, so an IPC build that declares a patch release (for example 9.0.3) gets a note to check your exact version.
- **Official index only.** Plugins from other PCM repositories, and plugins copied by hand into the `scripting/plugins` or `3rdparty/plugins` folders, are not on the board. Folders copied by hand into `3rdparty/plugins` show up in `installed_packages.json` as entries with no metadata; the check lists them as entries to check. Plugins in `scripting/plugins` are not in the file at all. On your own list, plugins installed from other repositories are judged by their own metadata and flagged.
- **GitHub only for stars and issues.** GitLab, Codeberg and other hosts get no star or issue data. The issue search only looks for open issues and PRs whose **titles** mention IPC, SWIG or KiCad 11. It does not find merged PRs, closed issues or forks. Known forks have to be added to `alternatives.yaml`.
- **Alternatives are curated by hand.** Each one is marked `covers: full` or `partial` with a check date. The list starts small (19 plugins), and pull requests are the way it grows.
- **Version dates are snapshot dates.** Before the first nightly run, a version's date is the first weekly snapshot it appeared in, not its release date.
- **Directory listings are matched by shape, and the rules err toward listing a line.** The formats listed above are recognised. A listing in another format or language, a terminal prompt line (`PS C:\...> dir`), PowerShell `Format-List` output, or a header whose path does not end in `plugins`, `3rdparty`, `scripting` or a KiCad version folder leaves those lines in the "could not match" block. That makes the "could not match" count larger than the number of real folders, but nothing there is counted as a plugin. Folder headers in cmd and PowerShell are recognised word for word from a fixed list. The tests cover English, German, French, Spanish, Italian, Portuguese, Dutch, Russian, Polish, Japanese and Chinese samples written from Windows' usual phrasing, not captured from every Windows language; a few more languages are in the list but untested. A cmd volume line whose volume label is a free word (not a plugin identifier, folder or one-word plugin name) is skipped as a header.
- **A path with single spaces in it is read as one path.** `C:\Users\Jo Smith\...\com_x` is one entry. In a line that mixes a path starting with `./` or `/` and a relative path without it, such as `./my_plugin plugins/com_x`, a word that ends in a folder-shaped name (letters or digits joined by `_`, `.` or `-`, like `my_plugin`) is checked on its own. A folder name with no such separator in that position (`./myplugin plugins/com_x`) is still read as part of one path ending in `com_x`; it shows only in that row's "You gave" text. Paste one folder per line if your list mixes path styles.
- **A paste is weaker than the file.** The page cannot see which version you installed from a paste, so no pasted plugin gets a calm result: the best is **Check: IPC build in index, confirm your installed version**. Listing formats other than the recognised ones (for example `ls -s`, `du`, or `Select-Object` with a date column) leave their extra columns as text we did not read, so their rows get a note quoting it. So do rows on a line that also holds an unknown folder name, as `ls` may print several folders per line; use `ls -1` or `dir /b` for one folder per line. The KiCad version is taken from a pasted version folder only when it has the folder shapes above; a renamed or unusual folder layout falls back to the version chosen in step 1, which is shown under the paste box.
- **A paste that mixes the file with anything else is refused, even harmless text.** A word such as "thanks" after the file, or a fence with another language name, gives the refusal and no results. That is on purpose (see above): paste the file on its own, or drop it.
- **The "Installed tab" steps follow KiCad's docs.** KiCad's manual says installed packages are listed in the Plugin and Content Manager's Installed tab, with a version table per package. We have not clicked through that tab in every KiCad version.
- **`ls -l` names with spaces need a date the page knows.** The name is read from after the time or year column when the line has a date such as `Nov 29 10:00`, `29. Nov 10:00`, `2026-11-29 10:00` or `11/29/2026 17:26`. With another date format, only the last word of a name with spaces is shown, still under "could not match".
- **Older browsers are not tested.** The page code uses JavaScript from about 2020 (optional chaining and Unicode regex classes), so it needs roughly Safari 13.1, Chrome 80 or Firefox 78 or newer; we have only run it in current browsers and in jsdom. It uses no regex lookbehind, so Safari before 16.4 can parse it. If the page code cannot load, the page shows an error banner and no counts, never a board.
- **Not covered yet:** reading the user plugins folder directly, closed or merged issues and PRs, other PCM repositories, footprint wizards and scripts installed outside the PCM, and a "watch this plugin" notification.

Changing your system or KiCad version re-checks whatever is in the box at that moment. Typing, pasting or dropping text into the box takes the old results down at once, with a note to click **Check**, so a result never sits under a box that holds something else.

Your system and KiCad version choices are saved in your browser's localStorage under the key `swig-cliff:v1:prefs`, so the page remembers them. Nothing else is stored. Your file and pasted text are never stored or sent.

## Feedback wanted

Are you a KiCad user, a plugin author or a forum helper? Please [open an issue](https://github.com/larcx-idea/swig-cliff/issues) and tell us about your use case. We especially want to hear about:

- a status that looks wrong (include the plugin identifier),
- an IPC fork, PR or built-in feature that replaces a plugin (or send a pull request to `alternatives.yaml`; see CONTRIBUTING.md),
- an `installed_packages.json` the check could not read (remove anything private first).

Built with AI agents (Claude Code) as part of the larcx-idea open-source factory. Reviewed by an independent agent before release; please report anything wrong.

Not affiliated with or endorsed by the KiCad project.

## License

MIT, see [LICENSE](LICENSE). Copyright larcx-idea contributors.
