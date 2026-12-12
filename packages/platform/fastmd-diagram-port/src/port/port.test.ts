import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { DiagramSurfacePort, WireKind } from './types.ts';
import { assertDiagramSurfacePort, isDiagramSurfacePort, loadWireSchema, PORT_MEMBERS, validateWire, WIRE_KINDS, WIRE_SCHEMA_IDS, wireSchemaPath } from './index.ts';

const SCHEMA_DIR = dirname(wireSchemaPath('sourcePatch'));

function isPlainObj(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function matchesSchema(val: unknown, schema: Record<string, unknown>, root: Record<string, unknown>): boolean {
  if (typeof schema.$ref === 'string' && schema.$ref.startsWith('#/$defs/')) {
    const defName = schema.$ref.slice('#/$defs/'.length);
    const defs = root.$defs as Record<string, Record<string, unknown>>;
    return matchesSchema(val, defs[defName], root);
  }
  if (schema.not && matchesSchema(val, schema.not as Record<string, unknown>, root)) return false;
  if ('const' in schema && val !== schema.const) return false;
  if (Array.isArray(schema.enum) && !schema.enum.includes(val)) return false;
  if (schema.type === 'object' && !isPlainObj(val)) return false;
  if (schema.type === 'array' && !Array.isArray(val)) return false;
  if (schema.type === 'string' && typeof val !== 'string') return false;
  if (schema.type === 'boolean' && typeof val !== 'boolean') return false;
  if (schema.type === 'number' && (typeof val !== 'number' || !Number.isFinite(val))) return false;
  if (schema.type === 'integer' && (typeof val !== 'number' || !Number.isInteger(val))) return false;
  if (typeof val === 'number' && typeof schema.minimum === 'number' && val < schema.minimum) return false;
  if (typeof val === 'string') {
    if (typeof schema.minLength === 'number' && val.length < schema.minLength) return false;
    if (typeof schema.pattern === 'string' && !new RegExp(schema.pattern).test(val)) return false;
  }
  if (Array.isArray(val) && isPlainObj(schema.items)) {
    if (!val.every((item) => matchesSchema(item, schema.items as Record<string, unknown>, root))) return false;
  }
  if (isPlainObj(val)) {
    if (Array.isArray(schema.required) && !schema.required.every((k) => Object.hasOwn(val, k as string))) return false;
    const props = (schema.properties as Record<string, Record<string, unknown>> | undefined) ?? {};
    if (schema.additionalProperties === false) {
      for (const k of Object.keys(val)) {
        if (!Object.hasOwn(props, k)) return false;
      }
    }
    for (const [k, propSchema] of Object.entries(props)) {
      if (Object.hasOwn(val, k) && !matchesSchema(val[k], propSchema, root)) return false;
    }
  }
  if (Array.isArray(schema.anyOf) && !schema.anyOf.some((s) => matchesSchema(val, s as Record<string, unknown>, root))) {
    return false;
  }
  if (Array.isArray(schema.allOf) && !schema.allOf.every((s) => matchesSchema(val, s as Record<string, unknown>, root))) {
    return false;
  }
  if (schema.if && schema.then && matchesSchema(val, schema.if as Record<string, unknown>, root)) {
    if (!matchesSchema(val, schema.then as Record<string, unknown>, root)) return false;
  }
  return true;
}

class StubSurface implements DiagramSurfacePort {
  edition = 'open' as const;
  colorMode = 'monochrome-bw' as const;
  supportsInteractiveCanvas = false;
  supportsStylePresets = false;
  async mountInline() {
    return { diagnostics: [], dispose() {} };
  }
  async mountExpandedCanvas() {
    return { diagnostics: [], dispatch() {}, selectCell: () => [], dispose() {} };
  }
  setPolarity() {}
  setDualViewMode() {}
  applyExternalSourceUpdate() {}
  setReadOnly() {}
  dispose() {}
}

test('PORT_MEMBERS and assertDiagramSurfacePort validate shape, prototype methods, and report all missing/invalid members', () => {
  assert.equal(Object.isFrozen(PORT_MEMBERS), true);
  assert.equal(PORT_MEMBERS.length, 11);

  assert.throws(
    () => assertDiagramSurfacePort(null),
    (err: Error) => PORT_MEMBERS.every((m) => err.message.includes(m)),
  );
  assert.throws(
    () => assertDiagramSurfacePort({ edition: 'open' }),
    (err: Error) => PORT_MEMBERS.slice(1).every((m) => err.message.includes(m)),
  );

  const badTypes = new StubSurface() as unknown as Record<string, unknown>;
  badTypes.edition = 'trial';
  badTypes.colorMode = 'rgb';
  badTypes.supportsInteractiveCanvas = 'false';
  badTypes.mountInline = 'not-a-fn';
  assert.throws(
    () => assertDiagramSurfacePort(badTypes),
    (err: Error) =>
      err.message.includes('edition') &&
      err.message.includes('colorMode') &&
      err.message.includes('supportsInteractiveCanvas') &&
      err.message.includes('mountInline'),
  );
  assert.equal(isDiagramSurfacePort(badTypes), false);

  const stub = new StubSurface();
  assert.doesNotThrow(() => assertDiagramSurfacePort(stub));
  assert.equal(isDiagramSurfacePort(stub), true);

  const closedPort: DiagramSurfacePort = {
    edition: 'closed',
    colorMode: 'polychrome',
    supportsInteractiveCanvas: true,
    supportsStylePresets: true,
    mountInline: stub.mountInline,
    mountExpandedCanvas: stub.mountExpandedCanvas,
    setPolarity: stub.setPolarity,
    setDualViewMode: stub.setDualViewMode,
    applyExternalSourceUpdate: stub.applyExternalSourceUpdate,
    setReadOnly: stub.setReadOnly,
    dispose: stub.dispose,
  };
  assert.doesNotThrow(() => assertDiagramSurfacePort(closedPort));
});

test('all 9 wire-format JSON Schemas and valid/invalid fixtures agree with validateWire', () => {
  assert.equal(Object.isFrozen(WIRE_KINDS), true);
  assert.equal(WIRE_KINDS.length, 9);

  const schemas = new Map<WireKind, Record<string, unknown>>();
  for (const kind of WIRE_KINDS) {
    const schema = loadWireSchema(kind);
    assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
    assert.equal(schema.$id, WIRE_SCHEMA_IDS[kind]);
    assert.equal(schema.additionalProperties, false, kind);
    schemas.set(kind, schema);
  }

  const validFiles = readdirSync(join(SCHEMA_DIR, 'valid')).filter((f) => f.endsWith('.json')).sort();
  const invalidFiles = readdirSync(join(SCHEMA_DIR, 'invalid')).filter((f) => f.endsWith('.json')).sort();
  assert.ok(validFiles.length >= WIRE_KINDS.length);
  assert.ok(invalidFiles.length >= WIRE_KINDS.length);

  for (const file of validFiles) {
    const kind = file.split('.')[0] as WireKind;
    const data = JSON.parse(readFileSync(join(SCHEMA_DIR, 'valid', file), 'utf8'));
    const res = validateWire(kind, data);
    assert.equal(res.ok, true, `valid/${file}: ${res.errors.join('; ')}`);
    assert.deepEqual(res.errors, []);
    const schema = schemas.get(kind)!;
    assert.equal(matchesSchema(data, schema, schema), true, `schema valid/${file}`);
  }

  for (const file of invalidFiles) {
    const kind = file.split('.')[0] as WireKind;
    const data = JSON.parse(readFileSync(join(SCHEMA_DIR, 'invalid', file), 'utf8'));
    const res = validateWire(kind, data);
    assert.equal(res.ok, false, `invalid/${file} unexpectedly passed validateWire`);
    assert.ok(res.errors.length > 0, `invalid/${file} returned no errors`);
    if (!file.includes('inverted-range')) {
      const schema = schemas.get(kind)!;
      assert.equal(matchesSchema(data, schema, schema), false, `schema invalid/${file} unexpectedly passed`);
    }
  }
});

test('validateWire enforces edge cases across all wire kinds', () => {
  assert.equal(validateWire('unknownKind', {}).ok, false);
  assert.equal(validateWire('fingerprint', null).ok, false);
  assert.equal(validateWire('fingerprint', []).ok, false);

  assert.equal(
    validateWire('sourcePatch', {
      fenceIndex: 1,
      mallard: { view: 'split' },
      source: { startLine: 1, endLine: 2, lines: ['a'] },
    }).ok,
    true,
  );
  assert.equal(validateWire('sourcePatch', { fenceIndex: 0, mallard: {}, source: undefined }).ok, true);
  assert.equal(validateWire('sourcePatch', { fenceIndex: 0, mallard: undefined }).ok, false);
  assert.equal(validateWire('sourcePatch', { fenceIndex: 0, mallard: null }).ok, false);
  assert.equal(validateWire('sourcePatch', { fenceIndex: 0, source: { startLine: 3, endLine: 2, lines: [] } }).ok, false);

  assert.equal(validateWire('fingerprint', { mtimeMs: Number.NaN, byteSize: 0 }).ok, false);
  assert.equal(validateWire('fingerprint', { mtimeMs: -1, byteSize: 0 }).ok, false);

  assert.equal(validateWire('documentEdit', { startLine: 1, endLine: 1, lines: [123] }).ok, false);

  assert.equal(validateWire('saveRequest', {
    documentId: '',
    expectedFingerprint: { mtimeMs: 0, byteSize: 0 },
    edit: { startLine: 1, endLine: 1, lines: [] },
  }).ok, false);
  assert.equal(validateWire('saveRequest', {
    documentId: 'd1',
    expectedFingerprint: { mtimeMs: 0, byteSize: 0 },
    edit: { startLine: 1, endLine: 1, lines: [], extra: true },
  }).ok, false);

  assert.equal(validateWire('saveResult', { documentId: 'd1', status: 'rejected', message: 'read-only' }).ok, true);
  assert.equal(validateWire('saveResult', {
    documentId: 'd1',
    status: 'rejected',
    fingerprint: { mtimeMs: 1, byteSize: 1.5 },
  }).ok, false);

  assert.equal(validateWire('documentOpened', {
    documentId: 'd1',
    displayName: 'note.md',
    redactedPath: 'docs/note.md',
    openedAt: '2026-12-05T10:00:00.123Z',
    via: 'explicit-path',
  }).ok, true);
  for (const badPath of ['', '/abs.md', '\\share\\a.md', 'C:\\a.md', 'c:/a.md']) {
    assert.equal(validateWire('documentOpened', {
      documentId: 'd1',
      displayName: 'a.md',
      redactedPath: badPath,
      openedAt: '2026-12-05T10:00:00Z',
      via: 'picker',
    }).ok, false, badPath);
  }
  for (const badTs of ['2026-12-05T10:00:00+02:00', '2026-02-29T10:00:00Z', 'not-a-timestamp']) {
    assert.equal(validateWire('documentOpened', {
      documentId: 'd1',
      displayName: 'a.md',
      redactedPath: 'a.md',
      openedAt: badTs,
      via: 'share',
    }).ok, false, badTs);
  }

  assert.equal(validateWire('appDataRequest', { op: 'put', key: 'a', value: '' }).ok, true);
  assert.equal(validateWire('appDataRequest', { op: 'get', key: 'a'.repeat(64) }).ok, true);
  assert.equal(validateWire('appDataRequest', { op: 'get', key: 'a'.repeat(65) }).ok, false);
  assert.equal(validateWire('appDataRequest', { op: 'get' }).ok, false);
  assert.equal(validateWire('appDataRequest', { op: 'clear', key: 'Bad Key' }).ok, false);
  assert.equal(validateWire('appDataRequest', { op: 'put', key: 'ok', value: 42 }).ok, false);

  assert.equal(validateWire('recentLedger', { entries: [] }).ok, true);
  assert.equal(validateWire('recentLedger', {
    entries: [{ entryId: '', displayName: 'a', redactedPath: 'a.md', lastOpenedAt: '2026-12-05T10:00:00Z', missing: true }],
  }).ok, false);
  assert.equal(validateWire('recentLedger', {
    entries: [{ entryId: 'r1', displayName: 'a', redactedPath: '/abs/a.md', lastOpenedAt: '2026-12-05T10:00:00Z', missing: true }],
  }).ok, false);

  assert.equal(validateWire('bridgeMessage', { v: 1, id: '', kind: 'event', type: 'x', payload: {} }).ok, false);
  assert.equal(validateWire('bridgeMessage', { v: 1, id: '1', kind: 'response', type: 'x', payload: [] }).ok, false);
});
