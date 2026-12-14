import { proofContext, type At, type ProofIR } from '@mallard/core';
import { measure, run, runBox, box, union, q, SceneFault } from '../core/metrics.ts';
import { Plan, nodePick, checked } from '../core/plan.ts';
import type { Run } from '../core/types.ts';

type Layout = {
  width: number;
  height: number;
  center: number;
  formula: number;
  draw: (x: number, y: number) => void;
};
export function compileProofTreeScene(ir: At<ProofIR>) {
  checked(ir, 'proofTree');
  const plan = new Plan(),
    nodes = new Map(ir.nodes.map((n) => [n.id, n]));
  const context = proofContext(ir);
  const layout = (id: string): Layout => {
    const n = nodes.get(id)!,
      hit = nodePick(id, n.label);
    const text = n.kind === 'assume' && n.mark ? '[' + n.label + ']' + n.mark : n.label;
    const formula = measure(text);
    if (n.kind === 'assume')
      return {
        width: formula,
        height: 21,
        center: formula / 2,
        formula,
        draw(x, y) {
          plan.glyph(run(text, x + formula / 2, y), 'primary', hit);
        },
      };
    const kids = n.premises.map(layout);
    let offset = 0;
    const origins = kids.map((c) => {
      const left = offset;
      offset += c.width + 20;
      return left;
    });
    const last = kids.at(-1)!;
    const l = kids[0].center - kids[0].formula / 2,
      r = origins.at(-1)! + last.center + last.formula / 2;
    const c = (l + r) / 2,
      half = Math.max(r - l, formula) / 2 + 4;
    const shift = Math.max(0, half - c),
      ruleWidth = measure(n.rule, 'body');
    const marks = n.discharges.map((m) => '[' + m + ']');
    const end = c + half + 8 + ruleWidth + marks.reduce((v, m) => v + measure(m, 'mono') + 4, 0);
    const width = shift + Math.max(offset - 20, end);
    const height = Math.max(...kids.map((k) => k.height)) + 38;
    if (width > 65450) throw new SceneFault('E_PROOF_LAYOUT', 'Proof does not fit');
    return {
      width,
      height,
      formula,
      center: c + shift,
      draw(x, y) {
        x += shift;
        const bar = y - 25;
        kids.forEach((p, i) => p.draw(x + origins[i], bar - 13));
        const left = q(x + c - half),
          right = q(x + c + half),
          rule = run(n.rule, right + 8, bar + 5, 'body', 'start');
        let pos = right + 8 + ruleWidth;
        const discharge: Run[] = marks.map((m) => {
          const v = run(m, pos + 4, bar - 4, 'mono', 'start');
          pos += v.width + 4;
          return v;
        });
        const bounds = union([
          box(left - 1, bar - 2, right - left + 2, 4),
          runBox(rule, 1),
          ...discharge.map((m) => runBox(m, 1)),
        ]);
        plan.add(
          'proofBar',
          'content',
          bounds,
          { left, right, y: bar, strokes: 1, rule, discharge },
          'primary',
          hit,
        );
        plan.glyph(run(text, x + c, y), 'primary', hit);
      },
    };
  };
  const root = layout(ir.root);
  root.draw(28, root.height + 30);
  if (context.length)
    plan.pill(run('Open assumptions ' + context.length, 28, root.height + 80, 'mono', 'start'), 'muted');
  return plan.finish('Proof tree', root.width + 56);
}
