// J-05 slice of FM-MT-04: Petri and wiring dialects, and the @mallard/topology entry rendering every golden topology.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mod, pkg, renderBw } from '../../lib/need.ts';
import { J05_INVALID } from '../../lib/sources.ts';
import { fences, golden } from '../../lib/repo.ts';
import { isMonochrome } from '../../lib/guards.ts';

const errs = (r: any) => r.diagnostics.filter((d: any) => d.severity === 'error');

test('J-05 Petri place->place and wiring type mismatch are refused at the offending line', async () => {
  const m = await mod('mallard/dialects/topology/src/petri-wiring', 'FM-MT-04');
  for (const c of J05_INVALID.slice(1)) assert.ok(errs(m.parse(c.text)).some((d: any) => d.code === c.code && c.lines.includes(d.line)), c.name);
  const ok = 'petriNet LR\n  place q "Queue" [tokens=2]\n  place lock "Lock"\n  transition t "Approve" [gate=human]\n  q --2--> t\n  lock o--> t';
  const r = m.parse(ok);
  assert.deepEqual(errs(r), []);
  const s1 = m.serialize(r.ir);
  assert.ok(/o-->/.test(s1) && /gate=human/.test(s1) && /--2-->/.test(s1));
});

test('J-05 @mallard/topology parses all golden topology fences and render-bw draws each in pure black and white', async () => {
  const topo = await pkg('@mallard/topology', 'FM-MT-04', 'mallard/dialects/topology');
  const { renderSvg } = await renderBw();
  assert.deepEqual(['tree', 'behaviorTree', 'searchTree', 'matrix', 'dag', 'hypergraph', 'petriNet', 'wiringDiagram'].filter((t) => !topo.diagramIds.includes(t)), []);
  const fs = fences(golden('agent_topologies.md'), ['mallard']);
  assert.equal(fs.length, 8);
  for (const f of fs) {
    const r = topo.parse(f.source);
    assert.deepEqual(errs(r), [], f.marker!);
    const svg = renderSvg(r.ir);
    assert.ok(svg.includes('<svg') && isMonochrome('t.svg', svg), f.marker!);
  }
});
