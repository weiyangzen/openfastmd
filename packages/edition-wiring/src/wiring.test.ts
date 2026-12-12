import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { hasZeroChroma } from '@mallard/render-bw';
import { createOpenEdition } from './index.ts';

describe('@fastmd/edition-wiring', () => {
  it('assembles open monochrome surface with unified Mallard dialects', async () => {
    const fakeMermaid = {
      initialize() {},
      async render(_id: string, text: string) {
        return {
          svg: `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 40"><rect fill="#ff5500" width="120" height="40"/><text>${text.slice(0, 12)}</text></svg>`,
        };
      },
    };
    const ed = createOpenEdition({ mermaid: fakeMermaid });
    assert.equal(ed.edition, 'open');
    assert.equal(ed.surface.edition, 'open');
    assert.equal(ed.surface.colorMode, 'monochrome-bw');
    assert.equal(ed.surface.supportsInteractiveCanvas, false);
    assert.equal(ed.surface.supportsStylePresets, false);
    assert.ok(ed.dialects.mermaid && ed.dialects.mallard);

    const host = { innerHTML: '', setAttribute() {} };
    const m1 = await ed.surface.mountInline(host, {
      fence: { index: 0, lang: 'mermaid', source: 'flowchart LR\n  A --> B\n' },
    });
    assert.deepEqual(m1.diagnostics.filter((d) => d.severity === 'error'), []);
    assert.ok(host.innerHTML.includes('<svg'));
    assert.equal(hasZeroChroma(host.innerHTML), true);
    m1.dispose();

    const host2 = { innerHTML: '', setAttribute() {} };
    const m2 = await ed.surface.mountInline(host2, {
      fence: { index: 1, lang: 'mallard', source: 'dag\n  a "A"\n  b "B"\n  a --> b\n' },
    });
    assert.deepEqual(m2.diagnostics.filter((d) => d.severity === 'error'), []);
    assert.ok(host2.innerHTML.includes('<svg'));
    assert.equal(hasZeroChroma(host2.innerHTML), true);
    m2.dispose();
  });
});
