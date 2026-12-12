import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as core from '@mallard/core';
import type { DialectCodec } from '@mallard/spec';
import { hasZeroChroma } from './chroma.ts';
import { runCli } from './cli.ts';

function makeEnv(files: Record<string, string>) {
  let out = '';
  let err = '';
  const dialects: DialectCodec = {
    parse(source: string) {
      if (source.startsWith('BAD')) {
        return {
          ir: core.dag({ nodes: ['a'], edges: [] }),
          diagnostics: [{ code: 'E_DAG_CYCLE', severity: 'error', line: 3, column: 5, message: 'cycle' }],
        };
      }
      if (source.startsWith('OPAQUE')) {
        return {
          ir: { type: 'opaque', keyword: 'zenuml', source },
          diagnostics: [{ code: 'W_UNKNOWN_DIAGRAM', severity: 'warning', line: 1, column: 1, message: 'unknown' }],
        };
      }
      if (source.startsWith('MATRIX')) {
        return {
          ir: core.matrix({
            kind: 'dsm',
            rows: ['a', 'b'],
            values: [[0, 1], [1, 0]],
          }),
          diagnostics: [],
        };
      }
      return {
        ir: core.dag({ nodes: ['a', 'b'], edges: [['a', 'b']] }),
        diagnostics: [],
      };
    },
    serialize() {
      return 'dag dependency\n  a --> b';
    },
  };
  return {
    get out() { return out; },
    get err() { return err; },
    env: {
      dialects,
      readFile: (p: string) => {
        if (!(p in files)) throw new Error('ENOENT');
        return files[p];
      },
      stdout: (s: string) => { out += s; },
      stderr: (s: string) => { err += s; },
    },
  };
}

test('runCli validate, parse, format, matrix, svg, and check-compat cover success and failure paths', async () => {
  const files = {
    'bad.mmd': 'BAD',
    'ok.mmd': 'dag dependency\n  a --> b',
    'mat.mmd': 'MATRIX',
    'opaque.mmd': 'OPAQUE',
    'alias.mmd': '---\nmallard:\n  sidecar: ./x.json\n---\nradar\n  axis A,B',
  };

  // validate
  const vBad = makeEnv(files);
  assert.equal(await runCli(['validate', 'bad.mmd'], vBad.env), 1);
  assert.ok((vBad.out + vBad.err).includes('E_DAG_CYCLE 3:5 cycle'));

  const vOk = makeEnv(files);
  assert.equal(await runCli(['validate', 'ok.mmd'], vOk.env), 0);

  // parse
  const pOk = makeEnv(files);
  assert.equal(await runCli(['parse', 'ok.mmd'], pOk.env), 0);
  assert.equal(JSON.parse(pOk.out).ir.type, 'dag');

  // format
  const fmtOk = makeEnv(files);
  assert.equal(await runCli(['format', 'ok.mmd'], fmtOk.env), 0);
  assert.equal(fmtOk.out, 'dag dependency\n  a --> b\n');

  // matrix (HTML, JSON, SVG, reorder)
  const mHtml = makeEnv(files);
  assert.equal(await runCli(['matrix', 'mat.mmd', '--reorder', 'topological'], mHtml.env), 0);
  assert.ok(mHtml.out.includes('<table') && hasZeroChroma(mHtml.out));

  const mJson = makeEnv(files);
  assert.equal(await runCli(['matrix', 'ok.mmd', '--json'], mJson.env), 0);
  assert.equal(JSON.parse(mJson.out).type, 'matrix');

  // svg (light, dark, headless opaque refusal)
  const sOk = makeEnv(files);
  assert.equal(await runCli(['svg', 'ok.mmd', '--polarity', 'dark'], sOk.env), 0);
  assert.ok(sOk.out.includes('<svg') && sOk.out.includes('data-mallard-polarity="dark"') && hasZeroChroma(sOk.out));

  const sOpaque = makeEnv(files);
  assert.equal(await runCli(['svg', 'opaque.mmd'], sOpaque.env), 1);
  assert.ok(sOpaque.err.includes('E_SVG_UNSUPPORTED'));

  // check-compat
  const cc = makeEnv(files);
  assert.equal(await runCli(['check-compat', 'alias.mmd'], cc.env), 0);
  assert.ok(cc.out.includes('W_SIDECAR_RESERVED'));
  assert.ok(cc.out.includes('W_ALIAS_NOT_UPSTREAM'));
  assert.ok(cc.out.includes('category=alias'));

  const ccStrict = makeEnv(files);
  assert.equal(await runCli(['check-compat', '--strict', 'alias.mmd'], ccStrict.env), 1);

  // help & missing args
  const help = makeEnv(files);
  assert.equal(await runCli(['--help'], help.env), 0);
  assert.ok(help.out.includes('Usage: mallard'));

  const missing = makeEnv(files);
  assert.equal(await runCli(['svg', 'nope.mmd'], missing.env), 1);
});
