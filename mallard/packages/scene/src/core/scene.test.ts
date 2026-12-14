import { test } from 'node:test';
import assert from 'node:assert/strict';
import { graph, sha256Hex } from '@mallard/core';
import {
  compileDiagramScene,
  createComponentRegistry,
  escapeXml,
  hydrateScene,
  kinds,
  layers,
  MetricsV1,
  q,
  resolveHit,
  SceneInterpreter,
  sceneDigest,
  sceneSchema,
  scopePrefix,
  ScopeAllocator,
  validateScene,
  VectorWriter,
  type ComponentRegistry,
  type SceneScope,
  type VectorContext,
} from '../index.ts';

const scope: SceneScope = { documentDigest: sha256Hex('same'), fence: 1, occurrence: 2, view: 'single' };
const fixture = () =>
  compileDiagramScene(graph({ nodes: [{ id: 'a', label: 'A' }, 'b'], edges: [['a', 'b']] }));
const registry = (trace: string[] = []) =>
  createComponentRegistry<VectorContext>(
    kinds.map(
      (k) =>
        [
          k,
          (_, it) => {
            trace.push(it.kind);
          },
        ] as const,
    ),
  );
test('closed primitives and sealed reference-bound registry', () => {
  const r = registry();
  assert.equal(kinds.length, 16);
  assert.equal(layers.length, 9);
  assert.ok(kinds.every((k) => Object.hasOwn(sceneSchema.$defs, k)));
  assert.deepEqual(Object.keys(r), [...kinds]);
  assert.equal(Object.getPrototypeOf(r), null);
  assert.ok(Object.isSealed(r) && Object.isFrozen(r));
  const bad = { ...r } as Partial<ComponentRegistry<VectorContext>>;
  delete bad.connector;
  assert.throws(() => createComponentRegistry(bad as ComponentRegistry<VectorContext>));
  assert.throws(() => createComponentRegistry({ ...r, other: () => {} } as ComponentRegistry<VectorContext>));
  assert.throws(() =>
    createComponentRegistry([
      ['connector', () => {}],
      ['connector', () => {}],
    ]),
  );
  assert.throws(() => new SceneInterpreter({ ...r }));
  const res = new SceneInterpreter(r).interpret(fixture(), scope, { mode: 'static' }, registry(), {
    writer: new VectorWriter(),
  });
  assert.equal(res.ok, false);
  assert.ok(!('value' in res));
});
test('deep frozen immutable metrics, canonical key order and scene hydration', () => {
  const s = fixture(),
    json = JSON.parse(JSON.stringify(s));
  assert.ok(Object.isFrozen(MetricsV1.line) && Object.isFrozen(s.items[1].bounds));
  assert.equal(MetricsV1.sizes.math, 16);
  assert.equal(q(-1 / 128), 0);
  assert.equal(q(1 / 128), 1 / 64);
  assert.equal(sceneDigest(hydrateScene(Object.fromEntries(Object.entries(json).reverse()))), sceneDigest(s));
  assert.throws(() => validateScene(s, { nodes: new Set(), edges: new Set() }));
});
test('schema rejects unknown keys, sparse arrays, bad scalars, missing picks and malformed paths', () => {
  for (const change of [
    (s: any) => (s.version = 2),
    (s: any) => (s.items[1].data.raw = 'ignored'),
    (s: any) => (s.items[1].id = s.items[0].id),
    (s: any) => (s.items[1].bounds[0] = NaN),
    (s: any) => (s.items[1].bounds[1] = 0.3),
    (s: any) => (s.items[1].bounds[3] = -1),
    (s: any) => (s.viewBox[0] = 1),
    (s: any) => (s.items[0].layer = 'hits'),
    (s: any) => (s.items[1].kind = 'alien'),
    (s: any) => (s.items[1].hit = { label: 'none', tab: 0 }),
    (s: any) => (s.items[1].data.heading.at = [0, 0]),
    (s: any) => delete s.items[1],
    (s: any) => (s.items.at(-1).data.path[0] = ['L', 20, 20]),
    (s: any) => (s.items[1].data.heading.text = 'x'.repeat(513)),
    (s: any) => (s.items[1].data.outline = 'custom'),
    (s: any) => (s.items[1].bounds = [0, 0, 65537, 3]),
    (s: any) => (s.items[1].data.heading.text = '\udc00'),
    (s: any) => (s.items[1].data.heading.text = 'bad\u0001'),
    (s: any) => (s.items[1].hit.nodeId = 'a b'),
    (s: any) => (s.items[1].id = 'a'.repeat(97)),
    (s: any) => (s.items[1].data.heading.width = 0),
    (s: any) => (s.items = Array(8193).fill(s.items[0])),
  ]) {
    const value = structuredClone(fixture());
    change(value);
    assert.throws(() => hydrateScene(value), String(change));
  }
});
test('IDs are deterministic SHA-256 length-framed fields with output sink collision detection', () => {
  const ids = new ScopeAllocator(scope);
  assert.equal(
    scopePrefix(scope),
    's' + sha256Hex('64:' + scope.documentDigest + '1:11:26:single').slice(0, 32),
  );
  ids.item(12);
  assert.match(ids.next(), /^s[a-f0-9]{32}-i12-d0$/);
  assert.match(ids.next(), /-i12-d1$/);
  assert.notEqual(scopePrefix(scope), scopePrefix({ ...scope, occurrence: 3 }));
  assert.notEqual(scopePrefix(scope), scopePrefix({ ...scope, view: 'matrix' }));
  const sink = new Set<string>();
  new ScopeAllocator(scope, sink);
  assert.throws(() => new ScopeAllocator(scope, sink));
});
test('writer owns all tags, numeric output, XML escaping, and local resource references', () => {
  const w = new VectorWriter();
  w.begin(fixture(), scope);
  w.item(1);
  assert.throws(() => w.hatch('url(other)', '#ffffff'));
  assert.throws(() => w.hatch('#000000', { id: 'missing' }));
  const p = w.hatch('#101010', '#eeeeee');
  w.rect([1, 2, 3, 4], { fill: p });
  assert.throws(() => w.rect([1, 2, 3, 4], { fill: { id: p.id } }));
  assert.throws(() => w.rect([1, 2, 3, 4], { fill: 'url(other)' }));
  assert.throws(() => w.rect([1, 2, Infinity, 4], {}));
  assert.throws(() =>
    w.path(
      [
        ['M', 1, 2],
        ['<bad>', 3, 4],
      ] as any,
      {},
    ),
  );
  assert.throws(() => escapeXml('\u0000'));
  assert.equal(escapeXml('<a>&"\'😀'), '&lt;a&gt;&amp;&quot;&apos;😀');
  const xml = w.finish();
  assert.equal(xml.match(/<pattern\b/g)?.length, 1);
  assert.equal(xml.match(/<\/pattern>/g)?.length, 1);
  assert.ok(xml.endsWith('</svg>') && xml.includes('url(#' + p.id + ')'));
  assert.throws(() => w.finish());
});
test('order is stable, hits and deduplicated focus belong exclusively to live output', () => {
  const trace: string[] = [],
    r = registry(trace),
    interpreter = new SceneInterpreter(r);
  const s = fixture();
  const res = interpreter.interpret(s, scope, { mode: 'live', selected: ['a', 'a'] }, r, {
    writer: new VectorWriter(),
  });
  assert.ok(res.ok);
  assert.deepEqual(trace, ['canvasField', 'connector', 'nodeFrame', 'nodeFrame']);
  assert.equal(res.hits.length, 3);
  assert.equal((res.value.match(/data-pick=/g) ?? []).length, 3);
  assert.equal((res.value.match(/stroke-width=/g) ?? []).length, 3);
  assert.equal(resolveHit(res.hits, 100, 105)?.nodeId, 'a');
  const plain = interpreter.interpret(s, scope, { mode: 'static' }, r, { writer: new VectorWriter() });
  assert.ok(plain.ok);
  assert.equal(plain.hits.length, 0);
  assert.doesNotMatch(plain.value, /data-pick|tabindex|button/);
});
