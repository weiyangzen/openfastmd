import { sha256Hex, type EdgeSpec } from '@mallard/core';
import { Plan, edgePick, nodePick } from '../core/plan.ts';
import { box, budget, geometry, measure, poly, pt, run } from '../core/metrics.ts';
import type { Box, Pick, Pt, Role, Seg } from '../core/types.ts';

export type Node = {
  id: string;
  sourceId?: string;
  label: string;
  w: number;
  h: number;
  anchor?: { width: number; y: number };
  outline?: 'ellipse' | 'rect' | 'diamond';
  paint: (plan: Plan, bounds: Box, hit: Pick) => void;
};
type Pin = { y: number; output: boolean };
export type Edge = EdgeSpec & {
  dashed?: boolean;
  directed?: boolean;
  inhibitor?: boolean;
  trace?: boolean;
  sourcePin?: Pin;
  targetPin?: Pin;
  both?: boolean;
  extra?: boolean;
  cut?: boolean;
  role?: Role;
};
export type Model = { nodes: Node[]; edges: Edge[] };

export function ref(id: string) {
  return /^[\w.:-]{1,96}$/.test(id) ? id : 'ref.' + sha256Hex(id).slice(0, 24);
}

// Longest-path ranks in source order. For a cycle, release one vertex and
// route edges to already placed vertices around the outside of the ranks.
function ranks({ nodes, edges }: Model) {
  const degree = new Map(nodes.map((n) => [n.id, 0]));
  geometry(degree.size === nodes.length, 'Duplicate node');
  const out = new Map(nodes.map((n) => [n.id, [] as string[]]));
  const rank = new Map(nodes.map((n) => [n.id, 0]));
  for (const e of edges) {
    geometry(degree.has(e.from) && degree.has(e.to), 'Unknown endpoint');
    if (e.extra || e.from === e.to) continue;
    degree.set(e.to, degree.get(e.to)! + 1);
    out.get(e.from)!.push(e.to);
  }
  const queue = nodes.filter((n) => !degree.get(n.id)).map((n) => n.id);
  for (let i = 0; i < nodes.length; i++) {
    if (i === queue.length) {
      let next = '',
        min = Infinity;
      for (const [id, d] of degree)
        if (d < min) {
          min = d;
          next = id;
        }
      queue.push(next);
    }
    const u = queue[i];
    degree.delete(u);
    for (const v of out.get(u)!) {
      if (!degree.has(v)) continue;
      rank.set(v, Math.max(rank.get(v)!, rank.get(u)! + 1));
      degree.set(v, degree.get(v)! - 1);
      if (!degree.get(v)) queue.push(v);
    }
  }
  return rank;
}

type Track = {
  start: number;
  end: number;
  span: number;
  before: number;
  after: number;
  gap: number;
  labeled: boolean;
};
type Slot = { node: Node; row: Track; across: number; incoming: Link[]; outgoing: Link[] };
type Link = {
  edge: Edge;
  from: Slot;
  to: Slot;
  width: number;
  mid: number;
  sourceOffset: number;
  targetOffset: number;
  side?: { leave: number; enter: number };
};

function decorationWidth(e: Edge) {
  const label = e.label ? measure(e.label) + 10 : 0;
  const symbol = e.trace ? measure('trace') + 10 : e.cut ? 22 : 0;
  return label + symbol + (label && symbol ? 14 : 0);
}

// Keep a clear central strip between ranks. Each connector gets a separate
// straight segment through it, wide enough for its own label and symbols.
function spread(links: Link[], horizontal: boolean) {
  links.sort((a, b) => a.mid - b.mid);
  let last = -Infinity,
    shift = 0;
  for (const link of links) {
    const half = (horizontal ? 34 : link.width) / 2;
    const move = Math.max(0, last + half - link.mid);
    link.mid += move;
    shift = Math.max(shift, move);
    last = link.mid + half + (horizontal ? 10 : 26);
  }
  for (const link of links) link.mid -= shift / 2;
}

function fan(slot: Slot, links: Link[], key: 'sourceOffset' | 'targetOffset') {
  if (links.length < 2) return;
  const { node } = slot;
  const span = node.anchor ? node.anchor.y * 2 : node.w;
  const step = Math.min(24, (span - 24) / (links.length - 1));
  links.sort((a, b) => Number(!!a.side) - Number(!!b.side) || a.mid - b.mid);
  links.forEach((link, i) => {
    link[key] = (i - (links.length - 1) / 2) * step;
  });
}

