import {
  isMathKind,
  type MallardDocumentIR,
  type GenericNodeLinkIR,
  type NodeSpec,
  type TreeNode,
  type BehaviorNode,
  type SearchNode,
  type WiringBox,
  type WiringWire,
  type PetriNetIR,
} from '@mallard/core';
import { Plan, center, nodePick, edgePick } from '../core/plan.ts';
import { geometry, budget, measure, run, box, poly, pt, SceneFault } from '../core/metrics.ts';
import type { Path, PrimitiveMap, Role } from '../core/types.ts';
import { compileMatrixScene } from './matrix.ts';
import { layered, ref, type Node, type Edge, type Model } from './topology_layout.ts';
import { hypergraphScene } from './hypergraph.ts';

type Badge = { label: string; role: Role; mark: PrimitiveMap['statusBadge']['mark'] };
function badgeWidth(b: Badge) {
  return measure(b.label, 'mono') + (b.mark === 'none' ? 22 : 40);
}
function badge(plan: Plan, b: Badge, x: number, y: number) {
  const w = badgeWidth(b);
  const label = run(b.label, x + (b.mark === 'none' ? 0 : 9), y + 5, 'mono');
  plan.add('statusBadge', 'content', box(x - w / 2, y - 15, w, 30), { label, mark: b.mark }, b.role);
}

function pip(x: number, y: number): Path {
  // Cubic quadrants of a five-unit circle.
  return [
    ['M', x, y - 5],
    ['C', x + 2.75, y - 5, x + 5, y - 2.75, x + 5, y],
    ['C', x + 5, y + 2.75, x + 2.75, y + 5, x, y + 5],
    ['C', x - 2.75, y + 5, x - 5, y + 2.75, x - 5, y],
    ['C', x - 5, y - 2.75, x - 2.75, y - 5, x, y - 5],
    ['Z'],
  ];
}

function petri(ir: PetriNetIR): Model {
  const nodes: Node[] = [];
  const incoming = new Map<string, number>();
  for (const { to } of ir.arcs) incoming.set(to, (incoming.get(to) ?? 0) + 1);
  // Leave at least one terminal diameter between incoming arcs.
  const extent = (id: string) => Math.max(76, 24 + ((incoming.get(id) ?? 0) - 1) * 20);
  for (const p of ir.places) {
    const label = p.label || p.id,
      count = p.tokens ?? 0;
    const number: Badge = { label: String(count), role: 'primary', mark: 'none' };
    const diameter = Math.max(extent(p.id), badgeWidth(number) + 24);
    nodes.push({
      id: p.id,
      label,
      w: Math.max(diameter, measure(label) + 16),
      h: diameter + 34,
      anchor: { width: diameter, y: diameter / 2 },
      outline: 'ellipse',
      paint(plan, b, hit) {
        const [x] = center(b),
          y = b[1] + diameter / 2;
        plan.add(
          'nodeFrame',
          'surfaces',
          box(x - diameter / 2, b[1], diameter, diameter),
          { outline: 'ellipse', rings: 1 },
          'primary',
          hit,
        );
        plan.glyph(run(label, x, b[1] + diameter + 23));
        if (count > 5 || !Number.isInteger(count)) badge(plan, number, x, y);
        else {
          const dot = (dx: number, dy: number) => {
            plan.add('vectorIcon', 'content', box(x + dx - 5, y + dy - 5, 10, 10), {
              name: 'token',
              mode: 'fill',
              paths: [pip(x + dx, y + dy)],
            });
          };
          if (count % 2) dot(0, 0);
          if (count >= 2) {
            dot(-11, -11);
            dot(11, 11);
          }
          if (count >= 4) {
            dot(-11, 11);
            dot(11, -11);
          }
        }
      },
    });
  }
  for (const t of ir.transitions) {
    const label = t.label || t.id,
      human = t.gate === 'human';
    const gate: Badge = { label: 'Human', role: 'warning', mark: 'bang' };
    const height = extent(t.id);
    nodes.push({
      id: t.id,
      label,
      w: Math.max(48, measure(label) + 16, human ? badgeWidth(gate) : 0),
      h: height + (human ? 70 : 34),
      anchor: { width: 14, y: height / 2 },
      paint(plan, b, hit) {
        const [x] = center(b),
          y = b[1];
        const bar = poly(
          [
            [x - 7, y],
            [x + 7, y],
            [x + 7, y + height],
            [x - 7, y + height],
          ],
          true,
        );
        plan.add(
          'vectorIcon',
          'content',
          box(x - 7, y, 14, height),
          { name: 'transitionBar', mode: 'fill', paths: [bar] },
          'primary',
          hit,
        );
        plan.glyph(run(label, x, y + height + 23));
        if (human) badge(plan, gate, x, y + height + 52);
      },
    });
  }
  return {
    nodes,
    edges: ir.arcs.map((e) => ({
      ...e,
      label: e.weight !== undefined && e.weight !== 1 ? String(e.weight) : undefined,
    })),
  };
}

