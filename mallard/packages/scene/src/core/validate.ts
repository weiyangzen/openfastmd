import { canonicalJson, conforms, deepFreeze } from '@mallard/spec';
import { sha256Hex } from '@mallard/core';
import schema from './scene.v1.schema.json' with { type: 'json' };
import type { Box, Kind, Path, Pick, Pt, Run, SceneIR } from './types.ts';
import { budget, geometry, inside, pathBox, runBox } from './metrics.ts';
export const kinds = Object.freeze([
  'canvasField',
  'nodeFrame',
  'portRow',
  'metricGrid',
  'valueMeter',
  'statusBadge',
  'connector',
  'contourHull',
  'matrixGrid',
  'axisPlot',
  'vectorArrow',
  'proofBar',
  'vennRegion',
  'annotationPill',
  'vectorIcon',
  'mathGlyph',
] as const satisfies readonly Kind[]);
export const sceneSchema = deepFreeze(schema);
const encoder = new TextEncoder();
const validated = new WeakSet<object>();
export function xmlSafe(s: string) {
  return typeof s === 'string' && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/u.test(s);
}
export type SourceRefs = {
  nodes: ReadonlySet<string>;
  edges: ReadonlySet<string>;
  cells?: ReadonlySet<string>;
};
export function validateScene(value: unknown, refs?: SourceRefs): asserts value is SceneIR {
  if (!refs && value && typeof value === 'object' && validated.has(value)) return;
  let textBytes = 0,
    segments = 0,
    cells = 0,
    runs = 0,
    visited = 0;
  const inspect = (v: unknown, d = 0) => {
    budget(d <= 24 && ++visited < 1_000_000);
    if (typeof v === 'string') {
      budget(v.length <= 524288 && (textBytes += encoder.encode(v).length) <= 524288);
      geometry(xmlSafe(v), 'Invalid XML scalar');
    } else if (typeof v === 'number') geometry(Number.isFinite(v) && Math.abs(v) <= 1e12);
    else if (v && typeof v === 'object') {
      if (Array.isArray(v)) {
        budget(v.length <= 65536);
        for (let i = 0; i < v.length; i++) {
          const prop = Object.getOwnPropertyDescriptor(v, i);
          geometry(prop && 'value' in prop, 'Sparse or accessor array');
          inspect(prop.value, d + 1);
        }
      } else {
        for (const k of Reflect.ownKeys(v)) {
          const prop = Object.getOwnPropertyDescriptor(v, k)!;
          geometry(typeof k === 'string' && k.length <= 32 && 'value' in prop, 'Unexpected property');
          inspect(prop.value, d + 1);
        }
      }
    }
  };
  if (value && typeof value === 'object') {
    const items = Object.getOwnPropertyDescriptor(value, 'items')?.value;
    if (Array.isArray(items)) budget(items.length <= 8192);
  }
  inspect(value);
  geometry(conforms(value, schema, schema.$defs, 24), 'Invalid SceneIR v1 schema');
  const s = value as SceneIR;
  budget(encoder.encode(JSON.stringify(s)).length <= 8388608);
  const scalar = (v: number) =>
    geometry(Number.isInteger(v * 64) && !Object.is(v, -0), 'Unquantized coordinate');
  const point = (p: Pt, b: Box) => {
    p.forEach(scalar);
    geometry(inside(b, [...p, 0, 0]), 'Point outside bounds');
  };
  const rect = (b: Box, outer: Box) => {
    b.forEach(scalar);
    geometry(b[2] > 0 && b[3] > 0 && inside(outer, b), 'Invalid paint bounds');
  };
  const pick = (p?: Pick) => {
    if (!p) return;
    geometry(p.nodeId || p.edgeId || p.cellRef, 'Empty pick');
    if (refs) {
      if (p.nodeId) geometry(refs.nodes.has(p.nodeId), 'Unknown node');
      if (p.edgeId) geometry(refs.edges.has(p.edgeId), 'Unknown edge');
      if (p.cellRef && refs.cells)
        geometry(refs.cells.has(p.cellRef.rowId + ':' + p.cellRef.colId), 'Unknown cell');
    }
  };
  const view = s.viewBox;
  rect(view, [0, 0, 65536, 65536]);
  geometry(view[0] === 0 && view[1] === 0 && s.items[0].kind === 'canvasField');
  const ids = new Set<string>();
  for (const [i, it] of s.items.entries()) {
    const b = it.bounds;
    geometry(!ids.has(it.id) && (!i || it.kind !== 'canvasField'), 'Duplicate item or field', it.id);
    ids.add(it.id);
    rect(b, view);
    pick(it.hit);
    function text(r?: Run, outer = b) {
      if (!r) return;
      budget(++runs <= 16384);
      scalar(r.width);
      point(r.at, outer);
      geometry(r.width > 0 && inside(outer, runBox(r)), 'Text outside bounds ' + r.text, it.id);
    }
    function path(p: Path, close = false, outer = b) {
      budget((segments += p.length) <= 65536);
      let drawing = false,
        active = false;
      for (const seg of p) {
        for (let j = 1; j < seg.length; j++) scalar(Number(seg[j]));
        if (seg[0] === 'M') {
          geometry(!active || (drawing && !close), 'Incomplete contour');
          active = true;
          drawing = false;
        } else if (seg[0] === 'Z') {
          geometry(active && drawing);
          active = false;
        } else {
          geometry(active, 'Expected move');
          drawing = true;
        }
      }
      geometry(drawing && (!active || !close) && inside(outer, pathBox(p)), 'Invalid path', it.id);
    }
    switch (it.kind) {
      case 'canvasField':
        geometry(inside(b, view));
        it.data.guides.forEach((p) => path(p));
        break;
      case 'nodeFrame': {
        const d = it.data;
        geometry((d.outline === 'custom') === !!d.shape);
        if (d.shape) {
          geometry(d.shape.filter((s) => s[0] === 'M').length === 1);
          path(d.shape, true);
        }
        text(d.heading);
        break;
      }
      case 'portRow':
        for (const p of it.data.pins) {
          point(p.at, b);
          text(p.name);
        }
        break;
      case 'metricGrid':
        for (const a of it.data.items) {
          rect(a.box, b);
          text(a.key, a.box);
          text(a.value, a.box);
        }
        break;
      case 'valueMeter': {
        const { min, max, value, label } = it.data;
        geometry(max > min && value >= min && value <= max);
        text(label);
        break;
      }
      case 'statusBadge':
        text(it.data.label);
        break;
      case 'connector':
        path(it.data.path);
        geometry(it.data.path.at(-1)?.[0] !== 'Z', 'Open connector required');
        break;
      case 'contourHull':
        path(it.data.path, true);
        text(it.data.caption);
        break;
      case 'matrixGrid': {
        const d = it.data;
        budget((cells += d.cells.length) <= 4096);
        geometry(d.rows.length * d.cols.length === d.cells.length);
        for (const r of [...d.rows, ...d.cols]) text(r);
        const rows: string[] = [],
          cols: string[] = [],
          edges = new Set<string>();
        for (const [j, c] of d.cells.entries()) {
          const a = Math.floor(j / d.cols.length),
            k = j % d.cols.length;
          rows[a] ??= c.ref.rowId;
          cols[k] ??= c.ref.colId;
          geometry(rows[a] === c.ref.rowId && cols[k] === c.ref.colId);
          for (const id of c.edgeIds) {
            geometry(!edges.has(id) && (!refs || refs.edges.has(id)));
            edges.add(id);
          }
          rect(c.box, b);
          text(c.label, c.box);
          pick(c.hit);
          if (c.hit) geometry(c.hit.cellRef?.rowId === rows[a] && c.hit.cellRef.colId === cols[k]);
        }
        geometry(new Set(rows).size === rows.length && new Set(cols).size === cols.length);
        break;
      }
      case 'axisPlot': {
        const d = it.data;
        rect(d.clip, b);
        for (const axis of ['X', 'Y'] as const) {
          const [lo, hi] = d[axis === 'X' ? 'domainX' : 'domainY'];
          geometry(lo < hi);
          let last = -Infinity,
            position = -Infinity;
          for (const tick of d[axis === 'X' ? 'xTicks' : 'yTicks']) {
            geometry(tick.value > last && tick.value >= lo && tick.value <= hi);
            const screen = axis === 'X' ? tick.at[0] : -tick.at[1];
            geometry(screen > position, 'Unordered tick position');
            position = screen;
            last = tick.value;
            point(tick.at, d.clip);
            text(tick.label);
          }
          const zero = axis === 'X' ? d.zeroX : d.zeroY;
          if (zero !== undefined) {
            scalar(zero);
            const j = axis === 'X' ? 0 : 1;
            geometry(zero >= d.clip[j] && zero <= d.clip[j] + d.clip[j + 2]);
          }
        }
        break;
      }
      case 'vectorArrow': {
        const { from, to, head } = it.data;
        point(from, b);
        point(to, b);
        scalar(head);
        geometry(head > 0 && head <= Math.hypot(from[0] - to[0], from[1] - to[1]));
        break;
      }
      case 'proofBar': {
        const d = it.data;
        geometry(d.right > d.left);
        point([d.left, d.y], b);
        point([d.right, d.y], b);
        text(d.rule);
        d.discharge.forEach((r) => text(r));
        break;
      }
      case 'vennRegion':
        rect(it.data.universe, b);
        it.data.loops.forEach((p) => path(p, true));
        text(it.data.label);
        break;
      case 'annotationPill':
        text(it.data.label);
        if (it.data.leader) path(it.data.leader);
        break;
      case 'vectorIcon':
        it.data.paths.forEach((p) => path(p, it.data.mode === 'fill'));
        break;
      case 'mathGlyph': {
        const { run, ascent, descent, outlines } = it.data;
        scalar(ascent);
        scalar(descent);
        text(run);
        geometry(run.at[1] - ascent >= b[1] && run.at[1] + descent <= b[1] + b[3]);
        outlines?.forEach((p) => path(p, true));
        break;
      }
    }
  }
  deepFreeze(s);
  validated.add(s);
}
export function hydrateScene(value: unknown, refs?: SourceRefs): SceneIR {
  validateScene(value, refs);
  return value;
}
export function sceneDigest(scene: SceneIR) {
  validateScene(scene);
  return sha256Hex(canonicalJson(scene));
}
