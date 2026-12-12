#!/usr/bin/env node
// Conformance driver for Mallard topology dialect families (FM-MT-01..04).
//
//   topology_corpus.mjs <entry.ts> <type>...
//
// <entry.ts> exports diagramIds[], parse(source) -> { ir, diagnostics[] }, serialize(ir) -> string
// (contract in tools/fm_gates/item_contracts.md). For every corpus file of every requested type
// (mallard/conformance/manifest.json "topology"):
//   valid/*    no error diagnostic; S1 = serialize(ir) parses without error; serialize(parse(S1).ir) === S1.
//   invalid/*  diagnostics contain {code: <manifest topology_expect>, severity: "error"} with line/column >= 1.
// Exit 0 only when every file passes; prints a JSON summary. No upstream referee exists for these types.
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const [entry, ...types] = process.argv.slice(2);
if (!entry || types.length === 0) {
  process.stderr.write('usage: topology_corpus.mjs <entry.ts> <type>...\n');
  process.exit(2);
}
const base = join(root, 'mallard', 'conformance');
const manifest = JSON.parse(readFileSync(join(base, 'manifest.json'), 'utf8'));
const isPos = (n) => Number.isInteger(n) && n >= 1;
const diags = (r) => (Array.isArray(r && r.diagnostics) ? r.diagnostics : []).filter(Boolean);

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

for (const type of failures.length ? [] : types) {
  const rec = manifest.topology[type];
  stats[type] = { valid: 0, invalid: 0, failed: 0 };
  if (!rec) { failures.push({ type, problem: 'type missing from manifest' }); continue; }
  if (!mod.diagramIds.includes(type)) failures.push({ type, problem: 'type not listed in diagramIds' });
  for (const kind of ['valid', 'invalid']) {
    for (const rel of rec[kind]) {
      const text = readFileSync(join(base, rel), 'utf8');
      const fail = (problem, detail) => { stats[type].failed++; failures.push({ file: rel, problem, ...(detail ? { detail } : {}) }); };
      let r;
      try { r = mod.parse(text); } catch (e) { fail('parse threw', String(e && e.message)); continue; }
      stats[type][kind]++;
      const errs = diags(r).filter((d) => d.severity === 'error');
      if (kind === 'invalid') {
        const want = manifest.topology_expect[rel];
        const hit = errs.find((d) => d.code === want);
        if (!hit) fail(`expected error ${want}`, diags(r).slice(0, 4));
        else if (!(isPos(hit.line) && isPos(hit.column))) fail(`${want} lacks line/column`);
        continue;
      }
      if (errs.length) { fail('valid sample produced errors', errs.slice(0, 3)); continue; }
      try {
        const s1 = mod.serialize(r.ir);
        const r1 = mod.parse(s1);
        if (diags(r1).some((d) => d.severity === 'error')) { fail('serialized text does not re-parse cleanly'); continue; }
        if (mod.serialize(r1.ir) !== s1) fail('serialize(parse(S1)) is not byte-identical to S1');
      } catch (e) { fail('round trip threw', String(e && e.message)); }
    }
  }
}
const ok = failures.length === 0;
process.stdout.write(JSON.stringify({ ok, entry, stats, failures: failures.slice(0, 40), failureCount: failures.length }, null, 1) + '\n');
process.exit(ok ? 0 : 1);
