import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  behaviorTree,
  dag,
  fromIncidenceMatrix,
  fromMatrixToGraph,
  graph,
  hypergraph,
  matrix,
  petriNet,
  reorder,
  searchTree,
  toAdjacencyMatrix,
  toIncidenceMatrix,
  toLeviBipartite,
  tree,
  wiringDiagram,
} from './index.ts';

test('builders produce plain JSON-serialisable IR with expected defaults', () => {
  const g = graph({
    nodes: ['a', { id: 'b', label: 'B' }],
    edges: [['a', 'b'], { from: 'b', to: 'a', weight: 2 }],
  });
  assert.equal(g.type, 'graph');
  assert.equal(g.directed, true);
  assert.deepEqual(g.nodes, [{ id: 'a' }, { id: 'b', label: 'B' }]);
  assert.deepEqual(g.edges, [
    { id: 'e1', from: 'a', to: 'b', weight: 1 },
    { id: 'e2', from: 'b', to: 'a', weight: 2 },
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(g)), g);

  const d = dag({
    mode: 'causal',
    nodes: ['X', 'Y'],
    edges: [['X', 'Y']],
    interventions: [{ variable: 'X', value: 1 }],
  });
  assert.equal(d.type, 'dag');
  assert.equal(d.mode, 'causal');
  assert.equal(d.edges[0].id, 'e1');

  const f = tree({
    mode: 'dendrogram',
    root: [{ id: 'c1' }, { id: 'c2' }],
  });
  assert.equal(f.type, 'tree');
  assert.equal(f.forest, true);

  const bt = behaviorTree({ id: 'r', kind: 'seq', children: [{ id: 'a', kind: 'act' }] });
  assert.equal(bt.type, 'behaviorTree');
  assert.equal(bt.root.id, 'r');

  const st = searchTree({
    mode: 'mcts',
    collapsePruned: true,
    highlightPrincipalVariation: true,
    root: { id: 's0', N: 10, V: 0.5 },
  });
  assert.equal(st.type, 'searchTree');
  assert.equal(st.collapsePruned, true);

  const m = matrix({ kind: 'dsm', rows: ['x', 'y'], values: [[0, 1], [0, 0]] });
  assert.deepEqual(m.cols, ['x', 'y']);

  const h = hypergraph({ vertices: ['u', 'v'], edges: [{ id: 'e1', members: ['u', 'v'] }] });
  assert.equal(h.mode, 'undirected');
  assert.deepEqual(h.vertices, [{ id: 'u' }, { id: 'v' }]);

  const pn = petriNet({
    places: [{ id: 'p1', tokens: 1 }],
    transitions: [{ id: 't1', gate: 'human' }],
    arcs: [{ from: 'p1', to: 't1' }],
  });
  assert.equal(pn.arcs[0].weight, 1);

  const wd = wiringDiagram({
    boxes: [{ id: 'b1', inputs: [], outputs: [{ name: 'out', type: 'Plan' }] }],
    wires: [],
  });
  assert.equal(wd.type, 'wiringDiagram');
});

test('toAdjacencyMatrix supports all aggregate strategies and edgeIds, and fromMatrixToGraph inverts it', () => {
  const g = graph({
    nodes: ['a', 'b', 'c'],
    edges: [
      { id: 'p1', from: 'a', to: 'b', weight: 1 },
      { id: 'p2', from: 'a', to: 'b', weight: 4 },
      { id: 'q', from: 'b', to: 'c', weight: 2 },
    ],
  });

  const mSum = toAdjacencyMatrix(g);
  assert.deepEqual(mSum.rows, ['a', 'b', 'c']);
  assert.deepEqual(mSum.cols, ['a', 'b', 'c']);
  assert.equal(mSum.values[0][1], 5);
  assert.deepEqual(mSum.edgeIds?.[0][1], ['p1', 'p2']);
  assert.deepEqual(mSum.edgeIds?.[1][2], ['q']);

  assert.equal(toAdjacencyMatrix(g, { aggregate: 'count' }).values[0][1], 2);
  assert.equal(toAdjacencyMatrix(g, { aggregate: 'multiset' }).values[0][1], 2);
  assert.equal(toAdjacencyMatrix(g, { aggregate: 'max' }).values[0][1], 4);
  assert.equal(toAdjacencyMatrix(g, { aggregate: 'last' }).values[0][1], 4);

  const back = fromMatrixToGraph(mSum);
  assert.deepEqual(
    back.edges.map((e) => `${e.from}>${e.to}:${e.weight}:${e.id}`).sort(),
    ['a>b:5:p1+p2', 'b>c:2:q'],
  );

  // Generic dialect IR (e.g. flowchart) with implicit nodes & source/target fallback
  const dialectIr = {
    type: 'flowchart',
    nodes: [{ id: 'n1' }, { id: 'n2' }],
    edges: [{ id: 'f1', from: 'n1', to: 'n2' }, { source: 'n2', target: 'n3' }],
  };
  const dm = toAdjacencyMatrix(dialectIr);
  assert.deepEqual(dm.rows, ['n1', 'n2', 'n3']);
  assert.equal(dm.values[0][1], 1);
  assert.equal(dm.values[1][2], 1);
  assert.deepEqual(dm.edgeIds?.[1][2], ['e2']);
});

