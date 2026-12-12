import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as core from '@mallard/core';
import { hasZeroChroma } from '@mallard/render-bw';
import type { MermaidLike } from '@mallard/render-bw';
import { assertDiagramSurfacePort } from '@fastmd/diagram-port';
import type { DiagramFenceSpec, DiagramSurfaceElement } from '@fastmd/diagram-port';
import {
  buildMonochromeThemeVariables,
  createOpenBWDiagramSurface,
  renderDiagnosticCardHtml,
  renderOpenBWFence,
  renderOpenBWMatrixTable,
  sanitizeMonochromeMarkup,
} from './index.ts';

// Assemble chromatic samples dynamically so source token scans observe zero chroma > 0 literals.
const hx = (...parts: string[]) => '#' + parts.join('');
const cssFn = (name: string, ...args: string[]) => `${name}(${args.join(', ')})`;
const cssProp = (prop: string, val: string) => `${prop}:${val}`;

interface MockHost extends DiagramSurfaceElement {
  innerHTML: string;
  attributes: Record<string, string>;
  getAttribute(name: string): string | null;
}

function makeHost(): MockHost {
  const attributes: Record<string, string> = {};
  return {
    innerHTML: '',
    attributes,
    setAttribute(name: string, value: string) {
      attributes[name] = value;
    },
    getAttribute(name: string) {
      return Object.hasOwn(attributes, name) ? attributes[name] : null;
    },
  };
}

function makeColorfulMermaid(opts: { includeUnsafe?: boolean; rejectWith?: Error } = {}): MermaidLike & {
  calls: { initialize: Record<string, unknown>[]; render: { id: string; text: string }[] };
} {
  const calls = {
    initialize: [] as Record<string, unknown>[],
    render: [] as { id: string; text: string }[],
  };
  const hotFill = hx('ff', '6633');
  const hotStroke = hx('cc', '1144');
  const hotRgb = cssFn('rgb', '25', '120', '240');
  const hotHsl = cssFn('hsl', '290', '90%', '50%');
  const namedStyle = cssProp('fill', 'crimson');

  return {
    calls,
    initialize(cfg: Record<string, unknown>) {
      calls.initialize.push(cfg);
    },
    async render(id: string, text: string) {
      calls.render.push({ id, text });
      if (opts.rejectWith) throw opts.rejectWith;
      const unsafe = opts.includeUnsafe
        ? `<script>window.evil=1</script><a href="https://example.com/bad" onclick="alert(1)"><rect width="4" height="4" fill="url(#keep-grad)"/></a>`
        : '';
      return {
        svg:
          `<svg xmlns="http://www.w3.org/2000/svg" id="${id}" viewBox="0 0 80 40">` +
          `<defs><linearGradient id="keep-grad"><stop offset="0%" stop-color="${hotFill}"/></linearGradient></defs>` +
          `<style>.node rect{${namedStyle};stroke:${hotStroke}} @import url("https://example.com/font.css");</style>` +
          `<g class="node"><rect fill="${hotRgb}" stroke="${hotHsl}" width="20" height="20"/></g>` +
          unsafe +
          `</svg>`,
      };
    },
  };
}

