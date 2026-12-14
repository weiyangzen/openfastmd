import type { Expr, Fn, Pos, Span } from '../ir.ts';
import { limit, MathFault, numeric, origin, requireMath } from './errors.ts';
export const functions = Object.freeze([
  'sin',
  'cos',
  'tan',
  'asin',
  'acos',
  'atan',
  'exp',
  'ln',
  'log',
  'sqrt',
  'abs',
  'floor',
  'ceil',
] as const);
export type Lexeme = { text: string; span: Span };

export function parseExpressionTokens(tokens: readonly Lexeme[], allowY = false): Expr {
  let i = 0,
    count = 0;
  const peek = () => tokens[i]?.text;
  const take = () => {
    if (!tokens[i]) throw new MathFault('E_MATH_SYNTAX', 'Missing operand', tokens.at(-1)?.span);
    return tokens[i++];
  };
  const depths = new Map<Expr, number>();
  function node(v: Expr): Expr {
    const h =
      1 +
      ('arg' in v ? depths.get(v.arg)! : 'left' in v ? Math.max(depths.get(v.left)!, depths.get(v.right)!) : 0);
    limit(++count <= 256 && h <= 32, v.span, 'Expression size or depth exceeded');
    depths.set(v, h);
    return v;
  }
  function parse(min: number, depth: number): Expr {
    limit(depth <= 32, tokens[i]?.span);
    const { text: t, span } = take();
    const start = span.start;
    let lhs: Expr;
    if (t === '+' || t === '-') {
      const arg = parse(3, depth + 1);
      lhs = node({ op: t === '+' ? 'pos' : 'neg', arg, span: { start, end: arg.span.end } });
    } else if (t === '(' || functions.includes(t as Fn)) {
      if (t !== '(') requireMath(take().text === '(', 'E_MATH_SYNTAX', 'Expected (', span);
      const arg = parse(0, depth + 1),
        end = take();
      requireMath(end.text === ')', 'E_MATH_SYNTAX', 'Expected )', end.span);
      const full = { start, end: end.span.end };
      if (t === '(') {
        lhs = { ...arg, span: full };
        depths.set(lhs, depths.get(arg)!);
      } else lhs = node({ op: t as Fn, arg, span: full });
    } else if (t === 'pi' || t === 'e') lhs = node({ op: 'const', name: t, span });
    else if (t === 'x' || (allowY && t === 'y')) lhs = node({ op: 'var', name: t, span });
    else if (/^\d/.test(t)) lhs = node({ op: 'num', value: numeric(t, span), span });
    else throw new MathFault('E_MATH_SYNTAX', 'Unknown expression token ' + t, span);
    for (;;) {
      const op = peek();
      if (op !== '+' && op !== '-' && op !== '*' && op !== '/' && op !== '^') return lhs;
      const p = op === '^' ? 4 : op === '*' || op === '/' ? 2 : 1;
      if (p < min) return lhs;
      i++;
      const right = parse(op === '^' ? 3 : p + 1, depth + 1);
      lhs = node({ op, left: lhs, right, span: { start, end: right.span.end } });
    }
  }
  const expr = parse(0, 1);
  requireMath(i === tokens.length, 'E_MATH_SYNTAX', 'Unexpected expression token', tokens[i]?.span);
  return expr;
}

export function parseExpression(source: string, allowY = false, base: Pos = origin): Expr {
  limit(source.length <= 65536);
  const re = /[ \t]+|(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|[a-zA-Z_]\w*|[()+*/^-]/y;
  const pos = (i: number) => ({ ...base, column: base.column + i, offset: base.offset + i });
  const tokens: Lexeme[] = [];
  for (let i = 0; i < source.length;) {
    re.lastIndex = i;
    const text = re.exec(source)?.[0];
    if (!text) throw new MathFault('E_MATH_SYNTAX', 'Invalid character', { start: pos(i), end: pos(i + 1) });
    limit(tokens.length < 16384);
    if (text.trim()) tokens.push({ text, span: { start: pos(i), end: pos(i + text.length) } });
    i += text.length;
  }
  return parseExpressionTokens(tokens, allowY);
}
