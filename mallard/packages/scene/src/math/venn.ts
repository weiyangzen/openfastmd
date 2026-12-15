import { resolveSets, membership, type At, type VennIR, type Circle } from '@mallard/core';
import { box, pt, geometry, budget, run, poly, measure, overlap, runBox } from '../core/metrics.ts';
import { Plan, checked, nodePick } from '../core/plan.ts';
import type { Box, Pt, Seg } from '../core/types.ts';

function arc(c: Circle, a: number, b: number) {
  const n = Math.ceil(Math.abs(b - a) / (Math.PI / 2)),
    delta = (b - a) / n;
  const point = (t: number, h = 0) =>
    pt(c.x + c.r * (Math.cos(t) - h * Math.sin(t)), c.y + c.r * (Math.sin(t) + h * Math.cos(t)));
  const path: Seg[] = [['M', ...point(a)]];
  for (let j = 0; j < n; j++) {
    const s = a + j * delta,
      e = s + delta,
      k = (4 / 3) * Math.tan(delta / 4);
    path.push(['C', ...point(s, k), ...point(e, -k), ...point(e)]);
  }
  return path;
}
function joinArcs(pieces: Seg[][]) {
  const loops: Seg[][] = [];
  while (pieces.length) {
    const p = pieces.shift()!,
      start = p[0];
    for (;;) {
      const end = p.at(-1)!;
      const same = (s: Seg) => s[1] === end[5] && s[2] === end[6];
      if (same(start)) break;
      const k = pieces.findIndex((piece) => same(piece[0]));
      geometry(k >= 0, 'Broken Euler boundary');
      p.push(...pieces.splice(k, 1)[0].slice(1));
    }
    p.push(['Z']);
    loops.push(p);
  }
  return loops;
}
export function compileVennScene(ir: At<VennIR>) {
  checked(ir, 'vennDiagram');
  const { circles, arcs, realized } = resolveSets(ir);
  budget(arcs.length <= 256);
  const ox = 80 - Math.min(...circles.map((c) => c.x - c.r)),
    oy = 106 - Math.min(...circles.map((c) => c.y - c.r));
  const cs = circles.map((c) => ({ ...c, x: c.x + ox, y: c.y + oy }));
  const w = Math.max(ox + Math.max(...circles.map((c) => c.x + c.r)) + 60, measure(ir.universe) + 64);
  const h = oy + Math.max(...circles.map((c) => c.y + c.r)) + 64;
  const universe = box(24, 24, w, h),
    plan = new Plan();
  const [ux, uy, uw, uh] = universe;
  const uPath: Seg[] = [
    ['M', ux, uy],
    ['L', ux + uw, uy],
    ['L', ux + uw, uy + uh],
    ['L', ux, uy + uh],
    ['Z'],
  ];
  plan.add('contourHull', 'regions', universe, { path: uPath, fill: 'none' }, 'muted');
  const boundaries = new Map<number, Seg[][]>();
  for (const { circle, start, end, inside, outside } of arcs) {
    const c = cs[circles.indexOf(circle)];
    for (const m of [inside, outside]) {
      if (!m) continue;
      if (!boundaries.has(m)) boundaries.set(m, []);
      boundaries.get(m)!.push(m === inside ? arc(c, start, end) : arc(c, end, start));
    }
  }
  const shade = ir.regions.reduce((v, r) => (r.shade ? v | r.mask : v), 0);
  for (const [m, pieces] of boundaries) {
    plan.add(
      'vennRegion',
      'regions',
      universe,
      { loops: joinArcs(pieces), mask: 1 << m, universe, paint: shade & (1 << m) ? 'shade' : 'plain' },
      m % 2 ? 'accent' : 'return',
    );
  }
  plan.glyph(run(ir.universe, 40, 58, 'title', 'start'));
  const reserved: Box[] = [];
  let next = 60,
    callouts = 0;
  function label(text: string, mask: number, id: string) {
    let best = -1,
      witness: Pt | undefined;
    for (let i = 0; i < 32; i++)
      for (let j = 0; j < 32; j++) {
        const p = pt(24 + ((i + 0.5) * w) / 32, 24 + ((j + 0.5) * h) / 32);
        if (!(mask & (1 << membership(cs, ...p)))) continue;
        const d = Math.min(...cs.map((c) => Math.abs(Math.hypot(c.x - p[0], c.y - p[1]) - c.r)));
        if (d > best) {
          best = d;
          witness = p;
        }
      }
    geometry(witness, 'Missing set witness');
    const r = run(text, witness[0], witness[1] + 5),
      b = runBox(r, 5),
      hit = nodePick(id, text);
    if (best >= Math.hypot(b[2], b[3]) / 2 && !reserved.some((s) => overlap(b, s))) {
      plan.glyph(r, 'primary', hit);
      reserved.push(b);
    } else {
      budget(++callouts <= 16);
      plan.pill(
        run(text, w + 84, next, 'math', 'start'),
        'secondary',
        hit,
        poly([witness, [w + 76, next - 5]]),
      );
      next += 42;
    }
  }
  cs.forEach((c, i) => {
    const path = arc(c, 0, Math.PI * 2);
    path.push(['Z']);
    plan.add(
      'vennRegion',
      'regions',
      universe,
      { loops: [path], mask: 0, universe, paint: 'outline' },
      (['primary', 'secondary', 'accent'] as const)[i],
    );
    let mask = 0;
    for (let m = 1; m < 1 << cs.length; m++) if (m & (1 << i)) mask |= 1 << m;
    label(ir.sets[i].label, mask & realized, ir.sets[i].id);
  });
  ir.regions.forEach((r, i) => {
    if (r.label) label(r.label, r.mask, 'region.' + i);
  });
  return plan.finish('Set relationships');
}
