import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as core from '@mallard/core';
import { createDialectRegistry } from '@mallard/spec';
import { applyCanvasOperation } from '@mallard/canvas-contract';
import { decodeFence } from '@mallard/envelope';
import {
  backdoorPaths,
  computeDagAnalysis,
  DAG_HYPERGRAPH_KEYWORDS,
  diagramIds,
  fromIncidenceMatrix,
  isDSeparated,
  isValidAdjustmentSet,
  join,
  meet,
  openPaths,
  parse,
  parseDag,
  parseHypergraph,
  serialize,
  toAdjacencyMatrix,
  toIncidenceMatrix,
  toLeviBipartite,
} from './index.ts';
import type { DagDialectIR, HypergraphDialectIR } from './index.ts';

const errs = (res: { diagnostics: Array<{ severity: string; code: string; line: number; column: number }> }) =>
  res.diagnostics.filter((d) => d.severity === 'error');

function assertRoundTripIdempotent(source: string, label: string): string {
  const r0 = parse(source);
  assert.deepEqual(errs(r0), [], `${label}: expected zero parse errors`);
  const s1 = serialize(r0.ir);
  const r1 = parse(s1);
  assert.deepEqual(errs(r1), [], `${label}: serialized output failed re-parse`);
  const s2 = serialize(r1.ir);
  assert.equal(s2, s1, `${label}: serialize(parse(S1).ir) !== S1`);
  return s1;
}

test('diagramIds and DAG_HYPERGRAPH_KEYWORDS export expected entries', () => {
  assert.deepEqual([...diagramIds], ['dag', 'hypergraph']);
  for (const kw of ['dag', 'poset', 'causalDag', 'hasse', 'lattice', 'hypergraph', 'bipartite', 'factorGraph']) {
    assert.ok(DAG_HYPERGRAPH_KEYWORDS.includes(kw), `missing keyword ${kw}`);
  }
});

test('dag: dependency, poset, causalDag, hasse, and lattice parse and round-trip losslessly', () => {
  const dep = [
    'dag dependency',
    '  spec "Spec"',
    '  core "Core"',
    '  mc "Mermaid Compat"',
    '  topo "Topology"',
    '  wire "Edition Wiring"',
    '  spec --> core',
    '  core --> mc',
    '  core --> topo',
    '  mc --> wire',
    '  topo --> wire',
  ].join('\n');
  assert.equal(assertRoundTripIdempotent(dep, 'dep'), dep);
  const rDep = parseDag(dep);
  assert.equal(rDep.ir.mode, 'dependency');
  assert.deepEqual(rDep.ir.analysis?.waves, [['spec'], ['core'], ['mc', 'topo'], ['wire']]);
  assert.equal(rDep.ir.analysis?.criticalPath?.length, 3);
  assert.equal(rDep.ir.analysis?.criticalPath?.path[0], 'spec');
  assert.equal(rDep.ir.analysis?.criticalPath?.path.at(-1), 'wire');

  const posetSrc = [
    'poset TD',
    '  a "A"',
    '  b "B"',
    '  c "C"',
    '  a --> b',
    '  b --> c',
    '  a --> c',
  ].join('\n');
  assert.equal(assertRoundTripIdempotent(posetSrc, 'poset'), posetSrc);
  const rPoset = parse(posetSrc);
  assert.equal(rPoset.ir.type, 'dag');
  assert.equal((rPoset.ir as DagDialectIR).mode, 'dependency');

  const latticeSrc = [
    'dag lattice',
    '  bottom bot "⊥"',
    '  a "{a}"',
    '  b "{b}"',
    '  top ab "{a,b}"',
    '  bot --> a',
    '  bot --> b',
    '  a --> ab',
    '  b --> ab',
  ].join('\n');
  assert.equal(assertRoundTripIdempotent(latticeSrc, 'lattice'), latticeSrc);
  const rLat = parseDag(latticeSrc);
  assert.equal(rLat.ir.nodes[0].attrs?.bottom, true);
  assert.equal(rLat.ir.nodes[3].attrs?.top, true);
  assert.equal(rLat.ir.analysis?.lattice?.bottom, 'bot');
  assert.equal(rLat.ir.analysis?.lattice?.top, 'ab');
  assert.equal(rLat.ir.analysis?.lattice?.isLattice, true);
  assert.equal(join(rLat.ir, 'a', 'b'), 'ab');
  assert.equal(meet(rLat.ir, 'a', 'b'), 'bot');

  const latticeAlias = 'lattice BT\n  bot "0"\n  x "x"\n  y "y"\n  top_el "1"\n  bot --> x\n  bot --> y\n  x --> top_el\n  y --> top_el';
  assert.equal(assertRoundTripIdempotent(latticeAlias, 'lattice-alias'), latticeAlias);
  assert.equal((parse(latticeAlias).ir as DagDialectIR).mode, 'lattice');
});

