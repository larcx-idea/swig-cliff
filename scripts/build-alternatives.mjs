#!/usr/bin/env node
// Validate alternatives.yaml and write data/alternatives.json for the page.
//   node scripts/build-alternatives.mjs           # validate + write
//   node scripts/build-alternatives.mjs --check   # validate; exit 1 if the JSON is stale

import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import yaml from 'js-yaml';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KINDS = new Set(['built-in', 'ipc-plugin', 'fork', 'pr', 'other']);
const COVERS = new Set(['full', 'partial']);
const FIELDS = new Set(['kind', 'name', 'url', 'source', 'covers', 'note', 'checked', 'identifier']);
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function isHttps(u) {
  try {
    const x = new URL(u);
    return x.protocol === 'https:' && !!x.hostname && !/\s/.test(u);
  } catch {
    return false;
  }
}

function isDate(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

/**
 * The latest calendar date anywhere on Earth at `nowMs` (UTC+14, Kiribati), so a contributor
 * who writes their own local date as "checked" never fails the future-date check.
 */
export function latestLocalDate(nowMs = Date.now()) {
  return new Date(nowMs + 14 * 3600e3).toISOString().slice(0, 10);
}

/** Returns { errors, warnings, json }. `knownIds` (optional) are plugin identifiers in the index. */
export function validateAlternatives(doc, { knownIds = null, today = latestLocalDate() } = {}) {
  const errors = [];
  const warnings = [];
  const out = {};
  if (!doc || typeof doc !== 'object' || !doc.plugins || typeof doc.plugins !== 'object' || Array.isArray(doc.plugins)) {
    return { errors: ['Top level needs a "plugins:" mapping of identifier -> list.'], warnings, json: null };
  }
  for (const key of Object.keys(doc)) {
    if (key !== 'plugins' && !key.startsWith('x-')) errors.push(`Unknown top-level key "${key}" (only "plugins" and x- anchors are allowed).`);
  }
  for (const [id, list] of Object.entries(doc.plugins)) {
    const where = `plugins.${id}`;
    if (!ID_RE.test(id)) errors.push(`${where}: not a valid package identifier.`);
    if (knownIds && !knownIds.has(id)) warnings.push(`${where}: not a plugin in the current index (delisted or typo?).`);
    if (!Array.isArray(list) || list.length === 0) {
      errors.push(`${where}: needs a non-empty list of alternatives.`);
      continue;
    }
    const alts = [];
    list.forEach((a, i) => {
      const w = `${where}[${i}]`;
      if (!a || typeof a !== 'object' || Array.isArray(a)) {
        errors.push(`${w}: must be a mapping.`);
        return;
      }
      for (const k of Object.keys(a)) if (!FIELDS.has(k)) errors.push(`${w}: unknown field "${k}".`);
      if (!KINDS.has(a.kind)) errors.push(`${w}: kind must be one of ${[...KINDS].join(', ')}.`);
      if (typeof a.name !== 'string' || !a.name.trim() || a.name.length > 120) errors.push(`${w}: name must be 1-120 characters.`);
      if (!isHttps(a.url)) errors.push(`${w}: url must be an https link.`);
      if (!isHttps(a.source)) errors.push(`${w}: source must be an https link that backs the claim.`);
      if (!COVERS.has(a.covers)) errors.push(`${w}: covers must be "full" or "partial".`);
      if (a.note !== undefined && (typeof a.note !== 'string' || a.note.length > 600)) errors.push(`${w}: note must be text up to 600 characters.`);
      if (!isDate(a.checked)) errors.push(`${w}: checked must be a real date written YYYY-MM-DD.`);
      else if (a.checked > today) errors.push(`${w}: checked date ${a.checked} is in the future.`);
      if (a.kind === 'ipc-plugin') {
        if (typeof a.identifier !== 'string' || !ID_RE.test(a.identifier)) errors.push(`${w}: ipc-plugin needs the alternative's index identifier.`);
        else if (a.identifier === id) errors.push(`${w}: a plugin cannot be its own alternative.`);
        else if (knownIds && !knownIds.has(a.identifier)) warnings.push(`${w}: ${a.identifier} is not a plugin in the current index.`);
      } else if (a.identifier !== undefined) {
        errors.push(`${w}: identifier is only for kind ipc-plugin.`);
      }
      const clean = { kind: a.kind, name: String(a.name ?? '').trim(), url: a.url, source: a.source, covers: a.covers, checked: a.checked };
      if (a.identifier) clean.identifier = a.identifier;
      if (a.note) clean.note = a.note.trim().replace(/\s+/g, ' ');
      alts.push(clean);
    });
    out[id] = alts;
  }
  const sorted = Object.fromEntries(Object.keys(out).sort().map((k) => [k, out[k]]));
  return { errors, warnings, json: { source: 'alternatives.yaml', plugins: sorted } };
}

export async function loadAlternatives(file) {
  const text = await readFile(file, 'utf8');
  return yaml.load(text, { schema: yaml.CORE_SCHEMA, json: false });
}

async function main() {
  const check = process.argv.includes('--check');
  const yamlFile = path.join(ROOT, 'alternatives.yaml');
  const outFile = path.join(ROOT, 'data', 'alternatives.json');
  const dataFile = path.join(ROOT, 'data', 'data.json');
  let doc;
  try {
    doc = await loadAlternatives(yamlFile);
  } catch (e) {
    console.error(`alternatives.yaml is not valid YAML: ${e.message}`);
    process.exit(1);
  }
  let knownIds = null;
  if (existsSync(dataFile)) {
    const data = JSON.parse(await readFile(dataFile, 'utf8'));
    knownIds = new Set(data.plugins.map((p) => p.identifier));
  }
  const { errors, warnings, json } = validateAlternatives(doc, { knownIds });
  for (const w of warnings) console.warn(`warning: ${w}`);
  if (errors.length) {
    for (const e of errors) console.error(`error: ${e}`);
    process.exit(1);
  }
  const text = JSON.stringify(json, null, 1) + '\n';
  const n = Object.keys(json.plugins).length;
  if (check) {
    const current = existsSync(outFile) ? await readFile(outFile, 'utf8') : '';
    if (current !== text) {
      console.error('data/alternatives.json is out of date. Run: npm run build:alternatives');
      process.exit(1);
    }
    console.log(`alternatives.yaml is valid (${n} plugins) and data/alternatives.json is up to date.`);
    return;
  }
  await writeFile(outFile, text);
  console.log(`Wrote data/alternatives.json (${n} plugins).`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
