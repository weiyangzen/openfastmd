import { MATH_DIAGRAM_IDS, matchesMathSchema, canonicalJson, deepFreeze, type MathKind } from '@mallard/spec';
import type { MathIR, Diagnostic, PhaseIR, PlotIR, Span, Pair } from '../ir.ts';
import { MathFault, requireMath, emptySpan, limit } from './errors.ts';
import { distinct, commutativeLanes, projectMarkov, proofContext, reduceCovers } from './relations.ts';
import { resolveSets } from './sets.ts';
import { integratePhasePortrait } from './field.ts';
import { samplePlot } from './plot.ts';
import { validate } from '../validators.ts';

export function isMathKind(type: unknown): type is MathKind {
  return typeof type === 'string' && MATH_DIAGRAM_IDS.includes(type as MathKind);
}
function checkSpans(obj: unknown): void {
  if (!obj || typeof obj !== 'object') return;
  if ('start' in obj && 'end' in obj) {
    const { start: a, end: b } = obj as Span;
    requireMath(
      [a, b].every(
        (p) =>
          Number.isSafeInteger(p.offset) &&
          p.line >= 1 &&
          p.column >= 1 &&
          Number.isSafeInteger(p.line) &&
          Number.isSafeInteger(p.column),
      ) &&
        a.offset <= b.offset &&
        (a.line < b.line || (a.line === b.line && a.column <= b.column)),
      'E_MATH_SYNTAX',
      'Invalid source span',
    );
  } else for (const v of Object.values(obj)) checkSpans(v);
}
const checked = new WeakMap<MathIR, readonly Diagnostic[]>();
const plots = new WeakMap<PlotIR, ReturnType<typeof samplePlot>>();
const fields = new WeakMap<PhaseIR, ReturnType<typeof integratePhasePortrait>>();
export function plotGeometry(ir: PlotIR, signal?: AbortSignal) {
  const result = plots.get(ir);
  return result ? structuredClone(result) : samplePlot(ir, signal);
}
export function fieldGeometry(ir: PhaseIR, signal?: AbortSignal) {
  const result = fields.get(ir);
  return result ? structuredClone(result) : integratePhasePortrait(ir, signal);
}

