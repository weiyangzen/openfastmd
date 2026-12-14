import { deepFreeze, type Diagnostic, type MathKind, type SourcePos } from '@mallard/spec';
import {
  finalizeMath,
  deriveMath,
  emptySpan,
  isMathKind,
  limit,
  MathFault,
  origin,
  requireMath,
  validateMath,
  type MathIR,
  type Named,
  type SetExpr,
  type Span,
  type Expr,
} from '@mallard/core';
import { Line, scan, type SourceIndex } from './scanner.ts';

function setExpression(l: Line): SetExpr {
  let nodes = 0;
  function parse(min: number, d: number): SetExpr {
    limit(d <= 8, l.here);
    let left: SetExpr;
    if (l.eat('(')) {
      left = parse(0, d + 1);
      l.take(')');
    } else {
      limit(++nodes <= 32, l.here);
      left = { set: l.id() };
    }
    for (;;) {
      const op = l.peek;
      if (op !== '∪' && op !== '∩' && op !== '\\') return left;
      const p = op === '∪' ? 1 : 2;
      if (p < min) return left;
      limit(++nodes <= 32, l.here);
      l.take();
      left = { op, left, right: parse(p + 1, d + 1) };
    }
  }
  return parse(0, 1);
}
function singleton(seen: Set<string>, key: string, span: Span) {
  requireMath(!seen.has(key), 'E_MATH_DUPLICATE', 'Repeated ' + key, span);
  seen.add(key);
}
function mark(l: Line) {
  l.take('[');
  const n = l.uint();
  l.take(']');
  requireMath(n > 0 && n <= 999, 'E_PROOF_MARK', 'Invalid mark', l.span);
  return n;
}
function build(type: MathKind, h: Line, rows: Line[], index: SourceIndex): MathIR {
  const span = { start: h.span.start, end: rows.at(-1)!.span.end };
  const seen = new Set<string>(),
    elements = new Map<string, Named>();
  const pending: Expr = { op: 'num', value: 0, span };
  let ir: MathIR;
  switch (type) {
    case 'commutativeDiagram':
      ir = { type, span, objects: [], arrows: [], corners: [] };
      break;
    case 'hasseDiagram':
      ir = {
        type,
        span,
        reduce: !h.eat('reduce') || h.choose('on', 'off') === 'on',
        elements: [],
        relations: [],
        covers: [],
        emphasis: [],
      };
      break;
    case 'mathPlot': {
      const range = h.range(),
        samples = h.eat('samples') ? h.uint() : 96;
      limit(samples >= 16 && samples <= 1000, h.span);
      ir = { type, span, ...range, samples, curves: [], overlays: [] };
      break;
    }
    case 'vennDiagram':
      ir = { type, span, universe: h.eat('universe') ? h.label() : 'Ω', sets: [], relations: [], regions: [] };
      break;
    case 'proofTree':
      ir = { type, span, nodes: [], root: '' };
      break;
    case 'phasePortrait':
      ir = {
        type,
        span,
        ...h.range(),
        mode: 'normalized',
        grid: 16,
        steps: 120,
        dt: 0.025,
        seeds: [],
        equilibria: [],
        dx: pending,
        dy: pending,
      };
      break;
    case 'markovChain':
      ir = { type, span, states: [], edges: [] };
      break;
  }
  h.end();
  const intern = (id: string, s: Span, label?: string) => {
    if (!elements.has(id)) {
      limit(elements.size < 128, s);
      elements.set(id, { id, label: label ?? id, span: s });
    } else if (label !== undefined) elements.set(id, { id, label, span: s });
  };
  for (let j = 0; j < rows.length; j++) {
    const l = rows[j],
      s = l.span,
      rid = 'r.' + (j + 1);
    const k = l.take();
    let owner = rid;
    switch (ir.type) {
      case 'commutativeDiagram': {
        if (k === 'object') {
          limit(ir.objects.length < 64, s);
          const id = (owner = l.id());
          l.take('(');
          const row = l.int();
          l.take(',');
          const col = l.int();
          l.take(')');
          limit(Math.abs(row) <= 16 && Math.abs(col) <= 16, s);
          ir.objects.push({ id, row, col, label: id, ...l.optional(), span: s });
        } else if (k === 'arrow') {
          limit(ir.arrows.length < 128, s);
          const id = (owner = l.id());
          l.take(':');
          const from = l.id(),
            arrow = l.choose('->', '-->', 'hook->', '->>', '~>', '=>'),
            to = l.id(),
            label = l.optional();
          const bend = l.eat('bend') ? l.int() : undefined;
          limit(bend === undefined || Math.abs(bend) <= 48, s);
          ir.arrows.push({ id, from, arrow, to, ...label, ...(bend === undefined ? {} : { bend }), span: s });
        } else {
          requireMath(k === 'corner', 'E_MATH_SYNTAX', 'Expected object, arrow or corner', s);
          limit(ir.corners.length < 32, s);
          ir.corners.push({ kind: l.choose('pullback', 'pushout'), vertex: l.id(), span: s });
        }
        break;
      }
      case 'hasseDiagram': {
        if (l.peek === '<') {
          limit(ir.relations.length < 512, s);
          l.i = 0;
          const from = l.id();
          l.take('<');
          const to = l.id();
          intern(from, s);
          intern(to, s);
          ir.relations.push({ id: rid, from, to, span: s });
        } else if (k === 'element') {
          const id = (owner = l.id());
          singleton(seen, 'element ' + id, s);
          intern(id, s, l.optional().label ?? id);
        } else if (k === 'top' || k === 'bottom') {
          singleton(seen, k, s);
          ir[k] = l.id();
        } else {
          requireMath(k === 'join' || k === 'meet', 'E_MATH_SYNTAX', 'Expected relation or bound', s);
          limit(ir.emphasis.length < 32, s);
          l.take('(');
          const a = l.id();
          l.take(',');
          const b = l.id();
          l.take(')');
          l.take('=');
          ir.emphasis.push({ kind: k, a, b, result: l.id(), span: s });
        }
        break;
      }
      case 'mathPlot': {
        if (k === 'curve') {
          limit(ir.curves.length < 8, s);
          const id = (owner = l.id());
          l.take('=');
          ir.curves.push({ id, expr: l.expr(), span: s });
        } else {
          limit(ir.overlays.length < 16, s);
          l.take('(');
          const curve = l.id();
          if (k === 'integral') {
            l.take(',');
            const a = l.num();
            l.take(',');
            ir.overlays.push({ curve, kind: k, a, b: l.num(), span: s });
          } else if (k === 'tangent') {
            l.take(',');
            ir.overlays.push({ curve, kind: k, x0: l.num(), span: s });
          } else {
            requireMath(k === 'critical', 'E_MATH_SYNTAX', 'Unknown plot operation', s);
            ir.overlays.push({ curve, kind: k, span: s });
          }
          l.take(')');
        }
        break;
      }
      case 'vennDiagram': {
        const third = l.tokens[2]?.text;
        // Relation words are contextual. In "set subset" the second token
        // names the set. A region followed by a style is also unambiguous.
        if (
          ['disjoint', 'subset', 'overlap'].includes(l.peek) &&
          third &&
          /^[A-Za-z_]/.test(third) &&
          !(k === 'region' && third === 'shade')
        ) {
          limit(ir.relations.length < 3, s);
          l.i = 0;
          const from = l.id(),
            relation = l.choose('disjoint', 'subset', 'overlap'),
            to = l.id();
          ir.relations.push({ id: rid, from, relation, to, span: s });
        } else if (k === 'set') {
          limit(ir.sets.length < 3, s);
          const id = (owner = l.id());
          ir.sets.push({ id, label: id, ...l.optional(), span: s });
        } else {
          requireMath(k === 'region', 'E_MATH_SYNTAX', 'Expected set, relation or region', s);
          limit(ir.regions.length < 16, s);
          const expr = setExpression(l),
            label = l.optional(),
            shade = l.eat('shade');
          requireMath(shade || label.label, 'E_MATH_SYNTAX', 'Region requires style', s);
          ir.regions.push({ expr, ...label, shade, mask: 0, span: s });
        }
        break;
      }
      case 'proofTree': {
        if (k === 'root') {
          singleton(seen, k, s);
          ir.root = l.id();
          break;
        }
        limit(ir.nodes.length < 128, s);
        const id = (owner = l.id());
        if (k === 'assume') {
          const m = l.peek === '[' ? { mark: mark(l) } : {};
          l.take(':');
          ir.nodes.push({ id, kind: k, ...m, label: l.label(), span: s });
        } else {
          requireMath(k === 'infer', 'E_MATH_SYNTAX', 'Unknown proof statement', s);
          l.take('rule');
          const rule = l.label(),
            discharges: number[] = [],
            premises: string[] = [];
          while (l.peek === '[') {
            limit(discharges.length < 8, s);
            discharges.push(mark(l));
          }
          l.take('over');
          l.take('(');
          do {
            limit(premises.length < 8, s);
            premises.push(l.id());
          } while (l.eat(','));
          l.take(')');
          l.take('->');
          ir.nodes.push({ kind: k, id, rule, discharges, premises, label: l.label(), span: s });
        }
        break;
      }
      case 'phasePortrait': {
        if (k === 'trajectory') {
          limit(ir.seeds.length < 24, s);
          ir.seeds.push({ point: l.point(), span: s });
        } else if (k === 'equilibrium') {
          limit(ir.equilibria.length < 32, s);
          ir.equilibria.push({
            point: l.point(),
            kind: l.choose('sink', 'source', 'saddle', 'center'),
            span: s,
          });
        } else {
          singleton(seen, k, s);
          if (k === 'dx' || k === 'dy') {
            l.take('/');
            l.take('dt');
            l.take('=');
            ir[k] = l.expr(true);
          } else if (k === 'grid') {
            ir.grid = l.uint();
            limit(ir.grid >= 2 && ir.grid <= 32, s);
            ir.mode = l.choose('normalized', 'scaled');
          } else {
            requireMath(k === 'step', 'E_MATH_SYNTAX', 'Unknown phase setting', s);
            ir.dt = l.num();
            requireMath(ir.dt > 0 && ir.dt <= 1, 'E_MATH_DOMAIN', 'Invalid time step', s);
            l.take('steps');
            ir.steps = l.uint();
            limit(ir.steps > 0 && ir.steps <= 300, s);
          }
        }
        break;
      }
      case 'markovChain': {
        const id = (owner = l.id());
        if (k === 'state') {
          limit(ir.states.length < 64, s);
          const flags = { initial: false, absorbing: false, accepting: false },
            name = l.optional();
          while (l.peek) {
            const f = l.choose('initial', 'absorbing', 'accepting');
            requireMath(!flags[f], 'E_MATH_DUPLICATE', 'Repeated flag', s);
            flags[f] = true;
          }
          ir.states.push({ id, label: id, ...name, ...flags, span: s });
        } else {
          requireMath(k === 'edge', 'E_MATH_SYNTAX', 'Expected state or edge', s);
          limit(ir.edges.length < 512, s);
          l.take(':');
          const from = l.id();
          l.take('->');
          const to = l.id();
          l.take('p');
          l.take('=');
          const { value: p, span: pSpan, lexeme } = l.number();
          requireMath(p >= 0 && p <= 1, 'E_MARKOV_PROB', 'Expected p in [0,1]', pSpan);
          ir.edges.push({ id, from, to, p, lexeme, pSpan, ...l.optional(), span: s });
        }
        break;
      }
    }
    l.end();
    index.fields.set(
      owner,
      l.tokens.map((t) => t.span),
    );
  }
  if (ir.type === 'hasseDiagram') {
    ir.elements = Array.from(elements.values());
    for (const k of ['bottom', 'top'] as const)
      if (ir[k])
        requireMath(
          elements.has(ir[k]!),
          'E_ORDER_BOUND',
          'Missing bound',
          rows.find((l) => l.tokens[0].text === k)?.span,
        );
  }
  if (ir.type === 'phasePortrait')
    requireMath(ir.dx !== pending && ir.dy !== pending, 'E_MATH_SYNTAX', 'Missing derivative', h.span);
  if (ir.type === 'proofTree') requireMath(ir.root, 'E_MATH_REF', 'Missing root', h.span);
  if (ir.type === 'mathPlot') requireMath(ir.curves.length, 'E_PLOT_EMPTY', 'Missing curve', h.span);
  if (ir.type === 'markovChain' && !ir.edges.length && ir.states.length)
    throw new MathFault('E_ROW_STOCHASTIC', 'Missing outgoing mass', ir.states[0].span);
  return deriveMath(ir);
}
export type InvalidMath = { type: 'invalidMath'; source: string; keyword: string };
export type MathResult = { ir: MathIR | InvalidMath; diagnostics: Diagnostic[]; index: SourceIndex };
export const indexes = new WeakMap<MathIR, SourceIndex>();
export function parse(source: string, options: { origin?: SourcePos; signal?: AbortSignal } = {}): MathResult {
  const index: SourceIndex = {
    source,
    tokens: [],
    fields: new Map(),
    statements: [],
    origin: options.origin ?? origin,
  };
  let keyword = '';
  try {
    const [h, ...rows] = scan(index, options.signal);
    keyword = h.take();
    requireMath(isMathKind(keyword), 'E_MATH_SYNTAX', 'Unknown math keyword', h.span);
    index.fields.set(
      '.header',
      h.tokens.map((t) => t.span),
    );
    const ir = finalizeMath(build(keyword, h, rows, index), options.signal);
    indexes.set(ir, deepFreeze(index));
    return { ir, diagnostics: validateMath(ir), index };
  } catch (e) {
    const error = e instanceof MathFault ? e : new MathFault('E_MATH_SYNTAX', 'Malformed input', emptySpan);
    return { ir: { type: 'invalidMath', source, keyword }, diagnostics: [error.diagnostic], index };
  }
}