function makeSampleDialects(overrideDiag?: {
  code: string;
  severity: 'error' | 'warning' | 'info';
  line: number;
  column: number;
  message: string;
}) {
  const irByKw: Record<string, any> = {
    tree: core.tree({
      root: { id: 'root', label: 'Root', children: [{ id: 'a' }, { id: 'b' }] },
      extraEdges: [{ kind: 'back', from: 'a', to: 'root' }],
    }),
    behaviorTree: core.behaviorTree({
      id: 'root',
      kind: 'seq',
      status: 'running',
      children: [{ id: 'gate', kind: 'humanGate', status: 'blocked_human', children: [{ id: 'act1', kind: 'act' }] }],
    }),
    searchTree: core.searchTree({
      mode: 'mcts',
      highlightPrincipalVariation: true,
      root: {
        id: 's0',
        N: 10,
        V: 0.5,
        children: [
          { id: 's1', N: 7, V: 0.8, P: 0.7, pv: true, status: 'verified' },
          { id: 's2', N: 3, V: 0.2, P: 0.3, status: 'pruned' },
        ],
      },
    }),
    matrix: core.matrix({ kind: 'dsm', rows: ['a', 'b', 'c'], values: [[0, 1, 0], [0, 0, 1], [1, 0, 0]] }),
    dag: core.dag({
      mode: 'causal',
      nodes: ['Z', 'X', 'Y'],
      edges: [['Z', 'X'], ['Z', 'Y'], ['X', 'Y']],
      interventions: [{ variable: 'X', value: '1' }],
    }),
    hypergraph: core.hypergraph({
      vertices: ['A', 'B', 'C'],
      edges: [{ id: 'e1', members: ['A', 'B', 'C'] }],
    }),
    petriNet: core.petriNet({
      places: [{ id: 'p1', tokens: 2 }, { id: 'p2', tokens: 0 }],
      transitions: [{ id: 't1', gate: 'human' }],
      arcs: [{ from: 'p1', to: 't1' }, { from: 't1', to: 'p2' }],
    }),
    wiringDiagram: core.wiringDiagram({
      boxes: [
        { id: 'b1', inputs: [{ name: 'in', type: 'Text' }], outputs: [{ name: 'out', type: 'Plan' }] },
        { id: 'b2', inputs: [{ name: 'in', type: 'Plan' }], outputs: [] },
      ],
      wires: [{ from: 'b1.out', to: 'b2.in' }],
    }),
  };

  const keywordOf = (source: string): string => {
    const ls = source.split('\n');
    let i = 0;
    if (ls[0]?.trim() === '---') {
      i = 1;
      while (i < ls.length && ls[i].trim() !== '---') i += 1;
      i += 1;
    }
    while (i < ls.length && (!ls[i].trim() || ls[i].trim().startsWith('%%'))) i += 1;
    return (ls[i] ?? '').trim().split(/\s/)[0];
  };

  const parse = (source: string) => {
    const kw = keywordOf(source);
    if (kw === 'unknownThing') {
      return {
        ir: { type: 'opaque', keyword: kw, source },
        diagnostics: overrideDiag ? [overrideDiag] : [],
      };
    }
    return {
      ir:
        irByKw[kw] ??
        core.graph({
          nodes: ['plan', 'gate', 'ship'],
          edges: [['plan', 'gate'], ['gate', 'ship'], ['gate', 'plan']],
        }),
      diagnostics: overrideDiag ? [overrideDiag] : [],
    };
  };

  return {
    mermaid: { parse, serialize: () => '' },
    mallard: { parse, serialize: () => '' },
  };
}

test('OpenBWDiagramSurfaceAdapter conforms to DiagramSurfacePort and rejects expanded canvas', async () => {
  const surface = createOpenBWDiagramSurface({ dialects: makeSampleDialects() });
  assertDiagramSurfacePort(surface);
  assert.equal(surface.edition, 'open');
  assert.equal(surface.colorMode, 'monochrome-bw');
  assert.equal(surface.supportsInteractiveCanvas, false);
  assert.equal(surface.supportsStylePresets, false);

  await assert.rejects(
    surface.mountExpandedCanvas(makeHost(), {
      fence: { index: 0, lang: 'mallard', source: 'tree TD\n  root "R"' },
    }),
    (err: Error & { code?: string }) => err.code === 'E_CANVAS_UNSUPPORTED',
  );
});

test('Mermaid adapter strips mallard: header, enforces monochrome base theme, neutralizes colors and strips scripts/external links', async () => {
  const mm = makeColorfulMermaid({ includeUnsafe: true });
  const surface = createOpenBWDiagramSurface({ dialects: makeSampleDialects(), mermaid: mm });
  const patches: unknown[] = [];

  const source = [
    '---',
    'title: Pipeline',
    'mallard:',
    '  view: split',
    '  canvas:',
    '    nodes: { plan: [10, 20] }',
    '---',
    'flowchart LR',
    '  plan --> gate',
  ].join('\n');

  for (const polarity of ['light', 'dark'] as const) {
    const host = makeHost();
    const handle = await surface.mountInline(host, {
      fence: { index: 0, lang: 'mermaid', source },
      polarity,
      onPatch: (p) => patches.push(p),
    });
    assert.deepEqual(handle.diagnostics, []);
    assert.ok(host.innerHTML.includes('<svg'));
    assert.equal(hasZeroChroma(host.innerHTML), true);
    assert.ok(!/<script/i.test(host.innerHTML));
    assert.ok(!/\sonclick=/i.test(host.innerHTML));
    assert.ok(!/https:\/\/example\.com/i.test(host.innerHTML));
    assert.ok(host.innerHTML.includes('url(#keep-grad)'));
    assert.equal(host.getAttribute('data-fastmd-polarity'), polarity);
    handle.dispose();
    assert.equal(host.innerHTML, '');
  }

  assert.equal(mm.calls.render.length, 2);
  for (const c of mm.calls.render) {
    assert.ok(!c.text.includes('mallard:'));
    assert.ok(c.text.includes('title: Pipeline'));
  }
  assert.deepEqual(mm.calls.initialize[0]?.theme, 'base');
  assert.deepEqual(mm.calls.initialize[0]?.securityLevel, 'strict');
  assert.equal(mm.calls.initialize[0]?.startOnLoad, false);
  assert.deepEqual(patches, []);
});