function decorate(plan: Plan, link: Link, [x, y]: Pt, hit: Pick) {
  const { edge: e, width } = link;
  if (e.label) plan.pill(run(e.label, x + (width - measure(e.label) - 10) / 2, y + 5), e.role, hit);
  if (e.trace) plan.pill(run('trace', x - (width - measure('trace') - 10) / 2, y + 5), 'return', hit);
  if (e.cut) {
    const u = x - width / 2 + 11;
    const paths = [-4, 4].map((dx) =>
      poly([
        [u + dx - 4, y + 8],
        [u + dx + 4, y - 8],
      ]),
    );
    plan.add(
      'vectorIcon',
      'annotations',
      box(u - 10, y - 10, 20, 20),
      { name: 'cut', paths, mode: 'stroke' },
      'muted',
      hit,
    );
  }
}

function connect(
  plan: Plan,
  link: Link,
  path: Seg[],
  at: Pt,
  end: Pt,
  horizontal: boolean,
  index: number,
  tab: number,
) {
  const e = link.edge;
  const hit = edgePick(ref(e.id ?? 'e.' + index), e.label || e.from + ' to ' + e.to, tab);
  const terminal = e.inhibitor || e.directed === false ? 'none' : 'arrow';
  plan.connector(
    path,
    hit,
    {
      line: e.dashed ? 'dashed' : e.role === 'accent' ? 'heavy' : 'solid',
      start: e.both ? 'arrow' : 'none',
      end: terminal,
    },
    e.inhibitor ? 'primary' : (e.role ?? 'secondary'),
  );
  if (e.inhibitor) {
    const [u, v] = end;
    const x = u - (horizontal ? 6 : 0),
      y = v - (horizontal ? 0 : 6);
    plan.add(
      'nodeFrame',
      'surfaces',
      box(x - 8, y - 8, 16, 16),
      { outline: 'ellipse', rings: 1 },
      'primary',
      hit,
    );
  }
  decorate(plan, link, at, hit);
}

