#!/usr/bin/env node
// Conformance driver for Mallard Mermaid dialect families (FM-MC-01..04).
//
//   family_roundtrip.mjs <entry.ts> <upstream-id>...
//
// <entry.ts> must export (contract in tools/fm_gates/item_contracts.md):
//   diagramIds: string[]                                     upstream ids the entry handles
//   parse(source: string): { ir, diagnostics: {code, severity, line, column, message}[] }
//   serialize(ir): string
// For every corpus file of every requested id (mallard/conformance/manifest.json):
//   accept/*  parse has no error diagnostic; S1 = serialize(ir); upstream differ(original, S1) is equal;
//             serialize(parse(S1).ir) === S1 (byte idempotence).
//   reject/*  parse returns >= 1 error diagnostic with integer line >= 1 and column >= 1.
//
//   family_roundtrip.mjs --aliases <entry.ts>
// Forward aliases (radar, venn, treeView, treeview, wardley, fishbone; canon/mermaid_gap_matrix.md
// section 0) built from corpus samples: no error, a W_ALIAS_NOT_UPSTREAM diagnostic, the alias keyword
// survives serialization and, normalised back to the upstream keyword, the upstream differ is equal.
// Unknown diagrams (zenuml, eventmodeling, swimlane, agentflow, usecase, cynefin): no error, a
// W_UNKNOWN_DIAGRAM diagnostic and byte-identical serialization (opaque lossless passthrough).
// Exit 0 only when every file passes; prints a JSON summary. Loaded with Node >= 22.18 type stripping.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { compare, repoRoot } from './upstream.mjs';

const aliasMode = process.argv[2] === '--aliases';
const [entry, ...ids] = process.argv.slice(aliasMode ? 3 : 2);
if (!entry || (!aliasMode && ids.length === 0)) {
  process.stderr.write('usage: family_roundtrip.mjs <entry.ts> <upstream-id>...\n');
  process.exit(2);
}
const base = join(repoRoot, 'mallard', 'conformance');
const manifest = JSON.parse(readFileSync(join(base, 'manifest.json'), 'utf8'));
const isPos = (n) => Number.isInteger(n) && n >= 1;
const errorsOf = (r) => (Array.isArray(r && r.diagnostics) ? r.diagnostics : []).filter((d) => d && d.severity === 'error');

const failures = [];
const stats = {};
let mod;
try {
  mod = await import(pathToFileURL(resolve(entry)).href);
} catch (e) {
  process.stdout.write(JSON.stringify({ ok: false, error: `cannot import ${entry}: ${e && e.message}` }) + '\n');
  process.exit(1);
}
for (const fn of ['parse', 'serialize']) if (typeof mod[fn] !== 'function') failures.push({ entry, problem: `missing export ${fn}()` });
if (!Array.isArray(mod.diagramIds)) failures.push({ entry, problem: 'missing export diagramIds[]' });

