import { lex, createDiagnostic, SPEC_DIAGNOSTIC_CODES } from '@mallard/spec';
import type { Diagnostic, SourceSpan } from '@mallard/spec';
import { reorder as coreReorder, validate as coreValidate } from '@mallard/core';
import type { MatrixKind, ReorderKind } from '@mallard/core';
import { decodeFence } from '@mallard/envelope';
import { finalizeDenseTable, pushDenseRowStatement } from './dense_parse.ts';
import type { DenseRowRecord } from './dense_parse.ts';
import {
  applySparseEntries,
  findAsymmetricSparseEntry,
  parseSparseEntryCode,
} from './sparse_parse.ts';
import type { BodyLineSpanInfo } from './sparse_parse.ts';
import {
  looksLikeSparseLine,
  makeSpan,
  MATRIX_KEYWORD_KIND,
  MATRIX_KIND_ALIASES,
  ORDER_KIND_ALIASES,
  parseAxisListText,
  splitInlineComment,
} from './syntax.ts';
import type {
  MatrixDialectIR,
  MatrixParseResult,
  MatrixReprMode,
  MatrixSparseEntryExt,
  MatrixStatement,
} from './types.ts';

function splitBodyLines(body: string): { lines: BodyLineSpanInfo[]; trailingNewline: boolean } {
  const trailingNewline = body.endsWith('\n');
  if (body === '') return { lines: [], trailingNewline: false };
  const rawParts = body.split('\n');
  if (trailingNewline) rawParts.pop();

  const lines: BodyLineSpanInfo[] = [];
  let offset = 0;
  for (let i = 0; i < rawParts.length; i++) {
    const clean = rawParts[i].endsWith('\r') ? rawParts[i].slice(0, -1) : rawParts[i];
    lines.push({
      lineNumber: i + 1,
      raw: clean,
      startOffset: offset,
      endOffset: offset + clean.length,
    });
    offset += rawParts[i].length + 1;
  }
  return { lines, trailingNewline };
}

function indentWidthOf(indent: string): number {
  let w = 0;
  for (let i = 0; i < indent.length; i++) w += indent[i] === '\t' ? 4 : 1;
  return w;
}

const KNOWN_DIRECTIVES = new Set([
  'kind', 'type', 'order', 'reorder', 'ordering',
  'axes', 'axis', 'nodes', 'labels',
  'rows', 'rowaxes', 'rowlabels',
  'cols', 'columns', 'colaxes', 'collabels',
  'rowstochastic', 'row_stochastic', 'stochastic',
  'symmetric', 'directed', 'sparse', 'dense',
  'acctitle', 'accdescr',
]);

function isDirectiveHead(trimmedCode: string): boolean {
  const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*:/.exec(trimmedCode);
  return Boolean(m && KNOWN_DIRECTIVES.has(m[1].toLowerCase()));
}

function matchDirectiveLine(code: string): { key: string; value: string; valueColOffset: number } | null {
  const trimmedStart = code.trimStart();
  const lead = code.length - trimmedStart.length;
  const m = /^([A-Za-z_][A-Za-z0-9_]*)\s*:(.*)$/.exec(trimmedStart);
  if (!m) return null;
  const colonIdx = trimmedStart.indexOf(':');
  const afterColon = m[2];
  const afterLead = afterColon.length - afterColon.trimStart().length;
  return {
    key: m[1],
    value: afterColon.trim(),
    valueColOffset: lead + colonIdx + 1 + afterLead,
  };
}

function parseBoolDirective(
  key: string,
  value: string,
  absLine: number,
  colOffset: number,
  diagnostics: Diagnostic[],
): boolean | undefined {
  if (value === 'true') return true;
  if (value === 'false') return false;
  diagnostics.push(
    createDiagnostic(
      SPEC_DIAGNOSTIC_CODES.E_SYNTAX,
      'error',
      absLine,
      colOffset + 1,
      `Expected boolean for ${key}, got "${value}"`,
    ),
  );
  return undefined;
}

