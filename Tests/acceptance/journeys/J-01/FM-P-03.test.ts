// J-01 slice of FM-P-03: frontmatter (config.layout + mallard:), %%{init}%% and accTitle/accDescr codec.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { envelope } from '../../lib/need.ts';
import { GOLDEN_DOCS, fences, golden, goldenFence } from '../../lib/repo.ts';

const SRC = goldenFence('j01-superset').source;
const afterHeader = (s: string) => s.slice(s.indexOf('\n---\n', 4) + 5);

test('J-01 decodeFence reads config.layout, the mallard namespace, init and accessibility metadata', async () => {
  const d = (await envelope()).decodeFence(SRC);
  assert.equal(d.frontmatter.title, 'Agent Plan');
  assert.equal(d.frontmatter.config.layout, 'elk');
  assert.equal(d.mallard.view, 'split');
  assert.deepEqual(d.mallard.canvas.nodes, { plan: [120, 80], gate: [420, 80] });
  assert.equal(d.init.flowchart.curve, 'linear');
  assert.equal(d.accTitle, 'Release pipeline');
  assert.equal(d.accDescr, 'Plan, build and publish with a human gate');
  assert.equal(d.keyword, 'flowchart');
});

test('J-01 encodeFence(decodeFence(text)) is byte-identical for every golden fence', async () => {
  const { decodeFence, encodeFence } = await envelope();
  for (const doc of GOLDEN_DOCS) for (const f of fences(golden(doc))) assert.equal(encodeFence(decodeFence(f.source)), f.source, `${doc} ${f.marker}`);
});

test('J-01 changing mallard rewrites only the mallard: block (other frontmatter lines and the body untouched)', async () => {
  const { decodeFence, encodeFence } = await envelope();
  const d = decodeFence(SRC);
  const out = encodeFence({ ...d, mallard: { ...d.mallard, canvas: { nodes: { plan: [1, 2], gate: [3, 4] } } } });
  assert.deepEqual(decodeFence(out).mallard.canvas.nodes, { plan: [1, 2], gate: [3, 4] });
  assert.equal(afterHeader(out), afterHeader(SRC));
  const keep = ['title: Agent Plan', 'config:', '  layout: elk'];
  const head = out.slice(0, out.length - afterHeader(out).length).split('\n');
  assert.deepEqual(keep.map((l) => head.indexOf(l)).every((i, k, a) => i > 0 && (k === 0 || i > a[k - 1])), true, head.join('\n'));
  const bare = 'flowchart LR\n  %% kept\n  a --> b';
  const added = encodeFence({ ...decodeFence(bare), mallard: { view: 'split' } });
  assert.ok(added.startsWith('---\n') && added.endsWith(bare), added);
  assert.equal(decodeFence(added).mallard.view, 'split');
});

test('J-01 mallard.sidecar is reserved: kept verbatim with W_SIDECAR_RESERVED, never resolved', async () => {
  const { decodeFence, encodeFence } = await envelope();
  const text = '---\nmallard:\n  sidecar: ./plan.mallard.json\n  view: split\n---\nflowchart LR\n  a --> b';
  const d = decodeFence(text);
  assert.ok(d.diagnostics.some((x: any) => x.code === 'W_SIDECAR_RESERVED' && x.severity !== 'error'));
  assert.equal(encodeFence(d), text);
  assert.equal(encodeFence({ ...d, mallard: { ...d.mallard, view: 'canvas' } }).includes('sidecar: ./plan.mallard.json'), true);
});
