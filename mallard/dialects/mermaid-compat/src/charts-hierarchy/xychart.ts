import {
  buildBaseIr,
  consumeLeadingNonHeader,
  makeError,
  parseStrictNumber,
  preprocessChartsSource,
  serializeSharedStmt,
  serializeWithEnvelope,
  splitCommaArgs,
  stripMatchingQuotes,
  stripTrailingComment,
  tryConsumeSharedLine,
  withComment,
} from './shared.ts';
import type { PreprocessedCharts } from './shared.ts';
import type { ChartsHierarchyParseResult, XYAxisIR, XYChartIR, XYSeriesIR } from './types.ts';

const XY_HDR_RE = /^(xychart(?:-beta)?)(?:\s+(horizontal|vertical))?$/;

function extractLeadingTitle(raw: string): { title?: string; rawTitle?: string; rest: string } {
  const s = raw.trim();
  if (!s) return { rest: '' };
  if (s.startsWith('"') || s.startsWith("'")) {
    const q = s[0];
    for (let i = 1; i < s.length; i++) {
      if (s[i] === '\\') {
        i++;
        continue;
      }
      if (s[i] === q) {
        const rawTitle = s.slice(0, i + 1);
        return { title: rawTitle.slice(1, -1), rawTitle, rest: s.slice(i + 1).trim() };
      }
    }
    return { rest: s };
  }
  const m = /^([^\s[\]]+)(?:\s+(.*))?$/.exec(s);
  if (!m) return { rest: s };
  const first = m[1];
  const tail = (m[2] ?? '').trim();
  if (!tail || tail.startsWith('[') || /^[^\s]+\s*-->/.test(tail)) {
    return { title: first, rawTitle: first, rest: tail };
  }
  return { rest: s };
}

function parseFlatArray(raw: string): string[] | null {
  const s = raw.trim();
  if (!s.startsWith('[') || !s.endsWith(']')) return null;
  const inner = s.slice(1, -1);
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '[' || ch === ']') {
      return null;
    }
  }
  if (quote) return null;
  return splitCommaArgs(inner);
}

function parseAxisStmt(which: 'x-axis' | 'y-axis', rawArgs: string): { axis?: XYAxisIR; error?: string } {
  const { title, rawTitle, rest } = extractLeadingTitle(rawArgs);
  if (!rest) {
    if (!rawTitle) return { error: `Empty ${which} declaration` };
    return { axis: { kind: 'title', title, rawTitle } };
  }
  if (rest.startsWith('[')) {
    if (which === 'y-axis') return { error: 'y-axis does not support categorical bracket list' };
    const items = parseFlatArray(rest);
    if (!items || items.length === 0) return { error: `Malformed category array in ${which}` };
    return {
      axis: {
        kind: 'band',
        ...(title !== undefined ? { title, rawTitle } : {}),
        categories: items.map((it) => stripMatchingQuotes(it).value),
        rawCategories: rest.trim(),
      },
    };
  }
  const rangeM = /^([^\s]+)\s*-->\s*([^\s]+)$/.exec(rest);
  if (!rangeM) return { error: `Invalid ${which} range or syntax '${rest}'` };
  const min = parseStrictNumber(rangeM[1]);
  const max = parseStrictNumber(rangeM[2]);
  if (min === null || max === null) return { error: `Invalid numeric bounds in ${which} range '${rest}'` };
  return {
    axis: {
      kind: 'linear',
      ...(title !== undefined ? { title, rawTitle } : {}),
      min,
      max,
      rawMin: rangeM[1],
      rawMax: rangeM[2],
    },
  };
}

