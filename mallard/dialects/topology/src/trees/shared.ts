import { createDiagnostic, lex, SPEC_DIAGNOSTIC_CODES } from '@mallard/spec';
import type { CommentLine, Diagnostic, SourcePos, SourceSpan, Token } from '@mallard/spec';
import { decodeFence, encodeFence } from '@mallard/envelope';
import type { DecodedFence } from '@mallard/envelope';
import type { HeaderPropKey, NodeFormatMeta, TreeSyntaxMeta } from './types.ts';

export const VALID_DIRECTIONS = new Set(['TB', 'TD', 'BT', 'RL', 'LR']);

export interface PreprocessedTreeSource {
  envelope: DecodedFence;
  body: string;
  bodyLineOffset: number;
  eol: '\n' | '\r\n';
  trailingNewline: boolean;
  tokens: Token[];
  comments: CommentLine[];
  diagnostics: Diagnostic[];
}

export interface LogicalLine {
  startLine: number;
  endLine: number;
  indent: number;
  tokens: Token[];
  inlineComment?: string;
}

export interface ParsedAttrEntry {
  key: string;
  value: unknown;
  rawNum?: string;
  quoted?: boolean;
  span: SourceSpan;
}

export function shiftPos(pos: SourcePos, lineOffset: number): SourcePos {
  if (lineOffset === 0 || pos.line <= 0) return pos;
  return { offset: pos.offset, line: pos.line + lineOffset, column: pos.column };
}

export function shiftSpan(span: SourceSpan, lineOffset: number): SourceSpan {
  if (lineOffset === 0) return span;
  return { start: shiftPos(span.start, lineOffset), end: shiftPos(span.end, lineOffset) };
}

export function shiftDiagnostic(diag: Diagnostic, lineOffset: number): Diagnostic {
  if (lineOffset === 0 || diag.line <= 0) return diag;
  return { ...diag, line: diag.line + lineOffset };
}

export function makeError(
  line: number,
  column: number,
  message: string,
  lineOffset = 0,
  code: string = SPEC_DIAGNOSTIC_CODES.E_SYNTAX,
): Diagnostic {
  return createDiagnostic(code, 'error', Math.max(1, line + lineOffset), Math.max(1, column), message);
}

export function isAdjacent(a: Token, b: Token): boolean {
  return a.span.end.offset === b.span.start.offset;
}

export function rawSlice(body: string, first: Token, last: Token): string {
  return body.slice(first.span.start.offset, last.span.end.offset);
}

/** Decode frontmatter envelope and lex diagram body with 1-based line offsets. */
export function preprocessTreeSource(source: string): PreprocessedTreeSource {
  const envelope = decodeFence(source);
  const body = envelope.body;
  const prefix = source.slice(0, Math.max(0, source.length - body.length));
  let bodyLineOffset = 0;
  for (let i = 0; i < prefix.length; i++) {
    if (prefix[i] === '\n') bodyLineOffset++;
  }
  const eol: '\n' | '\r\n' = source.includes('\r\n') ? '\r\n' : '\n';
  const lexResult = lex(body);
  const tokens = lexResult.tokens.filter((t) => t.kind !== 'indent' && t.kind !== 'dedent');
  const diagnostics: Diagnostic[] = [
    ...envelope.diagnostics,
    ...lexResult.diagnostics.map((d) => shiftDiagnostic(d, bodyLineOffset)),
  ];
  return {
    envelope,
    body,
    bodyLineOffset,
    eol,
    trailingNewline: source.endsWith('\n'),
    tokens,
    comments: lexResult.comments,
    diagnostics,
  };
}

function measureIndentAtOffset(body: string, offset: number): number {
  let pos = offset;
  while (pos > 0 && body[pos - 1] !== '\n') pos--;
  let width = 0;
  for (let i = pos; i < offset; i++) {
    if (body[i] === '\t') width += 4;
    else if (body[i] === ' ') width += 1;
  }
  return width;
}

function buildLineStarts(body: string): number[] {
  const starts = [0];
  for (let i = 0; i < body.length; i++) {
    if (body[i] === '\n') starts.push(i + 1);
  }
  return starts;
}