// Index of the diagram keyword line (after optional frontmatter, blank and %% lines).
function keywordLine(lines) {
  let i = 0;
  if (lines[0] && lines[0].trim() === '---') { i = 1; while (i < lines.length && lines[i].trim() !== '---') i++; i++; }
  while (i < lines.length && (!lines[i].trim() || lines[i].trim().startsWith('%%'))) i++;
  return i;
}
const swapKeyword = (text, from, to) => {
  const lines = text.split('\n'); const k = keywordLine(lines);
  if (k >= lines.length || !lines[k].trimStart().startsWith(from)) return null;
  lines[k] = lines[k].replace(from, to); return lines.join('\n');
};
const hasCode = (r, code) => (Array.isArray(r && r.diagnostics) ? r.diagnostics : []).some((d) => d && d.code === code);
if (aliasMode && !failures.length) {
  const ALIASES = [['radar', 'radar-beta', 'radar'], ['venn', 'venn-beta', 'venn'], ['treeView', 'treeView-beta', 'treeView'],
    ['treeView', 'treeView-beta', 'treeview'], ['wardley-beta', 'wardley-beta', 'wardley'], ['ishikawa', 'ishikawa', 'fishbone']];
  for (const [id, upKw, alias] of ALIASES) {
    const rel = (manifest.diagrams[id] || []).find((f) => f.includes('/accept/') && swapKeyword(readFileSync(join(base, f), 'utf8'), upKw, alias));
    const fail = (problem, detail) => failures.push({ alias, problem, ...(detail ? { detail } : {}) });
    if (!rel) { fail(`no corpus sample of ${id} starting with ${upKw}`); continue; }
    const orig = readFileSync(join(base, rel), 'utf8');
    const text = swapKeyword(orig, upKw, alias);
    try {
      const r = mod.parse(text);
      if (errorsOf(r).length) { fail('alias produced errors', errorsOf(r).slice(0, 2)); continue; }
      if (!hasCode(r, 'W_ALIAS_NOT_UPSTREAM')) fail('missing W_ALIAS_NOT_UPSTREAM');
      const out = mod.serialize(r.ir);
      const back = swapKeyword(out, alias, upKw);
      if (!back) { fail('serialization did not keep the alias keyword'); continue; }
      const rep = await compare(orig, back);
      if (!rep.equal) fail('upstream differential mismatch after alias round trip', rep.differences.slice(0, 2));
    } catch (e) { fail('threw', String(e && e.message)); }
  }
  for (const kw of ['zenuml', 'eventmodeling', 'swimlane', 'agentflow', 'usecase', 'cynefin']) {
    const text = `${kw}\n  title Opaque sample\n  A->>B: keep me verbatim\n  %% trailing comment\n`;
    try {
      const r = mod.parse(text);
      if (errorsOf(r).length) failures.push({ unknown: kw, problem: 'unknown diagram produced errors' });
      else if (!hasCode(r, 'W_UNKNOWN_DIAGRAM')) failures.push({ unknown: kw, problem: 'missing W_UNKNOWN_DIAGRAM' });
      else if (mod.serialize(r.ir) !== text) failures.push({ unknown: kw, problem: 'opaque passthrough is not byte-identical' });
    } catch (e) { failures.push({ unknown: kw, problem: `threw ${e && e.message}` }); }
  }
}

for (const id of failures.length || aliasMode ? [] : ids) {
  const files = manifest.diagrams[id];
  stats[id] = { accept: 0, reject: 0, failed: 0 };
  if (!Array.isArray(files) || files.length === 0) { failures.push({ id, problem: 'no corpus files in manifest' }); continue; }
  if (!mod.diagramIds.includes(id)) failures.push({ id, problem: 'id not listed in diagramIds' });
  for (const rel of files) {
    const text = readFileSync(join(base, rel), 'utf8');
    const kind = rel.split('/')[2];
    const fail = (problem, detail) => { stats[id].failed++; failures.push({ file: rel, problem, ...(detail ? { detail } : {}) }); };
    let r;
    try { r = mod.parse(text); } catch (e) { fail('parse threw', String(e && e.message)); continue; }
    stats[id][kind]++;
    if (kind === 'reject') {
      const errs = errorsOf(r);
      if (errs.length === 0) fail('upstream rejects this input but parse reported no error diagnostic');
      else if (!errs.some((d) => isPos(d.line) && isPos(d.column))) fail('error diagnostic lacks line/column');
      continue;
    }
    const errs = errorsOf(r);
    if (errs.length) { fail('upstream accepts this input but parse reported errors', errs.slice(0, 3)); continue; }
    let s1, s2;
    try { s1 = mod.serialize(r.ir); } catch (e) { fail('serialize threw', String(e && e.message)); continue; }
    if (typeof s1 !== 'string') { fail('serialize did not return a string'); continue; }
    const rep = await compare(text, s1);
    if (!rep.equal) { fail('upstream differential mismatch after round trip', rep.differences.slice(0, 3)); continue; }
    try { s2 = mod.serialize(mod.parse(s1).ir); } catch (e) { fail('second round trip threw', String(e && e.message)); continue; }
    if (s2 !== s1) fail('serialize(parse(S1)) is not byte-identical to S1');
  }
}
const ok = failures.length === 0;
process.stdout.write(JSON.stringify({ ok, entry, stats, failures: failures.slice(0, 40), failureCount: failures.length }, null, 1) + '\n');
process.exit(ok ? 0 : 1);
