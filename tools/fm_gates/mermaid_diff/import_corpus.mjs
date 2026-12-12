#!/usr/bin/env node
// One-shot importer that (re)builds mallard/conformance/mermaid/ from a local checkout of the
// upstream repository at tag mermaid@11.14.0. Kept for provenance/reproducibility; gates never run it.
//
//   import_corpus.mjs <upstream-checkout> <conformance-dir> <upstream-commit-sha>
//
// Sources (all MIT, upstream-authored): syntax docs (```mermaid / ```mermaid-example blocks), demos
// (<pre class="mermaid">), cypress rendering specs and parser/diagram unit specs (string literals).
// Verdicts come from the pinned upstream parser itself: a sample is "accept" when mermaid.parse()
// accepts it and "reject" when it throws; rejects are taken only from upstream test files.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fingerprint, verdict, canon } from './upstream.mjs';

const [up, outDir, sha] = process.argv.slice(2);
if (!up || !outDir || !sha) { console.error('usage: import_corpus.mjs <upstream> <conformance-dir> <sha>'); process.exit(2); }
const IDS = new Set(readFileSync(join(outDir, '..', '..', 'Docs', 'refactor', 'canon', 'mermaid_gap_matrix.md'), 'utf8')
  .split('<!-- upstream-diagram-ids:begin -->')[1].split('<!-- upstream-diagram-ids:end -->')[0]
  .replace(/```\w*/g, ' ').split(/\s+/).filter(Boolean));
const MAX_ACCEPT = 12, MAX_REJECT = 8;
const nm = dirname(process.env.FM_MERMAID_DIR || join(outDir, '..', '..', 'ui', 'node_modules', 'mermaid'));
const acorn = await import(pathToFileURL(join(nm, 'acorn', 'dist', 'acorn.mjs')).href);

function walk(dir, pred, acc = []) {
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (name === 'node_modules' || name.startsWith('.')) continue;
    if (statSync(p).isDirectory()) walk(p, pred, acc); else if (pred(p)) acc.push(p);
  }
  return acc;
}
function dedent(t) {
  const lines = t.replace(/\r\n/g, '\n').replace(/^\n+/, '').replace(/\s+$/, '').split('\n');
  const ind = Math.min(...lines.filter((l) => l.trim()).map((l) => l.match(/^[ \t]*/)[0].length));
  return lines.map((l) => l.slice(Number.isFinite(ind) ? ind : 0)).join('\n') + '\n';
}
const lineOf = (text, idx) => text.slice(0, idx).split('\n').length;
const decodeHtml = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');

const cands = []; // {text, src, line, kind}
for (const f of walk(join(up, 'packages', 'mermaid', 'src', 'docs'), (p) => p.endsWith('.md'))) {
  const t = readFileSync(f, 'utf8');
  for (const m of t.matchAll(/^```(mermaid(?:-example|-nocode)?)[ \t]*\n([\s\S]*?)^```[ \t]*$/gm)) {
    cands.push({ text: dedent(m[2]), src: relative(up, f), line: lineOf(t, m.index) + 1, kind: 'docs' });
  }
}
for (const f of walk(join(up, 'demos'), (p) => p.endsWith('.html'))) {
  const t = readFileSync(f, 'utf8');
  for (const m of t.matchAll(/<pre class="mermaid"[^>]*>([\s\S]*?)<\/pre>/g)) {
    cands.push({ text: dedent(decodeHtml(m[1])), src: relative(up, f), line: lineOf(t, m.index), kind: 'demos' });
  }
}
const specFiles = [
  ...walk(join(up, 'cypress', 'integration', 'rendering'), (p) => /\.spec\.[jt]s$/.test(p)),
  ...walk(join(up, 'packages', 'mermaid', 'src', 'diagrams'), (p) => /\.spec\.[jt]s$/.test(p)),
  ...walk(join(up, 'packages', 'parser', 'tests'), (p) => /\.test\.ts$/.test(p)),
];
for (const f of specFiles) {
  let code = readFileSync(f, 'utf8');
  try { if (f.endsWith('.ts')) code = stripTypeScriptTypes(code, { mode: 'strip' }); } catch { continue; }
  let ast;
  try { ast = acorn.parse(code, { ecmaVersion: 'latest', sourceType: 'module', locations: true, allowHashBang: true }); } catch { continue; }
  const kind = f.includes('cypress') ? 'cypress' : 'spec';
  // Constant-fold `'a\n' + 'b' + `c`` chains (common in jison parser specs).
  const fold = (n) => {
    if (n.type === 'Literal' && typeof n.value === 'string') return n.value;
    if (n.type === 'TemplateLiteral' && n.expressions.length === 0) return n.quasis[0].value.cooked ?? null;
    if (n.type === 'BinaryExpression' && n.operator === '+') {
      const l = fold(n.left), r = l === null ? null : fold(n.right);
      return l === null || r === null ? null : l + r;
    }
    return null;
  };
  const visit = (node) => {
    if (!node || typeof node.type !== 'string') return;
    if (node.type === 'BinaryExpression' && node.operator === '+') {
      const s = fold(node);
      if (s !== null) { cands.push({ text: dedent(s), src: relative(up, f), line: node.loc.start.line, kind }); return; }
    }
    if (node.type === 'Literal' && typeof node.value === 'string' && node.value.length > 4) {
      cands.push({ text: dedent(node.value), src: relative(up, f), line: node.loc.start.line, kind });
    } else if (node.type === 'TemplateLiteral' && node.expressions.length === 0) {
      cands.push({ text: dedent(node.quasis[0].value.cooked ?? ''), src: relative(up, f), line: node.loc.start.line, kind });
    }
    for (const k of Object.keys(node)) {
      const v = node[k];
      if (Array.isArray(v)) v.forEach(visit); else if (v && typeof v === 'object' && k !== 'loc') visit(v);
    }
  };
  visit(ast);
}

const ORDER = { docs: 0, demos: 1, cypress: 2, spec: 3 };
cands.sort((a, b) => ORDER[a.kind] - ORDER[b.kind] || a.src.localeCompare(b.src) || a.line - b.line);
const seen = new Set();
const buckets = new Map([...IDS].map((id) => [id, { accept: [], reject: [] }]));
let unstable = 0;
for (const c of cands) {
  if (!c.text.trim() || c.text.length > 6000) continue;
  const h = createHash('sha256').update(c.text).digest('hex');
  if (seen.has(h)) continue;
  seen.add(h);
  const v = await verdict(c.text);
  if (!v.detected || !IDS.has(v.detected)) continue;
  const b = buckets.get(v.detected);
  if (v.accepted) {
    if (b.accept.length >= MAX_ACCEPT) continue;
    const f1 = canon(await fingerprint(c.text)), f2 = canon(await fingerprint(c.text));
    if (f1 !== f2) { unstable++; if (process.env.FM_IMPORT_DEBUG) console.error("unstable", v.detected, c.src, c.line); continue; }
    b.accept.push({ ...c, sha256: h, upstreamType: v.diagramType, detected: v.detected });
  } else if (c.kind === 'spec' || c.kind === 'cypress') {
    if (b.reject.length >= MAX_REJECT) continue;
    b.reject.push({ ...c, sha256: h, detected: v.detected, error: v.error });
  }
}

const base = join(outDir, 'mermaid');
rmSync(base, { recursive: true, force: true });
const provenance = {};
const diagrams = {};
for (const [id, b] of [...buckets.entries()].sort()) {
  diagrams[id] = [];
  for (const kind of ['accept', 'reject']) {
    b[kind].forEach((s, i) => {
      const rel = `mermaid/${id}/${kind}/${String(i + 1).padStart(3, '0')}.mmd`;
      mkdirSync(dirname(join(outDir, rel)), { recursive: true });
      writeFileSync(join(outDir, rel), s.text);
      diagrams[id].push(rel);
      provenance[rel] = { expect: kind, detected: s.detected, source: `${s.src}:${s.line}`, kind: s.kind, sha256: s.sha256,
        ...(s.error ? { upstream_error: s.error } : {}) };
    });
  }
}
writeFileSync(join(outDir, 'mermaid', 'provenance.json'), JSON.stringify({
  repository: 'https://github.com/mermaid-js/mermaid', tag: 'mermaid@11.14.0', commit: sha, files: provenance,
}, null, 1) + '\n');
// Only the `diagrams` key of the manifest is owned by this importer; the rest is hand-maintained.
const manPath = join(outDir, 'manifest.json');
let manifest = {};
try { manifest = JSON.parse(readFileSync(manPath, 'utf8')); } catch { manifest = {}; }
manifest.diagrams = diagrams;
// Two-level layout: one line per diagram id / topology type / error code keeps the manifest reviewable.
const two = (v) => (v && typeof v === 'object' && !Array.isArray(v)
  ? `{\n${Object.entries(v).map(([k, x]) => `  ${JSON.stringify(k)}: ${JSON.stringify(x)}`).join(',\n')}\n }`
  : JSON.stringify(v));
writeFileSync(manPath, `{\n${Object.entries(manifest).map(([k, v]) => ` ${JSON.stringify(k)}: ${two(v)}`).join(',\n')}\n}\n`);
const summary = Object.fromEntries([...buckets.entries()].map(([id, b]) => [id, `${b.accept.length}/${b.reject.length}`]));
console.log(JSON.stringify({ candidates: cands.length, unstable, accept_reject: summary }, null, 1));
