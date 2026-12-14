import type { Comm, OrderIR, ProofIR, MarkovIR, Named, Span, Pair, Diagnostic } from '../ir.ts';
import { limit, requireMath, warning, numeric } from './errors.ts';
import { matrix } from '../builders.ts';

export function distinct<T extends { id: string; span: Span }>(xs: readonly T[]) {
  const map = new Map<string, T>();
  for (const x of xs) {
    requireMath(!map.has(x.id), 'E_MATH_DUPLICATE', 'Repeated ID ' + x.id, x.span);
    map.set(x.id, x);
  }
  return map;
}
function links(nodes: Named[], edges: Pair[], unordered = false) {
  const seen = distinct(nodes);
  distinct([...nodes, ...edges]);
  const pairs = new Map<string, Pair[]>();
  for (const e of edges) {
    requireMath(seen.has(e.from) && seen.has(e.to), 'E_MATH_REF', 'Unknown endpoint', e.span);
    const key = unordered ? [e.from, e.to].sort().join(':') : e.from + ':' + e.to;
    const list = pairs.get(key) ?? [];
    limit(list.length < 8, e.span);
    list.push(e);
    pairs.set(key, list);
  }
  return pairs;
}

export function commutativeLanes(ir: Comm) {
  const cells = new Set<string>(),
    objects = distinct(ir.objects),
    lanes = new Map<string, number>();
  for (const n of ir.objects) {
    const key = n.row + ',' + n.col;
    requireMath(!cells.has(key), 'E_COMM_CELL', 'Duplicate lattice cell', n.span);
    cells.add(key);
  }
  const arrows = distinct(ir.arrows);
  for (const group of links(ir.objects, ir.arrows, true).values()) {
    const used = new Set<number>();
    group.forEach((e, i) => {
      const offset = 12 * (i - (group.length - 1) / 2) + (arrows.get(e.id)!.bend ?? 0);
      requireMath(
        e.from !== e.to && !used.has(offset),
        'E_COMM_ARROW',
        'Self loop or coincident lanes',
        e.span,
      );
      lanes.set(e.id, offset);
      used.add(offset);
    });
  }
  const corners = new Set<string>();
  for (const c of ir.corners) {
    const p = objects.get(c.vertex),
      sign = c.kind === 'pullback' ? 1 : -1;
    requireMath(p, 'E_MATH_REF', 'Unknown corner', c.span);
    const key = c.kind + ':' + p.id;
    requireMath(!corners.has(key), 'E_MATH_DUPLICATE', 'Repeated corner', c.span);
    corners.add(key);
    const legs = new Set(ir.arrows.map((e) => (sign > 0 ? e.from + ':' + e.to : e.to + ':' + e.from)));
    const next = ir.objects.filter((o) => legs.has(p.id + ':' + o.id));
    let count = 0;
    for (const a of next)
      for (const b of next) {
        if (a.row !== p.row || b.col !== p.col || (a.col - p.col) * sign <= 0 || (b.row - p.row) * sign <= 0)
          continue;
        const far = ir.objects.find((o) => o.row === b.row && o.col === a.col);
        if (far && legs.has(a.id + ':' + far.id) && legs.has(b.id + ':' + far.id)) count++;
      }
    requireMath(count === 1, 'E_COMM_CORNER', 'Expected one directed square', c.span);
  }
  return lanes;
}

export function reduceCovers(ir: Omit<OrderIR, 'covers'>) {
  limit(ir.elements.length <= 128 && ir.relations.length <= 512 && ir.emphasis.length <= 32);
  const ids = ir.elements.map((n) => n.id),
    idx = new Map(ids.map((k, i) => [k, i]));
  const n = ids.length,
    degree = new Uint16Array(n),
    rank = new Uint16Array(n);
  const out = ids.map(() => [] as number[]),
    bits = ids.map(() => new Uint32Array(4));
  for (const list of links(ir.elements, ir.relations).values()) {
    requireMath(list.length === 1, 'E_MATH_DUPLICATE', 'Repeated relation', list[1]?.span);
    const u = idx.get(list[0].from)!,
      v = idx.get(list[0].to)!;
    out[u].push(v);
    degree[v]++;
  }
  const queue = ids.map((_, i) => i).filter((i) => !degree[i]);
  for (let i = 0; i < queue.length; i++) {
    const u = queue[i];
    for (const v of out[u]) {
      rank[v] = Math.max(rank[v], rank[u] + 1);
      if (--degree[v] === 0) queue.push(v);
    }
  }
  requireMath(
    queue.length === n,
    'E_DAG_CYCLE',
    'Order contains cycle',
    ir.relations.find((e) => degree[idx.get(e.from)!])?.span,
  );
  for (const u of queue.reverse()) {
    bits[u][u >> 5] |= 1 << (u & 31);
    for (const v of out[u]) for (let j = 0; j < 4; j++) bits[u][j] |= bits[v][j];
  }
  const le = (a: string, b: string) => {
    const u = idx.get(a),
      v = idx.get(b);
    return u !== undefined && v !== undefined && !!(bits[u][v >> 5] & (1 << (v & 31)));
  };
  const diagnostics: Diagnostic[] = [],
    covers: string[] = [],
    heavy = new Set<string>();
  for (const e of ir.relations) {
    if (out[idx.get(e.from)!].some((w) => ids[w] !== e.to && le(ids[w], e.to))) {
      requireMath(ir.reduce, 'E_HASSE_TRANSITIVE_EDGE', 'Redundant relation ' + e.id, e.span);
      if (!diagnostics.length)
        diagnostics.push(warning('I_HASSE_REDUCED', 'Transitive relations omitted from covers', e.span));
    } else covers.push(e.id);
  }
  for (const k of ids) {
    requireMath(
      (!ir.bottom || le(ir.bottom, k)) && (!ir.top || le(k, ir.top)),
      'E_ORDER_BOUND',
      'Invalid global bound',
    );
  }
  for (const m of ir.emphasis) {
    const cmp = m.kind === 'join' ? le : (a: string, b: string) => le(b, a);
    const choices = ids.filter((v) => cmp(m.a, v) && cmp(m.b, v));
    requireMath(
      choices.includes(m.result) && choices.every((v) => cmp(m.result, v)),
      'E_ORDER_BOUND',
      'Invalid ' + m.kind,
      m.span,
    );
    for (const e of ir.relations) {
      const [u, v] = m.kind === 'join' ? [e.from, e.to] : [e.to, e.from];
      if ((cmp(m.a, u) || cmp(m.b, u)) && cmp(v, m.result)) heavy.add(e.id);
    }
  }
  return { covers, heavy, rank, diagnostics };
}

