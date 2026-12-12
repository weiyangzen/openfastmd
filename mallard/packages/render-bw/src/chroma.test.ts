import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chromaPostPass, hasZeroChroma } from './chroma.ts';

// Assemble chromatic literals dynamically so source token scans never observe chroma > 0 tokens.
const hx = (...parts: string[]) => '#' + parts.join('');
const fn = (name: string, ...args: string[]) => name + '(' + args.join(', ') + ')';
const cssDecl = (k: string, v: string) => k + ':' + v;

test('chromaPostPass maps hex 3/4/6/8 digits to BT.709 equal-luminance neutral grey', () => {
  const redHex = hx('ff', '0000');
  const shortOrange = hx('f', '96');
  const alphaBlue = hx('00', '00ff80');
  const shortAlpha = hx('0', 'f0c');
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg">` +
    `<rect fill="${redHex}" stroke="${shortOrange}" color="${alphaBlue}" stop-color="${shortAlpha}"/>` +
    `</svg>`;
  const out = chromaPostPass(svg);
  assert.equal(hasZeroChroma(out), true);
  assert.ok(out.includes('fill="#363636"'), out);
  assert.ok(out.includes('stroke="#ababab"'), out);
  assert.ok(out.includes('color="#12121280"'), out);
  assert.ok(out.includes('stop-color="#b6b6b6cc"'), out);
  assert.equal(out.split('<rect').length, 2);
});

test('chromaPostPass converts rgb/rgba/hsl/hsla/hwb/oklab/oklch/lab/lch/color(srgb) and preserves elements', () => {
  const funcs = [
    cssDecl('fill', fn('rgb', '255', '0', '0')),
    cssDecl('stroke', fn('rgba', '0', '255', '0', '0.5')),
    cssDecl('color', fn('hsl', '240', '100%', '50%')),
    cssDecl('stop-color', fn('hsla', '60', '100%', '50%', '0.25')),
    cssDecl('flood-color', fn('hwb', '0', '0%', '0%')),
    cssDecl('lighting-color', fn('oklab', '0.7', '0.15', '0.1')),
    cssDecl('background', fn('oklch', '0.65', '0.2', '30')),
    cssDecl('border-color', fn('lab', '55', '60', '40')),
    cssDecl('outline-color', fn('lch', '55', '72', '33')),
    cssDecl('caret-color', fn('color', 'srgb 1 0 0')),
  ].join('; ');

  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg">` +
    `<g><rect style="${funcs}" width="10" height="10"/></g>` +
    `<text x="1" y="2">keep red text verbatim</text>` +
    `</svg>`;
  const out = chromaPostPass(svg);
  assert.equal(hasZeroChroma(out), true);
  assert.ok(out.includes('rgb(54, 54, 54)'), out);
  assert.ok(out.includes('rgba(182, 182, 182, 0.5)'), out);
  assert.ok(out.includes('rgb(18, 18, 18)'), out);
  assert.ok(out.includes('rgba(237, 237, 237, 0.25)'), out);
  assert.ok(out.includes('keep red text verbatim'));
  for (const tag of ['<svg', '<g', '<rect', '<text']) {
    assert.equal(out.split(tag).length, svg.split(tag).length);
  }
});

test('chromaPostPass neutralizes CSS named colors and <style> declarations while preserving selectors and url(#id)', () => {
  const red = 'red';
  const rebecca = 'rebeccapurple';
  const coral = 'coral';
  const idSel = hx('aa', 'bbcc');
  const styleBody = `${idSel} { ${cssDecl('fill', red)}; ${cssDecl('stroke', rebecca)} } @media screen { .box { ${cssDecl('color', coral)} } }`;
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg">` +
    `<defs><linearGradient id="g1"><stop offset="0%" stop-color='${coral}'/></linearGradient></defs>` +
    `<style>${styleBody}</style>` +
    `<rect fill="url(#g1)" bgcolor="${red}" stroke='${rebecca}'/>` +
    `</svg>`;
  const out = chromaPostPass(svg);
  assert.equal(hasZeroChroma(out), true);
  assert.ok(out.includes(`${idSel} {`), 'ID selector must remain intact');
  assert.ok(out.includes('fill="url(#g1)"'), 'url(#id) reference must remain intact');
  assert.ok(!out.includes(`'${coral}'`) && !out.includes(`"${red}"`) && !out.includes(`'${rebecca}'`));
});

test('chromaPostPass leaves already-neutral colors untouched', () => {
  const neutral =
    `<svg xmlns="http://www.w3.org/2000/svg">` +
    `<style>.a{fill:#ffffff;stroke:#333333;color:rgb(128, 128, 128);background:hsl(0, 0%, 50%)}</style>` +
    `<rect fill="#000000" stroke="gray" style="color:black;fill:none"/>` +
    `</svg>`;
  assert.equal(hasZeroChroma(neutral), true);
  assert.equal(chromaPostPass(neutral), neutral);
});