function dedupDiagnostics(diags: readonly Diagnostic[]): Diagnostic[] {
  const seen = new Set<string>();
  const out: Diagnostic[] = [];
  for (const d of diags) {
    const key = `${d.code}:${d.line}:${d.column}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(d);
    }
  }
  return out;
}

/**
 * Parse Mallard `matrix` source (sparse or dense, with optional YAML frontmatter,
 * comments, directives, and reordering hints) into a `@mallard/core`-compatible `MatrixIR`.
 */
export function parseMatrix(source: string): MatrixParseResult {
  const envelope = decodeFence(source);
  const body = envelope.body;
  const bodyStartOffset = Math.max(0, source.length - body.length);
  let bodyLineOffset = 0;
  for (let i = 0; i < bodyStartOffset; i++) {
    if (source[i] === '\n') bodyLineOffset += 1;
  }
  const eol: '\n' | '\r\n' =
    body.includes('\r\n') || source.slice(0, bodyStartOffset).includes('\r\n') ? '\r\n' : '\n';

  const lexResult = lex(body);
  const diagnostics: Diagnostic[] = [
    ...envelope.diagnostics,
    ...lexResult.diagnostics.map((d) =>
      d.line > 0 ? { ...d, line: d.line + bodyLineOffset } : d,
    ),
  ];

  const { lines, trailingNewline } = splitBodyLines(body);
  const statements: MatrixStatement[] = [];
  const sparseEntries: MatrixSparseEntryExt[] = [];
  const denseRecords: DenseRowRecord[] = [];

  let headerSeen = false;
  let keyword = 'matrix';
  let kind: MatrixKind = 'adjacency';
  let headerKind: string | undefined;
  let irSpan: SourceSpan | undefined;
  let order: ReorderKind | undefined;
  let manualOrder: string[] | undefined;
  let rowStochastic: boolean | undefined;
  let symmetric: boolean | undefined;
  let directed: boolean | undefined;
  let accTitle: string | undefined = envelope.accTitle ?? undefined;
  let accDescr: string | undefined = envelope.accDescr ?? undefined;

  let declaredAxes: string[] | undefined;
  let declaredRows: string[] | undefined;
  let declaredCols: string[] | undefined;
  let colsSpan: SourceSpan | undefined;

  let section: 'none' | 'sparse' | 'dense' = 'none';
  let sectionIndent = 0;
  let hasSparseHeader = false;
  let hasDenseHeader = false;
  let sparseIndent: string | undefined;
  let denseIndent: string | undefined;
  let indentUnit = '  ';

  const lineSpan = (line: BodyLineSpanInfo, colOffset = 0): SourceSpan => {
    const absLine = line.lineNumber + bodyLineOffset;
    return makeSpan(
      bodyStartOffset + line.startOffset + colOffset,
      absLine,
      colOffset + 1,
      bodyStartOffset + line.endOffset,
      absLine,
      line.raw.length + 1,
    );
  };

  for (let idx = 0; idx < lines.length; idx++) {
    const line = lines[idx];
    const absLine = line.lineNumber + bodyLineOffset;
    const raw = line.raw;
    const trimmed = raw.trim();

    if (trimmed === '') {
      statements.push({ kind: 'blank', raw });
      continue;
    }

    if (trimmed.startsWith('%%{')) {
      let fullRaw = raw;
      while (!fullRaw.includes('}%%') && idx + 1 < lines.length) {
        idx += 1;
        fullRaw += eol + lines[idx].raw;
      }
      statements.push({ kind: 'directive', raw: fullRaw });
      continue;
    }

    if (trimmed.startsWith('%%')) {
      statements.push({ kind: 'comment', raw });
      continue;
    }

    const indentMatch = /^([ \t]*)/.exec(raw);
    const indent = indentMatch ? indentMatch[1] : '';
    const indentWidth = indentWidthOf(indent);
    const { code, commentSpace, comment } = splitInlineComment(raw);
    const trimmedCode = code.trim();

    if (!headerSeen) {
      headerSeen = true;
      const parts = trimmedCode.split(/\s+/);
      const kw = parts[0];
      const kwCol = indent.length + 1;
      irSpan = makeSpan(
        bodyStartOffset + line.startOffset + indent.length,
        absLine,
        kwCol,
        bodyStartOffset + line.startOffset + indent.length + kw.length,
        absLine,
        kwCol + kw.length,
      );

      if (!Object.hasOwn(MATRIX_KEYWORD_KIND, kw)) {
        diagnostics.push(
          createDiagnostic(
            SPEC_DIAGNOSTIC_CODES.E_SYNTAX,
            'error',
            absLine,
            kwCol,
            `Expected matrix keyword, got "${kw}"`,
          ),
        );
        statements.push({ kind: 'unknown', raw });
        continue;
      }

      keyword = kw;
      kind = MATRIX_KEYWORD_KIND[kw];

      if (parts.length >= 2) {
        const rawKindTok = parts[1];
        const mapped = MATRIX_KIND_ALIASES[rawKindTok.toLowerCase()];
        if (mapped) {
          kind = mapped;
          headerKind = rawKindTok;
        } else {
          const tokOffset = code.indexOf(rawKindTok, indent.length + kw.length);
          diagnostics.push(
            createDiagnostic(
              SPEC_DIAGNOSTIC_CODES.E_SYNTAX,
              'error',
              absLine,
              (tokOffset >= 0 ? tokOffset : indent.length) + 1,
              `Unknown matrix kind "${rawKindTok}"`,
            ),
          );
        }
      }

      statements.push({
        kind: 'header',
        raw,
        keyword,
        ...(headerKind !== undefined ? { headerKind } : {}),
        ...(commentSpace ? { commentSpace } : {}),
        ...(comment ? { inlineComment: comment } : {}),
      });
      continue;
    }

    if (indent.length > 0 && indentUnit === '  ' && indent.length <= 4) {
      indentUnit = indent;
    }

    if (section === 'sparse' && !looksLikeSparseLine(trimmedCode)) {
      if (indentWidth > sectionIndent && !isDirectiveHead(trimmedCode)) {
        diagnostics.push(
          createDiagnostic(
            SPEC_DIAGNOSTIC_CODES.E_SYNTAX,
            'error',
            absLine,
            indent.length + 1,
            `Invalid sparse matrix entry "${trimmedCode}"`,
          ),
        );
        statements.push({ kind: 'unknown', raw });
        continue;
      }
      section = 'none';
    }

    if (section === 'dense' && !trimmedCode.startsWith('|')) {
      if (indentWidth > sectionIndent && !isDirectiveHead(trimmedCode)) {
        diagnostics.push(
          createDiagnostic(
            SPEC_DIAGNOSTIC_CODES.E_SYNTAX,
            'error',
            absLine,
            indent.length + 1,
            `Invalid dense table row "${trimmedCode}"`,
          ),
        );
        statements.push({ kind: 'unknown', raw });
        continue;
      }
      section = 'none';
    }

    if (looksLikeSparseLine(trimmedCode)) {
      if (!sparseIndent) sparseIndent = indent;
      const entry = parseSparseEntryCode(
        code,
        line,
        bodyStartOffset,
        bodyLineOffset,
        commentSpace,
        comment,
        diagnostics,
      );
      if (entry) {
        sparseEntries.push(entry);
        statements.push({ kind: 'sparseEntry', raw, indent, entry, lineNumber: absLine });
      } else {
        statements.push({ kind: 'unknown', raw });
      }
      continue;
    }

    if (trimmedCode.startsWith('|')) {
      if (!denseIndent) denseIndent = indent;
      if (pushDenseRowStatement(code, raw, line, absLine, statements, denseRecords)) {
        continue;
      }
    }

    if (trimmedCode.startsWith('accDescr') && trimmedCode.slice(8).trim().startsWith('{')) {
      const collected = [raw];
      let inner = trimmedCode.slice(trimmedCode.indexOf('{') + 1);
      while (!inner.includes('}') && idx + 1 < lines.length) {
        idx += 1;
        collected.push(lines[idx].raw);
        inner += '\n' + lines[idx].raw;
      }
      const closeIdx = inner.lastIndexOf('}');
      accDescr = (closeIdx >= 0 ? inner.slice(0, closeIdx) : inner)
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .join('\n');
      statements.push({ kind: 'accDescr', raw: collected.join(eol), value: accDescr, multiline: true });
      continue;
    }

    const dir = matchDirectiveLine(code);
    if (!dir) {
      diagnostics.push(
        createDiagnostic(
          SPEC_DIAGNOSTIC_CODES.E_SYNTAX,
          'error',
          absLine,
          indent.length + 1,
          `Unrecognized matrix statement "${trimmedCode}"`,
        ),
      );
      statements.push({ kind: 'unknown', raw });
      continue;
    }

    const keyLower = dir.key.toLowerCase();
    if (keyLower === 'acctitle') {
      accTitle = dir.value;
      statements.push({ kind: 'accTitle', raw, value: dir.value });
      continue;
    }
    if (keyLower === 'accdescr') {
      accDescr = dir.value;
      statements.push({ kind: 'accDescr', raw, value: dir.value, multiline: false });
      continue;
    }

    if (keyLower === 'sparse') {
      hasSparseHeader = true;
      section = 'sparse';
      sectionIndent = indentWidth;
      let inlineEntry: MatrixSparseEntryExt | undefined;
      if (dir.value !== '') {
        const inlineStart = code.indexOf(dir.value, dir.valueColOffset);
        const syntheticCode = ' '.repeat(Math.max(0, inlineStart)) + dir.value;
        const entry = parseSparseEntryCode(
          syntheticCode,
          line,
          bodyStartOffset,
          bodyLineOffset,
          commentSpace,
          comment,
          diagnostics,
        );
        if (entry) {
          sparseEntries.push(entry);
          inlineEntry = entry;
        }
      }
      statements.push({
        kind: 'sparseHeader',
        raw,
        indent,
        lineNumber: absLine,
        ...(inlineEntry ? { inlineEntry } : {}),
      });
      continue;
    }

    if (keyLower === 'dense') {
      hasDenseHeader = true;
      section = 'dense';
      sectionIndent = indentWidth;
      statements.push({ kind: 'denseHeader', raw, indent });
      continue;
    }

    if (keyLower === 'kind' || keyLower === 'type') {
      const mapped = MATRIX_KIND_ALIASES[dir.value.toLowerCase()];
      if (mapped) {
        kind = mapped;
      } else {
        diagnostics.push(
          createDiagnostic(
            SPEC_DIAGNOSTIC_CODES.E_SYNTAX,
            'error',
            absLine,
            dir.valueColOffset + 1,
            `Unknown matrix kind "${dir.value}"`,
          ),
        );
      }
      statements.push({ kind: 'prop', key: dir.key, raw });
      continue;
    }

    if (keyLower === 'order' || keyLower === 'reorder' || keyLower === 'ordering') {
      const bracketIdx = dir.value.indexOf('[');
      const orderTok = (bracketIdx >= 0 ? dir.value.slice(0, bracketIdx) : dir.value).trim();
      const mapped = ORDER_KIND_ALIASES[orderTok.toLowerCase()];
      if (mapped) {
        order = mapped;
        if (mapped === 'manual' && bracketIdx >= 0) {
          manualOrder = parseAxisListText(dir.value.slice(bracketIdx)).items;
        }
      } else {
        diagnostics.push(
          createDiagnostic(
            SPEC_DIAGNOSTIC_CODES.E_SYNTAX,
            'error',
            absLine,
            dir.valueColOffset + 1,
            `Unknown matrix order "${dir.value}"`,
          ),
        );
      }
      statements.push({ kind: 'prop', key: dir.key, raw });
      continue;
    }

    if (keyLower === 'rowstochastic' || keyLower === 'row_stochastic' || keyLower === 'stochastic') {
      const b = parseBoolDirective(dir.key, dir.value, absLine, dir.valueColOffset, diagnostics);
      if (b !== undefined) rowStochastic = b;
      statements.push({ kind: 'prop', key: dir.key, raw });
      continue;
    }

    if (keyLower === 'symmetric') {
      const b = parseBoolDirective(dir.key, dir.value, absLine, dir.valueColOffset, diagnostics);
      if (b !== undefined) symmetric = b;
      statements.push({ kind: 'prop', key: dir.key, raw });
      continue;
    }

    if (keyLower === 'directed') {
      const b = parseBoolDirective(dir.key, dir.value, absLine, dir.valueColOffset, diagnostics);
      if (b !== undefined) directed = b;
      statements.push({ kind: 'prop', key: dir.key, raw });
      continue;
    }

    if (
      keyLower === 'axes' || keyLower === 'axis' || keyLower === 'nodes' || keyLower === 'labels' ||
      keyLower === 'rows' || keyLower === 'rowaxes' || keyLower === 'rowlabels' ||
      keyLower === 'cols' || keyLower === 'columns' || keyLower === 'colaxes' || keyLower === 'collabels'
    ) {
      let listText = dir.value;
      const rawLines = [raw];
      if (listText.startsWith('[') && !listText.includes(']')) {
        while (idx + 1 < lines.length) {
          const peekRaw = lines[idx + 1].raw;
          const peekCode = splitInlineComment(peekRaw).code.trim();
          if (
            isDirectiveHead(peekCode) ||
            looksLikeSparseLine(peekCode) ||
            peekCode.startsWith('|')
          ) {
            break;
          }
          idx += 1;
          rawLines.push(peekRaw);
          listText += ' ' + peekCode;
          if (peekCode.includes(']')) break;
        }
      }
      const parsedList = parseAxisListText(listText);
      if (keyLower === 'axes' || keyLower === 'axis' || keyLower === 'nodes' || keyLower === 'labels') {
        declaredAxes = parsedList.items;
      } else if (keyLower === 'rows' || keyLower === 'rowaxes' || keyLower === 'rowlabels') {
        declaredRows = parsedList.items;
      } else {
        declaredCols = parsedList.items;
        colsSpan = lineSpan(line, indent.length);
      }
      statements.push({
        kind: 'prop',
        key: dir.key,
        raw: rawLines.join(eol),
        ...(rawLines.length > 1 ? { rawLines } : {}),
      });
      continue;
    }

    diagnostics.push(
      createDiagnostic(
        SPEC_DIAGNOSTIC_CODES.E_SYNTAX,
        'error',
        absLine,
        indent.length + 1,
        `Unknown matrix directive "${dir.key}"`,
      ),
    );
    statements.push({ kind: 'unknown', raw });
  }

  if (!headerSeen) {
    diagnostics.push(
      createDiagnostic(
        SPEC_DIAGNOSTIC_CODES.E_SYNTAX,
        'error',
        Math.max(1, 1 + bodyLineOffset),
        1,
        'Missing matrix diagram keyword',
      ),
    );
  }

  let rows: string[] = [];
  let cols: string[] = [];
  let explicitRows = false;
  let explicitCols = false;
  let axisStyle: 'axes' | 'rows-cols' | 'implicit' = 'implicit';

  if (declaredRows !== undefined || declaredCols !== undefined) {
    axisStyle = 'rows-cols';
    explicitRows = declaredRows !== undefined;
    explicitCols = declaredCols !== undefined;
    rows = declaredRows ? [...declaredRows] : declaredAxes ? [...declaredAxes] : [];
    cols = declaredCols ? [...declaredCols] : declaredAxes ? [...declaredAxes] : [];
    if (explicitRows && !explicitCols && denseRecords.length === 0) cols = [...rows];
    else if (!explicitRows && explicitCols && denseRecords.length === 0) rows = [...cols];
  } else if (declaredAxes !== undefined) {
    axisStyle = 'axes';
    explicitRows = true;
    explicitCols = true;
    rows = [...declaredAxes];
    cols = [...declaredAxes];
  }

  let edgeSeq = 0;
  const nextEdgeId = (): string => `e${++edgeSeq}`;

  const denseRes = finalizeDenseTable({
    denseRecords,
    statements,
    lines,
    bodyStartOffset,
    bodyLineOffset,
    explicitRows,
    explicitCols,
    rows,
    cols,
    irSpan,
    diagnostics,
    nextEdgeId,
  });

  rows = denseRes.rows;
  cols = denseRes.cols;
  const values = denseRes.values;
  const rowSpans = denseRes.rowSpans;
  const denseCells = denseRes.denseCells;
  let edgeIds = denseRes.edgeIds;

  if (!explicitRows && denseRecords.length === 0 && sparseEntries.length > 0) {
    const seen = new Set<string>();
    for (const e of sparseEntries) {
      if (!seen.has(e.row)) {
        seen.add(e.row);
        rows.push(e.row);
      }
      if (!seen.has(e.col)) {
        seen.add(e.col);
        rows.push(e.col);
      }
    }
    if (!explicitCols) cols = [...rows];
    while (values.length < rows.length) values.push(new Array<number>(cols.length).fill(0));
    edgeIds = rows.map(() => cols.map(() => []));
  }

  if (sparseEntries.length > 0) {
    applySparseEntries(sparseEntries, rows, cols, values, edgeIds, rowSpans, nextEdgeId);
  }

  const mode: MatrixReprMode =
    denseRecords.length > 0 ? 'dense' : sparseEntries.length > 0 || hasSparseHeader ? 'sparse' : 'empty';

  const effectiveSpan =
    colsSpan && kind !== 'incidence' && rows.length !== cols.length
      ? colsSpan
      : (irSpan ?? makeSpan(0, Math.max(1, 1 + bodyLineOffset), 1, 0, Math.max(1, 1 + bodyLineOffset), 1));

  const ir: MatrixDialectIR = {
    type: 'matrix',
    keyword,
    kind,
    rows,
    cols,
    values,
    edgeIds,
    ...(rowStochastic !== undefined ? { rowStochastic } : {}),
    ...(symmetric !== undefined ? { symmetric } : {}),
    ...(directed !== undefined ? { directed } : {}),
    ...(order !== undefined ? { order } : {}),
    ...(manualOrder !== undefined ? { manualOrder } : {}),
    ...(accTitle !== undefined ? { accTitle } : {}),
    ...(accDescr !== undefined ? { accDescr } : {}),
    ...(sparseEntries.length > 0 ? { sparse: sparseEntries } : {}),
    ...(denseCells.length > 0 ? { denseCells } : {}),
    ...(rowSpans.length > 0 ? { rowSpans } : {}),
    span: effectiveSpan,
    envelope,
    statements,
    repr: {
      mode,
      axisStyle,
      trailingNewline,
      eol,
      bodyLineOffset,
      bodyStartOffset,
      ...(headerKind !== undefined ? { headerKind } : {}),
      indentUnit,
      ...(sparseIndent !== undefined ? { sparseIndent } : {}),
      ...(denseIndent !== undefined ? { denseIndent } : {}),
      hasSparseHeader,
      hasDenseHeader,
      snapshot: {
        kind,
        rows: [...rows],
        cols: [...cols],
        values: values.map((r) => [...r]),
        ...(rowStochastic !== undefined ? { rowStochastic } : {}),
        ...(symmetric !== undefined ? { symmetric } : {}),
        ...(order !== undefined ? { order } : {}),
      },
    },
  };

  if (headerSeen) {
    for (const cd of coreValidate(ir)) {
      if (cd.code === 'E_MATRIX_NOT_SYMMETRIC' && sparseEntries.length > 0) {
        const asymEntry = findAsymmetricSparseEntry(rows, cols, values, sparseEntries);
        if (asymEntry?.span) {
          diagnostics.push({
            ...cd,
            line: asymEntry.span.start.line,
            column: asymEntry.span.start.column,
          });
          continue;
        }
      }
      diagnostics.push(cd);
    }

    const canReorder =
      rows.length > 0 &&
      rows.length === cols.length &&
      values.length === rows.length &&
      values.every((r) => r.length === cols.length);
    if (canReorder && (order !== undefined || kind === 'dsm')) {
      const reorderKind: ReorderKind = order ?? 'topological';
      const canvasOrder = envelope.mallard?.canvas?.matrixOrder;
      const reordered = coreReorder(
        ir,
        reorderKind,
        reorderKind === 'manual' ? { order: manualOrder ?? canvasOrder } : undefined,
      );
      ir.computedOrder = reordered.order;
      ir.feedback = reordered.feedback;

      if (kind === 'dsm' && sparseEntries.length > 0) {
        const fbSet = new Set(reordered.feedback.map((f) => `${f.row}\0${f.col}`));
        for (const e of sparseEntries) {
          if (fbSet.has(`${e.row}\0${e.col}`) || e.attrs?.flag === 'cycle_violation') {
            e.feedback = true;
          }
        }
      }
    }
  }

  return { ir, diagnostics: dedupDiagnostics(diagnostics) };
}
