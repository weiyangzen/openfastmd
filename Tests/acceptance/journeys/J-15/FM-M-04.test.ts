// J-15 full journey (FM-M-04): the three search implementations (ui/, iOS, Android) agree with each other query by query.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pkg } from '../../lib/need.ts';
import { rankFixture } from '../../lib/repo.ts';
import { runProbe } from '../../lib/probe.ts';

test('J-15 full: identical top-k for every query across ui/, iOS and Android', async () => {
  const { createSearchIndex } = await pkg('@fastmd/history', 'FM-D-07', 'packages/endpoints/desktop/history');
  const fx = rankFixture(), idx = createSearchIndex(fx.documents);
  const ui = Object.fromEntries(fx.queries.map((q: any) => [q.id, idx.query(q.text, fx.spec.k).map((r: any) => r.id)]));
  const ios = runProbe('iosHistory', { op: 'rank', fixture: fx }).results;
  const android = runProbe('androidSearch', { op: 'rank', fixture: fx }).results;
  for (const q of fx.queries) assert.deepEqual([ios[q.id], android[q.id]], [ui[q.id], ui[q.id]], q.id);
});
