// IR inputs built only through @mallard/core builders (leaf slices never parse with another leaf's dialect).
export function topologies(c: any): Record<string, any> {
  return {
    tree: c.tree({ root: { id: 'root', label: '根', children: [{ id: 'a', children: [{ id: 'a1' }] }, { id: 'b' }] }, extraEdges: [{ kind: 'back', from: 'a1', to: 'root' }] }),
    behaviorTree: c.behaviorTree({ id: 'r', kind: 'seq', status: 'running', children: [{ id: 'c', kind: 'cond', status: 'success' },
      { id: 'g', kind: 'humanGate', status: 'blocked_human', children: [{ id: 'p', kind: 'act', status: 'idle' }] }] }),
    searchTree: c.searchTree({ mode: 'mcts', collapsePruned: true, highlightPrincipalVariation: true, root: { id: 's0', N: 10, V: 0.5, status: 'active',
      children: [{ id: 's1', N: 6, V: 0.7, P: 0.6, pv: true, status: 'verified' }, { id: 's2', N: 4, V: 0.2, P: 0.4, status: 'pruned' }] } }),
    matrix: c.matrix({ kind: 'dsm', rows: ['a', 'b', 'c'], values: [[0, 1, 0], [0, 0, 1], [1, 0, 0]] }),
    dag: c.dag({ mode: 'causal', nodes: ['Z', 'X', 'Y'], edges: [['Z', 'X'], ['Z', 'Y'], ['X', 'Y']], interventions: [{ variable: 'X', value: '1' }] }),
    hypergraph: c.hypergraph({ vertices: ['A', 'B', 'C'], edges: [{ id: 'e1', members: ['A', 'B', 'C'] }, { id: 'e2', members: ['B', 'C'] }] }),
    petriNet: c.petriNet({ places: [{ id: 'p1', tokens: 1 }, { id: 'p2' }], transitions: [{ id: 't1', gate: 'human' }],
      arcs: [{ from: 'p1', to: 't1' }, { from: 't1', to: 'p2' }] }),
    wiringDiagram: c.wiringDiagram({ boxes: [{ id: 'a', inputs: [{ name: 'in', type: 'Text' }], outputs: [{ name: 'out', type: 'Plan' }] },
      { id: 'b', inputs: [{ name: 'in', type: 'Plan' }], outputs: [] }], wires: [{ from: 'a.out', to: 'b.in' }] }),
  };
}

/** 8 nodes, two disjoint simple cycles (b->c->d->b and f->g->f) plus acyclic edges: minimum feedback arc set = 2. */
export const CYCLIC8 = {
  nodes: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'],
  edges: [['a', 'b'], ['b', 'c'], ['c', 'd'], ['d', 'b'], ['d', 'e'], ['e', 'f'], ['f', 'g'], ['g', 'f'], ['g', 'h'], ['a', 'h']],
};

/** 20 nodes in 4 dense clusters of 5 joined by single bridges, axis order shuffled. */
export function clustered20() {
  const nodes = Array.from({ length: 20 }, (_, i) => `n${String(i).padStart(2, '0')}`);
  const edges: string[][] = [];
  for (let k = 0; k < 4; k++) for (let i = 0; i < 5; i++) for (let j = i + 1; j < 5; j++) edges.push([nodes[k * 5 + i], nodes[k * 5 + j]], [nodes[k * 5 + j], nodes[k * 5 + i]]);
  for (let k = 0; k < 3; k++) edges.push([nodes[k * 5 + 4], nodes[k * 5 + 5]], [nodes[k * 5 + 5], nodes[k * 5 + 4]]);
  return { nodes: shuffle(nodes, 7), edges };
}

export function rng(seed: number) {
  return () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export function shuffle<T>(xs: T[], seed: number): T[] {
  const r = rng(seed); const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
/** Bandwidth and linear-arrangement cost of an undirected edge list under an axis order. */
export function arrangement(order: string[], edges: string[][]) {
  const pos = new Map(order.map((id, i) => [id, i]));
  let bandwidth = 0, cost = 0;
  for (const [u, v] of edges) { const d = Math.abs(pos.get(u)! - pos.get(v)!); bandwidth = Math.max(bandwidth, d); cost += d; }
  return { bandwidth, cost };
}

/** Diagram keyword of a fence source (after an optional frontmatter, blank and %% lines). */
export function keywordOf(source: string): string {
  const ls = source.split('\n');
  let i = 0;
  if (ls[0]?.trim() === '---') { i = 1; while (i < ls.length && ls[i].trim() !== '---') i++; i++; }
  while (i < ls.length && (!ls[i].trim() || ls[i].trim().startsWith('%%'))) i++;
  return (ls[i] ?? '').trim().split(/\s/)[0];
}
const KIND: Record<string, string> = { causalDag: 'dag', hasse: 'dag', bt: 'behaviorTree', mcts: 'searchTree', petri: 'petriNet', stringDiagram: 'wiringDiagram' };
/** Stub dialect table for surface slices: mallard fences become builder IR (no other leaf's parser is used). */
export function stubDialects(c: any, diag?: any) {
  const t = topologies(c);
  const parse = (s: string) => ({ ir: t[KIND[keywordOf(s)] ?? keywordOf(s)] ?? c.graph({ nodes: ['plan', 'gate', 'ship'], edges: [['plan', 'gate'], ['gate', 'ship'], ['gate', 'plan']] }),
    diagnostics: diag ? [diag] : [] });
  return { mallard: { parse, serialize: () => '' }, mermaid: { parse, serialize: () => '' } };
}