function commentIndent(body: string, lineStarts: readonly number[], line: number, text: string): string {
  if (text.startsWith('%%{') && text.endsWith('}%%')) return text;
  const start = lineStarts[line - 1] ?? 0;
  let i = start;
  while (i < body.length && (body[i] === ' ' || body[i] === '\t')) i++;
  return body.slice(start, i) + text;
}

/**
 * Group body tokens into logical lines (keeping bracketed `[...]` / `(...)` and `accDescr { ... }`
 * intact), recording each line's indentation width and any inline/standalone comments.
 */
export function collectLogicalLines(
  tokens: readonly Token[],
  comments: readonly CommentLine[],
  body: string,
): {
  lines: LogicalLine[];
  commentsByLine: Map<number, CommentLine[]>;
  lineStarts: number[];
} {
  const lines: LogicalLine[] = [];
  const lineStarts = buildLineStarts(body);
  const commentsByLine = new Map<number, CommentLine[]>();
  for (const c of comments) {
    const arr = commentsByLine.get(c.line);
    if (arr) arr.push(c);
    else commentsByLine.set(c.line, [c]);
  }

  let cur: Token[] = [];
  let bracketDepth = 0;
  let parenDepth = 0;
  let inAccDescrBlock = false;

  const flush = (): void => {
    if (cur.length === 0) return;
    const startLine = cur[0].span.start.line;
    const endLine = cur[cur.length - 1].span.end.line;
    const indent = measureIndentAtOffset(body, cur[0].span.start.offset);
    let inlineComment: string | undefined;
    const onEnd = commentsByLine.get(endLine);
    if (onEnd && onEnd.length > 0 && !(onEnd[0].text.startsWith('%%{') && onEnd[0].text.endsWith('}%%'))) {
      const taken = onEnd.shift()!;
      inlineComment = taken.text;
    }
    lines.push({ startLine, endLine, indent, tokens: cur, ...(inlineComment ? { inlineComment } : {}) });
    cur = [];
  };

  for (const t of tokens) {
    if (t.kind === 'newline') {
      if (bracketDepth === 0 && parenDepth === 0 && !inAccDescrBlock) flush();
      continue;
    }
    if (t.kind === 'punct') {
      if (t.text === '{' && cur.length === 1 && cur[0].text === 'accDescr') inAccDescrBlock = true;
      else if (t.text === '}' && inAccDescrBlock) inAccDescrBlock = false;
      else if (!inAccDescrBlock) {
        if (t.text === '[') bracketDepth++;
        else if (t.text === ']' && bracketDepth > 0) bracketDepth--;
        else if (t.text === '(') parenDepth++;
        else if (t.text === ')' && parenDepth > 0) parenDepth--;
      }
    }
    cur.push(t);
  }
  flush();

  return { lines, commentsByLine, lineStarts };
}

export function takeCommentsUpTo(
  comments: readonly CommentLine[],
  cursor: { index: number },
  upToLine: number,
  consumedInlineLines: ReadonlySet<number>,
  body: string,
  lineStarts: readonly number[],
  skipCommentsOnLines?: ReadonlySet<number>,
): string[] {
  const out: string[] = [];
  while (cursor.index < comments.length && comments[cursor.index].line <= upToLine) {
    const c = comments[cursor.index];
    cursor.index++;
    if (consumedInlineLines.has(c.line) && !(c.text.startsWith('%%{') && c.text.endsWith('}%%'))) {
      continue;
    }
    if (skipCommentsOnLines?.has(c.line)) continue;
    out.push(commentIndent(body, lineStarts, c.line, c.text));
  }
  return out;
}

/** Merge adjacent identifier tokens (`word`, `number`, `-`, `.`) into one node ID. */
export function readNodeIdentifier(
  tokens: readonly Token[],
  startIdx: number,
  body: string,
  allowDots = true,
): { id: string; nextIdx: number; span: SourceSpan } | null {
  if (startIdx >= tokens.length) return null;
  const first = tokens[startIdx];
  if (first.kind !== 'word' && first.kind !== 'number') return null;
  let idx = startIdx + 1;
  while (idx < tokens.length) {
    const prev = tokens[idx - 1];
    const cur = tokens[idx];
    if (!isAdjacent(prev, cur)) break;
    if (
      cur.kind === 'word' ||
      cur.kind === 'number' ||
      (cur.kind === 'punct' && (cur.text === '-' || (allowDots && cur.text === '.')))
    ) {
      idx++;
      continue;
    }
    break;
  }
  const last = tokens[idx - 1];
  return {
    id: rawSlice(body, first, last),
    nextIdx: idx,
    span: { start: first.span.start, end: last.span.end },
  };
}

