import {
  commutativeLanes,
  reduceCovers,
  type At,
  type ArrowKind,
  type Comm,
  type OrderIR,
} from '@mallard/core';
import { box, budget, measure, overlap, run, runBox, SceneFault } from '../core/metrics.ts';
import { checked, center, edgePick, nodePick, Plan, route, trim } from '../core/plan.ts';
import type { Box, PrimitiveMap, Pt, Run } from '../core/types.ts';

const morphs: Record<ArrowKind, Partial<PrimitiveMap['connector']>> = {
  '->': {},
  '-->': { line: 'dashed' },
  'hook->': { start: 'hook' },
  '->>': { end: 'double' },
  '~>': { line: 'wave' },
  '=>': { line: 'double', end: 'open' },
};
function tracks(values: number[], sizes: number[], gap: number, margin: number) {
  const at = new Map<number, number>();
  let pos = margin;
  for (let i = Math.min(...values); i <= Math.max(...values); i++) {
    const size = Math.max(0, ...sizes.filter((_, j) => values[j] === i));
    at.set(i, pos + size / 2);
    pos += size ? size + gap : 32;
  }
  return at;
}
export function compileCommutativeScene(ir: At<Comm>) {
  checked(ir, 'commutativeDiagram');
  const lanes = commutativeLanes(ir),
    nodes = ir.objects;
  const margin = Math.max(128, ...Array.from(lanes.values(), (v) => 2 * Math.abs(v) + 16));
  const widths = nodes.map((n) => measure(n.label) + 60);
  const maxLabel = Math.max(0, ...ir.arrows.map((a) => (a.label ? measure(a.label) : 0)));
  for (let pass = 0; pass <= 4; pass++) {
    const plan = new Plan(),
      boxes = new Map<string, Box>(),
      occupied: Box[] = [];
    const gap = Math.max(96, maxLabel + 48) + pass * 16;
    const xs = tracks(
        nodes.map((n) => n.col),
        widths,
        gap,
        margin,
      ),
      ys = tracks(
        nodes.map((n) => n.row),
        nodes.map(() => 64),
        96 + pass * 16,
        margin,
      );
    nodes.forEach((n, i) => {
      const b = box(xs.get(n.col)! - widths[i] / 2, ys.get(n.row)! - 32, widths[i], 64);
      boxes.set(n.id, b);
      occupied.push(b);
      plan.frame(b, n.label, nodePick(n.id, n.label, i));
    });
    let collision = false;
    const routes = ir.arrows.map((e) => {
      const delta = lanes.get(e.id)! * (e.from < e.to ? 1 : -1);
      const path = route(boxes.get(e.from)!, boxes.get(e.to)!, delta, false, e.arrow === '~>');
      // Account for arrowheads before placing any labels, including labels
      // belonging to earlier statements.
      const [x, y] = path.at(1);
      occupied.push(box(x - 10, y - 10, 20, 20));
      return { path, delta };
    });
    for (const [i, e] of ir.arrows.entries()) {
      const { path, delta } = routes[i];
      // A control-point hull disjoint from a frame is safe. Subdivide only
      // candidate intersections with other objects along the curved shaft.
      if (
        nodes.some(
          (n) =>
            n.id !== e.from &&
            n.id !== e.to &&
            crossesFrame(path.at, boxes.get(n.id)!, e.arrow === '~>' ? 4 : 2),
        )
      ) {
        collision = true;
        break;
      }
      const hit = edgePick(e.id, e.label ?? e.id, i + nodes.length);
      plan.connector(path.path, hit, { ...morphs[e.arrow], lane: Math.round(delta / 6) }, 'secondary');
      if (e.label) {
        let chosen: Run | undefined;
        for (const t of [0.5, 0.35, 0.65]) {
          for (const side of [1, -1]) {
            const [x, y] = path.at(t, side * 18);
            const r = run(e.label, x, y + 5);
            if (!occupied.some((b) => overlap(b, runBox(r, 6)))) {
              chosen = r;
              break;
            }
          }
          if (chosen) break;
        }
        if (!chosen) {
          collision = true;
          break;
        }
        occupied.push(runBox(chosen, 6));
        plan.pill(chosen, 'secondary', hit);
      }
    }
    if (collision) continue;
    for (const c of ir.corners) {
      const [x, y, w, h] = boxes.get(c.vertex)!,
        pull = c.kind === 'pullback';
      plan.glyph(
        run(pull ? '⌟' : '⌜', pull ? x + w + 14 : x - 14, pull ? y + h + 18 : y - 8),
        'accent',
        nodePick(c.vertex, c.kind),
      );
    }
    return plan.finish('Commutative diagram');
  }
  throw new SceneFault('E_COMM_LAYOUT', 'Unable to separate objects, arrows and labels');
}

