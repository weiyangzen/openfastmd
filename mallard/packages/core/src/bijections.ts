import { isMathKind, isMathIR } from './math/validate.ts';
import { toTransitionMatrix } from './math/relations.ts';
import type {
  BehaviorNode,
  EdgeSpec,
  GenericNodeLinkIR,
  GraphIR,
  HyperedgeSpec,
  HypergraphIR,
  HypergraphMode,
  MallardDocumentIR,
  MatrixAggregate,
  MatrixIR,
  NodeSpec,
  PetriNetIR,
  SearchNode,
  TreeNode,
} from './ir.ts';

export interface AdjacencyMatrixOptions {
  aggregate?: MatrixAggregate;
}

export interface IncidenceToHypergraphOptions {
  mode?: HypergraphMode;
}

interface ExtractedEdge {
  id: string;
  from: string;
  to: string;
  weight: number;
}

function addAxis(axes: string[], seen: Set<string>, id: string): void {
  if (!seen.has(id)) {
    seen.add(id);
    axes.push(id);
  }
}

function collectTreeProjection(
  roots: readonly TreeNode[],
  extraEdges: readonly { id?: string; kind: string; from: string; to: string }[],
): { axes: string[]; edges: ExtractedEdge[] } {
  const axes: string[] = [];
  const seen = new Set<string>();
  const edges: ExtractedEdge[] = [];

  const visit = (node: TreeNode): void => {
    addAxis(axes, seen, node.id);
    for (const child of node.children ?? []) {
      edges.push({ id: `${node.id}->${child.id}`, from: node.id, to: child.id, weight: 1 });
      visit(child);
    }
  };
  for (const r of roots) visit(r);

  for (const ex of extraEdges) {
    addAxis(axes, seen, ex.from);
    addAxis(axes, seen, ex.to);
    edges.push({
      id: ex.id ?? `${ex.kind}:${ex.from}->${ex.to}`,
      from: ex.from,
      to: ex.to,
      weight: 1,
    });
  }
  return { axes, edges };
}

function collectGenericHierarchy(root: BehaviorNode | SearchNode): { axes: string[]; edges: ExtractedEdge[] } {
  const axes: string[] = [];
  const seen = new Set<string>();
  const edges: ExtractedEdge[] = [];
  const visit = (node: { id: string; children?: Array<{ id: string; children?: any[] }> }): void => {
    addAxis(axes, seen, node.id);
    for (const child of node.children ?? []) {
      edges.push({ id: `${node.id}->${child.id}`, from: node.id, to: child.id, weight: 1 });
      visit(child);
    }
  };
  visit(root);
  return { axes, edges };
}

function aggregateWeights(weights: readonly number[], aggregate: MatrixAggregate): number {
  if (weights.length === 0) return 0;
  switch (aggregate) {
    case 'sum':
      return weights.reduce((a, b) => a + b, 0);
    case 'count':
    case 'multiset':
      return weights.length;
    case 'max':
      return Math.max(...weights);
    case 'last':
      return weights[weights.length - 1];
  }
}

/**
 * Project any graph-like, tree, DAG, wiring, Petri net, or dialect IR into a
 * square adjacency MatrixIR preserving per-cell source edgeIds.
 */
