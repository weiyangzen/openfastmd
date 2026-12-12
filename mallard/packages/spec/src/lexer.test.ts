import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { lex, SPEC_DIAGNOSTIC_CODES } from './index.ts';

const CONFORMANCE_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'conformance');

function assertExactSpans(src: string, tokens: ReturnType<typeof lex>['tokens']): void {
  for (const tok of tokens) {
    if (tok.span.end.offset > tok.span.start.offset) {
      assert.equal(src.slice(tok.span.start.offset, tok.span.end.offset), tok.text);
    } else {
      assert.equal(tok.text, '');
      assert.ok(tok.kind === 'indent' || tok.kind === 'dedent');
    }
    const before = src.slice(0, tok.span.start.offset).split('\n');
    assert.deepEqual([tok.span.start.line, tok.span.start.column], [before.length, before[before.length - 1].length + 1]);
  }
}

test('lex: empty source produces empty streams', () => {
  assert.deepEqual(lex(''), { tokens: [], comments: [], diagnostics: [] });
});

test('lex: exact UTF-16 spans with CJK, emoji surrogate pairs, and CRLF', () => {
  const src = 'flowchart LR\r\n  root["🚀 发布计划"] --> done["完成"]';
  const res = lex(src);
  assert.deepEqual(res.diagnostics, []);
  assertExactSpans(src, res.tokens);
  const strTokens = res.tokens.filter((t) => t.kind === 'string');
  assert.deepEqual(strTokens.map((t) => t.value), ['🚀 发布计划', '完成']);
});

test('lex: quoted string escapes and markdown strings', () => {
  const src = 'A["line1\\n\\"quoted\\" \\\\ \\u0041"] --> B["`**Bold** _italic_`"]';
  const res = lex(src);
  assert.deepEqual(res.diagnostics, []);
  assertExactSpans(src, res.tokens);
  const str = res.tokens.find((t) => t.kind === 'string');
  assert.equal(str?.value, 'line1\n"quoted" \\ A');
  const md = res.tokens.find((t) => t.kind === 'markdownString');
  assert.equal(md?.value, '**Bold** _italic_');
  assert.equal(md?.text, '"`**Bold** _italic_`"');
});

test('lex: unclosed string and unclosed markdown string emit E_UNCLOSED_STRING at opener', () => {
  const bad1 = lex('A["unclosed');
  assert.equal(bad1.diagnostics[0]?.code, SPEC_DIAGNOSTIC_CODES.E_UNCLOSED_STRING);
  assert.equal(bad1.diagnostics[0]?.line, 1);
  assert.equal(bad1.diagnostics[0]?.column, 3);
  assertExactSpans('A["unclosed', bad1.tokens);

  const bad2 = lex('B["`unclosed md');
  assert.equal(bad2.diagnostics[0]?.code, SPEC_DIAGNOSTIC_CODES.E_UNCLOSED_STRING);
  assert.equal(bad2.diagnostics[0]?.line, 1);
  assert.equal(bad2.diagnostics[0]?.column, 3);
});

test('lex: comments and multi-line %%{init}%% directives preserved verbatim', () => {
  const src = [
    '%%{init: {',
    '  "flowchart": { "curve": "linear" }',
    '}}%%',
    'flowchart LR',
    '  %% inline indented comment (with stray [ bracket inside comment',
    '  a[Box] --> b',
  ].join('\n');
  const res = lex(src);
  assert.deepEqual(res.diagnostics, []);
  assertExactSpans(src, res.tokens);
  assert.equal(res.comments.length, 2);
  assert.equal(res.comments[0].line, 1);
  assert.ok(res.comments[0].text.startsWith('%%{init:'));
  assert.ok(res.comments[0].text.endsWith('}%%'));
  assert.equal(res.comments[1].line, 5);
  assert.equal(res.comments[1].text, '%% inline indented comment (with stray [ bracket inside comment');
});

test('lex: indentation stack ignores blank/comment lines and emits matching indent/dedent', () => {
  const src = 'root\n  child1\n\n  %% comment\n    grandchild\nback';
  const res = lex(src);
  assertExactSpans(src, res.tokens);
  const kinds = res.tokens.filter((t) => t.kind === 'indent' || t.kind === 'dedent').map((t) => t.kind);
  assert.deepEqual(kinds, ['indent', 'indent', 'dedent', 'dedent']);

  const eofIndented = lex('a\n  b');
  assert.deepEqual(eofIndented.tokens.filter((t) => t.kind === 'indent' || t.kind === 'dedent').map((t) => t.kind), ['indent', 'dedent']);
});

test('lex: bracket stack detects unclosed and unmatched brackets accurately', () => {
  const unclosed = lex('A[open\nB --> C');
  assert.equal(unclosed.diagnostics.length, 1);
  assert.deepEqual(
    [unclosed.diagnostics[0].code, unclosed.diagnostics[0].severity, unclosed.diagnostics[0].line, unclosed.diagnostics[0].column],
    [SPEC_DIAGNOSTIC_CODES.E_UNCLOSED_BRACKET, 'error', 1, 2],
  );

  const nestedUnclosed = lex('A[(inner]');
  assert.ok(nestedUnclosed.diagnostics.some((d) => d.code === SPEC_DIAGNOSTIC_CODES.E_UNCLOSED_BRACKET && d.column === 3));

  const unmatched = lex('A] --> B');
  assert.ok(unmatched.diagnostics.some((d) => d.code === SPEC_DIAGNOSTIC_CODES.E_UNMATCHED_BRACKET && d.line === 1 && d.column === 2));
});

test('lex: arrows across flowchart, sequence, ER, class, petri, and monochrome style tokens', () => {
  const src = [
    'flowchart LR',
    '  plan[Draft] e1@--> gate{Gate}',
    '  gate -->|ok| ship["`**Ship**`"]',
    '  gate ~~~ db',
    '  ship --o archive((Archive))',
    '  p_lock o--> t_run',
    '  classDef neutral fill:#d9d9d9,stroke:#333333',
  ].join('\n');
  const res = lex(src);
  assert.deepEqual(res.diagnostics, []);
  assertExactSpans(src, res.tokens);
  const arrows = res.tokens.filter((t) => t.kind === 'arrow').map((t) => t.text);
  assert.deepEqual(arrows, ['-->', '-->', '~~~', '--o', 'o-->']);
});

test('lex: accepts all upstream mermaid accept samples and valid topology samples with zero error diagnostics', () => {
  const manifestPath = join(CONFORMANCE_DIR, 'manifest.json');
  if (!existsSync(manifestPath)) return;
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const files: string[] = [];
  for (const arr of Object.values(manifest.diagrams) as string[][]) {
    files.push(...arr.filter((f) => f.includes('/accept/')));
  }
  for (const rec of Object.values(manifest.topology) as Array<{ valid: string[] }>) {
    files.push(...rec.valid);
  }
  assert.ok(files.length > 300);
  for (const rel of files) {
    const src = readFileSync(join(CONFORMANCE_DIR, rel), 'utf8');
    const res = lex(src);
    const errs = res.diagnostics.filter((d) => d.severity === 'error');
    assert.deepEqual(errs, [], `${rel}: unexpected lex errors: ${JSON.stringify(errs)}`);
    assertExactSpans(src, res.tokens);
  }
});
