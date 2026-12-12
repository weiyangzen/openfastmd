import { createDiagnostic, SPEC_DIAGNOSTIC_CODES } from '@mallard/spec';
import type { Diagnostic, SourceSpan } from '@mallard/spec';
import {
  isMarkdownSeparatorRow,
  makeSpan,
  parseNumberLiteral,
  splitPipeCells,
  unquoteIdentifier,
} from './syntax.ts';
import type { ParsedPipeCell } from './syntax.ts';
import type { BodyLineSpanInfo } from './sparse_parse.ts';
import type { MatrixCellLocation, MatrixStatement } from './types.ts';

export interface DenseRowRecord {
  stmtIndex: number;
  lineNumber: number;
  startOffset: number;
  endOffset: number;
  indent: string;
  cells: ParsedPipeCell[];
}

/** Parse and record one dense pipe-table line into statements and `denseRecords`. */
export function pushDenseRowStatement(
  code: string,
  raw: string,
  line: BodyLineSpanInfo,
  absLine: number,
  statements: MatrixStatement[],
  denseRecords: DenseRowRecord[],
): boolean {
  const parsedRow = splitPipeCells(code);
  if (!parsedRow) return false;
  if (isMarkdownSeparatorRow(parsedRow.cells)) {
    statements.push({ kind: 'denseSeparator', raw, lineNumber: absLine });
    return true;
  }
  const stmtIndex = statements.length;
  denseRecords.push({
    stmtIndex,
    lineNumber: absLine,
    startOffset: line.startOffset,
    endOffset: line.endOffset,
    indent: parsedRow.indent,
    cells: parsedRow.cells,
  });
  statements.push({
    kind: 'denseRow',
    raw,
    indent: parsedRow.indent,
    values: [],
    lineNumber: absLine,
    cells: parsedRow.cells.map((c, ci) => ({
      colIndex: ci,
      rawInner: c.rawInner,
      innerStartCol: c.innerStartCol,
      innerEndCol: c.innerEndCol,
      valueStartCol: c.valueStartCol,
      valueEndCol: c.valueEndCol,
    })),
  });
  return true;
}

function recordDenseCellsForRow(
  ri: number,
  rowId: string,
  rec: DenseRowRecord,
  valueCells: readonly ParsedPipeCell[],
  cols: readonly string[],
  colIndexMap: readonly number[] | null,
  bodyStartOffset: number,
  denseCells: MatrixCellLocation[],
  edgeIds: string[][][],
  nextEdgeId: () => string,
): void {
  for (let k = 0; k < valueCells.length; k++) {
    const cell = valueCells[k];
    const ci = colIndexMap ? colIndexMap[k] : k;
    if (ci === undefined || ci < 0 || ci >= cols.length) continue;
    const val = parseNumberLiteral(cell.trimmed) ?? 0;
    const span = makeSpan(
      bodyStartOffset + rec.startOffset + (cell.valueStartCol - 1),
      rec.lineNumber,
      cell.valueStartCol,
      bodyStartOffset + rec.startOffset + (cell.valueEndCol - 1),
      rec.lineNumber,
      cell.valueEndCol,
    );
    let eid: string | undefined;
    if (val !== 0 && edgeIds[ri]?.[ci]) {
      eid = nextEdgeId();
      edgeIds[ri][ci].push(eid);
    }
    denseCells.push({
      rowId,
      colId: cols[ci],
      rowIndex: ri,
      colIndex: ci,
      value: val,
      ...(eid ? { edgeId: eid } : {}),
      span,
      lineNumber: rec.lineNumber,
      innerStartOffset: bodyStartOffset + rec.startOffset + (cell.innerStartCol - 1),
      innerEndOffset: bodyStartOffset + rec.startOffset + (cell.innerEndCol - 1),
    });
  }
}

export interface DenseResolutionInput {
  denseRecords: readonly DenseRowRecord[];
  statements: MatrixStatement[];
  lines: readonly BodyLineSpanInfo[];
  bodyStartOffset: number;
  bodyLineOffset: number;
  explicitRows: boolean;
  explicitCols: boolean;
  rows: string[];
  cols: string[];
  irSpan?: SourceSpan;
  diagnostics: Diagnostic[];
  nextEdgeId: () => string;
}

