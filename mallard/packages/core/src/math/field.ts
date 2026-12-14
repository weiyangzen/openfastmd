import type { PhaseIR, Range2, Diagnostic } from '../ir.ts';
import { limit, requireMath, warning } from './errors.ts';
import { compileExpression, MathLane } from './vm.ts';

export function checkAxes(d: Range2) {
  for (const [a, b] of [d.x, d.y]) {
    requireMath(
      Math.abs(a) <= 1e6 && Math.abs(b) <= 1e6 && b - a >= 1e-6,
      'E_MATH_DOMAIN',
      'Invalid axis range',
    );
  }
}
export function integratePhasePortrait(ir: PhaseIR, signal?: AbortSignal) {
  checkAxes(ir);
  const {
    grid,
    steps,
    dt,
    seeds,
    equilibria,
    x: [l, r],
    y: [b, t],
  } = ir;
  limit(
    Number.isInteger(grid) &&
      grid >= 2 &&
      grid <= 32 &&
      Number.isInteger(steps) &&
      steps >= 1 &&
      steps <= 300 &&
      seeds.length <= 24 &&
      equilibria.length <= 32,
  );
  requireMath(dt > 0 && dt <= 1, 'E_MATH_DOMAIN', 'Invalid time step');
  const dx = compileExpression(ir.dx, true),
    dy = compileExpression(ir.dy, true);
  const admitted = (4 * steps * seeds.length + grid * grid + 5 * equilibria.length) * (dx.n + dy.n);
  limit(admitted <= 1_000_000, undefined, 'Reduce steps, grid, trajectories or derivative size');
  const lane = new MathLane(admitted, signal);
  const inside = (x: number, y: number) => x >= l && x <= r && y >= b && y <= t;
  const seen = new Set<string>();
  for (const m of equilibria) {
    const [x, y] = m.point;
    requireMath(!seen.has(x + ',' + y), 'E_MATH_DUPLICATE', 'Repeated equilibrium', m.span);
    seen.add(x + ',' + y);
    requireMath(
      inside(x, y) && Math.hypot(lane.run(dx, x, y), lane.run(dy, x, y)) <= 1e-6,
      'E_MATH_DOMAIN',
      'Invalid equilibrium',
      m.span,
    );
  }
  for (const s of seeds) requireMath(inside(...s.point), 'E_MATH_DOMAIN', 'Seed outside domain', s.span);
  const field = new Float64Array(grid * grid * 2);
  const points = new Float64Array((steps + 1) * seeds.length * 2);
  const offsets = new Uint16Array(seeds.length + 1);
  let poles = 0,
    exits = 0,
    used = 0,
    stages = 0;
  for (let j = 0; j < grid; j++)
    for (let i = 0; i < grid; i++) {
      const x = l + ((r - l) * (i + 0.5)) / grid,
        y = b + ((t - b) * (j + 0.5)) / grid,
        k = (j * grid + i) * 2;
      const vx = lane.run(dx, x, y),
        vy = lane.run(dy, x, y);
      field[k] = vx;
      field[k + 1] = vy;
      if (!Number.isFinite(vx + vy)) poles++;
    }
  requireMath(poles < grid * grid, 'E_MATH_DOMAIN', 'Undefined field');
  const tiny = 1e-8 * Math.hypot(r - l, t - b);
  for (let j = 0; j < seeds.length; j++) {
    lane.poll();
    let x = seeds[j].point[0],
      y = seeds[j].point[1],
      slow = 0;
    points[used++] = x;
    points[used++] = y;
    for (let i = 0; i < steps; i++) {
      const a = lane.run(dx, x, y),
        b1 = lane.run(dy, x, y);
      stages++;
      if (!Number.isFinite(a + b1)) {
        poles++;
        break;
      }
      if (a * a + b1 * b1 <= 1e-18) break;
      let u = x + (dt * a) / 2,
        v = y + (dt * b1) / 2;
      if (!inside(u, v)) {
        exits++;
        break;
      }
      const c = lane.run(dx, u, v),
        d = lane.run(dy, u, v);
      stages++;
      if (!Number.isFinite(c + d)) {
        poles++;
        break;
      }
      u = x + (dt * c) / 2;
      v = y + (dt * d) / 2;
      if (!inside(u, v)) {
        exits++;
        break;
      }
      const e = lane.run(dx, u, v),
        f = lane.run(dy, u, v);
      stages++;
      if (!Number.isFinite(e + f)) {
        poles++;
        break;
      }
      u = x + dt * e;
      v = y + dt * f;
      if (!inside(u, v)) {
        exits++;
        break;
      }
      const g = lane.run(dx, u, v),
        h = lane.run(dy, u, v);
      stages++;
      if (!Number.isFinite(g + h)) {
        poles++;
        break;
      }
      const sx = (dt * (a + 2 * c + 2 * e + g)) / 6,
        sy = (dt * (b1 + 2 * d + 2 * f + h)) / 6;
      u = x + sx;
      v = y + sy;
      if (!inside(u, v)) {
        const ratio = Math.min(
          1,
          u < l ? (l - x) / sx : u > r ? (r - x) / sx : 1,
          v < b ? (b - y) / sy : v > t ? (t - y) / sy : 1,
        );
        points[used++] = x + sx * ratio;
        points[used++] = y + sy * ratio;
        exits++;
        break;
      }
      points[used++] = x = u;
      points[used++] = y = v;
      slow = sx * sx + sy * sy < tiny * tiny ? slow + 1 : 0;
      if (slow === 3) break;
    }
    offsets[j + 1] = used / 2;
  }
  const diagnostics: Diagnostic[] = poles
    ? [warning('W_CURVE_GAP', 'Singular field samples omitted', ir.dx.span)]
    : [];
  return {
    field,
    points: points.subarray(0, used),
    offsets,
    diagnostics,
    poles,
    exits,
    stages,
    admitted,
    instructions: lane.instructions,
  };
}
export const integrateRK4 = integratePhasePortrait;
