import { createDiagnostic, SPEC_DIAGNOSTIC_CODES } from './diagnostics.ts';
import type { AliasNormalizationResult } from './types.ts';

/** Canonical mapping from Mallard forward aliases to upstream Mermaid keywords. */
export const FORWARD_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  radar: 'radar-beta',
  venn: 'venn-beta',
  treeView: 'treeView-beta',
  treeview: 'treeView-beta',
  wardley: 'wardley-beta',
  fishbone: 'ishikawa',
});

export interface KeywordLocation {
  keyword: string;
  line: number;
  column: number;
  startOffset: number;
  endOffset: number;
}

const KEYWORD_TOKEN_RE = /^([^\s;:{()[\]]+)/;

/** Skip optional YAML frontmatter block starting on line 1 (`---` ... `---`). */
function skipFrontmatter(source: string): { offset: number; line: number } {
  const firstLineEnd = source.indexOf('\n');
  const firstRaw = firstLineEnd === -1 ? source : source.slice(0, firstLineEnd);
  if (firstRaw.replace(/\r$/, '').trim() !== '---' || firstLineEnd === -1) {
    return { offset: 0, line: 1 };
  }
  let pos = firstLineEnd + 1;
  let line = 2;
  while (pos <= source.length) {
    const nextNl = source.indexOf('\n', pos);
    const lineEnd = nextNl === -1 ? source.length : nextNl;
    const content = source.slice(pos, lineEnd).replace(/\r$/, '');
    if (content.trim() === '---') {
      return { offset: nextNl === -1 ? source.length : nextNl + 1, line: line + 1 };
    }
    if (nextNl === -1) break;
    pos = nextNl + 1;
    line += 1;
  }
  return { offset: 0, line: 1 };
}

function advanceCursor(text: string, startLine: number, startCol: number): { line: number; col: number } {
  let line = startLine;
  let col = startCol;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') {
      line += 1;
      col = 1;
    } else {
      col += 1;
    }
  }
  return { line, col };
}

/** Locate the first diagram keyword after optional frontmatter, blank lines, and `%%` comments/directives. */
export function findKeywordLocation(source: string): KeywordLocation | null {
  const start = skipFrontmatter(source);
  let i = start.offset;
  let line = start.line;
  let col = 1;

  while (i < source.length) {
    const ch = source[i];
    if (ch === '\n') {
      i += 1;
      line += 1;
      col = 1;
      continue;
    }
    if (ch === ' ' || ch === '\t' || ch === '\r') {
      i += 1;
      col += 1;
      continue;
    }
    if (source.startsWith('%%{', i)) {
      const close = source.indexOf('}%%', i + 3);
      if (close !== -1) {
        const end = close + 3;
        const next = advanceCursor(source.slice(i, end), line, col);
        i = end;
        line = next.line;
        col = next.col;
        continue;
      }
    }
    if (source.startsWith('%%', i)) {
      const nl = source.indexOf('\n', i);
      i = nl === -1 ? source.length : nl;
      continue;
    }
    const match = KEYWORD_TOKEN_RE.exec(source.slice(i));
    if (!match) return null;
    return {
      keyword: match[1],
      line,
      column: col,
      startOffset: i,
      endOffset: i + match[1].length,
    };
  }
  return null;
}

/** Extract the diagram keyword from `source`, or `''` if absent. */
export function extractDiagramKeyword(source: string): string {
  return findKeywordLocation(source)?.keyword ?? '';
}

/**
 * Normalize a Mallard forward alias keyword to its upstream Mermaid spelling.
 * Emits `W_ALIAS_NOT_UPSTREAM` when rewritten; otherwise returns unchanged source with `alias: null`.
 */
export function normalizeAlias(source: string): AliasNormalizationResult {
  const loc = findKeywordLocation(source);
  if (!loc || !Object.hasOwn(FORWARD_ALIASES, loc.keyword)) {
    return { source, alias: null, diagnostics: [] };
  }
  const upstream = FORWARD_ALIASES[loc.keyword];
  const rewritten = source.slice(0, loc.startOffset) + upstream + source.slice(loc.endOffset);
  return {
    source: rewritten,
    alias: loc.keyword,
    diagnostics: [
      createDiagnostic(
        SPEC_DIAGNOSTIC_CODES.W_ALIAS_NOT_UPSTREAM,
        'warning',
        loc.line,
        loc.column,
        `Forward alias "${loc.keyword}" normalized to upstream keyword "${upstream}".`,
      ),
    ],
  };
}
