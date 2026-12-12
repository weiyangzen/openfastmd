// J-10 slice of FM-D-02: the migrated renderer intents live in the single ui/ shell pipeline; the shell build is offline.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pkg } from '../../lib/need.ts';
import { GOLDEN_DOCS, ROOT, fences, golden, json, mustRun } from '../../lib/repo.ts';
import { guard } from '../../lib/guards.ts';

const uiHost = () => pkg('@fastmd/ui-host', 'FM-D-02', 'packages/endpoints/desktop/ui-host');
const BASE = 'fastmd-local://doc/';

test('J-10 capabilities and renderMarkdown: html:false, CJK, KaTeX, footnotes, task lists, media under baseHref', async () => {
  const u = await uiHost();
  assert.deepEqual(u.HOST_CAPABILITIES, ['loadDocument', 'saveDocument', 'appData', 'recentLedger']);
  const md = ['# 标题 Title', '', '<script>alert(1)</script>', '<div onclick="x()">raw</div>', '', '中文段落与 English 混排。',
    '', 'Inline $x^2$ math.', '', 'Note[^1].', '', '[^1]: 脚注', '', '- [x] done', '- [ ] todo', '', '![图](media/pipeline.svg)'].join('\n');
  const { html } = u.renderMarkdown(md, { baseHref: BASE });
  assert.ok(!/<script/i.test(html) && !/<div onclick/i.test(html), 'raw HTML is never passed through');
  assert.ok(html.includes('&lt;script&gt;') || !html.includes('alert(1)</script>'));
  assert.ok(html.includes('中文段落与 English 混排。') && html.includes('标题 Title'));
  assert.ok(/class="[^"]*katex/.test(html), 'KaTeX math');
  assert.ok(/footnote/i.test(html) && html.includes('脚注'), 'footnotes');
  assert.equal((html.match(/<input[^>]*type="checkbox"/g) ?? []).length, 2, 'task list checkboxes');
  assert.ok(/<img[^>]*src="fastmd-local:\/\/doc\/media\/pipeline\.svg"/.test(html), 'local media resolves under baseHref');
});

test('J-10 diagram slots of every golden document equal the fence oracle; slots carry no rendering of their own', async () => {
  const u = await uiHost();
  for (const doc of GOLDEN_DOCS) {
    const r = u.renderMarkdown(golden(doc), { baseHref: BASE });
    assert.deepEqual(r.diagramSlots.map(({ index, lang }: any) => ({ index, lang })), fences(golden(doc)).map(({ lang }, index) => ({ index, lang })), doc);
    assert.ok(!/<svg/i.test(r.html.replace(/<img[^>]*>/g, '')), `${doc}: diagrams are mounted by the surface port, not by the shell`);
  }
});

test('J-10 ui/ shell builds offline: strict CSP, no mermaid dependency, no closed symbols', () => {
  const p = json('ui/package.json');
  assert.deepEqual(['dependencies', 'devDependencies', 'peerDependencies'].filter((k) => Object.keys(p[k] ?? {}).some((d) => d.includes('mermaid'))), []);
  mustRun('ui shell build (owner FM-D-02)', 'npm', ['--prefix', 'ui', 'run', 'build']);
  for (const g of [guard('offline_csp_check', join(ROOT, 'ui', 'dist')), guard('closed_symbol_scan', join(ROOT, 'ui', 'dist'))]) assert.equal(g.status, 0, g.out);
});