test('dag invariants: E_DAG_CYCLE, E_HASSE_TRANSITIVE_EDGE, E_CAUSAL_UNKNOWN_INTERVENTION with exact 1-based lines', () => {
  const cyc = [
    '%% expect-error: E_DAG_CYCLE',
    'dag dependency',
    '  a "A"',
    '  b "B"',
    '  c "C"',
    '  a --> b',
    '  b --> c',
    '  c --> a',
  ].join('\n');
  const rCyc = parse(cyc);
  const dCyc = errs(rCyc).find((d) => d.code === 'E_DAG_CYCLE');
  assert.ok(dCyc && dCyc.line >= 6 && dCyc.line <= 8 && dCyc.column >= 1);

  const hasseBad = [
    '%% expect-error: E_HASSE_TRANSITIVE_EDGE',
    'hasse TD',
    '  a "a"',
    '  b "b"',
    '  c "c"',
    '  a --> b',
    '  b --> c',
    '  a --> c',
  ].join('\n');
  const rHasse = parse(hasseBad);
  const dHasse = errs(rHasse).find((d) => d.code === 'E_HASSE_TRANSITIVE_EDGE');
  assert.ok(dHasse && dHasse.line === 8 && dHasse.column >= 1);

  const badDo = [
    '%% expect-error: E_CAUSAL_UNKNOWN_INTERVENTION',
    'dag causal',
    '  observed X "Treatment"',
    '  observed Y "Outcome"',
    '  X --> Y',
    '  do(W=1)',
  ].join('\n');
  const rDo = parse(badDo);
  const dDo = errs(rDo).find((d) => d.code === 'E_CAUSAL_UNKNOWN_INTERVENTION');
  assert.ok(dDo && dDo.line === 6 && dDo.column >= 1);
});

