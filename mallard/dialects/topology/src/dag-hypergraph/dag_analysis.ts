import type { DagIR, EdgeSpec, NodeSpec } from '@mallard/core';
import type { DagAnalysis, DagCriticalPath, LatticeSummary } from './types.ts';

interface DagGraphView {
  nodeIds: string[];
  nodeMap: Map<string, NodeSpec>;
  directedEdges: EdgeSpec[];
  outEdges: Map<string, EdgeSpec[]>;
  inEdges: Map<string, EdgeSpec[]>;
  inDegree: Map<string, number>;
}

interface IncidentStep {
  neighbor: string;
  headAtCur: boolean;
  headAtNext: boolean;
}

function isBidirectedEdge(e: EdgeSpec): boolean {
  return e.attrs?.confounder === true || e.attrs?.bidirectional === true;
}

function buildDagGraphView(ir: DagIR): DagGraphView {
  const nodeIds: string[] = [];
  const nodeMap = new Map<string, NodeSpec>();

  const ensureNode = (spec: NodeSpec): void => {
    if (!nodeMap.has(spec.id)) {
      nodeMap.set(spec.id, spec);
      nodeIds.push(spec.id);
    }
  };

  for (const n of ir.nodes ?? []) {
    ensureNode(n);
  }
  for (const e of ir.edges ?? []) {
    ensureNode({ id: e.from });
    ensureNode({ id: e.to });
  }

  const outEdges = new Map<string, EdgeSpec[]>();
  const inEdges = new Map<string, EdgeSpec[]>();
  const inDegree = new Map<string, number>();
  for (const id of nodeIds) {
    outEdges.set(id, []);
    inEdges.set(id, []);
    inDegree.set(id, 0);
  }

  const directedEdges: EdgeSpec[] = [];
  for (const e of ir.edges ?? []) {
    if (isBidirectedEdge(e)) continue;
    directedEdges.push(e);
    outEdges.get(e.from)!.push(e);
    inEdges.get(e.to)!.push(e);
    inDegree.set(e.to, (inDegree.get(e.to) ?? 0) + 1);
  }

  return { nodeIds, nodeMap, directedEdges, outEdges, inEdges, inDegree };
}

function kahnTopologicalSort(view: DagGraphView): string[] | undefined {
  const deg = new Map(view.inDegree);
  const queue: string[] = [];
  for (const id of view.nodeIds) {
    if ((deg.get(id) ?? 0) === 0) queue.push(id);
  }

  const order: string[] = [];
  for (let head = 0; head < queue.length; head++) {
    const u = queue[head];
    order.push(u);
    for (const e of view.outEdges.get(u) ?? []) {
      const next = (deg.get(e.to) ?? 0) - 1;
      deg.set(e.to, next);
      if (next === 0) queue.push(e.to);
    }
  }

  return order.length === view.nodeIds.length ? order : undefined;
}

function computeWaves(view: DagGraphView, topoOrder: readonly string[]): string[][] {
  if (topoOrder.length === 0) return [];
  const waveOf = new Map<string, number>();
  for (const u of topoOrder) {
    let w = 0;
    for (const e of view.inEdges.get(u) ?? []) {
      w = Math.max(w, (waveOf.get(e.from) ?? 0) + 1);
    }
    waveOf.set(u, w);
  }
  const maxWave = Math.max(0, ...waveOf.values());
  const waves: string[][] = Array.from({ length: maxWave + 1 }, () => []);
  for (const id of view.nodeIds) {
    waves[waveOf.get(id) ?? 0].push(id);
  }
  return waves;
}

function nodeDuration(node: NodeSpec | undefined): number | undefined {
  const d = node?.attrs?.duration;
  return typeof d === 'number' && Number.isFinite(d) ? d : undefined;
}

