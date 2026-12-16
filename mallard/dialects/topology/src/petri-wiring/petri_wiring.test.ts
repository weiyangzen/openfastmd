import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as core from '@mallard/core';
import { decodeFence } from '@mallard/envelope';
import { hasZeroChroma, renderSvg } from '@mallard/render-bw';
import {
  addTrace,
  composeParallel,
  composeSerial,
  diagramIds as pwDiagramIds,
  enabledTransitions,
  fireTransition,
  parse as parsePw,
  PETRI_NET_KEYWORDS,
  PETRI_WIRING_KEYWORDS,
  serialize as serializePw,
  toAdjacencyMatrix,
  toIncidenceMatrix,
  toLeviBipartite,
  WIRING_DIAGRAM_KEYWORDS,
} from './index.ts';
import type { PetriNetDialectIR, WiringDiagramDialectIR } from './index.ts';
import * as topology from '../index.ts';

const errs = (r: { diagnostics: Array<{ severity: string; code: string; line: number; column: number; message: string }> }) =>
  r.diagnostics.filter((d) => d.severity === 'error');

function assertRoundTrip(source: string, label: string): string {
  const r0 = parsePw(source);
  assert.deepEqual(errs(r0), [], `${label}: unexpected parse errors`);
  const s1 = serializePw(r0.ir);
  const r1 = parsePw(s1);
  assert.deepEqual(errs(r1), [], `${label}: serialized output failed re-parse`);
  assert.equal(serializePw(r1.ir), s1, `${label}: serialize(parse(S1)) !== S1`);
  return s1;
}

test('petri-wiring exports expected diagramIds and keyword lists', () => {
  assert.deepEqual([...pwDiagramIds], ['petriNet', 'wiringDiagram']);
  assert.deepEqual([...PETRI_NET_KEYWORDS], ['petriNet', 'petri']);
  assert.deepEqual([...WIRING_DIAGRAM_KEYWORDS], ['wiringDiagram', 'stringDiagram', 'portGraph']);
  assert.equal(PETRI_WIRING_KEYWORDS.length, 5);
});

test('petriNet & petri alias: places, human gates, weighted/inhibitor/chained arcs, envelope & firing semantics', () => {
  const src = [
    '---',
    'mallard:',
    '  view: canvas',
    '  style:',
    '    preset: slot:neutral-wireframe',
    '---',
    'petriNet LR',
    '  place p_queue "Pending" [tokens=2]',
    '  place p_lock "Lock" [tokens=0]',
    '  place p_done "Done" [tokens=0]',
    '  transition t_approve "Human Approve" [gate=human]',
    '  transition t_run "Run"',
    '  p_queue --2--> t_approve',
    '  t_approve --> p_done',
    '  p_lock o--> t_run',
    '  p_done --> t_run',
  ].join('\n');

  assert.equal(assertRoundTrip(src, 'petri-envelope'), src);
  const parsed = parsePw(src);
  const ir = parsed.ir as PetriNetDialectIR;
  assert.equal(ir.type, 'petriNet');
  assert.equal(ir.keyword, 'petriNet');
  assert.equal(ir.places.length, 3);
  assert.equal(ir.transitions[0].gate, 'human');
  assert.equal(ir.arcs[0].weight, 2);
  assert.equal(ir.arcs[2].inhibitor, true);
  assert.equal(decodeFence(serializePw(ir)).mallard?.view, 'canvas');

  // Simulation: only t_approve is initially enabled (p_done has 0 tokens).
  assert.deepEqual(enabledTransitions(ir).map((t) => t.id), ['t_approve']);
  const afterApprove = fireTransition(ir, 't_approve');
  assert.equal(afterApprove.places.find((p) => p.id === 'p_queue')?.tokens, 0);
  assert.equal(afterApprove.places.find((p) => p.id === 'p_done')?.tokens, 1);
  // Now p_lock=0 and p_done=1 -> t_run is enabled.
  assert.deepEqual(enabledTransitions(afterApprove).map((t) => t.id), ['t_run']);
  // Putting a token in p_lock inhibits t_run via p_lock o--> t_run.
  const locked = {
    ...afterApprove,
    places: afterApprove.places.map((p) => (p.id === 'p_lock' ? { ...p, tokens: 1 } : p)),
  };
  assert.deepEqual(enabledTransitions(locked), []);

  // @mallard/core bijections work directly on parsed PetriNetIR
  const inc = toIncidenceMatrix(ir);
  assert.deepEqual(inc.rows, ['p_queue', 'p_lock', 'p_done']);
  assert.deepEqual(inc.cols, ['t_approve', 't_run']);
  assert.deepEqual(inc.values, [[-2, 0], [0, 0], [1, -1]]);
  assert.equal(toLeviBipartite(ir).nodes.length, 5);
  assert.equal(toAdjacencyMatrix(ir).rows.length, 5);

  const petriAlias = [
    'petri TD',
    '  place idle "Idle" [tokens=1]',
    '  place busy "Busy"',
    '  transition start "Start"',
    '  transition stop "Stop"',
    '  idle --> start --> busy',
    '  busy --> stop --> idle',
  ].join('\n');
  assert.equal(assertRoundTrip(petriAlias, 'petri-alias'), petriAlias);
  assert.equal((parsePw(petriAlias).ir as PetriNetDialectIR).arcs.length, 4);

  // Programmatically built core.petriNet serializes and round-trips byte-idempotently.
  const built = core.petriNet({
    places: [{ id: 'q', tokens: 2 }, { id: 'lock', tokens: 0 }],
    transitions: [{ id: 't', gate: 'human' }],
    arcs: [{ from: 'q', to: 't', weight: 2 }, { from: 'lock', to: 't', inhibitor: true }],
  });
  const sBuilt = serializePw(built);
  assert.ok(sBuilt.includes('--2-->') && sBuilt.includes('o-->') && sBuilt.includes('gate=human'));
  assert.equal(serializePw(parsePw(sBuilt).ir), sBuilt);
});

