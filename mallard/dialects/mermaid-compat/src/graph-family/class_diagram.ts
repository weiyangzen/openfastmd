import type { Diagnostic, Token } from '@mallard/spec';
import {
  addEdgeToIr,
  addNodeClass,
  buildEmptyIr,
  collectLogicalStatements,
  ensureNode,
  flushCommentsUpTo,
  isAdjacent,
  makeError,
  preprocessSource,
  rawSlice,
  serializeSharedStatement,
  serializeWithEnvelope,
  shiftSpan,
  takeInlineComment,
  tryParseAccOrTitle,
  tryParseDirection,
  tryParseSharedStyleStmt,
} from './shared.ts';
import type { PreprocessedSource } from './shared.ts';
import type {
  ClassAssignDecl,
  ClassMemberSpec,
  ClickDecl,
  GenericStatementAST,
  GraphEdgeIR,
  GraphFamilyIR,
  GraphFamilyParseResult,
  GraphNodeIR,
  NoteDecl,
  SubgraphIR,
} from './types.ts';

interface ParsedClassName {
  id: string;
  generic?: string;
  backtick?: boolean;
  inlineClasses: string[];
  label?: string;
  nextIdx: number;
}

const VALID_CLASS_ARROWS: ReadonlySet<string> = new Set([
  '<|--', '--|>', '<|--|>',
  '*--', '--*', '*--*',
  'o--', '--o', 'o--o',
  '<--', '-->', '<-->',
  '--', '..',
  '<..', '..>', '<..>',
  '<|..', '..|>', '<|..|>',
  '*..', '..*',
  'o..', '..o',
  '()--', '--()', '()..', '..()',
]);

function isClassIdPart(t: Token, prev: Token | undefined, next: Token | undefined): boolean {
  if (t.kind === 'word' || t.kind === 'number') return true;
  if (t.kind === 'punct' && (t.text === '-' || t.text === '_')) {
    return Boolean(prev && next && isAdjacent(prev, t) && isAdjacent(t, next) && (next.kind === 'word' || next.kind === 'number'));
  }
  return false;
}

function parseClassRef(
  toks: readonly Token[],
  startIdx: number,
  body: string,
  lineOffset: number,
  diagnostics: Diagnostic[],
): ParsedClassName | null {
  const first = toks[startIdx];
  if (!first) return null;

  let id = '';
  let backtick = false;
  let i = startIdx;

  if (first.kind === 'punct' && first.text === '`') {
    let close = -1;
    for (let j = i + 1; j < toks.length; j++) {
      if (toks[j].kind === 'punct' && toks[j].text === '`') {
        close = j;
        break;
      }
    }
    if (close === -1) {
      diagnostics.push(makeError(first.span.start.line, first.span.start.column, 'Unclosed backtick class name', lineOffset));
      return null;
    }
    id = body.slice(first.span.end.offset, toks[close].span.start.offset);
    backtick = true;
    i = close + 1;
  } else if (first.kind === 'word' || first.kind === 'number') {
    i = startIdx + 1;
    while (i < toks.length && isAdjacent(toks[i - 1], toks[i]) && isClassIdPart(toks[i], toks[i - 1], toks[i + 1])) {
      i++;
    }
    id = rawSlice(body, first, toks[i - 1]);
  } else {
    return null;
  }

  let generic: string | undefined;
  if (i < toks.length && toks[i].text === '~' && isAdjacent(toks[i - 1], toks[i])) {
    let depth = 1;
    let j = i + 1;
    while (j < toks.length && depth > 0) {
      if (toks[j].text === '~') {
        // Check if closing or nested `~`: in `List~List~int~~`, inner `~` before `int` opens, then two `~` close.
        if (toks[j - 1]?.kind === 'word' && toks[j + 1]?.kind === 'word' && isAdjacent(toks[j - 1], toks[j]) && isAdjacent(toks[j], toks[j + 1])) {
          depth++;
        } else {
          depth--;
        }
      }
      j++;
    }
    if (depth === 0) {
      generic = body.slice(toks[i].span.end.offset, toks[j - 1].span.start.offset);
      i = j;
    } else {
      diagnostics.push(makeError(toks[i].span.start.line, toks[i].span.start.column, 'Unclosed generic type ~...~', lineOffset));
    }
  }

  const inlineClasses: string[] = [];
  if (
    i + 3 < toks.length &&
    toks[i].text === ':' &&
    toks[i + 1].text === ':' &&
    toks[i + 2].text === ':' &&
    isAdjacent(toks[i], toks[i + 1]) &&
    isAdjacent(toks[i + 1], toks[i + 2]) &&
    isAdjacent(toks[i + 2], toks[i + 3])
  ) {
    inlineClasses.push(toks[i + 3].text);
    i += 4;
  }

  let label: string | undefined;
  if (i + 2 < toks.length && toks[i].text === '[' && isAdjacent(toks[i - 1], toks[i]) && toks[i + 1].kind === 'string' && toks[i + 2].text === ']') {
    label = toks[i + 1].value ?? toks[i + 1].text.slice(1, -1);
    i += 3;
  }

  return { id, ...(generic !== undefined ? { generic } : {}), ...(backtick ? { backtick } : {}), inlineClasses, ...(label !== undefined ? { label } : {}), nextIdx: i };
}

