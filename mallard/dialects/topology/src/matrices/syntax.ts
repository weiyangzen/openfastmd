import type { MatrixKind, ReorderKind } from '@mallard/core';
import type { SourceSpan } from '@mallard/spec';

/** Canonical matrix kinds accepted by `@mallard/core` and the IR schema. */
export const MATRIX_KINDS: readonly MatrixKind[] = Object.freeze([
  'adjacency',
  'dsm',
  'transition',
  'incidence',
  'attention',
  'alignment',
  'confusion',
]);

/** Keyword-level aliases that select `matrix` and imply a default `MatrixKind`. */
export const MATRIX_KEYWORD_KIND: Readonly<Record<string, MatrixKind>> = Object.freeze({
  matrix: 'adjacency',
  adjMatrix: 'adjacency',
  adjacencyMatrix: 'adjacency',
  dsm: 'dsm',
  dsmMatrix: 'dsm',
  transitionMatrix: 'transition',
  markovMatrix: 'transition',
  incidenceMatrix: 'incidence',
  attentionMatrix: 'attention',
  alignmentMatrix: 'alignment',
  confusionMatrix: 'confusion',
  weightedMatrix: 'adjacency',
});

/** Kind token aliases inside `matrix <kind>` or `kind: <kind>`. */
export const MATRIX_KIND_ALIASES: Readonly<Record<string, MatrixKind>> = Object.freeze({
  adjacency: 'adjacency',
  adj: 'adjacency',
  weighted: 'adjacency',
  dsm: 'dsm',
  transition: 'transition',
  markov: 'transition',
  stochastic: 'transition',
  incidence: 'incidence',
  attention: 'attention',
  alignment: 'alignment',
  confusion: 'confusion',
});

/** Valid matrix reordering directives. */
export const ORDER_KIND_ALIASES: Readonly<Record<string, ReorderKind>> = Object.freeze({
  topological: 'topological',
  topo: 'topological',
  rcm: 'rcm',
  spectral: 'spectral',
  fiedler: 'spectral',
  manual: 'manual',
});

/** Build a 1-based SourceSpan from body coordinates and frontmatter shifts. */
export function makeSpan(
  startOffset: number,
  startLine: number,
  startColumn: number,
  endOffset: number,
  endLine: number,
  endColumn: number,
): SourceSpan {
  return {
    start: { offset: startOffset, line: startLine, column: startColumn },
    end: { offset: endOffset, line: endLine, column: endColumn },
  };
}

/** Split a line into code and trailing `%%` comment outside quoted strings. */
export function splitInlineComment(line: string): {
  code: string;
  commentSpace: string;
  comment: string;
} {
  let quote: '"' | '`' | null = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (quote === '"') {
      if (ch === '\\' && i + 1 < line.length) {
        i += 1;
        continue;
      }
      if (ch === '"') quote = null;
      continue;
    }
    if (quote === '`') {
      if (ch === '\\' && i + 1 < line.length) {
        i += 1;
        continue;
      }
      if (ch === '`' && line[i + 1] === '"') {
        i += 1;
        quote = null;
      }
      continue;
    }
    if (ch === '"' && line[i + 1] === '`') {
      quote = '`';
      i += 1;
      continue;
    }
    if (ch === '"') {
      quote = '"';
      continue;
    }
    if (ch === '%' && line[i + 1] === '%') {
      const rawCode = line.slice(0, i);
      const code = rawCode.replace(/[ \t]+$/, '');
      const commentSpace = rawCode.slice(code.length);
      return { code, commentSpace, comment: line.slice(i) };
    }
  }
  return { code: line, commentSpace: '', comment: '' };
}

/** Unescape a double-quoted string inner slice. */
export function unescapeQuoted(raw: string): string {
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
    else out += next;
  }
  return out;
}

/** Escape a string for double-quoted Mallard syntax. */
export function escapeQuoted(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"')
    .replace(/\n/g, '\\n')
    .replace(/\r/g, '\\r')
    .replace(/\t/g, '\\t');
}

/** Unquote an axis token (`"foo"` -> `foo`) and report whether it was quoted. */
export function unquoteIdentifier(raw: string): { value: string; quoted: boolean } {
  const t = raw.trim();
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) {
    return { value: unescapeQuoted(t.slice(1, -1)), quoted: true };
  }
  return { value: t, quoted: false };
}

/** Format an axis identifier for canonical serialization, quoting when needed. */
export function formatAxisToken(id: string, forceQuote = false): string {
  if (forceQuote || /[\s,[\]()"=`%|:]/.test(id) || id === '') {
    return `"${escapeQuoted(id)}"`;
  }
  return id;
}

/** Format a number cleanly without floating-point representation drift. */
export function formatNumberToken(n: number): string {
  if (Object.is(n, -0)) return '0';
  if (Number.isInteger(n)) return String(n);
  return String(n);
}

/** Parse a finite number literal (`-1`, `0.85`, `+2.5`, `1e-3`), returning `null` if invalid. */
export function parseNumberLiteral(raw: string): number | null {
  const t = raw.trim();
  if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)(?:[eE][+-]?\d+)?$/.test(t)) {
    return null;
  }
  const v = Number(t);
  return Number.isFinite(v) ? v : null;
}

