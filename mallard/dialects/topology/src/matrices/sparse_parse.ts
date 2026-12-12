import { createDiagnostic, SPEC_DIAGNOSTIC_CODES } from '@mallard/spec';
import type { Diagnostic, SourceSpan } from '@mallard/spec';
import {
  makeSpan,
  parseAttrMap,
  parseNumberLiteral,
  unescapeQuoted,
  unquoteIdentifier,
} from './syntax.ts';
import type { MatrixSparseEntryExt } from './types.ts';

export interface BodyLineSpanInfo {
  lineNumber: number;
  raw: string;
  startOffset: number;
  endOffset: number;
}

/** Parse one sparse matrix entry `(row, col) = weight "label" [attrs]`. */
export function parseSparseEntryCode(
  code: string,
  line: BodyLineSpanInfo,
  bodyStartOffset: number,
  bodyLineOffset: number,
  commentSpace: string,
  inlineComment: string,
  diagnostics: Diagnostic[],
): MatrixSparseEntryExt | null {
  const leadLen = code.length - code.trimStart().length;
  const trimmed = code.trimStart();
  const absLine = line.lineNumber + bodyLineOffset;
  const errAt = (colOffset: number, msg: string): void => {
    diagnostics.push(
      createDiagnostic(SPEC_DIAGNOSTIC_CODES.E_SYNTAX, 'error', absLine, colOffset + 1, msg),
    );
  };

  if (!trimmed.startsWith('(')) {
    errAt(leadLen, 'Expected sparse entry "(row, col) = weight"');
    return null;
  }

  let i = leadLen + 1;
  let rowRaw = '';
  let colRaw = '';
  let foundComma = false;
  let foundClose = false;
  let inQuote = false;

  while (i < code.length) {
    const ch = code[i];
    if (inQuote) {
      if (foundComma) colRaw += ch;
      else rowRaw += ch;
      if (ch === '\\' && i + 1 < code.length) {
        const next = code[i + 1];
        if (foundComma) colRaw += next;
        else rowRaw += next;
        i += 2;
        continue;
      }
      if (ch === '"') inQuote = false;
      i += 1;
      continue;
    }
    if (ch === '"') {
      inQuote = true;
      if (foundComma) colRaw += ch;
      else rowRaw += ch;
      i += 1;
      continue;
    }
    if (ch === ',' && !foundComma) {
      foundComma = true;
      i += 1;
      continue;
    }
    if (ch === ')' && foundComma) {
      foundClose = true;
      i += 1;
      break;
    }
    if (foundComma) colRaw += ch;
    else rowRaw += ch;
    i += 1;
  }

  if (!foundComma || !foundClose) {
    errAt(leadLen, 'Malformed sparse entry coordinates; expected "(row, col)"');
    return null;
  }

  const rowInfo = unquoteIdentifier(rowRaw);
  const colInfo = unquoteIdentifier(colRaw);
  if (!rowInfo.value || !colInfo.value) {
    errAt(leadLen, 'Sparse entry coordinates cannot be empty');
    return null;
  }

  while (i < code.length && (code[i] === ' ' || code[i] === '\t')) i += 1;
  if (code[i] !== '=') {
    errAt(i, 'Expected "=" after sparse entry coordinates');
    return null;
  }
  i += 1;
  while (i < code.length && (code[i] === ' ' || code[i] === '\t')) i += 1;

  const weightStart = i;
  while (i < code.length && !/[\s"[\]`]/.test(code[i])) i += 1;
  const rawWeight = code.slice(weightStart, i);
  const value = parseNumberLiteral(rawWeight);
  if (value === null) {
    errAt(weightStart, `Invalid numeric weight "${rawWeight || ''}" in sparse entry`);
    return null;
  }

  let label: string | undefined;
  let labelQuote: '"' | '`' | undefined;
  let attrs: Record<string, unknown> | undefined;
  let rawAttrs: string | undefined;

  while (i < code.length) {
    while (i < code.length && (code[i] === ' ' || code[i] === '\t')) i += 1;
    if (i >= code.length) break;

    if (code.startsWith('"`', i)) {
      const start = i + 2;
      i = start;
      let closed = false;
      while (i < code.length) {
        if (code[i] === '\\' && i + 1 < code.length) {
          i += 2;
          continue;
        }
        if (code[i] === '`' && code[i + 1] === '"') {
          closed = true;
          break;
        }
        i += 1;
      }
      if (!closed) {
        errAt(start - 2, 'Unclosed markdown label in sparse entry');
        return null;
      }
      label = code.slice(start, i);
      labelQuote = '`';
      i += 2;
      continue;
    }

    if (code[i] === '"') {
      const start = i + 1;
      i = start;
      let closed = false;
      while (i < code.length) {
        if (code[i] === '\\' && i + 1 < code.length) {
          i += 2;
          continue;
        }
        if (code[i] === '"') {
          closed = true;
          break;
        }
        i += 1;
      }
      if (!closed) {
        errAt(start - 1, 'Unclosed string label in sparse entry');
        return null;
      }
      label = unescapeQuoted(code.slice(start, i));
      labelQuote = '"';
      i += 1;
      continue;
    }

    if (code[i] === '[') {
      const start = i;
      i += 1;
      let inAttrQuote = false;
      let closed = false;
      while (i < code.length) {
        const ch = code[i];
        if (inAttrQuote) {
          if (ch === '\\' && i + 1 < code.length) {
            i += 2;
            continue;
          }
          if (ch === '"') inAttrQuote = false;
        } else if (ch === '"') {
          inAttrQuote = true;
        } else if (ch === ']') {
          i += 1;
          closed = true;
          break;
        }
        i += 1;
      }
      if (!closed) {
        errAt(start, 'Unclosed attribute bracket in sparse entry');
        return null;
      }
      rawAttrs = code.slice(start, i);
      attrs = parseAttrMap(rawAttrs);
      continue;
    }

    errAt(i, `Unexpected token "${code.slice(i).trim()}" in sparse entry`);
    return null;
  }

  const trimmedEndLen = code.trimEnd().length;
  const span = makeSpan(
    bodyStartOffset + line.startOffset + leadLen,
    absLine,
    leadLen + 1,
    bodyStartOffset + line.startOffset + trimmedEndLen,
    absLine,
    trimmedEndLen + 1,
  );

  return {
    row: rowInfo.value,
    col: colInfo.value,
    value,
    ...(label !== undefined ? { label, labelQuote } : {}),
    ...(attrs !== undefined ? { attrs, rawAttrs } : {}),
    ...(rowInfo.quoted ? { quotedRow: true } : {}),
    ...(colInfo.quoted ? { quotedCol: true } : {}),
    rawWeight,
    ...(commentSpace ? { commentSpace } : {}),
    ...(inlineComment ? { inlineComment } : {}),
    span,
  };
}

/** Populate matrix values, edgeIds, and rowSpans from parsed sparse entries. */
export function applySparseEntries(
  sparseEntries: readonly MatrixSparseEntryExt[],
  rows: readonly string[],
  cols: readonly string[],
  values: number[][],
  edgeIds: string[][][],
  rowSpans: SourceSpan[],
  nextEdgeId: () => string,
): void {
  const rowIdx = new Map(rows.map((id, i) => [id, i]));
  const colIdx = new Map(cols.map((id, j) => [id, j]));
  for (const entry of sparseEntries) {
    const explicitId =
      entry.id ?? (typeof entry.attrs?.id === 'string' ? entry.attrs.id : undefined);
    const eid = entry.value !== 0 ? (explicitId ?? nextEdgeId()) : undefined;
    if (eid) entry.id = eid;

    const ri = rowIdx.get(entry.row);
    const ci = colIdx.get(entry.col);
    if (ri === undefined || ci === undefined) continue;

    if (!values[ri]) values[ri] = new Array<number>(cols.length).fill(0);
    while (values[ri].length <= ci) values[ri].push(0);
    values[ri][ci] += entry.value;
    if (eid) edgeIds[ri][ci].push(eid);
    if (!rowSpans[ri] && entry.span) rowSpans[ri] = entry.span;
  }
}

/** Locate the first sparse entry participating in a symmetry violation for diagnostics. */
export function findAsymmetricSparseEntry(
  rows: readonly string[],
  cols: readonly string[],
  values: readonly (readonly number[])[],
  entries: readonly MatrixSparseEntryExt[],
): MatrixSparseEntryExt | undefined {
  const rowIdx = new Map(rows.map((id, i) => [id, i]));
  const colIdx = new Map(cols.map((id, j) => [id, j]));
  for (const e of entries) {
    const ri = rowIdx.get(e.row);
    const ci = colIdx.get(e.col);
    if (ri === undefined || ci === undefined) continue;
    if ((values[ri]?.[ci] ?? 0) !== (values[ci]?.[ri] ?? 0)) {
      return e;
    }
  }
  return entries[0];
}