function computeCriticalPath(view: DagGraphView, topoOrder: readonly string[]): DagCriticalPath {
  if (topoOrder.length === 0) return { path: [], length: 0 };

  const hasNodeDurations = view.nodeIds.some((id) => nodeDuration(view.nodeMap.get(id)) !== undefined);
  const dist = new Map<string, number>();
  const prev = new Map<string, string | null>();

  for (const u of topoOrder) {
    const base = hasNodeDurations ? (nodeDuration(view.nodeMap.get(u)) ?? 0) : 0;
    dist.set(u, base);
    prev.set(u, null);
  }

  for (const u of topoOrder) {
    const du = dist.get(u) ?? 0;
    for (const e of view.outEdges.get(u) ?? []) {
      const w = typeof e.weight === 'number' && Number.isFinite(e.weight) ? e.weight : 1;
      const stepCost = hasNodeDurations
        ? (nodeDuration(view.nodeMap.get(e.to)) ?? 0) + (w !== 1 ? w : 0)
        : w;
      const cand = du + stepCost;
      if (cand > (dist.get(e.to) ?? -Infinity)) {
        dist.set(e.to, cand);
        prev.set(e.to, u);
      }
    }
  }

  let bestEnd = topoOrder[0];
  let bestLen = dist.get(bestEnd) ?? 0;
  for (const id of view.nodeIds) {
    const d = dist.get(id) ?? 0;
    if (d > bestLen) {
      bestLen = d;
      bestEnd = id;
    }
  }

  const path: string[] = [];
  let cur: string | null = bestEnd;
  while (cur !== null) {
    path.push(cur);
    cur = prev.get(cur) ?? null;
  }
  path.reverse();
  return { path, length: bestLen };
}

function computeReachability(
  view: DagGraphView,
  topoOrder: readonly string[],
): { reach: Map<string, Set<string>>; ancestors: Map<string, Set<string>> } {
  const reach = new Map<string, Set<string>>();
  const ancestors = new Map<string, Set<string>>();
  for (const id of view.nodeIds) {
    reach.set(id, new Set([id]));
    ancestors.set(id, new Set([id]));
  }
  for (let i = topoOrder.length - 1; i >= 0; i--) {
    const u = topoOrder[i];
    const ru = reach.get(u)!;
    for (const e of view.outEdges.get(u) ?? []) {
      for (const x of reach.get(e.to) ?? []) ru.add(x);
    }
  }
  for (const u of topoOrder) {
    const au = ancestors.get(u)!;
    for (const e of view.inEdges.get(u) ?? []) {
      for (const x of ancestors.get(e.from) ?? []) au.add(x);
    }
  }
  return { reach, ancestors };
}

function uniqueLeastElement(
  candidates: readonly string[],
  reach: ReadonlyMap<string, ReadonlySet<string>>,
): string | null {
  let best: string | null = null;
  for (const c of candidates) {
    const rc = reach.get(c);
    if (!rc) continue;
    if (candidates.every((other) => rc.has(other))) {
      if (best !== null && best !== c) return null;
      best = c;
    }
  }
  return best;
}

function uniqueGreatestElement(
  candidates: readonly string[],
  ancestors: ReadonlyMap<string, ReadonlySet<string>>,
): string | null {
  let best: string | null = null;
  for (const c of candidates) {
    const ac = ancestors.get(c);
    if (!ac) continue;
    if (candidates.every((other) => ac.has(other))) {
      if (best !== null && best !== c) return null;
      best = c;
    }
  }
  return best;
}

function computeLatticeSummary(
  view: DagGraphView,
  topoOrder: readonly string[],
): LatticeSummary {
  const minimal = view.nodeIds.filter((id) => (view.inEdges.get(id)?.length ?? 0) === 0);
  const maximal = view.nodeIds.filter((id) => (view.outEdges.get(id)?.length ?? 0) === 0);

  if (view.nodeIds.length === 0) {
    return { minimal, maximal, isLattice: false };
  }

  const { reach, ancestors } = computeReachability(view, topoOrder);
  const bottom =
    view.nodeIds.find((id) => reach.get(id)?.size === view.nodeIds.length) ?? undefined;
  const top =
    view.nodeIds.find((id) => ancestors.get(id)?.size === view.nodeIds.length) ?? undefined;

  let isLattice = bottom !== undefined && top !== undefined;
  if (isLattice && view.nodeIds.length <= 200) {
    for (let i = 0; i < view.nodeIds.length && isLattice; i++) {
      const a = view.nodeIds[i];
      const ra = reach.get(a)!;
      const aa = ancestors.get(a)!;
      for (let j = i + 1; j < view.nodeIds.length; j++) {
        const b = view.nodeIds[j];
        const rb = reach.get(b)!;
        const ab = ancestors.get(b)!;
        const ubs = view.nodeIds.filter((x) => ra.has(x) && rb.has(x));
        const lbs = view.nodeIds.filter((x) => aa.has(x) && ab.has(x));
        if (uniqueLeastElement(ubs, reach) === null || uniqueGreatestElement(lbs, ancestors) === null) {
          isLattice = false;
          break;
        }
      }
    }
  }

  return {
    minimal,
    maximal,
    ...(bottom !== undefined ? { bottom } : {}),
    ...(top !== undefined ? { top } : {}),
    isLattice,
  };
}

