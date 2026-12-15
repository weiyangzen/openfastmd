import type { HypergraphIR } from '@mallard/core';
import { box, budget, geometry, measure, pathBox, poly, pt, run } from '../core/metrics.ts';
import { Plan, edgePick, nodePick } from '../core/plan.ts';
import type { Box, Pt, Seg } from '../core/types.ts';
import { ref } from './topology_layout.ts';

// Round the turns of an orthogonal polygon, including the inside turns between groups.
function rounded(points: Pt[]) {
  const path: Seg[] = [];
  const near = ([x, y]: Pt, [u, v]: Pt) => {
    const f = Math.min(0.5, 20 / Math.hypot(u - x, v - y));
    return pt(x + f * (u - x), y + f * (v - y));
  };
  points.forEach((p, i) => {
    path.push(
      [i ? 'L' : 'M', ...near(p, points.at(i - 1)!)],
      ['Q', ...p, ...near(p, points[(i + 1) % points.length])],
    );
  });
  path.push(['Z']);
  return path;
}

export function hypergraphScene(ir: HypergraphIR) {
  budget(ir.vertices.length <= 4096 && ir.edges.length <= 4095);
  const plan = new Plan();
  const vertices = new Map(
    ir.vertices.map((v) => (typeof v === 'string' ? [v, v] : [v.id, v.label || v.id])),
  );
  geometry(vertices.size === ir.vertices.length, 'Duplicate vertex');
  const order = new Set<string>();
  let incidences = 0;
  const groups = ir.edges.map((e, i) => {
    const members = new Set([...(e.members ?? []), ...(e.tail ?? []), ...(e.head ?? [])]);
    budget((incidences += members.size) <= 65536);
    geometry(members.size, 'Empty hyperedge');
    for (const id of members) {
      geometry(vertices.has(id), 'Unknown vertex');
      order.add(id);
    }
    const label = e.label || e.id;
    return { e, i, members, label, width: measure(label) + 36, side: i % 2 ? 1 : -1 };
  });
  for (const id of vertices.keys()) order.add(id);
  const widths = [...order].map((id) => Math.max(88, measure(vertices.get(id)!) + 36));
  const gap = 84;
  const span = widths.reduce((a, w) => a + w + gap, -gap);
  const width = Math.max(
    span + 104,
    ...[-1, 1].map((side) => groups.reduce((a, g) => a + (g.side === side ? g.width : 0), 48)),
  );
  const y = 162;
  let x = (width - span) / 2;
  const frames = new Map<string, Box>();
  [...order].forEach((id, i) => {
    const label = vertices.get(id)!,
      w = widths[i],
      b = box(x, y - 25, w, 50);
    frames.set(id, b);
    plan.add(
      'nodeFrame',
      'surfaces',
      b,
      { outline: 'rect', rings: 1, heading: run(label, x + w / 2, y + 5) },
      'primary',
      nodePick(ref(id), label, i),
    );
    x += w + gap;
  });
  // Join disjoint runs of members by a band above or below the unselected vertices.
  const tabs = groups
    .sort((a, b) => b.members.size - a.members.size)
    .map((g, index) => {
      const { e, i, members, label, side } = g;
      const inset = 16 + Math.round((18 * (groups.length - 1 - index)) / Math.max(1, groups.length - 1));
      const runs: [number, number][] = [];
      for (const [id, [left, , w]] of frames) {
        if (!members.has(id)) continue;
        const last = runs.at(-1);
        if (last && left - last[1] <= gap) last[1] = left + w + inset;
        else runs.push([left - inset, left + w + inset]);
      }
      const outer = y + side * (25 + inset + (runs.length > 1 ? 36 : 0));
      const inner = y - side * (25 + inset);
      const bridge = y + side * (33 + inset);
      const l = runs[0][0],
        r = runs.at(-1)![1];
      const points: Pt[] = [
        [l, outer],
        [r, outer],
      ];
      for (let j = runs.length - 1; j >= 0; j--) {
        const [a, b] = runs[j];
        points.push([b, inner], [a, inner]);
        if (j) points.push([a, bridge], [runs[j - 1][1], bridge]);
      }
      const path = rounded(points);
      const hit = edgePick(ref(e.id), label, vertices.size + i);
      const role = i % 2 ? ('secondary' as const) : ('accent' as const);
      plan.add(
        'contourHull',
        'regions',
        pathBox(path, 2),
        { path, fill: i % 2 ? 'hatch' : 'tint' },
        role,
        hit,
      );
      return { ...g, role, hit, at: (l + r) / 2, outer, l, r };
    });
  for (const side of [-1, 1]) {
    const row = tabs.filter((t) => t.side === side).sort((a, b) => a.at - b.at);
    let left = 24,
      remaining = row.reduce((sum, t) => sum + t.width, 0);
    for (const t of row) {
      const start = Math.min(width - 24 - remaining, Math.max(left, t.at - t.width / 2));
      const mid = start + t.width / 2,
        top = y + side * 126;
      plan.pill(
        run(t.label, mid, top + 5),
        t.role,
        t.hit,
        poly([
          [Math.max(t.l + 20, Math.min(t.r - 20, mid)), t.outer],
          [mid, top],
        ]),
      );
      left = start + t.width;
      remaining -= t.width;
    }
  }
  if (!vertices.size) plan.glyph(run('Empty hypergraph', 30, 40, 'body', 'start'));
  return plan.finish(ir.type, width);
}
