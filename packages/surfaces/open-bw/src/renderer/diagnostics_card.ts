import { createDiagnostic, SPEC_DIAGNOSTIC_CODES } from '@mallard/spec';
import type { Diagnostic } from '@mallard/spec';
import type { MallardDocumentIR } from '@mallard/core';
import { getPalette } from '@mallard/render-bw';
import type { DiagnosticCardOptions } from './types.ts';
import { escapeHtml } from './theme.ts';

function isBlockingDiagnostic(d: Diagnostic): boolean {
  return d.severity === 'error' || d.code === SPEC_DIAGNOSTIC_CODES.W_UNKNOWN_DIAGRAM;
}

/**
 * Select diagnostics that require rendering the pure B&W diagnostics card
 * (any `error` diagnostic, `W_UNKNOWN_DIAGRAM`, or an `opaque` fallback IR).
 */
export function selectCardDiagnostics(
  diagnostics: readonly Diagnostic[],
  ir?: MallardDocumentIR | null,
  fallbackLocation?: { keyword: string; line: number; column: number },
): Diagnostic[] {
  const blocking = diagnostics.filter(isBlockingDiagnostic);
  if (blocking.length > 0) {
    return blocking;
  }
  if (ir && ir.type === 'opaque') {
    const kw = (ir as { keyword?: string }).keyword ?? fallbackLocation?.keyword ?? 'unknown';
    return [
      createDiagnostic(
        SPEC_DIAGNOSTIC_CODES.W_UNKNOWN_DIAGRAM,
        'warning',
        fallbackLocation?.line ?? 1,
        fallbackLocation?.column ?? 1,
        `Unknown diagram keyword "${kw}" rendered as diagnostic source card.`,
      ),
    ];
  }
  return [];
}

function choosePrimaryDiagnostic(diagnostics: readonly Diagnostic[]): Diagnostic {
  return (
    diagnostics.find((d) => d.severity === 'error') ??
    diagnostics.find((d) => d.code === SPEC_DIAGNOSTIC_CODES.W_UNKNOWN_DIAGRAM) ??
    diagnostics[0] ??
    createDiagnostic(SPEC_DIAGNOSTIC_CODES.W_UNKNOWN_DIAGRAM, 'warning', 1, 1, 'Diagram diagnostic')
  );
}

function bodyPreviewLines(
  source: string,
  highlightLine: number,
): Array<{ lineNumber: number; text: string; active: boolean }> {
  const rawLines = source.split(/\r?\n/);
  let bodyStartIdx = 0;
  if (rawLines[0]?.trim() === '---') {
    for (let i = 1; i < rawLines.length; i++) {
      if (rawLines[i].trim() === '---') {
        bodyStartIdx = i + 1;
        break;
      }
    }
  }

  // Omit frontmatter lines so closed-edition metadata inside `mallard:` is never echoed into rendered HTML.
  const slice = rawLines.slice(bodyStartIdx);
  const maxLines = 12;
  const result: Array<{ lineNumber: number; text: string; active: boolean }> = [];
  for (let i = 0; i < Math.min(slice.length, maxLines); i++) {
    const lineNumber = bodyStartIdx + i + 1;
    result.push({
      lineNumber,
      text: slice[i],
      active: lineNumber === highlightLine,
    });
  }
  return result;
}

/**
 * Render a pure monochrome (`chroma = 0`) diagnostics card with `data-diagnostic-code`,
 * `data-line`, and `data-column` attributes for syntax errors and unknown diagrams.
 */
export function renderDiagnosticCardHtml(
  diagnostics: readonly Diagnostic[],
  opts: DiagnosticCardOptions = {},
): string {
  const pal = getPalette(opts.polarity ?? 'light');
  const primary = choosePrimaryDiagnostic(diagnostics);
  const all = diagnostics.length > 0 ? diagnostics : [primary];

  const cardStyle = [
    `background:${pal.background}`,
    `color:${pal.text}`,
    `border:1.5px solid ${pal.border}`,
    'border-radius:6px',
    'padding:12px 14px',
    'font-family:ui-monospace,SFMono-Regular,Menlo,monospace',
    'font-size:12px',
  ].join(';');

  const headerStyle = [
    'display:flex',
    'flex-wrap:wrap',
    'align-items:center',
    'gap:8px',
    'margin-bottom:8px',
  ].join(';');

  const badgeStyle = [
    `background:${pal.badgeBg}`,
    `color:${pal.badgeText}`,
    'padding:2px 6px',
    'border-radius:3px',
    'font-weight:700',
    'font-size:11px',
  ].join(';');

  const locStyle = `color:${pal.mutedText};font-size:11px`;
  const msgStyle = `color:${pal.text};margin:0 0 8px 0;line-height:1.45`;

  const extraItems =
    all.length > 1
      ? `<ul style="margin:6px 0 8px 16px;padding:0;color:${pal.mutedText};font-size:11px">${all
          .map(
            (d) =>
              `<li data-diagnostic-item="${escapeHtml(d.code)}" data-line="${d.line}" data-column="${d.column}">${escapeHtml(`${d.code} ${d.line}:${d.column} ${d.message}`)}</li>`,
          )
          .join('')}</ul>`
      : '';

  const previewRows = opts.source ? bodyPreviewLines(opts.source, primary.line) : [];
  const previewBlock =
    previewRows.length > 0
      ? `<pre style="margin:0;padding:8px 10px;background:${pal.surface};color:${pal.text};border:1px solid ${pal.subtleBorder};border-radius:4px;overflow:auto;font-size:11px;line-height:1.45">${previewRows
          .map((row) => {
            const marker = row.active ? '>' : ' ';
            const num = String(row.lineNumber).padStart(3, ' ');
            return `${marker} ${num} | ${escapeHtml(row.text)}`;
          })
          .join('\n')}</pre>`
      : '';

  const kwTag = opts.keyword
    ? `<span style="color:${pal.mutedText};font-size:11px">[${escapeHtml(opts.keyword)}]</span>`
    : '';

  return (
    `<div class="fastmd-open-diagnostic-card" data-fastmd-edition="open" data-fastmd-color-mode="monochrome-bw" ` +
    `data-polarity="${pal.polarity}" data-diagnostic-code="${escapeHtml(primary.code)}" ` +
    `data-severity="${escapeHtml(primary.severity)}" data-line="${primary.line}" ` +
    `data-column="${primary.column}" style="${cardStyle}">` +
    `<div style="${headerStyle}">` +
    `<span style="${badgeStyle}">${escapeHtml(primary.code)}</span>` +
    `<span style="${locStyle}">line ${primary.line}, col ${primary.column}</span>` +
    kwTag +
    `</div>` +
    `<p style="${msgStyle}">${escapeHtml(primary.message)}</p>` +
    extraItems +
    previewBlock +
    `</div>`
  );
}
