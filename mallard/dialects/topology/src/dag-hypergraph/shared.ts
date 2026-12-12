import { createDiagnostic, lex, SPEC_DIAGNOSTIC_CODES } from '@mallard/spec';
import type { CommentLine, Diagnostic, SourcePos, SourceSpan, Token } from '@mallard/spec';
import { decodeFence, encodeFence } from '@mallard/envelope';
import type { DecodedFence } from '@mallard/envelope';

export const VALID_DIRECTIONS = new Set(['TB', 'TD', 'BT', 'RL', 'LR']);

export interface PreprocessedSource {
  envelope: DecodedFence;
  body: string;
  bodyStartOffset: number;
  bodyLineOffset: number;
  eol: '\n' | '\r\n';
  trailingNewline: boolean;
  rawLines: string[];
  tokens: Token[];
  comments: CommentLine[];
  diagnostics: Diagnostic[];
}

export interface LogicalLine {
  startLine: number;
  endLine: number;
  indent: string;
  indentWidth: number;
  tokens: Token[];
  inlineComment?: string;
}

export interface ParsedAttrEntry {
  key: string;
  value: unknown;
  span: SourceSpan;
}

export interface HeaderDirectiveState {
  accTitle?: string;
  accDescr?: string;
  bodyDirection?: string;
}

const STRICT_NUM_RE = /^[+-]?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/;
const BARE_IDENT_RE = /^[A-Za-z_][A-Za-z0-9_.-]*$/;
const BARE_ATTR_VAL_RE = /^[A-Za-z0-9_.:/-]+$/;

export function shiftPos(pos: SourcePos, lineOffset: number, offsetShift = 0): SourcePos {
  return {
    offset: Math.max(0, pos.offset + offsetShift),
    line: pos.line > 0 ? pos.line + lineOffset : pos.line,
    column: pos.column,
  };
}

export function shiftSpan(span: SourceSpan, lineOffset: number, offsetShift = 0): SourceSpan {
  return {
    start: shiftPos(span.start, lineOffset, offsetShift),
    end: shiftPos(span.end, lineOffset, offsetShift),
  };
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
  return createDiagnostic(
    code,
    'error',
    Math.max(1, line + lineOffset),
    Math.max(1, column),
    message,
  );
}

export function dedupDiagnostics(diags: readonly Diagnostic[]): Diagnostic[] {
  const seen = new Set<string>();
  const out: Diagnostic[] = [];
  for (const d of diags) {
    const key = `${d.code}:${d.line}:${d.column}:${d.message}`;
    if (!seen.has(key)) {
      seen.add(key);
      out.push(d);
    }
  }
  return out;
}

export function splitBodyRawLines(body: string): { rawLines: string[]; trailingNewline: boolean } {
  const trailingNewline = body.endsWith('\n');
  if (body === '') return { rawLines: [], trailingNewline: false };
  const parts = body.split('\n');
  if (trailingNewline) parts.pop();
  const rawLines = parts.map((p) => (p.endsWith('\r') ? p.slice(0, -1) : p));
  return { rawLines, trailingNewline };
}

/** Decode YAML frontmatter envelope and lex diagram body with 1-based line offsets. */
export function preprocessSource(source: string): PreprocessedSource {
  const envelope = decodeFence(source);
  const body = envelope.body;
  const bodyStartOffset = Math.max(0, source.length - body.length);
  let bodyLineOffset = 0;
  for (let i = 0; i < bodyStartOffset; i++) {
    if (source[i] === '\n') bodyLineOffset += 1;
  }
  const eol: '\n' | '\r\n' =
    body.includes('\r\n') || source.slice(0, bodyStartOffset).includes('\r\n') ? '\r\n' : '\n';
  const { rawLines, trailingNewline } = splitBodyRawLines(body);
  const lexResult = lex(body);
  const tokens = lexResult.tokens.filter((t) => t.kind !== 'indent' && t.kind !== 'dedent');
  const diagnostics: Diagnostic[] = [
    ...envelope.diagnostics,
    ...lexResult.diagnostics.map((d) => shiftDiagnostic(d, bodyLineOffset)),
  ];
  return {
    envelope,
    body,
    bodyStartOffset,
    bodyLineOffset,
    eol,
    trailingNewline,
    rawLines,
    tokens,
    comments: lexResult.comments,
    diagnostics,
  };
}

function measureIndentAtOffset(body: string, offset: number): { indent: string; width: number } {
  let pos = offset;
  while (pos > 0 && body[pos - 1] !== '\n') pos--;
  let width = 0;
  for (let i = pos; i < offset; i++) {
    if (body[i] === '\t') width += 4;
    else if (body[i] === ' ') width += 1;
  }
  return { indent: body.slice(pos, offset), width };
}