test('causalDag: observed/latent, confounder <--> arcs, interventions, d-separation & backdoorPaths', () => {
  const causalDo = [
    'causalDag LR',
    '  observed X "Treatment"',
    '  observed Y "Outcome"',
    '  observed Z "Age"',
    '  latent U "Genetics"',
    '  Z --> X',
    '  Z --> Y',
    '  X --> Y',
    '  U <--> Y',
    '  do(X=1)',
  ].join('\n');
  assert.equal(assertRoundTripIdempotent(causalDo, 'causal-do'), causalDo);
  const r0 = parseDag(causalDo);
  assert.equal(r0.ir.mode, 'causal');
  assert.equal(r0.ir.nodes.find((n) => n.id === 'U')?.attrs?.latent, true);
  assert.equal(r0.ir.edges[3].attrs?.confounder, true);
  assert.equal(r0.ir.edges[3].attrs?.bidirectional, true);
  assert.deepEqual(
    r0.ir.interventions?.map((iv) => ({ variable: iv.variable, value: iv.value })),
    [{ variable: 'X', value: 1 }],
  );
  assert.deepEqual(backdoorPaths(r0.ir, 'X', 'Y'), [['X', 'Z', 'Y']]);
  assert.deepEqual(backdoorPaths(r0.ir, 'X', 'Y', ['Z']), []);
  assert.equal(isValidAdjustmentSet(r0.ir, 'X', 'Y', ['Z']), true);
  assert.equal(isValidAdjustmentSet(r0.ir, 'X', 'Y', []), false);

  // Collider and M-bias d-separation tests
  const mBias = [
    'causalDag LR',
    '  observed X "Treat"',
    '  observed Y "Outcome"',
    '  observed M "Collider"',
    '  observed D "Descendant"',
    '  latent U1 "U1"',
    '  latent U2 "U2"',
    '  U1 --> X',
    '  U1 --> M',
    '  U2 --> M',
    '  U2 --> Y',
    '  M --> D',
    '  X --> Y',
  ].join('\n');
  const rm = parseDag(mBias);
  assert.deepEqual(errs(rm), []);
  // Collider M blocks X <- U1 -> M <- U2 -> Y when unconditioned
  assert.deepEqual(backdoorPaths(rm.ir, 'X', 'Y'), []);
  assert.equal(isValidAdjustmentSet(rm.ir, 'X', 'Y', []), true);
  // Conditioning on M or its descendant D opens the M-bias path
  assert.deepEqual(backdoorPaths(rm.ir, 'X', 'Y', ['M']), [['X', 'U1', 'M', 'U2', 'Y']]);
  assert.deepEqual(backdoorPaths(rm.ir, 'X', 'Y', ['D']), [['X', 'U1', 'M', 'U2', 'Y']]);
  // Conditioning on U1 alongside M blocks the path again
  assert.deepEqual(backdoorPaths(rm.ir, 'X', 'Y', ['M', 'U1']), []);

  // Bidirected confounder directly between X and Y or via intermediate
  const conf = [
    'causalDag LR',
    '  observed X "X"',
    '  observed Y "Y"',
    '  observed W "W"',
    '  X <--> Y',
    '  W --> X',
    '  W <--> Y',
  ].join('\n');
  const rc = parseDag(conf);
  assert.deepEqual(errs(rc), []);
  assert.deepEqual(backdoorPaths(rc.ir, 'X', 'Y'), [
    ['X', 'Y'],
    ['X', 'W', 'Y'],
  ]);
  assert.equal(isDSeparated(rc.ir, 'X', 'Y'), false);

  // Unconnected pair is d-separated, chain A -> B -> C is blocked given B
  const chain = parseDag('dag causal\n  observed A "A"\n  observed B "B"\n  observed C "C"\n  A --> B\n  B --> C');
  assert.deepEqual(openPaths(chain.ir, 'A', 'C'), [['A', 'B', 'C']]);
  assert.equal(isDSeparated(chain.ir, 'A', 'C'), false);
  assert.equal(isDSeparated(chain.ir, 'A', 'C', ['B']), true);
});

test('dag: weighted critical path, edge labels, multi-hop chains, and core adjacency bijection', () => {
  const weighted = [
    'dag dependency',
    '  start "Start"',
    '  a "Fast"',
    '  b "Slow"',
    '  end "Finish"',
    '  start --> a [weight=2]',
    '  a --> end [weight=2]',
    '  start -->|critical| b [weight=5]',
    '  b --> end [weight=4]',
  ].join('\n');
  assert.equal(assertRoundTripIdempotent(weighted, 'weighted-dag'), weighted);
  const r = parseDag(weighted);
  assert.deepEqual(r.ir.analysis?.criticalPath, { path: ['start', 'b', 'end'], length: 9 });
  assert.equal(r.ir.edges[2].label, 'critical');

  const adj = toAdjacencyMatrix(r.ir);
  assert.deepEqual(adj.rows, ['start', 'a', 'b', 'end']);
  assert.equal(adj.values[0][2], 5);
  assert.equal(adj.values[2][3], 4);

  const chained = 'dag dependency\n  a "A"\n  b "B"\n  c "C"\n  a --> b --> c';
  const rc = parseDag(chained);
  assert.deepEqual(errs(rc), []);
  assert.equal(rc.ir.edges.length, 2);
  assert.equal(assertRoundTripIdempotent(chained, 'chained'), chained);
});

