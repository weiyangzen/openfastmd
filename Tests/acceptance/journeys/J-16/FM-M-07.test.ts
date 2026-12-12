// J-16 slice of FM-M-07: purge list empty in HEAD, zero personal paths in the open projection, archive tags resolve,
// no screenshot directories or images.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ROOT, run } from '../../lib/repo.ts';
import { guard } from '../../lib/guards.ts';

const PURGE = ['ios/docs/reports', 'ios/docs/screenshots', 'android/docs/reports', 'android/docs/screenshots', 'Docs/Test_Logs', 'Docs/Notes',
  'Docs/Screenshots', ':(glob)Docs/todos_2026040[3-9].md', 'Docs/Layer_1_Blueprint.md', 'Docs/Stage1_Mobile_Blueprint.md', 'Docs/Stage2_Blueprint.md', 'Docs/Stage3_Blueprint.md'];
const files = () => run('git', ['ls-files', '-co', '--exclude-standard']).stdout.split('\n').filter(Boolean);

test('J-16 the purge list (ledger 2.1) has zero tracked or candidate files', () => {
  const left = run('git', ['ls-files', '-co', '--exclude-standard', '--', ...PURGE]).stdout.split('\n').filter(Boolean);
  assert.deepEqual(left, []);
});

test('J-16 open projection of HEAD: zero personal home paths and private addresses (head_leak_scan)', () => {
  const g = guard('head_leak_scan', ROOT);
  assert.equal(g.status, 0, g.out);
});

test('J-16 the seven stage/dev archive tags and the pre-refactor baseline tag resolve to commits', () => {
  const tags = ['macos', 'windows', 'linux', 'web', 'ios', 'android'].map((h) => `archive/stage3-${h}`)
    .concat(['archive/dev-' + 'wave' + 'term', 'archive/pre-mallard-refactor-v0']);
  assert.deepEqual(tags.filter((t) => run('git', ['rev-parse', '--verify', '--quiet', `${t}^{commit}`]).status !== 0), []);
});

test('J-16 zero screenshot directories and zero committed images/recordings outside icon assets', () => {
  const bad = files().filter((f) => /screen[ _-]?shots?(\/|$)/i.test(f) || (/\.(png|jpe?g|gif|webp|heic|mov|mp4)$/i.test(f)
    && !/^Docs\/zenlayout\/|(^|\/)icons\/|\.xcassets\/|\/res\/(mipmap|drawable)[^/]*\//.test(f)));
  assert.deepEqual(bad.slice(0, 20), []);
});
