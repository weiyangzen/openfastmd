// J-05 full journey (FM-M-04): formal checks through the assembled @mallard/meta.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { core, pkg } from '../../lib/need.ts';
import { HYPER, J05_INVALID } from '../../lib/sources.ts';

test('J-05 full: cycle, Petri bipartiteness and port types are refused; hypergraph incidence round trip holds', async () => {
  const meta = await pkg('@mallard/meta', 'FM-M-04', 'mallard/meta');
  for (const c of J05_INVALID) assert.ok(meta.parse(c.text).diagnostics.some((d: any) => d.code === c.code && d.severity === 'error'), c.name);
  const c = await core();
  const inc = c.toIncidenceMatrix(meta.parse(HYPER).ir);
  assert.deepEqual(c.toIncidenceMatrix(c.fromIncidenceMatrix(inc, { mode: 'directed' })).values, inc.values);
});
