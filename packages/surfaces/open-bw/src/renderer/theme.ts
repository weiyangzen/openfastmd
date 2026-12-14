import { chromaPostPass, getPalette } from '@mallard/render-bw';
import type { Polarity } from '@mallard/render-bw';
import type { DualViewMode } from '@fastmd/diagram-port';

const SCRIPT_BLOCK_RE = /<script\b[^>]*>[\s\S]*?<\/script\s*>/gi;
const SCRIPT_SELF_CLOSE_RE = /<script\b[^>]*\/\s*>/gi;
const EVENT_HANDLER_ATTR_RE = /\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi;
const REMOTE_LINK_ATTR_RE = /\b((?:xlink:)?(?:href|src))\s*=\s*(?:"\s*(?:https?:)?\/\/[^"]*"|'\s*(?:https?:)?\/\/[^']*')/gi;
const REMOTE_CSS_IMPORT_RE = /@import\s+(?:url\s*\()?\s*["']?(?:https?:)?\/\/[^;"')]+["']?\s*\)?\s*;?/gi;
const REMOTE_CSS_URL_RE = /url\(\s*["']?(?:https?:)?\/\/[^)]*\)/gi;

/** Escape text for safe embedding in HTML text nodes and double/single-quoted attributes. */
export function escapeHtml(text: string): string {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/**
 * Build strictly monochrome (`chroma = 0`) Mermaid `themeVariables` for `theme: 'base'`
 * across `light` and `dark` polarities.
 */
export function buildMonochromeThemeVariables(polarity: Polarity = 'light'): Record<string, string> {
  const pal = getPalette(polarity);
  return {
    darkMode: polarity === 'dark' ? 'true' : 'false',
    background: pal.background,
    mainBkg: pal.surface,
    primaryColor: pal.surface,
    primaryTextColor: pal.text,
    primaryBorderColor: pal.border,
    secondaryColor: pal.surfaceAlt,
    secondaryTextColor: pal.text,
    secondaryBorderColor: pal.border,
    tertiaryColor: pal.background,
    tertiaryTextColor: pal.mutedText,
    tertiaryBorderColor: pal.subtleBorder,
    lineColor: pal.edge,
    textColor: pal.text,
    titleColor: pal.text,
    nodeBorder: pal.border,
    clusterBkg: pal.background,
    clusterBorder: pal.subtleBorder,
    edgeLabelBackground: pal.background,
    noteBkgColor: pal.surface,
    noteTextColor: pal.text,
    noteBorderColor: pal.border,
    actorBkg: pal.surface,
    actorBorder: pal.border,
    actorTextColor: pal.text,
    actorLineColor: pal.edge,
    signalColor: pal.edge,
    signalTextColor: pal.text,
    labelBoxBkgColor: pal.surface,
    labelBoxBorderColor: pal.border,
    labelTextColor: pal.text,
    loopTextColor: pal.text,
    activationBkgColor: pal.surfaceAlt,
    activationBorderColor: pal.border,
    sequenceNumberColor: pal.badgeText,
    fontFamily: 'ui-sans-serif, -apple-system, BlinkMacSystemFont, sans-serif',
  };
}

/**
 * Enforce strict offline & zero-chroma invariants on rendered SVG or HTML fragments:
 * strips any `<script>` elements, inline `on*` handlers, remote `http(s)://`/`//` asset links
 * or CSS URLs (preserving internal `url(#...)` references), and applies `chromaPostPass`.
 */
export function sanitizeMonochromeMarkup(markup: string): string {
  const stripped = markup
    .replace(SCRIPT_BLOCK_RE, '')
    .replace(SCRIPT_SELF_CLOSE_RE, '')
    .replace(EVENT_HANDLER_ATTR_RE, '')
    .replace(REMOTE_LINK_ATTR_RE, 'data-external-link-blocked="true"')
    .replace(REMOTE_CSS_IMPORT_RE, '')
    .replace(REMOTE_CSS_URL_RE, 'none');
  return chromaPostPass(stripped);
}

/** Wrap rendered monochrome SVG/HTML inside a pure B&W polarity-aware host container. */
export function wrapMonochromeContainer(
  innerHtml: string,
  opts: { polarity: Polarity; viewMode: DualViewMode; kind?: string },
): string {
  const pal = getPalette(opts.polarity);
  const style = [
    `background:${pal.background}`,
    `color:${pal.text}`,
    `border:1px solid ${pal.subtleBorder}`,
    'border-radius:6px',
    'padding:8px',
    'overflow:auto',
  ].join(';');
  const kindAttr = opts.kind ? ` data-fastmd-kind="${escapeHtml(opts.kind)}" data-mallard-kind="${escapeHtml(opts.kind)}"` : '';
  return (
    `<div class="fastmd-open-bw-surface" data-fastmd-edition="open" ` +
    `data-fastmd-color-mode="monochrome-bw" data-fastmd-polarity="${pal.polarity}" ` +
    `data-fastmd-view="${opts.viewMode}"${kindAttr} style="${style}">${innerHtml}</div>`
  );
}
