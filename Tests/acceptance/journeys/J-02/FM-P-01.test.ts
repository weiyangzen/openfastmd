// J-02 (3) slice of FM-P-01: the 17 spellings upstream does not know: 6 forward aliases + 11 opaque unknowns.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spec } from '../../lib/need.ts';

const ALIASES = { radar: 'radar-beta', venn: 'venn-beta', treeView: 'treeView-beta', treeview: 'treeView-beta', wardley: 'wardley-beta', fishbone: 'ishikawa' };
const UNKNOWN = ['zenuml', ...['eventmodeling', 'swimlane', 'agentflow', 'usecase', 'cynefin'].flatMap((k) => [k, `${k}-beta`])];
const has = (r: any, code: string) => r.diagnostics.some((d: any) => d.code === code && d.severity === 'warning');
const errors = (r: any) => r.diagnostics.filter((d: any) => d.severity === 'error');

test('J-02 FORWARD_ALIASES is exactly the six Mallard forward aliases', async () => {
  assert.deepEqual({ ...(await spec()).FORWARD_ALIASES }, ALIASES);
});

test('J-02 11 unknown keywords: opaque lossless passthrough, W_UNKNOWN_DIAGRAM at the keyword line, no error', async () => {
  const { parseOpaque, serializeOpaque } = await spec();
  assert.equal(UNKNOWN.length + Object.keys(ALIASES).length, 17);
  for (const kw of UNKNOWN) {
    const text = `%% leading comment\n${kw}\n  title Opaque sample\n  A->>B: keep me verbatim\n\n  %% trailing comment\n`;
    const r = parseOpaque(text);
    assert.deepEqual(errors(r), [], kw);
    assert.ok(r.diagnostics.some((d: any) => d.code === 'W_UNKNOWN_DIAGRAM' && d.line === 2), kw);
    assert.deepEqual([r.ir.type, r.ir.keyword], ['opaque', kw]);
    assert.equal(serializeOpaque(r.ir), text, `${kw}: byte-identical`);
  }
});

test('J-02 forward aliases normalise to the upstream spelling with W_ALIAS_NOT_UPSTREAM; upstream keywords pass unchanged', async () => {
  const { normalizeAlias } = await spec();
  for (const [alias, up] of Object.entries(ALIASES)) {
    const r = normalizeAlias(`${alias}\n  body line\n`);
    assert.equal(r.source, `${up}\n  body line\n`);
    assert.equal(r.alias, alias);
    assert.ok(has(r, 'W_ALIAS_NOT_UPSTREAM'), alias);
  }
  const plain = normalizeAlias('radar-beta\n  axis A,B,C\n');
  assert.deepEqual([plain.source, plain.alias, plain.diagnostics.length], ['radar-beta\n  axis A,B,C\n', null, 0]);
});

test('J-02 dialect registry: registered keywords dispatch, unknown ones go opaque, duplicates are refused', async () => {
  const reg = (await spec()).createDialectRegistry();
  const toy = { id: 'toy', keywords: ['toy'], parse: (s: string) => ({ ir: { type: 'toy', s }, diagnostics: [] }), serialize: (ir: any) => ir.s };
  reg.register(toy);
  assert.equal(reg.parse('toy\n  a').ir.type, 'toy');
  const opaque = reg.parse('usecase\n  actor A\n');
  assert.equal(opaque.ir.type, 'opaque');
  assert.equal(reg.serialize(opaque.ir), 'usecase\n  actor A\n');
  assert.throws(() => reg.register({ ...toy, id: 'toy2' }));
});
