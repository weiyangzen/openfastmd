import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hasZeroChroma } from './chroma.ts';
import { prepareUpstreamMermaid, renderMermaid } from './upstream_adapter.ts';

const hx = (...parts: string[]) => '#' + parts.join('');

function makeMockMermaid() {
  const calls = {
    initialize: [] as Record<string, unknown>[],
    render: [] as { id: string; text: string }[],
  };
  const primary = hx('ff', '9966');
  const accent = hx('00', '44cc');
  const mock = {
    calls,
    initialize(cfg: Record<string, unknown>) {
      calls.initialize.push(cfg);
    },
    async render(id: string, text: string) {
      calls.render.push({ id, text });
      return {
        svg: `<svg xmlns="http://www.w3.org/2000/svg" id="${id}"><style>.n{fill:${primary}}</style><rect fill="${accent}"/></svg>`,
      };
    },
  };
  return mock;
}

test('renderMermaid strips mallard: frontmatter, normalizes aliases, initializes base/strict, and chroma-post-passes SVG', async () => {
  const mm = makeMockMermaid();
  const src = [
    '---',
    'title: Keep Title',
    'config:',
    '  layout: elk',
    'mallard:',
    '  view: split',
    '---',
    'radar',
    '  axis A, B, C',
  ].join('\n');

  const out = await renderMermaid(src, {
    mermaid: mm,
    themeVariables: { primaryColor: '#ffffff' },
    id: 'm1',
  });

  assert.equal(hasZeroChroma(out), true);
  assert.deepEqual(mm.calls.initialize[0], {
    startOnLoad: false,
    securityLevel: 'strict',
    theme: 'base',
    themeVariables: { primaryColor: '#ffffff' },
  });
  assert.equal(mm.calls.render[0].id, 'm1');
  assert.ok(!mm.calls.render[0].text.includes('mallard:'));
  assert.ok(mm.calls.render[0].text.includes('title: Keep Title'));
  assert.ok(mm.calls.render[0].text.includes('radar-beta'));
});

test('prepareUpstreamMermaid reports W_ALIAS_NOT_UPSTREAM and renderMermaid throws without mermaid', async () => {
  const prep = prepareUpstreamMermaid('fishbone\n  A --> B');
  assert.equal(prep.alias, 'fishbone');
  assert.ok(prep.source.startsWith('ishikawa'));
  assert.equal(prep.diagnostics[0].code, 'W_ALIAS_NOT_UPSTREAM');

  await assert.rejects(() => renderMermaid('flowchart LR\n  a-->b'), /mermaid/i);
});
