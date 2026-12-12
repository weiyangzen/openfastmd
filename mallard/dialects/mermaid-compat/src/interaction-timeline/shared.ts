import { createDiagnostic, SPEC_DIAGNOSTIC_CODES } from '@mallard/spec';
import type { Diagnostic } from '@mallard/spec';
import { decodeFence, encodeFence } from '@mallard/envelope';
import type { DecodedFence } from '@mallard/envelope';
import type { InteractionBaseIR, InteractionStmt, InteractionTimelineId } from './types.ts';

export interface BodyLine {
  line: number;
  raw: string;
  trimmed: string;
  indent: string;
  col: number;
}

export interface PreprocessedInteraction {
  envelope: DecodedFence;
  body: string;
  bodyLineOffset: number;
  lines: BodyLine[];
  diagnostics: Diagnostic[];
  trailingNewline: boolean;
}

export function makeError(
  line: number,
  column: number,
  message: string,
  lineOffset = 0,
  code: string = SPEC_DIAGNOSTIC_CODES.E_SYNTAX,
): Diagnostic {
  return createDiagnostic(
    code,
    'error',
    Math.max(1, line + lineOffset),
    Math.max(1, column),
    message,
  );
}

/**
 * Decode YAML frontmatter / init / accessibility metadata via `@mallard/envelope`
 * and split the body into 1-based physical lines with exact leading indent metadata.
 */
export function preprocessInteractionSource(source: string): PreprocessedInteraction {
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
  return {
    envelope,
    body,
    bodyLineOffset,
    lines,
    diagnostics: [...envelope.diagnostics],
    trailingNewline: source.endsWith('\n'),
  };
}

/**
 * Consume leading blank lines, `%%` comment lines, and single- or multi-line `%%{...}%%`
 * directives before the diagram header line, returning the header line index (or `-1`).
 */