function statusBadge(status: string): Badge {
  switch (status) {
    case 'success':
    case 'verified':
      return { label: status, role: 'success', mark: 'check' };
    case 'failure':
    case 'refuted':
      return { label: status, role: 'danger', mark: 'cross' };
    case 'active':
    case 'running':
      return { label: status, role: 'accent', mark: 'dot' };
    case 'blocked_human':
      return { label: 'Human approval', role: 'warning', mark: 'bang' };
    default:
      return { label: status, role: 'muted', mark: 'none' };
  }
}

type Branch = TreeNode | BehaviorNode | SearchNode;
function branch(n: Branch, hidden: boolean): Node {
  const label = n.label === '' ? 'ε' : (n.label ?? n.id);
  const badges: Badge[] = [];
  const kind = 'kind' in n ? n.kind : undefined;
  const status = 'status' in n ? n.status : undefined;
  const pv = 'pv' in n && n.pv;
  if (pv) badges.push({ label: 'PV', role: 'accent', mark: 'check' });
  if (status) badges.push(statusBadge(status));
  if (n.attrs?.verified !== undefined && !['verified', 'refuted'].includes(status ?? ''))
    badges.push(statusBadge(n.attrs.verified ? 'verified' : 'refuted'));
  if (hidden && n.children?.length)
    badges.push({ label: n.children.length + ' hidden', role: 'muted', mark: 'none' });
  const metrics: [string, string][] = [];
  if ('N' in n && n.N !== undefined) metrics.push(['N', String(n.N)]);
  if ('V' in n && n.V !== undefined) metrics.push(['V', String(n.V)]);
  const prior = 'P' in n && typeof n.P === 'number' && n.P >= 0 && n.P <= 1 ? n.P : undefined;
  const rowWidth = badges.reduce((sum, b) => sum + badgeWidth(b) + 8, -8);
  const cell = Math.max(74, ...metrics.map(([, v]) => measure(v, 'mono') + 42));
  const w =
    32 +
    Math.max(
      112,
      measure(label),
      kind ? measure(kind, 'mono') : 0,
      rowWidth,
      metrics.length * (cell + 8) - 8,
    );
  const heading = kind ? 52 : 32;
  const h =
    heading + 24 + (badges.length ? 40 : 0) + (metrics.length ? 40 : 0) + (prior === undefined ? 0 : 32);
  return {
    id: n.id,
    label,
    w,
    h,
    paint(plan, b, hit) {
      const [x, y] = b,
        mid = x + w / 2;
      const role =
        kind === 'humanGate' ? 'warning' : pv ? 'accent' : status === 'pruned' ? 'muted' : 'primary';
      plan.add(
        'nodeFrame',
        'surfaces',
        b,
        { outline: 'rect', rings: 1, heading: run(label, mid, y + heading) },
        role,
        hit,
      );
      if (kind) plan.glyph(run(kind, mid, y + 24, 'mono'), 'secondary');
      let top = y + heading + 14,
        left = mid - rowWidth / 2;
      for (const chip of badges) {
        badge(plan, chip, left + badgeWidth(chip) / 2, top + 15);
        left += badgeWidth(chip) + 8;
      }
      if (badges.length) top += 40;
      if (metrics.length) {
        const width = (w - 32 + 8) / metrics.length - 8;
        const items = metrics.map(([k, v], i) => {
          const l = x + 16 + (width + 8) * i;
          return {
            box: box(l, top, width, 30),
            key: run(k, l + 10, top + 20, 'mono', 'start'),
            value: run(v, l + width - 10, top + 20, 'mono', 'end'),
          };
        });
        plan.add('metricGrid', 'content', box(x + 16, top, w - 32, 30), { cols: metrics.length, items });
        top += 40;
      }
      if (prior !== undefined) {
        plan.add(
          'valueMeter',
          'content',
          box(x + 16, top, w - 32, 22),
          { axis: 'x', min: 0, max: 1, value: prior, label: run('P', x + 24, top + 16, 'mono', 'start') },
          'accent',
        );
      }
    },
  };
}

