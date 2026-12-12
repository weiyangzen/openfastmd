// J-05 slice of FM-MT-03: DAG cycle position, hasse transitivity, causal back-door paths, hypergraph isomorphisms.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { core, mod } from '../../lib/need.ts';
import { CAUSAL, HYPER, J05_INVALID } from '../../lib/sources.ts';

const dh = () => mod('mallard/dialects/topology/src/dag-hypergraph', 'FM-MT-03');
const errs = (r: any) => r.diagnostics.filter((d: any) => d.severity === 'error');

test('J-05 planted 3-cycle -> E_DAG_CYCLE on a cycle edge line; hasse transitive edge refused', async () => {
  const m = await dh();
  const cyc = J05_INVALID[0];
  assert.ok(errs(m.parse(cyc.text)).some((d: any) => d.code === cyc.code && cyc.lines.includes(d.line) && d.column >= 1));
  assert.ok(errs(m.parse('hasse TD\n  a "a"\n  b "b"\n  c "c"\n  a --> b\n  b --> c\n  a --> c')).some((d: any) => d.code === 'E_HASSE_TRANSITIVE_EDGE' && d.line === 7));
});

test('J-05 causalDag do(X=1): exactly the confounding back-door path X <- Z -> Y is open (collider path blocked)', async () => {
  const m = await dh();
  const r = m.parse(CAUSAL);
  assert.deepEqual(errs(r), []);
  assert.deepEqual(m.backdoorPaths(r.ir, 'X', 'Y'), [['X', 'Z', 'Y']]);
  const s1 = m.serialize(r.ir);
  assert.ok(/do\(X=1\)/.test(s1));
  assert.equal(m.serialize(m.parse(s1).ir), s1);
});

test('J-05 hypergraph source <-> Levi bipartite <-> incidence matrix round trip through @mallard/core', async () => {
  const m = await dh(), c = await core();
  const r = m.parse(HYPER);
  assert.deepEqual(errs(r), []);
  const inc = c.toIncidenceMatrix(r.ir);
  assert.deepEqual([inc.rows, inc.cols, inc.values], [['A', 'B', 'C', 'D'], ['e1', 'e2'], [[-1, 0], [-1, 0], [1, -1], [0, 1]]]);
  assert.equal(c.toLeviBipartite(r.ir).nodes.length, 6);
  assert.deepEqual(c.toIncidenceMatrix(c.fromIncidenceMatrix(inc, { mode: 'directed' })).values, inc.values);
  const s1 = m.serialize(r.ir);
  assert.equal(m.serialize(m.parse(s1).ir), s1);
});
