// J-08 slice of FM-S-03: expanded canvas operations become validated mallard: patches; read-only emits nothing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { core, port } from '../../lib/need.ts';
import { closedMod, goldenFence } from '../../lib/repo.ts';
import { stubDialects } from '../../lib/samples.ts';
import { fakeMermaid, newDocument } from '../../lib/dom.ts';

async function canvasOf(marker: string) {
  const { createClosedColorMallardAdapter } = await closedMod('canvas', 'FM-S-03');
  const { document, el } = await newDocument();
  const s = createClosedColorMallardAdapter({ dialects: stubDialects(await core()), mermaid: fakeMermaid(), document });
  const f = goldenFence(marker), patches: any[] = [];
  const m = await s.mountExpandedCanvas(el(), { fence: { index: 2, lang: f.lang, source: f.source }, onPatch: (p: any) => patches.push(p) });
  return { s, m, patches };
}

test('J-08 moveNode / setCollapsed / setStyle dispatch header patches for the mounted fence', async () => {
  const { validateWire } = await port();
  const { m, patches } = await canvasOf('studio:flowchart');
  await m.dispatch({ op: 'moveNode', nodeId: 'plan', x: 40, y: 60 });
  await m.dispatch({ op: 'setStyle', preset: 'studio-sample-preset' });
  assert.equal(patches.length, 2);
  for (const p of patches) assert.ok(validateWire('sourcePatch', p).ok, JSON.stringify(p));
  assert.deepEqual([patches[0].fenceIndex, patches[0].mallard.canvas.nodes.plan, patches[0].source], [2, [40, 60], undefined]);
  const t = await canvasOf('studio:behaviorTree');
  await t.m.dispatch({ op: 'setCollapsed', nodeId: 'gate', collapsed: true });
  assert.deepEqual(t.patches[0].mallard.canvas.collapsed, ['gate', 'plan']);
});

test('J-08 a matrix editCell is a body patch; read-only canvases emit no patch', async () => {
  const { s, m, patches } = await canvasOf('studio:matrix');
  await m.dispatch({ op: 'editCell', rowId: 'gate', colId: 'ship', weight: 3 });
  assert.equal(patches.length, 1);
  assert.ok(patches[0].source && patches[0].source.lines.some((l: string) => /gate/.test(l) && /ship/.test(l) && /3/.test(l)));
  s.setReadOnly(true);
  try { await m.dispatch({ op: 'moveNode', nodeId: 'plan', x: 1, y: 1 }); } catch { /* refusing is allowed */ }
  assert.equal(patches.length, 1, 'read-only: no patch');
});