export interface DenseResolutionResult {
  rows: string[];
  cols: string[];
  values: number[][];
  rowSpans: SourceSpan[];
  denseCells: MatrixCellLocation[];
  edgeIds: string[][][];
}

/** Resolve dense markdown table header, row/column alignments, values, and cell spans. */
export function finalizeDenseTable(input: DenseResolutionInput): DenseResolutionResult {
  const {
    denseRecords,
    statements,
    lines,
    bodyStartOffset,
    bodyLineOffset,
    explicitRows,
    explicitCols,
    irSpan,
    diagnostics,
    nextEdgeId,
  } = input;
  let rows = [...input.rows];
  let cols = [...input.cols];

  let headerCols: string[] | undefined;
  let dataRecords = denseRecords;

  if (denseRecords.length > 0) {
    const first = denseRecords[0];
    const firstCorner = first.cells[0]?.trimmed ?? '';
    const firstTail = first.cells.slice(1);
    const isHeader =
      first.cells.length >= 2 &&
      (firstCorner === '' ||
        firstTail.every((c) => c.trimmed !== '' && parseNumberLiteral(c.trimmed) === null));
    if (isHeader) {
      headerCols = firstTail.map((c) => unquoteIdentifier(c.trimmed).value);
      statements[first.stmtIndex] = {
        kind: 'denseTableHeader',
        raw: lines[first.lineNumber - bodyLineOffset - 1]?.raw ?? '',
        cols: headerCols,
        lineNumber: first.lineNumber,
      };
      dataRecords = denseRecords.slice(1);
    }
  }

  if (!explicitCols && headerCols) {
    cols = [...headerCols];
  }

  if (explicitCols && headerCols) {
    const hdrRec = denseRecords[0];
    if (headerCols.length !== cols.length) {
      diagnostics.push(
        createDiagnostic(
          'E_MATRIX_DIMENSION',
          'error',
          hdrRec.lineNumber,
          hdrRec.cells[0]?.innerStartCol ?? 1,
          `Dense table header has ${headerCols.length} column(s), expected ${cols.length}`,
        ),
      );
    } else {
      const colSet = new Set(cols);
      for (let c = 0; c < headerCols.length; c++) {
        if (!colSet.has(headerCols[c])) {
          diagnostics.push(
            createDiagnostic(
              'E_MATRIX_UNKNOWN_AXIS',
              'error',
              hdrRec.lineNumber,
              hdrRec.cells[c + 1]?.valueStartCol ?? 1,
              `Dense table column "${headerCols[c]}" is not a declared axis`,
            ),
          );
        }
      }
    }
  }

  const hasRowLabelCol =
    Boolean(headerCols) ||
    dataRecords.some((r) => r.cells.length > 0 && parseNumberLiteral(r.cells[0].trimmed) === null);

  if (!explicitRows && dataRecords.length > 0) {
    rows = dataRecords.map((r, i) =>
      hasRowLabelCol && r.cells[0]?.trimmed
        ? unquoteIdentifier(r.cells[0].trimmed).value
        : `r${i}`,
    );
    if (!explicitCols && !headerCols) {
      const ncols = hasRowLabelCol
        ? Math.max(0, dataRecords[0].cells.length - 1)
        : dataRecords[0].cells.length;
      cols = Array.from({ length: ncols }, (_, j) => rows[j] ?? `c${j}`);
    }
  }

  const values: number[][] = [];
  const rowSpans: SourceSpan[] = [];
  const denseCells: MatrixCellLocation[] = [];
  const edgeIds: string[][][] = rows.map(() => cols.map(() => []));

  if (dataRecords.length === 0) {
    for (let i = 0; i < rows.length; i++) {
      values.push(new Array<number>(cols.length).fill(0));
    }
    return { rows, cols, values, rowSpans, denseCells, edgeIds };
  }

  const colIndexMap =
    headerCols &&
    headerCols.length === cols.length &&
    headerCols.every((c) => cols.includes(c))
      ? headerCols.map((c) => cols.indexOf(c))
      : null;

  const rowIdxByName = new Map(rows.map((id, i) => [id, i]));
  const parsedRows: Array<{
    ri: number;
    rowLabel?: string;
    nums: number[];
    span: SourceSpan;
    rec: DenseRowRecord;
    valueCells: ParsedPipeCell[];
  }> = [];

  for (let i = 0; i < dataRecords.length; i++) {
    const rec = dataRecords[i];
    const rowLabel =
      hasRowLabelCol && rec.cells[0]
        ? unquoteIdentifier(rec.cells[0].trimmed).value
        : undefined;
    const valueCells = hasRowLabelCol ? rec.cells.slice(1) : rec.cells;
    const rawNums: number[] = [];

    for (let c = 0; c < valueCells.length; c++) {
      const cell = valueCells[c];
      if (cell.trimmed === '') {
        diagnostics.push(
          createDiagnostic(
            'E_MATRIX_DIMENSION',
            'error',
            rec.lineNumber,
            cell.innerStartCol,
            `Empty cell at column ${c + 1} in dense row`,
          ),
        );
        rawNums.push(0);
        continue;
      }
      const num = parseNumberLiteral(cell.trimmed);
      if (num === null) {
        diagnostics.push(
          createDiagnostic(
            SPEC_DIAGNOSTIC_CODES.E_SYNTAX,
            'error',
            rec.lineNumber,
            cell.valueStartCol,
            `Invalid numeric value "${cell.trimmed}" in dense row`,
          ),
        );
        rawNums.push(0);
        continue;
      }
      rawNums.push(num);
    }

    if (explicitRows && rowLabel !== undefined && !rowIdxByName.has(rowLabel)) {
      diagnostics.push(
        createDiagnostic(
          'E_MATRIX_UNKNOWN_AXIS',
          'error',
          rec.lineNumber,
          rec.cells[0].valueStartCol,
          `Dense table row "${rowLabel}" is not a declared axis`,
        ),
      );
    }

    const targetRi =
      rowLabel !== undefined && rowIdxByName.has(rowLabel) ? rowIdxByName.get(rowLabel)! : i;
    const orderedNums =
      colIndexMap && rawNums.length === cols.length
        ? (() => {
            const arr = new Array<number>(cols.length).fill(0);
            for (let k = 0; k < rawNums.length; k++) arr[colIndexMap[k]] = rawNums[k];
            return arr;
          })()
        : rawNums;

    const rSpan = makeSpan(
      bodyStartOffset + rec.startOffset + rec.indent.length,
      rec.lineNumber,
      rec.indent.length + 1,
      bodyStartOffset + rec.endOffset,
      rec.lineNumber,
      rec.endOffset - rec.startOffset + 1,
    );

    parsedRows.push({
      ri: targetRi,
      rowLabel,
      nums: orderedNums,
      span: rSpan,
      rec,
      valueCells,
    });

    const stmt = statements[rec.stmtIndex];
    if (stmt && stmt.kind === 'denseRow') {
      stmt.rowLabel = rowLabel;
      stmt.values = orderedNums;
    }
  }

  const rowLabelsAllMatchSet =
    dataRecords.length === rows.length &&
    parsedRows.every(
      (p) =>
        p.ri >= 0 &&
        p.ri < rows.length &&
        (p.rowLabel === undefined || rowIdxByName.has(p.rowLabel)),
    ) &&
    new Set(parsedRows.map((p) => p.ri)).size === rows.length;

  if (rowLabelsAllMatchSet) {
    for (let i = 0; i < rows.length; i++) {
      values.push([]);
      rowSpans.push(irSpan ?? makeSpan(0, 1, 1, 0, 1, 1));
    }
    for (const pr of parsedRows) {
      values[pr.ri] = pr.nums;
      rowSpans[pr.ri] = pr.span;
      recordDenseCellsForRow(
        pr.ri,
        rows[pr.ri],
        pr.rec,
        pr.valueCells,
        cols,
        colIndexMap,
        bodyStartOffset,
        denseCells,
        edgeIds,
        nextEdgeId,
      );
    }
  } else {
    for (let i = 0; i < parsedRows.length; i++) {
      const pr = parsedRows[i];
      values.push(pr.nums);
      rowSpans.push(pr.span);
      const rowId = pr.rowLabel ?? rows[i] ?? `r${i}`;
      recordDenseCellsForRow(
        i,
        rowId,
        pr.rec,
        pr.valueCells,
        cols,
        colIndexMap,
        bodyStartOffset,
        denseCells,
        edgeIds,
        nextEdgeId,
      );
    }
  }

  return { rows, cols, values, rowSpans, denseCells, edgeIds };
}