test('petriNet validation: E_PETRI_NOT_BIPARTITE, E_PETRI_NEGATIVE_TOKENS, and undeclared endpoints', () => {
  const p2p = [
    '%% expect-error: E_PETRI_NOT_BIPARTITE',
    'petriNet LR',
    '  place p_a "A" [tokens=1]',
    '  place p_b "B"',
    '  transition t "T"',
    '  p_a --> t',
    '  p_a --> p_b',
  ].join('\n');
  const eP2p = errs(parsePw(p2p)).find((d) => d.code === 'E_PETRI_NOT_BIPARTITE');
  assert.ok(eP2p && eP2p.line === 7 && eP2p.column >= 1);

  const t2t = [
    '%% expect-error: E_PETRI_NOT_BIPARTITE',
    'petri LR',
    '  place p "P" [tokens=1]',
    '  transition t1 "T1"',
    '  transition t2 "T2"',
    '  p --> t1',
    '  t1 --> t2',
  ].join('\n');
  const eT2t = errs(parsePw(t2t)).find((d) => d.code === 'E_PETRI_NOT_BIPARTITE');
  assert.ok(eT2t && eT2t.line === 7 && eT2t.column >= 1);

  const neg = [
    '%% expect-error: E_PETRI_NEGATIVE_TOKENS',
    'petriNet LR',
    '  place p_a "A" [tokens=-1]',
    '  transition t "T"',
    '  p_a --> t',
  ].join('\n');
  const eNeg = errs(parsePw(neg)).find((d) => d.code === 'E_PETRI_NEGATIVE_TOKENS');
  assert.ok(eNeg && eNeg.line === 3 && eNeg.column >= 1);

  const badEndpoint = 'petriNet LR\n  place p "P"\n  transition t "T"\n  p --> missing_t';
  assert.ok(errs(parsePw(badEndpoint)).some((d) => d.code === 'E_SYNTAX' && d.line === 4));
});

