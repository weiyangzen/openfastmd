// Headless loader for the pinned upstream mermaid (mermaid@11.14.0) plus a deterministic
// semantic fingerprint (nodes / edges / subgraphs / other facts) extracted from the upstream db.
//
// Resolution (no network, never installs):
//   FM_MERMAID_DIR  directory of the mermaid package (default: the first of <repo>/node_modules,
//                   <repo>/mallard/node_modules, <repo>/ui/node_modules holding mermaid; version must be the pin)
//   FM_JSDOM_DIR    directory of the jsdom package   (default: sibling of the mermaid package)
// jsdom is used only to give DOMPurify/mermaid a `window`/`document`; nothing is rendered.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const PIN = '11.14.0';
const here = dirname(fileURLToPath(import.meta.url));
export const repoRoot = resolve(here, '..', '..', '..');

function pkgDir(envName, fallbacks) {
  const fallback = [].concat(fallbacks).find((d) => existsSync(join(d, 'package.json'))) || [].concat(fallbacks)[0];
  const dir = process.env[envName] ? resolve(process.env[envName]) : fallback;
  if (!existsSync(join(dir, 'package.json'))) {
    throw new Error(`${envName}: no package at ${dir} (this tool never installs packages)`);
  }
  return dir;
}

let mermaid = null;
export async function loadMermaid() {
  if (mermaid) return mermaid;
  const mdir = pkgDir('FM_MERMAID_DIR', ['', 'mallard', 'ui'].map((d) => join(repoRoot, d, 'node_modules', 'mermaid')));
  const version = JSON.parse(readFileSync(join(mdir, 'package.json'), 'utf8')).version;
  if (version !== PIN) throw new Error(`upstream mermaid at ${mdir} is ${version}, pin is ${PIN}`);
  const jdir = pkgDir('FM_JSDOM_DIR', join(dirname(mdir), 'jsdom'));
  const { JSDOM } = await import(pathToFileURL(join(jdir, 'lib', 'api.js')).href);
  const dom = new JSDOM('<!doctype html><html><body></body></html>', { pretendToBeVisual: true });
  for (const key of ['window', 'document', 'DOMParser', 'Element', 'HTMLElement', 'SVGElement', 'Node', 'Option']) {
    if (globalThis[key] === undefined) {
      Object.defineProperty(globalThis, key, {
        value: key === 'window' ? dom.window : dom.window[key], configurable: true, writable: true,
      });
    }
  }
  const mod = await import(pathToFileURL(join(mdir, 'dist', 'mermaid.core.mjs')).href);
  mermaid = mod.default;
  mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', logLevel: 5 });
  return mermaid;
}

// Accept/reject verdict of the pinned upstream parser.
// `detected` is upstream detectType(text) without site config, i.e. the keyword-level detector id
// that canon/mermaid_gap_matrix.md section 0 enumerates (graph -> flowchart, flowchart -> flowchart-v2,
// stateDiagram -> state, classDiagram -> class); `diagramType` is what parse() resolved under the
// default site config.
export async function verdict(text) {
  const m = await loadMermaid();
  let detected = null;
  try { detected = m.detectType(text); } catch { /* unknown diagram */ }
  try {
    const r = await m.parse(text);
    return { accepted: true, detected, diagramType: r.diagramType };
  } catch (e) {
    return { accepted: false, detected, diagramType: null, error: String(e && e.message || e).split('\n')[0].slice(0, 200) };
  }
}

// ---------- canonical JSON of db facts ----------
const VOLATILE = new Set(['domId', 'padding', 'look', 'cssCompiledStyles', 'labelStyle', 'thickness',
  'interpolate', 'rx', 'ry', 'width', 'height', 'x', 'y', 'arrowheadStyle', 'labelpos', 'config']);
// Upstream-generated identifiers that differ between two parses of the same text are normalised:
// gitGraph auto commit ids `<seq>-<7 random hex>`, block auto ids `id-<random>-<counter>[-<n>]`
// and numeric per-process counters stored in `id`.
const AUTO_ID = /^(\d+)-[0-9a-f]{7}$/;
const BLOCK_ID = /^id-[0-9a-z]+-\d+(-\d+)?$/;
const norm = (s) => (AUTO_ID.test(s) ? s.replace(AUTO_ID, '$1-<auto>') : BLOCK_ID.test(s) ? 'id-<auto>' : s);
function sanitize(v, seen = new WeakSet(), depth = 0) {
  if (depth > 12) return '<deep>';
  if (typeof v === 'string') return norm(v);
  if (v === null || typeof v === 'boolean') return v;
  if (typeof v === 'number') return Number.isFinite(v) ? v : String(v);
  if (typeof v === 'bigint') return String(v);
  if (typeof v === 'undefined' || typeof v === 'function' || typeof v === 'symbol') return undefined;
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? 'Invalid Date' : v.toISOString();
  if (typeof v.nodeType === 'number') return '<dom>';
  if (seen.has(v)) return '<cycle>';
  seen.add(v);
  let out;
  if (v instanceof Map) out = Object.fromEntries([...v.entries()].map(([k, x]) => [norm(String(k)), sanitize(x, seen, depth + 1)]));
  else if (v instanceof Set) out = [...v].map((x) => sanitize(x, seen, depth + 1));
  else if (Array.isArray(v)) out = v.map((x) => sanitize(x, seen, depth + 1));
  else {
    out = {};
    for (const k of Object.keys(v).sort()) {
      if (VOLATILE.has(k) || (k === 'id' && typeof v[k] === 'number')) continue;
      const s = sanitize(v[k], seen, depth + 1);
      if (s !== undefined) out[norm(k)] = s;
    }
  }
  seen.delete(v);
  return out;
}
export const canon = (v) => JSON.stringify(sanitize(v));

