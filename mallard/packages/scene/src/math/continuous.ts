import { plotGeometry, fieldGeometry, type At, type PlotIR, type Range2, type PhaseIR } from '@mallard/core';
import { box, pt, q, poly, run, pathBox } from '../core/metrics.ts';
import { checked, Plan, nodePick } from '../core/plan.ts';
import type { Pt, Role, Seg, Tick } from '../core/types.ts';

const W = 640,
  H = 360;
function ticks(lo: number, hi: number) {
  const ideal = (hi - lo) / 8,
    base = 10 ** Math.floor(Math.log10(ideal));
  const step = [1, 2, 5, 10].map((k) => k * base).find((k) => k >= ideal)!;
  const out: number[] = [];
  for (let j = Math.ceil(lo / step); j <= Math.floor(hi / step) && out.length < 12; j++) out.push(j * step);
  return out;
}
function axes(plan: Plan, { x: [l, r], y: [b, t] }: Range2) {
  const x = (v: number) => q(160 + (W * (v - l)) / (r - l)),
    y = (v: number) => q(48 + (H * (t - v)) / (t - b));
  const map = (a: number, c: number): Pt => [x(a), y(c)];
  const format = (n: number) => String(Number(n.toPrecision(12)));
  const xTicks: Tick[] = [],
    yTicks: Tick[] = [];
  let last = 0;
  for (const value of ticks(l, r)) {
    const label = run(format(value), x(value), 438, 'mono');
    if (x(value) - label.width / 2 < last) continue;
    xTicks.push({ value, at: map(value, b), label });
    last = x(value) + label.width / 2 + 8;
  }
  for (const value of ticks(b, t))
    yTicks.push({ value, at: map(l, value), label: run(format(value), 146, y(value) + 5, 'mono', 'end') });
  plan.add(
    'axisPlot',
    'grid/axes',
    box(1, 1, 920, 452),
    {
      domainX: [l, r],
      domainY: [b, t],
      clip: [160, 48, W, H],
      xTicks,
      yTicks,
      ...(l <= 0 && r >= 0 ? { zeroX: x(0) } : {}),
      ...(b <= 0 && t >= 0 ? { zeroY: y(0) } : {}),
    },
    'muted',
  );
  function clipped(a: number, c: number, u: number, v: number): [Pt, Pt] | undefined {
    if (Math.max(c, v) < b || Math.min(c, v) > t) return;
    const cy = Math.max(b, Math.min(t, c)),
      vy = Math.max(b, Math.min(t, v));
    const at = (val: number) => a + (u - a) * ((val - c) / (v - c));
    return [map(c === cy ? a : at(cy), cy), map(v === vy ? u : at(vy), vy)];
  }
  return { map, clipped };
}
function dot(plan: Plan, [x, y]: Pt, role: Role) {
  const p = poly(
    [
      [x - 3, y],
      [x, y - 3],
      [x + 3, y],
      [x, y + 3],
    ],
    true,
  );
  plan.add('vectorIcon', 'annotations', pathBox(p, 2), { name: 'Point', mode: 'fill', paths: [p] }, role);
}
export function compileMathPlotScene(ir: At<PlotIR>) {
  checked(ir, 'mathPlot');
  const plan = new Plan(),
    { map, clipped } = axes(plan, ir);
  const { meshes } = plotGeometry(ir);
  const [l, r] = ir.x,
    [b, t] = ir.y;
  meshes.forEach(({ id, xy, gap, areas, tangents, critical }, k) => {
    const role: Role = (
      ['primary', 'secondary', 'accent', 'success', 'warning', 'danger', 'return', 'muted'] as const
    )[k];
    const pick = nodePick(id, id, k),
      curve: Seg[] = [],
      line = (['solid', 'dashed', 'heavy', 'double'] as const)[k % 4];
    const legendY = 480 + k * 34;
    plan.connector(
      [
        ['M', 160, legendY],
        ['L', 215, legendY],
      ],
      undefined,
      { end: 'none', line },
      role,
    );
    plan.glyph(run(id, 232, legendY + 5, 'math', 'start'), role, pick);
    for (let i = 0; i < gap.length; i++) {
      const j = i * 2,
        x = xy[j],
        y = xy[j + 1];
      if ((!i || gap[i]) && (i === gap.length - 1 || gap[i + 1]) && y >= b && y <= t)
        dot(plan, map(x, y), role);
      if (!i || gap[i]) continue;
      const seg = clipped(xy[j - 2], xy[j - 1], x, y);
      if (!seg) continue;
      const last = curve.at(-1);
      if (!last || last[1] !== seg[0][0] || last[2] !== seg[0][1]) curve.push(['M', ...seg[0]]);
      curve.push(['L', ...seg[1]]);
    }
    if (curve.length) plan.connector(curve, pick, { line, end: 'none' }, role);
    for (const [a, fa, z, fz] of areas) {
      const fills: Seg[][] = [[], []];
      const zero = Math.min(t, Math.max(b, 0)),
        signs = new Set<number>();
      function shade(u: number, v: number, x: number, y: number) {
        const s = +(v + y < 0);
        const clamp = (n: number) => Math.max(b, Math.min(t, n));
        if (clamp(v) === zero && clamp(y) === zero) return;
        const seg = poly([map(u, zero), map(u, clamp(v)), map(x, clamp(y)), map(x, zero)], true);
        fills[s].push(...seg);
        if (!signs.has(s)) {
          const [cx, cy] = map((u + x) / 2, (clamp((v + y) / 2) + zero) / 2);
          plan.glyph(run(s ? '−' : '+', cx, cy), 'secondary');
          signs.add(s);
        }
      }
      for (let i = 1; i < gap.length; i++) {
        const j = i * 2;
        if (gap[i] || xy[j] <= a || xy[j - 2] >= z) continue;
        const u = Math.max(a, xy[j - 2]),
          x = Math.min(z, xy[j]),
          v = u === a ? fa : xy[j - 1],
          y = x === z ? fz : xy[j + 1];
        if (!Number.isFinite(v + y)) continue;
        if (v * y < 0) {
          const cross = u - (v * (x - u)) / (y - v);
          shade(u, v, cross, 0);
          shade(cross, 0, x, y);
        } else shade(u, v, x, y);
      }
      fills.forEach((path, i) => {
        if (path.length)
          plan.add(
            'contourHull',
            'regions',
            pathBox(path, 1),
            { path, fill: i ? 'hatch' : 'tint' },
            i ? 'return' : role,
          );
      });
    }
    for (const { x, y, slope } of tangents) {
      const seg = clipped(l, y + slope * (l - x), r, y + slope * (r - x));
      if (seg) plan.connector(poly(seg), pick, { line: 'dashed', end: 'none' }, 'accent');
      if (y >= b && y <= t) dot(plan, map(x, y), 'accent');
    }
    for (const { x, y } of critical)
      if (y >= b && y <= t) {
        const p = map(x, y);
        dot(plan, p, role);
        plan.pill(run('≈ ' + Number(x.toPrecision(5)), p[0], p[1] - 18, 'mono'), role, pick);
      }
  });
  return plan.finish('Function plot');
}
export function compilePhasePortraitScene(ir: At<PhaseIR>) {
  checked(ir, 'phasePortrait');
  const plan = new Plan(),
    { map } = axes(plan, ir),
    { grid } = ir;
  const { field, points, offsets } = fieldGeometry(ir);
  const sx = W / (ir.x[1] - ir.x[0]),
    sy = -H / (ir.y[1] - ir.y[0]);
  let max = 0;
  for (let j = 0; j < field.length; j += 2) {
    const mag = Math.hypot(field[j] * sx, field[j + 1] * sy);
    if (Number.isFinite(mag)) max = Math.max(max, mag);
  }
  for (let i = 0; i < grid * grid; i++) {
    const dx = field[2 * i] * sx,
      dy = field[2 * i + 1] * sy,
      m = Math.hypot(dx, dy);
    if (!(m > 1e-9)) continue;
    const x = 160 + (W * ((i % grid) + 0.5)) / grid,
      y = 48 + (H * (grid - 0.5 - Math.floor(i / grid))) / grid;
    const len = ((0.72 * H) / grid) * (ir.mode === 'scaled' ? m / max : 1);
    const a = (dx * len) / (2 * m),
      b = (dy * len) / (2 * m);
    const from = pt(x - a, y - b),
      to = pt(x + a, y + b),
      head = q(Math.min(5, len / 3));
    if (!head || head > Math.hypot(from[0] - to[0], from[1] - to[1])) continue;
    plan.add('vectorArrow', 'routes', pathBox(poly([from, to]), 6), { from, to, head, magnitude: m }, 'muted');
  }
  for (let j = 1; j < offsets.length; j++) {
    const ps: Pt[] = [];
    for (let k = offsets[j - 1]; k < offsets[j]; k++) ps.push(map(points[2 * k], points[2 * k + 1]));
    if (ps.length > 1) plan.connector(poly(ps), undefined, { line: 'heavy', end: 'none' }, 'accent');
    else dot(plan, ps[0], 'accent');
  }
  ir.equilibria.forEach(({ point, kind }, i) => {
    const [x, y] = map(...point);
    plan.glyph(
      run({ sink: '●', source: '○', saddle: '⊗', center: '⊙' }[kind], x, y + 5),
      'primary',
      nodePick('eq.' + i, kind),
    );
    plan.pill(run(kind, x + 44, y - 12, 'mono'), 'secondary');
  });
  return plan.finish('Phase portrait', 0, 0, ir.mode + ' vector field, ' + ir.seeds.length + ' trajectories');
}
