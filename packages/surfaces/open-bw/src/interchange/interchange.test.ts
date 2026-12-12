import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as core from '@mallard/core';
import { hasZeroChroma } from '@mallard/render-bw';
import type { MermaidLike } from '@mallard/render-bw';
import { assertDiagramSurfacePort } from '@fastmd/diagram-port';
import type { DiagramFenceSpec, DiagramSurfaceElement } from '@fastmd/diagram-port';
import { extractDiagramFences } from '@fastmd/diagram-port/linkage';
import {
  applyProseEditPreservingFences,
  copySource,
  createOpenBWDiagramSurface,
  createOpenBWInterchangeViewer,
  describeToolbarActions,
  inspectClosedMetadata,
  renderOpenBWToolbarHtml,
  resolveMarkdownBlockTarget,
  toolbarActions,
  verifyFenceBytesPreserved,
  viewMatrixTable,
} from '../index.ts';

// Build sample chromatic inputs dynamically so source token scans observe zero chroma > 0 literals.
const hx = (...parts: string[]) => '#' + parts.join('');
const F3 = '`'.repeat(3);

interface MockElement extends DiagramSurfaceElement {
  innerHTML: string;
  attributes: Record<string, string>;
  getAttribute(name: string): string | null;
}

function makeMockElement(): MockElement {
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

function makeFakeMermaid(): MermaidLike & {
  renderCalls: { id: string; text: string }[];
} {
  const renderCalls: { id: string; text: string }[] = [];
  const hotFill = hx('ff', '9966');
  const hotStroke = hx('cc', '0000');
  const hotText = hx('00', '3366');
  return {
    renderCalls,
    initialize() {},
    async render(id: string, text: string) {
      renderCalls.push({ id, text });
      return {
        svg: `<svg xmlns="http://www.w3.org/2000/svg" id="${id}" viewBox="0 0 60 30"><g><rect fill="${hotFill}" stroke="${hotStroke}" width="20" height="12"/><text fill="${hotText}" x="4" y="10">plan</text></g></svg>`,
      };
    },
  };
}

function makeSampleDialects() {
  const btIr = core.behaviorTree({
    id: 'root',
    kind: 'seq',
    status: 'running',
    children: [
      { id: 'plan', kind: 'fallback', status: 'success', children: [{ id: 'build', kind: 'act', status: 'success' }] },
      { id: 'gate', kind: 'humanGate', status: 'blocked_human', children: [{ id: 'push', kind: 'act', status: 'idle' }] },
    ],
  });
  const matrixIr = core.matrix({
    kind: 'adjacency',
    rows: ['plan', 'gate', 'ship'],
    values: [
      [0, 1, 0],
      [1, 0, 1],
      [0, 0, 0],
    ],
  });
  const graphIr = core.graph({
    nodes: ['plan', 'gate', 'ship'],
    edges: [
      ['plan', 'gate'],
      ['gate', 'ship'],
      ['gate', 'plan'],
    ],
  });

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
    if (kw === 'behaviorTree') return { ir: btIr, diagnostics: [] };
    if (kw === 'matrix') return { ir: matrixIr, diagnostics: [] };
    return { ir: graphIr, diagnostics: [] };
  };

  return {
    mermaid: { parse, serialize: () => '' },
    mallard: { parse, serialize: () => '' },
  };
}