function trees(root: Branch | Branch[], collapse = false): Model {
  const nodes: Node[] = [],
    edges: Edge[] = [],
    seen = new Set<object>();
  const stack = (Array.isArray(root) ? root : [root]).map((n) => ({ n, parent: '' })).reverse();
  while (stack.length) {
    const { n, parent } = stack.pop()!;
    geometry(!seen.has(n), 'Duplicate tree branch');
    seen.add(n);
    budget(seen.size <= 4096);
    const pruned = 'status' in n && n.status === 'pruned';
    const hidden = (collapse && pruned) || !!n.attrs?.collapsed;
    nodes.push(branch(n, hidden));
    if (parent)
      edges.push({
        from: parent,
        to: n.id,
        role: pruned ? 'muted' : 'pv' in n && n.pv ? 'accent' : 'secondary',
      });
    if (!hidden)
      for (const child of [...(n.children ?? [])].reverse()) stack.push({ n: child, parent: n.id });
  }
  return { nodes, edges };
}

function graphModel(
  ir: GenericNodeLinkIR & { interventions?: { variable: string; value: unknown }[] },
): Model {
  geometry(Array.isArray(ir.nodes) && Array.isArray(ir.edges), 'Missing graph layout service');
  const actions = new Map(ir.interventions?.map((m) => [m.variable, m.value]));
  const nodes: Node[] = [],
    ids = new Set<string>();
  function add(n: string | NodeSpec) {
    const spec = typeof n === 'string' ? { id: n } : n;
    const id = spec.id,
      label = spec.label || id,
      latent = !!spec.attrs?.latent;
    const shape = 'shape' in spec ? spec.shape : spec.attrs?.shape;
    const outline = latent || shape === 'circle' ? 'ellipse' : shape === 'diamond' ? 'diamond' : 'rect';
    const action: Badge | undefined = actions.has(id)
      ? {
          label: 'do(' + id + '=' + String(actions.get(id)) + ')',
          role: 'warning',
          mark: 'bang',
        }
      : undefined;
    const w = Math.max(
      128,
      Math.max(measure(label), action ? badgeWidth(action) : 0) *
        (outline === 'diamond' ? 2.5 : outline === 'ellipse' ? 1.4 : 1) +
        48,
    );
    const h = action ? (outline === 'rect' ? 98 : 134) : 68;
    ids.add(id);
    nodes.push({
      id,
      label,
      w,
      h,
      outline,
      paint(plan, b, hit) {
        const [x, y] = center(b);
        plan.add(
          'nodeFrame',
          'surfaces',
          b,
          { outline, rings: 1, heading: run(label, x, y + (action ? -14 : 5)) },
          latent ? 'secondary' : 'primary',
          hit,
        );
        if (action) badge(plan, action, x, y + 17);
      },
    });
  }
  ir.nodes.forEach(add);
  // A Kanban ID can occur on several independent cards. Keep the source ID for selection.
  if (ir.type === 'kanban' && !ir.edges.length && ids.size !== nodes.length) {
    nodes.forEach((node, i) => {
      node.sourceId = node.id;
      node.id = String(i);
    });
  }
  const directed =
    ir.directed !== false && (!('mode' in ir) || (ir.mode !== 'hasse' && ir.mode !== 'lattice'));
  const edges: Edge[] = ir.edges.map((e) => {
    const from = e.from ?? e.source,
      to = e.to ?? e.target;
    geometry(from && to, 'Missing endpoint');
    for (const id of [from, to]) if (!ids.has(id)) add(id);
    const cut = actions.has(to);
    const both = !!(
      e.attrs?.confounder ||
      e.attrs?.bidirectional ||
      ('bidirectional' in e && e.bidirectional)
    );
    return {
      ...e,
      from,
      to,
      directed,
      both,
      cut,
      dashed: cut || !!e.attrs?.confounder || e.attrs?.stroke === 'dotted',
      role: cut ? 'muted' : 'secondary',
    };
  });
  return { nodes, edges };
}

