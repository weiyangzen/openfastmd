import type { MatrixIR } from '@mallard/core';
import { encodeFence } from '@mallard/envelope';
import {
  escapeQuoted,
  formatAxisToken,
  formatNumberToken,
} from './syntax.ts';
import type {
  MatrixDialectIR,
  MatrixIRSnapshot,
  MatrixSparseEntryExt,
} from './types.ts';

function arraysEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function matrixValuesEqual(a: readonly (readonly number[])[], b: readonly (readonly number[])[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const ra = a[i] ?? [];
    const rb = b[i] ?? [];
    if (ra.length !== rb.length) return false;
    for (let j = 0; j < ra.length; j++) {
      if (!Object.is(ra[j], rb[j])) return false;
    }
  }
  return true;
}

function snapshotMatches(ir: MatrixDialectIR, snap: MatrixIRSnapshot): boolean {
  const cols = ir.cols ?? ir.rows;
  return (
    ir.kind === snap.kind &&
    ir.rowStochastic === snap.rowStochastic &&
    ir.symmetric === snap.symmetric &&
    ir.order === snap.order &&
    arraysEqual(ir.rows, snap.rows) &&
    arraysEqual(cols, snap.cols) &&
    matrixValuesEqual(ir.values, snap.values)
  );
}

function formatSparseAttrs(attrs: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const [k, v] of Object.entries(attrs)) {
    if (v === true) {
      parts.push(k);
    } else if (typeof v === 'string' && /[\s,[\]="]/.test(v)) {
      parts.push(`${k}="${escapeQuoted(v)}"`);
    } else {
      parts.push(`${k}=${String(v)}`);
    }
  }
  return parts.length > 0 ? ` [${parts.join(', ')}]` : '';
}

function formatSparseLine(
  row: string,
  col: string,
  value: number,
  indent: string,
  meta?: MatrixSparseEntryExt,
): string {
  const rTok = formatAxisToken(row, meta?.quotedRow);
  const cTok = formatAxisToken(col, meta?.quotedCol);
  const wTok = formatNumberToken(value);
  let out = `${indent}(${rTok}, ${cTok}) = ${wTok}`;
  if (meta?.label !== undefined) {
    out += meta.labelQuote === '`' ? ` \`${meta.label}\`` : ` "${escapeQuoted(meta.label)}"`;
  }
  if (meta?.rawAttrs) {
    out += ` ${meta.rawAttrs}`;
  } else if (meta?.attrs && Object.keys(meta.attrs).length > 0) {
    out += formatSparseAttrs(meta.attrs);
  }
  if (meta?.inlineComment) {
    out += `${meta.commentSpace ?? ' '}${meta.inlineComment}`;
  }
  return out;
}

