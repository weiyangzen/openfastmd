import {
  createComponentRegistry,
  poly,
  pt,
  padBox,
  runBox,
  type Box,
  type Pt,
  type Path,
  type Pen,
  type VectorContext,
  type VectorWriter,
  type Role,
} from '@mallard/scene';
import type { MonochromePalette } from './svg_primitives.ts';

export type BWContext = VectorContext & { palette: Readonly<MonochromePalette> };
const dash: Record<Role, Pen['dash']> = {
  primary: undefined,
  secondary: 'long',
  accent: 'short',
  success: 'dot',
  warning: 'dashDot',
  danger: 'short',
  return: 'dashDot',
  muted: 'dot',
};
function terminal(
  w: VectorWriter,
  t: Pt,
  b: Pt,
  mode: 'none' | 'hook' | 'open' | 'arrow' | 'double',
  ink: string,
  size = 8,
) {
  if (mode === 'none') return;
  const dx = t[0] - b[0],
    dy = t[1] - b[1],
    length = Math.hypot(dx, dy);
  if (!length) return;
  const u = dx / length,
    v = dy / length;
  const at = (a: number, c: number) => pt(t[0] - u * a - v * c, t[1] - v * a + u * c);
  if (mode === 'hook') {
    w.path(
      [
        ['M', ...t],
        ['Q', ...at(-1, size), ...at(size * 0.6, size * 0.65)],
      ],
      { stroke: ink, width: 1.6 },
    );
    return;
  }
  for (const d of mode === 'double' ? [0, 4] : [0]) {
    const s = mode === 'double' ? 6 : size;
    w.path(poly([at(s + d, -s * 0.42), at(d, 0), at(s + d, s * 0.42)], mode !== 'open'), {
      fill: mode === 'open' ? 'none' : ink,
      stroke: ink,
      width: 1,
    });
  }
}
function terminals(p: Path) {
  const a = p[0],
    b = p[1],
    c = p.at(-1)!,
    d = p.at(-2)!;
  const end = (v: typeof a) => pt(Number(v.at(-2)), Number(v.at(-1)));
  return {
    start: end(a),
    next: pt(Number(b[1]), Number(b[2])),
    end: end(c),
    prev: c.length > 3 ? pt(Number(c.at(-4)), Number(c.at(-3))) : end(d),
  };
}