test('toAdjacencyMatrix projects trees (including extraEdges), behaviorTree, and searchTree', () => {
  const t = tree({
    root: {
      id: 'app',
      children: [
        { id: 'ui', children: [{ id: 'bridge' }] },
        { id: 'core', children: [{ id: 'ir' }] },
      ],
    },
    extraEdges: [
      { kind: 'back', from: 'bridge', to: 'app' },
      { kind: 'cross', from: 'bridge', to: 'ir' },
    ],
  });
  const tm = toAdjacencyMatrix(t);
  assert.equal(tm.values.flat().filter((v) => v !== 0).length, 6);
  assert.equal(tm.values[tm.rows.indexOf('bridge')][tm.cols.indexOf('app')], 1);

  const bt = behaviorTree({
    id: 'r',
    kind: 'seq',
    children: [{ id: 'c', kind: 'cond' }, { id: 'a', kind: 'act' }],
  });
  assert.equal(toAdjacencyMatrix(bt).values.flat().filter((v) => v !== 0).length, 2);

  const st = searchTree({
    mode: 'mcts',
    root: { id: 's0', children: [{ id: 's1' }, { id: 's2' }] },
  });
  assert.equal(toAdjacencyMatrix(st).values.flat().filter((v) => v !== 0).length, 2);
});

test('hypergraph / petriNet <-> incidence matrix <-> Levi bipartite round trips', () => {
  const uh = hypergraph({
    mode: 'undirected',
    vertices: ['v1', 'v2', 'v3'],
    edges: [
      { id: 'e1', members: ['v1', 'v2'] },
      { id: 'e2', members: ['v2', 'v3'] },
    ],
  });
  const uInc = toIncidenceMatrix(uh);
  assert.deepEqual(uInc.values, [[1, 0], [1, 1], [0, 1]]);
  const uBack = fromIncidenceMatrix(uInc);
  assert.equal(uBack.mode, 'undirected');
  assert.deepEqual(toIncidenceMatrix(uBack).values, uInc.values);

  const dh = hypergraph({
    mode: 'directed',
    vertices: ['A', 'B', 'C', 'D'],
    edges: [
      { id: 'e1', tail: ['A', 'B'], head: ['C'] },
      { id: 'e2', tail: ['C'], head: ['D'] },
    ],
  });
  const dInc = toIncidenceMatrix(dh);
  assert.deepEqual(dInc.values, [[-1, 0], [-1, 0], [1, -1], [0, 1]]);
  assert.deepEqual(toIncidenceMatrix(fromIncidenceMatrix(dInc)).values, dInc.values);

  const levi = toLeviBipartite(dh);
  assert.equal(levi.nodes.length, 6);
  assert.deepEqual(
    levi.edges.map((e) => `${e.from}>${e.to}`).sort(),
    ['A>e1', 'B>e1', 'C>e2', 'e1>C', 'e2>D'],
  );

  const pn = petriNet({
    places: [{ id: 'q', tokens: 2 }, { id: 'lock', tokens: 0 }, { id: 'done', tokens: 0 }],
    transitions: [{ id: 't1' }],
    arcs: [
      { from: 'q', to: 't1', weight: 2 },
      { from: 'lock', to: 't1', inhibitor: true },
      { from: 't1', to: 'done', weight: 1 },
    ],
  });
  const pInc = toIncidenceMatrix(pn);
  assert.deepEqual(pInc.rows, ['q', 'lock', 'done']);
  assert.deepEqual(pInc.cols, ['t1']);
  assert.deepEqual(pInc.values, [[-2], [0], [1]]);
});