export function proofContext(ir: ProofIR) {
  const nodes = distinct(ir.nodes),
    visited = new Set<string>(),
    path = new Set<string>();
  const marks = new Map<number, string>(),
    used = new Set<number>();
  const walk = (id: string, d: number, span?: Span): Set<number> => {
    const v = nodes.get(id);
    requireMath(v, 'E_MATH_REF', 'Unknown judgement ' + id, span);
    requireMath(!path.has(id), 'E_DAG_CYCLE', 'Proof cycle', v.span);
    requireMath(!visited.has(id), 'E_MATH_DUPLICATE', 'Reused premise', v.span);
    limit(d <= 24, v.span);
    path.add(id);
    visited.add(id);
    const open = new Set<number>();
    if (v.kind === 'assume') {
      if (v.mark !== undefined) {
        requireMath(
          !marks.has(v.mark) || marks.get(v.mark) === v.label,
          'E_PROOF_MARK',
          'Inconsistent assumption group',
          v.span,
        );
        marks.set(v.mark, v.label);
        open.add(v.mark);
        limit(marks.size <= 32, v.span);
      }
    } else {
      for (const k of v.premises) for (const m of walk(k, d + 1, v.span)) open.add(m);
      for (const m of v.discharges) {
        requireMath(open.delete(m) && !used.has(m), 'E_PROOF_MARK', 'Missing or repeated discharge', v.span);
        used.add(m);
      }
    }
    path.delete(id);
    return open;
  };
  const remaining = walk(ir.root, 1);
  requireMath(
    visited.size === nodes.size,
    'E_MATH_REF',
    'Disconnected proof',
    ir.nodes.find((v) => !visited.has(v.id))?.span,
  );
  for (const m of remaining) requireMath(!used.has(m), 'E_PROOF_MARK', 'Partial discharge');
  return ir.nodes.filter((n) => n.kind === 'assume' && (n.mark === undefined || remaining.has(n.mark)));
}

export function compensatedSum(xs: readonly number[]) {
  let sum = 0,
    c = 0;
  for (const x of xs) {
    const y = x - c,
      t = sum + y;
    c = t - sum - y;
    sum = t;
  }
  return sum;
}
export function projectMarkov(ir: MarkovIR, order?: readonly string[]) {
  limit(ir.states.length <= 64 && ir.edges.length <= 512);
  const states = distinct(ir.states),
    ids = order ? [...order] : Array.from(states.keys());
  requireMath(
    ids.length === states.size && new Set(ids).size === ids.length && ids.every((k) => states.has(k)),
    'E_MATH_REF',
    'Invalid state permutation',
  );
  requireMath(
    ir.states.filter((n) => n.initial).length <= 1,
    'E_MATH_DUPLICATE',
    'Multiple initial states',
    ir.states.filter((n) => n.initial)[1]?.span,
  );
  links(ir.states, ir.edges);
  const rows = ids.map((k) => ir.edges.filter((e) => e.from === k));
  for (const e of ir.edges) {
    requireMath(
      e.p >= 0 && e.p <= 1 && numeric(e.lexeme, e.pSpan) === e.p,
      'E_MARKOV_PROB',
      'Invalid probability ' + e.lexeme,
      e.pSpan,
    );
  }
  const totals = rows.map((row) => compensatedSum(row.map((e) => e.p)));
  rows.forEach((row, i) => {
    const s = states.get(ids[i])!;
    requireMath(
      row.length > 0 &&
        Math.abs(totals[i] - 1) <= 1e-6 &&
        (!s.absorbing || row.every((e) => e.to === s.id || e.p === 0)),
      'E_ROW_STOCHASTIC',
      'Invalid row ' + s.id + ' sum ' + totals[i],
      s.span,
    );
  });
  const cells = rows.map((row, i) =>
    ids.map((colId) => {
      const es = row.filter((e) => e.to === colId);
      return {
        rowId: ids[i],
        colId,
        edgeIds: es.map((e) => e.id),
        spans: es.map((e) => e.span),
        value: compensatedSum(es.map((e) => e.p)),
      };
    }),
  );
  const transition = matrix({
    kind: 'transition',
    rows: ids,
    cols: ids,
    values: cells.map((row) => row.map((c) => c.value)),
    edgeIds: cells.map((row) => row.map((c) => c.edgeIds)),
    rowStochastic: true,
    rowSpans: ids.map((k) => states.get(k)!.span),
  });
  return { matrix: transition, cells, totals };
}
export const toTransitionMatrix = (ir: MarkovIR, order?: readonly string[]) => projectMarkov(ir, order).matrix;
