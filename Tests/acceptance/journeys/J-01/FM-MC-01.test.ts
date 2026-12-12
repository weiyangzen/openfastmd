// J-01 slice of FM-MC-01: the shared-grammar superset flowchart survives parse -> serialize -> parse.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mod } from '../../lib/need.ts';
import { goldenFence } from '../../lib/repo.ts';
import { roundTrip } from '../../lib/family.ts';
import { SURVIVORS } from '../../lib/sources.ts';

test('J-01 superset flowchart: upstream sees the same nodes/edges/subgraphs after the round trip; byte-idempotent; nothing dropped', async () => {
  const m = await mod('mallard/dialects/mermaid-compat/src/graph-family', 'FM-MC-01');
  const s1 = roundTrip(m, goldenFence('j01-superset').source, 'j01-superset');
  assert.deepEqual(SURVIVORS.filter(([, rx]) => !rx.test(s1)).map(([n]) => `silently dropped: ${n}`), []);
});