export function toAdjacencyMatrix(
  ir: MallardDocumentIR,
  opts: AdjacencyMatrixOptions = {},
): MatrixIR {
  if (isMathKind(ir.type)) {
    if (isMathIR(ir) && ir.type === 'markovChain') return toTransitionMatrix(ir);
    throw new TypeError('Unsupported math adjacency projection');
  }
  const aggregate: MatrixAggregate = opts.aggregate ?? 'sum';

  if (ir.type === 'matrix') {
    const m = ir as MatrixIR;
    const cols = [...(m.cols ?? m.rows)];
    return {
      type: 'matrix',
      kind: 'adjacency',
      rows: [...m.rows],
      cols,
      values: m.values.map((r) => [...r]),
      edgeIds: m.edgeIds
        ? m.edgeIds.map((r) => r.map((cell) => [...cell]))
        : m.rows.map(() => cols.map(() => [])),
    };
  }

  if (ir.type === 'hypergraph') {
    return toAdjacencyMatrix(toLeviBipartite(ir as HypergraphIR), opts);
  }

  let axes: string[] = [];
  let edges: ExtractedEdge[] = [];

  if (ir.type === 'tree') {
    const t = ir as { root: TreeNode | TreeNode[]; extraEdges?: Array<{ id?: string; kind: string; from: string; to: string }> };
    const roots = Array.isArray(t.root) ? t.root : [t.root];
    ({ axes, edges } = collectTreeProjection(roots, t.extraEdges ?? []));
  } else if (ir.type === 'behaviorTree' || ir.type === 'searchTree') {
    const bt = ir as { root: BehaviorNode | SearchNode };
    ({ axes, edges } = collectGenericHierarchy(bt.root));
  } else if (ir.type === 'wiringDiagram') {
    const w = ir as { boxes: Array<{ id: string }>; wires: Array<{ id?: string; from: string; to: string }> };
    axes = w.boxes.map((b) => b.id);
    const seen = new Set(axes);
    edges = w.wires.map((wire, i) => {
      const from = wire.from.split('.')[0];
      const to = wire.to.split('.')[0];
      addAxis(axes, seen, from);
      addAxis(axes, seen, to);
      return { id: wire.id ?? `e${i + 1}`, from, to, weight: 1 };
    });
  } else if (ir.type === 'petriNet') {
    const p = ir as PetriNetIR;
    axes = [...p.places.map((x) => x.id), ...p.transitions.map((x) => x.id)];
    const seen = new Set(axes);
    edges = p.arcs.map((arc, i) => {
      addAxis(axes, seen, arc.from);
      addAxis(axes, seen, arc.to);
      return { id: arc.id ?? `e${i + 1}`, from: arc.from, to: arc.to, weight: arc.weight ?? 1 };
    });
  } else {
    const g = ir as GenericNodeLinkIR;
    const seen = new Set<string>();
    for (const node of g.nodes ?? []) {
      const id = typeof node === 'string' ? node : node.id;
      addAxis(axes, seen, id);
    }
    const undirected = g.type === 'graph' && g.directed === false;
    const rawEdges = g.edges ?? [];
    for (let i = 0; i < rawEdges.length; i++) {
      const e = rawEdges[i];
      const from = e.from ?? e.source;
      const to = e.to ?? e.target;
      if (!from || !to) continue;
      addAxis(axes, seen, from);
      addAxis(axes, seen, to);
      const id = e.id ?? `e${i + 1}`;
      const weight = typeof e.weight === 'number' ? e.weight : 1;
      edges.push({ id, from, to, weight });
      if (undirected && from !== to) {
        edges.push({ id, from: to, to: from, weight });
      }
    }
  }

  const n = axes.length;
  const idx = new Map(axes.map((id, i) => [id, i]));
  const cellWeights: number[][][] = Array.from({ length: n }, () => Array.from({ length: n }, () => []));
  const edgeIds: string[][][] = Array.from({ length: n }, () => Array.from({ length: n }, () => []));

  for (const e of edges) {
    const r = idx.get(e.from);
    const c = idx.get(e.to);
    if (r === undefined || c === undefined) continue;
    cellWeights[r][c].push(e.weight);
    edgeIds[r][c].push(e.id);
  }

  const values = cellWeights.map((row) => row.map((ws) => aggregateWeights(ws, aggregate)));

  return {
    type: 'matrix',
    kind: 'adjacency',
    rows: axes,
    cols: [...axes],
    values,
    edgeIds,
  };
}

/**
 * Invert an adjacency, DSM, or transition MatrixIR into a GraphIR with one edge
 * per non-zero cell (`weight = value`).
 */
