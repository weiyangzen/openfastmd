import type { MatrixIR } from '@mallard/core';
import { escXml, getPalette } from './svg_primitives.ts';
import type { Polarity } from './svg_primitives.ts';

export interface RenderMatrixHtmlOptions {
  polarity?: Polarity;
}

function formatCellValue(v: number): string {
  if (Number.isInteger(v)) return String(v);
  return String(Number(v.toFixed(4)));
}

/**
 * Render a MatrixIR as a deterministic, offline, strictly monochrome (`chroma = 0`)
 * semantic HTML `<table>` with `<thead>` column headers, row `<th>` headers, and one `<td>`
 * cell per matrix entry. DSM upper-triangle non-zero entries are marked with `[CYCLE]`.
 */
export function renderMatrixHtml(
  m: MatrixIR,
  opts: RenderMatrixHtmlOptions = {},
): string {
  const pal = getPalette(opts.polarity ?? 'light');
  const rows = m.rows ?? [];
  const cols = m.cols ?? rows;
  const values = m.values ?? [];
  const isDsm = m.kind === 'dsm';

  const tableStyle = [
    'border-collapse:collapse',
    'font-family:ui-monospace,SFMono-Regular,Menlo,monospace',
    'font-size:12px',
    `background:${pal.background}`,
    `color:${pal.text}`,
    `border:1px solid ${pal.border}`,
  ].join(';');

  const thStyle = [
    `background:${pal.surface}`,
    `color:${pal.text}`,
    `border:1px solid ${pal.border}`,
    'padding:6px 10px',
    'text-align:center',
    'font-weight:700',
  ].join(';');

  const parts: string[] = [
    `<table class="mallard-matrix" data-matrix-kind="${escXml(m.kind)}" data-polarity="${pal.polarity}" style="${tableStyle}">`,
    `<thead><tr><th scope="col" style="${thStyle}">${escXml(m.kind.toUpperCase())}</th>`,
  ];

  for (const col of cols) {
    parts.push(`<th scope="col" style="${thStyle}">${escXml(col)}</th>`);
  }
  parts.push('</tr></thead><tbody>');

  for (let i = 0; i < rows.length; i++) {
    const rowId = rows[i];
    parts.push(`<tr><th scope="row" style="${thStyle};text-align:left">${escXml(rowId)}</th>`);
    for (let j = 0; j < cols.length; j++) {
      const colId = cols[j];
      const val = values[i]?.[j] ?? 0;
      const isCycle = isDsm && j > i && val !== 0;
      const edgeIds = m.edgeIds?.[i]?.[j];
      const edgeAttr = edgeIds && edgeIds.length > 0 ? ` data-edge-ids="${escXml(edgeIds.join(','))}"` : '';
      const cycleAttr = isCycle ? ' data-feedback="cycle"' : '';

      const bg = isCycle ? pal.surfaceAlt : val !== 0 ? pal.surface : pal.background;
      const border = isCycle
        ? `border:2px dashed ${pal.accent}`
        : `border:1px solid ${pal.subtleBorder}`;
      const fg = val !== 0 ? pal.text : pal.mutedText;
      const fw = val !== 0 ? ';font-weight:700' : '';
      const cellStyle = `padding:6px 10px;text-align:center;background:${bg};color:${fg};${border}${fw}`;
      const valText = escXml(formatCellValue(val));
      const content = isCycle
        ? `${valText} <span style="display:inline-block;padding:1px 4px;font-size:10px;background:${pal.badgeBg};color:${pal.badgeText}">[CYCLE]</span>`
        : valText;

      parts.push(
        `<td data-row="${escXml(rowId)}" data-col="${escXml(colId)}" data-value="${valText}"${edgeAttr}${cycleAttr} style="${cellStyle}">${content}</td>`,
      );
    }
    parts.push('</tr>');
  }

  parts.push('</tbody></table>');
  return parts.join('');
}
