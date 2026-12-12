import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryHost } from '@fastmd/diagram-port/bridge';
import { extractDiagramFences } from '@fastmd/diagram-port/linkage';
import {
  blockSource,
  createHostClient,
  escapeHtml,
  HOST_CAPABILITIES,
  renderMarkdown,
  resolveLocalHref,
  sourceLines,
} from './index.ts';

test('HOST_CAPABILITIES matches the contracted desktop/web capability list', () => {
  assert.deepEqual(HOST_CAPABILITIES, [
    'loadDocument',
    'saveDocument',
    'appData',
    'recentLedger',
  ]);
  assert.equal(Object.isFrozen(HOST_CAPABILITIES), true);
});

test('createHostClient wraps FM-P-07 endpoint capabilities and documentOpened events', async () => {
  const host = createMemoryHost({
    documents: {
      'guide.md': ['# Guide', '', 'Line three'].join('\n'),
    },
  });

  const client = createHostClient(host.shell);
  assert.deepEqual(client.capabilities, HOST_CAPABILITIES);

  const opened: string[] = [];
  const off = client.onDocumentOpened((ev) => {
    opened.push(`${ev.documentId}:${ev.via}`);
  });

  host.selectionChanged(['guide.md']);
  assert.deepEqual(opened, []);
  assert.equal(host.stats.fileReads, 0);

  await host.openDocument('guide.md', 'space');
  assert.deepEqual(opened, ['guide.md:space']);

  const loaded = await client.loadDocument('guide.md');
  assert.equal(loaded.text, '# Guide\n\nLine three');

  const saved = await client.saveDocument({
    documentId: 'guide.md',
    expectedFingerprint: loaded.fingerprint,
    edit: { startLine: 3, endLine: 4, lines: ['Updated line three'] },
  });
  assert.equal(saved.status, 'saved');
  assert.equal(host.readDisk('guide.md'), '# Guide\n\nUpdated line three');

  host.writeExternal('guide.md', '# External edit');
  const conflict = await client.saveDocument({
    documentId: 'guide.md',
    expectedFingerprint: saved.fingerprint!,
    edit: { startLine: 1, endLine: 2, lines: ['# Stale'] },
  });
  assert.equal(conflict.status, 'conflict');
  assert.equal(host.readDisk('guide.md'), '# External edit');

  await client.appData({ op: 'put', key: 'reader.mode', value: 'black' });
  assert.equal((await client.appData({ op: 'get', key: 'reader.mode' })).value, 'black');
  await client.appData({ op: 'delete', key: 'reader.mode' });
  assert.equal((await client.appData({ op: 'get', key: 'reader.mode' })).value, undefined);

  const ledger = await client.recentLedger();
  assert.equal(ledger.entries.length, 1);
  assert.equal(ledger.entries[0].entryId, 'guide.md');
  assert.equal(ledger.entries[0].missing, false);

  off();
  host.dispose();
});