/** Parse Mermaid `xychart` / `xychart-beta` diagram into structured `XYChartIR`. */
export function parseXYChart(
  source: string,
  preInput?: PreprocessedCharts,
): ChartsHierarchyParseResult<XYChartIR> {
  const pre = preInput ?? preprocessChartsSource(source);
  const diagnostics = [...pre.diagnostics];
  const ir: XYChartIR = {
    ...buildBaseIr('xychart', 'xychart', 'xychart', pre.envelope, pre.trailingNewline, false),
    orientation: 'vertical',
    series: [],
  };

  const headerIdx = consumeLeadingNonHeader(pre.lines, ir.statements);
  if (headerIdx === -1) {
    diagnostics.push(makeError(1, 1, 'Missing xychart header', pre.bodyLineOffset));
    return { ir, diagnostics };
  }

  const hdr = pre.lines[headerIdx];
  const { code: hdrCode, comment: hdrComment } = stripTrailingComment(hdr.trimmed);
  const hm = XY_HDR_RE.exec(hdrCode);
  if (!hm) {
    diagnostics.push(makeError(hdr.line, hdr.col, `Invalid xychart header '${hdrCode}'`, pre.bodyLineOffset));
    return { ir, diagnostics };
  }
  ir.keyword = hm[1];
  if (hm[2] === 'horizontal') ir.orientation = 'horizontal';
  ir.headerLine = hdrComment ? `${hdr.indent}${hdrCode} ${hdrComment}` : `${hdr.indent}${hdrCode}`;

  for (let i = headerIdx + 1; i < pre.lines.length; i++) {
    const nextIdx = tryConsumeSharedLine(pre.lines, i, pre.bodyLineOffset, ir, diagnostics, ir.statements, {
      allowTitle: true,
      allowAcc: true,
      titleRequiresQuotes: true,
    });
    if (nextIdx !== -1) {
      i = nextIdx - 1;
      continue;
    }

    const cur = pre.lines[i];
    const { code, comment } = stripTrailingComment(cur.trimmed);
    const err = (msg: string): void => {
      diagnostics.push(makeError(cur.line, cur.col, msg, pre.bodyLineOffset));
    };

    const axisM = /^(x-axis|y-axis)(?:\s+(.*)|())$/.exec(code);
    if (axisM) {
      const parsed = parseAxisStmt(axisM[1] as 'x-axis' | 'y-axis', axisM[2] ?? '');
      if (parsed.error || !parsed.axis) {
        err(parsed.error ?? 'Invalid axis');
        continue;
      }
      if (axisM[1] === 'x-axis') ir.xAxis = parsed.axis;
      else ir.yAxis = parsed.axis;
      ir.statements.push({
        kind: 'xyAxis',
        indent: cur.indent,
        inlineComment: comment,
        data: { which: axisM[1], rawArgs: axisM[2] ?? '' },
      });
      continue;
    }

    const serM = /^(bar|line)(?:\s+("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'))?\s*(\[.*\])$/.exec(code);
    if (serM) {
      const rawItems = parseFlatArray(serM[3]);
      if (!rawItems) {
        err(`Malformed ${serM[1]} data array`);
        continue;
      }
      const values: number[] = [];
      let bad = false;
      for (const item of rawItems) {
        const n = parseStrictNumber(item);
        if (n === null) {
          err(`Non-numeric value '${item}' in ${serM[1]} series`);
          bad = true;
          break;
        }
        values.push(n);
      }
      if (bad) continue;
      const series: XYSeriesIR = {
        kind: serM[1] as 'bar' | 'line',
        ...(serM[2] ? { title: stripMatchingQuotes(serM[2]).value, rawTitle: serM[2] } : {}),
        values,
        rawValues: rawItems,
      };
      const sIdx = ir.series.push(series) - 1;
      ir.statements.push({
        kind: 'xySeries',
        indent: cur.indent,
        inlineComment: comment,
        data: { index: sIdx, rawArray: serM[3] },
      });
      continue;
    }

    err(`Unrecognized xychart statement '${code}'`);
  }

  return { ir, diagnostics };
}

/** Serialize `XYChartIR` back to lossless, byte-idempotent Mermaid `xychart` source. */
export function serializeXYChart(ir: XYChartIR): string {
  const out: string[] = [];
  let headerEmitted = false;
  const emitHeader = (): void => {
    if (!headerEmitted) {
      out.push(ir.headerLine || ir.keyword || 'xychart');
      headerEmitted = true;
    }
  };

  for (const stmt of ir.statements) {
    if (stmt.kind === 'blank' || stmt.kind === 'comment' || stmt.kind === 'directive') {
      out.push(...(serializeSharedStmt(stmt) ?? []));
      continue;
    }
    emitHeader();
    const shared = serializeSharedStmt(stmt);
    if (shared) {
      out.push(...shared);
      continue;
    }
    const ind = stmt.indent ?? '';
    if (stmt.kind === 'xyAxis') {
      const which = String(stmt.data.which);
      const ax = which === 'x-axis' ? ir.xAxis : ir.yAxis;
      const parts: string[] = [];
      if (ax?.rawTitle) parts.push(ax.rawTitle);
      else if (ax?.title) parts.push(`"${ax.title}"`);
      if (ax?.kind === 'band') parts.push(ax.rawCategories ?? `[${(ax.categories ?? []).join(', ')}]`);
      else if (ax?.kind === 'linear') parts.push(`${ax.rawMin ?? ax.min} --> ${ax.rawMax ?? ax.max}`);
      out.push(withComment(`${ind}${which} ${parts.join(' ')}`, stmt.inlineComment));
    } else if (stmt.kind === 'xySeries') {
      const s = ir.series[Number(stmt.data.index)];
      if (!s) continue;
      const titleStr = s.rawTitle ? ` ${s.rawTitle}` : s.title ? ` "${s.title}"` : '';
      const arrStr = typeof stmt.data.rawArray === 'string' && s.rawValues.length === s.values.length
        ? stmt.data.rawArray
        : `[${s.values.join(', ')}]`;
      out.push(withComment(`${ind}${s.kind}${titleStr} ${arrStr}`, stmt.inlineComment));
    }
  }
  emitHeader();
  return serializeWithEnvelope(ir, out);
}