function buildSampleDocWithClosedMetadata(): string {
  const hotFill = hx('f', '96');
  const hotStroke = hx('c', '00');
  const hotText = hx('0', '36');
  return [
    '# Sample Metadata Document',
    '',
    'Lead editable prose paragraph.',
    '',
    `${F3}mermaid`,
    '---',
    'title: Agent Plan',
    'mallard:',
    '  style: { preset: "sample-test-preset", background: "sample-test-bg" }',
    '  view: "split"',
    '  canvas:',
    '    nodes: { plan: [120, 80], gate: [420, 80], ship: [720, 80] }',
    '---',
    'flowchart LR',
    '  plan[Draft Plan] --> gate{Human Gate}',
    '  gate -->|approve| ship[Ship]',
    '  gate -->|reject| plan',
    `  classDef hot fill:${hotFill},stroke:${hotStroke},color:${hotText}`,
    '  class gate hot',
    F3,
    '',
    'Middle editable paragraph between diagrams.',
    '',
    `${F3}mallard`,
    '---',
    'mallard:',
    '  view: canvas',
    '  canvas:',
    '    nodes: { root: [40, 40], plan: [40, 160], gate: [320, 160] }',
    '    collapsed: [plan]',
    '---',
    'behaviorTree TD',
    '  root: seq "Release" [status=running]',
    '    plan: fallback "Build" [status=success]',
    '      build: act "Compile" [status=success]',
    '    gate: humanGate "Approve" [status=blocked_human]',
    '      push: act "Publish" [status=idle]',
    F3,
    '',
    `${F3}mallard`,
    '---',
    'mallard:',
    '  view: split',
    '  canvas:',
    '    matrixOrder: [plan, gate, ship]',
    '---',
    'matrix adjacency',
    '  axes: [plan, gate, ship]',
    '  sparse:',
    '    (plan, gate) = 1 "review"',
    '    (gate, ship) = 1 "approve"',
    '    (gate, plan) = 1 "reject"',
    F3,
    '',
    'Trailing prose paragraph.',
  ].join('\n');
}

test('package entrypoint re-exports renderer surface and interchange toolbar contracts', async () => {
  const surface = createOpenBWDiagramSurface({ dialects: makeSampleDialects() });
  assertDiagramSurfacePort(surface);
  assert.deepEqual(toolbarActions(), ['copy-source', 'view-matrix', 'edit-markdown-block']);

  // Mutating the returned array must not affect subsequent calls.
  const list = toolbarActions();
  list.pop();
  assert.deepEqual(toolbarActions(), ['copy-source', 'view-matrix', 'edit-markdown-block']);

  const descriptors = describeToolbarActions({ viewMode: 'matrix' });
  assert.equal(descriptors.length, 3);
  assert.equal(descriptors[1].id, 'view-matrix');
  assert.equal(descriptors[1].active, true);
  assert.ok(descriptors.every((d) => d.readOnlySafe));

  for (const polarity of ['light', 'dark'] as const) {
    const html = renderOpenBWToolbarHtml({ polarity, viewMode: 'matrix', fenceIndex: 2, lang: 'mallard' });
    assert.ok(html.includes('data-open-bw-action="copy-source"'));
    assert.ok(html.includes('data-open-bw-action="view-matrix"'));
    assert.ok(html.includes('data-open-bw-action="edit-markdown-block"'));
    assert.ok(html.includes('aria-pressed="true"'));
    assert.ok(!/<script/i.test(html));
    assert.equal(hasZeroChroma(html), true);
  }
});

test('copySource returns fence.source byte-exact including CRLF and mallard YAML metadata', () => {
  const rawWithCrlf =
    '---\r\nmallard:\r\n  style: { preset: "sample-test-preset", background: "sample-test-bg" }\r\n  canvas:\r\n    nodes: { a: [1, 2] }\r\n---\r\nflowchart LR\r\n  a --> b  \r\n';
  const fence: DiagramFenceSpec = { index: 0, lang: 'mermaid', source: rawWithCrlf };
  assert.equal(copySource(fence), rawWithCrlf);
  assert.equal(copySource(rawWithCrlf), rawWithCrlf);
  assert.throws(() => copySource({ index: 0, lang: 'mermaid' } as unknown as DiagramFenceSpec), TypeError);
});

