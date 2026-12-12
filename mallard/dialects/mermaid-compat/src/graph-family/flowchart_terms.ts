import type { Diagnostic, Token } from '@mallard/spec';
import { parseJson5Value } from '@mallard/envelope';
import { isAdjacent, makeError, rawSlice } from './shared.ts';
import { CLASSIC_SHAPE_TABLE, isValidFlowchartShapeName } from './shapes.ts';

export interface NodeTermAst {
  id: string;
  shape?: string;
  label?: string;
  rawQuoted?: string;
  labelType?: 'text' | 'markdown';
  quoted?: boolean;
  hasShapeSyntax?: boolean;
  metaSyntax?: boolean;
  metaProps?: Record<string, unknown>;
  inlineClasses?: string[];
}

export interface EdgeOpAst {
  edgeId?: string;
  arrow: string;
  label?: string;
  rawQuoted?: string;
  labelQuoted?: boolean;
  labelType?: 'text' | 'markdown';
  labelStyle: 'none' | 'pipe' | 'inline';
  stroke: 'normal' | 'thick' | 'dotted' | 'invisible';
  bidirectional: boolean;
}

export function parseMetaProps(
  rawInner: string,
  line: number,
  col: number,
  lineOffset: number,
  diagnostics: Diagnostic[],
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const entries: string[] = [];
  let cur = '';
  let inDouble = false;
  let inSingle = false;
  let inBacktick = false;
  let brace = 0;
  let bracket = 0;

  for (let i = 0; i < rawInner.length; i++) {
    const ch = rawInner[i];
    if (ch === '\\' && i + 1 < rawInner.length) {
      cur += ch + rawInner[i + 1];
      i++;
      continue;
    }
    if (!inSingle && !inBacktick && ch === '"') inDouble = !inDouble;
    else if (!inDouble && !inBacktick && ch === "'") inSingle = !inSingle;
    else if (!inDouble && !inSingle && ch === '`') inBacktick = !inBacktick;
    else if (!inDouble && !inSingle && !inBacktick) {
      if (ch === '{') brace++;
      else if (ch === '}' && brace > 0) brace--;
      else if (ch === '[') bracket++;
      else if (ch === ']' && bracket > 0) bracket--;
      else if ((ch === ',' || ch === '\n') && brace === 0 && bracket === 0) {
        if (cur.trim()) entries.push(cur.trim());
        cur = '';
        continue;
      }
    }
    cur += ch;
  }
  if (cur.trim()) entries.push(cur.trim());

  for (const entry of entries) {
    const colonIdx = entry.indexOf(':');
    if (colonIdx === -1) {
      diagnostics.push(makeError(line, col, `Invalid metadata entry '${entry}'`, lineOffset));
      continue;
    }
    const key = entry.slice(0, colonIdx).trim();
    const rawVal = entry.slice(colonIdx + 1).trim();
    if (!key) {
      diagnostics.push(makeError(line, col, 'Empty metadata key in @{ ... }', lineOffset));
      continue;
    }
    if (rawVal.startsWith('"`') && rawVal.endsWith('`"') && rawVal.length >= 4) {
      result[key] = rawVal.slice(2, -2);
      result[`${key}__markdown`] = true;
    } else if (
      (rawVal.startsWith('"') && rawVal.endsWith('"')) ||
      (rawVal.startsWith("'") && rawVal.endsWith("'")) ||
      rawVal === 'true' ||
      rawVal === 'false' ||
      rawVal === 'null' ||
      /^-?[0-9]+(?:\.[0-9]+)?$/.test(rawVal) ||
      rawVal.startsWith('{') ||
      rawVal.startsWith('[')
    ) {
      try {
        result[key] = parseJson5Value(rawVal);
      } catch {
        result[key] = rawVal.slice(1, -1);
      }
    } else {
      result[key] = rawVal;
    }
  }
  return result;
}