export function fromMatrixToGraph(m: MatrixIR): GraphIR {
  const cols = m.cols ?? m.rows;
  const nodeIds: string[] = [];
  const seen = new Set<string>();
  for (const id of m.rows) addAxis(nodeIds, seen, id);
  for (const id of cols) addAxis(nodeIds, seen, id);

  const nodes: NodeSpec[] = nodeIds.map((id) => ({ id }));
  const edges: EdgeSpec[] = [];
  let seq = 0;

  for (let i = 0; i < m.rows.length; i++) {
    const row = m.values[i] ?? [];
    for (let j = 0; j < cols.length; j++) {
      const value = row[j] ?? 0;
      if (value === 0) continue;
      seq += 1;
      const cellIds = m.edgeIds?.[i]?.[j];
      const id =
        cellIds && cellIds.length === 1
          ? cellIds[0]
          : cellIds && cellIds.length > 1
            ? cellIds.join('+')
            : `e${seq}`;
      edges.push({
        id,
        from: m.rows[i],
        to: cols[j],
        weight: value,
      });
    }
  }

  return {
    type: 'graph',
    directed: true,
    nodes,
    edges,
  };
}

/**
 * Project a HypergraphIR or PetriNetIR into a signed incidence MatrixIR.
 * Hypergraphs: +1 for undirected members, -1 tail / +1 head for directed hyperedges.
 * Petri nets: rows = places, cols = transitions, W(t->p) - W(p->t).
 */
export function toIncidenceMatrix(ir: HypergraphIR | PetriNetIR): MatrixIR {
  if (ir.type === 'petriNet') {
    const rows = ir.places.map((p) => p.id);
    const cols = ir.transitions.map((t) => t.id);
    const pIdx = new Map(rows.map((id, i) => [id, i]));
    const tIdx = new Map(cols.map((id, i) => [id, i]));
    const values = rows.map(() => cols.map(() => 0));

    for (const arc of ir.arcs) {
      if (arc.inhibitor) continue;
      const weight = arc.weight ?? 1;
      const fp = pIdx.get(arc.from);
      const tt = tIdx.get(arc.to);
      if (fp !== undefined && tt !== undefined) {
        values[fp][tt] -= weight;
      }
      const ft = tIdx.get(arc.from);
      const tp = pIdx.get(arc.to);
      if (ft !== undefined && tp !== undefined) {
        values[tp][ft] += weight;
      }
    }

    return {
      type: 'matrix',
      kind: 'incidence',
      rows,
      cols,
      values,
    };
  }

  const rows = ir.vertices.map((v) => (typeof v === 'string' ? v : v.id));
  const cols = ir.edges.map((e) => e.id);
  const vIdx = new Map(rows.map((id, i) => [id, i]));
  const values = rows.map(() => cols.map(() => 0));

  for (let c = 0; c < ir.edges.length; c++) {
    const edge = ir.edges[c];
    const isDirected =
      ir.mode === 'directed' ||
      (edge.members === undefined && (edge.tail !== undefined || edge.head !== undefined));
    if (isDirected) {
      for (const v of edge.tail ?? []) {
        const r = vIdx.get(v);
        if (r !== undefined) values[r][c] -= 1;
      }
      for (const v of edge.head ?? []) {
        const r = vIdx.get(v);
        if (r !== undefined) values[r][c] += 1;
      }
    } else {
      for (const v of edge.members ?? []) {
        const r = vIdx.get(v);
        if (r !== undefined) values[r][c] = 1;
      }
    }
  }

  return {
    type: 'matrix',
    kind: 'incidence',
    rows,
    cols,
    values,
  };
}

/**
 * Invert an incidence MatrixIR back into a HypergraphIR.
 * Infers `directed` mode automatically when negative entries exist unless `opts.mode` overrides it.
 */
