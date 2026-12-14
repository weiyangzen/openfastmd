import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DocumentNavStack, SnapshotCache, classifyLink, resolveSibling, snapshotKey } from './index.ts';
const doc = (name: string) => ({
  uri: name,
  displayName: name,
  documentKey: name,
  revision: '1',
  access: 'read' as const,
});

test('visits preserve offsets and Forward until a successful branch commit', async () => {
  let y = 0,
    dirty = false;
  const s = new DocumentNavStack({
    capture: () => ({ blockIndex: 1, offsetPx: y }),
    dirty: () => dirty,
    prompt: async () => 'cancel',
    save: async () => false,
  });
  assert.equal(await s.goBack(), false);
  await s.openRoot(doc('A'));
  y = 120;
  await s.navigateNested(doc('B'));
  y = 480;
  await s.goBack();
  assert.equal(s.current.anchor.offsetPx, 120);
  y = 145;
  await s.goForward();
  assert.equal(s.current.anchor.offsetPx, 480);
  y = 510;
  await s.goBack();
  assert.equal(s.current.anchor.offsetPx, 145);
  const prior = s.entries;
  dirty = true;
  assert.equal(await s.navigateNested(doc('C')), false);
  dirty = false;
  await assert.rejects(
    s.navigateNested(async () => {
      throw Error('denied');
    }),
  );
  assert.equal(prior, s.entries);
  assert.equal(s.canGoForward, true);
  assert.equal(s.entries[1].anchor.offsetPx, 510);
  const delayed = s.navigateNested(async () => doc('C'));
  const repeated = s.goForward();
  s.cancel();
  assert.equal(await repeated, false);
  assert.equal(await delayed, false);
  assert.equal(s.entries, prior);
  await s.navigateNested(doc('C'));
  assert.equal(s.canGoForward, false);
  await s.openRoot(doc('D'));
  assert.equal(s.cursor, 0);
  await s.navigateNested(doc('D'));
  assert.notEqual(s.entries[0].visitId, s.current.visitId);
  await s.closeReader();
  assert.equal(s.cursor, -1);
});
test('failed save never starts load and does not consume a visit', async () => {
  const stack = new DocumentNavStack({
    capture: () => ({ blockIndex: 0, offsetPx: 0 }),
    dirty: () => true,
    prompt: async () => 'save',
    save: async () => false,
  });
  assert.equal(await stack.openRoot(async () => assert.fail()), false);
});
test('LRU charges versions, promotes hits and purges on pressure', () => {
  const c = new SnapshotCache<number>();
  for (let i = 0; i < 8; i++) c.put(String(i), i, 128);
  c.get('0');
  c.put('8', 8, 128);
  assert.equal(c.size, 8);
  assert.equal(c.get('1'), undefined);
  assert.equal(c.get('0'), 0);
  c.put('a', 4, 16777216);
  assert.equal(c.size, 1);
  assert.equal(c.put('b', 5, 16777217), false);
  assert.notEqual(snapshotKey(doc('A'), '1', '1'), snapshotKey({ ...doc('A'), grantRef: 'b' }, '1', '1'));
  c.onMemoryPressure();
  assert.equal(c.bytes, 0);
});
test('relative path policy preserves safe escapes and literal parent steps only under a grant', () => {
  for (const path of [
    'foo.exe',
    '/foo.md',
    '//a.md',
    'a%2fb.md',
    '%252e%252e/a.md',
    '%2e./a.md',
    'a%5cb.md',
    'a.md?x',
    'https://u:p@host',
    'file:a.md',
    'NUL.md',
    'a//b.md',
    '%ff.md',
  ])
    assert.equal(classifyLink(path).type, 'blocked', path);
  const link = classifyLink('../foo%20bar.md#here');
  assert.equal(link.type, 'nested');
  assert.deepEqual(resolveSibling(['sub', 'a.md'], link.parts), ['foo bar.md']);
  assert.throws(() => resolveSibling(['a.md'], link.parts));
  assert.equal(classifyLink('#here').type, 'anchor');
});

import vectors from './vectors.v1.json' with { type: 'json' };

test('v1 cross-host history vectors include the live offset at the current cursor', async () => {
  let offset = 0,
    conflict = false;
  const s = new DocumentNavStack({
    capture: () => ({ blockIndex: 0, offsetPx: offset }),
    dirty: () => conflict,
    prompt: async () => 'save',
    save: async () => false,
  });
  assert.equal(vectors.version, 1);
  for (const step of vectors.steps) {
    offset = step.scrollBefore ?? offset;
    conflict = step.failure === 'conflict';
    const target = async () => {
      if (step.failure === 'denied') throw Error('denied');
      return doc(step.target!);
    };
    const action =
      step.intent === 'root'
        ? s.openRoot(target)
        : step.intent === 'nested'
          ? s.navigateNested(target)
          : step.intent === 'back'
            ? s.goBack()
            : s.goForward();
    if (step.failure === 'denied') await assert.rejects(action, /denied/);
    else assert.equal(await action, !step.failure);
    if (!step.failure) offset = step.scrollTo ?? s.current.anchor.offsetPx;
    assert.equal(s.cursor, step.cursor);
    assert.equal(s.canGoBack, step.cursor > 0);
    assert.equal(s.canGoForward, step.cursor + 1 < step.keys.length);
    assert.deepEqual(
      s.entries.map((v) => v.documentKey),
      step.keys,
    );
    assert.deepEqual(
      s.entries.map((v, i) => (i === s.cursor ? offset : v.anchor.offsetPx)),
      step.offsets,
    );
  }
});
