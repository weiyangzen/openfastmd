// FM-M-09 self-test: run.sh semantics on a synthetic registry, and the real registry's coverage of the stack.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { A, ROOT, tmp } from '../lib/repo.ts';

const TS = '.' + 'ts';
function runner(dir: string | null, ...args: string[]) {
  const env: Record<string, string | undefined> = { ...process.env, FM_ACCEPTANCE_DIR: dir ?? '' };
  delete env.NODE_TEST_CONTEXT;
  const r = spawnSync('bash', [join(A, 'run.sh'), ...args], { cwd: ROOT, env, encoding: 'utf8' });
  return { status: r.status, out: `${r.stdout}${r.stderr}` };
}
function synthetic(files: Record<string, string>, items: Record<string, string[]>, journeys: Record<string, string> = { 'J-01': 'demo journey' }) {
  const d = tmp('fm09-runner-');
  for (const [f, body] of Object.entries(files)) { mkdirSync(dirname(join(d, f)), { recursive: true }); writeFileSync(join(d, f), `import { test } from 'node:test';\n${body}\n`); }
  writeFileSync(join(d, 'slices.json'), JSON.stringify({ journeys, items }));
  return d;
}
const f = (dir: string, name: string) => `${dir}/${name}.test${TS}`;
const BODIES = { pass: "test('ok', () => {});", fail: "test('bad', () => { throw new Error('boom'); });", skip: "test.skip('later', () => {});",
  todo: "test.todo('someday');", none: '// no tests here' };

test('run.sh exit codes: pass 0; fail, skip, todo and zero tests 1; journey aggregates its files', () => {
  const files = { [f('journeys/J-01', 'FM-X-01')]: BODIES.pass, [f('journeys/J-01', 'FM-X-02')]: BODIES.fail,
    [f('selftest', 'FM-X-03')]: BODIES.skip, [f('selftest', 'FM-X-04')]: BODIES.todo, [f('selftest', 'FM-X-05')]: BODIES.none };
  const d = synthetic(files, { 'FM-X-01': [f('journeys/J-01', 'FM-X-01')], 'FM-X-02': [f('journeys/J-01', 'FM-X-02')],
    'FM-X-03': [f('selftest', 'FM-X-03')], 'FM-X-04': [f('selftest', 'FM-X-04')], 'FM-X-05': [f('selftest', 'FM-X-05')] });
  const want: [string[], number, RegExp][] = [[['--slice', 'FM-X-01'], 0, /PASS \(1 tests, 1 passed\)/], [['--slice', 'FM-X-02'], 1, /FAIL/],
    [['--slice', 'FM-X-03'], 1, /skipped 1/], [['--slice', 'FM-X-04'], 1, /todo 1/], [["--slice", "FM-X-05"], 1, /no test registered in selftest\/FM-X-05/],
    [['--journey', 'J-01'], 1, /journey J-01: 2 test file/], [['--list'], 0, /journey J-01\s+demo journey[\s\S]*slice FM-X-05/]];
  for (const [args, code, rx] of want) { const r = runner(d, ...args); assert.equal(r.status, code, `${args.join(' ')}\n${r.out}`); assert.match(r.out, rx, args.join(' ')); }
});

test('run.sh refuses unknown ids, bad usage and inconsistent registries with exit 2', () => {
  const ok = synthetic({ [f('journeys/J-01', 'FM-X-01')]: BODIES.pass }, { 'FM-X-01': [f('journeys/J-01', 'FM-X-01')] });
  for (const [args, rx] of [[['--slice', 'FM-Z-99'], /unknown item id/], [['--journey', 'J-17'], /unknown journey/], [[], /usage/], [['--slice'], /usage/], [['--everything'], /usage/]] as [string[], RegExp][]) {
    const r = runner(ok, ...args); assert.equal(r.status, 2, args.join(' ')); assert.match(r.out, rx);
  }
  const cases: [Record<string, string>, Record<string, string[]>, RegExp][] = [
    [{ [f('journeys/J-01', 'FM-X-01')]: BODIES.pass, [f('journeys/J-01', 'stray')]: BODIES.pass }, { 'FM-X-01': [f('journeys/J-01', 'FM-X-01')] }, /not registered/],
    [{ [f('journeys/J-01', 'FM-X-01')]: BODIES.pass }, { 'FM-X-01': [f('journeys/J-01', 'FM-X-01')], 'FM-X-02': [] }, /never empty/],
    [{ [f('journeys/J-01', 'FM-X-01')]: BODIES.pass }, { 'FM-X-01': [f('journeys/J-01', 'FM-X-01'), f('journeys/J-01', 'gone')] }, /registered test file missing/],
    [{ [f('selftest', 'FM-X-01')]: BODIES.pass }, { 'FM-X-01': [f('selftest', 'FM-X-01')] }, /journey J-01 has no tests/]];
  for (const [files, items, rx] of cases) { const r = runner(synthetic(files, items), '--list'); assert.equal(r.status, 2, r.out); assert.match(r.out, rx); }
});

test('real registry: J-01..J-16 each have tests and every stack item except FM-M-01/02/03 has a slice', () => {
  const r = runner(null, '--list');
  assert.equal(r.status, 0, r.out);
  for (let j = 1; j <= 16; j++) assert.match(r.out, new RegExp(`^journey J-${String(j).padStart(2, '0')} .*:: \\S`, 'm'));
  const items = readdirSync(join(ROOT, 'verify', 'gates', 'fm')).map((x) => x.replace(/\.sh$/, '')).filter((x) => !['FM-M-01', 'FM-M-02', 'FM-M-03'].includes(x));
  assert.equal(items.length, 40);
  assert.deepEqual(items.filter((i) => !new RegExp(`^slice ${i} +:: \\S`, 'm').test(r.out)), []);
});