function semantic(ir: MathIR, signal?: AbortSignal, retain = false): Diagnostic[] {
  switch (ir.type) {
    case 'commutativeDiagram':
      commutativeLanes(ir);
      break;
    case 'hasseDiagram': {
      const result = reduceCovers(ir);
      requireMath(
        canonicalJson(result.covers) === canonicalJson(ir.covers),
        'E_HASSE_TRANSITIVE_EDGE',
        'Incorrect cover index',
      );
      return result.diagnostics;
    }
    case 'mathPlot': {
      distinct(ir.curves);
      const m = samplePlot(ir, signal);
      if (retain) plots.set(ir, m);
      return m.diagnostics;
    }
    case 'phasePortrait': {
      const f = integratePhasePortrait(ir, signal);
      if (retain) fields.set(ir, f);
      return f.diagnostics;
    }
    case 'vennDiagram': {
      const { masks } = resolveSets(ir);
      ir.regions.forEach((r, i) =>
        requireMath(masks[i] === r.mask && (r.shade || !!r.label), 'E_SET_EMPTY', 'Invalid region', r.span),
      );
      break;
    }
    case 'proofTree':
      proofContext(ir);
      break;
    case 'markovChain':
      return validate(projectMarkov(ir).matrix);
  }
  return [];
}
export function assertMathIR(ir: unknown): asserts ir is MathIR {
  const own = (v: unknown, key: string | number) =>
    v && typeof v === 'object' ? Object.getOwnPropertyDescriptor(v, key)?.value : undefined;
  const type = own(ir, 'type');
  requireMath(isMathKind(type), 'E_MATH_SYNTAX', 'Unknown math IR');
  if (!matchesMathSchema(type, ir)) {
    // Preserve the probability diagnostic even when an invalid hydrated value
    // fails the schema before stochastic row validation.
    if (type === 'markovChain') {
      const edges = own(ir, 'edges');
      if (Array.isArray(edges)) {
        limit(edges.length <= 512);
        for (let i = 0; i < edges.length; i++) {
          const edge = own(edges, i);
          const p = own(edge, 'p');
          if (typeof p === 'number' && !(p >= 0 && p <= 1)) {
            const span = own(edge, 'pSpan');
            throw new MathFault(
              'E_MARKOV_PROB',
              'Probability outside [0,1]',
              matchesMathSchema('SourceSpan', span) ? span : undefined,
            );
          }
        }
      }
    }
    throw new MathFault('E_MATH_SYNTAX', 'Invalid math IR shape');
  }
  checkSpans(ir);
}
export function validateMath(input: unknown, signal?: AbortSignal): Diagnostic[] {
  try {
    const known = checked.get(input as MathIR);
    if (known) return [...known];
    assertMathIR(input);
    return semantic(input, signal);
  } catch (e) {
    return [
      e instanceof MathFault ? e.diagnostic : new MathFault('E_MATH_SYNTAX', 'Malformed math IR').diagnostic,
    ];
  }
}
export function isMathIR(ir: unknown): ir is MathIR {
  return !validateMath(ir).some((d) => d.severity === 'error');
}
export function finalizeMath<T extends MathIR>(ir: T, signal?: AbortSignal): T {
  if (checked.has(ir)) return ir;
  assertMathIR(ir);
  const diagnostics = semantic(ir, signal, true);
  const error = diagnostics.find((d) => d.severity === 'error');
  if (error) throw new MathFault(error.code, error.message, ir.span);
  deepFreeze(ir);
  checked.set(ir, deepFreeze(diagnostics));
  return ir;
}
export function mathEquals(a: MathIR, b: MathIR) {
  if (!isMathIR(a) || !isMathIR(b)) return false;
  function norm(v: MathIR) {
    const clean = JSON.parse(JSON.stringify(v, (k, x) => (k === 'span' || k === 'pSpan' ? undefined : x)));
    // Generated relation ordinals belong to source order. Canonical statements
    // may reorder declarations, but must preserve the same ordered pairs.
    if (v.type === 'hasseDiagram' || v.type === 'vennDiagram') {
      clean.relations.forEach((e: Pair, i: number) => (e.id = 'r.' + (i + 1)));
      if (v.type === 'hasseDiagram') delete clean.covers;
    }
    return canonicalJson(clean);
  }
  return norm(a) === norm(b);
}
export function deriveMath<T extends MathIR>(ir: T): T {
  if (ir.type === 'hasseDiagram') ir.covers = reduceCovers(ir).covers;
  if (ir.type === 'vennDiagram') {
    const { masks } = resolveSets(ir);
    ir.regions.forEach((r, i) => (r.mask = masks[i]));
  }
  return ir;
}
type Input<T> = T extends unknown
  ? T extends readonly [number, number]
    ? T
    : T extends (infer V)[]
      ? Input<V>[]
      : T extends object
        ? {
            [K in keyof T as K extends 'span' | 'pSpan' | 'covers' | 'mask' ? never : K]: Input<T[K]>;
          } & Partial<Pick<T, Extract<keyof T, 'span' | 'pSpan' | 'covers' | 'mask'>>>
        : T
  : never;
export function mathBuilder<K extends MathKind>(type: K) {
  type Model = Extract<MathIR, { type: K }>;
  return (data: Input<Omit<Model, 'type'>>): Model => {
    const ir = structuredClone({
      ...data,
      type,
      span: (data as { span?: Span }).span ?? emptySpan,
    }) as unknown as Model;
    let remaining = 50000;
    function visit(v: unknown, d = 0) {
      if (!v || typeof v !== 'object') return;
      limit(d <= 48 && --remaining >= 0);
      const a = v as Record<string, unknown>;
      if (
        ['id', 'op', 'vertex', 'point', 'curve', 'expr', 'result'].some((k) => k in a) &&
        !(a.op === '∩' || a.op === '∪' || a.op === '\\')
      )
        a.span ??= emptySpan;
      if ('p' in a) a.pSpan ??= a.span;
      for (const [k, val] of Object.entries(a)) if (k !== 'span' && k !== 'pSpan') visit(val, d + 1);
    }
    visit(ir);
    return finalizeMath(deriveMath(ir));
  };
}
