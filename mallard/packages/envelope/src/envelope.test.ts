import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  decodeFence,
  encodeFence,
  extractAccessibilityMetadata,
  extractInitDirectives,
  parseYaml,
  parseYamlDocument,
  stringifyYaml,
  stripMallardFrontmatter,
} from './index.ts';

const SAMPLE_FENCE = [
  '---',
  '# keep leading comment',
  'title: Agent Plan',
  'config:',
  '  layout: elk',
  '  theme: base',
  'mallard:',
  '  view: split',
  '  style: { preset: "slot:neutral-wireframe", background: "slot:neutral-paper" }',
  '  canvas:',
  '    nodes: { plan: [120, 80], gate: [420, 80] }',
  '    collapsed: [plan]',
  '    matrixOrder: [plan, gate]',
  '---',
  '%%{init: {"flowchart": {"curve": "linear"}}}%%',
  'flowchart LR',
  '  accTitle: Release pipeline',
  '  accDescr: Plan, build and publish',
  '  %% body comment',
  '  plan[Draft Plan] --> gate{Human Gate}',
].join('\n');

test('decodeFence extracts frontmatter, config, mallard, init, accTitle, accDescr, and keyword', () => {
  const d = decodeFence(SAMPLE_FENCE);
  assert.equal(d.frontmatter?.title, 'Agent Plan');
  assert.equal(d.frontmatter?.config?.layout, 'elk');
  assert.equal(d.frontmatter?.config?.theme, 'base');
  assert.equal(d.mallard?.view, 'split');
  assert.deepEqual(d.mallard?.style, {
    preset: 'slot:neutral-wireframe',
    background: 'slot:neutral-paper',
  });
  assert.deepEqual(d.mallard?.canvas?.nodes, { plan: [120, 80], gate: [420, 80] });
  assert.deepEqual(d.mallard?.canvas?.collapsed, ['plan']);
  assert.deepEqual(d.mallard?.canvas?.matrixOrder, ['plan', 'gate']);
  assert.deepEqual(d.init, { flowchart: { curve: 'linear' } });
  assert.equal(d.accTitle, 'Release pipeline');
  assert.equal(d.accDescr, 'Plan, build and publish');
  assert.equal(d.keyword, 'flowchart');
  assert.deepEqual(d.diagnostics, []);
});

test('encodeFence(decodeFence(text)) is byte-identical across diverse fences including CRLF and comments', () => {
  const cases = [
    SAMPLE_FENCE,
    'flowchart LR\n  %% plain\n  a --> b',
    '---\r\ntitle: CRLF Test\r\nmallard:\r\n  view: canvas\r\n---\r\n%%{init: {\r\n  "theme": "base"\r\n}}%%\r\n  graph TD\r\n  a --> b',
    '---\n---\nmatrix dsm\n  axes: [a, b]',
    '%% comment only\n',
    '---\ntitle: Unclosed frontmatter\nflowchart LR\n  a --> b',
    '',
  ];
  for (const text of cases) {
    assert.equal(encodeFence(decodeFence(text)), text);
  }
});

test('minimal frontmatter rewrite updates only mallard: and leaves comments, config, and body byte-identical', () => {
  const d = decodeFence(SAMPLE_FENCE);
  const next = encodeFence({
    ...d,
    mallard: {
      ...d.mallard,
      view: 'canvas',
      canvas: { nodes: { plan: [10, 20], gate: [30, 40] } },
    },
  });

  const bodyAnchor = '\n---\n';
  const origBody = SAMPLE_FENCE.slice(SAMPLE_FENCE.indexOf(bodyAnchor) + bodyAnchor.length);
  const nextBody = next.slice(next.indexOf(bodyAnchor) + bodyAnchor.length);
  assert.equal(nextBody, origBody);

  assert.ok(next.includes('# keep leading comment\ntitle: Agent Plan\nconfig:\n  layout: elk\n  theme: base\n'));
  const redecoded = decodeFence(next);
  assert.equal(redecoded.mallard?.view, 'canvas');
  assert.deepEqual(redecoded.mallard?.canvas?.nodes, { plan: [10, 20], gate: [30, 40] });

  // Adding mallard: to a fence without frontmatter prepends a new YAML frontmatter header.
  const bare = '%% comment\nbehaviorTree TD\n  root: seq "Run"';
  const withHeader = encodeFence({ ...decodeFence(bare), mallard: { view: 'split' } });
  assert.ok(withHeader.startsWith('---\nmallard:\n'));
  assert.ok(withHeader.endsWith(bare));
  assert.equal(decodeFence(withHeader).mallard?.view, 'split');

  // Appending mallard: to existing frontmatter without mallard: preserves existing header lines.
  const noMallard = '---\ntitle: Only Title\nconfig:\n  layout: dagre\n---\nflowchart TD\n  a --> b';
  const appended = encodeFence({ ...decodeFence(noMallard), mallard: { view: 'matrix' } });
  assert.ok(appended.startsWith('---\ntitle: Only Title\nconfig:\n  layout: dagre\nmallard:\n'));
  assert.equal(decodeFence(appended).mallard?.view, 'matrix');

  // Setting mallard: null removes only the mallard: block (or whole header when mallard: was sole key).
  const cleared = encodeFence({ ...decodeFence(withHeader), mallard: null });
  assert.equal(cleared, bare);
});

