import { createDiagnostic, SPEC_DIAGNOSTIC_CODES } from './diagnostics.ts';
import { extractDiagramKeyword } from './keywords.ts';
import type { CommentLine, Diagnostic, LexResult, SourcePos, Token } from './types.ts';

interface BracketEntry {
  open: string;
  expectedClose: string;
  line: number;
  column: number;
}

const CLOSE_FOR: Readonly<Record<string, string>> = { '(': ')', '[': ']', '{': '}' };
const OPEN_SET = new Set(['(', '[', '{']);
const CLOSE_SET = new Set([')', ']', '}']);
const FLOWCHART_KWS = new Set(['flowchart', 'flowchart-v2', 'flowchart-elk', 'graph']);

const WORD_RE = /[\p{L}_][\p{L}\p{N}_]*/uy;
const NUMBER_RE = /[0-9]+(?:\.[0-9]+)?/uy;

// Ordered longest/most-specific first; matches at current offset via sticky /y flag.
const ER_ARROW_RE = /(?:[|o}]{1,2})(?:--+|\.\.+)(?:[|o{]{1,2})/uy;
const CORE_ARROW_RE = /(?:<<-->>|<<->>|<\|--\|>|<\|--+|<\|-\.+|--+\|>|\.\.\|>|<-+\.+->|-\.+->|<-+\.+-|-\.+-|<==+>|={2,}>|=>|={3,}|\*--+|--+\*|<-+>|<-+o|<-+x|<-+|--+>>|-+>>|--+\)|-\)|--+o|--+>|->|-{2,}|<\.\.|\.\.>|~{3,})/uy;
const OX_ARROW_RE = /(?:o--+o|o--+>|o->|o--+|x--+x|x--+>|x--+)/uy;
const SEQ_X_ARROW_RE = /-x/uy;
const ANY_X_ARROW_RE = /--+x/uy;