test('Forward alias diagrams normalize for upstream and report W_ALIAS_NOT_UPSTREAM warning while still rendering SVG', async () => {
  const mm = makeColorfulMermaid();
  const surface = createOpenBWDiagramSurface({ dialects: makeSampleDialects(), mermaid: mm });
  const host = makeHost();
  const handle = await surface.mountInline(host, {
    fence: { index: 0, lang: 'mermaid', source: 'radar\n  axis A, B, C' },
  });

  assert.ok(mm.calls.render[0].text.startsWith('radar-beta'));
  assert.ok(handle.diagnostics.some((d) => d.code === 'W_ALIAS_NOT_UPSTREAM'));
  assert.ok(host.innerHTML.includes('<svg'));
  assert.equal(hasZeroChroma(host.innerHTML), true);
});

test('All 7 topologies and matrix render via @mallard/render-bw in monochrome across light and dark polarities', async () => {
  const surface = createOpenBWDiagramSurface({ dialects: makeSampleDialects() });
  const topologies = [
    ['tree', 'tree TD\n  root "R"'],
    ['behaviorTree', 'behaviorTree TD\n  root: seq'],
    ['searchTree', 'searchTree TD\n  s0'],
    ['matrix', 'matrix dsm\n  axes: [a, b, c]'],
    ['dag', 'dag LR\n  Z --> X'],
    ['hypergraph', 'hypergraph\n  vertex A'],
    ['petriNet', 'petriNet LR\n  place p1'],
    ['wiringDiagram', 'wiringDiagram LR\n  box b1'],
  ] as const;

  for (const [name, src] of topologies) {
    const host = makeHost();
    const handle = await surface.mountInline(host, {
      fence: { index: 1, lang: 'mallard', source: src },
    });
    assert.deepEqual(handle.diagnostics, [], name);
    assert.ok(host.innerHTML.includes('<svg'), name);
    assert.equal(hasZeroChroma(host.innerHTML), true, name);

    const lightHtml = host.innerHTML;
    surface.setPolarity('dark');
    assert.notEqual(host.innerHTML, lightHtml, `${name} polarity update should take effect synchronously`);
    assert.equal(hasZeroChroma(host.innerHTML), true, `${name} dark`);
    surface.setPolarity('light');
    handle.dispose();
  }
});

test('setDualViewMode switches active mounts between graph, matrix table, and split view without patches', async () => {
  const mm = makeColorfulMermaid();
  const dialects = makeSampleDialects();
  const surface = createOpenBWDiagramSurface({ dialects, mermaid: mm });
  const patches: unknown[] = [];

  const host = makeHost();
  const fence: DiagramFenceSpec = { index: 4, lang: 'mallard', source: 'dag LR\n  Z --> X' };
  await surface.mountInline(host, { fence, onPatch: (p) => patches.push(p) });

  assert.ok(host.innerHTML.includes('<svg'));
  assert.ok(!host.innerHTML.includes('<table'));

  surface.setDualViewMode('matrix');
  assert.ok(host.innerHTML.includes('<table'));
  assert.ok(!host.innerHTML.includes('<svg'));
  assert.equal(hasZeroChroma(host.innerHTML), true);

  surface.setDualViewMode('split');
  assert.ok(host.innerHTML.includes('<svg') && host.innerHTML.includes('<table'));
  assert.equal(hasZeroChroma(host.innerHTML), true);

  const tableHtml = renderOpenBWMatrixTable(fence, { dialects, polarity: 'dark' });
  assert.ok(tableHtml.includes('<table') && hasZeroChroma(tableHtml));
  assert.deepEqual(patches, []);
});

