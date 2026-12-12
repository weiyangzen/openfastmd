import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decodeFence } from '@mallard/envelope';
import { validateWire } from '../port/index.ts';
import {
  applyDiagramSourcePatch,
  applyDocumentEdit,
  compareFingerprint,
  deepMergeMallard,
  diagramPatchToDocumentEdit,
  evaluateSavePrecondition,
  extractDiagramFences,
  MARKDOWN_POLICY_FIXTURES,
  MAX_DOCUMENT_BYTES,
  validateDocumentByteSize,
  validateDocumentExtension,
} from './index.ts';

const F3 = '`'.repeat(3);
const F4 = '`'.repeat(4);
const T3 = '~'.repeat(3);
const T4 = '~'.repeat(4);

function outsideFenceBytes(md: string, startLine: number, endLine: number): string {
  const ls = md.split('\n');
  const head = ls.slice(0, startLine);
  const tail = ls.slice(endLine - 1);
  return `${head.join('\n')}\n---\n${tail.join('\n')}`;
}

test('extractDiagramFences handles backtick/tilde lengths, info strings, nested non-diagram fences, empty fences, and unclosed fences', () => {
  const md = [
    '# Heading',
    '',
    `${F3}mermaid`,
    'graph TD',
    '  A --> B',
    F3,
    '',
    `${T4}  mallard   `,
    'tree TD',
    '  root "R"',
    '```',
    `${T4}~`,
    '',
    `${F3}js`,
    'const code = "not a diagram";',
    `${F3}mermaid`,
    'ignored inside js',
    F3,
    '',
    `${F3}mermaid extra`,
    'graph LR',
    F3,
    '',
    `${F4}markdown`,
    `${F3}mermaid`,
    'nested example',
    F3,
    F4,
    '',
    `${F3}mallard`,
    F3,
  ].join('\n');

  const extracted = extractDiagramFences(md);
  assert.equal(extracted.length, 3);

  assert.deepEqual(extracted[0], {
    index: 0,
    lang: 'mermaid',
    startLine: 3,
    endLine: 6,
    source: 'graph TD\n  A --> B',
  });
  assert.deepEqual(extracted[1], {
    index: 1,
    lang: 'mallard',
    startLine: 8,
    endLine: 12,
    source: 'tree TD\n  root "R"\n```',
  });
  assert.deepEqual(extracted[2], {
    index: 2,
    lang: 'mallard',
    startLine: 30,
    endLine: 31,
    source: '',
  });

  const unclosed = [`${T3}mermaid`, 'flowchart LR', '  x --> y'].join('\n');
  assert.deepEqual(extractDiagramFences(unclosed), [
    {
      index: 0,
      lang: 'mermaid',
      startLine: 1,
      endLine: 4,
      source: 'flowchart LR\n  x --> y',
    },
  ]);

  assert.deepEqual(extractDiagramFences(''), []);
  assert.deepEqual(extractDiagramFences('plain markdown only'), []);
});

test('deepMergeMallard merges plain objects recursively, deletes null keys, and never mutates frozen inputs', () => {
  const target = Object.freeze({
    view: 'split',
    style: Object.freeze({ preset: 'slot:neutral-wireframe', background: 'slot:neutral-paper' }),
    canvas: Object.freeze({
      nodes: Object.freeze({
        plan: Object.freeze([120, 80]),
        gate: Object.freeze([420, 80]),
      }),
      collapsed: Object.freeze(['plan']),
    }),
  });
  const patch = Object.freeze({
    view: null,
    style: Object.freeze({ background: null }),
    canvas: Object.freeze({
      nodes: Object.freeze({ plan: Object.freeze([40, 60]), gate: null }),
      matrixOrder: Object.freeze(['plan', 'gate']),
    }),
    extra: undefined,
  });

  const merged = deepMergeMallard(target, patch);
  assert.deepEqual(merged, {
    style: { preset: 'slot:neutral-wireframe' },
    canvas: {
      nodes: { plan: [40, 60] },
      collapsed: ['plan'],
      matrixOrder: ['plan', 'gate'],
    },
  });
  assert.equal('view' in merged, false);
  assert.equal('background' in (merged.style as Record<string, unknown>), false);
  assert.equal('gate' in ((merged.canvas as Record<string, unknown>).nodes as Record<string, unknown>), false);

  // Nested null deletion also applies when target lacked the parent sub-object.
  assert.deepEqual(deepMergeMallard(null, { canvas: { nodes: { a: [1, 2] }, dropped: null } }), {
    canvas: { nodes: { a: [1, 2] } },
  });

  // Mutating merged output does not affect frozen inputs.
  ((merged.canvas as Record<string, unknown>).collapsed as string[]).push('ship');
  assert.deepEqual(target.canvas.collapsed, ['plan']);

  // Prototype-named property stays an own property without mutating Object.prototype.
  const protoMerged = deepMergeMallard({}, JSON.parse('{"__proto__":{"polluted":true}}'));
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
  assert.deepEqual(Object.getOwnPropertyDescriptor(protoMerged, '__proto__')?.value, { polluted: true });

  assert.throws(() => deepMergeMallard({}, null as unknown as Record<string, unknown>));
});

