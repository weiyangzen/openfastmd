import type {
  MatrixFeedbackCell,
  MatrixIR,
  ReorderKind,
  ReorderOptions,
  ReorderResult,
} from './ir.ts';

function popcount(x: number): number {
  let c = 0;
  let n = x;
  while (n !== 0) {
    n &= n - 1;
    c += 1;
  }
  return c;
}

function tarjanSCC(n: number, adj: number[][]): number[][] {
  let index = 0;
  const indices = new Int32Array(n).fill(-1);
  const lowlink = new Int32Array(n).fill(-1);
  const onStack = new Uint8Array(n);
  const stack: number[] = [];
  const sccs: number[][] = [];

  const strongConnect = (v: number): void => {
    indices[v] = index;
    lowlink[v] = index;
    index += 1;
    stack.push(v);
    onStack[v] = 1;

    for (const w of adj[v]) {
      if (indices[w] === -1) {
        strongConnect(w);
        if (lowlink[w] < lowlink[v]) lowlink[v] = lowlink[w];
      } else if (onStack[w] === 1) {
        if (indices[w] < lowlink[v]) lowlink[v] = indices[w];
      }
    }

    if (lowlink[v] === indices[v]) {
      const comp: number[] = [];
      while (true) {
        const w = stack.pop()!;
        onStack[w] = 0;
        comp.push(w);
        if (w === v) break;
      }
      comp.sort((a, b) => a - b);
      sccs.push(comp);
    }
  };

  for (let v = 0; v < n; v++) {
    if (indices[v] === -1) strongConnect(v);
  }
  return sccs;
}

function orderCondensationSinksFirst(sccs: number[][], adj: number[][]): number[][] {
  const cCount = sccs.length;
  if (cCount <= 1) return sccs;

  const compOf = new Int32Array(adj.length);
  const minVert = sccs.map((comp) => comp[0]);
  for (let c = 0; c < cCount; c++) {
    for (const v of sccs[c]) compOf[v] = c;
  }

  // Reverse condensation edges: if c1 -> c2 in original graph, c2 must appear before c1.
  const revAdj: Set<number>[] = Array.from({ length: cCount }, () => new Set<number>());
  const outDeg = new Int32Array(cCount);
  for (let u = 0; u < adj.length; u++) {
    const cu = compOf[u];
    for (const v of adj[u]) {
      const cv = compOf[v];
      if (cu !== cv && !revAdj[cv].has(cu)) {
        revAdj[cv].add(cu);
        outDeg[cu] += 1;
      }
    }
  }

  const ready: number[] = [];
  for (let c = 0; c < cCount; c++) {
    if (outDeg[c] === 0) ready.push(c);
  }

  const ordered: number[][] = [];
  while (ready.length > 0) {
    ready.sort((a, b) => minVert[a] - minVert[b]);
    const c = ready.shift()!;
    ordered.push(sccs[c]);
    for (const prevC of revAdj[c]) {
      outDeg[prevC] -= 1;
      if (outDeg[prevC] === 0) ready.push(prevC);
    }
  }
  return ordered;
}

/**
 * Exact Minimum Feedback Arc Set in sink-first order for SCC size <= 14.
 * Placing `v` after `mask` means edges `u -> v` (u in mask) lie in the upper triangle.
 */
function orderSccExact(verts: number[], hasEdge: boolean[][]): number[] {
  const k = verts.length;
  if (k <= 1) return [...verts];
  const full = (1 << k) - 1;
  const predMask = new Int32Array(k);
  for (let v = 0; v < k; v++) {
    let m = 0;
    for (let u = 0; u < k; u++) {
      if (u !== v && hasEdge[verts[u]][verts[v]]) m |= 1 << u;
    }
    predMask[v] = m;
  }

  const dp = new Int32Array(full + 1).fill(1e9);
  const lastChoice = new Int8Array(full + 1).fill(-1);
  dp[0] = 0;

  for (let mask = 0; mask < full; mask++) {
    const base = dp[mask];
    if (base >= 1e9) continue;
    for (let v = 0; v < k; v++) {
      if ((mask & (1 << v)) !== 0) continue;
      const next = mask | (1 << v);
      const cost = base + popcount(mask & predMask[v]);
      if (cost < dp[next]) {
        dp[next] = cost;
        lastChoice[next] = v;
      }
    }
  }

  const res: number[] = new Array(k);
  let cur = full;
  for (let pos = k - 1; pos >= 0; pos--) {
    const v = lastChoice[cur];
    res[pos] = verts[v];
    cur ^= 1 << v;
  }
  return res;
}

