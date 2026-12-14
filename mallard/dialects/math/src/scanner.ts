import { findKeywordLocation, type SourcePos as Pos, type SourceSpan as Span } from '@mallard/spec';
import { MathFault, requireMath, limit, numeric, parseExpressionTokens, type Lexeme } from '@mallard/core';
export type SourceIndex = {
  source: string;
  tokens: Lexeme[];
  fields: Map<string, Span[]>;
  statements: Span[];
  origin: Pos;
};
export function documentSpan(span: Span, base: Pos): Span {
  const to = (p: Pos) => ({
    offset: base.offset + p.offset,
    line: base.line + p.line - 1,
    column: p.column + (p.line === 1 ? base.column - 1 : 0),
  });
  return { start: to(span.start), end: to(span.end) };
}
const id = /^[A-Za-z_][A-Za-z0-9_]{0,31}$/;
export function scan(index: SourceIndex, signal?: AbortSignal) {
  const { source, tokens } = index;
  limit(source.length <= 65536 && new TextEncoder().encode(source).length <= 65536);
  requireMath(!/[\ud800-\udfff]/u.test(source), 'E_MATH_SYNTAX', 'Invalid Unicode scalar');
  const loc = findKeywordLocation(source);
  requireMath(loc, 'E_MATH_SYNTAX', 'Missing header');
  const lines = source.split('\n');
  limit(lines.length - Number(source.endsWith('\n')) <= 2048);
  const re =
    /[ \t]+|%%.*|"(?:[^"\\\r\n]|\\[^\r\n])*"|hook->|-->|->>|->|~>|=>|[A-Za-z_][A-Za-z0-9_]*|(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?|[+\-*/^=<>:,()[\]∪∩\\]/uy;
  const rows: Line[] = [];
  let offset = 0;
  for (let i = 0; i < lines.length; i++) {
    const s = lines[i].replace(/\r$/, '');
    const pos = (j: number) => ({ line: i + 1, column: j + 1, offset: offset + j });
    if (signal?.aborted) throw new MathFault('E_MATH_CANCELLED', 'Cancelled');
    if (i + 1 >= loc.line) {
      const row: Lexeme[] = [];
      for (let j = 0; j < s.length;) {
        re.lastIndex = j;
        const text = re.exec(s)?.[0];
        const span = { start: pos(j), end: pos(j + (text?.length ?? 1)) };
        requireMath(text, 'E_MATH_SYNTAX', 'Invalid token', span);
        j += text.length;
        if (!text.trim()) continue;
        limit(tokens.length < 16384, span);
        if (tokens.length % 256 === 0 && signal?.aborted)
          throw new MathFault('E_MATH_CANCELLED', 'Cancelled', span);
        tokens.push({ text, span });
        if (text.startsWith('%%')) break;
        const prev = row.at(-1);
        requireMath(
          !prev || prev.span.end.offset !== span.start.offset || !/\w$/.test(prev.text) || !/^\w/.test(text),
          'E_MATH_SYNTAX',
          'Separate adjacent words',
          span,
        );
        if (/^[A-Za-z_]/.test(text) && text !== 'hook->') limit(text.length <= 32, span);
        row.push({ text, span });
      }
      if (row.length) {
        limit(rows.length <= 1024, row[0].span);
        const line = new Line(row);
        index.statements.push(line.span);
        rows.push(line);
      }
    }
    offset += lines[i].length + 1;
  }
  requireMath(rows.length >= 2, 'E_MATH_SYNTAX', 'Expected a statement', rows[0]?.span);
  return rows;
}

export class Line {
  tokens: Lexeme[];
  i = 0;
  span: Span;
  constructor(tokens: Lexeme[]) {
    this.tokens = tokens;
    this.span = { start: tokens[0].span.start, end: tokens.at(-1)!.span.end };
  }
  get here() {
    return this.tokens[this.i]?.span ?? { start: this.span.end, end: this.span.end };
  }
  get peek() {
    return this.tokens[this.i]?.text ?? '';
  }
  take(t?: string) {
    const v = this.peek;
    requireMath(v && (!t || t === v), 'E_MATH_SYNTAX', 'Expected ' + (t ?? 'token'), this.here);
    this.i++;
    return v;
  }
  eat(t: string) {
    if (this.peek !== t) return false;
    this.i++;
    return true;
  }
  choose<T extends string>(...options: T[]): T {
    requireMath(
      options.includes(this.peek as T),
      'E_MATH_SYNTAX',
      'Expected ' + options.join(' or '),
      this.here,
    );
    return this.take() as T;
  }
  id() {
    requireMath(id.test(this.peek), 'E_MATH_SYNTAX', 'Expected identifier', this.here);
    return this.take();
  }
  label() {
    const s = this.here;
    requireMath(this.peek.startsWith('"'), 'E_MATH_SYNTAX', 'Expected quoted text', s);
    let t: string;
    try {
      t = JSON.parse(this.take());
    } catch {
      throw new MathFault('E_MATH_SYNTAX', 'Invalid JSON string', s);
    }
    requireMath(
      t.length > 0 && !/[\u0000-\u001f\u007f-\u009f\ud800-\udfff]/u.test(t),
      'E_MATH_SYNTAX',
      'Invalid label',
      s,
    );
    limit([...t].length <= 128, s);
    return t;
  }
  optional() {
    return this.peek.startsWith('"') ? { label: this.label() } : {};
  }
  number(int = false, unsigned = false) {
    const start = this.here.start;
    const sign = !unsigned && ['+', '-'].includes(this.peek) ? this.take() : '';
    const s = this.here,
      raw = this.take();
    if (int) requireMath(/^\d+$/.test(raw), 'E_MATH_SYNTAX', 'Expected integer', s);
    const span = { start, end: s.end },
      lexeme = sign + raw;
    return { value: numeric(lexeme, span), span, lexeme };
  }
  num() {
    return this.number().value;
  }
  uint() {
    return this.number(true, true).value;
  }
  int() {
    return this.number(true).value;
  }
  point(open = '(', close = ')'): readonly [number, number] {
    this.take(open);
    const a = this.num();
    this.take(',');
    const b = this.num();
    this.take(close);
    return [a, b];
  }
  range() {
    this.take('x');
    const x = this.point('[', ']');
    this.take('y');
    const y = this.point('[', ']');
    return { x, y };
  }
  expr(y = false) {
    requireMath(this.peek, 'E_MATH_SYNTAX', 'Missing expression', this.here);
    const expr = parseExpressionTokens(this.tokens.slice(this.i), y);
    this.i = this.tokens.length;
    return expr;
  }
  end() {
    requireMath(!this.peek, 'E_MATH_SYNTAX', 'Unexpected ' + this.peek, this.here);
  }
}
