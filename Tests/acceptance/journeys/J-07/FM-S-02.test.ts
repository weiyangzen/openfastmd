// J-07 slice of FM-S-02: absorbed geometry core lays out canonical IR deterministically, orthogonally, without overlap or clipping.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { core } from '../../lib/need.ts';
import { closedMod } from '../../lib/repo.ts';

function assertLayout(L: any, ids: string[], label: string) {
  assert.deepEqual(L.nodes.map((n: any) => n.id).sort(), [...ids].sort(), label);
  const b = L.bounds;
  for (const n of L.nodes) assert.ok(n.x >= b.x && n.y >= b.y && n.x + n.width <= b.x + b.width && n.y + n.height <= b.y + b.height, `${label}: ${n.id} clipped`);
  for (const [i, p] of L.nodes.entries()) for (const q of L.nodes.slice(i + 1))
    assert.ok(p.x + p.width <= q.x || q.x + q.width <= p.x || p.y + p.height <= q.y || q.y + q.height <= p.y, `${label}: ${p.id}/${q.id} overlap`);
}
const onBorder = (n: any, [x, y]: number[]) => x >= n.x - 1 && x <= n.x + n.width + 1 && y >= n.y - 1 && y <= n.y + n.height + 1
  && (Math.abs(x - n.x) <= 1 || Math.abs(x - n.x - n.width) <= 1 || Math.abs(y - n.y) <= 1 || Math.abs(y - n.y - n.height) <= 1);

test('J-07 layoutGraph: deterministic, orthogonal routes anchored on node borders, no overlap, nothing clipped', async () => {
  const c = await core(), g = await closedMod('layout-geometry', 'FM-S-02');
  assert.ok(g.interactiveFamilies.includes('flowchart'));
  const ir = c.graph({ nodes: ['plan', 'gate', 'ship', 'archive', 'db'], edges: [{ id: 'a', from: 'plan', to: 'gate' }, { id: 'b', from: 'gate', to: 'ship' },
    { id: 'c', from: 'gate', to: 'plan' }, { id: 'd', from: 'ship', to: 'archive' }, { id: 'e', from: 'gate', to: 'db' }] });
  const L = g.layoutGraph(ir);
  assert.deepEqual(g.layoutGraph(ir), L);
  assertLayout(L, ['plan', 'gate', 'ship', 'archive', 'db'], 'graph');
  const node = (id: string) => L.nodes.find((n: any) => n.id === id);
  for (const e of ir.edges) {
    const r = L.edges.find((x: any) => x.id === e.id);
    assert.ok(r && r.points.length >= 2, e.id);
    r.points.slice(1).forEach((p: number[], i: number) => assert.ok(p[0] === r.points[i][0] || p[1] === r.points[i][1], `${e.id}: not orthogonal`));
    assert.ok(onBorder(node(e.from), r.points[0]) && onBorder(node(e.to), r.points.at(-1)), `${e.id}: endpoints not anchored`);
  }
});
