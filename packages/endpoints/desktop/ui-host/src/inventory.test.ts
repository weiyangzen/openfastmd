import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractDiagramFenceInventory, renderMarkdown } from './markdown.ts';
test('one ordered token inventory for preview, snapshots and nested empty fences', () => {
  const md = [
    '> ```mermaid',
    '> graph TD',
    '> ```',
    '',
    '- item',
    '',
    '  ~~~mallard',
    '  ~~~',
    '',
    '```mallard',
    'tree TD',
    '```',
  ].join('\r\n');
  const slots = extractDiagramFenceInventory(md);
  assert.deepEqual(
    slots.map((s) => [s.index, s.source, s.startLine, s.endLine]),
    [
      [0, 'graph TD', 1, 3],
      [1, '', 7, 8],
      [2, 'tree TD', 10, 12],
    ],
  );
  const rendered = renderMarkdown(md);
  assert.deepEqual(rendered.diagramSlots, slots);
  assert.equal(rendered.html.match(/data-diagram-index/g)?.length, 3);
});
test('interactive links are inert and preserve raw destinations, unique heading targets', () => {
  const { html, links } = renderMarkdown('# One\n\n# One\n\n[a](../docs/a%20b.md#two)', { interactive: true });
  assert.deepEqual(links, ['../docs/a%20b.md#two']);
  assert.ok(!html.includes('href=') && html.includes('data-link-id="0"') && html.includes('fm-heading-one-2'));
});