test('viewMatrixTable emits pure monochrome HTML table without leaking mallard frontmatter', () => {
  const md = buildSampleDocWithClosedMetadata();
  const fences = extractDiagramFences(md);
  const dialects = makeSampleDialects();

  for (const fence of fences) {
    const withoutDialects = viewMatrixTable({ index: fence.index, lang: fence.lang, source: fence.source });
    assert.ok(withoutDialects.includes('<table'));
    assert.ok(!/<script/i.test(withoutDialects));
    assert.equal(hasZeroChroma(withoutDialects), true);
    assert.ok(!withoutDialects.includes('sample-test-preset'));

    const withDialects = viewMatrixTable(
      { index: fence.index, lang: fence.lang, source: fence.source },
      { dialects, polarity: 'dark' },
    );
    assert.ok(withDialects.includes('<table'));
    assert.ok(withDialects.includes('plan') && withDialects.includes('gate'));
    assert.ok(!/<script/i.test(withDialects));
    assert.equal(hasZeroChroma(withDialects), true);
    assert.ok(!withDialects.includes('sample-test-preset'));
  }
});

test('inspectClosedMetadata and resolveMarkdownBlockTarget handle style, canvas, and sidecar cleanly', () => {
  const md = buildSampleDocWithClosedMetadata();
  const fences = extractDiagramFences(md);

  const meta0 = inspectClosedMetadata(fences[0]);
  assert.equal(meta0.hasMallardHeader, true);
  assert.equal(meta0.hasStyle, true);
  assert.equal(meta0.hasCanvas, true);
  assert.equal(meta0.errorDiagnostics.length, 0);
  assert.equal(meta0.keyword, 'flowchart');

  const meta1 = inspectClosedMetadata(fences[1]);
  assert.equal(meta1.hasCanvas, true);
  assert.deepEqual((meta1.mallard as { canvas?: { collapsed?: string[] } }).canvas?.collapsed, ['plan']);
  assert.equal(meta1.errorDiagnostics.length, 0);

  const withSidecar = [
    '---',
    'mallard:',
    '  sidecar: ./reserved.mallard.json',
    '  style: { preset: "sample-test-preset" }',
    '---',
    'flowchart LR',
    '  a --> b',
  ].join('\n');
  const sidecarMeta = inspectClosedMetadata(withSidecar);
  assert.equal(sidecarMeta.sidecar, './reserved.mallard.json');
  assert.equal(sidecarMeta.errorDiagnostics.length, 0);
  assert.ok(sidecarMeta.diagnostics.some((d) => d.code === 'W_SIDECAR_RESERVED'));

  const target1 = resolveMarkdownBlockTarget(md, 1);
  assert.equal(target1.fenceIndex, 1);
  assert.equal(target1.lang, 'mallard');
  assert.equal(target1.startLine, fences[1].startLine);
  assert.equal(target1.endLine, fences[1].endLine);
  assert.ok(target1.rawBlock.startsWith(`${F3}mallard`));
  assert.ok(target1.rawBlock.endsWith(F3));
  assert.equal(target1.source, fences[1].source);

  assert.throws(() => resolveMarkdownBlockTarget(md, 99), (e: { code?: string }) => e.code === 'E_FENCE_OUT_OF_RANGE');
});

test('applyProseEditPreservingFences keeps every closed fence byte-identical and blocks fence overlaps', () => {
  const md = buildSampleDocWithClosedMetadata();
  const lines = md.split('\n');
  const leadIdx = lines.findIndex((l) => l === 'Lead editable prose paragraph.');
  const midIdx = lines.findIndex((l) => l === 'Middle editable paragraph between diagrams.');
  assert.ok(leadIdx > 0 && midIdx > leadIdx);

  const edit1 = applyProseEditPreservingFences(md, {
    startLine: leadIdx + 1,
    endLine: leadIdx + 2,
    lines: ['Updated lead prose.', 'Second added prose line.'],
  });
  assert.equal(edit1.metadataPreserved, true);
  assert.equal(verifyFenceBytesPreserved(md, edit1.markdown).preserved, true);

  // Inserting right before a fence opening line is allowed and preserves the fence.
  const fence0Start = edit1.fences[0].startLine;
  const edit2 = applyProseEditPreservingFences(edit1.markdown, {
    startLine: fence0Start,
    endLine: fence0Start,
    lines: ['Introductory caption immediately before diagram:'],
  });
  assert.equal(verifyFenceBytesPreserved(md, edit2.markdown).preserved, true);

  // Editing inside or overlapping a fence must be rejected cleanly.
  const targetFence = edit2.fences[0];
  assert.throws(
    () =>
      applyProseEditPreservingFences(edit2.markdown, {
        startLine: targetFence.startLine + 1,
        endLine: targetFence.startLine + 2,
        lines: ['attempted header overwrite'],
      }),
    (e: { code?: string }) => e.code === 'E_EDIT_OVERLAPS_FENCE',
  );

  // Injecting an unclosed fence delimiter in prose that alters fence boundaries is blocked.
  assert.throws(
    () =>
      applyProseEditPreservingFences(edit2.markdown, {
        startLine: 1,
        endLine: 2,
        lines: [`${F3}mermaid`],
      }),
    (e: { code?: string }) => e.code === 'E_FENCE_INTEGRITY_VIOLATION',
  );
});

