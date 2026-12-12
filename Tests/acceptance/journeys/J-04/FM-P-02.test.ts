// J-04 slice of FM-P-02: DSM feedback detection, row-stochastic threshold, graph<->matrix bijection, reorder quality.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { core } from '../../lib/need.ts';
import { CYCLIC8, arrangement, clustered20, shuffle } from '../../lib/samples.ts';

const errCodes = (c: any, ir: any) => c.validate(ir).filter((d: any) => d.severity === 'error').map((d: any) => d.code);

test('J-04 (1) 8-node cyclic graph as DSM: topological reorder flags exactly the upper-triangle cells, one per cycle', async () => {
  const c = await core();
  const g = c.graph({ nodes: CYCLIC8.nodes, edges: CYCLIC8.edges.map(([from, to], i) => ({ id: `e${i + 1}`, from, to })) });
  const { order, matrix, feedback } = c.reorder({ ...c.toAdjacencyMatrix(g), kind: 'dsm' }, 'topological');
  assert.deepEqual([...order].sort(), [...CYCLIC8.nodes].sort());
  assert.deepEqual(matrix.rows, order);
  const upper: string[] = [];
  matrix.values.forEach((row: number[], i: number) => row.forEach((v, j) => { if (v !== 0 && j > i) upper.push(`${matrix.rows[i]}>${matrix.cols[j]}`); }));
  const fb = feedback.map((f: any) => `${f.row}>${f.col}`).sort();
  assert.deepEqual(fb, upper.sort(), 'feedback = every non-zero cell above the diagonal');
  assert.equal(fb.length, 2, 'minimum feedback set of two disjoint cycles');
  assert.equal(['b>c', 'c>d', 'd>b'].filter((e) => fb.includes(e)).length, 1);
  assert.equal(['f>g', 'g>f'].filter((e) => fb.includes(e)).length, 1);
});

test('J-04 (2) transition rows must sum to 1 within 1e-6: row sum 1.20 -> E_ROW_STOCHASTIC', async () => {
  const c = await core();
  const t = (row0: number[]) => c.matrix({ kind: 'transition', rows: ['Planner', 'Coder', 'Reviewer'], rowStochastic: true,
    values: [row0, [0.1, 0.2, 0.7], [0.15, 0.55, 0.3]] });
  assert.ok(errCodes(c, t([0.2, 0.8, 0.2])).includes('E_ROW_STOCHASTIC'), 'sum 1.20');
  assert.deepEqual(errCodes(c, t([0.2, 0.6, 0.2])), []);
  assert.deepEqual(errCodes(c, t([0.2, 0.6000005, 0.2])), [], 'within 1e-6');
  assert.ok(errCodes(c, t([0.2, 0.600002, 0.2])).includes('E_ROW_STOCHASTIC'), 'beyond 1e-6');
});

test('J-04 (3) toAdjacencyMatrix keeps every source edge id per cell; fromMatrixToGraph inverts it', async () => {
  const c = await core();
  const g = c.graph({ nodes: ['a', 'b', 'c'], edges: [{ id: 'p1', from: 'a', to: 'b', weight: 1 }, { id: 'p2', from: 'a', to: 'b', weight: 3 }, { id: 'q', from: 'b', to: 'c', weight: 2 }] });
  const m = c.toAdjacencyMatrix(g);
  assert.deepEqual([m.rows, m.cols], [['a', 'b', 'c'], ['a', 'b', 'c']]);
  assert.deepEqual(m.edgeIds[0][1], ['p1', 'p2']);
  assert.deepEqual(m.edgeIds[1][2], ['q']);
  assert.equal(m.values[0][1], 4, 'default aggregate sum');
  assert.deepEqual(['count', 'max', 'last'].map((aggregate) => c.toAdjacencyMatrix(g, { aggregate }).values[0][1]), [2, 3, 3]);
  const back = c.fromMatrixToGraph(m);
  const set = (gr: any) => gr.edges.map((e: any) => `${e.from}>${e.to}:${e.weight}`).sort();
  assert.deepEqual(set(back), ['a>b:4', 'b>c:2']);
  assert.deepEqual(back.nodes.map((n: any) => n.id ?? n), ['a', 'b', 'c']);
});

test('J-04 (4) 20-node clustered graph: rcm bandwidth and spectral arrangement cost are no worse than random orders', async () => {
  const c = await core();
  const { nodes, edges } = clustered20();
  const m = c.toAdjacencyMatrix(c.graph({ nodes, edges }));
  const random = Array.from({ length: 32 }, (_, s) => arrangement(shuffle(nodes, 100 + s), edges));
  const mean = (k: 'bandwidth' | 'cost') => random.reduce((a, r) => a + r[k], 0) / random.length;
  const rcm = c.reorder(m, 'rcm'), spectral = c.reorder(m, 'spectral');
  for (const r of [rcm, spectral]) assert.deepEqual([...r.order].sort(), [...nodes].sort());
  assert.ok(arrangement(rcm.order, edges).bandwidth <= mean('bandwidth'), `rcm bandwidth ${arrangement(rcm.order, edges).bandwidth} vs random ${mean('bandwidth')}`);
  assert.ok(arrangement(spectral.order, edges).cost <= mean('cost'), `spectral cost ${arrangement(spectral.order, edges).cost} vs random ${mean('cost')}`);
  assert.deepEqual(c.reorder(m, 'manual', { order: [...nodes].reverse() }).order, [...nodes].reverse());
});
