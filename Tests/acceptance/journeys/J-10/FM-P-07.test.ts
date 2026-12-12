// J-10 slice of FM-P-07: the shared shell CSP is strictly offline; checkCsp rejects network and eval.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shell } from '../../lib/need.ts';
import { csp } from '../../lib/guards.ts';

test('J-10 OFFLINE_CSP passes the offline_csp_check guard and checkCsp', async () => {
  const s = await shell();
  const g = csp(s.OFFLINE_CSP);
  assert.equal(g.status, 0, g.out);
  assert.deepEqual(s.checkCsp(s.OFFLINE_CSP), { ok: true, violations: [] });
});

test('J-10 checkCsp rejects remote origins, wildcards and eval', async () => {
  const s = await shell();
  for (const bad of [`${s.OFFLINE_CSP}; connect-src https://example.com`, "default-src *", "default-src 'self'; script-src 'self' 'unsafe-eval'", "default-src 'self' http:"]) {
    const r = s.checkCsp(bad);
    assert.equal(r.ok, false, bad);
    assert.ok(r.violations.length > 0, bad);
    assert.notEqual(csp(bad).status, 0, `guard agrees: ${bad}`);
  }
});