function matchBracketPair(
  toks: readonly Token[],
  startIdx: number,
): {
  shape: string;
  closeIdx: number;
  openEndOffset: number;
  closeStartOffset: number;
  innerTokens: Token[];
} | null {
  for (const def of CLASSIC_SHAPE_TABLE) {
    if (startIdx + def.open.length > toks.length) continue;
    let openMatch = true;
    for (let k = 0; k < def.open.length; k++) {
      const t = toks[startIdx + k];
      if (t.text !== def.open[k] || (k > 0 && !isAdjacent(toks[startIdx + k - 1], t))) {
        openMatch = false;
        break;
      }
    }
    if (!openMatch) continue;

    let depth = 1;
    const openEnd = toks[startIdx + def.open.length - 1].span.end.offset;
    for (let j = startIdx + def.open.length; j < toks.length; j++) {
      const tj = toks[j];
      if (def.open.length === 1 && tj.text === def.open) depth++;
      if (j + def.close.length <= toks.length) {
        let closeMatch = true;
        for (let k = 0; k < def.close.length; k++) {
          const tc = toks[j + k];
          if (tc.text !== def.close[k] || (k > 0 && !isAdjacent(toks[j + k - 1], tc))) {
            closeMatch = false;
            break;
          }
        }
        if (closeMatch) {
          if (def.open.length === 1) {
            depth--;
            if (depth > 0) continue;
          }
          return {
            shape: def.shape,
            closeIdx: j + def.close.length,
            openEndOffset: openEnd,
            closeStartOffset: tj.span.start.offset,
            innerTokens: toks.slice(startIdx + def.open.length, j),
          };
        }
      }
    }
  }
  return null;
}

function validateAndExtractLabel(
  innerTokens: readonly Token[],
  openEndOffset: number,
  closeStartOffset: number,
  body: string,
  anchorTok: Token,
  lineOffset: number,
  diagnostics: Diagnostic[],
): { label: string; rawQuoted?: string; labelType: 'text' | 'markdown'; quoted: boolean } {
  if (innerTokens.length === 1) {
    const t = innerTokens[0];
    if (t.kind === 'markdownString') {
      return { label: t.value ?? t.text.slice(2, -2), rawQuoted: t.text, labelType: 'markdown', quoted: true };
    }
    if (t.kind === 'string') {
      return { label: t.text.slice(1, -1), rawQuoted: t.text, labelType: 'text', quoted: true };
    }
  }
  for (const t of innerTokens) {
    if (t.kind === 'string' || t.kind === 'markdownString') {
      diagnostics.push(makeError(t.span.start.line, t.span.start.column, 'Unexpected quoted string inside node or edge label', lineOffset));
      break;
    }
    if (t.kind === 'punct' && (t.text === '(' || t.text === ')' || t.text === '[' || t.text === ']' || t.text === '{' || t.text === '}')) {
      diagnostics.push(makeError(t.span.start.line, t.span.start.column, `Unquoted '${t.text}' is not allowed inside flowchart label`, lineOffset));
      break;
    }
  }
  const raw = body.slice(openEndOffset, closeStartOffset).trim();
  if (!raw && innerTokens.length === 0 && body.slice(openEndOffset, closeStartOffset) === '') {
    diagnostics.push(makeError(anchorTok.span.start.line, anchorTok.span.start.column, 'Empty node label', lineOffset));
  }
  return { label: raw, labelType: 'text', quoted: false };
}

export function isArrowTokenStart(toks: readonly Token[], idx: number): boolean {
  const t = toks[idx];
  if (!t) return false;
  if (t.kind === 'arrow') return true;
  if (t.kind === 'word' && toks[idx + 1]?.text === '@' && isAdjacent(t, toks[idx + 1])) {
    const afterAt = toks[idx + 2];
    if (afterAt && afterAt.kind === 'arrow' && isAdjacent(toks[idx + 1], afterAt)) return true;
  }
  if (t.kind === 'punct' && (t.text === '-' || t.text === '=')) {
    const n = toks[idx + 1];
    if (n && isAdjacent(t, n) && (n.text === '.' || n.text === '=' || n.text === '-')) return true;
  }
  return false;
}

function isNodeIdPart(tok: Token, prev: Token | undefined, next: Token | undefined): boolean {
  if (tok.kind === 'word' || tok.kind === 'number') return true;
  if (tok.kind === 'punct' && tok.text === '-') {
    return Boolean(prev && next && isAdjacent(prev, tok) && isAdjacent(tok, next) && (next.kind === 'word' || next.kind === 'number'));
  }
  return false;
}