test('wiringDiagram, stringDiagram & portGraph: typed ports, feedback traces, generics & monoidal algebra', () => {
  const pipe = [
    'wiringDiagram LR',
    '  box planner "Planner" (in prompt: Text, in ctx: Map<String, Int>) -> (out plan: PlanTree, out cost: Float)',
    '  box executor "Executor" (in input: PlanTree) -> (out result: List<Report>)',
    '  box reviewer "Reviewer" (in report: List<Report>, in cost: Float) -> (out verdict: Verdict)',
    '  wire planner.plan -> executor.input',
    '  wire executor.result -> reviewer.report',
    '  wire planner.cost -> reviewer.cost',
  ].join('\n');
  assert.equal(assertRoundTrip(pipe, 'wiring-pipe'), pipe);
  const wIr = parsePw(pipe).ir as WiringDiagramDialectIR;
  assert.equal(wIr.boxes[0].inputs[1].type, 'Map<String, Int>');
  assert.equal(wIr.wires.length, 3);

  const traceSrc = [
    'stringDiagram LR',
    '  box agent "Agent" (in obs: Observation, in memory: State) -> (out act: Action, out memory: State)',
    '  box env "Env" (in act: Action) -> (out obs: Observation)',
    '  wire agent.act -> env.act',
    '  wire env.obs -> agent.obs',
    '  trace agent.memory -> agent.memory',
  ].join('\n');
  assert.equal(assertRoundTrip(traceSrc, 'string-trace'), traceSrc);
  const tIr = parsePw(traceSrc).ir as WiringDiagramDialectIR;
  assert.equal(tIr.keyword, 'stringDiagram');
  assert.equal(tIr.wires[2].trace, true);

  const portGraphSrc = [
    'portGraph LR',
    '  box src "Source" -> (out stream: Stream)',
    '  box sink "Sink" (in stream: Stream)',
    '  wire src.stream -> sink.stream',
  ].join('\n');
  assert.equal(assertRoundTrip(portGraphSrc, 'port-graph'), portGraphSrc);

  // Monoidal serial, parallel, and trace combinators
  const left = core.wiringDiagram({
    boxes: [{ id: 'a', inputs: [{ name: 'raw', type: 'Text' }], outputs: [{ name: 'plan', type: 'Plan' }] }],
    wires: [],
  });
  const right = core.wiringDiagram({
    boxes: [{ id: 'b', inputs: [{ name: 'plan', type: 'Plan' }], outputs: [{ name: 'out', type: 'State' }] }],
    wires: [],
  });
  const aux = core.wiringDiagram({
    boxes: [{ id: 'c', inputs: [{ name: 'state', type: 'State' }], outputs: [{ name: 'state', type: 'State' }] }],
    wires: [],
  });
  const serial = composeSerial(left, right);
  assert.equal(serial.wires.length, 1);
  assert.deepEqual(serial.wires[0], { from: 'a.plan', to: 'b.plan' });

  const par = composeParallel(serial, aux);
  assert.equal(par.boxes.length, 3);
  const traced = addTrace(par, 'b.out', 'c.state', 'feedback');
  assert.equal(traced.wires[1].trace, true);
  assert.deepEqual(errs(parsePw(serializePw(traced))), []);

  assert.throws(() => addTrace(par, 'a.plan', 'c.state'), /E_PORT_TYPE_MISMATCH/);
  assert.throws(() => composeSerial(left, aux, [{ from: 'a.plan', to: 'c.state' }]), /E_PORT_TYPE_MISMATCH/);
});

test('wiringDiagram validation: E_PORT_TYPE_MISMATCH, E_PORT_UNKNOWN, and exact positions', () => {
  const mismatch = [
    '%% expect-error: E_PORT_TYPE_MISMATCH',
    'wiringDiagram LR',
    '  box planner "Planner" (in prompt: Text) -> (out plan: PlanTree)',
    '  box executor "Executor" (in input: Report) -> (out result: Report)',
    '  wire planner.plan -> executor.input',
  ].join('\n');
  const eMismatch = errs(parsePw(mismatch)).find((d) => d.code === 'E_PORT_TYPE_MISMATCH');
  assert.ok(eMismatch && eMismatch.line === 5 && eMismatch.column >= 1);

  const unknownPort = [
    '%% expect-error: E_PORT_UNKNOWN',
    'portGraph LR',
    '  box a "A" (in x: Int) -> (out y: Int)',
    '  box b "B" (in y: Int) -> (out z: Int)',
    '  wire a.missing -> b.y',
  ].join('\n');
  const eUnknown = errs(parsePw(unknownPort)).find((d) => d.code === 'E_PORT_UNKNOWN');
  assert.ok(eUnknown && eUnknown.line === 5 && eUnknown.column === 8);
});

