// Mermaid dialect family slice (J-01/J-02): golden fences of the family's upstream ids + one upstream reject
// sample per id, judged by the pinned upstream referee.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mod } from './need.ts';
import { GOLDEN_DOCS, fences, golden, manifest, read } from './repo.ts';
import { upstreamEqual } from './guards.ts';

const errors = (r: any) => (r?.diagnostics ?? []).filter((d: any) => d.severity === 'error');

export function roundTrip(m: any, text: string, label: string) {
  const r = m.parse(text);
  assert.deepEqual(errors(r), [], `${label}: upstream accepts it, parse must not report errors`);
  const s1 = m.serialize(r.ir);
  const u = upstreamEqual(text, s1);
  assert.ok(u.equal, `${label}: upstream sees a different diagram after the round trip\n${u.report}`);
  assert.equal(m.serialize(m.parse(s1).ir), s1, `${label}: serialize(parse(S1)) must be byte-identical`);
  return s1;
}

export function familyTests(dir: string, owner: string, ids: string[]) {
  const load = () => mod(dir, owner);
  test(`${owner} entry exports diagramIds/parse/serialize covering ${ids.length} upstream ids`, async () => {
    const m = await load();
    assert.equal(typeof m.parse, 'function'); assert.equal(typeof m.serialize, 'function');
    assert.deepEqual(ids.filter((i) => !m.diagramIds?.includes(i)), []);
  });
  test(`${owner} golden fences round-trip losslessly (upstream referee)`, async () => {
    const m = await load();
    const all = GOLDEN_DOCS.flatMap((d) => fences(golden(d), ['mermaid']));
    const mine = all.filter((f) => ids.includes(f.marker?.split(':')[1] ?? '') || (f.marker === 'j01-superset' && ids.includes('flowchart-v2')));
    assert.ok(mine.length >= ids.length, `golden fences for ${ids.join(' ')}`);
    for (const f of mine) roundTrip(m, f.source, f.marker!);
  });
  test(`${owner} upstream reject samples yield error diagnostics with line/column`, async () => {
    const m = await load(), man = manifest();
    for (const id of ids) {
      const rel = man.diagrams[id].find((f: string) => f.includes('/reject/'));
      if (!rel) continue;
      const errs = errors(m.parse(read(`mallard/conformance/${rel}`)));
      assert.ok(errs.some((d: any) => d.line >= 1 && d.column >= 1), `${rel}: needs an error with line/column`);
    }
  });
}
