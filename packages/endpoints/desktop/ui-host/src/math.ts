import type engine from 'katex';
let katex: typeof engine;
export function installMath(runtime: typeof engine) {
  katex = runtime;
}
export async function prepareMath() {
  if (!katex) installMath((await import('katex')).default);
}
import type MarkdownIt from 'markdown-it';

const WHITESPACE_CODES = new Set([0x20, 0x09, 0x0a, 0x0d]);

function isEscaped(src: string, index: number): boolean {
  let backslashes = 0;
  for (let i = index - 1; i >= 0 && src.charCodeAt(i) === 0x5c; i--) {
    backslashes += 1;
  }
  return backslashes % 2 === 1;
}

function isDigit(code: number): boolean {
  return code >= 0x30 && code <= 0x39;
}

function renderTeX(tex: string, displayMode: boolean, escapeHtml: (str: string) => string): string {
  try {
    return katex.renderToString(tex, {
      displayMode,
      throwOnError: false,
      errorColor: '#555555',
      strict: 'ignore',
    });
  } catch {
    return `<code>${escapeHtml(tex)}</code>`;
  }
}

function scanDelimitedInline(src: string, pos: number, max: number, closeDelim: string): number {
  let cursor = pos;
  while (cursor < max) {
    if (src.startsWith(closeDelim, cursor) && !isEscaped(src, cursor)) {
      return cursor;
    }
    cursor += 1;
  }
  return -1;
}

function scanSingleDollarClose(src: string, start: number, max: number): number {
  let cursor = start;
  while (cursor < max) {
    const ch = src.charCodeAt(cursor);
    if (ch === 0x24 && !isEscaped(src, cursor)) {
      if (cursor + 1 < max && src.charCodeAt(cursor + 1) === 0x24) {
        cursor += 2;
        continue;
      }
      const prevCode = src.charCodeAt(cursor - 1);
      const nextCode = cursor + 1 < max ? src.charCodeAt(cursor + 1) : -1;
      if (!WHITESPACE_CODES.has(prevCode) && (nextCode === -1 || !isDigit(nextCode))) {
        return cursor;
      }
    }
    cursor += 1;
  }
  return -1;
}

function parseMathInline(state: any, silent: boolean): boolean {
  const src: string = state.src;
  const pos: number = state.pos;
  const max: number = state.posMax;

  let openDelim = '';
  let closeDelim = '';
  let displayMode = false;

  if (src.startsWith('$$', pos) && !isEscaped(src, pos)) {
    openDelim = '$$';
    closeDelim = '$$';
    displayMode = true;
  } else if (src.startsWith('\\(', pos) && !isEscaped(src, pos)) {
    openDelim = '\\(';
    closeDelim = '\\)';
    displayMode = false;
  } else if (src.startsWith('\\[', pos) && !isEscaped(src, pos)) {
    openDelim = '\\[';
    closeDelim = '\\]';
    displayMode = true;
  } else if (src.charCodeAt(pos) === 0x24 && !isEscaped(src, pos)) {
    if (pos + 1 >= max || WHITESPACE_CODES.has(src.charCodeAt(pos + 1))) {
      return false;
    }
    openDelim = '$';
    closeDelim = '$';
    displayMode = false;
  } else {
    return false;
  }

  const contentStart = pos + openDelim.length;
  const closePos =
    openDelim === '$'
      ? scanSingleDollarClose(src, contentStart, max)
      : scanDelimitedInline(src, contentStart, max, closeDelim);

  if (closePos < 0) {
    return false;
  }

  const content = src.slice(contentStart, closePos);
  if (content.trim().length === 0) {
    return false;
  }

  if (!silent) {
    const token = state.push('math_inline', 'math', 0);
    token.markup = openDelim;
    token.content = content;
    token.meta = { displayMode };
  }

  state.pos = closePos + closeDelim.length;
  return true;
}

function parseMathBlock(state: any, startLine: number, endLine: number, silent: boolean): boolean {
  const pos = state.bMarks[startLine] + state.tShift[startLine];
  const max = state.eMarks[startLine];

  if (pos + 2 > max) {
    return false;
  }

  const firstLine = state.src.slice(pos, max);
  let openDelim = '';
  let closeDelim = '';

  if (firstLine.startsWith('$$')) {
    openDelim = '$$';
    closeDelim = '$$';
  } else if (firstLine.startsWith('\\[')) {
    openDelim = '\\[';
    closeDelim = '\\]';
  } else {
    return false;
  }

  if (silent) {
    return true;
  }

  const afterOpen = firstLine.slice(openDelim.length);
  const sameLineClose = afterOpen.indexOf(closeDelim);
  let nextLine = startLine;
  let content = '';

  if (sameLineClose >= 0 && afterOpen.slice(sameLineClose + closeDelim.length).trim() === '') {
    content = afterOpen.slice(0, sameLineClose).trim();
    nextLine = startLine + 1;
  } else {
    const bodyLines: string[] = [];
    if (afterOpen.trim().length > 0) {
      bodyLines.push(afterOpen);
    }

    let closed = false;
    for (nextLine = startLine + 1; nextLine < endLine; nextLine++) {
      const lineStart = state.bMarks[nextLine] + state.tShift[nextLine];
      const lineEnd = state.eMarks[nextLine];
      const lineText = state.src.slice(lineStart, lineEnd);
      const trimmed = lineText.trim();

      if (trimmed === closeDelim) {
        closed = true;
        nextLine += 1;
        break;
      }

      if (trimmed.endsWith(closeDelim)) {
        const idx = lineText.lastIndexOf(closeDelim);
        const beforeClose = lineText.slice(0, idx);
        if (beforeClose.trim().length > 0) {
          bodyLines.push(beforeClose);
        }
        closed = true;
        nextLine += 1;
        break;
      }

      bodyLines.push(state.src.slice(state.bMarks[nextLine], lineEnd));
    }

    if (!closed) {
      return false;
    }

    content = bodyLines.join('\n').trim();
  }

  state.line = nextLine;
  const token = state.push('math_block', 'math', 0);
  token.block = true;
  token.markup = openDelim;
  token.content = content;
  token.map = [startLine, nextLine];
  return true;
}

export function katexMathPlugin(md: MarkdownIt): void {
  md.inline.ruler.before('escape', 'math_inline', parseMathInline);
  md.block.ruler.before('fence', 'math_block', parseMathBlock, {
    alt: ['paragraph', 'reference', 'blockquote', 'list'],
  });

  md.renderer.rules.math_inline = (tokens, idx) => {
    const token = tokens[idx] as { content: string; meta?: { displayMode?: boolean } };
    return renderTeX(token.content, Boolean(token.meta?.displayMode), md.utils.escapeHtml);
  };

  md.renderer.rules.math_block = (tokens, idx) => {
    const token = tokens[idx] as {
      content: string;
      meta?: { fastmdBlock?: { blockId: number; startLine: number; endLine: number } };
    };
    const rendered = `<div class="math-block">${renderTeX(token.content, true, md.utils.escapeHtml)}</div>`;
    const meta = token.meta?.fastmdBlock;
    if (!meta) {
      return `${rendered}\n`;
    }
    return `<section class="md-block" data-block-id="${meta.blockId}" data-start-line="${meta.startLine}" data-end-line="${meta.endLine}">${rendered}</section>\n`;
  };
}
