// The FM-M-02 shared guards and the pinned upstream referee, reused as oracles (same semantics as the gates).
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, run, tmp, writeFiles } from './repo.ts';

const G = join(ROOT, 'tools', 'fm_gates', 'guards');
export const guard = (name: string, ...args: string[]) => run('python3', [join(G, name), ...args]);
/** artifact_chroma over the given artifacts: status 0 = every colour has chroma 0. */
export const chroma = (files: Record<string, string>) => guard('artifact_chroma', writeFiles(files));
export const isMonochrome = (name: string, text: string) => chroma({ [name]: text }).status === 0;
export const csp = (policy: string) =>
  guard('offline_csp_check', writeFiles({ 'shell.html': `<!doctype html><html><head><meta http-equiv="Content-Security-Policy" content="${policy}"></head><body></body></html>` }));
export const closedSymbols = (files: Record<string, string>) => guard('closed_symbol_scan', writeFiles(files));

const DIFFER = join(ROOT, 'tools', 'fm_gates', 'mermaid_diff', 'differ.mjs');
/** Upstream differential (mermaid@11.14.0): { equal, report }. */
export function upstreamEqual(original: string, roundtripped: string): { equal: boolean; report: string } {
  const d = tmp();
  writeFileSync(join(d, 'a.mmd'), original);
  writeFileSync(join(d, 'b.mmd'), roundtripped);
  const r = run('node', [DIFFER, join(d, 'a.mmd'), join(d, 'b.mmd')]);
  return { equal: r.status === 0, report: r.out.slice(0, 1500) };
}
export function upstreamVerdicts(texts: string[]): any[] {
  const d = tmp();
  const files = texts.map((t, i) => { const f = join(d, `${i}.mmd`); writeFileSync(f, t); return f; });
  const r = run('node', [DIFFER, '--verdict', ...files]);
  if (r.status !== 0) throw new Error(`upstream referee unavailable: ${r.out.slice(0, 400)}`);
  return JSON.parse(r.stdout).verdicts;
}