/** Group tokens into logical statements, preserving multi-line `[...]`, `(...)`, `{...}` spans. */
export function collectLogicalLines(
  tokens: readonly Token[],
  comments: readonly CommentLine[],
  body: string,
): LogicalLine[] {
  const lines: LogicalLine[] = [];
  const commentsByLine = new Map<number, CommentLine[]>();
  for (const c of comments) {
    const arr = commentsByLine.get(c.line);
    if (arr) arr.push(c);
    else commentsByLine.set(c.line, [c]);
  }

  let cur: Token[] = [];
  let bracketDepth = 0;
  let parenDepth = 0;
  let braceDepth = 0;

  const flush = (): void => {
    if (cur.length === 0) return;
    const startLine = cur[0].span.start.line;
    const endLine = cur[cur.length - 1].span.end.line;
    const { indent, width } = measureIndentAtOffset(body, cur[0].span.start.offset);
    let inlineComment: string | undefined;
    const onEnd = commentsByLine.get(endLine);
    if (onEnd && onEnd.length > 0) {
      const c = onEnd[0];
      if (!(c.text.startsWith('%%{') && c.text.endsWith('}%%'))) {
        inlineComment = onEnd.shift()!.text;
      }
    }
    lines.push({
      startLine,
      endLine,
      indent,
      indentWidth: width,
      tokens: cur,
      ...(inlineComment ? { inlineComment } : {}),
    });
    cur = [];
  };

  for (const t of tokens) {
    if (t.kind === 'newline') {
      if (bracketDepth === 0 && parenDepth === 0 && braceDepth === 0) flush();
      continue;
    }
    if (t.kind === 'punct') {
      if (t.text === '[') bracketDepth++;
      else if (t.text === ']' && bracketDepth > 0) bracketDepth--;
      else if (t.text === '(') parenDepth++;
      else if (t.text === ')' && parenDepth > 0) parenDepth--;
      else if (t.text === '{') braceDepth++;
      else if (t.text === '}' && braceDepth > 0) braceDepth--;
    }
    cur.push(t);
  }
  flush();
  return lines;
}

export function isAdjacent(a: Token, b: Token): boolean {
  return a.span.end.offset === b.span.start.offset;
}

export function rawSlice(body: string, first: Token, last: Token): string {
  return body.slice(first.span.start.offset, last.span.end.offset);
}

