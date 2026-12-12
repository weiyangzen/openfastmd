import { createLinkageMap } from '@mallard/canvas-contract';
import type { LinkageCell, SourcePatch } from '@mallard/canvas-contract';
import type { SourceSpan } from '@mallard/spec';
import { parseMatrix } from './parser.ts';
import {
  escapeQuoted,
  formatAxisToken,
  formatNumberToken,
  splitInlineComment,
  splitPipeCells,
} from './syntax.ts';
import type { MatrixDialectIR, MatrixLinkageResult, MatrixSparseEntryExt } from './types.ts';

function codedError(code: string, message: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

function buildLinkageCells(ir: MatrixDialectIR): LinkageCell[] {
  const byCell = new Map<string, LinkageCell>();
  const add = (rowId: string, colId: string, edgeId: string, span: SourceSpan): void => {
    const key = `${rowId}\0${colId}`;
    let cell = byCell.get(key);
    if (!cell) {
      cell = { rowId, colId, edgeIds: [], spans: [] };
      byCell.set(key, cell);
    }
    cell.edgeIds.push(edgeId);
    cell.spans.push(span);
  };

  for (const entry of ir.sparse ?? []) {
    if (entry.value === 0 || !entry.span || !entry.id) continue;
    add(entry.row, entry.col, entry.id, entry.span);
  }

  for (const dc of ir.denseCells ?? []) {
    if (dc.value === 0 || !dc.edgeId) continue;
    add(dc.rowId, dc.colId, dc.edgeId, dc.span);
  }

  return [...byCell.values()];
}

function formatSparseEntryLine(
  indent: string,
  rowId: string,
  colId: string,
  weight: number,
  label: string | undefined,
  existing?: MatrixSparseEntryExt,
): string {
  const rTok = formatAxisToken(rowId, existing?.quotedRow);
  const cTok = formatAxisToken(colId, existing?.quotedCol);
  const wTok = formatNumberToken(weight);

  const effectiveLabel = label !== undefined ? (label === '' ? undefined : label) : existing?.label;
  let line = `${indent}(${rTok}, ${cTok}) = ${wTok}`;
  if (effectiveLabel !== undefined) {
    if (existing?.labelQuote === '`' && label === undefined) {
      line += ` \`${effectiveLabel}\``;
    } else {
      line += ` "${escapeQuoted(effectiveLabel)}"`;
    }
  }
  if (existing?.rawAttrs) {
    line += ` ${existing.rawAttrs}`;
  }
  if (existing?.inlineComment) {
    line += `${existing.commentSpace ?? ' '}${existing.inlineComment}`;
  }
  return line;
}

function findHeaderColsForDense(ir: MatrixDialectIR): string[] | null {
  for (const stmt of ir.statements ?? []) {
    if (stmt.kind === 'denseTableHeader') return stmt.cols;
  }
  return ir.cols ?? ir.rows;
}

function rewriteDenseRowCell(
  rawLine: string,
  tableCellIndex: number,
  newWeightText: string,
): string {
  const { code, commentSpace, comment } = splitInlineComment(rawLine);
  const parsed = splitPipeCells(code);
  if (!parsed || tableCellIndex < 0 || tableCellIndex >= parsed.cells.length) {
    throw codedError('E_MATRIX_DIMENSION', `Dense table row does not contain cell column ${tableCellIndex}`);
  }
  const cell = parsed.cells[tableCellIndex];
  const origInnerLen = cell.rawInner.length;
  const leadPad = ' ';
  const trailCount = Math.max(1, origInnerLen - leadPad.length - newWeightText.length);
  const nextInner = `${leadPad}${newWeightText}${' '.repeat(trailCount)}`;

  const start0 = cell.innerStartCol - 1;
  const end0 = cell.innerEndCol - 1;
  const updatedCode = code.slice(0, start0) + nextInner + code.slice(end0);
  return comment ? `${updatedCode}${commentSpace}${comment}` : updatedCode;
}

function editMatrixCell(
  source: string,
  ir: MatrixDialectIR,
  rowId: string,
  colId: string,
  weight: number,
  label?: string,
): SourcePatch {
  const sourceLines = source.split('\n');
  const hasTrailingEmpty = source.endsWith('\n') && sourceLines[sourceLines.length - 1] === '';
  const contentLineCount = hasTrailingEmpty ? sourceLines.length - 1 : sourceLines.length;
  const weightText = formatNumberToken(weight);

  const rowExists = ir.rows.includes(rowId);
  const cols = ir.cols ?? ir.rows;
  const colExists = cols.includes(colId);
  const hasExplicitAxes = ir.repr?.axisStyle !== 'implicit';

  if (hasExplicitAxes && (!rowExists || !colExists)) {
    throw codedError(
      'E_MATRIX_UNKNOWN_AXIS',
      `Cell (${rowId}, ${colId}) references an undeclared axis`,
    );
  }

  // 1. Check dense table first if the cell is represented in dense mode.
  if (ir.repr?.mode === 'dense' || (ir.denseCells && ir.denseCells.length > 0)) {
    const headerCols = findHeaderColsForDense(ir);
    const denseRowStmts = (ir.statements ?? []).filter(
      (s): s is Extract<NonNullable<MatrixDialectIR['statements']>[number], { kind: 'denseRow' }> =>
        s.kind === 'denseRow',
    );
    const hasRowLabel = denseRowStmts.some((s) => s.rowLabel !== undefined);
    const colPos = headerCols ? headerCols.indexOf(colId) : cols.indexOf(colId);
    if (colPos !== -1) {
      const targetRowStmt = hasRowLabel
        ? denseRowStmts.find((s) => s.rowLabel === rowId)
        : denseRowStmts[ir.rows.indexOf(rowId)];
      if (targetRowStmt) {
        const tableCellIndex = hasRowLabel ? colPos + 1 : colPos;
        const lineNum = targetRowStmt.lineNumber;
        const rawLine = sourceLines[lineNum - 1].replace(/\r$/, '');
        const updatedLine = rewriteDenseRowCell(rawLine, tableCellIndex, weightText);
        return {
          startLine: lineNum,
          endLine: lineNum + 1,
          lines: [updatedLine],
        };
      }
    }
  }

  // 2. Check existing sparse entries for (rowId, colId).
  const sparseStmts = (ir.statements ?? []).filter(
    (s): s is Extract<NonNullable<MatrixDialectIR['statements']>[number], { kind: 'sparseEntry' }> =>
      s.kind === 'sparseEntry',
  );
  const matching = sparseStmts.filter(
    (s) => s.entry.row === rowId && s.entry.col === colId,
  );
  if (matching.length > 0) {
    const first = matching[0];
    const nextLine = formatSparseEntryLine(
      first.indent,
      rowId,
      colId,
      weight,
      label,
      first.entry,
    );
    return {
      startLine: first.lineNumber,
      endLine: first.lineNumber + 1,
      lines: [nextLine],
    };
  }

  const inlineHeader = (ir.statements ?? []).find(
    (s): s is Extract<NonNullable<MatrixDialectIR['statements']>[number], { kind: 'sparseHeader' }> =>
      s.kind === 'sparseHeader' &&
      s.inlineEntry !== undefined &&
      s.inlineEntry.row === rowId &&
      s.inlineEntry.col === colId,
  );
  if (inlineHeader?.inlineEntry) {
    const entryLine = formatSparseEntryLine(
      '',
      rowId,
      colId,
      weight,
      label,
      inlineHeader.inlineEntry,
    );
    return {
      startLine: inlineHeader.lineNumber,
      endLine: inlineHeader.lineNumber + 1,
      lines: [`${inlineHeader.indent}sparse: ${entryLine}`],
    };
  }

  // 3. No existing entry: if weight is 0 and label wasn't supplied, emit a valid no-op patch.
  if (weight === 0 && label === undefined) {
    return { startLine: 1, endLine: 1, lines: [] };
  }

  // 4. Append into an existing sparse block if present.
  if (sparseStmts.length > 0) {
    const last = sparseStmts[sparseStmts.length - 1];
    const insertAt = last.lineNumber + 1;
    const nextLine = formatSparseEntryLine(last.indent, rowId, colId, weight, label);
    return {
      startLine: insertAt,
      endLine: insertAt,
      lines: [nextLine],
    };
  }

  // 5. Find a `sparse:` header line with no entries yet.
  const sparseHeaderStmt = (ir.statements ?? []).find(
    (s): s is Extract<NonNullable<MatrixDialectIR['statements']>[number], { kind: 'sparseHeader' }> =>
      s.kind === 'sparseHeader',
  );
  if (sparseHeaderStmt) {
    const indent = sparseHeaderStmt.indent + (ir.repr?.indentUnit ?? '  ');
    const nextLine = formatSparseEntryLine(indent, rowId, colId, weight, label);
    return {
      startLine: sparseHeaderStmt.lineNumber + 1,
      endLine: sparseHeaderStmt.lineNumber + 1,
      lines: [nextLine],
    };
  }

  // 6. Otherwise append a new `sparse:` section at the end of the diagram body.
  const baseIndent = ir.repr?.indentUnit ?? '  ';
  const entryIndent = baseIndent + baseIndent;
  const insertAt = Math.max(1, contentLineCount + 1);
  return {
    startLine: insertAt,
    endLine: insertAt,
    lines: [
      `${baseIndent}sparse:`,
      formatSparseEntryLine(entryIndent, rowId, colId, weight, label),
    ],
  };
}

/**
 * Derive graph <-> matrix cell linkage (`cells` with exact 1-based `spans` and `edgeIds`)
 * and `editCell(rowId, colId, weight, label?) => SourcePatch` for a Mallard matrix source.
 */
export function matrixLinkage(source: string): MatrixLinkageResult {
  const { ir } = parseMatrix(source);
  const cells = buildLinkageCells(ir);
  const linkageMap = createLinkageMap(cells);

  return {
    cells,
    editCell(rowId: string, colId: string, weight: number, label?: string): SourcePatch {
      return editMatrixCell(source, ir, rowId, colId, weight, label);
    },
    select(rowId: string, colId: string) {
      return linkageMap.select(rowId, colId);
    },
    cellOfEdge(edgeId: string) {
      return linkageMap.cellOfEdge(edgeId);
    },
  };
}
