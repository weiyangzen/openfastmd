// J-07 full journey (FM-M-04): the closed edition renders the golden documents polychrome without personal paths.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { abs } from '../../lib/need.ts';
import { GOLDEN_DOCS, ROOT, closedEditionName, fences, golden } from '../../lib/repo.ts';
import { chroma, guard } from '../../lib/guards.ts';
import { fakeMermaid, newDocument } from '../../lib/dom.ts';
import { join } from 'node:path';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';

test('J-07 full: closed edition = closed/polychrome; every golden fence renders colourful; output carries no personal path', async () => {
  const name = closedEditionName();
  const ed = await abs(join(ROOT, 'closed', 'edition', 'src', 'index' + '.ts'), `package ${name}`, 'FM-M-04');
  const { document, el } = await newDocument();
  const e = ed.createClosedEdition({ mermaid: fakeMermaid(), document });
  assert.deepEqual([e.edition, e.surface.edition, e.surface.colorMode], ['closed', 'closed', 'polychrome']);
  const out: Record<string, string> = {};
  for (const doc of GOLDEN_DOCS) for (const [i, f] of fences(golden(doc)).entries()) {
    const host = el();
    const m = await e.surface.mountInline(host, { fence: { index: i, lang: f.lang, source: f.source } });
    assert.deepEqual(m.diagnostics.filter((d: any) => d.severity === 'error'), [], `${doc} ${f.marker}`);
    out[`${doc}-${i}.html`] = host.innerHTML;
  }
  assert.notEqual(chroma(out).status, 0, 'closed output is polychrome');
  const d = mkdtempSync(join(tmpdir(), 'fm09-closed-'));
  for (const [k, v] of Object.entries(out)) writeFileSync(join(d, k), v);
  const g = guard('head_leak_scan', d, '--all');
  assert.equal(g.status, 0, g.out);
});
