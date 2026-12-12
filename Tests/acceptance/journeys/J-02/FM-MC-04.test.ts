// J-02 slice of FM-MC-04: charts/hierarchy family and the @mallard/mermaid-compat entry (all 30 ids, aliases, unknowns).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pkg } from '../../lib/need.ts';
import { GOLDEN_DOCS, fences, golden, goldenFence, manifest } from '../../lib/repo.ts';
import { familyTests, roundTrip } from '../../lib/family.ts';
import { upstreamEqual } from '../../lib/guards.ts';

familyTests('mallard/dialects/mermaid-compat/src/charts-hierarchy', 'FM-MC-04',
  ['pie', 'quadrantChart', 'xychart', 'sankey', 'radar', 'treemap', 'mindmap', 'venn', 'ishikawa', 'treeView', 'info']);

const compat = () => pkg('@mallard/mermaid-compat', 'FM-MC-04', 'mallard/dialects/mermaid-compat');
const firstLine = (s: string) => s.split('\n').find((l) => l.trim() && !l.trim().startsWith('%%'))!.trim();

test('J-02 @mallard/mermaid-compat covers the 30 upstream ids and round-trips all 31 golden mermaid fences', async () => {
  const m = await compat();
  assert.deepEqual(Object.keys(manifest().diagrams).filter((id) => !m.diagramIds.includes(id)), []);
  const all = GOLDEN_DOCS.flatMap((d) => fences(golden(d), ['mermaid']));
  assert.ok(all.length >= 31);
  for (const f of all) roundTrip(m, f.source, f.marker ?? 'fence');
});

test('J-02 forward aliases: accepted with W_ALIAS_NOT_UPSTREAM, the alias keyword survives, upstream-equal when normalised back', async () => {
  const m = await compat();
  for (const [id, up, alias] of [['radar', 'radar-beta', 'radar'], ['venn', 'venn-beta', 'venn'], ['treeView', 'treeView-beta', 'treeView'],
    ['treeView', 'treeView-beta', 'treeview'], ['wardley-beta', 'wardley-beta', 'wardley'], ['ishikawa', 'ishikawa-beta', 'fishbone']]) {
    const orig = goldenFence(`mermaid:${id}`).source;
    const text = orig.replace(up, alias);
    const r = m.parse(text);
    assert.deepEqual(r.diagnostics.filter((d: any) => d.severity === 'error'), [], alias);
    assert.ok(r.diagnostics.some((d: any) => d.code === 'W_ALIAS_NOT_UPSTREAM'), alias);
    const out = m.serialize(r.ir);
    assert.ok(firstLine(out).split(/\s/)[0] === alias, `${alias}: keyword kept, got ${firstLine(out)}`);
    assert.ok(upstreamEqual(orig, out.replace(alias, up)).equal, `${alias}: upstream-equal after normalisation`);
  }
});

test('J-02 the 11 unknown keywords pass through @mallard/mermaid-compat byte-identically with W_UNKNOWN_DIAGRAM', async () => {
  const m = await compat();
  for (const kw of ['zenuml', ...['eventmodeling', 'swimlane', 'agentflow', 'usecase', 'cynefin'].flatMap((k) => [k, `${k}-beta`])]) {
    const text = `${kw}\n  title Opaque\n  A->>B: verbatim\n  %% comment\n`;
    const r = m.parse(text);
    assert.ok(!r.diagnostics.some((d: any) => d.severity === 'error') && r.diagnostics.some((d: any) => d.code === 'W_UNKNOWN_DIAGRAM'), kw);
    assert.equal(m.serialize(r.ir), text, kw);
  }
});
