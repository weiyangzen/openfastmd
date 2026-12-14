import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { matchesMathSchema } from '@mallard/spec';
import { sha256Hex, projectMarkov, plotGeometry, validateMath, mathEquals } from '@mallard/core';
import { parse, serialize, serializeCanonical, documentSpan, codecs, diagramIds } from './index.ts';

const fixture = (file: string) =>
  readFileSync(new URL('../../../conformance/math/' + file, import.meta.url), 'utf8');
const manifest = JSON.parse(fixture('manifest.json'));
const ok = (src: string) => {
  const res = parse(src);
  assert.notEqual(res.ir.type, 'invalidMath', JSON.stringify(res.diagnostics));
  if (res.ir.type === 'invalidMath') throw Error(src);
  return res.ir;
};
function bad(src: string, code: string, line?: number, column?: number) {
  const {
    ir,
    diagnostics: [d],
  } = parse(src);
  assert.equal(ir.type, 'invalidMath', src.slice(0, 150));
  assert.equal(serialize(ir), src);
  assert.equal(d.code, code, JSON.stringify(d));
  if (line) assert.equal(d.line, line);
  if (column) assert.equal(d.column, column);
}

for (const { file, type, sha256 } of manifest.fixtures) {
  test(type + ' normative example, schema, canonical round trip and original trivia', () => {
    const src = fixture(file);
    assert.equal(sha256Hex(src), sha256);
    const codec = codecs.find((c) => c.id === type)!;
    const body = '---\r\ntitle: 🦆\r\n---\r\n%% note\r\n' + src.trimEnd().replaceAll('\n', ' %% trailing\r\n');
    const { ir, index } = codec.parse(body);
    assert.equal(ir.type, type);
    assert.equal(codec.serialize(ir), body);
    assert.ok(matchesMathSchema(type, ir));
    assert.ok(!matchesMathSchema(type, { ...ir, nodes: [] }));
    assert.equal(index.tokens[0].span.start.offset, body.indexOf(type));
    assert.ok(index.tokens.every((t) => body.slice(t.span.start.offset, t.span.end.offset) === t.text));
    assert.equal(index.tokens[0].span.start.line, 5);
    const canonical = serializeCanonical(ok(src));
    assert.equal(serializeCanonical(ok(canonical)), canonical);
    assert.ok(mathEquals(ok(canonical), ok(src)));
    assert.equal(serialize(structuredClone(ok(src))), canonical);
    assert.equal(validateMath(structuredClone(ir)).filter((d) => d.severity === 'error').length, 0);
  });
}
test('7 distinct registered dialects, exact keyword, no executable content', () => {
  assert.equal(new Set(diagramIds).size, 7);
  const other = codecs.find((c) => c.id === 'proofTree')!.parse('%% header\nhasseDiagram\na < b');
  assert.equal(other.ir.type, 'invalidMath');
  assert.equal(other.diagnostics[0].code, 'E_MATH_SYNTAX');
  assert.equal(other.diagnostics[0].line, 2);
  for (const src of [
    'MathPlot\ncurve f=1',
    'mathPlot x [0,1] y [0,2]\ncurve f=eval(x)',
    'proofTree\nassume x: "\\uD800"\nroot x',
    'proofTree\nassume a: "bad\\q"\nroot a',
    'commutativeDiagram\nobject x(1,2) "x" garbage',
    'mathPlot x [0,1] y [0,1]\ncurve f=y',
  ])
    bad(src, 'E_MATH_SYNTAX');
  bad('proofTree\nassume a: "' + '\ud800' + '"\nroot a', 'E_MATH_SYNTAX');
  bad('proofTree\nassume a: "ok"\nroot a extra', 'E_MATH_SYNTAX', 3, 8);
});
test('UTF-16 fields and probability spans map to document and survive signed tokens', () => {
  const src = '%% 💡\r\nmarkovChain\r\nstate A "💡%%"\r\nedge e: A -> A p=+1.0e0 "yes" %% ok';
  const res = parse(src);
  assert.equal(res.ir.type, 'markovChain');
  const e = res.ir.edges[0];
  assert.equal(src.slice(e.pSpan.start.offset, e.pSpan.end.offset), '+1.0e0');
  assert.equal(res.index.fields.get('e')![1].start.column, 6);
  assert.deepEqual(documentSpan(e.pSpan, { line: 4, column: 6, offset: 100 }).start, {
    line: 7,
    column: 18,
    offset: src.indexOf('+1') + 100,
  });
});
test('commutative lattice coordinates, six morphisms, degeneracy, square and lane constraints', () => {
  const base = 'commutativeDiagram\nobject a (-16,0)\nobject b (0,16)\n';
  ok(
    base +
      ['->', '-->', 'hook->', '->>', '~>', '=>'].map((m, i) => 'arrow e' + i + ': a ' + m + ' b').join('\n'),
  );
  bad(base + 'object c (0,16)', 'E_COMM_CELL', 4, 1);
  bad(base + 'arrow e: a -> a', 'E_COMM_ARROW');
  bad(base + 'arrow e: a -> b bend 12\narrow f: b -> a', 'E_COMM_ARROW');
  bad(base + 'arrow e: a -> c', 'E_MATH_REF');
  bad(base + 'corner pullback a', 'E_COMM_CORNER');
  bad(base + 'object a (4,2)', 'E_MATH_DUPLICATE');
  bad(base + 'object c (0,17)', 'E_MATH_LIMIT');
  bad(base + 'arrow e: b -> a bend 49', 'E_MATH_LIMIT');
  const group = Array.from({ length: 8 }, (_, i) => 'arrow e' + i + ': a -> b').join('\n');
  ok(base + group);
  bad(base + group + '\narrow f: a -> b', 'E_MATH_LIMIT');
});
test('cover reduction retains authored IDs and verifies global/unique bounds', () => {
  const src = fixture('hasseDiagram.mmd');
  const {
    ir,
    diagnostics: [info],
  } = parse(src);
  assert.equal(ir.type, 'hasseDiagram');
  assert.equal(ir.relations.length, 5);
  assert.deepEqual(ir.covers, ['r.1', 'r.2', 'r.3', 'r.4']);
  assert.equal(info.code, 'I_HASSE_REDUCED');
  assert.equal(info.line, 6);
  bad(src.replace('hasseDiagram', 'hasseDiagram reduce off'), 'E_HASSE_TRANSITIVE_EDGE', 6, 1);
  bad(src + 'd < a', 'E_DAG_CYCLE');
  bad(src + 'a < b', 'E_MATH_DUPLICATE');
  bad(src.replace('bottom a', 'bottom c'), 'E_ORDER_BOUND');
  bad(src.replace('join(b,c) = d', 'join(b,c) = a'), 'E_ORDER_BOUND', 9, 1);
  bad('hasseDiagram\na < x\nb < x\na < y\nb < y\njoin(a,b) = x', 'E_ORDER_BOUND');
  ok('hasseDiagram\nelement a\nbottom a\ntop a');
});
test('plot splits singularities on odd/even meshes, discontinuities and interval poles', () => {
  for (const samples of [95, 96])
    for (const expr of ['1/x', 'tan(x)', '1/(x-0.123)', 'floor(x)', 'ceil(x)', 'sqrt(x)']) {
      const { ir, diagnostics } = parse(
        'mathPlot x [-2,2] y [-10,10] samples ' + samples + '\ncurve f=' + expr,
      );
      assert.equal(ir.type, 'mathPlot');
      assert.ok(
        diagnostics.some((d) => d.code === 'W_CURVE_GAP'),
        expr,
      );
      const { gap, xy } = plotGeometry(ir).meshes[0];
      if (expr.startsWith('1/')) {
        const pole = expr === '1/x' ? 0 : 0.123;
        for (let j = 1; j < gap.length; j++)
          if (xy[j * 2 - 2] <= pole && xy[2 * j] >= pole) assert.equal(gap[j], 1);
      }
    }
  const header = 'mathPlot x [-2,2] y [-3,3]\ncurve f=';
  bad(header + '1/0', 'E_PLOT_EMPTY');
  bad(header + 'abs(x)\ntangent(f,0)', 'E_MATH_DOMAIN');
  bad(header + 'x\nintegral(f,2,3)', 'E_MATH_DOMAIN');
  bad(header + 'x\ncritical(g)', 'E_MATH_REF');
  bad(header + '2^1025', 'E_PLOT_EMPTY');
  bad(header + 'x'.repeat(33), 'E_MATH_LIMIT');
});
test('Euler membership masks, transitive subset and impossible regions', () => {
  const contextual = ok('vennDiagram\nset subset\nset overlap\nsubset subset overlap\nregion subset shade');
  assert.ok(mathEquals(contextual, ok(serializeCanonical(contextual))));
  const s = 'vennDiagram\nset A\nset B\n';
  const ir = ok(s + 'region A ∩ B shade\nregion A \\ B shade\nregion A ∪ B "either"');
  assert.equal(ir.type, 'vennDiagram');
  assert.deepEqual(
    ir.regions.map((r) => r.mask),
    [8, 2, 14],
  );
  bad(s + 'A disjoint B\nregion A ∩ B shade', 'E_SET_EMPTY');
  bad(s + 'A subset B\nB subset A', 'E_SET_RELATION');
  bad(s + 'set C\nA subset B\nB subset C\nC disjoint A', 'E_SET_RELATION');
  bad(s + 'region X shade', 'E_MATH_REF');
  ok(s + 'set C\nA subset B\nB subset C\nregion B \\ A shade');
});
test('proof tree structure, group scope and discharges', () => {
  const src = fixture('proofTree.mmd');
  bad(src.replace('[1] over', '[2] over'), 'E_PROOF_MARK');
  bad(src.replace('[1] over', '[1][1] over'), 'E_PROOF_MARK');
  bad(src.replace('(a,b)', '(a,a)'), 'E_MATH_DUPLICATE');
  bad(src.replace('(a,b)', '(c,b)'), 'E_DAG_CYCLE');
  bad(src + 'assume e: "E"', 'E_MATH_REF');
  bad(src.replace('assume b:', 'assume b [1]:'), 'E_PROOF_MARK');
  ok('proofTree\nassume a: "Γ ⊢ A"\nroot a');
});
test('phase rejects duplicate settings, out-of-domain markers and work above one million', () => {
  const s = fixture('phasePortrait.mmd');
  bad(s + 'grid 4 scaled', 'E_MATH_DUPLICATE');
  bad(s + 'trajectory (3,0)', 'E_MATH_DOMAIN');
  bad(s + 'equilibrium (1,1) sink', 'E_MATH_DOMAIN');
  bad(s.replace('dy/dt = x', ''), 'E_MATH_SYNTAX');
  bad(s.replace('grid 16', 'grid 33'), 'E_MATH_LIMIT');
  bad(s.replace('steps 250', 'steps 301'), 'E_MATH_LIMIT');
  const full =
    s.replace('steps 250', 'steps 300').replace('grid 16', 'grid 32') + 'trajectory (1,0)\n'.repeat(23);
  ok(full);
  bad(full + 'trajectory (1,0)', 'E_MATH_LIMIT');
  const admitted = full.replace('-y', 'sin('.repeat(31) + 'y' + ')'.repeat(31));
  ok(admitted);
  bad(admitted.replace('dy/dt = x', 'dy/dt = +x'), 'E_MATH_LIMIT');
});
test('Markov stochastic checks reject offsetting signs before row summation', () => {
  const s = fixture('markovChain.mmd');
  const ir = ok(s);
  assert.equal(ir.type, 'markovChain');
  assert.deepEqual(projectMarkov(ir).matrix.values, [
    [0.3, 0.7],
    [0, 1],
  ]);
  bad(s.replace('0.3', '-0.3').replace('0.7', '1.3'), 'E_MARKOV_PROB', 4);
  bad(s.replace('0.3', '0.1'), 'E_ROW_STOCHASTIC', 2, 1);
  bad(s.replace('initial', 'initial initial'), 'E_MATH_DUPLICATE');
  bad(s.replace('initial', 'absorbing'), 'E_ROW_STOCHASTIC');
  bad('markovChain\nstate a', 'E_ROW_STOCHASTIC');
  bad(s.replace('p=1', 'p=1e-999'), 'E_MATH_DOMAIN');
});
test('inclusive source byte, line, label, object, state, curve and element caps', () => {
  const src = 'hasseDiagram\nelement a\n%%';
  ok(src.padEnd(65536, ' '));
  bad(src.padEnd(65537, ' '), 'E_MATH_LIMIT');
  ok('\n'.repeat(2046) + 'hasseDiagram\nelement a');
  bad('\n'.repeat(2047) + 'hasseDiagram\nelement a', 'E_MATH_LIMIT');
  const label = 'hasseDiagram\nelement a "' + '🦆'.repeat(128);
  ok(label + '"');
  bad(label + 'A"', 'E_MATH_LIMIT');
  for (const [header, n, stmt] of [
    ['hasseDiagram', 128, (i: number) => 'element a' + i],
    [
      'commutativeDiagram',
      64,
      (i: number) => 'object a' + i + ' (' + Math.floor(i / 10) + ',' + (i % 10) + ')',
    ],
    ['markovChain', 64, (i: number) => 'state a' + i + '\nedge e' + i + ': a' + i + ' -> a' + i + ' p=1'],
    ['mathPlot x [-1,1] y [-1,1] samples 16', 8, (i: number) => 'curve a' + i + '=x'],
  ] as const) {
    const s = header + '\n' + Array.from({ length: n }, (_, i) => stmt(i)).join('\n');
    ok(s);
    bad(s + '\n' + stmt(n), 'E_MATH_LIMIT');
  }
});

test('canonical text preserves binding and admits maximum-depth unary and set chains', () => {
  for (const expression of [
    '-'.repeat(31) + 'x',
    '(-x)^2',
    'x^-2',
    '(x^2)^3',
    'x^(2^3)',
    'x-(1-x)',
    'x/(1+x)',
  ]) {
    const ir = ok('mathPlot x [1,2] y [-100,100]\ncurve f=' + expression);
    assert.ok(mathEquals(ir, ok(serializeCanonical(ir))));
  }
  const set = ok('vennDiagram\nset A\nset B\nregion ' + 'A ∩ '.repeat(7) + 'B shade');
  assert.ok(mathEquals(set, ok(serializeCanonical(set))));
});

for (const { file, sha256, code, line, column } of manifest.reject) {
  test('exact negative conformance diagnostic for ' + file, () => {
    const source = fixture(file);
    assert.equal(sha256Hex(source), sha256);
    bad(source, code, line, column);
  });
}
