import type { Diagnostic, SourcePos, SourceSpan } from '@mallard/spec';
import type {
  MatrixFeedbackCell,
  MatrixIR,
  MatrixKind,
  MatrixSparseEntry,
  ReorderKind,
} from '@mallard/core';
import type { DecodedFence } from '@mallard/envelope';
import type { LinkageCell, LinkageEvent, SourcePatch } from '@mallard/canvas-contract';

export type MatrixReprMode = 'sparse' | 'dense' | 'empty';

export interface MatrixSparseEntryExt extends MatrixSparseEntry {
  id?: string;
  attrs?: Record<string, unknown>;
  rawAttrs?: string;
  feedback?: boolean;
  quotedRow?: boolean;
  quotedCol?: boolean;
  labelQuote?: '"' | '`';
  rawWeight?: string;
  inlineComment?: string;
  commentSpace?: string;
}

export interface MatrixCellLocation {
  rowId: string;
  colId: string;
  rowIndex: number;
  colIndex: number;
  value: number;
  edgeId?: string;
  span: SourceSpan;
  lineNumber: number;
  innerStartOffset: number;
  innerEndOffset: number;
}

export type MatrixStatement =
  | { kind: 'blank'; raw: string }
  | { kind: 'comment'; raw: string }
  | { kind: 'directive'; raw: string }
  | {
      kind: 'header';
      raw: string;
      keyword: string;
      headerKind?: string;
      commentSpace?: string;
      inlineComment?: string;
    }
  | {
      kind: 'accTitle';
      raw: string;
      value: string;
    }
  | {
      kind: 'accDescr';
      raw: string;
      value: string;
      multiline: boolean;
    }
  | {
      kind: 'prop';
      key: string;
      raw: string;
      rawLines?: string[];
    }
  | {
      kind: 'sparseHeader';
      raw: string;
      indent: string;
      lineNumber: number;
      inlineEntry?: MatrixSparseEntryExt;
    }
  | {
      kind: 'sparseEntry';
      raw: string;
      indent: string;
      entry: MatrixSparseEntryExt;
      lineNumber: number;
    }
  | {
      kind: 'denseHeader';
      raw: string;
      indent: string;
    }
  | {
      kind: 'denseTableHeader';
      raw: string;
      cols: string[];
      lineNumber: number;
    }
  | {
      kind: 'denseSeparator';
      raw: string;
      lineNumber: number;
    }
  | {
      kind: 'denseRow';
      raw: string;
      indent: string;
      rowLabel?: string;
      values: number[];
      lineNumber: number;
      cells: Array<{
        colIndex: number;
        rawInner: string;
        innerStartCol: number;
        innerEndCol: number;
        valueStartCol: number;
        valueEndCol: number;
      }>;
    }
  | {
      kind: 'unknown';
      raw: string;
    };

export interface MatrixIRSnapshot {
  kind: MatrixKind;
  rows: string[];
  cols: string[];
  values: number[][];
  rowStochastic?: boolean;
  symmetric?: boolean;
  order?: ReorderKind;
}

export interface MatrixFormatMeta {
  mode: MatrixReprMode;
  axisStyle: 'axes' | 'rows-cols' | 'implicit';
  trailingNewline: boolean;
  eol: '\n' | '\r\n';
  bodyLineOffset: number;
  bodyStartOffset: number;
  headerKind?: string;
  indentUnit: string;
  sparseIndent?: string;
  denseIndent?: string;
  hasSparseHeader: boolean;
  hasDenseHeader: boolean;
  snapshot: MatrixIRSnapshot;
}

export interface MatrixDialectIR extends MatrixIR {
  order?: ReorderKind;
  manualOrder?: string[];
  computedOrder?: string[];
  feedback?: MatrixFeedbackCell[];
  directed?: boolean;
  accTitle?: string;
  accDescr?: string;
  envelope?: DecodedFence;
  sparse?: MatrixSparseEntryExt[];
  denseCells?: MatrixCellLocation[];
  statements?: MatrixStatement[];
  repr?: MatrixFormatMeta;
}

export interface MatrixParseResult {
  ir: MatrixDialectIR;
  diagnostics: Diagnostic[];
}

export interface MatrixLinkageResult {
  cells: LinkageCell[];
  editCell(rowId: string, colId: string, weight: number, label?: string): SourcePatch;
  select(rowId: string, colId: string): LinkageEvent[];
  cellOfEdge(edgeId: string): { rowId: string; colId: string } | null;
}

export type { Diagnostic, LinkageCell, LinkageEvent, SourcePatch, SourcePos, SourceSpan };