/** Greedy Eades-Lin-Smyth feedback minimization in sink-first order for large SCCs. */
function orderSccGreedy(verts: number[], hasEdge: boolean[][]): number[] {
  const active = new Set(verts);
  const sinkEnd: number[] = [];
  const sourceEnd: number[] = [];

  while (active.size > 0) {
    let progressed = true;
    while (progressed) {
      progressed = false;
      for (const u of [...active]) {
        let outD = 0;
        for (const v of active) if (u !== v && hasEdge[u][v]) outD += 1;
        if (outD === 0) {
          active.delete(u);
          sinkEnd.push(u);
          progressed = true;
        }
      }
      for (const u of [...active]) {
        let inD = 0;
        for (const v of active) if (u !== v && hasEdge[v][u]) inD += 1;
        if (inD === 0) {
          active.delete(u);
          sourceEnd.push(u);
          progressed = true;
        }
      }
    }
    if (active.size === 0) break;

    let bestU = -1;
    let bestScore = -1e9;
    let placeAtSink = true;
    for (const u of active) {
      let inD = 0;
      let outD = 0;
      for (const v of active) {
        if (u === v) continue;
        if (hasEdge[v][u]) inD += 1;
        if (hasEdge[u][v]) outD += 1;
      }
      if (inD - outD > bestScore) {
        bestScore = inD - outD;
        bestU = u;
        placeAtSink = true;
      }
      if (outD - inD > bestScore) {
        bestScore = outD - inD;
        bestU = u;
        placeAtSink = false;
      }
    }
    active.delete(bestU);
    if (placeAtSink) sinkEnd.push(bestU);
    else sourceEnd.push(bestU);
  }

  return [...sinkEnd, ...sourceEnd.reverse()];
}

function topologicalOrder(n: number, values: number[][]): number[] {
  const adj: number[][] = Array.from({ length: n }, () => []);
  const hasEdge: boolean[][] = Array.from({ length: n }, () => Array<boolean>(n).fill(false));
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i !== j && (values[i]?.[j] ?? 0) !== 0) {
        adj[i].push(j);
        hasEdge[i][j] = true;
      }
    }
  }

  const sccs = orderCondensationSinksFirst(tarjanSCC(n, adj), adj);
  const order: number[] = [];
  for (const comp of sccs) {
    if (comp.length <= 14) {
      order.push(...orderSccExact(comp, hasEdge));
    } else {
      order.push(...orderSccGreedy(comp, hasEdge));
    }
  }
  return order;
}

function buildSymmetricAdj(n: number, values: number[][]): number[][] {
  const sets: Set<number>[] = Array.from({ length: n }, () => new Set<number>());
  for (let i = 0; i < n; i++) {
    for (let j = 0; j < n; j++) {
      if (i !== j && ((values[i]?.[j] ?? 0) !== 0 || (values[j]?.[i] ?? 0) !== 0)) {
        sets[i].add(j);
        sets[j].add(i);
      }
    }
  }
  return sets.map((s) => [...s].sort((a, b) => a - b));
}

function bfsLayers(start: number, adj: number[][]): { dist: Map<number, number>; maxD: number; nodes: number[] } {
  const dist = new Map<number, number>([[start, 0]]);
  const queue = [start];
  let maxD = 0;
  for (let head = 0; head < queue.length; head++) {
    const u = queue[head];
    const du = dist.get(u)!;
    for (const v of adj[u]) {
      if (!dist.has(v)) {
        dist.set(v, du + 1);
        if (du + 1 > maxD) maxD = du + 1;
        queue.push(v);
      }
    }
  }
  return { dist, maxD, nodes: queue };
}

function rcmOrder(n: number, values: number[][]): number[] {
  const adj = buildSymmetricAdj(n, values);
  const visited = new Uint8Array(n);
  const result: number[] = [];

  for (let seed = 0; seed < n; seed++) {
    if (visited[seed]) continue;

    // Collect component and pick minimum-degree start vertex.
    const compInfo = bfsLayers(seed, adj);
    const comp = [...compInfo.nodes].sort((a, b) => a - b);
    let start = comp[0];
    for (const u of comp) {
      if (adj[u].length < adj[start].length) start = u;
    }

    // George-Liu pseudo-peripheral refinement.
    let best = bfsLayers(start, adj);
    for (let iter = 0; iter < 10; iter++) {
      const deepest = best.nodes.filter((u) => best.dist.get(u) === best.maxD);
      deepest.sort((a, b) => adj[a].length - adj[b].length || a - b);
      const candidate = deepest[0];
      if (candidate === undefined || candidate === start) break;
      const candInfo = bfsLayers(candidate, adj);
      if (candInfo.maxD > best.maxD) {
        start = candidate;
        best = candInfo;
      } else {
        break;
      }
    }

    // Cuthill-McKee BFS ordering neighbors by ascending degree.
    const cm: number[] = [start];
    visited[start] = 1;
    for (let head = 0; head < cm.length; head++) {
      const u = cm[head];
      const nexts = adj[u].filter((v) => !visited[v]);
      nexts.sort((a, b) => adj[a].length - adj[b].length || a - b);
      for (const v of nexts) {
        visited[v] = 1;
        cm.push(v);
      }
    }
    cm.reverse();
    result.push(...cm);
  }
  return result;
}

