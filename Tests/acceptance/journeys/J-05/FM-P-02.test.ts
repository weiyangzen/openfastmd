// J-05 slice of FM-P-02: DAG/Petri/wiring invariants and hypergraph <-> Levi <-> incidence bijection on builder IR.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { core } from '../../lib/need.ts';

const codes = (c: any, ir: any) => c.validate(ir).filter((d: any) => d.severity === 'error').map((d: any) => d.code);

test('J-05 planted 3-cycle -> E_DAG_CYCLE; acyclic DAG is clean', async () => {
  const c = await core();
  assert.ok(codes(c, c.dag({ nodes: ['a', 'b', 'c'], edges: [['a', 'b'], ['b', 'c'], ['c', 'a']] })).includes('E_DAG_CYCLE'));
  assert.deepEqual(codes(c, c.dag({ nodes: ['a', 'b', 'c'], edges: [['a', 'b'], ['b', 'c'], ['a', 'c']] })), []);
});

test('J-05 Petri place->place -> E_PETRI_NOT_BIPARTITE; incidence is signed (-input, +output)', async () => {
  const c = await core();
  const ok = c.petriNet({ places: [{ id: 'q', tokens: 2 }, { id: 'd' }], transitions: [{ id: 't', gate: 'human' }], arcs: [{ from: 'q', to: 't', weight: 2 }, { from: 't', to: 'd' }] });
  assert.deepEqual(codes(c, ok), []);
  const inc = c.toIncidenceMatrix(ok);
  assert.deepEqual([inc.rows, inc.cols, inc.values], [['q', 'd'], ['t'], [[-2], [1]]]);
  const bad = c.petriNet({ places: [{ id: 'a', tokens: 1 }, { id: 'b' }], transitions: [{ id: 't' }], arcs: [{ from: 'a', to: 't' }, { from: 'a', to: 'b' }] });
  assert.ok(codes(c, bad).includes('E_PETRI_NOT_BIPARTITE'));
});

test('J-05 wiring port types must match: PlanTree -> Report gives E_PORT_TYPE_MISMATCH', async () => {
  const c = await core();
  const w = (t: string) => c.wiringDiagram({ boxes: [{ id: 'p', inputs: [], outputs: [{ name: 'plan', type: 'PlanTree' }] },
    { id: 'x', inputs: [{ name: 'input', type: t }], outputs: [] }], wires: [{ from: 'p.plan', to: 'x.input' }] });
  assert.deepEqual(codes(c, w('PlanTree')), []);
  assert.ok(codes(c, w('Report')).includes('E_PORT_TYPE_MISMATCH'));
});

test('J-05 hypergraph <-> incidence <-> Levi bipartite graph are isomorphic round trips; odd cycle breaks bipartite', async () => {
  const c = await core();
  const h = c.hypergraph({ mode: 'directed', vertices: ['A', 'B', 'C', 'D'], edges: [{ id: 'e1', tail: ['A', 'B'], head: ['C'] }, { id: 'e2', tail: ['C'], head: ['D'] }] });
  const inc = c.toIncidenceMatrix(h);
  assert.deepEqual([inc.rows, inc.cols, inc.values], [['A', 'B', 'C', 'D'], ['e1', 'e2'], [[-1, 0], [-1, 0], [1, -1], [0, 1]]]);
  assert.deepEqual(c.toIncidenceMatrix(c.fromIncidenceMatrix(inc, { mode: 'directed' })).values, inc.values);
  const levi = c.toLeviBipartite(h);
  assert.equal(levi.nodes.length, 6);
  assert.deepEqual(levi.edges.map((e: any) => `${e.from}>${e.to}`).sort(), ['A>e1', 'B>e1', 'C>e2', 'e1>C', 'e2>D']);
  const odd = c.hypergraph({ mode: 'bipartite', vertices: ['a', 'b', 'c'], edges: [{ id: 'x', members: ['a', 'b'] }, { id: 'y', members: ['b', 'c'] }, { id: 'z', members: ['c', 'a'] }] });
  assert.ok(codes(c, odd).includes('E_BIPARTITE_COLORING'));
});