function matchClassArrow(
  toks: readonly Token[],
  startIdx: number,
  body: string,
): { arrow: string; nextIdx: number } | null {
  const t = toks[startIdx];
  if (!t) return null;

  // Check multi-token adjacent sequence up to 5 tokens (e.g., `< | . . | >`, `( ) --`, `o -- o`, `* --`)
  for (let len = 5; len >= 1; len--) {
    if (startIdx + len > toks.length) continue;
    let adjacent = true;
    for (let k = 1; k < len; k++) {
      if (!isAdjacent(toks[startIdx + k - 1], toks[startIdx + k])) {
        adjacent = false;
        break;
      }
    }
    if (!adjacent) continue;
    const text = rawSlice(body, toks[startIdx], toks[startIdx + len - 1]);
    if (VALID_CLASS_ARROWS.has(text)) {
      return { arrow: text, nextIdx: startIdx + len };
    }
  }
  return null;
}

function parseAnnotationLine(
  toks: readonly Token[],
  body: string,
): { annotation: string; target?: string } | null {
  if (toks[0]?.text !== '<' || toks[1]?.text !== '<' || !isAdjacent(toks[0], toks[1])) return null;
  let close = -1;
  for (let j = 2; j + 1 < toks.length; j++) {
    if (toks[j].text === '>' && toks[j + 1].text === '>' && isAdjacent(toks[j], toks[j + 1])) {
      close = j;
      break;
    }
  }
  if (close === -1) return null;
  const annotation = body.slice(toks[1].span.end.offset, toks[close].span.start.offset).trim();
  const target = close + 2 < toks.length ? rawSlice(body, toks[close + 2], toks[toks.length - 1]).trim() : undefined;
  return { annotation, ...(target ? { target } : {}) };
}

