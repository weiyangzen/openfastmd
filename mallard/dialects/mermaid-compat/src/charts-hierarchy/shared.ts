import { createDiagnostic, findKeywordLocation, SPEC_DIAGNOSTIC_CODES } from '@mallard/spec';
import type { Diagnostic, EdgeSpec, NodeSpec } from '@mallard/spec';
import type { TreeIR, TreeNode } from '@mallard/core';
import { decodeFence, encodeFence } from '@mallard/envelope';
import type { DecodedFence } from '@mallard/envelope';
import type { ChartsBaseIR, ChartsHierarchyId, ChartsStmt } from './types.ts';

export interface BodyLine {
  line: number;
  raw: string;
  trimmed: string;
  indent: string;
  col: number;
}

export interface PreprocessedCharts {
  envelope: DecodedFence;
  body: string;
  bodyLineOffset: number;
  lines: BodyLine[];
  diagnostics: Diagnostic[];
  trailingNewline: boolean;
  aliasDiagnostic?: Diagnostic;
}

export const CHARTS_FORWARD_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  radar: 'radar-beta',
  venn: 'venn-beta',
  treeView: 'treeView-beta',
  treeview: 'treeView-beta',
  fishbone: 'ishikawa',
  'fishbone-beta': 'ishikawa-beta',
});

export function makeError(
  line: number,
  column: number,
  message: string,
  lineOffset = 0,
  code: string = SPEC_DIAGNOSTIC_CODES.E_SYNTAX,
): Diagnostic {
  return createDiagnostic(code, 'error', Math.max(1, line + lineOffset), Math.max(1, column), message);
}

/**
 * Decode YAML frontmatter / init / accessibility envelope via `@mallard/envelope`
 * and split the body into 1-based physical lines with indent metadata.
 */
export function preprocessChartsSource(source: string): PreprocessedCharts {
  const envelope = decodeFence(source);
  const body = envelope.body;
  const prefix = source.slice(0, Math.max(0, source.length - body.length));
  let bodyLineOffset = 0;
  for (let i = 0; i < prefix.length; i++) {
    if (prefix[i] === '\n') bodyLineOffset++;
  }
  const rawLines = body.split('\n');
  if (rawLines.length > 0 && rawLines[rawLines.length - 1] === '' && body.endsWith('\n')) {
    rawLines.pop();
  }
  const lines: BodyLine[] = rawLines.map((raw, idx) => {
    const clean = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    const indentMatch = /^[ \t]*/.exec(clean);
    const indent = indentMatch ? indentMatch[0] : '';
    return {
      line: idx + 1,
      raw: clean,
      trimmed: clean.trim(),
      indent,
      col: indent.length + 1,
    };
  });
  const loc = findKeywordLocation(source);
  const diagnostics = [...envelope.diagnostics];
  let aliasDiagnostic: Diagnostic | undefined;
  if (loc && Object.hasOwn(CHARTS_FORWARD_ALIASES, loc.keyword)) {
    const upstream = CHARTS_FORWARD_ALIASES[loc.keyword];
    aliasDiagnostic = createDiagnostic(
      SPEC_DIAGNOSTIC_CODES.W_ALIAS_NOT_UPSTREAM,
      'warning',
      loc.line,
      loc.column,
      `Forward alias "${loc.keyword}" normalized to upstream keyword "${upstream}".`,
    );
    diagnostics.push(aliasDiagnostic);
  }
  return {
    envelope,
    body,
    bodyLineOffset,
    lines,
    diagnostics,
    trailingNewline: body.length === 0 ? source.endsWith('\n') : body.endsWith('\n'),
    aliasDiagnostic,
  };
}

export function consumeLeadingNonHeader(lines: readonly BodyLine[], outStmts: ChartsStmt[]): number {
  let i = 0;
  while (i < lines.length) {
    const t = lines[i].trimmed;
    if (!t) {
      outStmts.push({ kind: 'blank', data: {} });
      i++;
      continue;
    }
    if (t.startsWith('%%{')) {
      const chunk = [lines[i].raw];
      if (!t.includes('}%%')) {
        i++;
        while (i < lines.length) {
          chunk.push(lines[i].raw);
          if (lines[i].raw.includes('}%%')) break;
          i++;
        }
      }
      outStmts.push({ kind: 'directive', data: { text: chunk.join('\n') } });
      i++;
      continue;
    }
    if (t.startsWith('%%')) {
      outStmts.push({ kind: 'comment', data: { text: lines[i].raw } });
      i++;
      continue;
    }
    return i;
  }
  return -1;
}

export function stripTrailingComment(raw: string): { code: string; comment?: string } {
  let inSingle = false;
  let inDouble = false;
  for (let i = 0; i < raw.length - 1; i++) {
    const ch = raw[i];
    if (ch === '\\') {
      i++;
      continue;
    }
    if (ch === "'" && !inDouble) inSingle = !inSingle;
    else if (ch === '"' && !inSingle) inDouble = !inDouble;
    else if (!inSingle && !inDouble && ch === '%' && raw[i + 1] === '%') {
      return { code: raw.slice(0, i).replace(/[ \t]+$/, ''), comment: raw.slice(i) };
    }
  }
  return { code: raw };
}

