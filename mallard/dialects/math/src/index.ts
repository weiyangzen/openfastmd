import { MATH_DIAGRAM_IDS, type MathKind } from '@mallard/spec';
import { isMathIR, MathFault, type MathIR, type Expr, type SetExpr } from '@mallard/core';
import { parse, indexes, type InvalidMath } from './parse.ts';
export { parse, parse as parseMath };
export type { InvalidMath, MathResult } from './parse.ts';
export type { SourceIndex } from './scanner.ts';
export { documentSpan } from './scanner.ts';
export type { MathIR, MathKind };
export const diagramIds = MATH_DIAGRAM_IDS;
export const sourceIndex = (ir: MathIR) => indexes.get(ir);

const q = (s: string) => JSON.stringify(s);
const label = (s?: string) => (s ? ' ' + q(s) : '');
const pair = (p: readonly number[]) => '(' + p.join(',') + ')';
const mark = (n: number) => ' [' + n + ']';
// Parenthesize only when the grammar would otherwise change the AST.
// This keeps a valid chain at the depth ceiling valid after canonicalization.
function expression(e: Expr, min = 0): string {
  if (e.op === 'num') return String(e.value);
  if ('name' in e) return e.name;
  if ('arg' in e) {
    if (e.op !== 'neg' && e.op !== 'pos') return e.op + '(' + expression(e.arg) + ')';
    const unary = (e.op === 'neg' ? '-' : '+') + expression(e.arg, 3);
    return min > 3 ? '(' + unary + ')' : unary;
  }
  const p = e.op === '^' ? 4 : e.op === '*' || e.op === '/' ? 2 : 1;
  const result =
    expression(e.left, p === 4 ? 5 : p) + ' ' + e.op + ' ' + expression(e.right, p === 4 ? 3 : p + 1);
  return min > p ? '(' + result + ')' : result;
}
function sets(e: SetExpr, min = 0): string {
  if ('set' in e) return e.set;
  const p = e.op === '∪' ? 1 : 2;
  const result = sets(e.left, p) + ' ' + e.op + ' ' + sets(e.right, p + 1);
  return min > p ? '(' + result + ')' : result;
}

export function serializeCanonical(ir: MathIR): string {
  if (!isMathIR(ir)) throw new MathFault('E_MATH_SYNTAX', 'Invalid math IR');
  let header: string = ir.type;
  const body: string[] = [];
  if ('x' in ir) header += ' x [' + ir.x.join(',') + '] y [' + ir.y.join(',') + ']';
  switch (ir.type) {
    case 'commutativeDiagram':
      for (const n of ir.objects) body.push('object ' + n.id + ' ' + pair([n.row, n.col]) + label(n.label));
      for (const e of ir.arrows)
        body.push(
          'arrow ' +
            e.id +
            ': ' +
            e.from +
            ' ' +
            e.arrow +
            ' ' +
            e.to +
            label(e.label) +
            (e.bend === undefined ? '' : ' bend ' + e.bend),
        );
      for (const c of ir.corners) body.push('corner ' + c.kind + ' ' + c.vertex);
      break;
    case 'hasseDiagram':
      header += ' reduce ' + (ir.reduce ? 'on' : 'off');
      for (const n of ir.elements) body.push('element ' + n.id + label(n.label));
      for (const e of ir.relations) body.push(e.from + ' < ' + e.to);
      if (ir.bottom) body.push('bottom ' + ir.bottom);
      if (ir.top) body.push('top ' + ir.top);
      for (const e of ir.emphasis) body.push(e.kind + '(' + e.a + ',' + e.b + ') = ' + e.result);
      break;
    case 'mathPlot':
      header += ' samples ' + ir.samples;
      for (const c of ir.curves) body.push('curve ' + c.id + ' = ' + expression(c.expr));
      for (const o of ir.overlays)
        body.push(
          o.kind +
            '(' +
            o.curve +
            (o.kind === 'integral' ? ',' + o.a + ',' + o.b : o.kind === 'tangent' ? ',' + o.x0 : '') +
            ')',
        );
      break;
    case 'vennDiagram':
      header += ' universe ' + q(ir.universe);
      for (const s of ir.sets) body.push('set ' + s.id + label(s.label));
      for (const r of ir.relations) body.push(r.from + ' ' + r.relation + ' ' + r.to);
      for (const r of ir.regions)
        body.push('region ' + sets(r.expr) + label(r.label) + (r.shade ? ' shade' : ''));
      break;
    case 'proofTree':
      for (const n of ir.nodes)
        body.push(
          n.kind === 'assume'
            ? 'assume ' + n.id + (n.mark ? mark(n.mark) : '') + ': ' + q(n.label)
            : 'infer ' +
                n.id +
                ' rule ' +
                q(n.rule) +
                n.discharges.map(mark).join('') +
                ' over (' +
                n.premises.join(',') +
                ') -> ' +
                q(n.label),
        );
      body.push('root ' + ir.root);
      break;
    case 'phasePortrait':
      body.push(
        'dx/dt = ' + expression(ir.dx),
        'dy/dt = ' + expression(ir.dy),
        'grid ' + ir.grid + ' ' + ir.mode,
        'step ' + ir.dt + ' steps ' + ir.steps,
      );
      for (const m of ir.equilibria) body.push('equilibrium ' + pair(m.point) + ' ' + m.kind);
      for (const s of ir.seeds) body.push('trajectory ' + pair(s.point));
      break;
    case 'markovChain':
      for (const s of ir.states)
        body.push(
          'state ' +
            s.id +
            label(s.label) +
            (s.initial ? ' initial' : '') +
            (s.absorbing ? ' absorbing' : '') +
            (s.accepting ? ' accepting' : ''),
        );
      for (const e of ir.edges)
        body.push('edge ' + e.id + ': ' + e.from + ' -> ' + e.to + ' p=' + e.lexeme + label(e.label));
      break;
  }
  return [header, ...body].join('\n') + '\n';
}
export function serialize(ir: MathIR | InvalidMath) {
  return ir.type === 'invalidMath' ? ir.source : (indexes.get(ir)?.source ?? serializeCanonical(ir));
}
export const serializeMath = serialize;
export const codecs = Object.freeze(
  diagramIds.map((id) =>
    Object.freeze({
      id,
      keywords: [id],
      diagramIds: [id],
      serialize,
      parse(source: string) {
        const res = parse(source);
        if (res.ir.type !== 'invalidMath' && res.ir.type !== id) {
          const error = new MathFault('E_MATH_SYNTAX', 'Expected ' + id, res.index.tokens[0].span);
          return {
            ir: { type: 'invalidMath' as const, source, keyword: res.ir.type },
            diagnostics: [error.diagnostic],
            index: res.index,
          };
        }
        return res;
      },
    }),
  ),
);
