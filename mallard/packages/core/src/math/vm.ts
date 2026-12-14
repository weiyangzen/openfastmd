import type { Expr } from '../ir.ts';
import { limit, requireMath, MathFault } from './errors.ts';
import { functions, parseExpression } from './expression.ts';

export const OPCODES = Object.freeze([
  'CONST',
  'X',
  'Y',
  'ADD',
  'SUB',
  'MUL',
  'DIV',
  'POW',
  'NEG',
  'POS',
  'SIN',
  'COS',
  'TAN',
  'ASIN',
  'ACOS',
  'ATAN',
  'EXP',
  'LN',
  'LOG10',
  'SQRT',
  'ABS',
  'FLOOR',
  'CEIL',
] as const);
export type Program = {
  version: 1;
  n: number;
  nc: number;
  op: Uint8Array;
  arg: Uint8Array;
  constants: Float64Array;
  peak: number;
};

export function verifyProgram(p: Program, allowY = false): void {
  const { n, nc, op, arg, constants } = p;
  const check = (ok: boolean) => requireMath(ok, 'E_MATH_SYNTAX', 'Invalid v1 math bytecode');
  check(
    p.version === 1 &&
      n > 0 &&
      n <= 256 &&
      op instanceof Uint8Array &&
      arg instanceof Uint8Array &&
      constants instanceof Float64Array &&
      op.length === n &&
      arg.length === n &&
      nc === constants.length &&
      nc <= n,
  );
  let depth = 0,
    peak = 0,
    next = 0;
  for (let i = 0; i < n; i++) {
    const o = op[i];
    check(o < 23 && (allowY || o !== 2));
    if (o === 0) check(arg[i] === next++ && Math.abs(constants[arg[i]]) <= 1e6);
    else check(arg[i] === 0);
    if (o <= 2) depth++;
    else if (o < 8) depth--;
    check(depth >= 1 && depth <= 64);
    peak = Math.max(peak, depth);
  }
  check(depth === 1 && next === nc && peak === p.peak);
}

export function compileExpression(input: Expr | string, allowY = false): Program {
  const expr = typeof input === 'string' ? parseExpression(input, allowY) : input;
  const ops: number[] = [],
    args: number[] = [],
    constants: number[] = [];
  let peak = 0,
    depth = 0,
    visits = 0;
  function visit(e: Expr, h: number) {
    limit(++visits <= 256 && h <= 32, e.span);
    let o: number,
      a = 0;
    requireMath(typeof e.op === 'string', 'E_MATH_SYNTAX', 'Invalid operator', e.span);
    if (e.op === 'num' || e.op === 'const') {
      requireMath(
        e.op === 'num' ? e.value >= 0 : e.name === 'pi' || e.name === 'e',
        'E_MATH_SYNTAX',
        'Invalid constant',
        e.span,
      );
      o = 0;
      a = constants.length;
      constants.push(e.op === 'num' ? e.value : e.name === 'pi' ? Math.PI : Math.E);
    } else if (e.op === 'var') {
      requireMath(e.name === 'x' || (allowY && e.name === 'y'), 'E_MATH_SYNTAX', 'Invalid variable', e.span);
      o = e.name === 'x' ? 1 : 2;
    } else if ('left' in e) {
      requireMath(
        e.op.length === 1 && '+-*/^'.includes(e.op),
        'E_MATH_SYNTAX',
        'Invalid binary operator',
        e.span,
      );
      visit(e.left, h + 1);
      visit(e.right, h + 1);
      o = 3 + '+-*/^'.indexOf(e.op);
    } else {
      requireMath(
        e.op === 'pos' || e.op === 'neg' || functions.includes(e.op),
        'E_MATH_SYNTAX',
        'Invalid unary operator',
        e.span,
      );
      visit(e.arg, h + 1);
      o = e.op === 'neg' ? 8 : e.op === 'pos' ? 9 : 10 + functions.indexOf(e.op);
    }
    depth += o <= 2 ? 1 : o <= 7 ? -1 : 0;
    peak = Math.max(peak, depth);
    ops.push(o);
    args.push(a);
  }
  visit(expr, 1);
  const p: Program = {
    version: 1,
    n: ops.length,
    nc: constants.length,
    op: Uint8Array.from(ops),
    arg: Uint8Array.from(args),
    constants: Float64Array.from(constants),
    peak,
  };
  verifyProgram(p, allowY);
  return p;
}

