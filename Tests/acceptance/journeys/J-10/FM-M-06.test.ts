// J-10 slice of FM-M-06: zero legacy terminal-fork residue in the repository (design documents excepted).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { run } from '../../lib/repo.ts';

test('J-10 repository-wide residue of the legacy terminal fork is 0 (tracked and candidate files)', () => {
  const terms = ['wave' + 'term', 'fastmd' + '-wave'];
  const r = run('git', ['grep', '--untracked', '-Il', '-i', ...terms.flatMap((t) => ['-e', t]), '--', '.', ':!Docs/refactor', ':!verify']);
  assert.ok(r.status === 0 || r.status === 1, r.out);
  assert.deepEqual(r.stdout.split('\n').filter(Boolean), []);
});
