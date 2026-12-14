import { sha256Hex } from '@mallard/core';
import { geometry, budget, MetricsV1, q } from './metrics.ts';
import { xmlSafe } from './validate.ts';
import type { SceneScope, SceneIR, Pt, Box, Path, Run, Pick } from './types.ts';

const encode = new TextEncoder();
export function scopePrefix(scope: SceneScope) {
  const { documentDigest, fence, occurrence, view } = scope;
  geometry(
    typeof documentDigest === 'string' &&
      /^[\da-f]{64}$/i.test(documentDigest) &&
      Number.isSafeInteger(fence) &&
      fence >= 0 &&
      Number.isSafeInteger(occurrence) &&
      occurrence >= 0 &&
      ['single', 'graph', 'matrix', 'split'].includes(view),
    'Invalid scope',
  );
  const bytes = [documentDigest, String(fence), String(occurrence), view]
    .map((s) => encode.encode(s).length + ':' + s)
    .join('');
  return 's' + sha256Hex(bytes).slice(0, 32);
}
export class ScopeAllocator {
  prefix: string;
  private index = 0;
  private ordinal = 0;
  private used = new Set<string>();
  constructor(scope: SceneScope, sink = new Set<string>()) {
    this.prefix = scopePrefix(scope);
    geometry(!sink.has(this.prefix), 'Duplicate scope');
    sink.add(this.prefix);
  }
  item(i: number) {
    geometry(Number.isSafeInteger(i) && i >= 0);
    this.index = i;
    this.ordinal = 0;
  }
  next() {
    const id = this.prefix + '-i' + this.index + '-d' + this.ordinal++;
    geometry(!this.used.has(id), 'Duplicate definition');
    this.used.add(id);
    return id;
  }
}
export function escapeXml(s: string): string {
  geometry(xmlSafe(s), 'Invalid XML character');
  return s
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}
type LocalPaint = Readonly<{ id: string }>;
export type Paint = string | LocalPaint;
export type Pen = {
  fill?: Paint;
  stroke?: Paint;
  width?: number;
  dash?: 'short' | 'long' | 'dot' | 'dashDot';
  opacity?: number;
};
type Attributes = Record<string, string | number | undefined>;
const dash = { short: '4 3', long: '9 4', dot: '1 3', dashDot: '9 3 2 3' };
function decimal(n: number) {
  geometry(typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= 65536, 'Invalid vector number');
  return String(q(n));
}
function attributes(a: Attributes) {
  const out: string[] = [];
  for (const k of Object.keys(a).sort()) {
    const v = a[k];
    if (v !== undefined) out.push(' ', k, '="', typeof v === 'number' ? decimal(v) : escapeXml(v), '"');
  }
  return out.join('');
}
function pathData(path: Path) {
  const data: string[] = [];
  const arities = { M: 3, L: 3, C: 7, Q: 5, Z: 1 };
  geometry(path.length && path.length <= 65536 && path[0][0] === 'M');
  for (const s of path) {
    geometry(Object.hasOwn(arities, s[0]) && arities[s[0]] === s.length);
    data.push(s[0]);
    for (let i = 1; i < s.length; i++) data.push(decimal(s[i] as number));
  }
  return data.join(' ');
}
/** Single-use typed sink. Tags, attributes and resource references are writer-owned. */
export class VectorWriter {
  #parts: string[] = [];
  #bytes = 0;
  #ids?: ScopeAllocator;
  #refs = new Set<LocalPaint>();
  #done = false;
  #sink: Set<string>;
  #polarity?: 'light' | 'dark';
  constructor(options: { sink?: Set<string>; polarity?: 'light' | 'dark' } = {}) {
    this.#sink = options.sink ?? new Set();
    this.#polarity = options.polarity;
  }
  #write(...chunks: string[]) {
    geometry(this.#ids && !this.#done, 'Inactive vector sink');
    for (const s of chunks) {
      budget((this.#bytes += encode.encode(s).length) <= 32 * 1024 * 1024);
      this.#parts.push(s);
    }
  }
  begin(s: SceneIR, scope: SceneScope) {
    geometry(!this.#ids, 'Writer already used');
    this.#ids = new ScopeAllocator(scope, this.#sink);
    this.#ids.item(s.items.length);
    const id = this.#ids.next();
    this.#write(
      '<svg',
      attributes({
        xmlns: 'http://www.w3.org/2000/svg',
        id,
        role: 'img',
        viewBox: s.viewBox.map(decimal).join(' '),
        'data-mallard-polarity': this.#polarity,
      }),
      '><title>',
      escapeXml(s.title),
      '</title><desc>',
      escapeXml(s.description),
      '</desc>',
    );
  }
  item(i: number) {
    this.#ids!.item(i);
  }
  #paint(p: Paint) {
    if (typeof p === 'string') {
      geometry(/^(?:none|transparent|#[a-fA-F0-9]{6})$/.test(p), 'Invalid vector paint');
      return p;
    }
    geometry(this.#refs.has(p), 'Unbound resource');
    return 'url(#' + p.id + ')';
  }
  #pen(p: Pen): Attributes {
    geometry(p.width === undefined || (p.width >= 0 && p.width <= 3));
    geometry(p.opacity === undefined || (p.opacity >= 0 && p.opacity <= 1));
    if (p.dash) geometry(Object.hasOwn(dash, p.dash));
    return {
      fill: this.#paint(p.fill ?? 'none'),
      stroke: this.#paint(p.stroke ?? 'none'),
      'stroke-width': p.width,
      'stroke-dasharray': p.dash ? dash[p.dash] : undefined,
      opacity: p.opacity,
      'fill-rule': 'evenodd',
      'stroke-linejoin': 'round',
    };
  }
  hatch(ink: Paint, paper: Paint, reverse = false): LocalPaint {
    // Reject invalid paints before opening the nested definition.
    this.#paint(ink);
    this.#paint(paper);
    const handle = Object.freeze({ id: this.#ids!.next() });
    this.#refs.add(handle);
    this.#write(
      '<defs><pattern',
      attributes({ id: handle.id, patternUnits: 'userSpaceOnUse', width: 8, height: 8 }),
      '>',
    );
    this.rect([0, 0, 8, 8], { fill: paper });
    this.line([0, reverse ? 0 : 8], [8, reverse ? 8 : 0], { stroke: ink, width: 1 });
    this.#write('</pattern></defs>');
    return handle;
  }
  rect([x, y, width, height]: Box, p: Pen, radius = 0) {
    geometry(width >= 0 && height >= 0 && radius >= 0);
    this.#write(
      '<rect',
      attributes({ x, y, width, height, rx: Math.min(radius, width / 2, height / 2, 32), ...this.#pen(p) }),
      '/>',
    );
  }
  ellipse([x, y, w, h]: Box, p: Pen) {
    geometry(w >= 0 && h >= 0);
    this.#write(
      '<ellipse',
      attributes({ cx: x + w / 2, cy: y + h / 2, rx: w / 2, ry: h / 2, ...this.#pen(p) }),
      '/>',
    );
  }
  path(path: Path, p: Pen) {
    this.#write('<path', attributes({ d: pathData(path), ...this.#pen(p) }), '/>');
  }
  line([x1, y1]: Pt, [x2, y2]: Pt, p: Pen) {
    this.#write('<line', attributes({ x1, y1, x2, y2, ...this.#pen(p) }), '/>');
  }
  text(r: Run, fill: Paint) {
    geometry(Object.hasOwn(MetricsV1.sizes, r.face) && ['start', 'middle', 'end'].includes(r.align));
    this.#write(
      '<text',
      attributes({
        x: r.at[0],
        y: r.at[1],
        fill: this.#paint(fill),
        'text-anchor': r.align,
        'font-family': 'monospace',
        'font-size': MetricsV1.sizes[r.face],
        textLength: r.width,
        lengthAdjust: 'spacingAndGlyphs',
      }),
      '>',
      escapeXml(r.text),
      '</text>',
    );
  }
  hit(b: Box, hit: Pick, ordinal: number, path?: Path) {
    const attrs: Attributes = { 'aria-label': hit.label, tabindex: 0, 'data-pick': ordinal, role: 'button' };
    if (path)
      this.#write(
        '<path',
        attributes({ ...attrs, d: pathData(path), stroke: 'transparent', 'stroke-width': 12, fill: 'none' }),
        '/>',
      );
    else
      this.#write(
        '<rect',
        attributes({ ...attrs, x: b[0], y: b[1], width: b[2], height: b[3], fill: 'transparent' }),
        '/>',
      );
  }
  finish() {
    this.#write('</svg>');
    this.#done = true;
    return this.#parts.join('');
  }
}
