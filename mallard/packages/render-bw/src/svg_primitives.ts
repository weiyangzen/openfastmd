export type Polarity = 'light' | 'dark';

export interface MonochromePalette {
  polarity: Polarity;
  background: string;
  surface: string;
  surfaceAlt: string;
  text: string;
  mutedText: string;
  edge: string;
  accent: string;
  border: string;
  subtleBorder: string;
  badgeBg: string;
  badgeText: string;
}

export const LIGHT_PALETTE: Readonly<MonochromePalette> = Object.freeze({
  polarity: 'light',
  background: '#ffffff',
  surface: '#f5f5f5',
  surfaceAlt: '#e4e4e4',
  text: '#111111',
  mutedText: '#555555',
  edge: '#404040',
  accent: '#000000',
  border: '#222222',
  subtleBorder: '#888888',
  badgeBg: '#111111',
  badgeText: '#ffffff',
});

export const DARK_PALETTE: Readonly<MonochromePalette> = Object.freeze({
  polarity: 'dark',
  background: '#111111',
  surface: '#1e1e1e',
  surfaceAlt: '#2e2e2e',
  text: '#f5f5f5',
  mutedText: '#aaaaaa',
  edge: '#b5b5b5',
  accent: '#ffffff',
  border: '#dddddd',
  subtleBorder: '#777777',
  badgeBg: '#f5f5f5',
  badgeText: '#111111',
});

export function getPalette(polarity: Polarity = 'light'): MonochromePalette {
  return polarity === 'dark' ? DARK_PALETTE : LIGHT_PALETTE;
}

export function escXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function measureTextWidth(text: string, fontSize = 12): number {
  let units = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code >= 0x2e80 && code <= 0x9fff) units += 1.05;
    else if (code >= 0xac00 && code <= 0xd7af) units += 1.05;
    else if (code >= 0xff00 && code <= 0xffef) units += 1.05;
    else if (code >= 0x41 && code <= 0x5a) units += 0.68;
    else if (text[i] === ' ' || text[i] === 'i' || text[i] === 'l' || text[i] === '.') units += 0.36;
    else units += 0.56;
  }
  return Math.ceil(units * fontSize);
}

export function truncateText(text: string, maxChars = 36): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, Math.max(1, maxChars - 2))}..`;
}

export function svgDocument(
  width: number,
  height: number,
  pal: MonochromePalette,
  body: string,
  diagramKind: string,
): string {
  const w = Math.max(180, Math.ceil(width));
  const h = Math.max(100, Math.ceil(height));
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}" data-mallard-polarity="${pal.polarity}" data-mallard-kind="${escXml(diagramKind)}">`,
    `<style>.m-txt{font-family:ui-sans-serif,-apple-system,BlinkMacSystemFont,sans-serif;fill:${pal.text}}.m-sub{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;fill:${pal.mutedText}}.m-badge{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-weight:700}</style>`,
    `<defs>`,
    `<pattern id="mallard-hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">`,
    `<rect width="8" height="8" fill="${pal.surface}"/>`,
    `<line x1="0" y1="0" x2="0" y2="8" stroke="${pal.border}" stroke-width="1.5"/>`,
    `</pattern>`,
    `<marker id="mallard-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">`,
    `<path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="${pal.edge}"/>`,
    `</marker>`,
    `<marker id="mallard-arrow-strong" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">`,
    `<path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="${pal.accent}"/>`,
    `</marker>`,
    `<marker id="mallard-inhibitor" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="8" markerHeight="8" orient="auto">`,
    `<circle cx="5" cy="5" r="3.2" fill="${pal.background}" stroke="${pal.accent}" stroke-width="1.6"/>`,
    `</marker>`,
    `</defs>`,
    `<rect width="${w}" height="${h}" fill="${pal.background}"/>`,
    body,
    `</svg>`,
  ].join('');
}

export function drawHeaderBanner(title: string, pal: MonochromePalette, x = 16, y = 20): string {
  return `<text x="${x}" y="${y}" font-size="11" font-weight="700" letter-spacing="0.8" class="m-sub">${escXml(title)}</text>`;
}