test('@mallard/topology unified entry: all 8 types, re-exports, unknown keyword & chroma-0 SVG rendering', () => {
  assert.deepEqual(
    [...topology.diagramIds],
    ['tree', 'behaviorTree', 'searchTree', 'matrix', 'dag', 'hypergraph', 'petriNet', 'wiringDiagram'],
  );
  assert.equal(typeof topology.matrixLinkage, 'function');
  assert.equal(typeof topology.backdoorPaths, 'function');
  assert.equal(typeof topology.reorderMatrix, 'function');
  assert.equal(typeof topology.toIncidenceMatrix, 'function');

  const samples: Record<string, string> = {
    tree: 'tree TD\n  root "Root"\n    a "A"\n    b "B"\n  back b -> root "loop"',
    behaviorTree: 'bt LR\n  root: seq "Main" [status=running]\n    gate: humanGate "Review" [status=blocked_human]\n      act1: act "Ship" [status=idle]',
    searchTree: 'mcts TD\n  collapsePruned: true\n  s0 "Root" [N=20, V=0.6, status=active]\n    s1 "Best" [N=15, V=0.8, P=0.7, status=verified, pv=true]\n    s2 "Dead" [N=5, V=0.1, status=pruned]',
    matrix: 'matrix dsm\n  order: topological\n  axes: [spec, core, ui]\n  sparse:\n    (spec, core) = 1 "ir"\n    (ui, core) = 0.5 "cycle"',
    dag: 'causalDag LR\n  observed Z "Age"\n  observed X "Treat"\n  observed Y "Out"\n  Z --> X\n  Z --> Y\n  X --> Y\n  do(X=1)',
    hypergraph: 'hypergraph directed\n  vertex A "A"\n  vertex B "B"\n  vertex C "C"\n  hyperedge e1 "Merge" { A, B } => { C }',
    petriNet: 'petriNet LR\n  place q "Queue" [tokens=2]\n  place lock "Lock" [tokens=0]\n  transition approve "Approve" [gate=human]\n  q --2--> approve\n  lock o--> approve',
    wiringDiagram: 'wiringDiagram LR\n  box p "Planner" (in prompt: Text) -> (out plan: Plan, out state: State)\n  box e "Exec" (in plan: Plan, in state: State) -> (out res: Report)\n  wire p.plan -> e.plan\n  trace p.state -> e.state',
  };

  for (const [kind, src] of Object.entries(samples)) {
    const res = topology.parse(src);
    assert.deepEqual(errs(res), [], `${kind}: parse error`);
    const s1 = topology.serialize(res.ir);
    assert.equal(topology.serialize(topology.parse(s1).ir), s1, `${kind}: idempotent`);

    for (const polarity of ['light', 'dark'] as const) {
      const svg = renderSvg(res.ir as core.MallardDocumentIR, { polarity });
      assert.ok(svg.startsWith('<svg') && svg.includes('</svg>'), `${kind}:${polarity} SVG`);
      assert.ok(!/<script/i.test(svg), `${kind}:${polarity} script-free`);
      assert.equal(hasZeroChroma(svg), true, `${kind}:${polarity} chroma 0`);
    }
  }

  const petriSvg = renderSvg(topology.parse(samples.petriNet).ir as core.MallardDocumentIR);
  assert.match(petriSvg, />Human<\/text>/);
  assert.match(petriSvg, /<ellipse [^>]*rx="6" ry="6" stroke="#[^"]+"/);
  const wiringSvg = renderSvg(topology.parse(samples.wiringDiagram).ir as core.MallardDocumentIR);
  assert.match(wiringSvg, />trace<\/text>/);

  const unknown = topology.parse('unknownChart\n  a --> b');
  assert.ok(errs(unknown).some((d) => d.code === 'E_SYNTAX' && d.line === 1 && d.column === 1));
  assert.equal(topology.serialize(unknown.ir), 'unknownChart\n  a --> b');
});
