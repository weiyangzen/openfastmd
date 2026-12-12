// J-13 slice of FM-D-02: the shared ui/ shell carries no pointer-driven preview trigger.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ROOT } from '../../lib/repo.ts';
import { guard } from '../../lib/guards.ts';
import { pkg } from '../../lib/need.ts';

test('J-13 ui/ shell and @fastmd/ui-host: zero hover handlers, cursor polling or screen capture', async () => {
  await pkg('@fastmd/ui-host', 'FM-D-02', 'packages/endpoints/desktop/ui-host');
  const g = guard('pointer_trigger_scan', ROOT, 'ui/src', 'packages/endpoints/desktop/ui-host');
  assert.equal(g.status, 0, g.out);
});