test('reorder topological minimizes upper-triangle DSM feedback on DAGs, cycles, and large SCCs', () => {
  // Pure DAG has zero feedback cells after topological reorder
  const dagG = graph({
    nodes: ['a', 'b', 'c', 'd'],
    edges: [['a', 'b'], ['a', 'c'], ['b', 'd'], ['c', 'd']],
  });
  const dagRes = reorder({ ...toAdjacencyMatrix(dagG), kind: 'dsm' }, 'topological');
  assert.deepEqual(dagRes.feedback, []);

  // Two overlapping cycles sharing node `x`: x->y->z->x and x->w->x (min FAS = 2)
  const overlap = graph({
    nodes: ['s', 'x', 'y', 'z', 'w', 't'],
    edges: [
      ['s', 'x'],
      ['x', 'y'],
      ['y', 'z'],
      ['z', 'x'],
      ['x', 'w'],
      ['w', 'x'],
      ['z', 't'],
    ],
  });
  const oRes = reorder({ ...toAdjacencyMatrix(overlap), kind: 'dsm' }, 'topological');
  assert.equal(oRes.feedback.length, 2);
  const upper: string[] = [];
  oRes.matrix.values.forEach((r, i) =>
    r.forEach((v, j) => {
      if (v !== 0 && j > i) upper.push(`${oRes.matrix.rows[i]}>${oRes.matrix.cols![j]}`);
    }),
  );
  assert.deepEqual(
    oRes.feedback.map((f) => `${f.row}>${f.col}`).sort(),
    upper.sort(),
  );

  // Large SCC (k = 16 > 14) exercises greedy MFAS fallback without blowing up
  const largeNodes = Array.from({ length: 16 }, (_, i) => `v${i}`);
  const largeEdges: Array<[string, string]> = [];
  for (let i = 0; i < 16; i++) largeEdges.push([`v${i}`, `v${(i + 1) % 16}`]);
  const largeM = { ...toAdjacencyMatrix(graph({ nodes: largeNodes, edges: largeEdges })), kind: 'dsm' as const };
  const largeRes = reorder(largeM, 'topological');
  assert.equal(largeRes.order.length, 16);
  assert.equal(largeRes.feedback.length, 1);
});

test('reorder rcm, spectral, and manual preserve axes and optimize bandwidth / linear arrangement', () => {
  // Path of 3 dense 4-cliques shuffled
  const nodes = Array.from({ length: 12 }, (_, i) => `n${i}`);
  const edges: Array<[string, string]> = [];
  for (let c = 0; c < 3; c++) {
    for (let i = 0; i < 4; i++) {
      for (let j = i + 1; j < 4; j++) {
        edges.push([`n${c * 4 + i}`, `n${c * 4 + j}`], [`n${c * 4 + j}`, `n${c * 4 + i}`]);
      }
    }
  }
  edges.push(['n3', 'n4'], ['n4', 'n3'], ['n7', 'n8'], ['n8', 'n7']);
  const shuffled = ['n7', 'n0', 'n11', 'n4', 'n2', 'n9', 'n5', 'n1', 'n10', 'n6', 'n3', 'n8'];
  const m = toAdjacencyMatrix(graph({ nodes: shuffled, edges }));

  const costOf = (order: string[]) => {
    const pos = new Map(order.map((id, i) => [id, i]));
    let bw = 0;
    let cost = 0;
    for (const [u, v] of edges) {
      const d = Math.abs(pos.get(u)! - pos.get(v)!);
      if (d > bw) bw = d;
      cost += d;
    }
    return { bw, cost };
  };

  const base = costOf(shuffled);
  const rcm = reorder(m, 'rcm');
  const spec = reorder(m, 'spectral');
  assert.ok(costOf(rcm.order).bw < base.bw);
  assert.ok(costOf(spec.order).cost < base.cost);

  const manual = reorder(m, 'manual', { order: ['n0', 'n1'] });
  assert.equal(manual.order[0], 'n0');
  assert.equal(manual.order[1], 'n1');
  assert.equal(manual.order.length, 12);
});
