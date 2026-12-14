import type { Diagnostic, PlotIR } from '../ir.ts';
import { limit, requireMath, warning } from './errors.ts';
import { checkAxes } from './field.ts';
import { compileExpression, MathLane, type Program } from './vm.ts';

/** Interval stack over the same postfix program. Reject uncertain singularities. */
class Interval {
  lo = new Float64Array(64);
  hi = new Float64Array(64);
  safe(p: Program, x: number, y: number) {
    const l = this.lo,
      r = this.hi;
    let s = -1;
    for (let i = 0; i < p.n; i++) {
      const o = p.op[i];
      if (o < 3) {
        s++;
        l[s] = o === 0 ? p.constants[p.arg[i]] : x;
        r[s] = o === 0 ? l[s] : y;
        continue;
      }
      const a = l[s],
        b = r[s];
      if (o < 8) s--;
      const c = l[s],
        d = r[s];
      switch (o) {
        case 3:
          l[s] = c + a;
          r[s] = d + b;
          break;
        case 4:
          l[s] = c - b;
          r[s] = d - a;
          break;
        case 5:
        case 6: {
          if (o === 6 && a <= 0 && b >= 0) return false;
          const u = o === 5 ? a : 1 / a,
            v = o === 5 ? b : 1 / b;
          l[s] = Math.min(c * u, c * v, d * u, d * v);
          r[s] = Math.max(c * u, c * v, d * u, d * v);
          break;
        }
        case 7: {
          if (
            (c <= 0 && ((a <= 0 && d >= 0) || a !== b || !Number.isInteger(a))) ||
            Math.max(Math.abs(a), Math.abs(b)) > 1024
          )
            return false;
          const u = c ** a,
            v = d ** a,
            w = c ** b,
            z = d ** b;
          l[s] = c <= 0 && d >= 0 ? Math.min(0, u, v) : Math.min(u, v, w, z);
          r[s] = Math.max(u, v, w, z);
          break;
        }
        case 8:
          l[s] = -b;
          r[s] = -a;
          break;
        case 9:
          break;
        case 10:
        case 11: {
          const shift = o === 10 ? 0 : Math.PI / 2;
          const u = Math.sin(a + shift),
            v = Math.sin(b + shift);
          const first = Math.ceil((a + shift - Math.PI / 2) / Math.PI);
          const last = Math.floor((b + shift - Math.PI / 2) / Math.PI);
          l[s] = first < last || (first === last && first % 2 !== 0) ? -1 : Math.min(u, v);
          r[s] = first < last || (first === last && first % 2 === 0) ? 1 : Math.max(u, v);
          break;
        }
        case 12:
          if (Math.floor((a + Math.PI / 2) / Math.PI) !== Math.floor((b + Math.PI / 2) / Math.PI)) return false;
          l[s] = Math.tan(a);
          r[s] = Math.tan(b);
          break;
        case 13:
          l[s] = Math.asin(a);
          r[s] = Math.asin(b);
          break;
        case 14:
          l[s] = Math.acos(b);
          r[s] = Math.acos(a);
          break;
        case 15:
          l[s] = Math.atan(a);
          r[s] = Math.atan(b);
          break;
        case 16:
          l[s] = Math.exp(a);
          r[s] = Math.exp(b);
          break;
        case 17:
          l[s] = Math.log(a);
          r[s] = Math.log(b);
          break;
        case 18:
          l[s] = Math.log10(a);
          r[s] = Math.log10(b);
          break;
        case 19:
          l[s] = Math.sqrt(a);
          r[s] = Math.sqrt(b);
          break;
        case 20:
          l[s] = a <= 0 && b >= 0 ? 0 : Math.min(Math.abs(a), Math.abs(b));
          r[s] = Math.max(Math.abs(a), Math.abs(b));
          break;
        case 21:
        case 22: {
          const u = o === 21 ? Math.floor(a) : Math.ceil(a),
            v = o === 21 ? Math.floor(b) : Math.ceil(b);
          if (u !== v) return false;
          l[s] = r[s] = u;
          break;
        }
      }
      if (!(Math.abs(l[s]) <= 1e12 && Math.abs(r[s]) <= 1e12)) return false;
    }
    return true;
  }
}
type Segment = { x: number; y: number };
export function samplePlot(ir: PlotIR, signal?: AbortSignal) {
  checkAxes(ir);
  const {
    x: [left, right],
    y: [bottom, top],
    curves,
    samples,
    overlays,
  } = ir;
  const n = 2 * samples - 1,
    width = right - left,
    height = top - bottom;
  limit(
    samples >= 16 &&
      samples <= 1000 &&
      Number.isInteger(samples) &&
      curves.length <= 8 &&
      overlays.length <= 16,
  );
  const admitted =
    curves.length * n +
    overlays.reduce((v, o) => v + (o.kind === 'integral' ? 2 : o.kind === 'critical' ? 32 : 5), 0);
  limit(admitted <= 2000, undefined, 'Reduce samples or overlays');
  const programs = curves.map((c) => compileExpression(c.expr));
  limit(programs.reduce((a, p) => a + p.n, 0) <= 1024);
  for (const o of overlays)
    requireMath(
      curves.some((c) => c.id === o.curve),
      'E_MATH_REF',
      'Unknown curve',
      o.span,
    );
  const lane = new MathLane(512000, signal),
    interval = new Interval();
  const diagnostics: Diagnostic[] = [];
  let valid = 0,
    totalCritical = 0,
    poles = 0;
  const meshes = curves.map(({ id, span }, idx) => {
    const p = programs[idx],
      xy = new Float64Array(2 * n),
      gap = new Uint8Array(n);
    // A successful enclosure over the entire domain proves each subinterval safe.
    const continuous = interval.safe(p, left, right);
    const pollEvery = Math.max(1, Math.floor(256 / p.n));
    const tangents: (Segment & { slope: number })[] = [],
      critical: Segment[] = [],
      areas: Float64Array[] = [];
    let gaps = 0;
    for (let i = 0; i < n; i++) {
      const x = i === n - 1 ? right : left + (width * i) / (n - 1);
      xy[i * 2] = x;
      xy[i * 2 + 1] = lane.run(p, x);
    }
    for (let i = 1; i < n; i++) {
      if (i % pollEvery === 0) lane.poll();
      const y = xy[2 * i - 1],
        z = xy[2 * i + 1],
        j = i - (i % 2);
      const mid = xy[2 * j + 3],
        end = xy[2 * j + 5],
        start = xy[2 * j + 1];
      if (
        !(Math.abs(y - z) <= 2 * height) ||
        (Math.min(y, z) < bottom && Math.max(y, z) > top) ||
        (i % 2 === 1 && Math.abs(mid - (start + end) / 2) > height / 2) ||
        (i % 2 === 0 && Math.abs(xy[2 * i - 1] - (xy[2 * i - 3] + z) / 2) > height / 2) ||
        (!continuous && !interval.safe(p, xy[2 * i - 2], xy[2 * i]))
      ) {
        gap[i] = 1;
        gaps++;
      } else valid++;
    }
    for (const o of overlays) {
      if (o.curve !== id) continue;
      if (o.kind === 'integral') {
        requireMath(
          o.a >= left && o.b <= right && o.a < o.b,
          'E_MATH_DOMAIN',
          'Invalid integral limits',
          o.span,
        );
        const area = new Float64Array([o.a, lane.run(p, o.a), o.b, lane.run(p, o.b)]);
        if (!Number.isFinite(area[1] + area[3])) gaps++;
        areas.push(area);
      } else if (o.kind === 'tangent') {
        const x = o.x0,
          h = Math.min(width / 1000, (x - left) / 2, (right - x) / 2);
        requireMath(h > 0, 'E_MATH_DOMAIN', 'Tangent must be interior', o.span);
        const y = lane.run(p, x),
          a = lane.run(p, x - h),
          b = lane.run(p, x + h),
          c = lane.run(p, x - h / 2),
          d = lane.run(p, x + h / 2);
        const slope = (d - c) / h,
          eps = 0.01 * Math.max(1, Math.abs(slope));
        requireMath(
          Number.isFinite(slope) &&
            interval.safe(p, x - h, x + h) &&
            Math.abs((b - a) / (2 * h) - slope) <= eps &&
            Math.abs(((2 * y - c - d) * 2) / h) <= eps &&
            Math.abs((2 * y - a - b) / h) <= eps,
          'E_MATH_DOMAIN',
          'Nonsmooth tangent',
          o.span,
        );
        tangents.push({ x, y, slope });
      } else {
        let probes = 0;
        for (let i = 1; i < n - 1; i++) {
          if (gap[i] || gap[i + 1]) continue;
          const j = 2 * i,
            x = xy[j],
            a = xy[j - 1],
            b = xy[j + 1],
            c = xy[j + 3],
            h = width / (n - 1);
          const near =
            Math.abs((c - a) / (2 * h)) < (1e-6 * height) / width &&
            i > 1 &&
            i < n - 2 &&
            Math.abs(c - a) < Math.min(Math.abs(b - xy[j - 3]), Math.abs(xy[j + 5] - b));
          if (!near && (b - a) * (c - b) >= 0) continue;
          if (probes >= 32 || totalCritical >= 64) {
            diagnostics.push(warning('W_CRITICAL_LIMIT', 'Critical candidates exceeded', o.span));
            break;
          }
          const v = a - 2 * b + c,
            u = v === 0 ? x : x + (h * (a - c)) / (2 * v);
          if (Math.abs(u - x) > h) continue;
          const y = lane.run(p, u);
          probes++;
          totalCritical++;
          if (Number.isFinite(y)) critical.push({ x: u, y });
        }
      }
    }
    poles += gaps;
    if (gaps) diagnostics.push(warning('W_CURVE_GAP', 'Curve contains discontinuities', span));
    return { id, xy, gap, tangents, critical, areas };
  });
  requireMath(valid > 0, 'E_PLOT_EMPTY', 'No valid plot interval', curves[0]?.span);
  return {
    meshes,
    diagnostics,
    poles,
    instructions: lane.instructions,
    evaluations: lane.evaluations,
    admitted,
  };
}
