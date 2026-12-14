import type { Diagnostic, Span } from '../ir.ts';
export const origin = Object.freeze({ offset: 0, line: 1, column: 1 });
export const emptySpan = Object.freeze({ start: origin, end: origin });
export class MathFault extends Error {
  diagnostic: Diagnostic;
  code: string;
  constructor(code: string, message: string, span?: Span) {
    super(code + ' ' + message);
    this.code = code;
    this.diagnostic = {
      code,
      severity: 'error',
      line: span?.start?.line ?? 1,
      column: span?.start?.column ?? 1,
      message,
    };
  }
}
export function requireMath(ok: unknown, code: string, message: string, span?: Span): asserts ok {
  if (!ok) throw new MathFault(code, message, span);
}
export function limit(ok: unknown, span?: Span, message = 'Resource limit exceeded'): asserts ok {
  requireMath(ok, 'E_MATH_LIMIT', message, span);
}
export function warning(code: string, message: string, span: Span = emptySpan): Diagnostic {
  return {
    code,
    message,
    severity: code.startsWith('I_') ? 'info' : 'warning',
    line: span.start.line,
    column: span.start.column,
  };
}
export function numeric(raw: string, span?: Span): number {
  requireMath(
    /^[+-]?(0|[1-9]\d*)(\.\d+)?([eE][+-]?\d+)?$/.test(raw),
    'E_MATH_SYNTAX',
    'Expected decimal',
    span,
  );
  limit(raw.replace(/^[+-]/, '').length <= 32, span);
  const n = Number(raw);
  requireMath(
    Math.abs(n) <= 1e6 && (n !== 0 || !/[1-9]/.test(raw.split(/[eE]/)[0])),
    'E_MATH_DOMAIN',
    'Number outside input range',
    span,
  );
  return n || 0;
}
