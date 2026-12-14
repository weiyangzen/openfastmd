import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as c from '../index.ts';

const expr = c.parseExpression;
const evalAt = (s: string, x = 0) => c.evaluateExpression(c.compileExpression(s), x);
test('SHA-256 matches platform reference on padding boundaries and multi-byte input', () => {
  for (const s of ['', 'abc', 'Ω🦆', 'a'.repeat(55), 'a'.repeat(56), 'z'.repeat(10000)])
    assert.equal(c.sha256Hex(s), createHash('sha256').update(s).digest('hex'));
});
test('all reserved types fail closed before generic validation and projection', () => {
  for (const type of [
    'commutativeDiagram',
    'hasseDiagram',
    'mathPlot',
    'vennDiagram',
    'proofTree',
    'phasePortrait',
    'markovChain',
  ]) {
    const bad = { type, nodes: [], edges: [] };
    assert.equal(c.validate(bad)[0].code, 'E_MATH_SYNTAX');
    assert.throws(() => c.toAdjacencyMatrix(bad));
    assert.equal(c.isMathIR(bad), false);
  }
});
test('precedence, binary64 constants, complete opcode table and fixed arrays', () => {
  assert.equal(c.OPCODES.length, 23);
  assert.equal(evalAt('-2^2'), -4);
  assert.equal(evalAt('2^-2'), 0.25);
  assert.equal(evalAt('2^3^2'), 512);
  assert.equal(evalAt('2+3*4-2/2'), 13);
  assert.equal(evalAt('pi+e'), Math.PI + Math.E);
  for (const f of c.functions) {
    const fn = Math[f === 'ln' ? 'log' : f === 'log' ? 'log10' : f];
    const p = c.compileExpression(f + '(+x)');
    assert.equal(c.evaluateExpression(p, 0.5), fn(0.5), f);
    assert.equal(p.op.at(-1), 10 + c.functions.indexOf(f));
  }
  const p = c.compileExpression('x*y+2', true);
  assert.deepEqual([...p.op], [1, 2, 5, 0, 3]);
  assert.equal(p.peak, 2);
  assert.ok(p.op instanceof Uint8Array && p.arg instanceof Uint8Array && p.constants instanceof Float64Array);
  assert.equal(new c.MathLane().stack.length, 64);
  assert.equal(c.evaluateExpression(p, 3, 4), 14);
});
test('untrusted programs reject underflow, bad operands, reserved bytes and version drift', () => {
  const p = c.compileExpression('2+x');
  for (const bad of [
    { peak: 3 },
    { version: 2 },
    { n: 1 },
    { nc: 0 },
    { op: Uint8Array.of(0, 1, 23) },
    { op: Uint8Array.of(0, 3, 1) },
    { op: Uint8Array.of(0, 1, 1) },
    { arg: Uint8Array.of(0, 1, 0) },
    { arg: Uint8Array.of(1, 0, 0) },
    { constants: Float64Array.of(NaN) },
  ])
    assert.throws(() => c.verifyProgram({ ...p, ...bad } as c.Program));
  assert.throws(() => c.verifyProgram(c.compileExpression('y', true)));
  assert.throws(() => new c.MathLane(2).run(p, 0), /E_MATH_LIMIT/);
});
test('bounded arithmetic rejects unsafe syntax and yields gaps for invalid intermediates', () => {
  for (const s of [
    'x.constructor',
    'x[0]',
    '2x',
    'sin x',
    'foo(x)',
    'x=1',
    'y',
    '01',
    '.5',
    '1e-999',
    '1e999',
    '1;2',
  ])
    assert.throws(() => expr(s), s);
  for (const s of [
    '0^0',
    '0^-1',
    '(-1)^0.5',
    'ln(0)',
    'asin(2)',
    'acos(-2)',
    'sqrt(-1)',
    'tan(pi/2)',
    '1/0',
    '2^1025',
    '1000000^3*0',
  ])
    assert.ok(Number.isNaN(evalAt(s)), s);
});
test('inclusive 32-depth and 256-node boundaries', () => {
  assert.equal(evalAt('-'.repeat(31) + '1'), -1);
  assert.throws(() => expr('-'.repeat(32) + '1'), /E_MATH_LIMIT/);
  const tree = (h: number): string => (h ? '(' + tree(h - 1) + '+' + tree(h - 1) + ')' : '1');
  assert.equal(c.compileExpression('+' + tree(7)).n, 256);
  assert.throws(() => expr('++' + tree(7)), /E_MATH_LIMIT/);
});
const range = { x: [-2, 2] as const, y: [-2, 2] as const };
const phase: c.PhaseIR = {
  type: 'phasePortrait',
  ...range,
  mode: 'normalized',
  dt: 0.025,
  grid: 16,
  steps: 300,
  dx: expr('-y', true),
  dy: expr('x', true),
  seeds: Array.from({ length: 24 }, () => ({ point: [1, 0], span: c.emptySpan })),
  equilibria: [],
};
test('24 × 300 harmonic RK4 respects stage and arena bounds with radius error below 1e-9', () => {
  const result = c.integrateRK4(phase);
  assert.equal(result.stages, 28800);
  assert.equal(result.field.length, 512);
  assert.equal(result.points.byteLength, 115584);
  assert.equal(result.offsets[24], 7224);
  assert.equal(result.admitted, result.instructions);
  for (let i = 0; i < result.points.length; i += 2)
    assert.ok(Math.abs(Math.hypot(result.points[i], result.points[i + 1]) - 1) < 1e-9);
});
test('admission and cancellation precede integration, undefined fields and exits never close paths', () => {
  const bad = expr('sin('.repeat(32 - 1) + 'x' + ')'.repeat(31));
  assert.throws(() => c.integrateRK4({ ...phase, dx: bad, dy: bad }), /E_MATH_LIMIT/);
  assert.throws(() => c.integrateRK4({ ...phase, steps: 301 }), /E_MATH_LIMIT/);
  assert.throws(() => c.integrateRK4({ ...phase, seeds: [...phase.seeds, phase.seeds[0]] }), /E_MATH_LIMIT/);
  assert.throws(() => c.integrateRK4(phase, AbortSignal.abort()), /CANCELLED/);
  assert.throws(() => c.integrateRK4({ ...phase, dx: expr('1/0') }), /DOMAIN/);
  const run = c.integrateRK4({ ...phase, dx: expr('1000') });
  assert.equal(run.stages, 24);
  assert.equal(run.exits, 24);
  assert.equal(run.points.length, 48);
  assert.equal(c.integrateRK4({ ...phase, seeds: [{ span: c.emptySpan, point: [0, 0] }] }).points.length, 2);
  for (const x of ['x', '-x']) {
    const f = c.integrateRK4({ ...phase, dx: expr(x), dy: expr('-y', true) });
    assert.equal(f.exits, x === 'x' ? 24 : 0);
  }
});
test('plot plan counts 2,000 probes exactly, preserves split segments and tangent slope', () => {
  const p: c.PlotIR = {
    type: 'mathPlot',
    ...range,
    samples: 500,
    curves: ['x^2', 'sin(x)'].map((s, i) => ({ id: 'f' + i, expr: expr(s), span: c.emptySpan })),
    overlays: [{ kind: 'integral', curve: 'f0', a: -1, b: 1, span: c.emptySpan }],
  };
  const f = c.samplePlot(p);
  assert.equal(f.evaluations, 2000);
  assert.ok(f.instructions <= 512000);
  assert.throws(() => c.samplePlot({ ...p, samples: 501 }), /LIMIT/);
  const t = c.samplePlot({
    ...p,
    samples: 96,
    overlays: [
      { kind: 'tangent', curve: 'f0', x0: 1, span: c.emptySpan },
      { kind: 'critical', curve: 'f0', span: c.emptySpan },
    ],
  });
  assert.ok(Math.abs(t.meshes[0].tangents[0].slope - 2) < 1e-8);
  assert.ok(Math.abs(t.meshes[0].critical[0].x) < 1e-8);
});
test('direct stochastic projection preserves parallels, zero edges, missing cells and stable IDs', () => {
  const states = ['a', 'b'].map((id) => ({
    id,
    label: id,
    absorbing: id === 'b',
    accepting: false,
    initial: id === 'a',
  }));
  const edges = [
    ['a', 'a', '0'],
    ['a', 'b', '1e-10'],
    ['a', 'b', '0.9999999999'],
    ['b', 'b', '1'],
  ].map(([from, to, lexeme], i) => ({ id: 'e' + i, from, to, lexeme, p: Number(lexeme) }));
  const ir = c.markovChain({ states, edges });
  const f = c.projectMarkov(ir);
  assert.deepEqual(f.matrix.values, [
    [0, 1],
    [0, 1],
  ]);
  assert.deepEqual(f.matrix.edgeIds, [
    [['e0'], ['e1', 'e2']],
    [[], ['e3']],
  ]);
  assert.equal(f.cells[0][1].spans.length, 2);
  assert.equal(c.projectMarkov(ir, ['b', 'a']).matrix.values[1][0], 1);
  assert.throws(() => c.projectMarkov(ir, ['b', 'b']), /REF/);
  assert.equal(c.validate(f.matrix).length, 0);
  assert.equal(c.toAdjacencyMatrix(ir).kind, 'transition');
  assert.ok(Object.isFrozen(ir.edges[0].span.start));
  assert.ok(!c.isMathIR({ ...ir, extra: true }));
  for (const p of [-1, 2, NaN, Infinity]) {
    const invalid = structuredClone(ir);
    invalid.edges[0].p = p;
    assert.equal(c.validateMath(invalid)[0]?.code, 'E_MARKOV_PROB');
  }
  assert.ok(!c.isMathIR({ ...ir, edges: ir.edges.map((e) => ({ ...e, lexeme: '1' })) }));
});
test('all core builders produce strict, independently validated, frozen models', () => {
  const a = { id: 'a', label: 'A' },
    b = { id: 'b', label: 'B' };
  const built = [
    c.commutativeDiagram({ objects: [{ ...a, row: 0, col: 0 }], arrows: [], corners: [] }),
    c.hasseDiagram({
      elements: [a, b],
      relations: [{ id: 'r.1', from: 'a', to: 'b' }],
      emphasis: [],
      reduce: true,
    }),
    c.mathPlot({ ...range, samples: 16, curves: [{ id: 'a', expr: expr('x') }], overlays: [] }),
    c.vennDiagram({
      sets: [a, b],
      regions: [{ expr: { set: 'a' }, shade: true }],
      universe: 'Ω',
      relations: [],
    }),
    c.proofTree({ root: 'a', nodes: [{ ...a, kind: 'assume' }] }),
    c.phasePortrait(phase),
  ];
  for (const ir of built) {
    assert.ok(Object.isFrozen(ir));
    assert.equal(c.isMathIR(structuredClone(ir)), true);
    assert.equal(c.validate({ ...ir, span: undefined } as c.MallardDocumentIR)[0]?.code, 'E_MATH_SYNTAX');
  }
});

test('v1 bytecode little-endian round trip rejects truncated and trailing input', () => {
  const p = c.compileExpression('cos(x)+pi');
  const buf = c.encodeProgram(p);
  assert.deepEqual(c.decodeProgram(buf), p);
  assert.throws(() => c.decodeProgram(buf.slice(0, -1)));
  assert.throws(() => c.decodeProgram(Uint8Array.from([...buf, 0])));
  const invalid = buf.slice();
  invalid[1]++;
  assert.throws(() => c.decodeProgram(invalid));
});
