// J-08 slice of FM-P-05: the DiagramSurfacePort shape and the shared wire formats (fixtures/wire_cases.json).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { port } from '../../lib/need.ts';
import { fixture } from '../../lib/repo.ts';

const MEMBERS = ['edition', 'colorMode', 'supportsInteractiveCanvas', 'supportsStylePresets', 'mountInline', 'mountExpandedCanvas',
  'setPolarity', 'setDualViewMode', 'applyExternalSourceUpdate', 'setReadOnly', 'dispose'];

test('J-08 port members and assertDiagramSurfacePort names every missing member', async () => {
  const p = await port();
  assert.deepEqual([...p.PORT_MEMBERS].sort(), [...MEMBERS].sort());
  assert.throws(() => p.assertDiagramSurfacePort({ edition: 'open' }), (e: any) => MEMBERS.slice(1).every((m) => e.message.includes(m)));
  const ok: any = Object.fromEntries(MEMBERS.map((m) => [m, () => {}]));
  Object.assign(ok, { edition: 'open', colorMode: 'monochrome-bw', supportsInteractiveCanvas: false, supportsStylePresets: false });
  assert.doesNotThrow(() => p.assertDiagramSurfacePort(ok));
});

test('J-08 validateWire agrees with every shared wire case and reports why invalid values fail', async () => {
  const p = await port();
  const { cases } = fixture('wire_cases.json');
  assert.deepEqual([...p.WIRE_KINDS].sort(), [...new Set(cases.map((c: any) => c.kind))].sort());
  const wrong = cases.filter((c: any) => p.validateWire(c.kind, c.value).ok !== c.valid).map((c: any) => c.name);
  assert.deepEqual(wrong, []);
  for (const c of cases.filter((x: any) => !x.valid)) assert.ok(p.validateWire(c.kind, c.value).errors.length > 0, c.name);
});