export interface SharedLineOpts {
  allowTitle?: boolean;
  allowAcc?: boolean;
  titleRequiresQuotes?: boolean;
}

export function tryConsumeSharedLine(
  lines: readonly BodyLine[],
  idx: number,
  bodyLineOffset: number,
  ir: ChartsBaseIR,
  diagnostics: Diagnostic[],
  outStmts: ChartsStmt[],
  opts: SharedLineOpts = {},
): number {
  const cur = lines[idx];
  const t = cur.trimmed;
  if (!t) {
    outStmts.push({ kind: 'blank', data: {} });
    return idx + 1;
  }
  if (t.startsWith('%%{')) {
    const chunk = [cur.raw];
    let j = idx;
    if (!t.includes('}%%')) {
      j++;
      while (j < lines.length) {
        chunk.push(lines[j].raw);
        if (lines[j].raw.includes('}%%')) break;
        j++;
      }
    }
    outStmts.push({ kind: 'directive', data: { text: chunk.join('\n') } });
    return j + 1;
  }
  if (t.startsWith('%%')) {
    outStmts.push({ kind: 'comment', data: { text: cur.raw } });
    return idx + 1;
  }

  const { code, comment } = stripTrailingComment(t);
  if (opts.allowAcc !== false) {
    const accTitleMatch = /^accTitle\s*:\s*(.*)$/i.exec(code);
    if (accTitleMatch) {
      const value = accTitleMatch[1].trim();
      ir.accTitle = value;
      outStmts.push({ kind: 'accTitle', indent: cur.indent, inlineComment: comment, data: { value } });
      return idx + 1;
    }
    const accDescrLine = /^accDescr\s*:\s*(.*)$/i.exec(code);
    if (accDescrLine) {
      const value = accDescrLine[1].trim();
      ir.accDescr = value;
      ir.accDescrBlock = false;
      outStmts.push({ kind: 'accDescr', indent: cur.indent, inlineComment: comment, data: { value, multiline: false } });
      return idx + 1;
    }
    const accDescrOpen = /^accDescr\s*\{(.*)$/i.exec(t);
    if (accDescrOpen) {
      const rest = accDescrOpen[1];
      if (rest.includes('}')) {
        const val = rest.slice(0, rest.indexOf('}')).trim();
        ir.accDescr = val;
        ir.accDescrBlock = true;
        outStmts.push({ kind: 'accDescr', indent: cur.indent, data: { value: val, multiline: true, rawLines: [cur.raw] } });
        return idx + 1;
      }
      const rawLines = [cur.raw];
      const inner: string[] = [];
      if (rest.trim()) inner.push(rest.trim());
      let j = idx + 1;
      let closed = false;
      while (j < lines.length) {
        rawLines.push(lines[j].raw);
        const closePos = lines[j].raw.indexOf('}');
        if (closePos !== -1) {
          const before = lines[j].raw.slice(0, closePos).trim();
          if (before) inner.push(before);
          j++;
          closed = true;
          break;
        }
        if (lines[j].trimmed) inner.push(lines[j].trimmed);
        j++;
      }
      if (!closed) {
        diagnostics.push(makeError(cur.line, cur.col, 'Unclosed accDescr { ... } block', bodyLineOffset));
      }
      const val = inner.join('\n');
      ir.accDescr = val;
      ir.accDescrBlock = true;
      outStmts.push({ kind: 'accDescr', indent: cur.indent, data: { value: val, multiline: true, rawLines } });
      return j;
    }
  }

  if (opts.allowTitle) {
    const titleMatch = /^title(?:\s+(.*)|())$/i.exec(code);
    if (titleMatch) {
      const rawVal = (titleMatch[1] ?? '').trim();
      const isQuoted =
        (rawVal.startsWith('"') && rawVal.endsWith('"') && rawVal.length >= 2) ||
        (rawVal.startsWith("'") && rawVal.endsWith("'") && rawVal.length >= 2);
      if (opts.titleRequiresQuotes && !isQuoted) {
        diagnostics.push(makeError(cur.line, cur.col, 'xychart title must be a quoted string', bodyLineOffset));
      }
      const quote = isQuoted ? (rawVal[0] as '"' | "'") : undefined;
      const value = quote ? rawVal.slice(1, -1) : rawVal;
      ir.title = value;
      outStmts.push({
        kind: 'title',
        indent: cur.indent,
        inlineComment: comment,
        data: { value, rawVal, quote, raw: cur.raw },
      });
      return idx + 1;
    }
  }
  return -1;
}

export function withComment(line: string, comment?: string): string {
  return comment ? `${line} ${comment}` : line;
}

export function serializeSharedStmt(stmt: ChartsStmt): string[] | null {
  switch (stmt.kind) {
    case 'blank':
      return [''];
    case 'comment':
    case 'directive':
      return [String(stmt.data.text ?? '')];
    case 'accTitle':
      return [withComment(`${stmt.indent ?? '  '}accTitle: ${String(stmt.data.value ?? '')}`, stmt.inlineComment)];
    case 'accDescr': {
      if (Array.isArray(stmt.data.rawLines)) return stmt.data.rawLines as string[];
      if (stmt.data.multiline) {
        const ind = stmt.indent ?? '  ';
        const val = String(stmt.data.value ?? '');
        const inner = val ? val.split('\n').map((l) => `${ind}  ${l}`) : [];
        return [`${ind}accDescr {`, ...inner, `${ind}}`];
      }
      return [withComment(`${stmt.indent ?? '  '}accDescr: ${String(stmt.data.value ?? '')}`, stmt.inlineComment)];
    }
    case 'title': {
      if (typeof stmt.data.raw === 'string') return [stmt.data.raw];
      const q = stmt.data.quote as string | undefined;
      const val = String(stmt.data.value ?? '');
      const text = q ? `${q}${val}${q}` : val;
      return [withComment(`${stmt.indent ?? '  '}title ${text}`, stmt.inlineComment)];
    }
    default:
      return null;
  }
}

export function splitCommaArgs(raw: string): string[] {
  const args: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  let bracketDepth = 0;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      cur += ch;
      if (ch === '\\' && i + 1 < raw.length) cur += raw[++i];
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
    } else if (ch === '[') {
      bracketDepth++;
      cur += ch;
    } else if (ch === ']' && bracketDepth > 0) {
      bracketDepth--;
      cur += ch;
    } else if (ch === ',' && bracketDepth === 0) {
      args.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim() || args.length > 0) args.push(cur.trim());
  return args;
}