const pinLabel = (p: WiringBox['inputs'][number]) => p.name + ' ' + p.type;
const pinY = (i: number) => 64 + i * 44;
function moduleCard(n: WiringBox): Node {
  const label = n.label || n.id;
  const column = (pins: WiringBox['inputs']) =>
    Math.max(0, ...pins.map((p) => measure(pinLabel(p), 'mono') + 24));
  const inputs = n.inputs ?? [],
    outputs = n.outputs ?? [];
  const w = Math.max(164, measure(label) + 44, column(inputs) + column(outputs) + 32);
  const h = 54 + Math.max(inputs.length, outputs.length) * 44;
  return {
    id: n.id,
    label,
    w,
    h,
    paint(plan, b, hit) {
      const [x, y] = b;
      plan.add(
        'nodeFrame',
        'surfaces',
        b,
        { outline: 'rect', rings: 1, heading: run(label, x + w / 2, y + 29) },
        'primary',
        hit,
      );
      plan.add(
        'vectorIcon',
        'content',
        box(x + 4, y + 41, w - 8, 2),
        {
          name: 'divider',
          mode: 'stroke',
          paths: [
            poly([
              [x + 4, y + 42],
              [x + w - 4, y + 42],
            ]),
          ],
        },
        'muted',
      );
      for (const side of ['in', 'out'] as const) {
        const input = side === 'in',
          ports = input ? inputs : outputs;
        if (!ports.length) continue;
        const pins = ports.map((p, i) => ({
          at: pt(input ? x : x + w, y + pinY(i)),
          name: run(
            pinLabel(p),
            input ? x + 18 : x + w - 18,
            y + pinY(i) + 5,
            'mono',
            input ? 'start' : 'end',
          ),
        }));
        const width = column(ports);
        plan.add('portRow', 'content', box(input ? x : x + w - width, y + 44, width, h - 44), { side, pins });
      }
    },
  };
}

function wiring(boxes: WiringBox[], wires: WiringWire[]): Model {
  const modules = new Map(boxes.map((b) => [b.id, b]));
  function pin(endpoint: string, output: boolean) {
    const dot = endpoint.indexOf('.'),
      name = endpoint.slice(dot + 1);
    const id = endpoint.slice(0, dot),
      b = modules.get(id);
    geometry(b && dot > 0, 'Unknown module');
    const index = (ports: WiringBox['inputs']) => ports.findIndex((p) => p.name === name);
    const main = index(output ? b.outputs : b.inputs);
    const i = main >= 0 ? main : index(output ? b.inputs : b.outputs);
    geometry(i >= 0, 'Unknown pin');
    return { id, y: pinY(i), output: main >= 0 ? output : !output };
  }
  const edges = wires.map((e) => {
    const source = pin(e.from, true),
      target = pin(e.to, false);
    return {
      ...e,
      from: source.id,
      to: target.id,
      sourcePin: source,
      targetPin: target,
      dashed: e.trace,
      role: e.trace ? ('return' as const) : ('primary' as const),
    };
  });
  return { nodes: boxes.map(moduleCard), edges };
}