export function parseNodeTerm(
  toks: readonly Token[],
  startIdx: number,
  body: string,
  lineOffset: number,
  diagnostics: Diagnostic[],
): { term: NodeTermAst; nextIdx: number } | null {
  const first = toks[startIdx];
  if (!first || (first.kind !== 'word' && first.kind !== 'number')) return null;

  let i = startIdx + 1;
  while (i < toks.length && isAdjacent(toks[i - 1], toks[i]) && isNodeIdPart(toks[i], toks[i - 1], toks[i + 1])) {
    i++;
  }
  const id = rawSlice(body, first, toks[i - 1]);
  const term: NodeTermAst = { id };

  const parseClassModifier = (): boolean => {
    if (
      i + 3 < toks.length &&
      toks[i].text === ':' && toks[i + 1].text === ':' && toks[i + 2].text === ':' &&
      isAdjacent(toks[i], toks[i + 1]) && isAdjacent(toks[i + 1], toks[i + 2]) && isAdjacent(toks[i + 2], toks[i + 3])
    ) {
      let cEnd = i + 4;
      while (cEnd < toks.length && isAdjacent(toks[cEnd - 1], toks[cEnd]) && isNodeIdPart(toks[cEnd], toks[cEnd - 1], toks[cEnd + 1])) {
        cEnd++;
      }
      const clsName = rawSlice(body, toks[i + 3], toks[cEnd - 1]);
      if (!term.inlineClasses) term.inlineClasses = [];
      term.inlineClasses.push(clsName);
      i = cEnd;
      return true;
    }
    return false;
  };

  parseClassModifier();

  if (i + 1 < toks.length && toks[i].text === '@' && toks[i + 1].text === '{' && isAdjacent(toks[i], toks[i + 1])) {
    let depth = 1;
    let j = i + 2;
    while (j < toks.length && depth > 0) {
      if (toks[j].text === '{') depth++;
      else if (toks[j].text === '}') depth--;
      j++;
    }
    if (depth !== 0) {
      diagnostics.push(makeError(toks[i].span.start.line, toks[i].span.start.column, 'Unclosed @{ ... } metadata block', lineOffset));
      return { term, nextIdx: toks.length };
    }
    const closeTok = toks[j - 1];
    const rawInner = body.slice(toks[i + 1].span.end.offset, closeTok.span.start.offset);
    const meta = parseMetaProps(rawInner, toks[i].span.start.line, toks[i].span.start.column, lineOffset, diagnostics);
    if (meta.shape !== undefined) {
      const shapeName = String(meta.shape);
      if (!isValidFlowchartShapeName(shapeName)) {
        diagnostics.push(makeError(toks[i].span.start.line, toks[i].span.start.column, `No such shape: ${shapeName}`, lineOffset));
      }
      term.shape = shapeName;
    }
    if (meta.label !== undefined) {
      term.label = String(meta.label);
      term.labelType = meta.label__markdown ? 'markdown' : 'text';
      term.quoted = true;
    }
    term.metaSyntax = true;
    term.metaProps = meta;
    i = j;
  } else if (i < toks.length) {
    const paired = matchBracketPair(toks, i);
    if (paired) {
      const extracted = validateAndExtractLabel(paired.innerTokens, paired.openEndOffset, paired.closeStartOffset, body, toks[i], lineOffset, diagnostics);
      term.shape = paired.shape;
      term.label = extracted.label;
      if (extracted.rawQuoted !== undefined) term.rawQuoted = extracted.rawQuoted;
      term.labelType = extracted.labelType;
      term.quoted = extracted.quoted;
      term.hasShapeSyntax = true;
      i = paired.closeIdx;
    }
  }

  parseClassModifier();
  return { term, nextIdx: i };
}

function classifyStroke(arrow: string): 'normal' | 'thick' | 'dotted' | 'invisible' {
  if (arrow.includes('~')) return 'invisible';
  if (arrow.includes('=')) return 'thick';
  if (arrow.includes('.')) return 'dotted';
  return 'normal';
}