export function fromIncidenceMatrix(
  m: MatrixIR,
  opts: IncidenceToHypergraphOptions = {},
): HypergraphIR {
  const cols = m.cols ?? [];
  const hasNegative = m.values.some((row) => row.some((v) => v < 0));
  const mode: HypergraphMode = opts.mode ?? (hasNegative ? 'directed' : 'undirected');
  const vertices: NodeSpec[] = m.rows.map((id) => ({ id }));
  const edges: HyperedgeSpec[] = [];

  for (let c = 0; c < cols.length; c++) {
    const id = cols[c];
    if (mode === 'directed') {
      const tail: string[] = [];
      const head: string[] = [];
      for (let r = 0; r < m.rows.length; r++) {
        const val = m.values[r]?.[c] ?? 0;
        if (val < 0) {
          const count = Math.max(1, Math.round(-val));
          for (let k = 0; k < count; k++) tail.push(m.rows[r]);
        } else if (val > 0) {
          const count = Math.max(1, Math.round(val));
          for (let k = 0; k < count; k++) head.push(m.rows[r]);
        }
      }
      edges.push({ id, tail, head });
    } else {
      const members: string[] = [];
      for (let r = 0; r < m.rows.length; r++) {
        if ((m.values[r]?.[c] ?? 0) !== 0) members.push(m.rows[r]);
      }
      edges.push({ id, members });
    }
  }

  return {
    type: 'hypergraph',
    mode,
    vertices,
    edges,
  };
}

/**
 * Convert a HypergraphIR (or PetriNetIR) into its Levi bipartite GraphIR
 * with one node per vertex and one node per hyperedge.
 */
export function toLeviBipartite(h: HypergraphIR | PetriNetIR): GraphIR {
  if (h.type === 'petriNet') {
    const nodes: NodeSpec[] = [
      ...h.places.map((p) => ({
        id: p.id,
        ...(p.label !== undefined ? { label: p.label } : {}),
        attrs: { leviPart: 'place' },
      })),
      ...h.transitions.map((t) => ({
        id: t.id,
        ...(t.label !== undefined ? { label: t.label } : {}),
        attrs: { leviPart: 'transition' },
      })),
    ];
    const edges: EdgeSpec[] = h.arcs.map((a, i) => ({
      id: a.id ?? `e${i + 1}`,
      from: a.from,
      to: a.to,
      weight: a.weight ?? 1,
    }));
    return { type: 'graph', directed: true, nodes, edges };
  }

  const vertexNodes: NodeSpec[] = h.vertices.map((v) =>
    typeof v === 'string'
      ? { id: v, attrs: { leviPart: 'vertex' } }
      : {
          id: v.id,
          ...(v.label !== undefined ? { label: v.label } : {}),
          attrs: { ...(v.attrs ?? {}), leviPart: 'vertex' },
        },
  );
  const edgeNodes: NodeSpec[] = h.edges.map((e) => ({
    id: e.id,
    ...(e.label !== undefined ? { label: e.label } : {}),
    attrs: { leviPart: 'hyperedge' },
  }));

  const isDirected =
    h.mode === 'directed' ||
    h.edges.some((e) => e.members === undefined && (e.tail !== undefined || e.head !== undefined));

  const edges: EdgeSpec[] = [];
  let seq = 0;

  for (const edge of h.edges) {
    if (isDirected && (edge.tail !== undefined || edge.head !== undefined)) {
      for (const v of edge.tail ?? []) {
        seq += 1;
        edges.push({ id: `e${seq}`, from: v, to: edge.id, weight: 1 });
      }
      for (const v of edge.head ?? []) {
        seq += 1;
        edges.push({ id: `e${seq}`, from: edge.id, to: v, weight: 1 });
      }
    } else {
      for (const v of edge.members ?? []) {
        seq += 1;
        edges.push({ id: `e${seq}`, from: v, to: edge.id, weight: 1 });
      }
    }
  }

  return {
    type: 'graph',
    directed: isDirected,
    nodes: [...vertexNodes, ...edgeNodes],
    edges,
  };
}