export function consumeLeadingNonHeader(
  lines: readonly BodyLine[],
  outStmts: InteractionStmt[],
): number {
  let i = 0;
  while (i < lines.length) {
    const t = lines[i].trimmed;
    if (!t) {
      outStmts.push({ kind: 'blank', data: {} });
      i++;
      continue;
    }
    if (t.startsWith('%%{')) {
      const startRaw = lines[i].raw;
      if (t.includes('}%%')) {
        outStmts.push({ kind: 'directive', data: { text: startRaw } });
        i++;
        continue;
      }
      const chunk = [startRaw];
      i++;
      while (i < lines.length) {
        chunk.push(lines[i].raw);
        if (lines[i].raw.includes('}%%')) {
          i++;
          break;
        }
        i++;
      }
      outStmts.push({ kind: 'directive', data: { text: chunk.join('\n') } });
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

/**
 * Try consuming a shared comment, `%%{...}%%` directive, blank line, `accTitle:`,
 * `accDescr:`, `accDescr { ... }`, or `title` line. Returns next index or `-1`.
 */
export function tryConsumeSharedLine(
  lines: readonly BodyLine[],
  idx: number,
  bodyLineOffset: number,
  ir: InteractionBaseIR,
  diagnostics: Diagnostic[],
  outStmts: InteractionStmt[],
  opts: { allowTitle?: boolean; allowTitleColon?: boolean } = {},
): number {
  const cur = lines[idx];
  const t = cur.trimmed;
  if (!t) {
    outStmts.push({ kind: 'blank', data: {} });
    return idx + 1;
  }
  if (t.startsWith('%%{')) {
    if (t.includes('}%%')) {
      outStmts.push({ kind: 'directive', data: { text: cur.raw } });
      return idx + 1;
    }
    const chunk = [cur.raw];
    let j = idx + 1;
    while (j < lines.length) {
      chunk.push(lines[j].raw);
      if (lines[j].raw.includes('}%%')) {
        j++;
        break;
      }
      j++;
    }
    outStmts.push({ kind: 'directive', data: { text: chunk.join('\n') } });
    return j;
  }
  if (t.startsWith('%%')) {
    outStmts.push({ kind: 'comment', data: { text: cur.raw } });
    return idx + 1;
  }

  const accTitleMatch = /^accTitle\s*:\s*(.*)$/i.exec(t);
  if (accTitleMatch) {
    const value = accTitleMatch[1].trim();
    ir.accTitle = value;
    outStmts.push({ kind: 'accTitle', indent: cur.indent, data: { value, raw: cur.raw } });
    return idx + 1;
  }

  const accDescrLineMatch = /^accDescr\s*:\s*(.*)$/i.exec(t);
  if (accDescrLineMatch) {
    const value = accDescrLineMatch[1].trim();
    ir.accDescr = value;
    ir.accDescrBlock = false;
    outStmts.push({
      kind: 'accDescr',
      indent: cur.indent,
      data: { value, multiline: false, raw: cur.raw },
    });
    return idx + 1;
  }

  const accDescrOpen = /^accDescr\s*\{(.*)$/i.exec(t);
  if (accDescrOpen) {
    const rest = accDescrOpen[1];
    if (rest.includes('}')) {
      const val = rest.slice(0, rest.indexOf('}')).trim();
      ir.accDescr = val;
      ir.accDescrBlock = true;
      outStmts.push({
        kind: 'accDescr',
        indent: cur.indent,
        data: { value: val, multiline: true, rawLines: [cur.raw] },
      });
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
      diagnostics.push(
        makeError(cur.line, cur.col, 'Unclosed accDescr { ... } block', bodyLineOffset),
      );
    }
    const val = inner.join('\n');
    ir.accDescr = val;
    ir.accDescrBlock = true;
    outStmts.push({
      kind: 'accDescr',
      indent: cur.indent,
      data: { value: val, multiline: true, rawLines },
    });
    return j;
  }

  if (opts.allowTitle) {
    const titleMatch = opts.allowTitleColon
      ? /^title(?::|\s)(.*)$/i.exec(t)
      : /^title\s(.*)$/i.exec(t);
    if (titleMatch) {
      const colon = t.slice(5).startsWith(':');
      const rawTail = titleMatch[1];
      ir.title = rawTail.trim();
      outStmts.push({
        kind: 'title',
        indent: cur.indent,
        data: { value: rawTail.trim(), rawTail, colon, raw: cur.raw },
      });
      return idx + 1;
    }
  }

  return -1;
}

export function serializeSharedStmt(stmt: InteractionStmt): string[] | null {
  switch (stmt.kind) {
    case 'blank':
      return [''];
    case 'comment':
    case 'directive':
    case 'rawLine':
      return [String(stmt.data.text ?? '')];
    case 'accTitle':
      return [`${stmt.indent ?? '  '}accTitle: ${String(stmt.data.value ?? '')}`];
    case 'accDescr': {
      if (Array.isArray(stmt.data.rawLines)) {
        return stmt.data.rawLines as string[];
      }
      if (stmt.data.multiline) {
        const ind = stmt.indent ?? '  ';
        const val = String(stmt.data.value ?? '');
        const inner = val ? val.split('\n').map((l) => `${ind}  ${l}`) : [];
        return [`${ind}accDescr {`, ...inner, `${ind}}`];
      }
      return [`${stmt.indent ?? '  '}accDescr: ${String(stmt.data.value ?? '')}`];
    }
    case 'title': {
      if (typeof stmt.data.raw === 'string') return [stmt.data.raw];
      const ind = stmt.indent ?? '  ';
      const sep = stmt.data.colon ? ': ' : ' ';
      return [`${ind}title${sep}${String(stmt.data.value ?? '')}`];
    }
    default:
      return null;
  }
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
      return {
        code: raw.slice(0, i).replace(/[ \t]+$/, ''),
        comment: raw.slice(i),
      };
    }
  }
  return { code: raw };
}

export function buildBaseIr<T extends InteractionTimelineId>(
  type: T,
  keyword: string,
  headerLine: string,
  envelope: DecodedFence,
  directed = true,
): InteractionBaseIR & { type: T } {
  return {
    type,
    keyword,
    headerLine,
    directed,
    nodes: [],
    edges: [],
    statements: [],
    envelope,
  };
}

export function serializeWithEnvelope(
  ir: InteractionBaseIR,
  bodyLines: readonly string[],
): string {
  const rawBody = bodyLines.join('\n') + (bodyLines.length > 0 ? '\n' : '');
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
  return encodeFence({
    ...envelope,
    keyword: ir.keyword,
    body: rawBody,
  });
}