test('hypergraph: undirected, directed, bipartite, factorGraph + core bijections', () => {
  const undir = [
    'hypergraph undirected',
    '  vertex Alice "Alice"',
    '  vertex Bob "Bob"',
    '  vertex PlannerAgent "Planner Agent"',
    '  vertex SpecDoc "Spec Doc"',
    '  hyperedge e1 "Design Review" { Alice, Bob, PlannerAgent, SpecDoc }',
    '  hyperedge e2 "Pairing" { Bob, PlannerAgent }',
  ].join('\n');
  assert.equal(assertRoundTripIdempotent(undir, 'undirected-hyper'), undir);
  const incU = toIncidenceMatrix(parseHypergraph(undir).ir);
  assert.deepEqual(incU.rows, ['Alice', 'Bob', 'PlannerAgent', 'SpecDoc']);
  assert.deepEqual(incU.cols, ['e1', 'e2']);
  assert.deepEqual(incU.values, [
    [1, 0],
    [1, 1],
    [1, 1],
    [1, 0],
  ]);

  const dir = [
    'hypergraph directed',
    '  vertex SpecA "Spec A"',
    '  vertex SpecB "Spec B"',
    '  vertex DraftC "Draft C"',
    '  hyperedge e2 "Synthesize" { SpecA, SpecB } => { DraftC }',
  ].join('\n');
  assert.equal(assertRoundTripIdempotent(dir, 'directed-hyper'), dir);
  const rDir = parseHypergraph(dir);
  const incD = toIncidenceMatrix(rDir.ir);
  assert.deepEqual(incD.values, [[-1], [-1], [1]]);
  const levi = toLeviBipartite(rDir.ir);
  assert.equal(levi.nodes.length, 4);
  assert.equal(levi.edges.length, 3);

  const factor = [
    'factorGraph LR',
    '  vertex x1 "x1" [kind=variable]',
    '  vertex x2 "x2" [kind=variable]',
    '  vertex f12 "f(x1,x2)" [kind=factor]',
    '  vertex f2 "g(x2)" [kind=factor]',
    '  hyperedge e1 { x1, f12 }',
    '  hyperedge e2 { x2, f12 }',
    '  hyperedge e3 { x2, f2 }',
  ].join('\n');
  assert.equal(assertRoundTripIdempotent(factor, 'factor-graph'), factor);
  const rFactor = parse(factor);
  assert.equal(rFactor.ir.type, 'hypergraph');
  assert.equal((rFactor.ir as HypergraphDialectIR).mode, 'factorGraph');

  const bipOk = [
    'bipartite LR',
    '  vertex a "A"',
    '  vertex b "B"',
    '  vertex c "C"',
    '  vertex d "D"',
    '  hyperedge e1 { a, b }',
    '  hyperedge e2 { b, c }',
    '  hyperedge e3 { c, d }',
    '  hyperedge e4 { d, a }',
  ].join('\n');
  assert.equal(assertRoundTripIdempotent(bipOk, 'bipartite-even-cycle'), bipOk);
});

test('hypergraph invariants: E_HYPEREDGE_EMPTY, E_HYPEREDGE_UNKNOWN_VERTEX, E_BIPARTITE_COLORING', () => {
  const emptyEdge = [
    '%% expect-error: E_HYPEREDGE_EMPTY',
    'hypergraph undirected',
    '  vertex a "A"',
    '  hyperedge e1 "Nobody" { }',
  ].join('\n');
  const dEmpty = errs(parse(emptyEdge)).find((d) => d.code === 'E_HYPEREDGE_EMPTY');
  assert.ok(dEmpty && dEmpty.line === 4 && dEmpty.column >= 1);

  const unknownV = [
    '%% expect-error: E_HYPEREDGE_UNKNOWN_VERTEX',
    'hypergraph undirected',
    '  vertex a "A"',
    '  vertex b "B"',
    '  hyperedge e1 "Meeting" { a, b, ghost }',
  ].join('\n');
  const dUnk = errs(parse(unknownV)).find((d) => d.code === 'E_HYPEREDGE_UNKNOWN_VERTEX');
  assert.ok(dUnk && dUnk.line === 5 && dUnk.column >= 1);

  const oddBip = [
    '%% expect-error: E_BIPARTITE_COLORING',
    'hypergraph bipartite',
    '  vertex a "A"',
    '  vertex b "B"',
    '  vertex c "C"',
    '  hyperedge e1 { a, b }',
    '  hyperedge e2 { b, c }',
    '  hyperedge e3 { c, a }',
  ].join('\n');
  const dBip = errs(parse(oddBip)).find((d) => d.code === 'E_BIPARTITE_COLORING');
  assert.ok(dBip && dBip.line >= 2 && dBip.column >= 1);

  const sameSideBip = [
    'bipartite',
    '  left u1 "U1"',
    '  left u2 "U2"',
    '  hyperedge e1 { u1, u2 }',
  ].join('\n');
  const dSide = errs(parse(sameSideBip)).find((d) => d.code === 'E_BIPARTITE_COLORING');
  assert.ok(dSide && dSide.line === 4);
});