function getters(db) {
  const names = new Set();
  for (let o = db; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) {
    for (const k of Object.getOwnPropertyNames(o)) {
      if (/^get[A-Z]/.test(k) && typeof db[k] === 'function' && db[k].length === 0
          && !/^get(Config|Styles?|Direction(s)?Map|Accessible|Common|Logger|ClassCounter)/.test(k)) names.add(k);
    }
  }
  return [...names].sort();
}

// Structural fingerprint: {type, nodes[], edges[], subgraphs[], facts{}} with sorted, canonical entries.
export async function fingerprint(text) {
  const m = await loadMermaid();
  const v = await verdict(text);
  if (!v.accepted) return { accepted: false, detected: v.detected, diagramType: null, error: v.error };
  const diagram = await m.mermaidAPI.getDiagramFromText(text);
  const db = diagram.db;
  const nodes = [], edges = [], subgraphs = [], facts = {};
  if (typeof db.getData === 'function') {
    let data = null;
    try { data = db.getData(); } catch { data = null; }
    if (data && Array.isArray(data.nodes)) {
      const groups = new Map();
      for (const n of data.nodes) {
        const rec = { id: String(n.id), label: n.label ?? null, shape: n.shape ?? null, parentId: n.parentId ?? null,
          cssClasses: typeof n.cssClasses === 'string' ? n.cssClasses.trim().split(/\s+/).sort().join(' ') : null,
          cssStyles: n.cssStyles ?? null, type: n.type ?? null };
        if (n.isGroup) groups.set(rec.id, { ...rec, members: [] }); else nodes.push(canon(rec));
      }
      for (const n of data.nodes) if (n.parentId && groups.has(String(n.parentId))) groups.get(String(n.parentId)).members.push(String(n.id));
      for (const g of groups.values()) { g.members.sort(); subgraphs.push(canon(g)); }
      for (const e of data.edges || []) {
        edges.push(canon({ start: e.start ?? null, end: e.end ?? null, label: e.label ?? null, type: e.type ?? null,
          arrowTypeStart: e.arrowTypeStart ?? null, arrowTypeEnd: e.arrowTypeEnd ?? null, pattern: e.pattern ?? null,
          stroke: e.stroke ?? null, classes: e.classes ?? null, style: e.style ?? null }));
      }
    }
  }
  for (const g of getters(db)) {
    if (g === 'getData') continue;
    try { facts[g] = sanitize(db[g]()); } catch { facts[g] = '<throws>'; }
  }
  nodes.sort(); edges.sort(); subgraphs.sort();
  return { accepted: true, detected: v.detected, diagramType: v.diagramType, nodes, edges, subgraphs, facts: JSON.parse(canon(facts)) };
}

function diffList(a, b) {
  const count = (xs) => xs.reduce((m, x) => m.set(x, (m.get(x) || 0) + 1), new Map());
  const ca = count(a), cb = count(b);
  const missing = [], extra = [];
  for (const [k, n] of ca) for (let i = (cb.get(k) || 0); i < n; i++) missing.push(JSON.parse(k));
  for (const [k, n] of cb) for (let i = (ca.get(k) || 0); i < n; i++) extra.push(JSON.parse(k));
  return { missing, extra };
}

// Differential report between an original and a round-tripped text (upstream is the referee).
export async function compare(original, roundtripped) {
  const a = await fingerprint(original);
  const b = await fingerprint(roundtripped);
  const report = { upstream: `mermaid@${PIN}`, equal: true, differences: [] };
  const differ = (what, detail) => { report.equal = false; report.differences.push({ what, ...detail }); };
  if (a.accepted !== b.accepted) {
    differ('verdict', { original: a.accepted ? 'accept' : 'reject', roundtripped: b.accepted ? 'accept' : 'reject',
      error: a.error || b.error });
  } else if (a.accepted) {
    if (a.diagramType !== b.diagramType || a.detected !== b.detected) {
      differ('diagramType', { original: [a.detected, a.diagramType], roundtripped: [b.detected, b.diagramType] });
    }
    for (const key of ['nodes', 'edges', 'subgraphs']) {
      const d = diffList(a[key], b[key]);
      if (d.missing.length || d.extra.length) differ(key, d);
    }
    for (const k of [...new Set([...Object.keys(a.facts), ...Object.keys(b.facts)])].sort()) {
      const x = JSON.stringify(a.facts[k]), y = JSON.stringify(b.facts[k]);
      if (x !== y) differ(`facts.${k}`, { original: (x || 'undefined').slice(0, 400), roundtripped: (y || 'undefined').slice(0, 400) });
    }
    report.counts = { nodes: a.nodes.length, edges: a.edges.length, subgraphs: a.subgraphs.length };
  }
  report.verdict = a.accepted ? 'accept' : 'reject';
  report.detected = a.detected;
  report.diagramType = a.diagramType;
  return report;
}
