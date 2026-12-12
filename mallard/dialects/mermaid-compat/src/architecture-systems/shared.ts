import { createDiagnostic, SPEC_DIAGNOSTIC_CODES } from '@mallard/spec';
import type { Diagnostic } from '@mallard/spec';
import { decodeFence, encodeFence } from '@mallard/envelope';
import type { DecodedFence } from '@mallard/envelope';
import type { ArchBaseIR, ArchStmt, ArchitectureSystemsId } from './types.ts';

export interface BodyLine {
  line: number;
  raw: string;
  trimmed: string;
  indent: string;
  col: number;
}

export interface PreprocessedArchSource {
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
 * Decode YAML frontmatter / metadata via `@mallard/envelope` and split body into
 * 1-based physical lines with indent metadata.
 */
export function preprocessArchSource(source: string): PreprocessedArchSource {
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

/** Consume blank lines, comments, and `%%{...}%%` directives before the diagram header. */
export function consumeLeadingNonHeader(
  lines: readonly BodyLine[],
  outStmts: ArchStmt[],
  allowHashComment = false,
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
    if (t.startsWith('%%') || (allowHashComment && (t.startsWith('#') || t.startsWith('%')))) {
      outStmts.push({ kind: 'comment', data: { text: lines[i].raw } });
      i++;
      continue;
    }
    return i;
  }
  return -1;
}

export interface SharedLineOpts {
  allowTitle?: boolean;
  allowAcc?: boolean;
  allowAccDescrSpace?: boolean;
  allowHashComment?: boolean;
}

/**
 * Consume blank lines, `%%` / `#` comments, `%%{...}%%` directives, `accTitle`,
 * `accDescr`, and `title` lines. Returns next line index, or `-1` if unmatched.
 */
export function tryConsumeSharedLine(
  lines: readonly BodyLine[],
  idx: number,
  bodyLineOffset: number,
  ir: ArchBaseIR,
  diagnostics: Diagnostic[],
  outStmts: ArchStmt[],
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
  if (t.startsWith('%%') || (opts.allowHashComment && (t.startsWith('#') || t.startsWith('%')))) {
    outStmts.push({ kind: 'comment', data: { text: cur.raw } });
    return idx + 1;
  }

  if (opts.allowAcc !== false) {
    const { code, comment } = stripTrailingComment(t);
    const accTitleMatch = /^accTitle\s*:\s*(.*)$/i.exec(code);
    if (accTitleMatch) {
      const value = accTitleMatch[1].trim();
      ir.accTitle = value;
      outStmts.push({
        kind: 'accTitle',
        indent: cur.indent,
        inlineComment: comment,
        data: { value, raw: cur.raw },
      });
      return idx + 1;
    }

    const accDescrLine = /^accDescr\s*:\s*(.*)$/i.exec(code);
    if (accDescrLine) {
      const value = accDescrLine[1].trim();
      ir.accDescr = value;
      ir.accDescrBlock = false;
      outStmts.push({
        kind: 'accDescr',
        indent: cur.indent,
        inlineComment: comment,
        data: { value, multiline: false, raw: cur.raw },
      });
      return idx + 1;
    }

    if (opts.allowAccDescrSpace) {
      const accSpace = /^accDescription\s+([^#\n;]+)$/i.exec(code);
      if (accSpace) {
        const value = accSpace[1].trim();
        ir.accDescr = value;
        ir.accDescrBlock = false;
        outStmts.push({
          kind: 'accDescr',
          indent: cur.indent,
          inlineComment: comment,
          data: { value, spaceForm: true, raw: cur.raw },
        });
        return idx + 1;
      }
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
  }

  if (opts.allowTitle) {
    const { code, comment } = stripTrailingComment(t);
    const titleMatch = /^title(?:\s+(.*)|())$/i.exec(code);
    if (titleMatch) {
      const value = (titleMatch[1] ?? '').trim();
      ir.title = value;
      outStmts.push({
        kind: 'title',
        indent: cur.indent,
        inlineComment: comment,
        data: { value, raw: cur.raw },
      });
      return idx + 1;
    }
  }

  return -1;
}

export function serializeSharedStmt(stmt: ArchStmt): string[] | null {
  switch (stmt.kind) {
    case 'blank':
      return [''];
    case 'comment':
    case 'directive':
    case 'rawLine':
      return [String(stmt.data.text ?? '')];
    case 'accTitle':
      return [withComment(`${stmt.indent ?? '  '}accTitle: ${String(stmt.data.value ?? '')}`, stmt.inlineComment)];
    case 'accDescr': {
      if (Array.isArray(stmt.data.rawLines)) {
        return stmt.data.rawLines as string[];
      }
      if (stmt.data.spaceForm) {
        return [withComment(`${stmt.indent ?? '  '}accDescription ${String(stmt.data.value ?? '')}`, stmt.inlineComment)];
      }
      if (stmt.data.multiline) {
        const ind = stmt.indent ?? '  ';
        const val = String(stmt.data.value ?? '');
        const inner = val ? val.split('\n').map((l) => `${ind}  ${l}`) : [];
        return [`${ind}accDescr {`, ...inner, `${ind}}`];
      }
      return [withComment(`${stmt.indent ?? '  '}accDescr: ${String(stmt.data.value ?? '')}`, stmt.inlineComment)];
    }
    case 'title':
      if (typeof stmt.data.raw === 'string') return [stmt.data.raw];
      return [withComment(`${stmt.indent ?? '  '}title ${String(stmt.data.value ?? '')}`, stmt.inlineComment)];
    default:
      return null;
  }
}

export function withComment(line: string, comment?: string): string {
  return comment ? `${line} ${comment}` : line;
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

export function splitCommaArgs(raw: string): string[] {
  const args: string[] = [];
  let cur = '';
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (quote) {
      cur += ch;
      if (ch === '\\' && i + 1 < raw.length) {
        cur += raw[++i];
      } else if (ch === quote) {
        quote = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      cur += ch;
    } else if (ch === ',') {
      args.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim() || args.length > 0) {
    args.push(cur.trim());
  }
  return args;
}

export function unquoteArg(raw: string): string {
  const s = raw.trim();
  if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
    return s.slice(1, -1).replace(/\\"/g, '"').replace(/\\'/g, "'");
  }
  return s;
}

export function buildBaseIr<T extends ArchitectureSystemsId>(
  type: T,
  keyword: string,
  headerLine: string,
  envelope: DecodedFence,
  directed = true,
): ArchBaseIR & { type: T } {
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

export function ensureNode(
  ir: ArchBaseIR,
  id: string,
  label?: string,
  attrs?: Record<string, unknown>,
): void {
  if (!id || ir.nodes.some((n) => n.id === id)) return;
  ir.nodes.push({ id, ...(label !== undefined ? { label } : {}), ...(attrs ? { attrs } : {}) });
}

export function serializeWithEnvelope(
  ir: ArchBaseIR,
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
