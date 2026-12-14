import { deepFreeze } from '@mallard/spec';
import { sha256Hex } from '@mallard/core';
import type { Box, Pt, Run, Path, Seg } from './types.ts';

export const MetricsV1 = deepFreeze({
  version: 1,
  direction: 'ltr',
  sizes: { body: 15, title: 20, mono: 14, math: 16 },
  line: { body: 22, title: 28, mono: 20, math: 24 },
  ascent: { body: 15, title: 20, mono: 14, math: 16 },
  descent: { body: 5, title: 6, mono: 4, math: 5 },
  padding: [30, 20],
  clearance: 12,
  terminal: 10,
  outer: 8,
  fontDigest: sha256Hex('v1:monospace:ltr:ascii-0.625em:wide-1.25em'),
});
export class SceneFault extends Error {
  code: string;
  itemId?: string;
  constructor(code: string, message: string, itemId?: string) {
    super(message);
    this.code = code;
    this.itemId = itemId;
  }
}
export function geometry(ok: unknown, message = 'Invalid geometry', id?: string): asserts ok {
  if (!ok) throw new SceneFault('E_SCENE_GEOMETRY', message, id);
}
export function budget(ok: unknown): asserts ok {
  if (!ok) throw new SceneFault('E_SCENE_LIMIT', 'Scene exceeds v1 resource limits');
}
export function q(n: number) {
  geometry(Number.isFinite(n) && Math.abs(n) <= 65536);
  return Math.round(n * 64) / 64 || 0;
}
export const pt = (x: number, y: number): Pt => [q(x), q(y)];
export const box = (x: number, y: number, w: number, h: number): Box => [q(x), q(y), q(w), q(h)];
export function measure(s: string, face: Run['face'] = 'math') {
  let units = 0;
  for (const ch of s) units += ch.codePointAt(0)! >= 0x2e80 ? 2 : 1;
  budget(units <= 1024);
  return q(Math.ceil(Math.max(units, 1) * MetricsV1.sizes[face] * 0.625));
}
export function run(
  text: string,
  x: number,
  y: number,
  face: Run['face'] = 'math',
  align: Run['align'] = 'middle',
): Run {
  return { text, at: pt(x, y), width: measure(text, face), face, align };
}
export function runBox(r: Run, pad = 0): Box {
  const [x, y] = r.at;
  return box(
    x - (r.align === 'start' ? 0 : r.align === 'end' ? r.width : r.width / 2) - pad,
    y - MetricsV1.ascent[r.face] - pad,
    r.width + pad * 2,
    MetricsV1.ascent[r.face] + MetricsV1.descent[r.face] + pad * 2,
  );
}
export function union(boxes: readonly Box[]): Box {
  let l = Infinity,
    t = Infinity,
    r = -Infinity,
    b = -Infinity;
  for (const [x, y, w, h] of boxes) {
    l = Math.min(l, x);
    t = Math.min(t, y);
    r = Math.max(r, x + w);
    b = Math.max(b, y + h);
  }
  return box(l, t, r - l, b - t);
}
export const padBox = ([x, y, w, h]: Box, d: number) => box(x - d, y - d, w + 2 * d, h + 2 * d);
export const inside = ([x, y, w, h]: Box, [u, v, a, b]: Box) =>
  u >= x && v >= y && u + a <= x + w && v + b <= y + h;
export const overlap = ([x, y, w, h]: Box, [u, v, a, b]: Box) =>
  x < u + a && x + w > u && y < v + b && y + h > v;
export function pathBox(path: Path, pad = 0): Box {
  let l = Infinity,
    t = Infinity,
    r = -Infinity,
    b = -Infinity;
  for (const s of path)
    for (let j = 1; j < s.length; j += 2) {
      const x = Number(s[j]),
        y = Number(s[j + 1]);
      l = Math.min(l, x);
      r = Math.max(r, x);
      t = Math.min(t, y);
      b = Math.max(b, y);
    }
  return box(l - pad, t - pad, r - l + 2 * pad, b - t + 2 * pad);
}
export function poly(points: Pt[], close = false): Seg[] {
  const path = points.map(([x, y], i): Seg => [i ? 'L' : 'M', q(x), q(y)]);
  if (close) path.push(['Z']);
  return path;
}