test('mallard.sidecar emits W_SIDECAR_RESERVED and stays verbatim even when sibling mallard keys change', () => {
  const src = [
    '---',
    'title: With Sidecar',
    'mallard:',
    '  sidecar: ./plan.mallard.json',
    '  view: split',
    '---',
    'flowchart LR',
    '  a --> b',
  ].join('\n');

  const d = decodeFence(src);
  assert.equal(d.diagnostics.length, 1);
  assert.equal(d.diagnostics[0].code, 'W_SIDECAR_RESERVED');
  assert.equal(d.diagnostics[0].severity, 'warning');
  assert.equal(d.diagnostics[0].line, 4);
  assert.equal(d.diagnostics[0].column, 3);
  assert.equal(encodeFence(d), src);

  // Even if caller updates sibling key or omits sidecar in next mallard object, sidecar stays verbatim.
  const updatedSibling = encodeFence({ ...d, mallard: { ...d.mallard, view: 'canvas' } });
  assert.ok(updatedSibling.includes('  sidecar: ./plan.mallard.json'));
  assert.equal(decodeFence(updatedSibling).mallard?.view, 'canvas');

  const omittedSidecar = encodeFence({ ...d, mallard: { view: 'matrix' } });
  assert.ok(omittedSidecar.includes('  sidecar: ./plan.mallard.json'));
  assert.equal(decodeFence(omittedSidecar).mallard?.sidecar, './plan.mallard.json');
});

test('stripMallardFrontmatter removes only mallard: and drops header when mallard: was the only key', () => {
  const onlyMallard = '---\nmallard:\n  view: split\n---\nflowchart LR\n  a --> b';
  assert.equal(stripMallardFrontmatter(onlyMallard), 'flowchart LR\n  a --> b');

  const mixed = '---\ntitle: Agent Plan\nmallard:\n  view: split\nconfig:\n  layout: elk\n---\nflowchart LR\n  a --> b';
  assert.equal(
    stripMallardFrontmatter(mixed),
    '---\ntitle: Agent Plan\nconfig:\n  layout: elk\n---\nflowchart LR\n  a --> b',
  );

  const untouched = '---\ntitle: Plain\n---\nflowchart LR\n  a --> b';
  assert.equal(stripMallardFrontmatter(untouched), untouched);
});

test('extractInitDirectives handles JSON5 single quotes, multi-line objects, and multiple directives', () => {
  const body = [
    "%%{init: { 'theme': 'base', flowchart: { curve: 'linear', }, }}%%",
    '%%{init: {',
    '  "themeVariables": { "primaryColor": "#ffffff" }',
    '}}%%',
    'flowchart LR',
    '  a --> b',
  ].join('\n');

  const res = extractInitDirectives(body, 1);
  assert.deepEqual(res.diagnostics, []);
  assert.deepEqual(res.init, {
    theme: 'base',
    flowchart: { curve: 'linear' },
    themeVariables: { primaryColor: '#ffffff' },
  });
});

test('extractAccessibilityMetadata handles single-line, no-space, and multi-line accDescr blocks', () => {
  const body = [
    'flowchart LR',
    '  %% accTitle: ignored comment',
    '  accTitle: Main Flow',
    '  accDescr {',
    '    Line one of description.',
    '    Line two of description.',
    '  }',
    '  a --> b',
  ].join('\n');
  assert.deepEqual(extractAccessibilityMetadata(body), {
    accTitle: 'Main Flow',
    accDescr: 'Line one of description.\nLine two of description.',
  });

  const noSpace = 'stateDiagram\n  accTitle: State Title\n  accDescr:No space after colon\n  s1 --> s2';
  assert.deepEqual(extractAccessibilityMetadata(noSpace), {
    accTitle: 'State Title',
    accDescr: 'No space after colon',
  });
});

test('yaml subset parser and serializer support sequences, nested mappings, quoted scalars, and block scalars', () => {
  const yaml = [
    'title: "Quoted: Title"',
    "quotedSingle: 'it''s fine'",
    'flag: true',
    'count: 42',
    'emptyVal: null',
    'items:',
    '  - alpha',
    '  - name: beta',
    '    weight: 2.5',
    'notes: |',
    '  line 1',
    '  line 2',
  ].join('\n');

  const parsed = parseYaml(yaml);
  assert.deepEqual(parsed, {
    title: 'Quoted: Title',
    quotedSingle: "it's fine",
    flag: true,
    count: 42,
    emptyVal: null,
    items: ['alpha', { name: 'beta', weight: 2.5 }],
    notes: 'line 1\nline 2',
  });

  const serialized = stringifyYaml(parsed);
  assert.deepEqual(parseYaml(serialized), {
    ...parsed,
    notes: 'line 1\nline 2',
  });

  // Prototype keys are handled safely without polluting Object.prototype.
  const doc = parseYamlDocument(['__proto__: safe', 'title: ok'], 1);
  assert.equal(Object.getOwnPropertyDescriptor(doc.data, '__proto__')?.value, 'safe');
  assert.equal(({} as Record<string, unknown>).polluted, undefined);
});