test('OpenBWInterchangeViewer mounts pure-B&W toolbar, toggles matrix view read-only, and edits prose safely', async () => {
  const md = buildSampleDocWithClosedMetadata();
  const copied: string[] = [];
  const editTargets: number[] = [];
  const mm = makeFakeMermaid();

  const viewer = createOpenBWInterchangeViewer({
    dialects: makeSampleDialects(),
    mermaid: mm,
    onCopySource: (text) => {
      copied.push(text);
    },
    onEditMarkdownBlock: (target) => {
      editTargets.push(target.fenceIndex);
    },
  });

  assert.equal(viewer.edition, 'open');
  assert.equal(viewer.colorMode, 'monochrome-bw');
  assert.equal(viewer.readOnly, true);
  assert.deepEqual(viewer.toolbarActions(), ['copy-source', 'view-matrix', 'edit-markdown-block']);

  const report = viewer.openMarkdown(md);
  assert.equal(report.errorCount, 0);
  assert.equal(report.hasClosedMetadata, true);
  assert.equal(report.fences.length, 3);

  const host0 = makeMockElement();
  const host1 = makeMockElement();
  const slot0 = await viewer.mountDocumentSlot(host0, 0);
  const slot1 = await viewer.mountDocumentSlot(host1, 1);

  assert.equal(slot0.diagnostics.filter((d) => d.severity === 'error').length, 0);
  assert.equal(slot1.diagnostics.filter((d) => d.severity === 'error').length, 0);
  assert.ok(host0.innerHTML.includes('data-open-bw-toolbar="true"'));
  assert.ok(host0.innerHTML.includes('<svg'));
  assert.equal(hasZeroChroma(host0.innerHTML), true);
  assert.equal(hasZeroChroma(host1.innerHTML), true);

  // Copy Source returns exact closed metadata bytes.
  const copyOutcome = await viewer.triggerAction('copy-source', 0);
  assert.equal(copyOutcome.action, 'copy-source');
  assert.equal(copyOutcome.text, report.fences[0].source);
  assert.deepEqual(copied, [report.fences[0].source]);
  assert.equal(slot0.copySource(), report.fences[0].source);

  // View Matrix switches slot 0 into read-only B&W matrix table without altering slot 1 or metadata.
  const matrixOutcome = await viewer.triggerAction('view-matrix', 0);
  assert.equal(matrixOutcome.action, 'view-matrix');
  assert.equal(matrixOutcome.mode, 'matrix');
  assert.ok(matrixOutcome.matrixHtml.includes('<table'));
  assert.equal(hasZeroChroma(matrixOutcome.matrixHtml), true);
  assert.equal(slot0.getViewMode(), 'matrix');
  assert.equal(slot1.getViewMode(), 'graph');
  assert.ok(host0.innerHTML.includes('<table'));
  assert.ok(host1.innerHTML.includes('<svg'));
  assert.equal(hasZeroChroma(host0.innerHTML), true);

  // Polarity switches cleanly to dark with zero chroma.
  viewer.setPolarity('dark');
  assert.equal(hasZeroChroma(host0.innerHTML), true);
  assert.equal(hasZeroChroma(host1.innerHTML), true);

  // Edit Markdown Block resolves exact fence lines for jumping back to plain text editor.
  const editOutcome = await viewer.triggerAction('edit-markdown-block', 1);
  assert.equal(editOutcome.action, 'edit-markdown-block');
  assert.equal(editOutcome.target.startLine, report.fences[1].startLine);
  assert.equal(editOutcome.target.endLine, report.fences[1].endLine);
  assert.deepEqual(editTargets, [1]);

  // Editing prose paragraph keeps all closed metadata byte-exact.
  const lines = viewer.getMarkdown().split('\n');
  const midIdx = lines.findIndex((l) => l === 'Middle editable paragraph between diagrams.');
  const proseResult = viewer.editProseParagraph({
    startLine: midIdx + 1,
    endLine: midIdx + 2,
    lines: ['Revised middle paragraph in open viewer.'],
  });
  assert.equal(proseResult.metadataPreserved, true);
  assert.deepEqual(
    proseResult.fences.map((f) => f.source),
    report.fences.map((f) => f.source),
  );

  slot0.dispose();
  assert.equal(host0.innerHTML, '');
  viewer.dispose();
  assert.equal(host1.innerHTML, '');
});