export function drawInvertedBadge(
  x: number,
  y: number,
  label: string,
  pal: MonochromePalette,
  fontSize = 9,
): { svg: string; width: number; height: number } {
  const tw = measureTextWidth(label, fontSize);
  const w = tw + 10;
  const h = fontSize + 6;
  const svg = [
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="3" fill="${pal.badgeBg}"/>`,
    `<text x="${x + w / 2}" y="${y + h - 4}" text-anchor="middle" font-size="${fontSize}" fill="${pal.badgeText}" class="m-badge">${escXml(label)}</text>`,
  ].join('');
  return { svg, width: w, height: h };
}

export interface NodeBoxStyle {
  doubleBorder?: boolean;
  dashed?: boolean;
  hatched?: boolean;
  invertedHeader?: boolean;
  thickBorder?: boolean;
  badge?: string;
}

export function drawNodeBox(
  x: number,
  y: number,
  w: number,
  h: number,
  lines: readonly string[],
  pal: MonochromePalette,
  style: NodeBoxStyle = {},
): string {
  const fill = style.hatched ? 'url(#mallard-hatch)' : style.invertedHeader ? pal.surfaceAlt : pal.surface;
  const stroke = style.doubleBorder || style.thickBorder ? pal.accent : pal.border;
  const strokeWidth = style.thickBorder ? '2.4' : style.doubleBorder ? '1.8' : '1.2';
  const dashAttr = style.dashed ? ' stroke-dasharray="4 3"' : '';
  const parts: string[] = [
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="5" fill="${fill}" stroke="${stroke}" stroke-width="${strokeWidth}"${dashAttr}/>`,
  ];
  if (style.doubleBorder) {
    parts.push(
      `<rect x="${x + 3.5}" y="${y + 3.5}" width="${Math.max(4, w - 7)}" height="${Math.max(4, h - 7)}" rx="3" fill="none" stroke="${pal.accent}" stroke-width="1"${dashAttr}/>`,
    );
  }
  if (style.badge) {
    const bw = measureTextWidth(style.badge, 9) + 10;
    const bx = x + w - bw - 5;
    const by = y - 8;
    parts.push(drawInvertedBadge(bx, by, style.badge, pal, 9).svg);
  }
  const lineH = 15;
  const startY = y + (h - lines.length * lineH) / 2 + 12;
  for (let i = 0; i < lines.length; i++) {
    const isFirst = i === 0;
    const cls = isFirst ? 'm-txt' : 'm-sub';
    const fs = isFirst ? 12 : 10;
    const fw = isFirst ? ' font-weight="600"' : '';
    parts.push(
      `<text x="${x + w / 2}" y="${startY + i * lineH}" text-anchor="middle" font-size="${fs}"${fw} class="${cls}">${escXml(lines[i])}</text>`,
    );
  }
  return `<g>${parts.join('')}</g>`;
}

export function drawEdgeLabel(
  mx: number,
  my: number,
  label: string,
  pal: MonochromePalette,
): string {
  if (!label) return '';
  const clean = truncateText(label, 28);
  const tw = measureTextWidth(clean, 10) + 8;
  const th = 15;
  return [
    `<rect x="${mx - tw / 2}" y="${my - th / 2}" width="${tw}" height="${th}" rx="3" fill="${pal.background}" stroke="${pal.subtleBorder}" stroke-width="0.7"/>`,
    `<text x="${mx}" y="${my + 3.5}" text-anchor="middle" font-size="10" class="m-sub">${escXml(clean)}</text>`,
  ].join('');
}

export interface RectBox {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function drawCurvedPath(
  d: string,
  pal: MonochromePalette,
  opts: {
    dashed?: string;
    strong?: boolean;
    markerEnd?: string;
    markerStart?: string;
    label?: string;
    labelPos?: { x: number; y: number };
  } = {},
): string {
  const stroke = opts.strong ? pal.accent : pal.edge;
  const sw = opts.strong ? '2.4' : '1.3';
  const dash = opts.dashed ? ` stroke-dasharray="${opts.dashed}"` : '';
  const mEnd = opts.markerEnd === 'none' ? '' : ` marker-end="url(#${opts.markerEnd ?? (opts.strong ? 'mallard-arrow-strong' : 'mallard-arrow')})"`;
  const mStart = opts.markerStart ? ` marker-start="url(#${opts.markerStart})"` : '';
  const path = `<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${sw}"${dash}${mStart}${mEnd}/>`;
  const lbl = opts.label && opts.labelPos ? drawEdgeLabel(opts.labelPos.x, opts.labelPos.y, opts.label, pal) : '';
  return path + lbl;
}
