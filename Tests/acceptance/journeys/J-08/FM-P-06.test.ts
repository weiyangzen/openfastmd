// J-08 slice of FM-P-06: fence extraction, patch -> document edit confined to the fence, header merge, fingerprints.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { envelope, linkage } from '../../lib/need.ts';
import { GOLDEN_DOCS, bodyOf, fences, golden, goldenFence, lines, splice } from '../../lib/repo.ts';

test('J-08 extractDiagramFences equals the oracle on every golden document (the js fence is not a diagram)', async () => {
  const { extractDiagramFences } = await linkage();
  for (const doc of GOLDEN_DOCS) {
    const want = fences(golden(doc)).map(({ lang, startLine, endLine, source }, index) => ({ index, lang, startLine, endLine, source }));
    assert.deepEqual(extractDiagramFences(golden(doc)).map(({ index, lang, startLine, endLine, source }: any) => ({ index, lang, startLine, endLine, source })), want, doc);
  }
});

const outside = (md: string, f: { startLine: number; endLine: number }, after: string) => {
  const a = lines(md), b = lines(after), tailN = a.length - f.endLine;
  return [a.slice(0, f.startLine), a.slice(a.length - tailN)].join('\n') === [b.slice(0, f.startLine), b.slice(b.length - tailN)].join('\n');
};

test('J-08 a header patch deep-merges mallard: (null deletes) and never touches a byte outside the fence', async () => {
  const L = await linkage(), E = await envelope();
  const f = goldenFence('studio:flowchart'), idx = fences(f.text).findIndex((x) => x.marker === 'studio:flowchart');
  const before = E.decodeFence(f.source).mallard;
  const patch = { fenceIndex: idx, mallard: { canvas: { nodes: { plan: [40, 60] } }, view: null } };
  const edit = L.diagramPatchToDocumentEdit(f.text, patch);
  assert.ok(edit.startLine > f.startLine && edit.endLine <= f.endLine, 'edit stays inside the fence');
  const out = L.applyDiagramSourcePatch(f.text, patch);
  assert.equal(L.applyDocumentEdit(f.text, edit), out);
  assert.equal(out, splice(f.text, edit));
  const nf = L.extractDiagramFences(out)[idx];
  const after = E.decodeFence(nf.source).mallard;
  assert.deepEqual(after.canvas.nodes, { ...before.canvas.nodes, plan: [40, 60] });
  assert.deepEqual([after.style, 'view' in after], [before.style, false]);
  assert.equal(bodyOf(nf.source), bodyOf(f.source));
  assert.ok(outside(f.text, f, out));
});

test('J-08 a source patch is relative to the fence source and lands only inside it', async () => {
  const L = await linkage();
  const f = goldenFence('topology:hypergraph'), idx = fences(f.text).findIndex((x) => x.marker === 'topology:hypergraph');
  const at = lines(f.source).findIndex((l) => l.includes('hyperedge e2')) + 1;
  const source = { startLine: at, endLine: at + 1, lines: ['  hyperedge e2 "结对编程" { Alice, Planner }'] };
  const out = L.applyDiagramSourcePatch(f.text, { fenceIndex: idx, source });
  assert.equal(L.extractDiagramFences(out)[idx].source, splice(f.source, source));
  assert.ok(outside(f.text, f, out));
  assert.throws(() => L.applyDiagramSourcePatch(f.text, { fenceIndex: 99, source }));
});

test('J-08 fingerprints compare on mtime and size; the document cap is 8 MiB', async () => {
  const { compareFingerprint, MAX_DOCUMENT_BYTES } = await linkage();
  const fp = { mtimeMs: 1767225600000, byteSize: 2048 };
  assert.deepEqual([compareFingerprint(fp, { ...fp }), compareFingerprint(fp, { ...fp, mtimeMs: fp.mtimeMs + 1 }), compareFingerprint(fp, { ...fp, byteSize: 2049 })],
    ['match', 'conflict', 'conflict']);
  assert.equal(MAX_DOCUMENT_BYTES, 8 * 1024 * 1024);
});