test('diagramPatchToDocumentEdit updates mallard: headers, preserves sidecar/prose/other fences, and stays strictly inside the fence', () => {
  const md = [
    '# Title',
    '',
    'Leading prose stays untouched.',
    '',
    `${F3}mermaid`,
    '---',
    'title: Pipeline',
    'config:',
    '  layout: elk',
    'mallard:',
    '  sidecar: ./reserved.mallard.json',
    '  view: split',
    '  style: { preset: "slot:neutral-wireframe", background: "slot:neutral-paper" }',
    '  canvas:',
    '    nodes: { plan: [120, 80], gate: [420, 80] }',
    '---',
    'flowchart LR',
    '  %% keep body comment',
    '  plan --> gate',
    F3,
    '',
    `${F3}mallard`,
    'tree TD',
    '  root "Keep Me"',
    F3,
    '',
    'Trailing prose stays untouched.',
  ].join('\n');

  const fences = extractDiagramFences(md);
  const f0 = fences[0];
  const edit = diagramPatchToDocumentEdit(md, {
    fenceIndex: 0,
    mallard: { view: null, canvas: { nodes: { plan: [45, 95] } } },
  });

  assert.ok(edit.startLine > f0.startLine && edit.endLine <= f0.endLine);
  assert.equal(validateWire('documentEdit', edit).ok, true);

  const updated = applyDiagramSourcePatch(md, {
    fenceIndex: 0,
    mallard: { view: null, canvas: { nodes: { plan: [45, 95] } } },
  });
  assert.equal(applyDocumentEdit(md, edit), updated);

  const nextFences = extractDiagramFences(updated);
  assert.equal(nextFences[1].source, fences[1].source);
  assert.equal(
    outsideFenceBytes(updated, nextFences[0].startLine, nextFences[0].endLine),
    outsideFenceBytes(md, f0.startLine, f0.endLine),
  );

  const decoded = decodeFence(nextFences[0].source);
  assert.equal(decoded.frontmatter?.title, 'Pipeline');
  assert.equal(decoded.frontmatter?.config?.layout, 'elk');
  assert.equal('view' in (decoded.mallard ?? {}), false);
  assert.deepEqual(decoded.mallard?.canvas?.nodes, { plan: [45, 95], gate: [420, 80] });
  assert.equal(decoded.mallard?.sidecar, './reserved.mallard.json');
  assert.ok(nextFences[0].source.includes('  %% keep body comment\n  plan --> gate'));

  // Adding a mallard header to a bare second fence leaves fence 0 and prose unchanged.
  const bareEdit = diagramPatchToDocumentEdit(updated, {
    fenceIndex: 1,
    mallard: { view: 'canvas' },
  });
  const f1 = nextFences[1];
  assert.ok(bareEdit.startLine > f1.startLine && bareEdit.endLine <= f1.endLine);
  const updatedBare = applyDocumentEdit(updated, bareEdit);
  const bareFences = extractDiagramFences(updatedBare);
  assert.equal(bareFences[0].source, nextFences[0].source);
  assert.equal(decodeFence(bareFences[1].source).mallard?.view, 'canvas');
});

