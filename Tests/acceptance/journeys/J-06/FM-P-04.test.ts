// J-06 slice of FM-P-04: render-bw output is pure black/white, script-free, offline and byte-deterministic.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { core, renderBw } from '../../lib/need.ts';
import { topologies } from '../../lib/samples.ts';
import { chroma, isMonochrome } from '../../lib/guards.ts';
import { fakeMermaid } from '../../lib/dom.ts';
import { goldenFence } from '../../lib/repo.ts';

const h = (s: string) => createHash('sha256').update(s).digest('hex');
const offline = (s: string) => !/<script/i.test(s) && !/(?:href|src)\s*=\s*["'](?:https?:)?\/\//i.test(s) && !/@import|url\(\s*["']?https?:/i.test(s);

test('J-06 (1)(2) seven topologies + matrix: chroma 0, no script/external reference, identical SHA-256 on two runs, both polarities', async () => {
  const c = await core(), r = await renderBw();
  const files: Record<string, string> = {};
  for (const [name, ir] of Object.entries(topologies(c))) for (const polarity of ['light', 'dark']) {
    const a = r.renderSvg(ir, { polarity }), b = r.renderSvg(ir, { polarity });
    assert.ok(a.includes('<svg') && offline(a), `${name} ${polarity}`);
    assert.equal(h(a), h(b), `${name} ${polarity}: deterministic`);
    files[`${name}-${polarity}.svg`] = a;
  }
  assert.notEqual(files['tree-light.svg'], files['tree-dark.svg']);
  const g = chroma(files);
  assert.equal(g.status, 0, g.out);
});

test('J-06 renderMatrixHtml: semantic table, one cell per entry, chroma 0', async () => {
  const c = await core(), r = await renderBw();
  const html = r.renderMatrixHtml(c.matrix({ kind: 'dsm', rows: ['a', 'b', 'c'], values: [[0, 1, 0], [0, 0, 1], [1, 0, 0]] }));
  assert.ok(/<table/.test(html) && offline(html));
  assert.ok((html.match(/<td/g) ?? []).length >= 9);
  assert.ok(isMonochrome('m.html', html));
});

test('J-06 chromaPostPass turns any colourful SVG into greys and keeps its elements', async () => {
  const r = await renderBw();
  const svg = (await fakeMermaid().render('x', 'classDef hot fill:#f96')).svg;
  assert.ok(!isMonochrome('in.svg', svg), 'input is colourful');
  const out = r.chromaPostPass(svg);
  assert.ok(isMonochrome('out.svg', out));
  for (const tag of ['<rect', '<text', '<g']) assert.equal(out.split(tag).length, svg.split(tag).length, tag);
});

test('J-06 upstream adapter: strips mallard:, normalises aliases, forces the base theme, returns chroma-0 SVG', async () => {
  const r = await renderBw();
  const mm = fakeMermaid();
  const src = goldenFence('studio:flowchart').source;
  const out = await r.renderMermaid(src, { mermaid: mm, themeVariables: { primaryColor: '#ffffff' } });
  assert.ok(isMonochrome('u.svg', out));
  const sent = mm.calls.render[0].text;
  assert.ok(!/mallard:/.test(sent) && /title: Agent Plan/.test(sent) && /classDef hot fill:#f96/.test(sent), sent);
  assert.deepEqual(mm.calls.initialize.at(-1), { startOnLoad: false, securityLevel: 'strict', theme: 'base', themeVariables: { primaryColor: '#ffffff' } });
  await r.renderMermaid('radar\n  axis A,B,C\n  curve c{1,2,3}', { mermaid: mm });
  assert.ok(mm.calls.render.at(-1)!.text.startsWith('radar-beta'));
});

test('J-06 CLI kernel: validate prints code line:column and fails; svg prints a black-and-white SVG', async () => {
  const c = await core(), r = await renderBw();
  const files: Record<string, string> = { 'bad.mmd': 'BAD', 'ok.mmd': 'OK' };
  const dialects = { parse: (s: string) => ({ ir: topologies(c).tree, diagnostics: s === 'BAD' ? [{ code: 'E_DAG_CYCLE', severity: 'error', line: 3, column: 5, message: 'cycle' }] : [] }), serialize: () => '' };
  const io = () => { const o = { out: '', err: '' }; return { o, env: { dialects, readFile: (p: string) => files[p], stdout: (s: string) => { o.out += s; }, stderr: (s: string) => { o.err += s; } } }; };
  const a = io();
  assert.equal(await r.runCli(['validate', 'bad.mmd'], a.env), 1);
  assert.ok(/E_DAG_CYCLE 3:5/.test(a.o.out + a.o.err));
  const b = io();
  assert.equal(await r.runCli(['svg', 'ok.mmd'], b.env), 0);
  assert.ok(b.o.out.includes('<svg') && isMonochrome('cli.svg', b.o.out));
});
