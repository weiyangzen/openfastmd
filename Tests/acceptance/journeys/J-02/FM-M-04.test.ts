// J-02 full journey (FM-M-04): @mallard/meta accepts every upstream id, keeps unknown diagrams and aliases lossless.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pkg } from '../../lib/need.ts';
import { GOLDEN_DOCS, fences, golden } from '../../lib/repo.ts';
import { roundTrip } from '../../lib/family.ts';

test('J-02 full: every golden fence (mermaid + mallard) parses without error and round-trips idempotently through @mallard/meta', async () => {
  const meta = await pkg('@mallard/meta', 'FM-M-04', 'mallard/meta');
  for (const doc of GOLDEN_DOCS) for (const f of fences(golden(doc))) {
    if (f.lang === 'mermaid') { roundTrip(meta, f.source, `${doc} ${f.marker}`); continue; }
    const r = meta.parse(f.source);
    assert.deepEqual(r.diagnostics.filter((d: any) => d.severity === 'error'), [], `${doc} ${f.marker}`);
    const s1 = meta.serialize(r.ir);
    assert.equal(meta.serialize(meta.parse(s1).ir), s1, `${doc} ${f.marker}`);
  }
});

test('J-02 full: the 17 non-upstream spellings never error and never lose a line', async () => {
  const meta = await pkg('@mallard/meta', 'FM-M-04', 'mallard/meta');
  const kws = ['zenuml', 'radar', 'venn', 'treeView', 'treeview', 'wardley', 'fishbone', ...['eventmodeling', 'swimlane', 'agentflow', 'usecase', 'cynefin'].flatMap((k) => [k, `${k}-beta`])];
  assert.equal(kws.length, 17);
  for (const kw of kws) {
    const r = meta.parse(`${kw}\n  %% note\n  A\n`);
    assert.ok(!r.diagnostics.some((d: any) => d.severity === 'error'), kw);
    const out = meta.serialize(r.ir);
    for (const l of ['%% note', 'A']) assert.ok(out.includes(l), `${kw} lost ${l}`);
  }
});