function crossesFrame(at: (t: number) => Pt, [x, y, w, h]: Box, pad: number) {
  function visit(a: Pt, b: Pt, t: number, u: number, depth: number): boolean {
    const mid = (t + u) / 2;
    const p = at(mid);
    const cx = 2 * p[0] - (a[0] + b[0]) / 2;
    const cy = 2 * p[1] - (a[1] + b[1]) / 2;
    if (
      Math.max(a[0], cx, b[0]) < x - pad ||
      Math.min(a[0], cx, b[0]) > x + w + pad ||
      Math.max(a[1], cy, b[1]) < y - pad ||
      Math.min(a[1], cy, b[1]) > y + h + pad
    )
      return false;
    if (!depth || (p[0] >= x - pad && p[0] <= x + w + pad && p[1] >= y - pad && p[1] <= y + h + pad))
      return true;
    return visit(a, p, t, mid, depth - 1) || visit(p, b, mid, u, depth - 1);
  }
  return visit(at(0), at(1), 0, 1, 12);
}

export function compileHasseScene(ir: At<OrderIR>) {
  checked(ir, 'hasseDiagram');
  const { rank, heavy, covers } = reduceCovers(ir);
  const plan = new Plan(),
    max = Math.max(...rank),
    levels = Array.from({ length: max + 1 }, () => [] as string[]);
  const ranks = new Map<string, number>(),
    width = new Map<string, number>();
  const neighbors = new Map<string, string[]>(),
    paths = new Map<string, string[]>();
  const badges = new Map<string, string>();
  ir.elements.forEach((n, i) => {
    levels[rank[i]].push(n.id);
    ranks.set(n.id, rank[i]);
    const label = [
      ir.bottom === n.id ? '⊥' : '',
      ir.top === n.id ? '⊤' : '',
      ...new Set(ir.emphasis.filter((e) => e.result === n.id).map((e) => e.kind)),
    ]
      .filter(Boolean)
      .join(' ');
    if (label) badges.set(n.id, label);
    width.set(n.id, Math.max(measure(n.label) + 60, label ? measure(label) + 10 : 0));
  });
  let virtual = 0;
  for (const e of ir.relations.filter((e) => covers.includes(e.id))) {
    const way = [e.from];
    for (let j = ranks.get(e.from)! + 1; j < ranks.get(e.to)!; j++) {
      budget(++virtual <= 4096);
      const id = 'v.' + virtual;
      way.push(id);
      ranks.set(id, j);
      width.set(id, 12);
      levels[j].push(id);
    }
    way.push(e.to);
    paths.set(e.id, way);
    for (let i = 1; i < way.length; i++) {
      for (const [a, b] of [
        [way[i - 1], way[i]],
        [way[i], way[i - 1]],
      ])
        neighbors.set(a, [...(neighbors.get(a) ?? []), b]);
    }
  }
  for (let sweep = 0; sweep < 4; sweep++) {
    const delta = sweep % 2 ? -1 : 1;
    for (let k = delta > 0 ? 1 : max - 1; k >= 0 && k <= max; k += delta) {
      const prev = levels[k - delta];
      const weights = new Map(
        levels[k].map((id, i) => {
          const adj = (neighbors.get(id) ?? []).map((x) => prev.indexOf(x)).filter((j) => j >= 0);
          return [id, adj.length ? adj.reduce((a, b) => a + b, 0) / adj.length : i];
        }),
      );
      levels[k].sort((a, b) => weights.get(a)! - weights.get(b)!);
    }
  }
  const widths = levels.map((row) => row.reduce((a, k) => a + width.get(k)! + 44, 0)),
    w = Math.max(...widths);
  const boxes = new Map<string, Box>();
  levels.forEach((row, r) => {
    let x = 32 + (w - widths[r]) / 2;
    for (const id of row) {
      const b = box(x, 64 + (max - r) * 144, width.get(id)!, 64);
      boxes.set(id, b);
      x += b[2] + 44;
    }
  });
  for (const [id, way] of paths) {
    const bs = way.map((k) => boxes.get(k)!);
    const pts: Pt[] = bs.map(center);
    pts[0] = trim(bs[0], pts[1]);
    pts[pts.length - 1] = trim(bs.at(-1)!, pts.at(-2)!);
    plan.connector(
      pts.map((p, i) => [i ? 'L' : 'M', ...p]),
      edgePick(id, id),
      { end: 'none', line: heavy.has(id) ? 'heavy' : 'solid' },
      heavy.has(id) ? 'accent' : 'muted',
    );
  }
  ir.elements.forEach((n, i) => {
    const b = boxes.get(n.id)!,
      [x, y] = center(b);
    plan.frame(b, n.label, nodePick(n.id, n.label, i));
    const badge = badges.get(n.id);
    if (badge) {
      const r = run(badge, x, y - 42);
      plan.add('statusBadge', 'content', runBox(r, 5), { label: r, mark: 'none' }, 'accent');
    }
  });
  return plan.finish('Hasse diagram');
}
