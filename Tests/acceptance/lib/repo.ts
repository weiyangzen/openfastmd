// Repository data access for the journeys: golden documents, fixtures, release manifests, processes.
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { ROOT, mod } from './need.ts';

export { ROOT };
export const A = join(ROOT, 'Tests', 'acceptance');
export const read = (rel: string) => readFileSync(join(ROOT, rel), 'utf8');
export const json = (rel: string) => JSON.parse(read(rel));
export const golden = (name: string) => readFileSync(join(A, 'golden', name), 'utf8');
export const fixture = (name: string) => JSON.parse(readFileSync(join(A, 'fixtures', name), 'utf8'));
export const rankFixture = () => JSON.parse(golden('search_rank_fixture.json'));
export const GOLDEN_DOCS = ['mermaid_all_ids.md', 'agent_topologies.md', 'studio_metadata.md'];
export const manifest = () => json('mallard/conformance/manifest.json');
export const identity = () => json('release/identity.json');
export const version = () => read('VERSION').trim();
export const shipCells = (): any[] => json('release/matrix.json').cells.filter((c: any) => c.status === 'ship');
export const tmp = (tag = 'fm09-') => mkdtempSync(join(tmpdir(), tag));
export const lines = (s: string) => s.split('\n');

export type Fence = { marker: string | null; lang: string; startLine: number; endLine: number; source: string };
/** Independent oracle: backtick/tilde fences whose info string is exactly one of `langs` (1-based, inclusive lines). */
export function fences(md: string, langs = ['mermaid', 'mallard']): Fence[] {
  const ls = lines(md);
  const out: Fence[] = [];
  for (let i = 0; i < ls.length; i++) {
    const open = /^(`{3,}|~{3,})\s*([^`\s]*)\s*$/.exec(ls[i]);
    if (!open) continue;
    let j = i + 1;
    while (j < ls.length && !(ls[j].trim().startsWith(open[1]) && /^(`+|~+)$/.test(ls[j].trim()))) j++;
    const marker = /^<!-- golden:(\S+)/.exec(ls[i - 1] ?? '')?.[1] ?? null;
    if (langs.includes(open[2])) out.push({ marker, lang: open[2], startLine: i + 1, endLine: j + 1, source: ls.slice(i + 1, j).join('\n') });
    i = j;
  }
  return out;
}
export function goldenFence(marker: string): Fence & { doc: string; text: string } {
  for (const doc of GOLDEN_DOCS) {
    const text = golden(doc);
    const f = fences(text).find((x) => x.marker === marker);
    if (f) return { ...f, doc, text };
  }
  throw new Error(`golden fence ${marker} not found`);
}

export type Run = { status: number; out: string; stdout: string };
export function run(cmd: string, args: string[], o: { cwd?: string; env?: Record<string, string>; input?: string; timeout?: number } = {}): Run {
  const r = spawnSync(cmd, args, { cwd: o.cwd ?? ROOT, env: { ...process.env, ...(o.env ?? {}) }, input: o.input, encoding: 'utf8',
    timeout: o.timeout ?? 20 * 60_000, maxBuffer: 256 * 1024 * 1024 });
  if (r.error) return { status: 127, out: `${cmd}: ${r.error.message}`, stdout: '' };
  return { status: r.status ?? 1, out: `${r.stdout ?? ''}${r.stderr ?? ''}`, stdout: r.stdout ?? '' };
}
export const tail = (s: string, n = 12) => s.trim().split('\n').slice(-n).join('\n');
export function mustRun(what: string, cmd: string, args: string[], o: Parameters<typeof run>[2] = {}): Run {
  const r = run(cmd, args, o);
  if (r.status !== 0) throw new Error(`${what}: \`${cmd} ${args.join(' ')}\` exited ${r.status}\n${tail(r.out)}`);
  return r;
}
export const gitFiles = (...paths: string[]) => run('git', ['ls-files', '--', ...paths]).stdout.split('\n').filter(Boolean);

/** The closed leaf root and package name, derived at run time (never written in the open tree). */
export function closedLeaf(): string {
  const p = join(ROOT, 'Docs', 'refactor', 'blueprint_stack.json');
  if (!existsSync(p)) throw new Error('closed edition absent (open projection): closed slices run only in the private hub repository');
  return JSON.parse(readFileSync(p, 'utf8')).boundaries.leaf_roots['closed-studio'];
}
export const closedPackageName = () => '@fastmd' + '-closed/' + basename(closedLeaf());
export const closedEditionName = () => '@fastmd' + '-closed/edition';
export const closedMod = (sub: string, owner: string) => Promise.resolve().then(() => mod(`${closedLeaf()}/src/${sub}`, owner));
/** WCAG 2 contrast ratio of two #rrggbb colours. */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => { const [r, g, bl] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)); return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

export function writeFiles(files: Record<string, string>): string {
  const d = tmp();
  for (const [name, text] of Object.entries(files)) writeFileSync(join(d, name), text);
  return d;
}
/** Every text file below a directory (relative path -> text), skipping node_modules and binaries. */
export function walkText(dir: string, base = dir, out: Record<string, string> = {}): Record<string, string> {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules' && e.name !== '.git') walkText(p, base, out); continue; }
    const buf = readFileSync(p);
    if (!buf.subarray(0, 8000).includes(0)) out[p.slice(base.length + 1)] = buf.toString('utf8');
  }
  return out;
}
/** Half-open 1-based line splice: the oracle for SourcePatch / DocumentEdit. */
export const splice = (text: string, e: { startLine: number; endLine: number; lines: string[] }) => {
  const ls = lines(text); ls.splice(e.startLine - 1, e.endLine - e.startLine, ...e.lines); return ls.join('\n');
};
/** Resolves when `fn` throws or rejects with `err.code === code`. */
export async function failsWith(fn: () => unknown, code: string, what = code) {
  let err: any = null;
  try { await fn(); } catch (e) { err = e; }
  if (!err) throw new Error(`${what}: expected failure ${code}, got success`);
  if (err.code !== code) throw new Error(`${what}: expected ${code}, got ${err.code ?? err.message}`);
}
/** Body of a fence source: everything after its frontmatter block. */
export const bodyOf = (source: string) => source.replace(/^---\n[\s\S]*?\n---\n/, '');
