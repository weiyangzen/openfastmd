import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { isMathIR, sha256Hex } from '@mallard/core';
import { compileDiagramScene, sceneDigest } from '@mallard/scene';
import {
  parse,
  serialize,
  createMallardDialectTable,
  mathIds,
  diagramIds,
  topologyIds,
  mermaidIds,
  renderMathToSvg,
  renderDiagramToSvg,
  renderSceneToSvg,
  hasZeroChroma,
} from './index.ts';
import { runMallardCli } from './cli.ts';
import { markovLinkage, stageMarkovPatch } from './markov.ts';

const path = (f: string) => fileURLToPath(new URL('../../conformance/math/' + f, import.meta.url));
const manifest = JSON.parse(readFileSync(path('manifest.json'), 'utf8'));
const hash = (s: string) => createHash('sha256').update(s).digest('hex');
const cli = fileURLToPath(new URL('./cli.ts', import.meta.url));
const table = createMallardDialectTable();

test('45 distinct IDs and legacy 38-key routing remain independent of math', () => {
  assert.equal(new Set(diagramIds).size, 45);
  assert.deepEqual([...diagramIds], [...mermaidIds, ...topologyIds, ...mathIds]);
  assert.equal(mathIds.length, 7);
  for (const codec of [table.mermaid!, table.mallard!]) {
    assert.equal(codec.parse('hasse TD\na --> b').ir.type, 'dag');
    const venn = codec.parse('venn\n  set A\n  set B\n  union A,B["both"]');
    assert.equal(venn.ir.type, 'venn');
    assert.ok(venn.diagnostics.some((d) => d.message.includes('venn-beta')));
  }
  const legacy = readFileSync(path('../topology/searchTree/valid/003-proof.mmd'), 'utf8');
  assert.equal(parse(legacy).ir.type, 'searchTree');
  assert.equal(serialize(parse(legacy).ir), legacy);
  assert.equal(parse('MathPlot\ncurve f=x').ir.type, 'opaque');
  assert.equal(parse('%% mathPlot\nhasse TD\na --> b').ir.type, 'dag');
  const bad = parse('mathPlot\nwrong');
  assert.equal(bad.ir.type, 'invalidMath');
  assert.equal(bad.diagnostics[0].code, 'E_MATH_SYNTAX');
  assert.equal(serialize(bad.ir), 'mathPlot\nwrong');
});
for (const f of manifest.fixtures) {
  test(f.type + ' CLI render equals scoped library SVG and pinned geometry', () => {
    const source = readFileSync(path(f.file), 'utf8');
    assert.equal(table.mermaid!.parse(source).ir.type, f.type === 'proofTree' ? 'searchTree' : 'opaque');
    const { ir } = table.mallard!.parse(source);
    assert.equal(ir.type, f.type);
    assert.ok(isMathIR(ir));
    assert.equal(serialize(ir), source);
    const scene = compileDiagramScene(ir),
      digest = sceneDigest(scene);
    assert.equal(digest, f.sceneSha256);
    const svg = renderMathToSvg(ir);
    assert.equal(hash(svg), f.svgSha256);
    assert.equal(renderDiagramToSvg(ir), svg);
    assert.equal(
      execFileSync(process.execPath, ['--experimental-strip-types', cli, 'render', path(f.file)], {
        encoding: 'utf8',
      }),
      svg + '\n',
    );
    const dark = renderSceneToSvg(scene, { polarity: 'dark' });
    assert.notEqual(svg, dark);
    assert.equal(sceneDigest(scene), digest);
    for (const xml of [svg, dark]) {
      assert.equal(hasZeroChroma(xml), true);
      assert.ok(xml.startsWith('<svg') && xml.endsWith('</svg>'));
      assert.doesNotMatch(xml, /<script|foreignObject|data-pick|tabindex|\bon\w+=|\bhref=/i);
      const ids = [...xml.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
      assert.equal(new Set(ids).size, ids.length);
      assert.ok(ids.length > 0 && ids.every((id) => /^s[a-f0-9]{32}-i\d+-d\d+$/.test(id)));
      for (const [, ref] of xml.matchAll(/url\(#([^)]+)\)/g)) assert.ok(ids.includes(ref));
    }
  });
}
test('two equal fences in a document have disjoint scoped definitions and live hit targets', () => {
  const source = readFileSync(path('vennDiagram.mmd'), 'utf8');
  const { ir } = parse(source);
  assert.ok(isMathIR(ir));
  const sink = new Set<string>();
  const draw = (occurrence: number) =>
    renderMathToSvg(ir, {
      sink,
      scope: { documentDigest: sha256Hex(source), fence: 2, occurrence, view: 'single' },
      target: { mode: 'live', selected: ['A'] },
    });
  const x = draw(0),
    y = draw(1);
  assert.match(x, /<pattern/);
  assert.match(y, /data-pick=/);
  const ids = [...(x + y).matchAll(/\bid="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(ids.length, new Set(ids).size);
  assert.throws(() => draw(1), /Duplicate scope/);
});
test('matrix command uses direct P, malformed math exits nonzero without partial SVG', async () => {
  const args = { stdout: '', stderr: '' };
  const output = {
    stdout: (s: string) => {
      args.stdout += s;
    },
    stderr: (s: string) => {
      args.stderr += s;
    },
  };
  const code = await runMallardCli(['matrix', path('markovChain.mmd'), '--json'], output);
  assert.equal(code, 0);
  assert.equal(JSON.parse(args.stdout).kind, 'transition');
  args.stdout = '';
  assert.equal(
    await runMallardCli(['render', 'bad'], {
      ...output,
      readFile: () => 'markovChain\nstate a\nedge e: a -> a p=-1',
    }),
    1,
  );
  assert.match(args.stderr, /E_MARKOV_PROB/);
  assert.equal(args.stdout, '');
});

test('all valid legacy topology fixtures render through the neutral adapter', () => {
  const original = JSON.parse(readFileSync(path('../manifest.json'), 'utf8'));
  const families = Object.values(original.topology) as { valid: string[] }[];
  assert.equal(families.length, 8);
  for (const { valid } of families) {
    assert.ok(valid.length > 0);
    for (const file of valid) {
      const { ir, diagnostics } = parse(readFileSync(path('../' + file), 'utf8'));
      assert.ok(!diagnostics.some((d) => d.severity === 'error'), file);
      assert.ok(ir.type !== 'opaque' && ir.type !== 'invalidMath', file);
      const svg = renderDiagramToSvg(ir);
      assert.ok(svg.endsWith('</svg>') && hasZeroChroma(svg), file);
    }
  }
});

test('Markov linkage and atomic edits preserve comments, CRLF, selection and explicit zero edges', () => {
  const source = readFileSync(path('markovChain.mmd'), 'utf8')
    .replace('0.3', '0.3 %% keep')
    .replaceAll('\n', '\r\n');
  const { ir } = parse(source);
  assert.ok(isMathIR(ir) && ir.type === 'markovChain');
  const snapshot = { source, writable: true, epoch: 5 };
  const projection = markovLinkage(ir, ['B', 'A']);
  assert.deepEqual(projection.cellOfEdge('stay'), { rowId: 'A', colId: 'A' });
  assert.deepEqual(projection.select('B', 'A'), [
    { type: 'highlightEdges', edgeIds: [] },
    { type: 'highlightSourceSpans', spans: [] },
  ]);
  assert.equal(projection.selectEdge('stay')!.spans[0].start.line, 4);
  const changes = [
    { rowId: 'A', colId: 'A', weight: 0.2 },
    { rowId: 'A', colId: 'B', weight: 0.8 },
  ];
  assert.throws(() => stageMarkovPatch(ir, changes.slice(0, 1), snapshot, 5), /E_ROW_STOCHASTIC/);
  assert.throws(() => stageMarkovPatch(ir, changes, snapshot, 4), /STALE/);
  assert.throws(() => stageMarkovPatch(ir, changes, { ...snapshot, source: source + ' ' }, 5), /STALE/);
  assert.throws(() => stageMarkovPatch(ir, changes, { ...snapshot, writable: false }, 5), /READ_ONLY/);
  const result = stageMarkovPatch(ir, changes, snapshot, 5);
  assert.equal(result.source, source.replace('0.3', '0.2').replace('0.7', '0.8'));
  assert.deepEqual([result.patch.startLine, result.patch.endLine], [4, 6]);
  assert.equal(serialize(ir), source);
  const created = stageMarkovPatch(ir, [{ rowId: 'B', colId: 'A', weight: 0, create: true }], snapshot, 5);
  assert.match(created.source, /B -> A p=0\r\n$/);
  assert.equal(created.projection.cells[1][0].edgeIds.length, 1);
});
test('parallel transitions require explicit per-edge edits and preserve individual source picks', () => {
  const source = 'markovChain\nstate a\nedge x: a -> a p=0.2\nedge y: a -> a p=0.8';
  const { ir } = parse(source);
  assert.ok(isMathIR(ir) && ir.type === 'markovChain');
  const cell = { rowId: 'a', colId: 'a', weight: 1 },
    snapshot = { source, writable: true, epoch: 0 };
  assert.throws(() => stageMarkovPatch(ir, [cell], snapshot, 0), /E_MARKOV_PROB/);
  const result = stageMarkovPatch(ir, [{ ...cell, probabilities: { x: '0', y: '1' } }], snapshot, 0);
  assert.deepEqual(result.projection.cells[0][0].edgeIds, ['x', 'y']);
  assert.equal(result.projection.selectEdge('y')!.spans[0].start.line, 4);
  assert.equal(result.source.endsWith('p=1'), true);
});