test('renderMarkdown enforces html:false and preserves CJK, KaTeX, hljs, footnotes, and task lists', () => {
  const md = [
    '# 标题 Title',
    '',
    '<script>alert(1)</script>',
    '',
    '<div onclick="x()">raw</div>',
    '',
    '<img src=x onerror="alert(1)"><iframe src="https://example.com"></iframe>',
    '',
    '中文段落与 English 混排。',
    '',
    'Inline $x^2$ and paren \\(a + b\\) math.',
    '',
    '$$',
    '\\nabla \\cdot \\vec{E} = \\frac{\\rho}{\\varepsilon_0}',
    '$$',
    '',
    'Code `$notMath$` and currency $5 to $10.',
    '',
    '```ts',
    'const x = "$notMath$";',
    '```',
    '',
    'Note[^1].',
    '',
    '[^1]: 脚注内容',
    '',
    '- [x] done',
    '- [ ] todo',
  ].join('\n');

  const { html, diagramSlots } = renderMarkdown(md);
  assert.deepEqual(diagramSlots, []);
  assert.ok(!/<script/i.test(html), 'script tags must never emit raw');
  assert.ok(!/<div onclick/i.test(html), 'raw div onclick must never emit raw');
  assert.ok(!/<iframe/i.test(html), 'raw iframe must never emit raw');
  assert.ok(!/<img/i.test(html), 'raw img must never emit raw');
  assert.ok(html.includes('&lt;script&gt;'));
  assert.ok(html.includes('中文段落与 English 混排。'));
  assert.ok(html.includes('标题 Title'));
  assert.ok(/class="[^"]*katex/.test(html));
  assert.ok(/class="[^"]*katex-display/.test(html));
  assert.ok(html.includes('$notMath$'));
  assert.ok(html.includes('$5 to $10'));
  assert.ok(html.includes('hljs-keyword') || html.includes('language-ts'));
  assert.ok(/footnote/i.test(html) && html.includes('脚注内容'));
  assert.equal((html.match(/<input[^>]*type="checkbox"/g) ?? []).length, 2);
});

test('renderMarkdown resolves local media and relative links under baseHref without rewriting external URLs', () => {
  const md = [
    '![Diagram](media/pipeline.svg)',
    '',
    '[Notes](./media/notes.txt)',
    '',
    '[Remote](https://example.com/docs)',
    '',
    '[Section](#heading)',
    '',
    '<video controls><source src="./clip.mp4" type="video/mp4"></video>',
  ].join('\n');

  const { html } = renderMarkdown(md, { baseHref: 'fastmd-local://doc/' });
  assert.ok(/<img[^>]*src="fastmd-local:\/\/doc\/media\/pipeline\.svg"/.test(html));
  assert.ok(/<a[^>]*href="fastmd-local:\/\/doc\/media\/notes\.txt"/.test(html));
  assert.ok(/<a[^>]*href="https:\/\/example\.com\/docs"/.test(html));
  assert.ok(/<a[^>]*href="#heading"/.test(html));
  assert.ok(!/<video/i.test(html), 'raw video tag remains escaped with html:false');
  assert.equal(resolveLocalHref('sub/img.png', 'file:///Users/example/Docs/'), 'file:///Users/example/Docs/sub/img.png');
});

test('renderMarkdown captures mermaid and mallard fences as empty slots matching extractDiagramFences', () => {
  const md = [
    '# Diagrams',
    '',
    '```mermaid',
    'flowchart LR',
    '  a --> b',
    '```',
    '',
    '```js',
    'console.log("plain code");',
    '```',
    '',
    '```mallard',
    'tree TD',
    '  root "R"',
    '    child "C"',
    '```',
  ].join('\n');

  const { html, diagramSlots } = renderMarkdown(md);
  const expected = extractDiagramFences(md);

  assert.equal(diagramSlots.length, expected.length);
  assert.deepEqual(
    diagramSlots.map(({ index, lang, source, startLine, endLine }) => ({
      index,
      lang,
      source,
      startLine,
      endLine,
    })),
    expected,
  );
  assert.ok(!/<svg/i.test(html), 'diagram slots must not pre-render SVG');
  assert.ok(html.includes('<div class="diagram-slot" data-diagram-index="0" data-diagram-lang="mermaid"></div>'));
  assert.ok(html.includes('<div class="diagram-slot" data-diagram-index="1" data-diagram-lang="mallard"></div>'));
  assert.ok(html.includes('plain code'));
});

test('sourceLines, blockSource, and escapeHtml helpers preserve exact line slices', () => {
  const md = 'line1\r\nline2\r\nline3';
  assert.deepEqual(sourceLines(md), ['line1', 'line2', 'line3']);
  assert.equal(blockSource(md, 1, 3), 'line2\nline3');
  assert.equal(escapeHtml('<a & "b">'), '&lt;a &amp; &quot;b&quot;&gt;');
});