test('frontmatter, comments, directives, CRLF, multi-line hyperedges, and canvas envelope edits', () => {
  const rich = [
    '---',
    'mallard:',
    '  view: canvas',
    '  style:',
    '    preset: slot:neutral-wireframe',
    '---',
    '%%{init: {"theme": "base"}}%%',
    '%% top-level note',
    'causalDag LR %% inline header',
    '  accTitle: Causal Graph',
    '  accDescr {',
    '    Multi-line description',
    '  }',
    '  observed X "Treatment"',
    '  observed Y "Outcome"',
    '  X --> Y "effect" %% direct',
    '  do(X="treated")',
  ].join('\r\n');
  const sRich = assertRoundTripIdempotent(rich, 'rich-crlf-frontmatter');
  assert.equal(sRich, rich);

  const rRich = parseDag(rich);
  assert.equal(rRich.ir.accTitle, 'Causal Graph');
  assert.equal(rRich.ir.accDescr, 'Multi-line description');
  assert.equal(rRich.ir.nodes[0].span?.start.line, 14);

  const nextMallard = applyCanvasOperation(rRich.ir.envelope!.mallard!, {
    op: 'moveNode',
    nodeId: 'X',
    x: 120,
    y: 40,
  });
  const updated = serialize({
    ...rRich.ir,
    envelope: { ...rRich.ir.envelope!, mallard: nextMallard },
  });
  assert.equal(decodeFence(updated).mallard?.canvas?.nodes?.X?.[0], 120);
  assert.ok(updated.includes('  X --> Y "effect" %% direct'));
  assert.equal(serialize(parse(updated).ir), updated);

  // Semantic mutation after parse falls back cleanly to canonical serialization
  const mutatedDag = parseDag('dag dependency\n  a "A"\n  b "B"\n  a --> b');
  mutatedDag.ir.nodes.push({ id: 'c', label: 'C' });
  mutatedDag.ir.edges.push({ id: 'e2', from: 'b', to: 'c', weight: 1 });
  const sMut = serialize(mutatedDag.ir);
  assert.equal(serialize(parse(sMut).ir), sMut);
  assert.equal(parseDag(sMut).ir.nodes.length, 3);

  const multiHyper = [
    'hypergraph undirected',
    '  vertex "Node A" "Node A"',
    '  vertex "Node B" "Node B"',
    '  hyperedge e1 "Collab" {',
    '    "Node A",',
    '    "Node B"',
    '  }',
  ].join('\n');
  assert.equal(assertRoundTripIdempotent(multiHyper, 'multiline-quoted-hyperedge'), multiHyper);
});

test('programmatic builder IRs from @mallard/core and fromIncidenceMatrix serialize and re-parse idempotently', () => {
  const builtDag = core.dag({
    mode: 'causal',
    nodes: [
      { id: 'Z', label: 'Age', attrs: { observed: true } },
      { id: 'X', label: 'Treat', attrs: { observed: true } },
      { id: 'Y', label: 'Out', attrs: { observed: true } },
      { id: 'U', label: 'Latent', attrs: { latent: true } },
    ],
    edges: [
      { from: 'Z', to: 'X' },
      { from: 'Z', to: 'Y' },
      { from: 'X', to: 'Y', weight: 2.5 },
      { from: 'U', to: 'Y', attrs: { confounder: true, bidirectional: true } },
    ],
    interventions: [{ variable: 'X', value: 1 }],
  });
  const sDag = serialize(builtDag);
  const rDag = parseDag(sDag);
  assert.deepEqual(errs(rDag), []);
  assert.equal(serialize(rDag.ir), sDag);
  assert.deepEqual(backdoorPaths(rDag.ir, 'X', 'Y'), [['X', 'Z', 'Y']]);
  assert.deepEqual(computeDagAnalysis(builtDag).waves, [['Z', 'U'], ['X'], ['Y']]);

  const builtHyper = core.hypergraph({
    mode: 'directed',
    vertices: ['A', 'B', 'C', 'D'],
    edges: [
      { id: 'e1', tail: ['A', 'B'], head: ['C'], label: 'Synth' },
      { id: 'e2', tail: ['C'], head: ['D'] },
    ],
  });
  const inc = toIncidenceMatrix(builtHyper);
  const inv = fromIncidenceMatrix(inc, { mode: 'directed' });
  const sInv = serialize(inv);
  const rInv = parseHypergraph(sInv);
  assert.deepEqual(errs(rInv), []);
  assert.deepEqual(toIncidenceMatrix(rInv.ir).values, inc.values);
  assert.equal(serialize(rInv.ir), sInv);
});

