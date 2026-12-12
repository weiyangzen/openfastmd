// J-13 slice of FM-D-05: GNOME Files previewer on Wayland and X11; keys are never consumed; downgrade is signed and declared.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { json } from '../../lib/repo.ts';
import { assertTrigger } from '../../lib/probe.ts';
import { checkEvidence } from '../../lib/evidence.ts';

test('J-13 Linux probe: keys pass through, a single local .md preview request is served, everything else forwarded', () => assertTrigger('linux', true));
test('J-13 Ubuntu 24.04 evidence on Wayland and X11; the matrix trigger of ubuntu cells matches a signed downgrade', () => {
  const recs = checkEvidence('FM-D-05', ['per_session', 'suites']);
  const downgraded = recs.some((r) => r.trigger === 'open-with' && r.owner_signoff);
  const ubuntu = json('release/matrix.json').cells.filter((c: any) => c.host === 'ubuntu' && c.status === 'ship');
  assert.ok(ubuntu.length > 0);
  for (const c of ubuntu) assert.equal(c.trigger, downgraded ? 'open-with' : 'select-space', c.id);
});