function jacobiFiedler(L: number[][]): number[] {
  const k = L.length;
  const A = L.map((r) => [...r]);
  const V: number[][] = Array.from({ length: k }, (_, i) =>
    Array.from({ length: k }, (__, j) => (i === j ? 1 : 0)),
  );

  for (let sweep = 0; sweep < 60; sweep++) {
    let maxOff = 0;
    for (let p = 0; p < k; p++) {
      for (let q = p + 1; q < k; q++) {
        const apq = A[p][q];
        const absApq = Math.abs(apq);
        if (absApq > maxOff) maxOff = absApq;
        if (absApq < 1e-13) continue;

        const tau = (A[q][q] - A[p][p]) / (2 * apq);
        const t =
          tau >= 0
            ? 1 / (tau + Math.sqrt(1 + tau * tau))
            : -1 / (-tau + Math.sqrt(1 + tau * tau));
        const c = 1 / Math.sqrt(1 + t * t);
        const s = t * c;

        const app = A[p][p];
        const aqq = A[q][q];
        A[p][p] = app - t * apq;
        A[q][q] = aqq + t * apq;
        A[p][q] = 0;
        A[q][p] = 0;

        for (let r = 0; r < k; r++) {
          if (r === p || r === q) continue;
          const arp = A[r][p];
          const arq = A[r][q];
          A[r][p] = c * arp - s * arq;
          A[p][r] = A[r][p];
          A[r][q] = s * arp + c * arq;
          A[q][r] = A[r][q];
        }

        for (let r = 0; r < k; r++) {
          const vrp = V[r][p];
          const vrq = V[r][q];
          V[r][p] = c * vrp - s * vrq;
          V[r][q] = s * vrp + c * vrq;
        }
      }
    }
    if (maxOff < 1e-12) break;
  }

  const pairs = Array.from({ length: k }, (_, idx) => ({ val: A[idx][idx], idx }));
  pairs.sort((a, b) => a.val - b.val);
  const fiedlerCol = pairs[1].idx;
  return Array.from({ length: k }, (_, r) => V[r][fiedlerCol]);
}

function powerFiedler(L: number[][], deg: number[]): number[] {
  const k = L.length;
  // M = 2I - L has largest eigenvalue 2 with eigenvector v0 ~ sqrt(d); 2nd largest is Fiedler.
  const v0 = deg.map((d) => Math.sqrt(d));
  const v0Norm = Math.hypot(...v0);
  for (let i = 0; i < k; i++) v0[i] /= v0Norm;

  let x = Array.from({ length: k }, (_, i) => Math.cos((i + 1) * 1.61803398875) + (i - k / 2) * 0.01);
  const project = (vec: number[]): void => {
    let dot = 0;
    for (let i = 0; i < k; i++) dot += vec[i] * v0[i];
    for (let i = 0; i < k; i++) vec[i] -= dot * v0[i];
    const norm = Math.hypot(...vec) || 1;
    for (let i = 0; i < k; i++) vec[i] /= norm;
  };
  project(x);

  for (let iter = 0; iter < 300; iter++) {
    const next = new Array<number>(k).fill(0);
    for (let i = 0; i < k; i++) {
      let sum = 2 * x[i];
      for (let j = 0; j < k; j++) sum -= L[i][j] * x[j];
      next[i] = sum;
    }
    project(next);
    x = next;
  }
  return x;
}

