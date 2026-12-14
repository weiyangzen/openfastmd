import { finalizeMath, type MathIR } from '@mallard/core';
import { box, budget, geometry, MetricsV1, pathBox, pt, run, runBox, union } from './metrics.ts';
import { hydrateScene } from './validate.ts';
import type { Box, Item, Kind, Path, Pick, PrimitiveMap, Pt, Role, Run, SceneIR, Seg } from './types.ts';

export function checked<T extends MathIR['type']>(ir: Extract<MathIR, { type: T }>, kind: T) {
  geometry(ir.type === kind, 'Unexpected family');
  return finalizeMath(ir);
}

export const nodePick = (nodeId: string, label: string, tab = 0): Pick => ({ nodeId, label, tab });
export const edgePick = (edgeId: string, label: string, tab = 0): Pick => ({ edgeId, label, tab });
export class Plan {
  items: Item[] = [];
  private segments = 0;
  add<K extends Kind>(
    kind: K,
    layer: Item['layer'],
    bounds: Box,
    data: PrimitiveMap[K],
    role: Role = 'primary',
    hit?: Pick,
  ) {
    budget(this.items.length < 8191);
    const id = 'p' + this.items.length;
    this.items.push({ kind, id, layer, bounds, role, data, ...(hit ? { hit } : {}) } as Item);
  }
  glyph(r: Run, role: Role = 'primary', hit?: Pick) {
    this.add(
      'mathGlyph',
      'annotations',
      runBox(r, 1),
      { run: r, ascent: MetricsV1.ascent[r.face], descent: MetricsV1.descent[r.face] },
      role,
      hit,
    );
  }
  pill(r: Run, role: Role = 'secondary', hit?: Pick, leader?: Path) {
    const b = runBox(r, 5);
    this.add(
      'annotationPill',
      'annotations',
      leader ? union([b, pathBox(leader, 2)]) : b,
      { label: r, frame: 'pill', ...(leader ? { leader } : {}) },
      role,
      hit,
    );
  }
  frame(
    bounds: Box,
    label: string,
    hit: Pick,
    outline: PrimitiveMap['nodeFrame']['outline'] = 'rect',
    rings: 1 | 2 = 1,
    role: Role = 'primary',
  ) {
    const [x, y, w, h] = bounds;
    this.add('nodeFrame', 'surfaces', bounds, { outline, rings }, role, hit);
    this.glyph(run(label, x + w / 2, y + h / 2 + 5), role);
  }
  connector(
    path: Path,
    hit?: Pick,
    opts: Partial<Omit<PrimitiveMap['connector'], 'path'>> = {},
    role: Role = 'primary',
  ) {
    budget((this.segments += path.length) <= 65536);
    const pen = { path, start: 'none', end: 'arrow', line: 'solid', lane: 0, ...opts } as const;
    this.add(
      'connector',
      'routes',
      pathBox(path, pen.end === 'none' && pen.start === 'none' ? 2 : 11),
      pen,
      role,
      hit,
    );
  }
  finish(title: string, width = 0, height = 0, description = title): SceneIR {
    for (const {
      bounds: [x, y, w, h],
    } of this.items) {
      width = Math.max(width, x + w + 12);
      height = Math.max(height, y + h + 12);
    }
    const viewBox = box(0, 0, width, height);
    const field: Item<'canvasField'> = {
      kind: 'canvasField',
      layer: 'background',
      bounds: viewBox,
      id: 'field',
      role: 'muted',
      data: { guide: 'none', guides: [] },
    };
    return hydrateScene({ version: 1, metrics: 1, title, description, viewBox, items: [field, ...this.items] });
  }
}
export function center([x, y, w, h]: Box) {
  return pt(x + w / 2, y + h / 2);
}
export function trim(b: Box, toward: Pt, ellipse = false) {
  const [x, y] = center(b),
    dx = toward[0] - x,
    dy = toward[1] - y;
  const u = Math.abs(dx) / (b[2] / 2),
    v = Math.abs(dy) / (b[3] / 2);
  const d = ellipse ? Math.hypot(u, v) : Math.max(u, v);
  geometry(d > 0, 'Zero length edge');
  return pt(x + dx / d, y + dy / d);
}
export function route(a: Box, b: Box, offset = 0, ellipse = false, wave = false) {
  const [x, y] = center(a),
    [u, v] = center(b),
    len = Math.hypot(u - x, v - y);
  const nx = (y - v) / len,
    ny = (u - x) / len;
  const ctrl = pt((u + x) / 2 + 2 * offset * nx, (v + y) / 2 + 2 * offset * ny);
  const start = trim(a, ctrl, ellipse),
    end = trim(b, ctrl, ellipse);
  function at(t: number, extra = 0): Pt {
    const s = 1 - t;
    return pt(
      s * s * start[0] + 2 * t * s * ctrl[0] + t * t * end[0] + nx * extra,
      s * s * start[1] + 2 * t * s * ctrl[1] + t * t * end[1] + ny * extra,
    );
  }
  const path: Seg[] = [['M', ...start]];
  if (wave) {
    const n = Math.min(512, Math.max(8, Math.round(len / 20) * 8));
    for (let i = 1; i <= n; i++) path.push(['L', ...at(i / n, 2 * Math.sin((i * Math.PI) / 4))]);
  } else path.push(['Q', ...ctrl, ...end]);
  return { path, at };
}