/**
 * Compute topological order, wave layering, critical path, and poset/lattice extrema
 * metadata for a `DagIR`.
 */
export function computeDagAnalysis(ir: DagIR): DagAnalysis {
  const view = buildDagGraphView(ir);
  const topo = kahnTopologicalSort(view);
  if (!topo) return { acyclic: false };
  return {
    acyclic: true,
    topologicalOrder: topo,
    waves: computeWaves(view, topo),
    criticalPath: computeCriticalPath(view, topo),
    lattice: computeLatticeSummary(view, topo),
  };
}

/** Least upper bound (join, a ∨ b) in an acyclic poset/lattice DAG, or `null` if absent. */
export function join(ir: DagIR, a: string, b: string): string | null {
  const view = buildDagGraphView(ir);
  if (!view.nodeMap.has(a) || !view.nodeMap.has(b)) return null;
  const topo = kahnTopologicalSort(view);
  if (!topo) return null;
  const { reach } = computeReachability(view, topo);
  const ra = reach.get(a)!;
  const rb = reach.get(b)!;
  const ubs = view.nodeIds.filter((x) => ra.has(x) && rb.has(x));
  return uniqueLeastElement(ubs, reach);
}

/** Greatest lower bound (meet, a ∧ b) in an acyclic poset/lattice DAG, or `null` if absent. */
export function meet(ir: DagIR, a: string, b: string): string | null {
  const view = buildDagGraphView(ir);
  if (!view.nodeMap.has(a) || !view.nodeMap.has(b)) return null;
  const topo = kahnTopologicalSort(view);
  if (!topo) return null;
  const { ancestors } = computeReachability(view, topo);
  const aa = ancestors.get(a)!;
  const ab = ancestors.get(b)!;
  const lbs = view.nodeIds.filter((x) => aa.has(x) && ab.has(x));
  return uniqueGreatestElement(lbs, ancestors);
}

function buildCausalAdjacency(ir: DagIR): {
  adj: Map<string, IncidentStep[]>;
  parents: Map<string, string[]>;
  children: Map<string, string[]>;
} {
  const adj = new Map<string, IncidentStep[]>();
  const parents = new Map<string, string[]>();
  const children = new Map<string, string[]>();

  const ensure = (id: string): void => {
    if (!adj.has(id)) adj.set(id, []);
    if (!parents.has(id)) parents.set(id, []);
    if (!children.has(id)) children.set(id, []);
  };

  for (const n of ir.nodes ?? []) ensure(n.id);
  for (const e of ir.edges ?? []) {
    ensure(e.from);
    ensure(e.to);
    if (isBidirectedEdge(e)) {
      adj.get(e.from)!.push({ neighbor: e.to, headAtCur: true, headAtNext: true });
      adj.get(e.to)!.push({ neighbor: e.from, headAtCur: true, headAtNext: true });
    } else {
      adj.get(e.from)!.push({ neighbor: e.to, headAtCur: false, headAtNext: true });
      adj.get(e.to)!.push({ neighbor: e.from, headAtCur: true, headAtNext: false });
      parents.get(e.to)!.push(e.from);
      children.get(e.from)!.push(e.to);
    }
  }
  return { adj, parents, children };
}