export const bwRegistry = createComponentRegistry<BWContext>({
  canvasField({ writer: w, palette: p }, { bounds, data }) {
    w.rect(bounds, { fill: p.background });
    for (const path of data.guides) w.path(path, { stroke: p.subtleBorder, width: 1 });
  },
  nodeFrame({ writer: w, palette: p }, { bounds, data, role }) {
    for (let i = 0; i < data.rings; i++) {
      const b = padBox(bounds, -Math.min(2 + 4 * i, bounds[2] / 5, bounds[3] / 5));
      const [x, y, a, h] = b;
      const pen: Pen = {
        stroke: p.border,
        fill: i || role === 'muted' ? 'none' : p.background,
        width: i ? 1 : 1.75,
        dash:
          role === 'warning' || (role === 'secondary' && data.outline === 'ellipse') ? 'short' : undefined,
      };
      switch (data.outline) {
        case 'rect':
          w.rect(b, pen, 4);
          break;
        case 'ellipse':
          w.ellipse(b, pen);
          break;
        case 'diamond':
          w.path(
            poly(
              [
                [x + a / 2, y],
                [x + a, y + h / 2],
                [x + a / 2, y + h],
                [x, y + h / 2],
              ],
              true,
            ),
            pen,
          );
          break;
        case 'hex':
          w.path(
            poly(
              [
                [x + a / 5, y],
                [x + (4 * a) / 5, y],
                [x + a, y + h / 2],
                [x + (4 * a) / 5, y + h],
                [x + a / 5, y + h],
                [x, y + h / 2],
              ],
              true,
            ),
            pen,
          );
          break;
        case 'custom':
          w.path(data.shape!, pen);
          break;
      }
    }
    if (data.heading) w.text(data.heading, p.text);
  },
  portRow({ writer: w, palette: p }, { data }) {
    for (const {
      at: [x, y],
      name,
    } of data.pins) {
      w.line([x - 6, y], [x + 6, y], { stroke: p.border });
      w.ellipse([x - 3, y - 3, 6, 6], { stroke: p.text, fill: p.background });
      w.text(name, p.text);
    }
  },
  metricGrid({ writer: w, palette: p }, { data }) {
    for (const { box, key, value } of data.items) {
      w.rect(box, { fill: p.surface, stroke: p.subtleBorder });
      w.text(key, p.mutedText);
      w.text(value, p.text);
    }
  },
  valueMeter({ writer: w, palette: p }, { bounds, data }) {
    const [left, top, width, height] = bounds;
    const inset = data.label && data.axis === 'x' ? data.label.width + 24 : 0;
    const track: Box = inset && width > inset ? [left + inset, top + 5, width - inset, height - 10] : bounds;
    const [x, y, a, b] = track,
      f = (data.value - data.min) / (data.max - data.min),
      h = data.axis === 'x';
    const filled: Box = h ? [x, y, a * f, b] : [x, y + b * (1 - f), a, b * f];
    w.rect(track, { stroke: p.edge, fill: p.background });
    if (f > 0) w.rect(filled, { fill: w.hatch(p.edge, p.surfaceAlt), stroke: p.border });
    if (data.label) w.text(data.label, p.text);
  },
  statusBadge({ writer: w, palette: p }, { bounds, data, role }) {
    const quiet = role === 'muted';
    const ink = quiet ? p.mutedText : p.badgeText;
    w.rect(padBox(bounds, -1), { fill: quiet ? p.surfaceAlt : p.badgeBg }, 4);
    const x = bounds[0] + 15,
      y = bounds[1] + bounds[3] / 2;
    const pen = { stroke: ink, width: 2 };
    switch (data.mark) {
      case 'dot':
        w.ellipse([x - 3, y - 3, 6, 6], { fill: ink });
        break;
      case 'check':
        w.path(
          poly([
            [x - 5, y],
            [x - 1, y + 4],
            [x + 5, y - 4],
          ]),
          pen,
        );
        break;
      case 'cross':
        w.line([x - 4, y - 4], [x + 4, y + 4], pen);
        w.line([x - 4, y + 4], [x + 4, y - 4], pen);
        break;
      case 'bang':
        w.line([x, y - 6], [x, y + 1], pen);
        w.ellipse([x - 1.25, y + 3, 2.5, 2.5], { fill: ink });
    }
    w.text(data.label, ink);
  },
  connector({ writer: w, palette: p }, { data, role }) {
    const { path, line } = data;
    const ink = role === 'muted' ? p.mutedText : p.text;
    const width = line === 'heavy' || line === 'double' ? 3 : 1.6;
    w.path(path, {
      stroke: ink,
      width,
      dash:
        line === 'dashed'
          ? 'short'
          : line === 'solid' && data.end === 'none' && role !== 'muted'
            ? dash[role]
            : undefined,
    });
    if (line === 'double') w.path(path, { stroke: p.background, width: 1 });
    if (data.start !== 'none' || data.end !== 'none') {
      const { start, next, end, prev } = terminals(path);
      terminal(w, start, next, data.start, ink);
      terminal(w, end, prev, data.end, ink);
    }
  },
  contourHull({ writer: w, palette: p }, { data, role, hit }) {
    const fill =
      data.fill === 'none'
        ? 'none'
        : data.fill === 'hatch'
          ? w.hatch(p.mutedText, p.surface, role === 'return')
          : p.surfaceAlt;
    if (hit?.edgeId) {
      w.path(data.path, { fill, opacity: 0.55 });
      w.path(data.path, { stroke: p.edge, width: 1.5, dash: role === 'secondary' ? 'long' : undefined });
    } else w.path(data.path, { fill, stroke: p.subtleBorder, width: 0.5 });
    if (data.caption) w.text(data.caption, p.text);
  },
  matrixGrid({ writer: w, palette: p }, { data }) {
    for (const r of [...data.rows, ...data.cols]) w.text(r, p.text);
    for (const c of data.cells) {
      const v = c.value;
      const fill =
        v === null ? p.background : v === 0 ? p.surface : Math.abs(v) >= 0.5 ? p.badgeBg : p.surfaceAlt;
      w.rect(c.box, { stroke: p.subtleBorder, fill });
      w.text(c.label, fill === p.badgeBg ? p.badgeText : p.text);
    }
  },
  axisPlot({ writer: w, palette: p }, { data }) {
    const [x, y, a, h] = data.clip;
    w.rect(data.clip, { stroke: p.edge });
    for (const tick of data.xTicks) {
      const u = tick.at[0];
      w.line([u, y], [u, y + h], { stroke: p.subtleBorder, width: 0.6, dash: 'dot' });
      w.text(tick.label, p.text);
    }
    for (const tick of data.yTicks) {
      const v = tick.at[1];
      w.line([x, v], [x + a, v], { stroke: p.subtleBorder, width: 0.6, dash: 'dot' });
      w.text(tick.label, p.text);
    }
    if (data.zeroX !== undefined)
      w.line([data.zeroX, y], [data.zeroX, y + h], { stroke: p.border, width: 1.5 });
    if (data.zeroY !== undefined)
      w.line([x, data.zeroY], [x + a, data.zeroY], { stroke: p.border, width: 1.5 });
  },
  vectorArrow({ writer: w, palette: p }, { data }) {
    w.line(data.from, data.to, { stroke: p.edge, width: 1 });
    terminal(w, data.to, data.from, 'arrow', p.edge, data.head);
  },
  proofBar({ writer: w, palette: p }, { data }) {
    for (let i = 0; i < data.strokes; i++)
      w.line([data.left, data.y + 3 * i], [data.right, data.y + 3 * i], { stroke: p.text, width: 1 });
    w.text(data.rule, p.text);
    for (const d of data.discharge) w.text(d, p.mutedText);
  },
  vennRegion({ writer: w, palette: p }, { data, role }) {
    if (data.paint === 'outline') w.path(data.loops.flat(), { stroke: p.text, width: 2, dash: dash[role] });
    else
      w.path(data.loops.flat(), {
        fill: data.paint === 'shade' ? w.hatch(p.mutedText, p.surfaceAlt, role === 'return') : p.background,
      });
    if (data.label) w.text(data.label, p.text);
  },
  annotationPill({ writer: w, palette: p }, { data }) {
    if (data.leader) w.path(data.leader, { stroke: p.mutedText });
    if (data.frame !== 'none')
      w.rect(
        runBox(data.label, 4),
        { fill: p.background, stroke: p.subtleBorder },
        data.frame === 'pill' ? 8 : 0,
      );
    w.text(data.label, p.text);
  },
  vectorIcon({ writer: w, palette: p }, { data }) {
    for (const path of data.paths)
      w.path(path, data.mode === 'stroke' ? { stroke: p.text, width: 1.5 } : { fill: p.text });
  },
  mathGlyph({ writer: w, palette: p }, { data }) {
    if (data.outlines) for (const path of data.outlines) w.path(path, { fill: p.text });
    else w.text(data.run, p.text);
  },
});
export const BW_REGISTRY = bwRegistry;
