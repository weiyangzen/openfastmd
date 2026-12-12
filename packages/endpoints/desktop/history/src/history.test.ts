import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { createMemoryBridge, createMemoryHost } from '@fastmd/diagram-port/bridge';
import { createHistory, createSearchIndex, deserializeSearchIndex, redactPath, tokenize } from './index.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const RANK_FIXTURE_PATH = resolve(HERE, '../../../../../Tests/acceptance/golden/search_rank_fixture.json');
const rankFixture = JSON.parse(readFileSync(RANK_FIXTURE_PATH, 'utf8'));

test('tokenize matches every tokenize case in search_rank_fixture.json', () => {
  for (const c of rankFixture.tokenize_cases) {
    assert.deepEqual(tokenize(c.text), c.tokens, JSON.stringify(c.text));
  }
  assert.deepEqual(tokenize(''), []);
  assert.deepEqual(tokenize('   ---   '), []);
});

test('createSearchIndex reproduces golden fixture top-k order and scores within 1e-6', () => {
  const index = createSearchIndex(rankFixture.documents);
  for (const q of rankFixture.queries) {
    const hits = index.query(q.text, rankFixture.spec.k);
    assert.deepEqual(
      hits.map((h) => h.id),
      q.expected,
      `${q.id} ${JSON.stringify(q.text)}`,
    );
    hits.forEach((hit, i) => {
      assert.ok(Math.abs(hit.score - q.scores[i]) < 1e-6, `${q.id} score[${i}] mismatch`);
    });
  }

  const roundTripped = deserializeSearchIndex(index.serialize());
  for (const q of rankFixture.queries) {
    assert.deepEqual(roundTripped.query(q.text, rankFixture.spec.k), index.query(q.text, rankFixture.spec.k));
  }
});

test('createSearchIndex breaks near-equal scores within 1e-9 by ascending document id and handles empty corpus', () => {
  const empty = createSearchIndex([]);
  assert.deepEqual(empty.query('markdown', 5), []);

  const idx = createSearchIndex([
    { id: 'z-doc', title: 'Alpha', body: 'Trie prefix ranking' },
    { id: 'a-doc', title: 'Alpha', body: 'Trie prefix ranking' },
    { id: 'm-doc', title: 'Beta', body: 'Trie notes' },
  ]);
  const hits = idx.query('alpha', 5);
  assert.deepEqual(
    hits.map((h) => h.id),
    ['a-doc', 'z-doc'],
  );
  assert.equal(idx.query('   ', 5).length, 0);
});

test('createHistory writes only on documentOpened, persists and rehydrates via appData, flags missing, and clears cleanly', async () => {
  const host = createMemoryHost({
    documents: {
      'alpha.md': '# Alpha Guide\n\nHypergraph topology and matrix linkage.',
      'beta.md': '# Beta Notes\n\nRelease checklist offline.',
      'gamma.md': '# Gamma Spec\n\nMermaid sequence workflow.',
    },
  });

  const gone = new Set<string>();
  const realFetch = globalThis.fetch;
  let fetches = 0;
  globalThis.fetch = (async () => {
    fetches += 1;
    throw new Error('network forbidden');
  }) as typeof fetch;

  try {
    await host.shell.request('appData', { op: 'put', key: 'reader.theme', value: 'black' });

    const history = createHistory({
      client: host.shell,
      exists: (id) => !gone.has(id),
    });
    await history.attach(host.shell);

    assert.equal(history.panel.collapsed, true);
    assert.equal(history.semanticRecall.enabled, false);

    host.selectionChanged(['alpha.md']);
    assert.equal(host.stats.fileReads, 0);
    assert.deepEqual(await history.entries(), []);

    await host.openDocument('alpha.md', 'space');
    await host.openDocument('beta.md', 'open-with');

    const entries = await history.entries();
    assert.deepEqual(
      entries.map((e) => [e.displayName, e.missing]),
      [
        ['beta.md', false],
        ['alpha.md', false],
      ],
    );

    const searchHits = await history.search('hyper', 5);
    assert.equal(searchHits[0]?.id, 'alpha.md');

    gone.add('beta.md');
    const afterMissing = await history.entries();
    assert.deepEqual(
      afterMissing.filter((e) => e.missing).map((e) => e.displayName),
      ['beta.md'],
    );

    // Rehydrate a fresh instance from appData and verify new opens retain earlier docs in index.
    history.dispose();
    const rehydrated = createHistory({
      client: host.shell,
      exists: (id) => !gone.has(id),
    });
    await rehydrated.attach(host.shell);
    await host.openDocument('gamma.md', 'picker');

    assert.equal((await rehydrated.search('hyper', 5))[0]?.id, 'alpha.md');
    assert.equal((await rehydrated.search('mermaid', 5))[0]?.id, 'gamma.md');

    await rehydrated.clear();
    assert.deepEqual(await rehydrated.entries(), []);
    assert.deepEqual(await rehydrated.search('hyper', 5), []);
    assert.deepEqual(host.listFiles().filter((f) => f.startsWith('appdata/') && f.includes('history')), []);
    assert.equal((await host.shell.request('appData', { op: 'get', key: 'reader.theme' })).value, 'black');

    rehydrated.dispose();
  } finally {
    globalThis.fetch = realFetch;
    host.dispose();
  }
  assert.equal(fetches, 0);
});

test('redactPath and diagnostics never expose personal home directories or drive letters', async () => {
  assert.equal(redactPath('/Users/alice/Documents/notes.md'), 'Documents/notes.md');
  assert.equal(redactPath('/home/bob/project/readme.md'), 'project/readme.md');
  assert.equal(redactPath('C:\\Users\\example\\docs\\spec.md'), 'docs/spec.md');

  const { shell, host } = createMemoryBridge();
  const appDataMap = new Map<string, string>();
  host.handle('loadDocument', ({ documentId }) => ({
    text: `# ${documentId}\n\nOffline notes.`,
    fingerprint: { mtimeMs: 1, byteSize: 20 },
  }));
  host.handle('appData', (req) => {
    if (req.op === 'get') return req.key && appDataMap.has(req.key) ? { value: appDataMap.get(req.key) } : {};
    if (req.op === 'put' && req.key) {
      appDataMap.set(req.key, req.value ?? '');
      return { value: req.value, keys: [...appDataMap.keys()] };
    }
    if (req.op === 'delete' && req.key) {
      appDataMap.delete(req.key);
      return { keys: [...appDataMap.keys()] };
    }
    appDataMap.clear();
    return { keys: [] };
  });

  const hist = createHistory({ client: shell });
  await hist.attach(shell);

  await host.emit('documentOpened', {
    documentId: '/Users/alice/work/plan.md',
    displayName: 'plan.md',
    redactedPath: 'work/plan.md',
    openedAt: new Date(1700000000000).toISOString(),
    via: 'explicit-path',
  });

  const diagText = JSON.stringify(await hist.diagnostics());
  assert.equal(new RegExp('/' + 'Users/|/' + 'home/|[A-Za-z]:\\\\').test(diagText), false);
  assert.ok(diagText.includes('work/plan.md'));

  hist.dispose();
  shell.dispose();
  host.dispose();
});
