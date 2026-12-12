// J-13 slice of FM-D-03: the shared Rust trigger engine decides every scenario of the trigger contract.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ROOT } from '../../lib/repo.ts';
import { guard } from '../../lib/guards.ts';
import { assertTrigger } from '../../lib/probe.ts';

test('J-13 fastmd-platform trigger probe: single .md previews, Space again closes, everything else released, churn reads 0 files', () => {
  assertTrigger('platform');
});
test('J-13 Rust desktop crates and the Tauri app: zero pointer-driven trigger code', () => {
  const g = guard('pointer_trigger_scan', ROOT, 'crates', 'apps');
  assert.equal(g.status, 0, g.out);
});
