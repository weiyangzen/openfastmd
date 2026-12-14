// J-07 slice of FM-S-01: 10 orthogonal polychrome presets (+ 21 legacy aliases) x 5 backgrounds x both polarities are legible, colourful and leak-free.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closedLeaf, closedMod, contrast, walkText, ROOT } from '../../lib/repo.ts';
import { guard } from '../../lib/guards.ts';
import { join } from 'node:path';
import { existsSync, readFileSync } from 'node:fs';

const sty = () => closedMod('stylization', 'FM-S-01');
const HEX = /^#[0-9a-f]{6}$/i;
const chromatic = (h: string) => new Set([1, 3, 5].map((i) => h.slice(i, i + 2).toLowerCase())).size > 1;

function loadManifest() {
  const p = join(ROOT, closedLeaf(), 'verify', 'contracts', 'manifest.json');
  assert.ok(existsSync(p), `missing pinned contract manifest ${p}`);
  return JSON.parse(readFileSync(p, 'utf8'));
}

test('J-07 10 flagship presets x 5 backgrounds x light/dark x graph/tree/matrix + 21 legacy aliases: text >= 4.5:1, edges >= 3:1, accent polychrome', async () => {
  const s = await sty();
  const manifest = loadManifest();
  const expectedKeys: string[] = manifest.flagship_styles.map((x: any) => x.key);
  assert.deepEqual([...s.presetIds], expectedKeys);
  assert.equal(new Set(s.backgroundIds).size, 5);
  const bad: string[] = [];
  for (const styleKey of s.presetIds) for (const backgroundId of s.backgroundIds) for (const polarity of ['light', 'dark']) for (const diagramType of ['flowchart', 'behaviorTree', 'matrix']) {
    const t = s.resolveStyleTokens({ diagramType, styleKey, backgroundId, polarity });
    const at = `${styleKey}/${backgroundId}/${polarity}/${diagramType}`;
    if (!['background', 'surface', 'text', 'edge', 'accent'].every((k) => HEX.test(t[k]))) { bad.push(`${at}: tokens ${JSON.stringify(t)}`); continue; }
    if (contrast(t.text, t.background) < 4.5 || contrast(t.text, t.surface) < 4.5) bad.push(`${at}: text contrast`);
    if (contrast(t.edge, t.background) < 3) bad.push(`${at}: edge contrast`);
    if (!chromatic(t.accent)) bad.push(`${at}: accent is not polychrome`);
  }
  for (const [oldKey, canonical] of Object.entries(manifest.legacy_preset_aliases as Record<string, string>)) {
    const t = s.resolveStyleTokens({ diagramType: 'flowchart', styleKey: oldKey, backgroundId: `${oldKey}-bg`, polarity: 'dark' });
    if (t.styleKey !== canonical) bad.push(`alias ${oldKey} -> ${t.styleKey} expected ${canonical}`);
  }
  assert.deepEqual(bad.slice(0, 10), []);
});

test('J-07 tokens come from normalisation, not a diagramType x style x background table: unseen types still resolve', async () => {
  const s = await sty();
  const t = s.resolveStyleTokens({ diagramType: 'someFutureDiagram', styleKey: s.presetIds[0], backgroundId: s.backgroundIds[0], polarity: 'dark' });
  assert.ok(['background', 'text', 'accent'].every((k) => HEX.test(t[k])));
  const css = s.compileCssVariables(t);
  assert.ok(/--[\w-]+\s*:/.test(css) && !/url\(|@import|https?:/i.test(css));
});

test('J-07 every preset derives an upstream Mermaid base theme made of colour values only', async () => {
  const s = await sty();
  for (const p of s.presetIds) for (const polarity of ['light', 'dark']) {
    const th = s.mermaidThemeFor(p, polarity);
    assert.equal(th.theme, 'base', p);
    assert.ok(Object.values(th.themeVariables).every((v: any) => typeof v === 'string' && !/url\(|https?:|\//.test(v)), p);
  }
});

test('J-07 closed leaf source: zero personal paths and zero legacy terminal-extension residue', () => {
  const dir = closedLeaf();
  assert.ok(existsSync(join(ROOT, dir, 'src')), `missing closed leaf ${dir}/src (owner FM-S-01)`);
  const g = guard('head_leak_scan', ROOT, '--all', dir);
  assert.equal(g.status, 0, g.out);
  const word = new RegExp(['wave' + 'term', 'fastmd-' + 'wave'].join('|'), 'i');
  assert.deepEqual(Object.entries(walkText(join(ROOT, dir))).filter(([, t]) => word.test(t)).map(([f]) => f), []);
});