// Work along and across the flow, transposing coordinates only at the paint boundary.
export function layered(model: Model, title: string, horizontal = false) {
  const { nodes, edges } = model;
  budget(nodes.length <= 4096 && edges.length <= 8190);
  const rank = ranks(model),
    plan = new Plan();
  const rows: Track[] = [],
    slots = new Map<string, Slot>();
  const along = (n: Node) => (horizontal ? n.w : n.h);
  const across = (n: Node) => (horizontal ? n.h : n.w);
  const point = (a: number, b: number) => (horizontal ? pt(a, b) : pt(b, a));
  for (const node of nodes) {
    const k = rank.get(node.id)!;
    const row = (rows[k] ??= { start: 0, end: 0, span: 0, before: 0, after: 0, gap: 104, labeled: false });
    if (row.span) row.span += 72;
    slots.set(node.id, { node, row, across: row.span + across(node) / 2, incoming: [], outgoing: [] });
    row.span += across(node);
    row.end = Math.max(row.end, along(node));
  }
  for (const s of slots.values()) s.across -= s.row.span / 2;
  const cross = (s: Slot, p?: Pin) =>
    s.across + ((p ?? s.node.anchor)?.y ?? across(s.node) / 2) - across(s.node) / 2;
  const direct = rows.map(() => [] as Link[]);
  const links = edges.map((edge): Link => {
    const from = slots.get(edge.from)!,
      to = slots.get(edge.to)!;
    const width = decorationWidth(edge),
      k = rank.get(edge.from)!;
    const mid = (cross(from, edge.sourcePin) + cross(to, edge.targetPin)) / 2;
    const link: Link = { edge, from, to, width, mid, sourceOffset: 0, targetOffset: 0 };
    if (!edge.sourcePin) from.outgoing.push(link);
    if (!edge.targetPin) to.incoming.push(link);
    if (
      !edge.extra &&
      rank.get(edge.to) === k + 1 &&
      edge.sourcePin?.output !== false &&
      !edge.targetPin?.output
    ) {
      direct[k].push(link);
      if (width) from.row.labeled = true;
      if (horizontal) from.row.gap = Math.max(from.row.gap, width + 96);
    } else {
      // Reserve the outside lanes before measuring ranks. Back edges never affect the rank order.
      const leave = edge.sourcePin?.output === false ? -(from.row.before += 26) : (from.row.after += 26);
      const enter = edge.targetPin?.output ? (to.row.after += 26) : -(to.row.before += 26);
      link.side = { leave, enter };
      if (horizontal && width) {
        if (from.row === to.row) from.row.end = Math.max(from.row.end, width + 12);
        else {
          const earlier = rows[Math.min(k, rank.get(edge.to)!)];
          earlier.gap = Math.max(earlier.gap, width + 64);
        }
      }
    }
    return link;
  });
  for (const s of slots.values()) {
    fan(s, s.incoming, 'targetOffset');
    fan(s, s.outgoing, 'sourceOffset');
  }
  let radius = Math.max(0, ...rows.map((r) => r.span / 2));
  for (const group of direct) {
    for (const link of group) link.mid += (link.sourceOffset + link.targetOffset) / 2;
    spread(group, horizontal);
    for (const link of group)
      radius = Math.max(radius, Math.abs(link.mid) + (horizontal ? 18 : link.width / 2));
  }
  const axis = radius + 32;
  let pos = horizontal ? 36 : 64;
  for (const row of rows) {
    row.start = pos + row.before;
    row.end += row.start;
    pos = row.end + row.after + row.gap;
  }
  const start = ({ row, node }: Slot) => (horizontal ? (row.start + row.end - node.w) / 2 : row.start);
  nodes.forEach((node, i) => {
    const s = slots.get(node.id)!;
    const [x, y] = point(start(s), axis + s.across - across(node) / 2);
    node.paint(plan, box(x, y, node.w, node.h), nodePick(ref(node.sourceId ?? node.id), node.label, i));
  });
  function port(s: Slot, source: boolean, offset: number, pin?: Pin) {
    const { node } = s;
    const sign = (pin?.output ?? source) ? 1 : -1;
    const ratio = (Math.abs(offset) * 2) / (node.anchor?.width ?? across(node));
    const scale =
      node.outline === 'ellipse' ? Math.sqrt(1 - ratio * ratio) : node.outline === 'diamond' ? 1 - ratio : 1;
    const a = start(s) + along(node) / 2 + (sign * scale * (node.anchor?.width ?? along(node))) / 2;
    return { a, b: axis + cross(s, pin) + offset };
  }
  let outside = axis + radius + 24;
  links.forEach((link, i) => {
    const { from, to, edge, side, width } = link;
    const s = port(from, true, link.sourceOffset, edge.sourcePin),
      t = port(to, false, link.targetOffset, edge.targetPin);
    const end = point(t.a, t.b);
    const path: Seg[] = [['M', ...point(s.a, s.b)]];
    // A severed arc passes through the cut mark, with any caption beside it.
    const offset = edge.cut ? width / 2 - 11 : 0;
    let at: Pt;
    if (side) {
      const lane = (r: Track, d: number) => (d > 0 ? r.end : r.start) + d;
      const a = lane(from.row, side.leave),
        b = lane(to.row, side.enter);
      const half = horizontal ? 16 : width / 2;
      const labelCenter = outside + half + 18,
        u = labelCenter - offset;
      outside = labelCenter + half + 14;
      const da = Math.sign(side.leave) * 12,
        db = Math.sign(side.enter) * 12;
      const bend = Math.sign(b - a) * 12;
      path.push(
        ['L', ...point(a - da, s.b)],
        ['Q', ...point(a, s.b), ...point(a, s.b + 12)],
        ['L', ...point(a, u - 12)],
        ['Q', ...point(a, u), ...point(a + bend, u)],
        ['L', ...point(b - bend, u)],
        ['Q', ...point(b, u), ...point(b, u - 12)],
        ['L', ...point(b, t.b + 12)],
        ['Q', ...point(b, t.b), ...point(b - db, t.b)],
        ['L', ...end],
      );
      // Other outside lanes turn beside the ranks. Anchor the pill in the
      // clear strip between ranks, or beside the card for a self loop.
      const earlier = from.row.start < to.row.start ? from.row : to.row;
      at = point(
        from.row === to.row
          ? (from.row.start + from.row.end) / 2
          : earlier.end + earlier.after + earlier.gap / 2,
        labelCenter,
      );
    } else {
      const a = from.row.end + from.row.after,
        b = to.row.start - to.row.before;
      const mid = (a + b) / 2,
        v = axis + link.mid - offset;
      const half = horizontal ? (from.row.gap - 80) / 2 : 22;
      const l = mid - half,
        r = mid + half;
      if (s.a < a) path.push(['L', ...point(a, s.b)]);
      if (!from.row.labeled && Math.abs(v - (s.b + t.b) / 2) < 1) {
        path.push(['C', ...point(mid, s.b), ...point(mid, t.b), ...point(b, t.b)]);
      } else {
        path.push(
          ['C', ...point((a + l) / 2, s.b), ...point((a + l) / 2, v), ...point(l, v)],
          ['L', ...point(r, v)],
          ['C', ...point((r + b) / 2, v), ...point((r + b) / 2, t.b), ...point(b, t.b)],
        );
      }
      if (t.a > b) path.push(['L', ...end]);
      at = point(mid, v + offset);
    }
    connect(plan, link, path, at, end, horizontal, i, nodes.length + i);
  });
  if (!nodes.length) plan.glyph(run('Empty ' + title, 30, 40, 'body', 'start'));
  return plan.finish(title, horizontal ? 0 : axis * 2, horizontal ? axis * 2 : 0);
}