test('diagramPatchToDocumentEdit applies source patch first, then merges mallard, and rejects out-of-bounds patches', () => {
  const md = [
    `${F3}mallard`,
    'matrix adjacency',
    '  axes: [a, b]',
    '  sparse:',
    '    (a, b) = 1',
    F3,
    '',
    `${F3}mermaid`,
    F3,
  ].join('\n');

  const fences = extractDiagramFences(md);
  const combinedPatch = {
    fenceIndex: 0,
    source: { startLine: 4, endLine: 5, lines: ['    (a, b) = 3 "updated"'] },
    mallard: { view: 'matrix', canvas: { matrixOrder: ['b', 'a'] } },
  };
  const edit = diagramPatchToDocumentEdit(md, combinedPatch);
  assert.ok(edit.startLine > fences[0].startLine && edit.endLine <= fences[0].endLine);

  const out = applyDiagramSourcePatch(md, combinedPatch);
  const next0 = extractDiagramFences(out)[0];
  assert.ok(next0.source.includes('(a, b) = 3 "updated"'));
  assert.deepEqual(decodeFence(next0.source).mallard, {
    view: 'matrix',
    canvas: { matrixOrder: ['b', 'a'] },
  });

  // Pure source patch into an empty fence stays inside the delimiters.
  const emptyEdit = diagramPatchToDocumentEdit(md, {
    fenceIndex: 1,
    source: { startLine: 1, endLine: 2, lines: ['flowchart LR', '  a --> b'] },
  });
  assert.ok(emptyEdit.startLine > fences[1].startLine && emptyEdit.endLine <= fences[1].endLine);
  const withBody = applyDocumentEdit(md, emptyEdit);
  assert.equal(extractDiagramFences(withBody)[1].source, 'flowchart LR\n  a --> b');

  // Deleting the only line of a 1-line fence removes the line cleanly.
  const oneLine = `${F3}mermaid\ngraph TD\n${F3}`;
  const deleted = applyDiagramSourcePatch(oneLine, {
    fenceIndex: 0,
    source: { startLine: 1, endLine: 2, lines: [] },
  });
  assert.equal(deleted, `${F3}mermaid\n${F3}`);

  // Error boundaries.
  assert.throws(() => diagramPatchToDocumentEdit(md, { fenceIndex: -1, mallard: {} }));
  assert.throws(() => diagramPatchToDocumentEdit(md, { fenceIndex: 2, mallard: {} }));
  assert.throws(() => diagramPatchToDocumentEdit(md, { fenceIndex: 0 }));
  assert.throws(() =>
    diagramPatchToDocumentEdit(md, { fenceIndex: 0, mallard: null as unknown as Record<string, unknown> }),
  );
  assert.throws(() =>
    diagramPatchToDocumentEdit(md, {
      fenceIndex: 0,
      source: { startLine: 0, endLine: 1, lines: ['x'] },
    }),
  );
  assert.throws(() =>
    diagramPatchToDocumentEdit(md, {
      fenceIndex: 0,
      source: { startLine: 1, endLine: 7, lines: ['x'] },
    }),
  );
  assert.throws(() => applyDocumentEdit(md, { startLine: 3, endLine: 2, lines: [] }));
  assert.throws(() => applyDocumentEdit(md, { startLine: 0, endLine: 1, lines: [] }));
});

test('fingerprint comparison, extension/byte-size policies, and save preconditions align with MarkdownDocumentPolicy', () => {
  assert.equal(MAX_DOCUMENT_BYTES, 8 * 1024 * 1024);

  const fp = { mtimeMs: 1767225600000, byteSize: 4096 };
  assert.equal(validateWire('fingerprint', fp).ok, true);
  assert.equal(compareFingerprint(fp, { ...fp }), 'match');
  assert.equal(compareFingerprint(fp, { ...fp, mtimeMs: fp.mtimeMs + 1 }), 'conflict');
  assert.equal(compareFingerprint(fp, { ...fp, byteSize: fp.byteSize + 1 }), 'conflict');
  assert.equal(compareFingerprint({ mtimeMs: Number.NaN, byteSize: 0 }, { mtimeMs: Number.NaN, byteSize: 0 }), 'conflict');

  for (const okPath of ['doc.md', 'docs/sub.dir/README.MD', 'C:\\notes\\Plan.Md', 'a.b.md']) {
    assert.equal(validateDocumentExtension(okPath).ok, true, okPath);
  }
  for (const badPath of ['', '.', '..', '.md', 'dir/.md', 'a.md.', 'a.md/', 'a.txt', 'a.markdown', 'a.mdx', 'dir.md/file']) {
    const res = validateDocumentExtension(badPath);
    assert.equal(res.ok, false, badPath);
    assert.equal(res.code, 'unsupportedExtension', badPath);
  }

  assert.equal(validateDocumentByteSize(0).ok, true);
  assert.equal(validateDocumentByteSize(MAX_DOCUMENT_BYTES).ok, true);
  const tooBig = validateDocumentByteSize(MAX_DOCUMENT_BYTES + 1);
  assert.equal(tooBig.ok, false);
  assert.equal(tooBig.code, 'fileTooLarge');
  assert.equal(validateDocumentByteSize(-1).code, 'invalidByteSize');
  assert.equal(validateDocumentByteSize(1.5).code, 'invalidByteSize');

  assert.ok(MARKDOWN_POLICY_FIXTURES.length >= 10);
  for (const fx of MARKDOWN_POLICY_FIXTURES) {
    assert.equal(
      compareFingerprint(fx.input.expectedFingerprint, fx.input.currentFingerprint),
      fx.expected.comparison,
      fx.name,
    );
    const actual = evaluateSavePrecondition(fx.input);
    assert.deepEqual(
      { ok: actual.ok, status: actual.status, policyError: actual.policyError },
      { ok: fx.expected.ok, status: fx.expected.status, policyError: fx.expected.policyError },
      fx.name,
    );
  }

  // Path is optional when host already resolved document identity.
  assert.deepEqual(
    evaluateSavePrecondition({ expectedFingerprint: fp, currentFingerprint: fp, byteSize: 1024 }),
    { ok: true, status: 'ready', policyError: null },
  );
});