export class MathLane {
  stack = new Float64Array(64);
  instructions = 0;
  evaluations = 0;
  private nextPoll = 0;
  private quota: number;
  signal?: AbortSignal;
  constructor(quota = 1_000_000, signal?: AbortSignal) {
    this.quota = quota;
    this.signal = signal;
  }
  poll() {
    if (this.signal?.aborted) throw new MathFault('E_MATH_CANCELLED', 'Evaluation cancelled');
    this.nextPoll = this.instructions + 256;
  }
  /** The caller owns a verified immutable-by-convention program for this job. */
  run(p: Program, x: number, y = 0): number {
    if (this.instructions + p.n > this.nextPoll) this.poll();
    this.instructions += p.n;
    this.evaluations++;
    if (this.instructions > this.quota) throw new MathFault('E_MATH_LIMIT', 'Instruction limit exceeded');
    const stack = this.stack;
    let sp = 0,
      v = 0;
    for (let i = 0; i < p.n; i++) {
      const op = p.op[i];
      if (op <= 2) {
        stack[sp++] = v;
        v = op === 0 ? p.constants[p.arg[i]] : op === 1 ? x : y;
      } else
        switch (op) {
          case 3:
            v = stack[--sp] + v;
            break;
          case 4:
            v = stack[--sp] - v;
            break;
          case 5:
            v = stack[--sp] * v;
            break;
          case 6:
            if (v === 0) return NaN;
            v = stack[--sp] / v;
            break;
          case 7: {
            const b = stack[--sp];
            if (Math.abs(v) > 1024 || (b === 0 && v <= 0)) return NaN;
            v = Math.pow(b, v);
            break;
          }
          case 8:
            v = -v;
            break;
          case 9:
            break;
          case 10:
            v = Math.sin(v);
            break;
          case 11:
            v = Math.cos(v);
            break;
          case 12:
            if (Math.abs(Math.cos(v)) < 1e-12) return NaN;
            v = Math.tan(v);
            break;
          case 13:
            v = Math.asin(v);
            break;
          case 14:
            v = Math.acos(v);
            break;
          case 15:
            // atan maps all finite real inputs into a bounded interval. Execute
            // every instruction in a consecutive run without repeating dispatch.
            v = Math.atan(v);
            while (i + 1 < p.n && p.op[i + 1] === 15) {
              i++;
              v = Math.atan(v);
            }
            break;
          case 16:
            v = Math.exp(v);
            break;
          case 17:
            v = Math.log(v);
            break;
          case 18:
            v = Math.log10(v);
            break;
          case 19:
            v = Math.sqrt(v);
            break;
          case 20:
            v = Math.abs(v);
            break;
          case 21:
            v = Math.floor(v);
            break;
          case 22:
            v = Math.ceil(v);
            break;
          default:
            return NaN;
        }
      if (!(Math.abs(v) <= 1e12)) return NaN;
    }
    return v;
  }
}

export function evaluateExpression(p: Program, x: number, y = 0): number {
  verifyProgram(p, true);
  return new MathLane().run(p, x, y);
}

/** Interchange layout: version, peak, n:u16le, nc:u16le, op, arg, constants:f64le. */
export function encodeProgram(p: Program, allowY = false) {
  verifyProgram(p, allowY);
  const out = new Uint8Array(6 + 2 * p.n + 8 * p.nc);
  const view = new DataView(out.buffer);
  out[0] = 1;
  out[1] = p.peak;
  view.setUint16(2, p.n, true);
  view.setUint16(4, p.nc, true);
  out.set(p.op, 6);
  out.set(p.arg, 6 + p.n);
  for (let i = 0; i < p.nc; i++) view.setFloat64(6 + 2 * p.n + 8 * i, p.constants[i], true);
  return out;
}
export function decodeProgram(bytes: Uint8Array, allowY = false): Program {
  requireMath(bytes.length >= 6 && bytes[0] === 1, 'E_MATH_SYNTAX', 'Invalid program header');
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const n = view.getUint16(2, true),
    nc = view.getUint16(4, true);
  requireMath(
    n >= 1 && n <= 256 && nc <= n && bytes.length === 6 + 2 * n + 8 * nc,
    'E_MATH_SYNTAX',
    'Invalid program length',
  );
  const constants = new Float64Array(nc);
  for (let i = 0; i < nc; i++) constants[i] = view.getFloat64(6 + 2 * n + 8 * i, true);
  const p: Program = {
    version: 1,
    n,
    nc,
    peak: bytes[1],
    op: bytes.slice(6, 6 + n),
    arg: bytes.slice(6 + n, 6 + 2 * n),
    constants,
  };
  verifyProgram(p, allowY);
  return p;
}