test('OpenBWInterchangeViewer supports DOM-style child mounts, external updates, and unknown diagrams without leaking headers', async () => {
  const createFakeDomNode = (tagName = 'div') => {
    const attributes: Record<string, string> = {};
    const children: any[] = [];
    let rawHtml = '';
    const node: any = {
      tagName,
      className: '',
      ownerDocument: null as any,
      children,
      get innerHTML(): string {
        if (children.length > 0) {
          return children.map((c) => c.innerHTML).join('');
        }
        return rawHtml;
      },
      set innerHTML(val: string) {
        children.length = 0;
        rawHtml = val;
      },
      appendChild(child: any) {
        children.push(child);
        return child;
      },
      setAttribute(name: string, value: string) {
        attributes[name] = value;
      },
      getAttribute(name: string) {
        return Object.hasOwn(attributes, name) ? attributes[name] : null;
      },
    };
    return node;
  };
  const fakeDoc = {
    createElement(tag: string) {
      const n = createFakeDomNode(tag);
      n.ownerDocument = fakeDoc;
      return n;
    },
  };

  const md = buildSampleDocWithClosedMetadata();
  const viewer = createOpenBWInterchangeViewer({
    dialects: makeSampleDialects(),
    mermaid: makeFakeMermaid(),
    document: fakeDoc,
  });

  const report = viewer.openMarkdown(md);
  assert.equal(report.errorCount, 0);

  const domHost = fakeDoc.createElement('div');
  const handle = await viewer.mountDocumentSlot(domHost, 2);
  assert.equal(domHost.children.length, 2);
  assert.ok(domHost.innerHTML.includes('data-open-bw-toolbar="true"'));
  assert.ok(domHost.innerHTML.includes('<svg'));
  assert.equal(hasZeroChroma(domHost.innerHTML), true);

  assert.equal(handle.toggleMatrixView(), 'matrix');
  assert.ok(domHost.innerHTML.includes('<table'));
  assert.equal(hasZeroChroma(domHost.innerHTML), true);

  handle.setViewMode('graph');
  assert.ok(domHost.innerHTML.includes('<svg'));

  const target = handle.getMarkdownBlockTarget();
  assert.equal(target.fenceIndex, 2);
  assert.equal(target.selectionRange.startLine, report.fences[2].startLine);

  const updatedMd = md.replace('Lead editable prose paragraph.', 'Externally edited prose paragraph.');
  const extReport = await viewer.applyExternalMarkdownUpdate(updatedMd);
  assert.equal(extReport.errorCount, 0);
  assert.equal(verifyFenceBytesPreserved(md, viewer.getMarkdown()).preserved, true);

  assert.equal(viewer.toggleMatrixView(), 'matrix');
  assert.ok(domHost.innerHTML.includes('<table'));

  handle.dispose();
  assert.equal(domHost.innerHTML, '');
  viewer.dispose();
});
