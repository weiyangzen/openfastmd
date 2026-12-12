// J-03 full journey (FM-M-04): the assembled @mallard/meta handles the five tree kinds end to end.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pkg } from '../../lib/need.ts';
import { J03, PARALLEL_4_OF_3, merkle } from '../../lib/sources.ts';

test('J-03 full: five tree kinds round-trip; tamper and parallel(4/3) are refused', async () => {
  const meta = await pkg('@mallard/meta', 'FM-M-04', 'mallard/meta');
  const errs = (t: string) => meta.parse(t).diagnostics.filter((d: any) => d.severity === 'error').map((d: any) => d.code);
  for (const s of J03) {
    assert.deepEqual(errs(s.text), [], s.name);
    const s1 = meta.serialize(meta.parse(s.text).ir);
    assert.equal(meta.serialize(meta.parse(s1).ir), s1, s.name);
  }
  assert.ok(errs(merkle(true)).includes('E_MERKLE_MISMATCH'));
  assert.ok(errs(PARALLEL_4_OF_3).includes('E_BT_PARALLEL_THRESHOLD'));
});