function isWordBoundaryLeft(source: string, i: number): boolean {
  return i === 0 || /[\s\r\n([{,:;|]/.test(source[i - 1]);
}

function matchArrow(source: string, i: number, isSequence: boolean, hasPrevTokenOnLine: boolean): string | null {
  ER_ARROW_RE.lastIndex = i;
  const er = ER_ARROW_RE.exec(source);
  if (er && (er[0].includes('|') || er[0].includes('{') || er[0].includes('}'))) {
    return er[0];
  }
  if (hasPrevTokenOnLine && i > 0 && (source[i - 1] === ' ' || source[i - 1] === '\t')) {
    OX_ARROW_RE.lastIndex = i;
    const ox = OX_ARROW_RE.exec(source);
    if (ox) return ox[0];
  }
  ANY_X_ARROW_RE.lastIndex = i;
  const longX = ANY_X_ARROW_RE.exec(source);
  CORE_ARROW_RE.lastIndex = i;
  const core = CORE_ARROW_RE.exec(source);
  let best = core ? core[0] : '';
  if (longX && longX[0].length > best.length) best = longX[0];
  if (!best && (isSequence || isWordBoundaryLeft(source, i))) {
    SEQ_X_ARROW_RE.lastIndex = i;
    const sx = SEQ_X_ARROW_RE.exec(source);
    if (sx) best = sx[0];
  }
  return best || null;
}

function unescapeDoubleQuoted(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i];
    if (c !== '\\' || i + 1 >= raw.length) {
      out += c;
      continue;
    }
    const next = raw[i + 1];
    i += 1;
    if (next === 'n') out += '\n';
    else if (next === 'r') out += '\r';
    else if (next === 't') out += '\t';
    else if (next === 'b') out += '\b';
    else if (next === 'f') out += '\f';
    else if (next === 'u' && /^[0-9a-fA-F]{4}/.test(raw.slice(i + 1, i + 5))) {
      out += String.fromCharCode(parseInt(raw.slice(i + 1, i + 5), 16));
      i += 4;
    } else if (next === 'x' && /^[0-9a-fA-F]{2}/.test(raw.slice(i + 1, i + 3))) {
      out += String.fromCharCode(parseInt(raw.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      out += next;
    }
  }
  return out;
}

function unescapeMarkdownString(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i++) {
    if (raw[i] === '\\' && i + 1 < raw.length && (raw[i + 1] === '`' || raw[i + 1] === '"' || raw[i + 1] === '\\')) {
      out += raw[i + 1];
      i += 1;
    } else {
      out += raw[i];
    }
  }
  return out;
}

function hasOpenParenAheadOnLine(source: string, from: number): boolean {
  for (let j = from; j < source.length && source[j] !== '\n'; j++) {
    if (source[j] === '(') return true;
    if (source[j] === '"') {
      j += 1;
      while (j < source.length && source[j] !== '"' && source[j] !== '\n') {
        if (source[j] === '\\') j += 1;
        j += 1;
      }
    }
  }
  return false;
}

function hasRightBracketAheadOnLine(source: string, from: number): boolean {
  for (let j = from; j < source.length && source[j] !== '\n'; j++) {
    if (source[j] === '[') return false;
    if (source[j] === ']') return true;
  }
  return false;
}

/**
 * Shared lexical scanner for Mermaid and Mallard diagram source text.
 * Produces byte-exact UTF-16 spans, unescaped string values, verbatim `%%` / `%%{...}%%`
 * comments, indentation tokens (`indent`/`dedent`), and bracket-matching diagnostics.
 */
export function lex(source: string): LexResult {
  const tokens: Token[] = [];
  const comments: CommentLine[] = [];
  const diagnostics: Diagnostic[] = [];

  const keyword = extractDiagramKeyword(source);
  const isSequence = keyword === 'sequenceDiagram';
  const isMindmap = keyword === 'mindmap';
  const isFlowchart = FLOWCHART_KWS.has(keyword);

  let offset = 0;
  let line = 1;
  let column = 1;
  let atLineStart = true;
  let lineHasArrow = false;
  let lineFirstWord = '';
  let inMessageTail = false;
  const indentStack: number[] = [0];
  const bracketStack: BracketEntry[] = [];

  const pos = (): SourcePos => ({ offset, line, column });

  const advanceChars = (n: number): void => {
    offset += n;
    column += n;
  };

  const advanceOverSlice = (slice: string): void => {
    for (let k = 0; k < slice.length; k++) {
      if (slice[k] === '\n') {
        line += 1;
        column = 1;
      } else {
        column += 1;
      }
    }
    offset += slice.length;
  };

  const emitZeroWidth = (kind: 'indent' | 'dedent'): void => {
    const p = pos();
    tokens.push({ kind, text: '', span: { start: p, end: { ...p } } });
  };

  const resetLineState = (): void => {
    atLineStart = true;
    lineHasArrow = false;
    lineFirstWord = '';
    inMessageTail = false;
  };

  const handleIndentation = (): void => {
    let width = 0;
    while (offset < source.length && (source[offset] === ' ' || source[offset] === '\t')) {
      width += source[offset] === '\t' ? 4 : 1;
      advanceChars(1);
    }
    if (offset >= source.length || source[offset] === '\n' || source[offset] === '\r') {
      atLineStart = false;
      return;
    }
    if (source.startsWith('%%', offset)) {
      atLineStart = false;
      return;
    }
    const top = indentStack[indentStack.length - 1];
    if (width > top) {
      indentStack.push(width);
      emitZeroWidth('indent');
    } else if (width < top) {
      while (indentStack.length > 1 && width < indentStack[indentStack.length - 1]) {
        indentStack.pop();
        emitZeroWidth('dedent');
      }
      if (width > indentStack[indentStack.length - 1]) {
        indentStack.push(width);
      }
    }
    atLineStart = false;
  };

  while (offset < source.length) {
    if (atLineStart) {
      handleIndentation();
      if (offset >= source.length) break;
    }

    const ch = source[offset];
    if (ch === ' ' || ch === '\t') {
      advanceChars(1);
      continue;
    }
    if (ch === '\r') {
      if (source[offset + 1] === '\n') {
        const start = pos();
        offset += 2;
        line += 1;
        column = 1;
        tokens.push({ kind: 'newline', text: '\r\n', span: { start, end: pos() } });
        resetLineState();
      } else {
        advanceChars(1);
      }
      continue;
    }
    if (ch === '\n') {
      const start = pos();
      offset += 1;
      line += 1;
      column = 1;
      tokens.push({ kind: 'newline', text: '\n', span: { start, end: pos() } });
      resetLineState();
      continue;
    }

    if (source.startsWith('%%{', offset)) {
      const start = pos();
      const closeIdx = source.indexOf('}%%', offset + 3);
      if (closeIdx !== -1) {
        const slice = source.slice(offset, closeIdx + 3);
        advanceOverSlice(slice);
        comments.push({ line: start.line, text: slice });
        continue;
      }
    }
    if (source.startsWith('%%', offset)) {
      const start = pos();
      let endIdx = offset + 2;
      while (endIdx < source.length && source[endIdx] !== '\n' && source[endIdx] !== '\r') {
        endIdx += 1;
      }
      const slice = source.slice(offset, endIdx);
      advanceChars(slice.length);
      comments.push({ line: start.line, text: slice });
      continue;
    }

    if (source.startsWith('"`', offset)) {
      const start = pos();
      let i = offset + 2;
      let closed = false;
      while (i < source.length) {
        if (source[i] === '\\' && i + 1 < source.length) {
          i += 2;
          continue;
        }
        if (source[i] === '`' && source[i + 1] === '"') {
          i += 2;
          closed = true;
          break;
        }
        i += 1;
      }
      const text = source.slice(offset, i);
      const inner = closed ? text.slice(2, -2) : text.slice(2);
      advanceOverSlice(text);
      tokens.push({ kind: 'markdownString', text, value: unescapeMarkdownString(inner), span: { start, end: pos() } });
      if (!closed) {
        diagnostics.push(createDiagnostic(SPEC_DIAGNOSTIC_CODES.E_UNCLOSED_STRING, 'error', start.line, start.column, 'Unclosed markdown string'));
      }
      continue;
    }

    if (ch === '"') {
      const start = pos();
      let i = offset + 1;
      let closed = false;
      while (i < source.length) {
        if (source[i] === '\\' && i + 1 < source.length) {
          i += 2;
          continue;
        }
        if (source[i] === '"') {
          i += 1;
          closed = true;
          break;
        }
        i += 1;
      }
      const text = source.slice(offset, i);
      const inner = closed ? text.slice(1, -1) : text.slice(1);
      advanceOverSlice(text);
      tokens.push({ kind: 'string', text, value: unescapeDoubleQuoted(inner), span: { start, end: pos() } });
      if (!closed) {
        diagnostics.push(createDiagnostic(SPEC_DIAGNOSTIC_CODES.E_UNCLOSED_STRING, 'error', start.line, start.column, 'Unclosed string literal'));
      }
      continue;
    }

    const lastTok = tokens[tokens.length - 1];
    const hasPrevOnLine = Boolean(lastTok && lastTok.span.end.line === line && lastTok.kind !== 'newline' && lastTok.kind !== 'indent' && lastTok.kind !== 'dedent');
    const arrow = matchArrow(source, offset, isSequence, hasPrevOnLine);
    if (arrow) {
      const start = pos();
      advanceChars(arrow.length);
      tokens.push({ kind: 'arrow', text: arrow, span: { start, end: pos() } });
      lineHasArrow = true;
      continue;
    }

    NUMBER_RE.lastIndex = offset;
    const numMatch = NUMBER_RE.exec(source);
    if (numMatch) {
      const start = pos();
      advanceChars(numMatch[0].length);
      tokens.push({ kind: 'number', text: numMatch[0], span: { start, end: pos() } });
      continue;
    }

    WORD_RE.lastIndex = offset;
    const wordMatch = WORD_RE.exec(source);
    if (wordMatch) {
      const start = pos();
      const word = wordMatch[0];
      advanceChars(word.length);
      tokens.push({ kind: 'word', text: word, span: { start, end: pos() } });
      if (!lineFirstWord) lineFirstWord = word.toLowerCase();
      continue;
    }

    const start = pos();
    const prev = tokens[tokens.length - 1];
    advanceChars(1);
    tokens.push({ kind: 'punct', text: ch, span: { start, end: pos() } });

    if (isSequence && !inMessageTail && ch === ':' && bracketStack.length === 0) {
      if (lineHasArrow || lineFirstWord === 'note' || lineFirstWord === 'title') {
        inMessageTail = true;
      }
      continue;
    }
    if (inMessageTail) continue;

    if (isFlowchart && ch === '>' && prev?.kind === 'word' && prev.span.start.line === start.line && hasRightBracketAheadOnLine(source, offset)) {
      bracketStack.push({ open: '>', expectedClose: ']', line: start.line, column: start.column });
      continue;
    }

    if (isMindmap && ch === ')' && bracketStack[bracketStack.length - 1]?.expectedClose !== ')' && hasOpenParenAheadOnLine(source, offset)) {
      bracketStack.push({ open: ')', expectedClose: '(', line: start.line, column: start.column });
      continue;
    }

    if (isMindmap && ch === '(' && bracketStack[bracketStack.length - 1]?.open === ')') {
      bracketStack.pop();
      continue;
    }

    if (OPEN_SET.has(ch)) {
      bracketStack.push({ open: ch, expectedClose: CLOSE_FOR[ch], line: start.line, column: start.column });
    } else if (CLOSE_SET.has(ch)) {
      const matchIdx = bracketStack.findLastIndex((b) => b.expectedClose === ch);
      if (matchIdx === -1) {
        diagnostics.push(createDiagnostic(SPEC_DIAGNOSTIC_CODES.E_UNMATCHED_BRACKET, 'error', start.line, start.column, `Unmatched '${ch}'`));
      } else {
        while (bracketStack.length - 1 > matchIdx) {
          const unclosed = bracketStack.pop()!;
          diagnostics.push(createDiagnostic(SPEC_DIAGNOSTIC_CODES.E_UNCLOSED_BRACKET, 'error', unclosed.line, unclosed.column, `Unclosed '${unclosed.open}'`));
        }
        bracketStack.pop();
      }
    }
  }

  while (indentStack.length > 1) {
    indentStack.pop();
    emitZeroWidth('dedent');
  }
  for (const unclosed of bracketStack) {
    diagnostics.push(createDiagnostic(SPEC_DIAGNOSTIC_CODES.E_UNCLOSED_BRACKET, 'error', unclosed.line, unclosed.column, `Unclosed '${unclosed.open}'`));
  }

  return { tokens, comments, diagnostics };
}
