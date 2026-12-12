import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  createDiagnostic,
  createDialectRegistry,
  DIAGNOSTIC_CODES,
  extractDiagramKeyword,
  findKeywordLocation,
  formatDiagnostic,
  FORWARD_ALIASES,
  hasErrors,
  loadSchema,
  normalizeAlias,
  parseOpaque,
  SCHEMA_IDS,
  SCHEMA_NAMES,
  serializeOpaque,
  SPEC_DIAGNOSTIC_CODES,
  TOPOLOGY_DIAGRAM_IDS,
  TOPOLOGY_ERROR_CODES,
  UPSTREAM_DIAGRAM_IDS,
} from './index.ts';

test('FORWARD_ALIASES matches exact canonical mapping', () => {
  assert.deepEqual(
    { ...FORWARD_ALIASES },
    {
      radar: 'radar-beta',
      venn: 'venn-beta',
      treeView: 'treeView-beta',
      treeview: 'treeView-beta',
      wardley: 'wardley-beta',
      fishbone: 'ishikawa',
    },
  );
  assert.equal(Object.isFrozen(FORWARD_ALIASES), true);
});

test('normalizeAlias rewrites aliases with frontmatter/comments and emits W_ALIAS_NOT_UPSTREAM', () => {
  const input = '---\ntitle: Demo\n---\n%% leading comment\n  fishbone\n  Root\n    Branch\n';
  const out = normalizeAlias(input);
  assert.equal(out.alias, 'fishbone');
  assert.equal(out.source, '---\ntitle: Demo\n---\n%% leading comment\n  ishikawa\n  Root\n    Branch\n');
  assert.equal(out.diagnostics.length, 1);
  assert.deepEqual(
    [out.diagnostics[0].code, out.diagnostics[0].severity, out.diagnostics[0].line, out.diagnostics[0].column],
    [SPEC_DIAGNOSTIC_CODES.W_ALIAS_NOT_UPSTREAM, 'warning', 5, 3],
  );

  const unchanged = normalizeAlias('ishikawa\n  Root\n');
  assert.deepEqual(unchanged, { source: 'ishikawa\n  Root\n', alias: null, diagnostics: [] });

  // Prototype keys are never treated as aliases.
  const proto = normalizeAlias('constructor\n  a\n');
  assert.deepEqual(proto, { source: 'constructor\n  a\n', alias: null, diagnostics: [] });
});

test('extractDiagramKeyword and findKeywordLocation handle directives and CRLF', () => {
  const src = '---\r\ntitle: X\r\n---\r\n%%{init: {\r\n  "theme": "base"\r\n}}%%\r\n  wardley-beta\r\n';
  const loc = findKeywordLocation(src);
  assert.ok(loc);
  assert.equal(loc.keyword, 'wardley-beta');
  assert.equal(loc.line, 7);
  assert.equal(loc.column, 3);
  assert.equal(src.slice(loc.startOffset, loc.endOffset), 'wardley-beta');
  assert.equal(extractDiagramKeyword(src), 'wardley-beta');
});

test('parseOpaque and serializeOpaque preserve source byte-for-byte with W_UNKNOWN_DIAGRAM', () => {
  const src = '%% header\n  eventmodeling\n  lane User\n';
  const parsed = parseOpaque(src);
  assert.deepEqual(parsed.ir, { type: 'opaque', keyword: 'eventmodeling', source: src });
  assert.equal(hasErrors(parsed.diagnostics), false);
  assert.equal(parsed.diagnostics.length, 1);
  assert.deepEqual(
    [parsed.diagnostics[0].code, parsed.diagnostics[0].severity, parsed.diagnostics[0].line, parsed.diagnostics[0].column],
    [SPEC_DIAGNOSTIC_CODES.W_UNKNOWN_DIAGRAM, 'warning', 2, 3],
  );
  assert.equal(serializeOpaque(parsed.ir), src);
});

test('createDialectRegistry dispatches registered dialects, falls back to opaque, and rejects duplicate keywords', () => {
  const reg = createDialectRegistry();
  reg.register({
    id: 'mini',
    keywords: ['mini', 'mini-v2'],
    diagramIds: ['miniDiagram'],
    parse: (s) => ({ ir: { type: 'miniDiagram', body: s }, diagnostics: [] }),
    serialize: (ir) => ir.body,
  });
  assert.deepEqual(reg.keywords(), ['mini', 'mini-v2']);

  const hit = reg.parse('mini-v2\n  a -> b');
  assert.equal(hit.ir.type, 'miniDiagram');
  assert.equal(reg.serialize(hit.ir), 'mini-v2\n  a -> b');

  const fallback = reg.parse('agentflow\n  step 1\n');
  assert.equal(fallback.ir.type, 'opaque');
  assert.equal(fallback.diagnostics[0].code, SPEC_DIAGNOSTIC_CODES.W_UNKNOWN_DIAGRAM);
  assert.equal(reg.serialize(fallback.ir), 'agentflow\n  step 1\n');

  assert.throws(() =>
    reg.register({
      id: 'conflict',
      keywords: ['mini-v2'],
      parse: (s) => ({ ir: { type: 'conflict', s }, diagnostics: [] }),
      serialize: (ir) => ir.s,
    }),
  );
  assert.throws(() => reg.serialize({ type: 'unknown-non-opaque' }));
});

test('diagnostic codes, upstream diagram ids, and topology ids are complete and valid', () => {
  assert.equal(UPSTREAM_DIAGRAM_IDS.length, 30);
  assert.equal(TOPOLOGY_DIAGRAM_IDS.length, 8);
  assert.equal(Object.keys(TOPOLOGY_ERROR_CODES).length, 25);
  for (const code of Object.keys(TOPOLOGY_ERROR_CODES)) {
    assert.equal(DIAGNOSTIC_CODES[code], code);
  }
  const d = createDiagnostic(DIAGNOSTIC_CODES.E_DAG_CYCLE, 'error', 4, 2, 'cycle detected');
  assert.equal(formatDiagnostic(d), 'E_DAG_CYCLE 4:2 cycle detected');
  assert.equal(hasErrors([d]), true);
});

test('all four versioned v1 JSON Schemas load cleanly with $schema and $id', () => {
  assert.deepEqual([...SCHEMA_NAMES], ['ir', 'envelope', 'canvas-contract', 'style-slots']);
  for (const name of SCHEMA_NAMES) {
    const schema = loadSchema(name);
    assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
    assert.equal(schema.$id, SCHEMA_IDS[name]);
    assert.equal(typeof schema.title, 'string');
  }
});
