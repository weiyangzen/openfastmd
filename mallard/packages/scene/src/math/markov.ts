import { projectMarkov, type At, type MarkovIR } from '@mallard/core';
import { box, measure, overlap, pt, run, runBox, SceneFault } from '../core/metrics.ts';
import { Plan, checked, nodePick, edgePick, center, route } from '../core/plan.ts';
import { matrixPanel } from '../adapters/matrix.ts';
import type { Box, Pt, Run, Seg } from '../core/types.ts';

export type MarkovOptions = { view?: 'graph' | 'matrix' | 'split'; order?: readonly string[] };
function graph(ir: MarkovIR, plan: Plan, pass: number) {
  const n = ir.states.length;
  const maxWidth = Math.max(
    124,
    ...ir.states.map((s) => Math.max(measure(s.label) + 70, measure(flags(s), 'mono') + 40)),
  );
  const maxLabel = Math.max(...ir.edges.map((e) => measure(e.lexeme + (e.label ? ' ' + e.label : ''), 'mono')));
  const radius =
    n < 2 ? 0 : (maxWidth + Math.max(120, maxLabel + 60) + pass * 64) / (2 * Math.sin(Math.PI / n));
  const loopCount = Math.max(
    ...ir.states.map((s) => ir.edges.filter((e) => e.from === s.id && e.to === s.id).length),
  );
  const margin = radius + maxWidth + maxLabel + Math.max(300, loopCount * 110),
    boxes = new Map<string, Box>(),
    occupied: Box[] = [];
  function flags(s: MarkovIR['states'][number]) {
    return [s.absorbing ? 'absorbing' : '', s.accepting ? 'accepting' : ''].filter(Boolean).join(' ');
  }
  const radial = new Map<string, Pt>();
  ir.states.forEach((s, i) => {
    const t = (2 * Math.PI * i) / n,
      ux = Math.sin(t),
      uy = -Math.cos(t);
    const x = margin + radius * ux,
      y = margin + radius * uy;
    const b = box(x - maxWidth / 2, y - 48, maxWidth, 96);
    boxes.set(s.id, b);
    radial.set(s.id, [ux, uy]);
    occupied.push(b);
    const f = flags(s);
    plan.add(
      'nodeFrame',
      'surfaces',
      b,
      { outline: 'ellipse', rings: f ? 2 : 1 },
      'primary',
      nodePick(s.id, s.label + ' ' + f, i),
    );
    plan.glyph(run(s.label, x, y + (f ? -6 : 5)));
    if (f) {
      const r = run(f, x, y + 21, 'mono');
      plan.add('statusBadge', 'content', runBox(r, 4), { label: r, mark: 'none' }, 'secondary');
    }
    if (s.initial) {
      const dir = pt(-uy, ux);
      const a = pt(x + dir[0] * (maxWidth / 2 + 60), y + dir[1] * (maxWidth / 2 + 60));
      const d = 1 / Math.hypot((dir[0] * 2) / maxWidth, dir[1] / 48);
      plan.connector(
        [
          ['M', ...a],
          ['L', ...pt(x + dir[0] * d, y + dir[1] * d)],
        ],
        nodePick(s.id, 'Initial ' + s.label),
        {},
        'accent',
      );
    }
  });
  for (const [index, e] of ir.edges.entries()) {
    const a = boxes.get(e.from)!,
      b = boxes.get(e.to)!;
    const siblings = ir.edges.filter((q) => q.from === e.from && q.to === e.to),
      i = siblings.indexOf(e);
    const text = e.lexeme + (e.label ? ' ' + e.label : ''),
      hit = edgePick(e.id, text, n + index);
    const path: Seg[] = [],
      candidates: Pt[] = [];
    if (a === b) {
      const [x, y] = center(a),
        [u, v] = radial.get(e.from)!;
      const offset = (i - (siblings.length - 1) / 2) * 0.19;
      const end = (t: number) =>
        pt(
          x + (maxWidth / 2) * (u * Math.cos(t) - v * Math.sin(t)),
          y + 48 * (v * Math.cos(t) + u * Math.sin(t)),
        );
      const control = (d: number, k: number) => pt(x + u * d - v * k, y + v * d + u * k);
      const size = Math.max(maxWidth / 2, 48) + 66 + i * (52 + pass * 12);
      path.push(
        ['M', ...end(offset - 0.48)],
        [
          'C',
          ...control(size, offset * size - 68),
          ...control(size, offset * size + 68),
          ...end(offset + 0.48),
        ],
      );
      for (const d of [0.8, 1, 1.2]) candidates.push(control(size * d, offset * size));
    } else {
      const reverse = ir.edges.some((q) => q.from === e.to && q.to === e.from);
      const lane = reverse ? 18 + i * 12 : 12 * (i - (siblings.length - 1) / 2);
      const curve = route(a, b, lane, true);
      path.push(...curve.path);
      for (const t of [0.5, 0.35, 0.65, 0.22, 0.78])
        for (const d of [18, 38, 62, 92, 128, 166]) candidates.push(curve.at(t, d * (lane < 0 ? -1 : 1)));
    }
    plan.connector(
      path,
      hit,
      { lane: i, line: e.p === 0 ? 'dashed' : 'solid' },
      e.p === 0 ? 'muted' : 'primary',
    );
    let placed: Run | undefined;
    for (const [x, y] of candidates) {
      const r = run(text, x, y, 'mono');
      if (occupied.every((b) => !overlap(b, runBox(r, 6)))) {
        placed = r;
        break;
      }
    }
    if (!placed) return false;
    occupied.push(runBox(placed, 6));
    plan.pill(placed, 'secondary', hit);
  }
  return true;
}
export function compileMarkovScene(ir: At<MarkovIR>, options: MarkovOptions | MarkovOptions['view'] = {}) {
  checked(ir, 'markovChain');
  const { view = 'graph', order } = typeof options === 'string' ? { view: options } : options;
  const { matrix, totals } = projectMarkov(ir, order);
  for (let pass = 0; pass <= 4; pass++) {
    const plan = new Plan();
    if (view !== 'matrix' && !graph(ir, plan, pass)) continue;
    if (view !== 'graph') {
      const x = Math.max(0, ...plan.items.map((i) => i.bounds[0] + i.bounds[2])) + 32;
      matrixPanel(plan, matrix, x, new Map(ir.states.map((s) => [s.id, s.label])), totals);
    }
    return plan.finish('Markov chain', 0, 0, 'Transition probabilities · ' + view);
  }
  throw new SceneFault('E_MARKOV_LAYOUT', 'Transition labels collide');
}