export function stripMatchingQuotes(raw: string): { value: string; quote?: '"' | "'" } {
  const s = raw.trim();
  if (s.length >= 2 && ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'")))) {
    return { value: s.slice(1, -1), quote: s[0] as '"' | "'" };
  }
  return { value: s };
}

export function parseStrictNumber(raw: string): number | null {
  const s = raw.trim();
  if (!/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

export function buildBaseIr<T extends ChartsHierarchyId>(
  type: T,
  keyword: string,
  headerLine: string,
  envelope: DecodedFence,
  trailingNewline: boolean,
  directed = true,
): ChartsBaseIR & { type: T } {
  return {
    type,
    keyword,
    headerLine,
    directed,
    trailingNewline,
    nodes: [],
    edges: [],
    statements: [],
    envelope,
  };
}

export function serializeWithEnvelope(ir: ChartsBaseIR, bodyLines: readonly string[]): string {
  const tailNl = bodyLines.length > 0 && ir.trailingNewline ? '\n' : '';
  const rawBody = bodyLines.join('\n') + tailNl;
  const envelope: DecodedFence = ir.envelope ?? {
    frontmatter: null,
    mallard: null,
    init: null,
    accTitle: ir.accTitle ?? null,
    accDescr: ir.accDescr ?? null,
    keyword: ir.keyword,
    body: rawBody,
    diagnostics: [],
  };
  return encodeFence({ ...envelope, keyword: ir.keyword, body: rawBody });
}

export interface RawTreeSource {
  idHint: string;
  label: string;
  attrs?: Record<string, unknown>;
  children: RawTreeSource[];
}

/** Bridge any parsed hierarchy into `@mallard/core` `TreeIR` plus flat `nodes`/`edges`. */
export function buildCoreTreeIR(
  keyword: string,
  rawRoots: readonly RawTreeSource[],
): { tree: TreeIR; nodes: NodeSpec[]; edges: EdgeSpec[] } {
  const usedIds = new Set<string>();
  const nodes: NodeSpec[] = [];
  const edges: EdgeSpec[] = [];

  const nextId = (hint: string): string => {
    const base = hint || 'node';
    if (!usedIds.has(base)) {
      usedIds.add(base);
      return base;
    }
    let seq = 2;
    while (usedIds.has(`${base}#${seq}`)) seq++;
    const unique = `${base}#${seq}`;
    usedIds.add(unique);
    return unique;
  };

  const convert = (item: RawTreeSource, parentId?: string): TreeNode => {
    const id = nextId(item.idHint);
    nodes.push({ id, label: item.label, ...(item.attrs ? { attrs: item.attrs } : {}) });
    if (parentId !== undefined) edges.push({ from: parentId, to: id });
    const children = item.children.map((ch) => convert(ch, id));
    return {
      id,
      label: item.label,
      ...(item.attrs ? { attrs: item.attrs } : {}),
      ...(children.length > 0 ? { children } : {}),
    };
  };

  const converted = rawRoots.map((r) => convert(r));
  const tree: TreeIR =
    converted.length === 1
      ? { type: 'tree', keyword, mode: 'ordered', root: converted[0] }
      : { type: 'tree', keyword, mode: 'ordered', forest: true, root: converted };

  return { tree, nodes, edges };
}