export function parseLabelToken(tok: Token): { label: string; markdown: boolean } | null {
  if (tok.kind === 'string') return { label: tok.value ?? tok.text.slice(1, -1), markdown: false };
  if (tok.kind === 'markdownString') return { label: tok.value ?? tok.text.slice(2, -2), markdown: true };
  return null;
}

function posAtBodyOffset(body: string, offset: number): SourcePos {
  let line = 1;
  let column = 1;
  for (let i = 0; i < offset && i < body.length; i++) {
    if (body[i] === '\n') {
      line++;
      column = 1;
    } else {
      column++;
    }
  }
  return { offset, line, column };
}

function unescapeAttrString(raw: string, quote: string): string {
  if (quote === "'") return raw.replace(/\\(.)/g, '$1');
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (c !== '\\' || i + 1 >= raw.length) {
      out += c;
      continue;
    }
    const next = raw[i + 1];
    i++;
    if (next === 'n') out += '\n';
    else if (next === 'r') out += '\r';
    else if (next === 't') out += '\t';
    else out += next;
  }
  return out;
}

const STRICT_NUM_RE = /^[+-]?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/;

function parseAttrScalar(
  rawVal: string,
  valOffset: number,
  body: string,
  lineOffset: number,
  diagnostics: Diagnostic[],
): { value: unknown; rawNum?: string; quoted: boolean } {
  const trimmed = rawVal.trim();
  if (trimmed.length === 0) {
    const p = posAtBodyOffset(body, valOffset);
    diagnostics.push(makeError(p.line, p.column, 'Missing attribute value after "="', lineOffset));
    return { value: '', quoted: false };
  }
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    const q = trimmed[0];
    return { value: unescapeAttrString(trimmed.slice(1, -1), q), quoted: true };
  }
  if (trimmed === 'true') return { value: true, quoted: false };
  if (trimmed === 'false') return { value: false, quoted: false };
  if (trimmed === 'null') return { value: null, quoted: false };
  if (STRICT_NUM_RE.test(trimmed)) {
    return { value: Number(trimmed), rawNum: trimmed, quoted: false };
  }
  return { value: trimmed, quoted: false };
}

/** Parse `[key=val, ...]` bracket attribute block with exact 1-based diagnostics. */
export function parseAttributeBlock(
  body: string,
  openTok: Token,
  closeTok: Token,
  lineOffset: number,
  diagnostics: Diagnostic[],
): ParsedAttrEntry[] {
  const startOff = openTok.span.end.offset;
  const endOff = closeTok.span.start.offset;
  const inner = body.slice(startOff, endOff);
  const segments: Array<{ start: number; end: number }> = [];

  let segStart = 0;
  let quote: string | null = null;
  let depth = 0;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '[' || ch === '(' || ch === '{') {
      depth++;
    } else if ((ch === ']' || ch === ')' || ch === '}') && depth > 0) {
      depth--;
    } else if (ch === ',' && depth === 0) {
      segments.push({ start: segStart, end: i });
      segStart = i + 1;
    }
  }
  segments.push({ start: segStart, end: inner.length });

  const entries: ParsedAttrEntry[] = [];
  for (const seg of segments) {
    const rawSeg = inner.slice(seg.start, seg.end);
    const leadWs = rawSeg.length - rawSeg.trimStart().length;
    const trimmed = rawSeg.trim();
    if (!trimmed) continue;
    const absStart = startOff + seg.start + leadWs;
    const absEnd = absStart + trimmed.length;
    const span: SourceSpan = {
      start: shiftPos(posAtBodyOffset(body, absStart), lineOffset),
      end: shiftPos(posAtBodyOffset(body, absEnd), lineOffset),
    };

    let eqIdx = -1;
    let q: string | null = null;
    for (let i = 0; i < trimmed.length; i++) {
      const ch = trimmed[i];
      if (q) {
        if (ch === '\\') {
          i++;
          continue;
        }
        if (ch === q) q = null;
      } else if (ch === '"' || ch === "'") {
        q = ch;
      } else if (ch === '=') {
        eqIdx = i;
        break;
      }
    }

    if (eqIdx === -1) {
      entries.push({ key: trimmed, value: true, quoted: false, span });
      continue;
    }
    const key = trimmed.slice(0, eqIdx).trim();
    if (!key) {
      diagnostics.push(makeError(span.start.line, span.start.column, 'Missing attribute key before "="'));
      continue;
    }
    const rawValSlice = trimmed.slice(eqIdx + 1);
    const valLeadWs = rawValSlice.length - rawValSlice.trimStart().length;
    const parsed = parseAttrScalar(rawValSlice, absStart + eqIdx + 1 + valLeadWs, body, lineOffset, diagnostics);
    entries.push({
      key,
      value: parsed.value,
      ...(parsed.rawNum !== undefined ? { rawNum: parsed.rawNum } : {}),
      quoted: parsed.quoted,
      span,
    });
  }
  return entries;
}