export function parseEdgeOp(
  toks: readonly Token[],
  startIdx: number,
  body: string,
  lineOffset: number,
  diagnostics: Diagnostic[],
): { op: EdgeOpAst; nextIdx: number } | null {
  let i = startIdx;
  let edgeId: string | undefined;

  if (
    i + 2 < toks.length &&
    toks[i].kind === 'word' && toks[i + 1].text === '@' && toks[i + 2].kind === 'arrow' &&
    isAdjacent(toks[i], toks[i + 1]) && isAdjacent(toks[i + 1], toks[i + 2])
  ) {
    edgeId = toks[i].text;
    i += 2;
  }

  const first = toks[i];
  if (!first) return null;

  if (first.kind === 'arrow') {
    const arrowText = first.text;
    i++;
    if ((arrowText === '--' || arrowText === '==') && i < toks.length && toks[i].text !== '|') {
      const endIdx = toks.findIndex((t, k) => k >= i && t.kind === 'arrow');
      if (endIdx !== -1) {
        const label = body.slice(first.span.end.offset, toks[endIdx].span.start.offset).trim();
        const endArrow = toks[endIdx].text;
        const fullArrow = `${arrowText.slice(0, 2)}${endArrow}`;
        return {
          op: {
            edgeId, arrow: endArrow, label, labelStyle: 'inline', stroke: classifyStroke(fullArrow),
            bidirectional: endArrow.startsWith('<') || endArrow.startsWith('o') || endArrow.startsWith('x'),
          },
          nextIdx: endIdx + 1,
        };
      }
    }

    let label: string | undefined;
    let rawQuoted: string | undefined;
    let labelQuoted = false;
    let labelType: 'text' | 'markdown' = 'text';
    let labelStyle: 'none' | 'pipe' | 'inline' = 'none';
    if (toks[i]?.text === '|') {
      const pipeOpen = toks[i];
      const closePipe = toks.findIndex((t, k) => k > i && t.text === '|');
      if (closePipe === -1) {
        diagnostics.push(makeError(pipeOpen.span.start.line, pipeOpen.span.start.column, 'Unclosed edge label |...|', lineOffset));
        i = toks.length;
      } else {
        const extracted = validateAndExtractLabel(toks.slice(i + 1, closePipe), pipeOpen.span.end.offset, toks[closePipe].span.start.offset, body, pipeOpen, lineOffset, diagnostics);
        label = extracted.label;
        rawQuoted = extracted.rawQuoted;
        labelQuoted = extracted.quoted;
        labelType = extracted.labelType;
        labelStyle = 'pipe';
        i = closePipe + 1;
      }
    }

    return {
      op: {
        edgeId, arrow: arrowText,
        ...(label !== undefined ? { label, rawQuoted, labelQuoted, labelType } : {}),
        labelStyle, stroke: classifyStroke(arrowText),
        bidirectional: arrowText.startsWith('<') || (arrowText.startsWith('o') && arrowText.endsWith('o')) || (arrowText.startsWith('x') && arrowText.endsWith('x')),
      },
      nextIdx: i,
    };
  }

  if (
    (first.text === '-' && toks[i + 1]?.text === '.' && isAdjacent(first, toks[i + 1])) ||
    (first.text === '=' && toks[i + 1]?.text === '=' && isAdjacent(first, toks[i + 1]))
  ) {
    const startOff = toks[i + 1].span.end.offset;
    for (let j = i + 2; j < toks.length; j++) {
      if (toks[j].kind === 'arrow') {
        let labelEnd = toks[j].span.start.offset;
        let fullArrow = toks[j].text;
        if (first.text === '-' && toks[j - 1]?.text === '.' && isAdjacent(toks[j - 1], toks[j])) {
          labelEnd = toks[j - 1].span.start.offset;
          fullArrow = `-.${toks[j].text}`;
        }
        return {
          op: { edgeId, arrow: fullArrow, label: body.slice(startOff, labelEnd).trim(), labelStyle: 'inline', stroke: classifyStroke(fullArrow), bidirectional: false },
          nextIdx: j + 1,
        };
      }
    }
  }

  return null;
}
