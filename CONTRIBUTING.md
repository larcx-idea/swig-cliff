# Contributing

Thank you for helping. The most useful contributions are:

1. **Alternatives.** Do you know an IPC fork, an open porting PR, another IPC plugin in the index or a built-in KiCad feature that replaces a plugin? Add it to `alternatives.yaml`.
2. **Wrong statuses.** If a status looks wrong, open an issue with the plugin identifier and what you expected. Statuses come from what authors declare in the official index, so a fix often belongs in the plugin's own metadata ([KiCad addon metadata repository](https://gitlab.com/kicad/addons/metadata)).
3. **Unreadable files.** If the check could not read your `installed_packages.json`, open an issue with the error and your OS and KiCad version. Remove anything private first.

## Adding an alternative

Edit only `alternatives.yaml`. CI validates it and the site rebuilds `data/alternatives.json` from it. Each entry needs:

- `kind`: `built-in`, `ipc-plugin` (with `identifier`), `fork`, `pr` or `other`
- `name`, `url` (https), `source` (https link that backs the claim), `covers` (`full` or `partial`), `checked` (YYYY-MM-DD; today in your own time zone is fine, a later date fails CI), and an optional `note`

Use `partial` unless the alternative really does the whole job. Say what is missing in `note`. Please do not add closed-source tools, and do not describe anything as "safe" or "ready".

To check your change locally:

```bash
npm ci
node scripts/build-alternatives.mjs   # validates and rebuilds data/alternatives.json
npm test
```

## Code

- `js/core.mjs`: classification, file parsing and wording, shared by the page and the scripts. No DOM, no network.
- `js/app.mjs`: the page. It renders with `textContent` only. Text that comes from outside the app (index names and descriptions, GitHub issue titles, `alternatives.yaml`, the user's file) goes in an element marked `data-ext`, so the tests can check the app's own wording without tripping over what authors write.
- `scripts/`: the nightly data job, the history backfill and the alternatives builder.
- `test/`: `node --test`, with synthetic fixtures (not copies of the real index).

The rule for new output: anything that could reassure a user must come from structured metadata, and missing or contradictory data must show as "check". Free text can only add cautions. Please add a test for every new path that could make a plugin look better than it is.
