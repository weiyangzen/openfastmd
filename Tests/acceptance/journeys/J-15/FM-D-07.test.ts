// J-15 slice of FM-D-07: local history panel and BM25 search in ui/: tokenizer, ranking fixture, privacy behaviours.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bridge, pkg } from '../../lib/need.ts';
import { golden, rankFixture } from '../../lib/repo.ts';

const history = () => pkg('@fastmd/history', 'FM-D-07', 'packages/endpoints/desktop/history');

test('J-15 tokenize equals every tokenize case of the ranking fixture', async () => {
  const { tokenize } = await history();
  for (const c of rankFixture().tokenize_cases) assert.deepEqual(tokenize(c.text), c.tokens, JSON.stringify(c.text));
});

test('J-15 createSearchIndex reproduces the reference top-k order (and scores to 1e-6) for every query', async () => {
  const { createSearchIndex } = await history();
  const fx = rankFixture(), idx = createSearchIndex(fx.documents);
  for (const q of fx.queries) {
    const got = idx.query(q.text, fx.spec.k);
    assert.deepEqual(got.map((r: any) => r.id), q.expected, `${q.id} ${JSON.stringify(q.text)}`);
    got.forEach((r: any, i: number) => assert.ok(Math.abs(r.score - q.scores[i]) < 1e-6, `${q.id} score ${i}`));
  }
});

test('J-15 history: collapsed by default, written on Space only, missing files flagged, clear removes all, zero network', async () => {
  const H = await history();
  const h = (await bridge()).createMemoryHost({ documents: { 'doc-1': golden('agent_topologies.md'), 'doc-2': '# Release notes\n\nshipping' } });
  const realFetch = globalThis.fetch;
  let fetches = 0;
  globalThis.fetch = (async () => { fetches++; throw new Error('network'); }) as any;
  try {
    const gone = new Set<string>();
    const hist = H.createHistory({ client: h.shell, exists: (id: string) => !gone.has(id) });
    await hist.attach(h.shell);
    assert.deepEqual([hist.panel.collapsed, hist.semanticRecall.enabled], [true, false]);
    h.selectionChanged(['doc-1']);
    assert.deepEqual(await hist.entries(), [], 'a selection change writes no history');
    await h.openDocument('doc-1', 'space');
    await h.openDocument('doc-2', 'space');
    const e = await hist.entries();
    assert.deepEqual(e.map((x: any) => [x.displayName, x.missing]).sort(), [['doc-1', false], ['doc-2', false]]);
    assert.ok(h.listFiles().some((f: string) => f.startsWith('appdata/')), 'history persists through the appData capability');
    const hit = await hist.search('hypergraph', 5);
    assert.equal(hit[0]?.id, e.find((x: any) => x.displayName === 'doc-1').entryId);
    gone.add('doc-2');
    assert.deepEqual((await hist.entries()).filter((x: any) => x.missing).map((x: any) => x.displayName), ['doc-2']);
    const diag = JSON.stringify(await hist.diagnostics());
    assert.ok(!new RegExp('/' + 'Users/|/' + 'home/|[A-Za-z]:\\\\').test(diag), 'diagnostics carry redacted paths only');
    await hist.clear();
    assert.deepEqual([await hist.entries(), await hist.search('hypergraph', 5)], [[], []]);
    assert.deepEqual(h.listFiles().filter((f: string) => f.startsWith('appdata/')), [], 'history and index files are gone');
  } finally { globalThis.fetch = realFetch; }
  assert.equal(fetches, 0);
});
