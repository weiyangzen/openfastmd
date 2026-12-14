import type { SetExpr, VennIR, Span } from '../ir.ts';
import { distinct } from './relations.ts';
import { MathFault, requireMath, limit } from './errors.ts';
export type Circle = { x: number; y: number; r: number };
const circle = (x: number, r = 80, y = 0): Circle => ({ x, y, r });
const tau = 2 * Math.PI;
export function membership(cs: Circle[], x: number, y: number) {
  return cs.reduce((m, c, i) => m | ((x - c.x) ** 2 + (y - c.y) ** 2 < c.r * c.r ? 1 << i : 0), 0);
}
export function circleArcs(cs: Circle[]) {
  const arcs: { circle: Circle; start: number; end: number; inside: number; outside: number }[] = [];
  cs.forEach((c, i) => {
    const angles = [0, tau];
    for (const q of cs) {
      const dx = q.x - c.x,
        dy = q.y - c.y,
        d = Math.hypot(dx, dy);
      if (d >= c.r + q.r || d <= Math.abs(c.r - q.r)) continue;
      const a = Math.atan2(dy, dx),
        b = Math.acos((c.r * c.r + d * d - q.r * q.r) / (2 * c.r * d));
      angles.push((a + b + tau) % tau, (a - b + tau) % tau);
    }
    angles.sort((a, b) => a - b);
    for (let k = 1; k < angles.length; k++) {
      const start = angles[k - 1],
        end = angles[k],
        t = (start + end) / 2;
      if (end - start < 1e-9) continue;
      const m = membership(cs, c.x + c.r * Math.cos(t), c.y + c.r * Math.sin(t));
      arcs.push({ circle: c, start, end, inside: m | (1 << i), outside: m & ~(1 << i) });
    }
  });
  return arcs;
}
function templates(n: number) {
  const a = circle(0),
    b = circle(96),
    p = circle(0, 112);
  if (n === 2)
    return [
      [a, b],
      [a, circle(200)],
      [p, circle(0, 68)],
    ];
  const t = [
    [a, b, circle(48, 80, 83)],
    [a, b, circle(48, 80, 147)],
    [a, circle(112), circle(224)],
    [a, b, circle(296)],
    [a, circle(200), circle(400)],
    [p, circle(0, 68), circle(0, 30)],
    [p, circle(-48, 36), circle(48, 36)],
    [p, circle(96, 112), circle(48, 40)],
  ];
  for (const x of [-48, 0, 48]) for (const d of [80, 112, 144, 216]) t.push([p, circle(x, 40), circle(d)]);
  return t;
}
function predicate(expr: SetExpr, ids: string[], span: Span) {
  let count = 0;
  function mask(e: SetExpr, d: number): number {
    limit(++count <= 32 && d <= 8, span);
    if ('set' in e) {
      const j = ids.indexOf(e.set);
      requireMath(j >= 0, 'E_MATH_REF', 'Missing set ' + e.set, span);
      let bits = 0;
      for (let i = 1; i < 1 << ids.length; i++) if (i & (1 << j)) bits |= 1 << i;
      return bits;
    }
    const a = mask(e.left, d + 1),
      b = mask(e.right, d + 1);
    return e.op === '∩' ? a & b : e.op === '∪' ? a | b : a & ~b;
  }
  return mask(expr, 1);
}
export function resolveSets(ir: VennIR) {
  const ids = [...distinct(ir.sets).keys()],
    n = ids.length,
    seen = new Set<string>();
  requireMath(n === 2 || n === 3, 'E_SET_RELATION', 'Expected two or three sets');
  distinct(ir.relations);
  for (const q of ir.relations) {
    const k = [q.from, q.to].sort().join(':');
    requireMath(ids.includes(q.from) && ids.includes(q.to), 'E_MATH_REF', 'Unknown set', q.span);
    requireMath(q.from !== q.to && !seen.has(k), 'E_SET_RELATION', 'Conflicting pair', q.span);
    seen.add(k);
  }
  const want = ir.regions.map((r) => predicate(r.expr, ids, r.span));
  const perms =
    n === 2
      ? [
          [0, 1],
          [1, 0],
        ]
      : [
          [0, 1, 2],
          [0, 2, 1],
          [1, 0, 2],
          [1, 2, 0],
          [2, 0, 1],
          [2, 1, 0],
        ];
  let possible = false;
  for (const base of templates(n))
    for (const perm of perms) {
      const cs = perm.map((i) => base[i]);
      const acceptable = cs.every((a, i) =>
        cs.slice(i + 1).every((b) => {
          const d = Math.hypot(a.x - b.x, a.y - b.y);
          return Math.min(Math.abs(d - a.r - b.r), Math.abs(d - Math.abs(a.r - b.r))) >= 4 - 1e-10;
        }),
      );
      if (
        !acceptable ||
        !ir.relations.every((q) => {
          const a = cs[ids.indexOf(q.from)],
            b = cs[ids.indexOf(q.to)],
            d = (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
          return q.relation === 'subset'
            ? a.r < b.r && d < (a.r - b.r) ** 2
            : q.relation === 'disjoint'
              ? d > (a.r + b.r) ** 2
              : d < (a.r + b.r) ** 2 && d > (a.r - b.r) ** 2;
        })
      )
        continue;
      possible = true;
      const arcs = circleArcs(cs);
      const realized = arcs.reduce((m, a) => m | (1 << a.inside) | (1 << a.outside), 0);
      const masks = want.map((m) => m & realized);
      if (masks.every(Boolean)) return { circles: cs, masks, realized, arcs };
    }
  throw new MathFault(
    possible ? 'E_SET_EMPTY' : 'E_SET_RELATION',
    possible ? 'Unrealizable region' : 'Contradictory set relations',
    possible ? ir.regions[0]?.span : ir.relations.at(-1)?.span,
  );
}