function sequence({ nodes, edges }: Model) {
  const plan = new Plan(),
    xs = new Map<string, number>();
  const w = Math.max(132, ...nodes.map((n) => measure(n.label) + 48));
  const pitch = Math.max(w + 72, ...edges.map((e) => measure(e.label || '') + 88));
  const first = 32 + w / 2;
  nodes.forEach((n, i) => {
    const x = first + i * pitch;
    geometry(!xs.has(n.id), 'Duplicate actor');
    xs.set(n.id, x);
    plan.add(
      'nodeFrame',
      'surfaces',
      box(x - w / 2, 28, w, 60),
      {
        outline: 'rect',
        rings: 1,
        heading: run(n.label, x, 63),
      },
      'primary',
      nodePick(ref(n.id), n.label, i),
    );
    plan.connector(
      poly([
        [x, 88],
        [x, 132 + edges.length * 96],
      ]),
      undefined,
      { line: 'dashed', end: 'none' },
      'muted',
    );
  });
  edges.forEach((e, i) => {
    const a = xs.get(e.from)!,
      b = xs.get(e.to)!,
      y = 164 + 96 * i;
    const hit = edgePick(ref(e.id ?? 'e.' + i), e.label || e.from + ' to ' + e.to, nodes.length + i);
    const end = a === b ? a + Math.max(86, measure(e.label ?? '') + 44) : b;
    const path =
      a === b
        ? poly([
            [a, y],
            [end, y],
            [end, y + 26],
            [a, y + 26],
          ])
        : poly([
            [a, y],
            [b, y],
          ]);
    plan.connector(path, hit, { line: String(e.attrs?.arrow).startsWith('--') ? 'dashed' : 'solid' });
    if (e.label) {
      const mid = a === b ? (a + end) / 2 : a + (Math.sign(b - a) * pitch) / 2;
      plan.pill(run(e.label, mid, y - 21), 'primary', hit);
    }
  });
  if (!nodes.length) plan.glyph(run('Empty sequence', 30, 40, 'body', 'start'));
  return plan.finish('Sequence');
}

export function compileTopologyScene(ir: MallardDocumentIR) {
  if ('values' in ir && ir.type === 'matrix') return compileMatrixScene(ir);
  if (isMathKind(ir.type)) throw new SceneFault('E_SCENE_GEOMETRY', 'Math IR requires a math compiler');
  if (ir.type === 'opaque')
    throw new SceneFault('E_SVG_UNSUPPORTED', 'Opaque diagram requires an upstream layout service');
  if ('vertices' in ir) return hypergraphScene(ir);
  if ('places' in ir) return layered(petri(ir), ir.type, true);
  if ('boxes' in ir && ir.type === 'wiringDiagram') return layered(wiring(ir.boxes, ir.wires), ir.type, true);
  if ('root' in ir && typeof ir.root === 'object') {
    const m = trees(ir.root, 'collapsePruned' in ir && !!ir.collapsePruned);
    if ('extraEdges' in ir) {
      const visible = new Set(m.nodes.map((n) => n.id));
      for (const e of ir.extraEdges ?? [])
        if (visible.has(e.from) && visible.has(e.to))
          m.edges.push({ ...e, dashed: true, extra: true, role: 'return' });
    }
    return layered(m, ir.type);
  }
  const g = graphModel(ir);
  budget(g.nodes.length <= 4096 && g.edges.length <= 8190);
  return ir.type === 'sequence' ? sequence(g) : layered(g, ir.type);
}
