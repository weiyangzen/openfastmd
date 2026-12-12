// J-14 slice of FM-D-06: the browser host: app data in storage, no silent writes without a file handle, offline build.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pkg } from '../../lib/need.ts';
import { ROOT, mustRun } from '../../lib/repo.ts';
import { guard } from '../../lib/guards.ts';

test('J-14 createBrowserHost: appData round trip through storage, saveDocument rejected without a writable file, zero fetches', async () => {
  const w = await pkg('@fastmd/web-host', 'FM-D-06', 'packages/endpoints/desktop/web');
  const store = new Map<string, string>();
  const storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, String(v)), removeItem: (k: string) => void store.delete(k) };
  const realFetch = globalThis.fetch;
  let fetches = 0;
  globalThis.fetch = (async () => { fetches++; throw new Error('network'); }) as any;
  try {
    const { shell } = w.createBrowserHost({ storage });
    await shell.request('appData', { op: 'put', key: 'reader.theme', value: 'dark' });
    assert.ok([...store.values()].some((v) => v.includes('dark')), 'app data lives in storage');
    assert.equal((await shell.request('appData', { op: 'get', key: 'reader.theme' })).value, 'dark');
    await shell.request('appData', { op: 'clear' });
    assert.equal((await shell.request('appData', { op: 'get', key: 'reader.theme' })).value, undefined);
    const r = await shell.request('saveDocument', { documentId: 'doc', expectedFingerprint: { mtimeMs: 0, byteSize: 0 }, edit: { startLine: 1, endLine: 1, lines: ['x'] } });
    assert.equal(r.status, 'rejected');
  } finally { globalThis.fetch = realFetch; }
  assert.equal(fetches, 0);
});

test('J-14 build:web produces an offline ui/dist-web without closed symbols', () => {
  mustRun('ui web build (owner FM-D-06)', 'npm', ['--prefix', 'ui', 'run', 'build:web']);
  const d = join(ROOT, 'ui', 'dist-web');
  for (const g of ['offline_csp_check', 'closed_symbol_scan', 'artifact_chroma']) { const r = guard(g, d); assert.equal(r.status, 0, `${g}: ${r.out}`); }
});