test('wrong keyword, unclosed bracket, registry dispatch, non-lattice join/meet, and factor sugar', () => {
  const wrong = parse('tree TD\n  root "Root"');
  assert.ok(errs(wrong).some((d) => d.code === 'E_SYNTAX' && d.line === 1 && d.column === 1));

  const empty = parse('');
  assert.ok(errs(empty).some((d) => d.code === 'E_SYNTAX' && d.line === 1 && d.column === 1));

  const unclosed = parse('hypergraph undirected\n  vertex a "A"\n  hyperedge e1 { a');
  assert.ok(errs(unclosed).some((d) => d.code === 'E_UNCLOSED_BRACKET' && d.line === 3));

  const badDirectedEmpty = parse('hypergraph directed\n  vertex a "A"\n  hyperedge e1 { } => { }');
  assert.ok(errs(badDirectedEmpty).some((d) => d.code === 'E_HYPEREDGE_EMPTY' && d.line === 3));

  const triBip = parse('bipartite\n  vertex a\n  vertex b\n  vertex c\n  hyperedge e1 { a, b, c }');
  assert.ok(errs(triBip).some((d) => d.code === 'E_BIPARTITE_COLORING'));

  const factorSugar = [
    'factorGraph TD',
    '  variable x1 "x1"',
    '  factor f1 "f(x1)"',
    '  hyperedge e1 { x1, f1 }',
  ].join('\n');
  const rSug = parseHypergraph(factorSugar);
  assert.deepEqual(errs(rSug), []);
  assert.equal((rSug.ir.vertices[0] as core.NodeSpec).attrs?.kind, 'variable');
  assert.equal((rSug.ir.vertices[1] as core.NodeSpec).attrs?.kind, 'factor');
  assert.equal(assertRoundTripIdempotent(factorSugar, 'factor-sugar'), factorSugar);

  // Non-lattice poset (M-like fork without top) returns null for join
  const nonLattice = parseDag('poset\n  bot\n  a\n  b\n  bot --> a\n  bot --> b');
  assert.equal(nonLattice.ir.analysis?.lattice?.isLattice, false);
  assert.equal(join(nonLattice.ir, 'a', 'b'), null);
  assert.equal(meet(nonLattice.ir, 'a', 'b'), 'bot');

  // DialectRegistry integration for all 8 keywords
  const reg = createDialectRegistry();
  reg.register({
    id: 'dag-hypergraph',
    diagramIds: [...diagramIds],
    keywords: [...DAG_HYPERGRAPH_KEYWORDS],
    parse,
    serialize,
  });
  for (const src of [
    'dag\n  a --> b',
    'poset\n  a --> b',
    'causalDag\n  observed a\n  observed b\n  a --> b',
    'hasse\n  a --> b',
    'lattice\n  a --> b',
    'hypergraph\n  vertex a\n  hyperedge e1 { a }',
    'bipartite\n  vertex a\n  vertex b\n  hyperedge e1 { a, b }',
    'factorGraph\n  variable x\n  factor f\n  hyperedge e1 { x, f }',
  ]) {
    const parsed = reg.parse(src);
    assert.deepEqual(errs(parsed), [], src);
    assert.equal(reg.serialize(parsed.ir), src);
  }
});
