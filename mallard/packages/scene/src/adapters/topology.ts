import {
  isMathKind,
  toLeviBipartite,
  sha256Hex,
  type MallardDocumentIR,
  type GenericNodeLinkIR,
  type EdgeSpec,
  type TreeNode,
  type BehaviorNode,
  type SearchNode,
  type WiringBox,
} from '@mallard/core';
import { Plan, center, route, nodePick, edgePick } from '../core/plan.ts';
import { geometry, budget, measure, run, box, poly, pt, SceneFault } from '../core/metrics.ts';
import type { Box, PrimitiveMap, Role } from '../core/types.ts';
import { compileMatrixScene } from './matrix.ts';

type Node = {
  id: string;
  label: string;
  outline?: PrimitiveMap['nodeFrame']['outline'];
  role?: Role;
  ports?: string[];
  metrics?: [string, string][];
  fraction?: number;
};
type Edge = EdgeSpec & { dashed?: boolean; directed?: boolean; inhibitor?: boolean };
type Model = { nodes: Node[]; edges: Edge[] };
function ref(id: string) {
  return /^[\w.:-]{1,96}$/.test(id) ? id : 'ref.' + sha256Hex(id).slice(0, 24);
}
function trees(
  root: TreeNode | BehaviorNode | SearchNode | (TreeNode | BehaviorNode | SearchNode)[],
  collapse = false,
) {
  const nodes: Node[] = [],
    edges: Edge[] = [],
    seen = new Set<object>();
  type Branch = TreeNode | BehaviorNode | SearchNode;
  const stack = (Array.isArray(root) ? root : [root]).map((n) => ({ n, parent: '' })).reverse();
  while (stack.length) {
    const { n, parent } = stack.pop()!;
    geometry(!seen.has(n), 'Duplicate tree branch');
    seen.add(n);
    budget(seen.size <= 4096);
    const flags: string[] = [],
      metrics: [string, string][] = [];
    const human = 'kind' in n && n.kind === 'humanGate';
    const pruned = collapse && 'status' in n && n.status === 'pruned';
    if (human) flags.push('[HUMAN]');
    if ('kind' in n) flags.push(n.kind);
    if ('pv' in n && n.pv) flags.push('[PV]');
    if (pruned) flags.push('[PRUNED +' + (n.children?.length ?? 0) + ']');
    else if ('status' in n && n.status) flags.push(n.status);
    if (n.attrs?.verified !== undefined) flags.push(n.attrs.verified ? '✓' : '×');
    if (n.attrs?.collapsed) flags.push('[+]');
    if ('N' in n && n.N !== undefined) metrics.push(['N', String(n.N)]);
    if ('V' in n && n.V !== undefined) metrics.push(['V', String(n.V)]);
    const fraction = 'P' in n && typeof n.P === 'number' && n.P >= 0 && n.P <= 1 ? n.P : undefined;
    nodes.push({
      id: n.id,
      label: [n.label === '' ? 'ε' : (n.label ?? n.id), ...flags].join(' '),
      role: human ? 'warning' : 'primary',
      metrics,
      fraction,
    });
    if (parent) edges.push({ from: parent, to: n.id });
    if (!pruned && !n.attrs?.collapsed)
      for (const child of [...(n.children ?? [])].reverse() as Branch[]) stack.push({ n: child, parent: n.id });
  }
  return { nodes, edges };
}
function portLabels(n: WiringBox) {
  return [
    ...(n.inputs ?? []).map((p) => '← ' + p.name + ' ' + p.type),
    ...(n.outputs ?? []).map((p) => '→ ' + p.name + ' ' + p.type),
  ];
}
function model(ir: MallardDocumentIR): Model {
  if (isMathKind(ir.type)) throw new SceneFault('E_SCENE_GEOMETRY', 'Math IR requires a math compiler');
  if ('root' in ir && typeof ir.root === 'object') {
    const m = trees(ir.root, 'collapsePruned' in ir && !!ir.collapsePruned);
    if ('extraEdges' in ir)
      for (const e of ir.extraEdges ?? []) {
        if ([e.from, e.to].every((k) => m.nodes.some((n) => n.id === k))) m.edges.push({ ...e, dashed: true });
      }
    return m;
  }
  if ('places' in ir)
    return {
      nodes: [
        ...ir.places.map((n) => ({
          id: n.id,
          label: (n.label ?? n.id) + ' · ' + (n.tokens ?? 0),
          outline: 'ellipse' as const,
        })),
        ...ir.transitions.map((n) => ({
          id: n.id,
          label: (n.label ?? n.id) + (n.gate === 'human' ? ' [HUMAN]' : ''),
        })),
      ],
      edges: ir.arcs.map((e) => ({
        ...e,
        label: [e.weight, e.inhibitor ? 'mallard-inhibitor' : ''].filter(Boolean).join(' '),
      })),
    };
  if ('boxes' in ir && ir.type === 'wiringDiagram')
    return {
      nodes: ir.boxes.map((n) => ({ id: n.id, label: n.label ?? n.id, ports: portLabels(n) })),
      edges: ir.wires.map((e) => ({
        ...e,
        from: e.from.split('.')[0],
        to: e.to.split('.')[0],
        dashed: e.trace,
        label: (e.trace ? '[TRACE] ' : '') + (e.label ?? ''),
      })),
    };
  if ('vertices' in ir) return model(toLeviBipartite(ir));
  if (ir.type === 'opaque')
    throw new SceneFault('E_SVG_UNSUPPORTED', 'Opaque diagram requires an upstream layout service');
  const g: GenericNodeLinkIR = ir;
  geometry(Array.isArray(g.nodes) && Array.isArray(g.edges), 'Missing graph layout service');
  const nodes: Node[] = g.nodes.map((n) => {
    if (typeof n === 'string') return { id: n, label: n };
    const shape = 'shape' in n ? n.shape : undefined;
    const action = 'interventions' in ir && ir.interventions?.find((m) => m.variable === n.id);
    return {
      id: n.id,
      label:
        (n.label ?? n.id) +
        (action ? ' · do(' + String(action.value) + ')' : '') +
        (n.attrs?.latent ? ' [latent]' : ''),
      outline: shape === 'diamond' ? 'diamond' : shape === 'circle' || n.attrs?.latent ? 'ellipse' : 'rect',
    };
  });
  const edges: Edge[] = g.edges.map((e) => {
    const from = e.from ?? e.source,
      to = e.to ?? e.target;
    geometry(from && to, 'Missing endpoint');
    for (const id of [from, to]) if (!nodes.some((n) => n.id === id)) nodes.push({ id, label: id });
    return {
      ...e,
      from,
      to,
      dashed: !!e.attrs?.confounder || e.attrs?.stroke === 'dotted',
      directed: g.directed !== false && (!('mode' in ir) || (ir.mode !== 'hasse' && ir.mode !== 'lattice')),
    };
  });
  return { nodes, edges };
}
function sequence({ nodes, edges }: Model) {
  const plan = new Plan(),
    xs = new Map<string, number>();
  const w = Math.max(
    120,
    ...nodes.map((n) => measure(n.label) + 48),
    ...edges.map((e) => measure(e.label ?? '') + 56),
  );
  nodes.forEach((n, i) => {
    const x = 40 + i * (w + 56) + w / 2;
    xs.set(n.id, x);
    plan.frame(box(x - w / 2, 32, w, 64), n.label, nodePick(ref(n.id), n.label, i));
    plan.connector(
      poly([
        [x, 96],
        [x, 168 + edges.length * 72],
      ]),
      undefined,
      { line: 'dashed', end: 'none' },
      'muted',
    );
  });
  edges.forEach((e, i) => {
    const a = xs.get(e.from)!,
      b = xs.get(e.to)!,
      y = 158 + 72 * i;
    const hit = edgePick(ref(e.id ?? 'e.' + i), e.label || e.from + ' → ' + e.to, i);
    const path =
      a === b
        ? poly([
            [a, y],
            [a + 60, y],
            [a + 60, y + 24],
            [a, y + 24],
          ])
        : poly([
            [a, y],
            [b, y],
          ]);
    plan.connector(path, hit, { line: String(e.attrs?.arrow).startsWith('--') ? 'dashed' : 'solid' });
    if (e.label) plan.pill(run(e.label, (a + b) / 2, y - 16), 'primary', hit);
  });
  return plan.finish('Sequence');
}
export function compileTopologyScene(ir: MallardDocumentIR) {
  if ('values' in ir && ir.type === 'matrix') return compileMatrixScene(ir);
  const m = model(ir),
    { nodes, edges } = m;
  budget(nodes.length <= 4096 && edges.length <= 8190);
  if (ir.type === 'sequence') return sequence(m);
  const plan = new Plan(),
    boxes = new Map<string, Box>();
  const degree = new Map(nodes.map((n) => [n.id, 0])),
    rank = new Map<string, number>();
  for (const e of edges) degree.set(e.to, (degree.get(e.to) ?? 0) + 1);
  const queue = nodes.filter((n) => !degree.get(n.id)).map((n) => n.id);
  for (let i = 0; i < queue.length; i++) {
    const u = queue[i];
    for (const e of edges)
      if (e.from === u) {
        rank.set(e.to, Math.max(rank.get(e.to) ?? 0, (rank.get(u) ?? 0) + 1));
        degree.set(e.to, degree.get(e.to)! - 1);
        if (!degree.get(e.to)) queue.push(e.to);
      }
  }
  const rows = new Map<number, Node[]>();
  for (const n of nodes) {
    const k = rank.get(n.id) ?? 0;
    rows.set(k, [...(rows.get(k) ?? []), n]);
  }
  const dim = nodes.map((n) => {
    const w = Math.max(
      measure(n.label) * (n.outline === 'diamond' ? 2 : 1) + 64,
      120,
      ...(n.ports?.map((p) => measure(p, 'mono') + 60) ?? []),
      ...(n.metrics?.map(([k, v]) => measure(k) + measure(v) + 54) ?? []),
    );
    return {
      w,
      h: 68 + 30 * ((n.ports?.length ?? 0) + (n.metrics?.length ?? 0)) + (n.fraction !== undefined ? 20 : 0),
    };
  });
  const pitch = Math.max(80, ...dim.map((d) => d.h)) + 100;
  for (const [row, items] of rows) {
    let x = 80;
    for (const n of items) {
      const i = nodes.indexOf(n),
        { w, h } = dim[i],
        y = 84 + pitch * row;
      geometry(!boxes.has(n.id), 'Duplicate node');
      const b = box(x, y, w, h),
        hit = nodePick(ref(n.id), n.label, i);
      boxes.set(n.id, b);
      plan.add(
        'nodeFrame',
        'surfaces',
        b,
        { outline: n.outline ?? 'rect', rings: 1, heading: run(n.label, x + w / 2, y + 38) },
        n.role,
        hit,
      );
      if (n.ports?.length) {
        const pins = n.ports.map((p, i) => ({
          at: pt(x + 10, y + 64 + i * 30),
          name: run(p, x + 24, y + 70 + i * 30, 'mono', 'start'),
        }));
        plan.add('portRow', 'content', b, { side: 'both', pins });
      }
      if (n.metrics?.length) {
        const items = n.metrics.map(([k, v], j) => ({
          box: box(x + 8, y + 50 + j * 30, w - 16, 28),
          key: run(k, x + 16, y + 68 + j * 30, 'mono', 'start'),
          value: run(v, x + w - 16, y + 68 + j * 30, 'mono', 'end'),
        }));
        plan.add('metricGrid', 'content', b, { cols: 1, items });
      }
      if (n.fraction !== undefined)
        plan.add('valueMeter', 'content', box(x + 10, y + h - 22, w - 20, 12), {
          axis: 'x',
          min: 0,
          max: 1,
          value: n.fraction,
        });
      x += w + 112;
    }
  }
  edges.forEach((e, i) => {
    const a = boxes.get(e.from),
      b = boxes.get(e.to);
    geometry(a && b, 'Unknown endpoint');
    const [x, y] = center(a),
      hit = edgePick(ref(e.id ?? 'e.' + i), e.label || e.from + ' → ' + e.to, nodes.length + i);
    const loop = a === b;
    const curve = loop ? undefined : route(a, b, a[1] === b[1] ? 32 : 0);
    const end = x + a[2] / 2;
    plan.connector(
      curve?.path ?? [
        ['M', end, y - 10],
        ['C', end + 70, y - 60, end + 70, y + 60, end, y + 10],
      ],
      hit,
      { line: e.dashed ? 'dashed' : 'solid', end: e.directed === false || e.inhibitor ? 'none' : 'arrow' },
      e.dashed ? 'return' : 'secondary',
    );
    if (e.inhibitor) {
      const last = curve!.path.at(-1)!,
        u = Number(last.at(-2)),
        v = Number(last.at(-1));
      plan.add('nodeFrame', 'surfaces', box(u - 6, v - 6, 12, 12), { outline: 'ellipse', rings: 1 });
    }
    if (e.label) {
      const [u, v] = curve?.at(0.5) ?? [end + 60, y];
      plan.pill(run(e.label, Math.max(u, measure(e.label) / 2 + 16), v + 5), 'secondary', hit);
    }
  });
  if (!nodes.length) plan.glyph(run('Empty ' + ir.type, 30, 40, 'body', 'start'));
  return plan.finish(ir.type);
}