export function posAtBodyOffset(body: string, offset: number): SourcePos {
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

/** Read an identifier (merged adjacent `word`, `number`, `-`, `.`, or optionally quoted string). */
export function readIdentifier(
  tokens: readonly Token[],
  startIdx: number,
  body: string,
  allowQuoted = false,
): { id: string; nextIdx: number; span: SourceSpan } | null {
  if (startIdx >= tokens.length) return null;
  const first = tokens[startIdx];
  if (allowQuoted && first.kind === 'string') {
    return {
      id: first.value ?? first.text.slice(1, -1),
      nextIdx: startIdx + 1,
      span: first.span,
    };
  }
  if (first.kind !== 'word' && first.kind !== 'number') return null;
  let idx = startIdx + 1;
  while (idx < tokens.length) {
    const prev = tokens[idx - 1];
    const cur = tokens[idx];
    if (!isAdjacent(prev, cur)) break;
    if (
      cur.kind === 'word' ||
      cur.kind === 'number' ||
      (cur.kind === 'punct' && (cur.text === '-' || cur.text === '.'))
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

export function parseLabelToken(tok: Token | undefined): string | null {
  if (!tok) return null;
  if (tok.kind === 'string') return tok.value ?? tok.text.slice(1, -1);
  if (tok.kind === 'markdownString') return tok.value ?? tok.text.slice(2, -2);
  return null;
}

export function findClosingDelimiter(
  tokens: readonly Token[],
  openIdx: number,
  openCh: string,
  closeCh: string,
): number {
  let depth = 0;
  for (let i = openIdx; i < tokens.length; i++) {
    if (tokens[i].kind === 'punct' && tokens[i].text === openCh) depth++;
    else if (tokens[i].kind === 'punct' && tokens[i].text === closeCh) {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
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

export function parseScalarText(rawVal: string): unknown {
  const trimmed = rawVal.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return unescapeAttrString(trimmed.slice(1, -1), trimmed[0]);
  }
  if (trimmed === 'true') return true;
  if (trimmed === 'false') return false;
  if (trimmed === 'null') return null;
  if (STRICT_NUM_RE.test(trimmed)) return Number(trimmed);
  return trimmed;
}

/** Split comma-separated segments respecting quotes and nested brackets. */
export function splitTopLevelCommas(text: string): Array<{ start: number; end: number }> {
  const segments: Array<{ start: number; end: number }> = [];
  let segStart = 0;
  let quote: string | null = null;
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '[' || ch === '(' || ch === '{') depth++;
    else if ((ch === ']' || ch === ')' || ch === '}') && depth > 0) depth--;
    else if (ch === ',' && depth === 0) {
      segments.push({ start: segStart, end: i });
      segStart = i + 1;
    }
  }
  segments.push({ start: segStart, end: text.length });
  return segments;
}

/** Parse `[key=val, flag, ...]` bracket attribute block with 1-based diagnostics. */
export function parseAttributeBlock(
  body: string,
  openTok: Token,
  closeTok: Token,
  lineOffset: number,
  offsetShift: number,
  diagnostics: Diagnostic[],
): ParsedAttrEntry[] {
  const startOff = openTok.span.end.offset;
  const endOff = closeTok.span.start.offset;
  const inner = body.slice(startOff, endOff);
  const segments = splitTopLevelCommas(inner);
  const entries: ParsedAttrEntry[] = [];

  for (const seg of segments) {
    const rawSeg = inner.slice(seg.start, seg.end);
    const leadWs = rawSeg.length - rawSeg.trimStart().length;
    const trimmed = rawSeg.trim();
    if (!trimmed) continue;
    const absStart = startOff + seg.start + leadWs;
    const absEnd = absStart + trimmed.length;
    const span: SourceSpan = {
      start: shiftPos(posAtBodyOffset(body, absStart), lineOffset, offsetShift),
      end: shiftPos(posAtBodyOffset(body, absEnd), lineOffset, offsetShift),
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
      entries.push({ key: trimmed, value: true, span });
      continue;
    }

    const key = trimmed.slice(0, eqIdx).trim();
    if (!key) {
      diagnostics.push(makeError(span.start.line, span.start.column, 'Missing attribute key before "="'));
      continue;
    }
    const rawValSlice = trimmed.slice(eqIdx + 1);
    const valLeadWs = rawValSlice.length - rawValSlice.trimStart().length;
    if (rawValSlice.trim().length === 0) {
      const p = posAtBodyOffset(body, absStart + eqIdx + 1 + valLeadWs);
      diagnostics.push(makeError(p.line, p.column, 'Missing attribute value after "="', lineOffset));
      continue;
    }
    entries.push({ key, value: parseScalarText(rawValSlice), span });
  }
  return entries;
}

/** Consume shared `accTitle`, `accDescr`, `direction` lines; returns true when consumed. */
export function tryParseHeaderDirectiveLine(
  line: LogicalLine,
  body: string,
  bodyLineOffset: number,
  state: HeaderDirectiveState,
  diagnostics: Diagnostic[],
): boolean {
  const toks = line.tokens;
  if (toks.length === 0) return false;
  const head = toks[0].text;

  if (head === 'accTitle' && toks[1]?.text === ':') {
    state.accTitle = toks.length > 2 ? rawSlice(body, toks[2], toks[toks.length - 1]).trim() : '';
    return true;
  }

  if (head === 'accDescr') {
    if (toks[1]?.text === ':') {
      state.accDescr = toks.length > 2 ? rawSlice(body, toks[2], toks[toks.length - 1]).trim() : '';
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
      state.accDescr = rawInner
        .split('\n')
        .map((l) => l.trim())
        .filter((l) => l.length > 0)
        .join('\n');
      return true;
    }
  }

  if (head === 'direction' && toks.length === 2 && VALID_DIRECTIONS.has(toks[1].text)) {
    state.bodyDirection = toks[1].text;
    return true;
  }

  return false;
}

export function formatIdentifier(id: string): string {
  return BARE_IDENT_RE.test(id) ? id : JSON.stringify(id);
}

export function formatScalarValue(value: unknown): string {
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
    return String(value);
  }
  if (typeof value === 'string') {
    if (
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

export function formatAttrBlock(
  attrs: Record<string, unknown> | undefined,
  extraPairs: Array<[string, unknown]> = [],
  skipKeys?: ReadonlySet<string>,
): string {
  const parts: string[] = [];
  for (const [k, v] of extraPairs) {
    if (v !== undefined) parts.push(`${k}=${formatScalarValue(v)}`);
  }
  if (attrs) {
    for (const k of Object.keys(attrs)) {
      if (skipKeys?.has(k) || attrs[k] === undefined) continue;
      const v = attrs[k];
      parts.push(v === true ? k : `${k}=${formatScalarValue(v)}`);
    }
  }
  return parts.length > 0 ? ` [${parts.join(', ')}]` : '';
}

export function deepEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    return a.every((v, i) => deepEqual(v, b[i]));
  }
  const ra = a as Record<string, unknown>;
  const rb = b as Record<string, unknown>;
  const ka = Object.keys(ra).filter((k) => ra[k] !== undefined);
  const kb = Object.keys(rb).filter((k) => rb[k] !== undefined);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.hasOwn(rb, k) && deepEqual(ra[k], rb[k]));
}

export function serializeWithEnvelope(
  envelope: DecodedFence | undefined,
  keyword: string,
  bodyLines: readonly string[],
  eol: '\n' | '\r\n',
  trailingNewline: boolean,
): string {
  const rawBody =
    bodyLines.length === 0
      ? trailingNewline
        ? eol
        : ''
      : bodyLines.join(eol) + (trailingNewline ? eol : '');
  if (envelope) {
    return encodeFence({
      ...envelope,
      keyword,
      body: rawBody,
    });
  }
  return rawBody;
}
