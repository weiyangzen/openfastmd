// J-13 full journey (FM-M-04): one trigger engine behind every desktop host; product-wide zero pointer triggers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ROOT } from '../../lib/repo.ts';
import { guard } from '../../lib/guards.ts';
import { assertTrigger } from '../../lib/probe.ts';

test('J-13 full: pointer_trigger_scan over the whole product source (apps crates ui ios android packages) is 0', () => {
  const g = guard('pointer_trigger_scan', ROOT);
  assert.equal(g.status, 0, g.out);
});
test('J-13 full: second edition holds the trigger -> the later process installs none (platform + Windows probes)', () => {
  assertTrigger('platform');
  assertTrigger('windows');
});