function collectAncestors(condSet: ReadonlySet<string>, parents: ReadonlyMap<string, readonly string[]>): Set<string> {
  const an = new Set<string>(condSet);
  const q = [...condSet];
  for (let head = 0; head < q.length; head++) {
    const cur = q[head];
    for (const p of parents.get(cur) ?? []) {
      if (!an.has(p)) {
        an.add(p);
        q.push(p);
      }
    }
  }
  return an;
}

function enumerateOpenPaths(
  ir: DagIR,
  from: string,
  to: string,
  conditionOn: Iterable<string> | undefined,
  requireIntoStart: boolean,
): string[][] {
  if (!from || !to || from === to) return [];
  const { adj, parents } = buildCausalAdjacency(ir);
  if (!adj.has(from) || !adj.has(to)) return [];

  const condSet = new Set(conditionOn ?? []);
  const ancestorsOfZ = collectAncestors(condSet, parents);

  const results: string[][] = [];
  const seenPaths = new Set<string>();
  const visited = new Set<string>([from]);
  const path = [from];

  const dfs = (cur: string, headFromPrev: boolean, isStart: boolean): void => {
    for (const step of adj.get(cur) ?? []) {
      if (isStart && requireIntoStart && !step.headAtCur) continue;

      if (!isStart) {
        const isCollider = headFromPrev && step.headAtCur;
        const isOpen = isCollider ? ancestorsOfZ.has(cur) : !condSet.has(cur);
        if (!isOpen) continue;
      }

      if (step.neighbor === to) {
        const full = [...path, to];
        const key = full.join('\0');
        if (!seenPaths.has(key)) {
          seenPaths.add(key);
          results.push(full);
        }
        continue;
      }

      if (visited.has(step.neighbor)) continue;
      visited.add(step.neighbor);
      path.push(step.neighbor);
      dfs(step.neighbor, step.headAtNext, false);
      path.pop();
      visited.delete(step.neighbor);
    }
  };

  dfs(from, false, true);
  return results;
}

/**
 * Enumerate open (d-connecting) back-door node-ID paths from `treatment` to `outcome`
 * given `conditionOn` (default empty). A back-door path starts with an edge having an
 * arrowhead into `treatment` (directed `u -> treatment` or bidirected `u <-> treatment`).
 */
export function backdoorPaths(
  ir: DagIR,
  treatment: string,
  outcome: string,
  conditionOn?: Iterable<string>,
): string[][] {
  return enumerateOpenPaths(ir, treatment, outcome, conditionOn, true);
}

/** Enumerate all open (d-connecting) undirected paths between `from` and `to` given `conditionOn`. */
export function openPaths(
  ir: DagIR,
  from: string,
  to: string,
  conditionOn?: Iterable<string>,
): string[][] {
  return enumerateOpenPaths(ir, from, to, conditionOn, false);
}

/** Return true iff `x` and `y` are d-separated given `conditionOn` in the causal DAG / ADMG. */
export function isDSeparated(
  ir: DagIR,
  x: string,
  y: string,
  conditionOn?: Iterable<string>,
): boolean {
  return enumerateOpenPaths(ir, x, y, conditionOn, false).length === 0;
}

/**
 * Check Pearl's back-door criterion for adjustment set `adjustSet`:
 * (1) no node in `adjustSet` is a directed descendant of `treatment`, and
 * (2) `adjustSet` blocks every back-door path between `treatment` and `outcome`.
 */
export function isValidAdjustmentSet(
  ir: DagIR,
  treatment: string,
  outcome: string,
  adjustSet: Iterable<string>,
): boolean {
  const { children } = buildCausalAdjacency(ir);
  const descendants = new Set<string>([treatment]);
  const q = [treatment];
  for (let head = 0; head < q.length; head++) {
    const u = q[head];
    for (const v of children.get(u) ?? []) {
      if (!descendants.has(v)) {
        descendants.add(v);
        q.push(v);
      }
    }
  }
  const set = new Set(adjustSet);
  for (const z of set) {
    if (descendants.has(z) || z === outcome) return false;
  }
  return backdoorPaths(ir, treatment, outcome, set).length === 0;
}
