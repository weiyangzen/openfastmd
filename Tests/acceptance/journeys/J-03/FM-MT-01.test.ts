// J-03 slice of FM-MT-01: the five tree kinds, Merkle tamper detection, parallel(m/n) bounds, lossless round trip.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mod } from '../../lib/need.ts';
import { J03, PARALLEL_4_OF_3, merkle } from '../../lib/sources.ts';

const trees = () => mod('mallard/dialects/topology/src/trees', 'FM-MT-01');
const errs = (r: any) => r.diagnostics.filter((d: any) => d.severity === 'error');

test('J-03 trees entry declares tree, behaviorTree and searchTree; aliases bt/mcts/tot/proofTree parse', async () => {
  const m = await trees();
  assert.deepEqual(['tree', 'behaviorTree', 'searchTree'].filter((t) => !m.diagramIds.includes(t)), []);
  for (const text of ['bt LR\n  root: seq "R"\n    a: act "A"', 'mcts TD\n  s0 "Root" [N=1, status=active]', 'tot TD\n  t0 "Q" [N=1, status=expanded]'])
    assert.deepEqual(errs(m.parse(text)), [], text);
});

for (const s of J03) {
  test(`J-03 ${s.name}: no error, byte-idempotent round trip, semantics kept`, async () => {
    const m = await trees();
    const r = m.parse(s.text);
    assert.deepEqual(errs(r), []);
    const s1 = m.serialize(r.ir);
    assert.equal(m.serialize(m.parse(s1).ir), s1);
    assert.deepEqual(s.keep.filter((rx) => !rx.test(s1)).map(String), [], s1);
  });
}

test('J-03 tampering one Merkle leaf reports E_MERKLE_MISMATCH with a source position', async () => {
  const m = await trees();
  assert.deepEqual(errs(m.parse(merkle())).map((d: any) => d.code), []);
  const bad = errs(m.parse(merkle(true))).filter((d: any) => d.code === 'E_MERKLE_MISMATCH');
  assert.ok(bad.length >= 1 && bad.every((d: any) => d.line >= 3 && d.column >= 1), JSON.stringify(bad));
});

test('J-03 behaviorTree parallel(4/3) is rejected with E_BT_PARALLEL_THRESHOLD on line 2', async () => {
  const bad = errs((await trees()).parse(PARALLEL_4_OF_3));
  assert.ok(bad.some((d: any) => d.code === 'E_BT_PARALLEL_THRESHOLD' && d.line === 2), JSON.stringify(bad));
});
