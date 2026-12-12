// Host probes (API_CONTRACT.md section 4): the oracle and its inputs live here; the host only executes them.
import assert from 'node:assert/strict';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { GOLDEN_DOCS, ROOT, fences, fixture, golden, rankFixture, run, tail, tmp } from './repo.ts';

const swift = (pkgPath: string, filter: string) => ({ cmd: 'swift', args: ['test', '--package-path', pkgPath, '--filter', filter] });
const cargo = (crate: string) => ({ cmd: 'cargo', args: ['test', '--offline', '-p', crate, 'fastmd_probe'] });
const gradle = (test: string) => ({ cmd: join(ROOT, 'android', 'gradlew'), cwd: join(ROOT, 'android'),
  args: ['--offline', '--console=plain', '-q', ':core:testDebugUnitTest', '--tests', test, '--rerun'] });
export const PROBES: Record<string, { cmd: string; args: string[]; cwd?: string; owner: string }> = {
  macos: { ...swift('apps/macos', 'FastMDTests.ProbeTests'), owner: 'FM-D-01' },
  tauri: { ...cargo('fastmd-desktop-tauri'), owner: 'FM-D-03' },
  platform: { ...cargo('fastmd-platform'), owner: 'FM-D-03' },
  windows: { ...cargo('fastmd-platform-windows'), owner: 'FM-D-04' },
  linux: { ...cargo('fastmd-platform-linux-nautilus'), owner: 'FM-D-05' },
  ios: { ...swift('ios', 'FastMDMobileCoreTests.ProbeTests'), owner: 'FM-B-01' },
  iosHistory: { ...swift('ios', 'FastMDMobileHistoryTests.ProbeTests'), owner: 'FM-B-04' },
  android: { ...gradle('com.fastmd.mobile.core.ProbeTest'), owner: 'FM-B-02' },
  androidSearch: { ...gradle('com.fastmd.mobile.core.search.ProbeTest'), owner: 'FM-B-05' },
};

export function runProbe(key: string, input: unknown): any {
  const p = PROBES[key];
  const d = tmp('fm09-probe-');
  const inPath = join(d, 'in.json'), outPath = join(d, 'out.json');
  writeFileSync(inPath, JSON.stringify(input));
  const r = run(p.cmd, p.args, { cwd: p.cwd ?? ROOT, env: { FASTMD_PROBE_IN: inPath, FASTMD_PROBE_OUT: outPath }, timeout: 40 * 60_000 });
  const label = `probe ${key} (owner ${p.owner}: ${p.cmd.split('/').pop()} ${p.args.join(' ')})`;
  const absent = /No tests found for given includes|no tests? (?:matched|to run)/i.test(r.out) ? ': the probe test is missing (API_CONTRACT.md section 4)' : '';
  if (r.status !== 0) throw new Error(`${label} exited ${r.status}${absent}\n${tail(r.out)}`);
  if (!existsSync(outPath)) throw new Error(`${label} wrote no FASTMD_PROBE_OUT: the probe test is missing (API_CONTRACT.md section 4)`);
  return JSON.parse(readFileSync(outPath, 'utf8'));
}

export function assertWire(key: string) {
  const { cases } = fixture('wire_cases.json');
  const got = runProbe(key, { op: 'wire', cases: cases.map(({ name, kind, value }: any) => ({ name, kind, value })) });
  const byName = new Map((got.cases ?? []).map((c: any) => [c.name, c.valid]));
  assert.deepEqual(cases.filter((c: any) => byName.get(c.name) !== c.valid).map((c: any) => `${c.name}: expected ${c.valid ? 'valid' : 'invalid'}`), []);
}

export function assertFences(key: string) {
  const documents = GOLDEN_DOCS.map((name) => ({ name, markdown: golden(name) }));
  const got = runProbe(key, { op: 'fences', documents });
  for (const d of documents) {
    const want = fences(d.markdown).map(({ lang, startLine, endLine }) => ({ lang, startLine, endLine }));
    const have = (got.documents ?? []).find((x: any) => x.name === d.name)?.fences;
    assert.deepEqual(have, want, `${key} fences of ${d.name}`);
  }
}

export function assertRank(key: string) {
  const fx = rankFixture();
  const got = runProbe(key, { op: 'rank', fixture: fx });
  for (const q of fx.queries) assert.deepEqual(got.results?.[q.id], q.expected, `${key} top-${fx.spec.k} for ${q.id} ${JSON.stringify(q.text)}`);
}

/** Trigger contract over the shared scenarios; `linux`: keys are never consumed and preview requests are forwarded unless single local .md. */
export function assertTrigger(key: string, linux = false) {
  const fx = fixture('trigger_scenarios.json');
  const scenarios = linux ? [...fx.keyboard, ...fx.previewRequest] : fx.keyboard;
  const got = runProbe(key, { op: 'trigger', scenarios: scenarios.map(({ expect, ...s }: any) => s) });
  const problems: string[] = [];
  for (const s of scenarios) {
    const g = (got.scenarios ?? []).find((x: any) => x.name === s.name);
    if (!g) { problems.push(`${s.name}: no result`); continue; }
    const want = linux && !s.name.startsWith('nautilus-') ? s.expect.outcomes.map((o: string) => (o === 'none' ? 'none' : 'pass')) : s.expect.outcomes;
    const have = (g.decisions ?? []).map((x: any) => x.outcome);
    if (JSON.stringify(have) !== JSON.stringify(want)) problems.push(`${s.name}: outcomes ${JSON.stringify(have)} != ${JSON.stringify(want)}`);
    if (g.triggerInstalled !== s.expect.triggerInstalled) problems.push(`${s.name}: triggerInstalled ${g.triggerInstalled}`);
    if ('fileReads' in s.expect && g.fileReads !== s.expect.fileReads) problems.push(`${s.name}: fileReads ${g.fileReads} != ${s.expect.fileReads}`);
  }
  assert.deepEqual(problems, []);
}

/** Save contract: a matching fingerprint applies the line edit; any mismatch is a conflict that leaves the disk untouched. */
export function assertSave(key: string) {
  const text = golden('studio_metadata.md'), fp = { mtimeMs: 1767225600000, byteSize: Buffer.byteLength(text) };
  const edit = { startLine: 3, endLine: 4, lines: ['Saved by the host probe.'] };
  const want = [...text.split('\n')]; want.splice(2, 1, ...edit.lines);
  const cases = [{ name: 'match', text, edit, expectedFingerprint: fp, diskFingerprint: fp, want: ['saved', want.join('\n')] },
    { name: 'mtime-moved', text, edit, expectedFingerprint: fp, diskFingerprint: { ...fp, mtimeMs: fp.mtimeMs + 5 }, want: ['conflict', text] },
    { name: 'size-moved', text, edit, expectedFingerprint: fp, diskFingerprint: { ...fp, byteSize: fp.byteSize + 1 }, want: ['conflict', text] }];
  const got = runProbe(key, { op: 'save', cases: cases.map(({ want: _w, ...c }) => c) });
  for (const c of cases) {
    const g = (got.cases ?? []).find((x: any) => x.name === c.name);
    assert.deepEqual([g?.status, g?.text], c.want, `${key} save ${c.name}`);
  }
}
