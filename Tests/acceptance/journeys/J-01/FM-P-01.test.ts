// J-01 slice of FM-P-01: the shared lexer keeps every byte addressable (spans, strings, comments, brackets).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spec } from '../../lib/need.ts';
import { goldenFence } from '../../lib/repo.ts';

const FENCE = goldenFence('j01-superset').source;
const BODY = FENCE.split('\n---\n').slice(1).join('\n---\n'); // diagram text after the frontmatter
const lineOf = (s: string, needle: string) => s.split('\n').findIndex((l) => l.includes(needle)) + 1;

test('J-01 lex: every token is the exact source slice of its span (line/column 1-based)', async () => {
  const r = (await spec()).lex(BODY);
  assert.deepEqual(r.diagnostics.filter((d: any) => d.severity === 'error'), []);
  const real = r.tokens.filter((t: any) => t.span.end.offset > t.span.start.offset);
  assert.ok(real.length > 40, 'tokens for the whole superset body');
  for (const t of real) {
    assert.equal(BODY.slice(t.span.start.offset, t.span.end.offset), t.text);
    const before = BODY.slice(0, t.span.start.offset).split('\n');
    assert.deepEqual([t.span.start.line, t.span.start.column], [before.length, before.at(-1)!.length + 1], `span of ${t.text}`);
  }
});

test('J-01 lex: quoted strings unescape, Markdown strings keep their own kind', async () => {
  const src = 'A["say \\"hi\\""] --> B["`**Ship** _it_`"]';
  const { tokens } = (await spec()).lex(src);
  assert.ok(tokens.some((t: any) => t.kind === 'string' && t.value === 'say "hi"'), 'unescaped string value');
  assert.ok(tokens.some((t: any) => t.kind === 'markdownString' && t.text.includes('**Ship** _it_')), 'markdown string token');
});

test('J-01 lex: comments and %%{init}%% directives are preserved verbatim with their lines', async () => {
  const { comments } = (await spec()).lex(BODY);
  for (const needle of ['%% top-level comment survives the round trip', '%%{init:']) {
    const line = lineOf(BODY, needle);
    assert.ok(comments.some((c: any) => c.line === line && c.text.trim() === BODY.split('\n')[line - 1].trim()), needle);
  }
});

test('J-01 lex: an unclosed bracket is an error at the bracket; indentation yields indent/dedent', async () => {
  const { lex } = await spec();
  const bad = lex('A[open\nB --> C').diagnostics.filter((d: any) => d.severity === 'error');
  assert.ok(bad.some((d: any) => d.line === 1 && d.column === 2), JSON.stringify(bad));
  const kinds = lex('a\n  b\nc').tokens.map((t: any) => t.kind);
  assert.ok(kinds.indexOf('indent') > -1 && kinds.indexOf('dedent') > kinds.indexOf('indent'), kinds.join(' '));
});
