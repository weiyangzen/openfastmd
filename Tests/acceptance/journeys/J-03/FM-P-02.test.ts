// J-03 slice of FM-P-02: tree invariants on builder IR (Merkle digests, extra edges in the adjacency projection).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { core } from '../../lib/need.ts';
import { sha } from '../../lib/sources.ts';

function merkleIr(c: any, tamper: boolean) {
  const a = sha('alpha'), b = sha('beta'), x = sha('gamma'), mid = sha(b + x);
  const d = (h: string) => ({ digest: `sha256:${h}` });
  return c.tree({ mode: 'merkle', root: { id: 'root', attrs: d(sha(a + mid)), children: [{ id: 'a', attrs: d(a) },
    { id: 'mid', attrs: d(mid), children: [{ id: 'b', attrs: d(tamper ? sha('evil') : b) }, { id: 'x', attrs: d(x) }] }] } });
}

test('J-03 core validate: consistent Merkle tree is clean, one tampered leaf gives E_MERKLE_MISMATCH', async () => {
  const c = await core();
  assert.deepEqual(c.validate(merkleIr(c, false)).filter((d: any) => d.severity === 'error'), []);
  assert.ok(c.validate(merkleIr(c, true)).some((d: any) => d.code === 'E_MERKLE_MISMATCH' && d.severity === 'error'));
});

test('J-03 spanning tree: tree edges and back/cross edges all appear in the adjacency projection', async () => {
  const c = await core();
  const t = c.tree({ root: { id: 'app', children: [{ id: 'ui', children: [{ id: 'bridge' }] }, { id: 'core', children: [{ id: 'ir' }] }] },
    extraEdges: [{ kind: 'back', from: 'bridge', to: 'app' }, { kind: 'cross', from: 'bridge', to: 'ir' }] });
  const m = c.toAdjacencyMatrix(t);
  const nz = (f: string, to: string) => m.values[m.rows.indexOf(f)][m.cols.indexOf(to)] !== 0;
  for (const [f, to] of [['app', 'ui'], ['ui', 'bridge'], ['app', 'core'], ['core', 'ir'], ['bridge', 'app'], ['bridge', 'ir']]) assert.ok(nz(f, to), `${f}->${to}`);
  assert.equal(m.values.flat().filter((v: number) => v !== 0).length, 6);
});
