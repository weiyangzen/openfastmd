// J-04 full journey (FM-M-04): a Mermaid architecture flowchart parsed by @mallard/meta projects to a DSM with exact feedback.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { core, pkg } from '../../lib/need.ts';
import { CYCLIC8 } from '../../lib/samples.ts';

test('J-04 full: dialect IR -> toAdjacencyMatrix -> topological reorder finds the two feedback edges; ids trace back to source', async () => {
  const meta = await pkg('@mallard/meta', 'FM-M-04', 'mallard/meta');
  const c = await core();
  const src = ['flowchart LR', ...CYCLIC8.edges.map(([f, t], i) => `  ${f} e${i + 1}@--> ${t}`)].join('\n');
  const r = meta.parse(src);
  assert.deepEqual(r.diagnostics.filter((d: any) => d.severity === 'error'), []);
  const m = c.toAdjacencyMatrix(r.ir);
  assert.deepEqual([...m.rows].sort(), [...CYCLIC8.nodes].sort());
  assert.deepEqual(m.edgeIds.flat(2).sort(), CYCLIC8.edges.map((_, i) => `e${i + 1}`).sort());
  assert.equal(c.reorder({ ...m, kind: 'dsm' }, 'topological').feedback.length, 2);
});
