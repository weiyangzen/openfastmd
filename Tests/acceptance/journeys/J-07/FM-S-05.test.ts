// J-07 slice of FM-S-05: polychrome topology layouts for the 7 types, with matrix orders computed by @mallard/core.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { core } from '../../lib/need.ts';
import { closedMod } from '../../lib/repo.ts';
import { clustered20, topologies } from '../../lib/samples.ts';

const ids = (ir: any) => ir.type === 'matrix' ? ir.rows : (ir.nodes ?? []).map((n: any) => n.id ?? n);

test('J-07 every topology lays out inside its bounds without overlap', async () => {
  const c = await core(), t = await closedMod('topology-layouts', 'FM-S-05');
  for (const [name, ir] of Object.entries(topologies(c))) {
    const L = t.layoutTopology(ir);
    assert.ok(L.nodes.length >= 2, name);
    for (const n of L.nodes) assert.ok(n.x >= L.bounds.x && n.y >= L.bounds.y && n.x + n.width <= L.bounds.x + L.bounds.width && n.y + n.height <= L.bounds.y + L.bounds.height, `${name}: ${n.id}`);
    for (const [i, p] of L.nodes.entries()) for (const q of L.nodes.slice(i + 1))
      assert.ok(p.x + p.width <= q.x || q.x + q.width <= p.x || p.y + p.height <= q.y || q.y + q.height <= p.y, `${name}: ${p.id}/${q.id}`);
    if (ids(ir).length) assert.ok(ids(ir).every((id: string) => L.nodes.some((n: any) => n.id === id)), name);
  }
});

test('J-07 matrix reorder animations use @mallard/core orders (no closed re-implementation)', async () => {
  const c = await core(), t = await closedMod('topology-layouts', 'FM-S-05');
  const { nodes, edges } = clustered20();
  const m = c.toAdjacencyMatrix(c.graph({ nodes, edges }));
  for (const kind of ['topological', 'rcm', 'spectral']) assert.deepEqual(t.layoutTopology(m, { order: kind }).order, c.reorder(m, kind).order, kind);
});