/** Parse an axis list (`[a, b, "c d"]` or `a, b, c`) respecting quotes. */
export function parseAxisListText(raw: string): { items: string[]; closed: boolean } {
  let s = raw.trim();
  let closed = true;
  if (s.startsWith('[')) {
    s = s.slice(1);
    if (s.endsWith(']')) {
      s = s.slice(0, -1);
    } else {
      closed = false;
    }
  }
  const items: string[] = [];
  let cur = '';
  let inQuote = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (inQuote) {
      cur += ch;
      if (ch === '\\' && i + 1 < s.length) {
        cur += s[i + 1];
        i += 1;
      } else if (ch === '"') {
        inQuote = false;
      }
      continue;
    }
    if (ch === '"') {
      inQuote = true;
      cur += ch;
    } else if (ch === ',') {
      const tok = unquoteIdentifier(cur).value;
      if (tok !== '') items.push(tok);
      cur = '';
    } else {
      cur += ch;
    }
  }
  const tail = unquoteIdentifier(cur).value;
  if (tail !== '') items.push(tail);
  return { items, closed };
}

/** Parse `[key=val, ...]` attributes into a plain JSON-serializable map. */
export function parseAttrMap(raw: string): Record<string, unknown> {
  const inner = raw.trim().replace(/^\[/, '').replace(/\]$/, '');
  const attrs: Record<string, unknown> = {};
  const parts: string[] = [];
  let cur = '';
  let inQuote = false;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i];
    if (inQuote) {
      cur += ch;
      if (ch === '\\' && i + 1 < inner.length) {
        cur += inner[i + 1];
        i += 1;
      } else if (ch === '"') {
        inQuote = false;
      }
      continue;
    }
    if (ch === '"') {
      inQuote = true;
      cur += ch;
    } else if (ch === ',') {
      parts.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) parts.push(cur.trim());

  for (const part of parts) {
    if (!part) continue;
    const eq = part.indexOf('=');
    if (eq === -1) {
      attrs[part] = true;
      continue;
    }
    const key = part.slice(0, eq).trim();
    const valRaw = part.slice(eq + 1).trim();
    if (!key) continue;
    if (valRaw === 'true') attrs[key] = true;
    else if (valRaw === 'false') attrs[key] = false;
    else if (valRaw.startsWith('"') && valRaw.endsWith('"')) {
      attrs[key] = unescapeQuoted(valRaw.slice(1, -1));
    } else {
      const num = parseNumberLiteral(valRaw);
      attrs[key] = num !== null ? num : valRaw;
    }
  }
  return attrs;
}

export interface ParsedPipeCell {
  rawInner: string;
  trimmed: string;
  innerStartCol: number;
  innerEndCol: number;
  valueStartCol: number;
  valueEndCol: number;
}

/**
 * Split a dense markdown table line `| c0 | c1 | ... |` into cell descriptors
 * with exact 1-based column positions.
 */
export function splitPipeCells(line: string): {
  indent: string;
  cells: ParsedPipeCell[];
  hasClosingPipe: boolean;
} | null {
  const indentMatch = /^([ \t]*)/.exec(line);
  const indent = indentMatch ? indentMatch[1] : '';
  const firstPipe = line.indexOf('|');
  if (firstPipe === -1) return null;

  const pipePositions: number[] = [];
  let inQuote = false;
  for (let i = firstPipe; i < line.length; i++) {
    const ch = line[i];
    if (inQuote) {
      if (ch === '\\' && i + 1 < line.length) {
        i += 1;
      } else if (ch === '"') {
        inQuote = false;
      }
      continue;
    }
    if (ch === '"') {
      inQuote = true;
    } else if (ch === '|') {
      pipePositions.push(i);
    }
  }

  const trimmedEnd = line.trimEnd();
  const hasClosingPipe =
    pipePositions.length >= 2 && pipePositions[pipePositions.length - 1] === trimmedEnd.length - 1;
  const cells: ParsedPipeCell[] = [];
  const limit = hasClosingPipe ? pipePositions.length - 1 : pipePositions.length;

  for (let p = 0; p < limit; p++) {
    const segStart = pipePositions[p] + 1;
    const segEnd = p + 1 < pipePositions.length ? pipePositions[p + 1] : line.length;
    const rawInner = line.slice(segStart, segEnd);
    const trimmed = rawInner.trim();
    const lead = rawInner.length - rawInner.trimStart().length;
    const trail = rawInner.length - rawInner.trimEnd().length;
    const valStart = trimmed.length > 0 ? segStart + lead : segStart;
    const valEnd = trimmed.length > 0 ? segEnd - trail : segStart;
    cells.push({
      rawInner,
      trimmed,
      innerStartCol: segStart + 1,
      innerEndCol: segEnd + 1,
      valueStartCol: valStart + 1,
      valueEndCol: valEnd + 1,
    });
  }

  return { indent, cells, hasClosingPipe };
}

/** Return true if a dense table row is a Markdown alignment separator (`| --- | :---: |`). */
export function isMarkdownSeparatorRow(cells: readonly ParsedPipeCell[]): boolean {
  return cells.length > 0 && cells.every((c) => /^:?-{2,}:?$/.test(c.trimmed) || c.trimmed === '');
}

/** Return true if a sparse entry line matches `(...) = ...` structurally. */
export function looksLikeSparseLine(trimmedCode: string): boolean {
  return trimmedCode.startsWith('(');
}