function parseMemberSpec(rawText: string): ClassMemberSpec {
  const trimmed = rawText.trim();
  const vis = /^[+\-#~]/.test(trimmed) ? trimmed[0] : undefined;
  const classifier = /[*$]$/.test(trimmed) ? trimmed[trimmed.length - 1] : undefined;
  const isMethod = trimmed.includes('(') && trimmed.includes(')');
  return { ...(vis ? { visibility: vis } : {}), raw: trimmed, isMethod, ...(classifier ? { classifier } : {}) };
}

/** Parse Mermaid `classDiagram` / `classDiagram-v2` into structured IR. */
export function parseClass(source: string, pre?: PreprocessedSource): GraphFamilyParseResult {
  const p = pre ?? preprocessSource(source);
  const { body, bodyLineOffset, comments, diagnostics, envelope, tokens } = p;
  const logicalLines = collectLogicalStatements(tokens, body, false);
  const commentCursor = { index: 0 };

  if (logicalLines.length === 0) {
    diagnostics.push(makeError(1, 1, 'Empty class diagram', bodyLineOffset));
    return { ir: buildEmptyIr('class', 'classDiagram', envelope), diagnostics };
  }

  let lineIdx = 0;
  const hdr = logicalLines[lineIdx];
  const leadingStatements: GenericStatementAST[] = [];
  flushCommentsUpTo(comments, commentCursor, hdr.startLine - 1, leadingStatements);
  lineIdx++;

  const hToks = hdr.tokens;
  let keyword = 'classDiagram';
  let familyId: 'class' | 'classDiagram' = 'class';
  if (
    hToks.length === 3 &&
    hToks[0].text === 'classDiagram' &&
    hToks[1].text === '-' &&
    hToks[2].text === 'v2' &&
    isAdjacent(hToks[0], hToks[1]) &&
    isAdjacent(hToks[1], hToks[2])
  ) {
    keyword = 'classDiagram-v2';
    familyId = 'classDiagram';
  } else if (hToks.length === 1 && hToks[0].text === 'classDiagram') {
    keyword = 'classDiagram';
    familyId = 'class';
  } else {
    diagnostics.push(makeError(hToks[0]?.span.start.line ?? 1, hToks[0]?.span.start.column ?? 1, 'Invalid classDiagram header', bodyLineOffset));
  }

  const ir = buildEmptyIr(familyId, keyword, envelope);
  ir.classDefs = [];
  ir.styles = [];
  ir.clicks = [];
  ir.notes = [];
  ir.meta = {};

  const headerInline = takeInlineComment(comments, commentCursor, hdr.endLine);
  if (headerInline) ir.meta.headerComment = headerInline;
  if (leadingStatements.length > 0) {
    for (const ls of leadingStatements) ls.data.beforeHeader = true;
    ir.statements.push(...leadingStatements);
  }

  const nodeMap = new Map<string, GraphNodeIR>();
  const blockStack: Array<{
    kind: 'class' | 'namespace';
    id: string;
    stmts: GenericStatementAST[];
    sg?: SubgraphIR;
    node?: GraphNodeIR;
  }> = [];
  let edgeSeq = 0;
  let stmtCount = 0;

  const currentStmts = (): GenericStatementAST[] =>
    blockStack.length > 0 ? blockStack[blockStack.length - 1].stmts : ir.statements;

  const activeNamespace = (): SubgraphIR | undefined => {
    for (let k = blockStack.length - 1; k >= 0; k--) {
      if (blockStack[k].kind === 'namespace') return blockStack[k].sg;
    }
    return undefined;
  };

  const registerClass = (ref: ParsedClassName, span?: Token['span']): GraphNodeIR => {
    const node = ensureNode(ir.nodes, nodeMap, ref.id, span ? shiftSpan(span, bodyLineOffset) : undefined);
    if (ref.label !== undefined) node.label = ref.label;
    if (ref.generic !== undefined) node.attrs = { ...(node.attrs ?? {}), generic: ref.generic };
    for (const c of ref.inlineClasses) addNodeClass(node, c);
    const ns = activeNamespace();
    if (ns) {
      node.parentSubgraphId = ns.id;
      if (!ns.nodeIds.includes(ref.id)) ns.nodeIds.push(ref.id);
    }
    return node;
  };

  while (lineIdx < logicalLines.length) {
    const line = logicalLines[lineIdx];
    flushCommentsUpTo(comments, commentCursor, line.startLine - 1, currentStmts());

    const accConsumed = tryParseAccOrTitle(logicalLines, lineIdx, body, bodyLineOffset, ir, diagnostics, currentStmts(), true);
    if (accConsumed > 0) {
      stmtCount++;
      const inline = takeInlineComment(comments, commentCursor, line.endLine);
      if (inline) currentStmts()[currentStmts().length - 1].inlineComment = inline;
      lineIdx += accConsumed;
      continue;
    }

    const toks = line.tokens;
    const head = toks[0]?.text;
    const inline = takeInlineComment(comments, commentCursor, line.endLine);
    const topBlock = blockStack[blockStack.length - 1];

    if (head === '}' && toks.length === 1) {
      if (blockStack.length === 0) {
        diagnostics.push(makeError(toks[0].span.start.line, toks[0].span.start.column, "Unexpected '}'", bodyLineOffset));
      } else {
        blockStack.pop();
      }
      lineIdx++;
      continue;
    }

    // Inside `class X { ... }` body: annotations or member/method lines
    if (topBlock?.kind === 'class') {
      stmtCount++;
      const ann = parseAnnotationLine(toks, body);
      if (ann && !ann.target) {
        const attrs = (topBlock.node!.attrs ??= {});
        const anns = (Array.isArray(attrs.annotations) ? attrs.annotations : []) as string[];
        anns.push(ann.annotation);
        attrs.annotations = anns;
        topBlock.stmts.push({ kind: 'classAnnotation', ...(inline ? { inlineComment: inline } : {}), data: { annotation: ann.annotation, insideBlock: true } });
        lineIdx++;
        continue;
      }
      const rawMember = rawSlice(body, toks[0], toks[toks.length - 1]).trim();
      const spec = parseMemberSpec(rawMember);
      const attrs = (topBlock.node!.attrs ??= {});
      const list = (Array.isArray(attrs.members) ? attrs.members : []) as ClassMemberSpec[];
      list.push(spec);
      attrs.members = list;
      topBlock.stmts.push({ kind: 'classMemberLine', ...(inline ? { inlineComment: inline } : {}), data: { raw: rawMember, insideBlock: true } });
      lineIdx++;
      continue;
    }

    const dir = tryParseDirection(toks, bodyLineOffset, diagnostics);
    if (dir) {
      stmtCount++;
      ir.direction = dir.direction;
      currentStmts().push({ kind: 'direction', ...(inline ? { inlineComment: inline } : {}), data: dir });
      lineIdx++;
      continue;
    }

    const sharedStyle = head !== 'class' ? tryParseSharedStyleStmt(toks, body, bodyLineOffset, diagnostics) : null;
    if (sharedStyle) {
      stmtCount++;
      if (sharedStyle.kind === 'classDef') ir.classDefs!.push(sharedStyle.decl);
      else if (sharedStyle.kind === 'style') ir.styles!.push(sharedStyle.decl);
      else if (sharedStyle.kind === 'classAssign') {
        for (const t of sharedStyle.decl.targets) {
          const n = nodeMap.get(t);
          if (n) for (const cn of sharedStyle.decl.classNames) addNodeClass(n, cn);
        }
      }
      currentStmts().push({
        kind: sharedStyle.kind,
        ...(inline ? { inlineComment: inline } : {}),
        data: sharedStyle.decl as unknown as Record<string, unknown>,
      });
      lineIdx++;
      continue;
    }

    if (head === 'cssClass' && toks.length >= 3 && toks[1].kind === 'string') {
      stmtCount++;
      const targets = (toks[1].value ?? toks[1].text.slice(1, -1)).split(',').map((s) => s.trim()).filter(Boolean);
      const classNames = rawSlice(body, toks[2], toks[toks.length - 1]).split(',').map((s) => s.trim()).filter(Boolean);
      for (const t of targets) {
        const n = nodeMap.get(t);
        if (n) for (const c of classNames) addNodeClass(n, c);
      }
      const decl: ClassAssignDecl = { targets, classNames, syntax: 'cssClass', quotedTargets: true };
      currentStmts().push({ kind: 'classAssign', ...(inline ? { inlineComment: inline } : {}), data: decl as unknown as Record<string, unknown> });
      lineIdx++;
      continue;
    }

    if (head === 'namespace' && toks.length >= 2) {
      stmtCount++;
      const hasBrace = toks[toks.length - 1].text === '{';
      const nsId = rawSlice(body, toks[1], toks[hasBrace ? toks.length - 2 : toks.length - 1]).trim();
      const sg: SubgraphIR = {
        id: nsId,
        nodeIds: [],
        childSubgraphIds: [],
        kind: 'namespace',
        span: shiftSpan({ start: toks[0].span.start, end: toks[toks.length - 1].span.end }, bodyLineOffset),
      };
      ir.subgraphs.push(sg);
      const innerStmts: GenericStatementAST[] = [];
      currentStmts().push({
        kind: 'classNamespace',
        ...(inline ? { inlineComment: inline } : {}),
        data: { subgraph: sg, statements: innerStmts },
      });
      if (hasBrace) blockStack.push({ kind: 'namespace', id: nsId, stmts: innerStmts, sg });
      lineIdx++;
      continue;
    }

    if (head === 'note') {
      stmtCount++;
      if (toks[1]?.text === 'for' && toks[2] && toks[3]?.kind === 'string') {
        const text = toks[3].value ?? toks[3].text.slice(1, -1);
        const note: NoteDecl = { target: toks[2].text, text, quoted: true };
        ir.notes!.push(note);
        currentStmts().push({ kind: 'note', ...(inline ? { inlineComment: inline } : {}), data: note as unknown as Record<string, unknown> });
      } else if (toks[1]?.kind === 'string') {
        const text = toks[1].value ?? toks[1].text.slice(1, -1);
        const note: NoteDecl = { text, quoted: true };
        ir.notes!.push(note);
        currentStmts().push({ kind: 'note', ...(inline ? { inlineComment: inline } : {}), data: note as unknown as Record<string, unknown> });
      } else {
        diagnostics.push(makeError(toks[0].span.start.line, toks[0].span.start.column, 'Invalid class note syntax', bodyLineOffset));
      }
      lineIdx++;
      continue;
    }

    if ((head === 'link' || head === 'callback' || head === 'click') && toks.length >= 3) {
      stmtCount++;
      const target = toks[1].text;
      let pos = 2;
      let actionKind: ClickDecl['actionKind'] = head === 'callback' ? 'call' : 'url';
      if (head === 'click' && toks[pos]?.text === 'href') {
        actionKind = 'href';
        pos++;
      } else if (head === 'click' && toks[pos]?.text === 'call') {
        actionKind = 'call';
        pos++;
      }
      const actionValue = toks[pos]?.kind === 'string' ? (toks[pos].value ?? toks[pos].text.slice(1, -1)) : (toks[pos]?.text ?? '');
      const tooltip = toks[pos + 1]?.kind === 'string' ? (toks[pos + 1].value ?? toks[pos + 1].text.slice(1, -1)) : undefined;
      const ck: ClickDecl = { target, actionKind, actionValue, ...(tooltip ? { tooltip } : {}) };
      ir.clicks!.push(ck);
      currentStmts().push({
        kind: 'click',
        ...(inline ? { inlineComment: inline } : {}),
        data: { ...ck, keyword: head },
      });
      lineIdx++;
      continue;
    }

    if (head === 'class' && toks.length >= 2) {
      stmtCount++;
      const hasBrace = toks[toks.length - 1].text === '{';
      const endLimit = hasBrace ? toks.length - 1 : toks.length;
      const ref = parseClassRef(toks.slice(0, endLimit), 1, body, bodyLineOffset, diagnostics);
      if (!ref || ref.nextIdx !== endLimit) {
        diagnostics.push(makeError(toks[0].span.start.line, toks[0].span.start.column, 'Invalid class declaration', bodyLineOffset));
        lineIdx++;
        continue;
      }
      const node = registerClass(ref, { start: toks[0].span.start, end: toks[endLimit - 1].span.end });
      const innerStmts: GenericStatementAST[] = [];
      currentStmts().push({
        kind: 'classDecl',
        ...(inline ? { inlineComment: inline } : {}),
        data: { ref, hasBody: hasBrace, statements: innerStmts },
      });
      if (hasBrace) blockStack.push({ kind: 'class', id: ref.id, stmts: innerStmts, node });
      lineIdx++;
      continue;
    }

    const ann = parseAnnotationLine(toks, body);
    if (ann && ann.target) {
      stmtCount++;
      const node = ensureNode(ir.nodes, nodeMap, ann.target, shiftSpan({ start: toks[0].span.start, end: toks[toks.length - 1].span.end }, bodyLineOffset));
      const attrs = (node.attrs ??= {});
      const anns = (Array.isArray(attrs.annotations) ? attrs.annotations : []) as string[];
      anns.push(ann.annotation);
      attrs.annotations = anns;
      currentStmts().push({ kind: 'classAnnotation', ...(inline ? { inlineComment: inline } : {}), data: ann });
      lineIdx++;
      continue;
    }

    // Check `<Class> : <member>` or relation `<C1> ["c1"] <arrow> ["c2"] <C2> [: <label>]`
    const lhs = parseClassRef(toks, 0, body, bodyLineOffset, diagnostics);
    if (lhs) {
      let pos = lhs.nextIdx;
      if (toks[pos]?.text === ':') {
        stmtCount++;
        const node = registerClass(lhs, { start: toks[0].span.start, end: toks[pos - 1].span.end });
        const memberRaw = pos + 1 < toks.length ? rawSlice(body, toks[pos + 1], toks[toks.length - 1]).trim() : '';
        if (!memberRaw) {
          diagnostics.push(makeError(toks[pos].span.start.line, toks[pos].span.start.column, 'Missing class member after :', bodyLineOffset));
        } else {
          const spec = parseMemberSpec(memberRaw);
          const attrs = (node.attrs ??= {});
          const list = (Array.isArray(attrs.members) ? attrs.members : []) as ClassMemberSpec[];
          list.push(spec);
          attrs.members = list;
          currentStmts().push({
            kind: 'classMemberLine',
            ...(inline ? { inlineComment: inline } : {}),
            data: { classId: lhs.id, raw: memberRaw, insideBlock: false },
          });
        }
        lineIdx++;
        continue;
      }

      let leftCard: string | undefined;
      if (toks[pos]?.kind === 'string') {
        leftCard = toks[pos].value ?? toks[pos].text.slice(1, -1);
        pos++;
      }
      const arrowMatch = matchClassArrow(toks, pos, body);
      if (arrowMatch) {
        stmtCount++;
        pos = arrowMatch.nextIdx;
        let rightCard: string | undefined;
        if (toks[pos]?.kind === 'string') {
          rightCard = toks[pos].value ?? toks[pos].text.slice(1, -1);
          pos++;
        }
        const rhs = parseClassRef(toks, pos, body, bodyLineOffset, diagnostics);
        if (!rhs) {
          diagnostics.push(makeError(toks[0].span.start.line, toks[0].span.start.column, 'Missing target class in relation', bodyLineOffset));
          lineIdx++;
          continue;
        }
        pos = rhs.nextIdx;
        let label: string | undefined;
        if (toks[pos]?.text === ':') {
          label = pos + 1 < toks.length ? rawSlice(body, toks[pos + 1], toks[toks.length - 1]).trim() : '';
          pos = toks.length;
        }
        if (pos < toks.length) {
          diagnostics.push(makeError(toks[pos].span.start.line, toks[pos].span.start.column, `Unexpected token '${toks[pos].text}'`, bodyLineOffset));
          lineIdx++;
          continue;
        }
        registerClass(lhs, { start: toks[0].span.start, end: toks[lhs.nextIdx - 1].span.end });
        registerClass(rhs);
        const edge: GraphEdgeIR = {
          id: `e${++edgeSeq}`,
          from: lhs.id,
          to: rhs.id,
          weight: 1,
          ...(label !== undefined ? { label } : {}),
          arrow: arrowMatch.arrow,
          attrs: {
            arrow: arrowMatch.arrow,
            ...(leftCard !== undefined ? { leftCardinality: leftCard } : {}),
            ...(rightCard !== undefined ? { rightCardinality: rightCard } : {}),
          },
          span: shiftSpan({ start: toks[0].span.start, end: toks[toks.length - 1].span.end }, bodyLineOffset),
        };
        addEdgeToIr(ir.edges, edge);
        currentStmts().push({
          kind: 'classRelation',
          ...(inline ? { inlineComment: inline } : {}),
          data: {
            lhs,
            rhs,
            arrow: arrowMatch.arrow,
            ...(leftCard !== undefined ? { leftCard } : {}),
            ...(rightCard !== undefined ? { rightCard } : {}),
            ...(label !== undefined ? { label } : {}),
          },
        });
        lineIdx++;
        continue;
      }
    }

    diagnostics.push(makeError(toks[0].span.start.line, toks[0].span.start.column, `Unrecognized classDiagram statement '${toks[0].text}'`, bodyLineOffset));
    lineIdx++;
  }

  if (stmtCount === 0) {
    diagnostics.push(makeError(hToks[0]?.span.start.line ?? 1, hToks[0]?.span.start.column ?? 1, 'classDiagram requires at least one statement', bodyLineOffset));
  }
  if (blockStack.length > 0) {
    diagnostics.push(makeError(hdr.startLine, 1, `Unclosed block '${blockStack[blockStack.length - 1].id}'`, bodyLineOffset));
  }

  flushCommentsUpTo(comments, commentCursor, Number.MAX_SAFE_INTEGER, ir.statements);
  return { ir, diagnostics };
}

function formatClassRef(ref: ParsedClassName, nodeMap: ReadonlyMap<string, GraphNodeIR>): string {
  const node = nodeMap.get(ref.id);
  const namePart = ref.backtick ? `\`${ref.id}\`` : ref.id;
  const gen = ref.generic !== undefined ? `~${ref.generic}~` : '';
  const cls = ref.inlineClasses.length > 0 ? ref.inlineClasses.map((c) => `:::${c}`).join('') : '';
  const lbl = ref.label !== undefined ? `[${JSON.stringify(node?.label ?? ref.label)}]` : '';
  return `${namePart}${gen}${cls}${lbl}`;
}

function serializeClassStmt(stmt: GenericStatementAST, indent: string, nodeMap: ReadonlyMap<string, GraphNodeIR>): string[] {
  const shared = serializeSharedStatement(stmt, indent);
  if (shared !== null) return shared;
  const tail = stmt.inlineComment ? ` ${stmt.inlineComment}` : '';
  switch (stmt.kind) {
    case 'note': {
      const d = stmt.data as unknown as NoteDecl;
      return d.target
        ? [`${indent}note for ${d.target} ${JSON.stringify(d.text)}${tail}`]
        : [`${indent}note ${JSON.stringify(d.text)}${tail}`];
    }
    case 'click': {
      const d = stmt.data as unknown as ClickDecl & { keyword?: string };
      const kw = d.keyword ?? 'click';
      const tip = d.tooltip !== undefined ? ` ${JSON.stringify(d.tooltip)}` : '';
      return [`${indent}${kw} ${d.target} ${JSON.stringify(d.actionValue)}${tip}${tail}`];
    }
    case 'classAnnotation': {
      const d = stmt.data as { annotation: string; target?: string; insideBlock?: boolean };
      return d.insideBlock ? [`${indent}<<${d.annotation}>>${tail}`] : [`${indent}<<${d.annotation}>> ${d.target ?? ''}${tail}`];
    }
    case 'classMemberLine': {
      const d = stmt.data as { classId?: string; raw: string; insideBlock?: boolean };
      return d.insideBlock ? [`${indent}${d.raw}${tail}`] : [`${indent}${d.classId ?? ''} : ${d.raw}${tail}`];
    }
    case 'classDecl': {
      const d = stmt.data as { ref: ParsedClassName; hasBody: boolean; statements: GenericStatementAST[] };
      const header = `${indent}class ${formatClassRef(d.ref, nodeMap)}`;
      if (!d.hasBody) return [`${header}${tail}`];
      const lines = [`${header} {${tail}`];
      for (const s of d.statements) lines.push(...serializeClassStmt(s, `${indent}  `, nodeMap));
      lines.push(`${indent}}`);
      return lines;
    }
    case 'classNamespace': {
      const sg = stmt.data.subgraph as SubgraphIR;
      const inner = (stmt.data.statements as GenericStatementAST[]) ?? [];
      const lines = [`${indent}namespace ${sg.id} {${tail}`];
      for (const s of inner) lines.push(...serializeClassStmt(s, `${indent}  `, nodeMap));
      lines.push(`${indent}}`);
      return lines;
    }
    case 'classRelation': {
      const d = stmt.data as {
        lhs: ParsedClassName;
        rhs: ParsedClassName;
        arrow: string;
        leftCard?: string;
        rightCard?: string;
        label?: string;
      };
      const lc = d.leftCard !== undefined ? ` ${JSON.stringify(d.leftCard)}` : '';
      const rc = d.rightCard !== undefined ? ` ${JSON.stringify(d.rightCard)}` : '';
      const lbl = d.label !== undefined ? ` : ${d.label}` : '';
      return [`${indent}${formatClassRef(d.lhs, nodeMap)}${lc} ${d.arrow}${rc} ${formatClassRef(d.rhs, nodeMap)}${lbl}${tail}`];
    }
    default:
      return [];
  }
}

/** Serialize Class Diagram IR (`class` / `classDiagram`) back to Mermaid source. */
export function serializeClass(ir: GraphFamilyIR): string {
  const nodeMap = new Map<string, GraphNodeIR>(ir.nodes.map((n) => [n.id, n]));
  const out: string[] = [];
  const beforeHeader = ir.statements.filter((s) => Boolean(s.data?.beforeHeader));
  const bodyStmts = ir.statements.filter((s) => !s.data?.beforeHeader);

  for (const s of beforeHeader) out.push(...serializeClassStmt(s, '', nodeMap));
  const headerComment = ir.meta?.headerComment ? ` ${String(ir.meta.headerComment)}` : '';
  out.push(`${ir.keyword}${headerComment}`);
  for (const s of bodyStmts) out.push(...serializeClassStmt(s, '  ', nodeMap));
  return serializeWithEnvelope(ir, out);
}