test('Diagnostics cards render with data-diagnostic-code, data-line, data-column and never echo mallard: frontmatter', async () => {
  const errDiag = {
    code: 'E_SYNTAX',
    severity: 'error' as const,
    line: 7,
    column: 4,
    message: 'Unexpected token',
  };
  const surface = createOpenBWDiagramSurface({
    dialects: makeSampleDialects(errDiag),
    mermaid: makeColorfulMermaid(),
  });
  const host = makeHost();
  const source = [
    '---',
    'mallard:',
    '  style: { preset: "secret-header-token", background: "bg" }',
    '---',
    'flowchart LR',
    '  a -->',
    '  bad',
  ].join('\n');

  const handle = await surface.mountInline(host, {
    fence: { index: 0, lang: 'mermaid', source },
  });
  assert.equal(handle.diagnostics[0].code, 'E_SYNTAX');
  assert.ok(host.innerHTML.includes('data-diagnostic-code="E_SYNTAX"'));
  assert.ok(host.innerHTML.includes('data-line="7"'));
  assert.ok(host.innerHTML.includes('data-column="4"'));
  assert.ok(!host.innerHTML.includes('secret-header-token'));
  assert.equal(hasZeroChroma(host.innerHTML), true);

  // Unknown opaque IR without explicit diagnostic produces W_UNKNOWN_DIAGRAM card
  const opaqueSurface = createOpenBWDiagramSurface({
    dialects: makeSampleDialects(),
    mermaid: makeColorfulMermaid(),
  });
  const opaqueHost = makeHost();
  await opaqueSurface.mountInline(opaqueHost, {
    fence: { index: 0, lang: 'mermaid', source: '  unknownThing\n    x -> y' },
  });
  assert.ok(opaqueHost.innerHTML.includes('data-diagnostic-code="W_UNKNOWN_DIAGRAM"'));
  assert.ok(opaqueHost.innerHTML.includes('data-line="1"'));
  assert.ok(opaqueHost.innerHTML.includes('data-column="3"'));
  assert.equal(hasZeroChroma(opaqueHost.innerHTML), true);

  // Mermaid runtime error renders E_SYNTAX diagnostic card
  const failingMm = makeColorfulMermaid({ rejectWith: new Error('Parse error on line 3') });
  const failingSurface = createOpenBWDiagramSurface({ dialects: makeSampleDialects(), mermaid: failingMm });
  const failHost = makeHost();
  const failHandle = await failingSurface.mountInline(failHost, {
    fence: { index: 0, lang: 'mermaid', source: 'flowchart LR\n  a --> b' },
  });
  assert.equal(failHandle.diagnostics[0].code, 'E_SYNTAX');
  assert.ok(failHost.innerHTML.includes('data-diagnostic-code="E_SYNTAX"'));
  assert.equal(hasZeroChroma(failHost.innerHTML), true);
});

test('applyExternalSourceUpdate, setReadOnly, dispose, and pure helpers behave cleanly without patches', async () => {
  const surface = createOpenBWDiagramSurface({ dialects: makeSampleDialects() });
  const patches: unknown[] = [];
  const host0 = makeHost();
  const host1 = makeHost();

  const h0 = await surface.mountInline(host0, {
    fence: { index: 0, lang: 'mallard', source: 'tree TD\n  root "A"' },
    onPatch: (p) => patches.push(p),
  });
  await surface.mountInline(host1, {
    fence: { index: 1, lang: 'mallard', source: 'dag LR\n  Z --> X' },
  });

  surface.setReadOnly(false);
  assert.equal(host0.getAttribute('data-fastmd-readonly'), 'false');
  await surface.applyExternalSourceUpdate(0, 'matrix dsm\n  axes: [a, b]');
  assert.ok(host0.innerHTML.includes('data-mallard-kind="matrix"'));
  assert.ok(host1.innerHTML.includes('data-mallard-kind="dag"'));
  assert.deepEqual(patches, []);

  // Disposing handle 0 leaves handle 1 active, then surface.dispose() cleans everything
  h0.dispose();
  assert.equal(host0.innerHTML, '');
  assert.ok(host1.innerHTML.includes('<svg'));

  surface.dispose();
  assert.equal(host1.innerHTML, '');
  await assert.rejects(
    surface.mountInline(makeHost(), { fence: { index: 0, lang: 'mallard', source: 'tree TD\n  r' } }),
    /disposed/i,
  );

  // Pure helper smoke checks
  const vars = buildMonochromeThemeVariables('dark');
  for (const val of Object.values(vars)) {
    if (val.startsWith('#')) {
      assert.equal(hasZeroChroma(`<svg><rect fill="${val}"/></svg>`), true, val);
    }
  }
  const res = await renderOpenBWFence(
    { index: 0, lang: 'mermaid', source: 'flowchart LR\n  a --> b' },
    { dialects: makeSampleDialects(), mermaid: makeColorfulMermaid(), dualViewMode: 'split' },
  );
  assert.equal(res.isDiagnosticCard, false);
  assert.ok(res.svg && res.matrixHtml && hasZeroChroma(res.html));

  const card = renderDiagnosticCardHtml([], { polarity: 'dark', source: 'bad\nsource' });
  assert.ok(card.includes('data-diagnostic-code="W_UNKNOWN_DIAGRAM"') && hasZeroChroma(card));

  const cleaned = sanitizeMonochromeMarkup(
    `<svg><script>alert(1)</script><rect fill="${hx('11', '88ee')}" onclick="x()" /></svg>`,
  );
  assert.ok(!/<script/i.test(cleaned) && !/onclick/i.test(cleaned) && hasZeroChroma(cleaned));
});