function serializeCanonicalBody(ir: MatrixDialectIR, indentUnit: string): string[] {
  const rows = ir.rows ?? [];
  const cols = ir.cols ?? rows;
  const values = ir.values ?? [];
  const lines: string[] = [];

  const kw = ir.keyword || 'matrix';
  const headerLine =
    kw === 'matrix'
      ? `matrix ${ir.repr?.headerKind ?? ir.kind}`
      : ir.repr?.headerKind
        ? `${kw} ${ir.repr.headerKind}`
        : kw;
  lines.push(headerLine);

  if (ir.accTitle !== undefined) {
    lines.push(`${indentUnit}accTitle: ${ir.accTitle}`);
  }
  if (ir.accDescr !== undefined) {
    if (ir.accDescr.includes('\n')) {
      lines.push(`${indentUnit}accDescr {`);
      for (const l of ir.accDescr.split('\n')) lines.push(`${indentUnit}${indentUnit}${l}`);
      lines.push(`${indentUnit}}`);
    } else {
      lines.push(`${indentUnit}accDescr: ${ir.accDescr}`);
    }
  }
  if (ir.order !== undefined) {
    if (ir.order === 'manual' && ir.manualOrder && ir.manualOrder.length > 0) {
      lines.push(`${indentUnit}order: manual [${ir.manualOrder.map((a) => formatAxisToken(a)).join(', ')}]`);
    } else {
      lines.push(`${indentUnit}order: ${ir.order}`);
    }
  }

  const sameAxes = arraysEqual(rows, cols);
  if (sameAxes && (rows.length > 0 || ir.repr?.axisStyle === 'axes')) {
    lines.push(`${indentUnit}axes: [${rows.map((a) => formatAxisToken(a)).join(', ')}]`);
  } else if (!sameAxes) {
    lines.push(`${indentUnit}rows: [${rows.map((a) => formatAxisToken(a)).join(', ')}]`);
    lines.push(`${indentUnit}cols: [${cols.map((a) => formatAxisToken(a)).join(', ')}]`);
  }

  if (ir.rowStochastic !== undefined) {
    lines.push(`${indentUnit}rowStochastic: ${String(ir.rowStochastic)}`);
  }
  if (ir.symmetric !== undefined) {
    lines.push(`${indentUnit}symmetric: ${String(ir.symmetric)}`);
  }
  if (ir.directed !== undefined) {
    lines.push(`${indentUnit}directed: ${String(ir.directed)}`);
  }

  let nonZero = 0;
  for (let i = 0; i < rows.length; i++) {
    for (let j = 0; j < cols.length; j++) {
      if ((values[i]?.[j] ?? 0) !== 0) nonZero += 1;
    }
  }

  const totalCells = rows.length * cols.length;
  const preferDense =
    ir.repr?.mode === 'dense' ||
    ir.kind === 'incidence' ||
    ir.rowStochastic === true ||
    (ir.repr?.mode !== 'sparse' && ir.sparse === undefined && totalCells > 0 && nonZero * 2 >= totalCells);

  if (preferDense && rows.length > 0 && cols.length > 0) {
    lines.push(`${indentUnit}dense:`);
    const entryIndent = indentUnit + indentUnit;
    const colHeaderStrs = cols.map((c) => formatAxisToken(c));
    const rowLabelStrs = rows.map((r) => formatAxisToken(r));
    const numStrs = rows.map((_, i) =>
      cols.map((__, j) => formatNumberToken(values[i]?.[j] ?? 0)),
    );
    const labelW = Math.max(1, ...rowLabelStrs.map((s) => s.length));
    const colWidths = cols.map((_, j) =>
      Math.max(colHeaderStrs[j].length, ...numStrs.map((r) => r[j].length)),
    );

    const hdrCells = [' '.repeat(labelW), ...colHeaderStrs.map((h, j) => h.padEnd(colWidths[j]))];
    lines.push(`${entryIndent}| ${hdrCells.join(' | ')} |`);
    for (let i = 0; i < rows.length; i++) {
      const rowCells = [
        rowLabelStrs[i].padEnd(labelW),
        ...numStrs[i].map((v, j) => v.padEnd(colWidths[j])),
      ];
      lines.push(`${entryIndent}| ${rowCells.join(' | ')} |`);
    }
  } else if (nonZero > 0 || ir.repr?.hasSparseHeader || (ir.sparse && ir.sparse.length > 0)) {
    lines.push(`${indentUnit}sparse:`);
    const entryIndent = ir.repr?.sparseIndent ?? indentUnit + indentUnit;
    const sparseMeta = new Map<string, MatrixSparseEntryExt[]>();
    for (const s of ir.sparse ?? []) {
      const key = `${s.row}\0${s.col}`;
      const list = sparseMeta.get(key);
      if (list) list.push(s);
      else sparseMeta.set(key, [s]);
    }
    const emitted = new Set<string>();
    for (let i = 0; i < rows.length; i++) {
      for (let j = 0; j < cols.length; j++) {
        const val = values[i]?.[j] ?? 0;
        const key = `${rows[i]}\0${cols[j]}`;
        const metas = sparseMeta.get(key);
        if (metas && metas.length > 0 && metas.reduce((a, b) => a + b.value, 0) === val) {
          emitted.add(key);
          for (const m of metas) {
            lines.push(formatSparseLine(m.row, m.col, m.value, entryIndent, m));
          }
        } else if (val !== 0) {
          emitted.add(key);
          lines.push(formatSparseLine(rows[i], cols[j], val, entryIndent, metas?.[0]));
        }
      }
    }
    for (const s of ir.sparse ?? []) {
      const key = `${s.row}\0${s.col}`;
      if (!emitted.has(key) && (!rows.includes(s.row) || !cols.includes(s.col))) {
        lines.push(formatSparseLine(s.row, s.col, s.value, entryIndent, s));
      }
    }
  }

  return lines;
}

/**
 * Serialize a `MatrixIR` or parsed `MatrixDialectIR` back into Mallard `matrix` source.
 * Lossless and byte-idempotent on parsed IRs, and produces canonical re-parseable source
 * for builder-constructed or reordered IRs.
 */
export function serializeMatrix(ir: MatrixIR | MatrixDialectIR): string {
  const m = ir as MatrixDialectIR;
  const eol = m.repr?.eol ?? '\n';
  const trailingNewline = m.repr ? m.repr.trailingNewline : true;

  let bodyLines: string[];
  if (m.statements && m.repr && snapshotMatches(m, m.repr.snapshot)) {
    bodyLines = m.statements.map((stmt) => stmt.raw);
  } else {
    bodyLines = serializeCanonicalBody(m, m.repr?.indentUnit ?? '  ');
  }

  const rawBody =
    bodyLines.length === 0
      ? trailingNewline
        ? eol
        : ''
      : bodyLines.join(eol) + (trailingNewline ? eol : '');

  if (m.envelope) {
    return encodeFence({
      ...m.envelope,
      keyword: m.keyword ?? m.envelope.keyword ?? 'matrix',
      body: rawBody,
    });
  }

  return rawBody;
}
