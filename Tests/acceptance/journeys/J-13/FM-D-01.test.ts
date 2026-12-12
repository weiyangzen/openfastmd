// J-13 slice of FM-D-01: Finder select -> Space on the real host (T2 evidence); zero pointer-driven triggers in the macOS host.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ROOT } from '../../lib/repo.ts';
import { guard } from '../../lib/guards.ts';
import { checkEvidence } from '../../lib/evidence.ts';

test('J-13 macOS host source: zero hover, cursor polling, screen capture and AX hit-testing', () => {
  const g = guard('pointer_trigger_scan', ROOT, 'apps/macos', 'packages/endpoints/desktop/macos');
  assert.equal(g.status, 0, g.out);
});
test('J-13 macOS Aqua evidence covers the full trigger suite (single .md previews, four release classes, no reads)', () => {
  checkEvidence('FM-D-01', ['per_session']);
});