function spectralOrder(n: number, values: number[][]): number[] {
  const W: number[][] = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const adj: number[][] = Array.from({ length: n }, () => []);
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const w = (Math.abs(values[i]?.[j] ?? 0) + Math.abs(values[j]?.[i] ?? 0)) / 2;
      if (w > 0) {
        W[i][j] = w;
        W[j][i] = w;
        adj[i].push(j);
        adj[j].push(i);
      }
    }
  }

  const visited = new Uint8Array(n);
  const result: number[] = [];

  for (let seed = 0; seed < n; seed++) {
    if (visited[seed]) continue;
    const comp = bfsLayers(seed, adj).nodes.sort((a, b) => a - b);
    for (const u of comp) visited[u] = 1;
    const k = comp.length;
    if (k <= 2) {
      result.push(...comp);
      continue;
    }

    const deg = comp.map((u) => {
      let s = 0;
      for (const v of comp) s += W[u][v];
      return s > 0 ? s : 1;
    });

    const L: number[][] = Array.from({ length: k }, () => new Array<number>(k).fill(0));
    for (let a = 0; a < k; a++) {
      L[a][a] = 1;
      for (let b = a + 1; b < k; b++) {
        const val = -W[comp[a]][comp[b]] / Math.sqrt(deg[a] * deg[b]);
        L[a][b] = val;
        L[b][a] = val;
      }
    }

    const eig = k <= 80 ? jacobiFiedler(L) : powerFiedler(L, deg);
    const coords = eig.map((val, a) => val / Math.sqrt(deg[a]));
    const firstNonZero = coords.find((c) => Math.abs(c) > 1e-10);
    if (firstNonZero !== undefined && firstNonZero < 0) {
      for (let a = 0; a < k; a++) coords[a] = -coords[a];
    }

    const localIdx = Array.from({ length: k }, (_, a) => a);
    localIdx.sort((a, b) => coords[a] - coords[b] || comp[a] - comp[b]);
    for (const a of localIdx) result.push(comp[a]);
  }
  return result;
}

/**
 * Reorder a MatrixIR by `topological`, `rcm`, `spectral`, or `manual`.
 * Returns `{ order, matrix, feedback }` where `feedback` lists every non-zero
 * upper-triangle cell (`j > i`) when `kind === 'topological'` or `m.kind === 'dsm'`.
 */
export function reorder(
  m: MatrixIR,
  kind: ReorderKind,
  opts: ReorderOptions = {},
): ReorderResult {
  const rows = [...m.rows];
  const cols = [...(m.cols ?? m.rows)];
  const n = rows.length;
  if (n === 0) {
    return {
      order: [],
      matrix: {
        ...m,
        rows: [],
        cols: [...cols],
        values: [],
        ...(m.edgeIds ? { edgeIds: [] } : {}),
      },
      feedback: [],
    };
  }

  const rowToIdx = new Map(rows.map((id, i) => [id, i]));
  const colToIdx = new Map(cols.map((id, j) => [id, j]));
  const squareSameAxes =
    rows.length === cols.length &&
    rowToIdx.size === rows.length &&
    rows.every((id) => colToIdx.has(id));

  let idxOrder: number[];
  if (kind === 'manual') {
    const requested = opts.order ?? rows;
    const picked: number[] = [];
    const seen = new Set<number>();
    for (const id of requested) {
      const idx = rowToIdx.get(id);
      if (idx !== undefined && !seen.has(idx)) {
        seen.add(idx);
        picked.push(idx);
      }
    }
    for (let i = 0; i < n; i++) {
      if (!seen.has(i)) picked.push(i);
    }
    idxOrder = picked;
  } else if (kind === 'topological') {
    idxOrder = topologicalOrder(n, m.values);
  } else if (kind === 'rcm') {
    idxOrder = rcmOrder(n, m.values);
  } else if (kind === 'spectral') {
    idxOrder = spectralOrder(n, m.values);
  } else {
    throw new Error(`Unknown reorder kind: ${String(kind)}`);
  }

  const order = idxOrder.map((i) => rows[i]);
  const newCols = squareSameAxes ? [...order] : [...cols];
  const newColOldIdx = newCols.map((id) => colToIdx.get(id)!);

  const newValues = idxOrder.map((ri) =>
    newColOldIdx.map((cj) => m.values[ri]?.[cj] ?? 0),
  );
  const newEdgeIds = m.edgeIds
    ? idxOrder.map((ri) =>
        newColOldIdx.map((cj) => [...(m.edgeIds?.[ri]?.[cj] ?? [])]),
      )
    : undefined;

  const matrixOut: MatrixIR = {
    type: 'matrix',
    ...(m.keyword !== undefined ? { keyword: m.keyword } : {}),
    kind: m.kind,
    rows: order,
    cols: newCols,
    values: newValues,
    ...(newEdgeIds !== undefined ? { edgeIds: newEdgeIds } : {}),
    ...(m.rowStochastic !== undefined ? { rowStochastic: m.rowStochastic } : {}),
    ...(m.symmetric !== undefined ? { symmetric: m.symmetric } : {}),
  };

  const feedback: MatrixFeedbackCell[] = [];
  if (kind === 'topological' || m.kind === 'dsm') {
    for (let i = 0; i < order.length; i++) {
      for (let j = i + 1; j < newCols.length; j++) {
        if ((newValues[i]?.[j] ?? 0) !== 0) {
          feedback.push({ row: order[i], col: newCols[j] });
        }
      }
    }
  }

  return { order, matrix: matrixOut, feedback };
}
