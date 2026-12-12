// J-01 full journey (FM-M-04): the assembled @mallard/meta parses and re-serialises the superset losslessly.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pkg } from '../../lib/need.ts';
import { goldenFence, manifest } from '../../lib/repo.ts';
import { roundTrip } from '../../lib/family.ts';
import { SURVIVORS } from '../../lib/sources.ts';

test('J-01 full: @mallard/meta round trip of the superset is lossless and idempotent', async () => {
  const meta = await pkg('@mallard/meta', 'FM-M-04', 'mallard/meta');
  const s1 = roundTrip(meta, goldenFence('j01-superset').source, 'j01-superset');
  assert.deepEqual(SURVIVORS.filter(([, rx]) => !rx.test(s1)).map(([n]) => n), []);
  const want = [...Object.keys(manifest().diagrams), ...Object.keys(manifest().topology)];
  assert.deepEqual(want.filter((id) => !meta.diagramIds.includes(id)), []);
});
