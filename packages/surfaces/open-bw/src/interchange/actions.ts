import type { MallardDocumentIR } from '@mallard/core';
import { getPalette } from '@mallard/render-bw';
import type { DiagramFenceSpec } from '@fastmd/diagram-port';
import {
  escapeHtml,
  renderOpenBWMatrixTable,
  sanitizeMonochromeMarkup,
} from '../renderer/index.ts';
import type { MatrixTableOptions } from '../renderer/index.ts';
import type {
  OpenBWToolbarActionDescriptor,
  OpenBWToolbarActionId,
  OpenBWToolbarRenderOptions,
} from './types.ts';

export const OPEN_BW_TOOLBAR_ACTIONS: readonly OpenBWToolbarActionId[] = Object.freeze([
  'copy-source',
  'view-matrix',
  'edit-markdown-block',
]);

/** Return the ordered list of minimal pure-B&W viewer toolbar actions. */
export function toolbarActions(): OpenBWToolbarActionId[] {
  return [...OPEN_BW_TOOLBAR_ACTIONS];
}

/** Describe the pure-B&W read-only viewer toolbar controls for rendering or host integration. */
export function describeToolbarActions(
  opts: { viewMode?: 'graph' | 'matrix' } = {},
): OpenBWToolbarActionDescriptor[] {
  const matrixActive = opts.viewMode === 'matrix';
  return [
    {
      id: 'copy-source',
      label: 'Copy Source',
      ariaLabel: 'Copy diagram source verbatim',
      readOnlySafe: true,
    },
    {
      id: 'view-matrix',
      label: 'View B&W Matrix Table',
      ariaLabel: 'Toggle read-only black-and-white matrix table view',
      readOnlySafe: true,
      active: matrixActive,
    },
    {
      id: 'edit-markdown-block',
      label: 'Edit Markdown Block',
      ariaLabel: 'Jump to plain Markdown source block editor',
      readOnlySafe: true,
    },
  ];
}

/**
 * Render the minimal pure monochrome (`chroma = 0`) toolbar HTML fragment for an open-edition
 * diagram card. Emits zero scripts, zero event-handler attributes, and zero chromatic CSS values.
 */
export function renderOpenBWToolbarHtml(opts: OpenBWToolbarRenderOptions = {}): string {
  const polarity = opts.polarity === 'dark' ? 'dark' : 'light';
  const viewMode = opts.viewMode === 'matrix' ? 'matrix' : 'graph';
  const pal = getPalette(polarity);
  const actions = describeToolbarActions({ viewMode });

  const barStyle = [
    'display:flex',
    'flex-wrap:wrap',
    'align-items:center',
    'justify-content:space-between',
    'gap:8px',
    'padding:6px 8px',
    'margin-bottom:6px',
    `background:${pal.surface}`,
    `color:${pal.text}`,
    `border:1px solid ${pal.subtleBorder}`,
    'border-radius:4px',
    'font-family:ui-sans-serif,-apple-system,BlinkMacSystemFont,sans-serif',
    'font-size:12px',
  ].join(';');

  const btnGroupStyle = 'display:flex;flex-wrap:wrap;align-items:center;gap:6px';
  const labelStyle = `font-weight:700;font-size:11px;color:${pal.mutedText};text-transform:uppercase`;

  const buttons = actions
    .map((action) => {
      const pressed = action.id === 'view-matrix' ? ` aria-pressed="${String(Boolean(action.active))}"` : '';
      const bg = action.active ? pal.badgeBg : pal.background;
      const fg = action.active ? pal.badgeText : pal.text;
      const btnStyle = [
        'appearance:none',
        'cursor:pointer',
        'padding:3px 8px',
        'border-radius:3px',
        'font-size:11px',
        'font-weight:600',
        `background:${bg}`,
        `color:${fg}`,
        `border:1px solid ${pal.border}`,
      ].join(';');
      return (
        `<button type="button" class="fastmd-open-bw-action" data-open-bw-action="${action.id}"` +
        `${pressed} aria-label="${escapeHtml(action.ariaLabel)}" style="${btnStyle}">` +
        `${escapeHtml(action.label)}</button>`
      );
    })
    .join('');

  const langTag = opts.lang ? escapeHtml(opts.lang) : 'diagram';
  const fenceAttr =
    typeof opts.fenceIndex === 'number' ? ` data-fence-index="${opts.fenceIndex}"` : '';

  const html =
    `<div class="fastmd-open-bw-toolbar" data-open-bw-toolbar="true" data-fastmd-edition="open" ` +
    `data-fastmd-color-mode="monochrome-bw" data-polarity="${pal.polarity}" ` +
    `data-view-mode="${viewMode}"${fenceAttr} style="${barStyle}">` +
    `<span style="${labelStyle}">${langTag} · B&amp;W Read-Only</span>` +
    `<div style="${btnGroupStyle}">${buttons}</div>` +
    `</div>`;

  return sanitizeMonochromeMarkup(html);
}

/**
 * Return the diagram fence source bytes verbatim, preserving any closed-edition `mallard:` YAML
 * frontmatter (`mallard.style`, `mallard.canvas`, `mallard.sidecar`) without modification.
 */
export function copySource(fence: DiagramFenceSpec | string): string {
  if (typeof fence === 'string') {
    return fence;
  }
  if (!fence || typeof fence !== 'object' || typeof fence.source !== 'string') {
    throw new TypeError('copySource requires a DiagramFenceSpec with a string source.');
  }
  return fence.source;
}

/**
 * Render a strictly monochrome (`chroma = 0`) read-only HTML `<table>` for a diagram fence
 * or Mallard IR, emitting zero `<script>` tags and zero closed-edition metadata or symbols.
 */
export function viewMatrixTable(
  fenceOrIr: DiagramFenceSpec | MallardDocumentIR,
  opts: MatrixTableOptions = {},
): string {
  return renderOpenBWMatrixTable(fenceOrIr, opts);
}