export function findClosingBracket(tokens: readonly Token[], openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < tokens.length; i++) {
    if (tokens[i].kind === 'punct' && tokens[i].text === '[') depth++;
    else if (tokens[i].kind === 'punct' && tokens[i].text === ']') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

export function findClosingParen(tokens: readonly Token[], openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < tokens.length; i++) {
    if (tokens[i].kind === 'punct' && tokens[i].text === '(') depth++;
    else if (tokens[i].kind === 'punct' && tokens[i].text === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

/** Parse shared `accTitle`, `accDescr`, `direction` lines; returns true when consumed. */
export function tryParseSharedHeaderProp(
  line: LogicalLine,
  body: string,
  bodyLineOffset: number,
  meta: TreeSyntaxMeta,
  diagnostics: Diagnostic[],
): boolean {
  const toks = line.tokens;
  if (toks.length === 0) return false;
  const head = toks[0].text;
  meta.headerOrder ??= [];

  if (head === 'accTitle' && toks[1]?.text === ':') {
    const val = toks.length > 2 ? rawSlice(body, toks[2], toks[toks.length - 1]).trim() : '';
    meta.accTitle = val;
    meta.headerOrder.push('accTitle');
    if (line.inlineComment) {
      meta.headerInlineComments ??= {};
      meta.headerInlineComments.accTitle = line.inlineComment;
    }
    return true;
  }

  if (head === 'accDescr') {
    if (toks[1]?.text === ':') {
      meta.accDescr = toks.length > 2 ? rawSlice(body, toks[2], toks[toks.length - 1]).trim() : '';
      meta.accDescrBlock = false;
      meta.headerOrder.push('accDescr');
      if (line.inlineComment) {
        meta.headerInlineComments ??= {};
        meta.headerInlineComments.accDescr = line.inlineComment;
      }
      return true;
    }
    if (toks[1]?.text === '{') {
      const closeTok = toks[toks.length - 1];
      if (closeTok?.text !== '}') {
        diagnostics.push(
          makeError(toks[1].span.start.line, toks[1].span.start.column, 'Unclosed accDescr { ... } block', bodyLineOffset),
        );
        return true;
      }
      const rawInner = body.slice(toks[1].span.end.offset, closeTok.span.start.offset);
      meta.accDescr = rawInner
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l.length > 0)
        .join('\n');
      meta.accDescrBlock = true;
      meta.headerOrder.push('accDescr');
      if (line.inlineComment) {
        meta.headerInlineComments ??= {};
        meta.headerInlineComments.accDescr = line.inlineComment;
      }
      return true;
    }
  }

  if (head === 'direction' && toks.length === 2 && VALID_DIRECTIONS.has(toks[1].text)) {
    meta.bodyDirection = toks[1].text;
    meta.headerOrder.push('direction');
    if (line.inlineComment) {
      meta.headerInlineComments ??= {};
      meta.headerInlineComments.direction = line.inlineComment;
    }
    return true;
  }

  return false;
}

export function formatLabel(label: string, markdown = false): string {
  if (markdown) {
    const escaped = label.replace(/\\/g, '\\\\').replace(/`/g, '\\`');
    return `"\`${escaped}\`"`;
  }
  return JSON.stringify(label);
}

const BARE_ATTR_VAL_RE = /^[A-Za-z0-9_.:/-]+$/;

export function formatAttrValue(value: unknown, rawNum?: string, quoted = false): string {
  if (typeof value === 'number') {
    if (rawNum !== undefined && Number(rawNum) === value) return rawNum;
    return String(value);
  }
  if (typeof value === 'boolean' || value === null) return String(value);
  if (typeof value === 'string') {
    if (
      !quoted &&
      value.length > 0 &&
      value !== 'true' &&
      value !== 'false' &&
      value !== 'null' &&
      !STRICT_NUM_RE.test(value) &&
      BARE_ATTR_VAL_RE.test(value)
    ) {
      return value;
    }
    return JSON.stringify(value);
  }
  return JSON.stringify(value);
}

export function formatAttrPairs(pairs: Array<{ key: string; value: unknown; rawNum?: string; quoted?: boolean }>): string {
  if (pairs.length === 0) return '';
  const body = pairs.map((p) => `${p.key}=${formatAttrValue(p.value, p.rawNum, p.quoted)}`).join(', ');
  return ` [${body}]`;
}

export function collectOrderedAttrKeys(
  obj: Record<string, unknown> | undefined,
  meta: NodeFormatMeta | undefined,
  skipKeys: ReadonlySet<string>,
  defaultPrefixKeys: readonly string[],
): string[] {
  const available = new Set<string>();
  for (const k of defaultPrefixKeys) available.add(k);
  if (obj) {
    for (const k of Object.keys(obj)) {
      if (!skipKeys.has(k) && obj[k] !== undefined) available.add(k);
    }
  }
  const ordered: string[] = [];
  const seen = new Set<string>();
  for (const k of meta?.attrOrder ?? []) {
    if (available.has(k) && !seen.has(k)) {
      ordered.push(k);
      seen.add(k);
    }
  }
  for (const k of defaultPrefixKeys) {
    if (available.has(k) && !seen.has(k)) {
      ordered.push(k);
      seen.add(k);
    }
  }
  if (obj) {
    for (const k of Object.keys(obj)) {
      if (!skipKeys.has(k) && obj[k] !== undefined && !seen.has(k)) {
        ordered.push(k);
        seen.add(k);
      }
    }
  }
  return ordered;
}

export function serializeSharedHeaderProp(
  prop: HeaderPropKey,
  meta: TreeSyntaxMeta | undefined,
): string | null {
  const tail = meta?.headerInlineComments?.[prop] ? ` ${meta.headerInlineComments[prop]}` : '';
  if (prop === 'accTitle' && meta?.accTitle !== undefined) {
    return `  accTitle: ${meta.accTitle}${tail}`;
  }
  if (prop === 'accDescr' && meta?.accDescr !== undefined) {
    if (meta.accDescrBlock) {
      const inner = meta.accDescr
        ? meta.accDescr.split('\n').map((l) => `    ${l}`).join('\n')
        : '';
      return inner ? `  accDescr {\n${inner}\n  }${tail}` : `  accDescr {\n  }${tail}`;
    }
    return `  accDescr: ${meta.accDescr}${tail}`;
  }
  if (prop === 'direction' && meta?.bodyDirection) {
    return `  direction ${meta.bodyDirection}${tail}`;
  }
  return null;
}

export function serializeWithTreeEnvelope(
  envelope: DecodedFence | undefined,
  keyword: string,
  bodyLines: readonly string[],
  meta: TreeSyntaxMeta | undefined,
): string {
  const eol = meta?.eol ?? '\n';
  const rawBody = bodyLines.join(eol) + (meta?.trailingNewline ? eol : '');
  const dec: DecodedFence = envelope ?? {
    frontmatter: null,
    mallard: null,
    init: null,
    accTitle: meta?.accTitle ?? null,
    accDescr: meta?.accDescr ?? null,
    keyword,
    body: rawBody,
    diagnostics: [],
  };
  return encodeFence({ ...dec, keyword, body: rawBody });
}

export function parseStrictBooleanToken(tok: Token | undefined): boolean | null {
  if (!tok) return null;
  if (tok.text === 'true') return true;
  if (tok.text === 'false') return false;
  return null;
}
