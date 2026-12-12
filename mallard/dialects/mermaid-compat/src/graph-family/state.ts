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
  ClickDecl,
  GenericStatementAST,
  GraphEdgeIR,
  GraphFamilyIR,
  GraphFamilyParseResult,
  GraphNodeIR,
  NoteDecl,
  SubgraphIR,
} from './types.ts';

function isStateIdToken(t: Token): boolean {
  return t.kind === 'word' || t.kind === 'number';
}

function parseStateEndpoint(
  toks: readonly Token[],
  startIdx: number,
  body: string,
): { id: string; isStartEnd: boolean; inlineClasses: string[]; nextIdx: number } | null {
  const first = toks[startIdx];
  if (!first) return null;

  // `[*]`
  if (
    first.text === '[' &&
    toks[startIdx + 1]?.text === '*' &&
    toks[startIdx + 2]?.text === ']' &&
    isAdjacent(first, toks[startIdx + 1]) &&
    isAdjacent(toks[startIdx + 1], toks[startIdx + 2])
  ) {
    let i = startIdx + 3;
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
    return { id: '[*]', isStartEnd: true, inlineClasses, nextIdx: i };
  }

  if (!isStateIdToken(first)) return null;
  let i = startIdx + 1;
  while (
    i < toks.length &&
    isAdjacent(toks[i - 1], toks[i]) &&
    (isStateIdToken(toks[i]) ||
      (toks[i].text === '-' &&
        toks[i + 1] &&
        isAdjacent(toks[i], toks[i + 1]) &&
        isStateIdToken(toks[i + 1])))
  ) {
    i++;
  }
  const id = rawSlice(body, first, toks[i - 1]);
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
    let cEnd = i + 4;
    while (cEnd < toks.length && isAdjacent(toks[cEnd - 1], toks[cEnd]) && isStateIdToken(toks[cEnd])) {
      cEnd++;
    }
    inlineClasses.push(rawSlice(body, toks[i + 3], toks[cEnd - 1]));
    i = cEnd;
  }
  return { id, isStartEnd: false, inlineClasses, nextIdx: i };
}

function parseStateNote(
  lines: readonly { startLine: number; endLine: number; tokens: Token[] }[],
  idx: number,
  body: string,
  lineOffset: number,
  diagnostics: Diagnostic[],
): { note: NoteDecl; consumed: number } | null {
  const toks = lines[idx].tokens;
  if (toks[0]?.text !== 'note') return null;
  const pos1 = toks[1]?.text;
  const pos2 = toks[2]?.text;
  if ((pos1 !== 'left' && pos1 !== 'right') || pos2 !== 'of' || !toks[3]) {
    diagnostics.push(makeError(toks[0].span.start.line, toks[0].span.start.column, 'Invalid state note syntax', lineOffset));
    return { note: { text: '' }, consumed: 1 };
  }
  const position: 'left of' | 'right of' = pos1 === 'left' ? 'left of' : 'right of';
  const target = toks[3].text;
  const colonIdx = toks.findIndex((t, k) => k >= 4 && t.text === ':');
  if (colonIdx !== -1) {
    const text = colonIdx + 1 < toks.length
      ? rawSlice(body, toks[colonIdx + 1], toks[toks.length - 1]).trim()
      : '';
    return { note: { target, position, text, multiline: false }, consumed: 1 };
  }
  // Multiline note ... end note
  const noteLines: string[] = [];
  let j = idx + 1;
  while (j < lines.length) {
    const lt = lines[j].tokens;
    if (lt.length === 2 && lt[0].text === 'end' && lt[1].text === 'note') {
      return {
        note: { target, position, text: noteLines.join('\n'), multiline: true },
        consumed: j - idx + 1,
      };
    }
    noteLines.push(rawSlice(body, lt[0], lt[lt.length - 1]));
    j++;
  }
  diagnostics.push(makeError(toks[0].span.start.line, toks[0].span.start.column, "Unclosed note block (expected 'end note')", lineOffset));
  return { note: { target, position, text: noteLines.join('\n'), multiline: true }, consumed: j - idx };
}

/** Parse Mermaid `stateDiagram` / `stateDiagram-v2` into structured IR. */
export function parseState(source: string, pre?: PreprocessedSource): GraphFamilyParseResult {
  const p = pre ?? preprocessSource(source);
  const { body, bodyLineOffset, comments, diagnostics, envelope, tokens } = p;
  const logicalLines = collectLogicalStatements(tokens, body, true);
  const commentCursor = { index: 0 };

  if (logicalLines.length === 0) {
    diagnostics.push(makeError(1, 1, 'Empty state diagram', bodyLineOffset));
    return { ir: buildEmptyIr('state', 'stateDiagram', envelope), diagnostics };
  }

  let lineIdx = 0;
  const hdr = logicalLines[lineIdx];
  const leadingStatements: GenericStatementAST[] = [];
  flushCommentsUpTo(comments, commentCursor, hdr.startLine - 1, leadingStatements);
  lineIdx++;

  const hToks = hdr.tokens;
  let keyword = 'stateDiagram';
  let familyId: 'state' | 'stateDiagram' = 'state';
  if (
    hToks.length === 3 &&
    hToks[0].text === 'stateDiagram' &&
    hToks[1].text === '-' &&
    hToks[2].text === 'v2' &&
    isAdjacent(hToks[0], hToks[1]) &&
    isAdjacent(hToks[1], hToks[2])
  ) {
    keyword = 'stateDiagram-v2';
    familyId = 'stateDiagram';
  } else if (hToks.length === 1 && hToks[0].text === 'stateDiagram') {
    keyword = 'stateDiagram';
    familyId = 'state';
  } else {
    diagnostics.push(
      makeError(
        hToks[0]?.span.start.line ?? 1,
        hToks[0]?.span.start.column ?? 1,
        `Invalid state diagram header`,
        bodyLineOffset,
      ),
    );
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
  const subgraphMap = new Map<string, SubgraphIR>();
  const compositeStack: Array<{ sg: SubgraphIR; stmts: GenericStatementAST[] }> = [];
  let edgeSeq = 0;

  const currentStmts = (): GenericStatementAST[] =>
    compositeStack.length > 0 ? compositeStack[compositeStack.length - 1].stmts : ir.statements;
  const currentComposite = (): SubgraphIR | undefined =>
    compositeStack.length > 0 ? compositeStack[compositeStack.length - 1].sg : undefined;

  const registerNode = (id: string, span?: typeof hdr.tokens[0]['span']): GraphNodeIR => {
    const node = ensureNode(ir.nodes, nodeMap, id, span ? shiftSpan(span, bodyLineOffset) : undefined);
    const comp = currentComposite();
    if (comp && id !== '[*]' && !subgraphMap.has(id)) {
      node.parentSubgraphId = comp.id;
      if (!comp.nodeIds.includes(id)) comp.nodeIds.push(id);
    }
    return node;
  };

  while (lineIdx < logicalLines.length) {
    const line = logicalLines[lineIdx];
    flushCommentsUpTo(comments, commentCursor, line.startLine - 1, currentStmts());

    const accConsumed = tryParseAccOrTitle(
      logicalLines,
      lineIdx,
      body,
      bodyLineOffset,
      ir,
      diagnostics,
      currentStmts(),
      false,
    );
    if (accConsumed > 0) {
      const inline = takeInlineComment(comments, commentCursor, line.endLine);
      if (inline) currentStmts()[currentStmts().length - 1].inlineComment = inline;
      lineIdx += accConsumed;
      continue;
    }

    const toks = line.tokens;
    const head = toks[0]?.text;
    const inline = takeInlineComment(comments, commentCursor, line.endLine);

    if (head === '}' && toks.length === 1) {
      if (compositeStack.length === 0) {
        diagnostics.push(makeError(toks[0].span.start.line, toks[0].span.start.column, "Unexpected '}' outside composite state", bodyLineOffset));
      } else {
        compositeStack.pop();
      }
      lineIdx++;
      continue;
    }

    if (head === 'hide' && toks[1]?.text === 'empty' && toks[2]?.text === 'description') {
      ir.hideEmptyDescription = true;
      currentStmts().push({ kind: 'hideEmpty', ...(inline ? { inlineComment: inline } : {}), data: {} });
      lineIdx++;
      continue;
    }

    if (head === 'scale' && toks[1]?.kind === 'number' && toks[2]?.text === 'width') {
      ir.scaleWidth = Number(toks[1].text);
      currentStmts().push({ kind: 'scale', ...(inline ? { inlineComment: inline } : {}), data: { width: ir.scaleWidth } });
      lineIdx++;
      continue;
    }

    const dir = tryParseDirection(toks, bodyLineOffset, diagnostics);
    if (dir) {
      if (currentComposite()) currentComposite()!.direction = dir.direction;
      else ir.direction = dir.direction;
      currentStmts().push({ kind: 'direction', ...(inline ? { inlineComment: inline } : {}), data: dir });
      lineIdx++;
      continue;
    }

    const sharedStyle = tryParseSharedStyleStmt(toks, body, bodyLineOffset, diagnostics);
    if (sharedStyle) {
      if (sharedStyle.kind === 'classDef') {
        const decl = sharedStyle.decl as typeof sharedStyle.decl & { rawStyles?: string };
        if (line.terminatedBySemi) {
          decl.rawStyles = `${decl.rawStyles ?? decl.styles.join(',')} ;`.replace(' ;', ';');
        }
        ir.classDefs!.push(sharedStyle.decl);
      }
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

    if (head === 'note') {
      const noteRes = parseStateNote(logicalLines, lineIdx, body, bodyLineOffset, diagnostics);
      if (noteRes) {
        ir.notes!.push(noteRes.note);
        currentStmts().push({
          kind: 'note',
          ...(inline ? { inlineComment: inline } : {}),
          data: noteRes.note as unknown as Record<string, unknown>,
        });
        lineIdx += noteRes.consumed;
        continue;
      }
    }

    if (head === 'click' && toks.length >= 3) {
      const target = toks[1].text;
      let pos = 2;
      let actionKind: ClickDecl['actionKind'] = 'url';
      if (toks[pos]?.text === 'href') {
        actionKind = 'href';
        pos++;
      }
      const actionValue = toks[pos]?.kind === 'string' ? (toks[pos].value ?? toks[pos].text.slice(1, -1)) : (toks[pos]?.text ?? '');
      const tooltip = toks[pos + 1]?.kind === 'string' ? (toks[pos + 1].value ?? toks[pos + 1].text.slice(1, -1)) : undefined;
      const ck: ClickDecl = { target, actionKind, actionValue, ...(tooltip ? { tooltip } : {}) };
      ir.clicks!.push(ck);
      currentStmts().push({ kind: 'click', ...(inline ? { inlineComment: inline } : {}), data: ck as unknown as Record<string, unknown> });
      lineIdx++;
      continue;
    }

    if (head === '--' && toks.length === 1) {
      currentStmts().push({ kind: 'stateDivider', ...(inline ? { inlineComment: inline } : {}), data: {} });
      lineIdx++;
      continue;
    }

    if (head === 'state') {
      const ok = parseStateKeywordStatement(
        toks,
        body,
        bodyLineOffset,
        registerNode,
        subgraphMap,
        ir,
        compositeStack,
        currentStmts,
        inline,
        diagnostics,
      );
      if (ok) {
        lineIdx++;
        continue;
      }
    }

    // Check transition `<src> --> <dst> [: <label>]`
    const arrowIdx = toks.findIndex((t) => t.kind === 'arrow' && t.text === '-->');
    if (arrowIdx > 0) {
      const srcRes = parseStateEndpoint(toks, 0, body);
      const dstRes = srcRes && srcRes.nextIdx === arrowIdx ? parseStateEndpoint(toks, arrowIdx + 1, body) : null;
      if (!srcRes || !dstRes) {
        diagnostics.push(makeError(toks[0].span.start.line, toks[0].span.start.column, 'Invalid state transition endpoints', bodyLineOffset));
        lineIdx++;
        continue;
      }
      let label: string | undefined;
      let remIdx = dstRes.nextIdx;
      if (toks[remIdx]?.text === ':') {
        label = remIdx + 1 < toks.length ? rawSlice(body, toks[remIdx + 1], toks[toks.length - 1]).trim() : '';
        remIdx = toks.length;
      }
      if (remIdx < toks.length) {
        diagnostics.push(makeError(toks[remIdx].span.start.line, toks[remIdx].span.start.column, `Unexpected token '${toks[remIdx].text}' after transition`, bodyLineOffset));
        lineIdx++;
        continue;
      }
      const srcNode = registerNode(srcRes.id, { start: toks[0].span.start, end: toks[arrowIdx - 1].span.end });
      const dstNode = registerNode(dstRes.id, { start: toks[arrowIdx + 1].span.start, end: toks[dstRes.nextIdx - 1].span.end });
      for (const c of srcRes.inlineClasses) addNodeClass(srcNode, c);
      for (const c of dstRes.inlineClasses) addNodeClass(dstNode, c);
      const edge: GraphEdgeIR = {
        id: `e${++edgeSeq}`,
        from: srcRes.id,
        to: dstRes.id,
        weight: 1,
        ...(label !== undefined ? { label } : {}),
        arrow: '-->',
        span: shiftSpan({ start: toks[0].span.start, end: toks[toks.length - 1].span.end }, bodyLineOffset),
      };
      addEdgeToIr(ir.edges, edge);
      currentStmts().push({
        kind: 'stateTransition',
        ...(inline ? { inlineComment: inline } : {}),
        data: {
          from: srcRes.id,
          fromClasses: srcRes.inlineClasses,
          to: dstRes.id,
          toClasses: dstRes.inlineClasses,
          ...(label !== undefined ? { label } : {}),
        },
      });
      lineIdx++;
      continue;
    }

    // Check `<id> : <description>` or bare `<id>[:::cls]`
    const ep = parseStateEndpoint(toks, 0, body);
    if (ep && !ep.isStartEnd) {
      if (ep.nextIdx === toks.length) {
        const node = registerNode(ep.id, { start: toks[0].span.start, end: toks[toks.length - 1].span.end });
        for (const c of ep.inlineClasses) addNodeClass(node, c);
        currentStmts().push({
          kind: 'stateDecl',
          ...(inline ? { inlineComment: inline } : {}),
          data: { id: ep.id, inlineClasses: ep.inlineClasses, form: 'bare' },
        });
        lineIdx++;
        continue;
      }
      if (toks[ep.nextIdx]?.text === ':') {
        const desc = ep.nextIdx + 1 < toks.length
          ? rawSlice(body, toks[ep.nextIdx + 1], toks[toks.length - 1]).trim()
          : '';
        const node = registerNode(ep.id, { start: toks[0].span.start, end: toks[toks.length - 1].span.end });
        node.label = desc;
        for (const c of ep.inlineClasses) addNodeClass(node, c);
        const sg = subgraphMap.get(ep.id);
        if (sg) sg.title = desc;
        currentStmts().push({
          kind: 'stateDecl',
          ...(inline ? { inlineComment: inline } : {}),
          data: { id: ep.id, description: desc, inlineClasses: ep.inlineClasses, form: 'colon' },
        });
        lineIdx++;
        continue;
      }
    }

    diagnostics.push(
      makeError(
        toks[0].span.start.line,
        toks[0].span.start.column,
        `Unrecognized state diagram statement starting with '${toks[0].text}'`,
        bodyLineOffset,
      ),
    );
    lineIdx++;
  }

  if (compositeStack.length > 0) {
    const unclosed = compositeStack[compositeStack.length - 1].sg;
    diagnostics.push(makeError(unclosed.span?.start.line ?? 1, unclosed.span?.start.column ?? 1, `Unclosed composite state '${unclosed.id}'`, 0));
  }

  flushCommentsUpTo(comments, commentCursor, Number.MAX_SAFE_INTEGER, ir.statements);
  return { ir, diagnostics };
}

function parseStateKeywordStatement(
  toks: readonly Token[],
  body: string,
  lineOffset: number,
  registerNode: (id: string, span?: Token['span']) => GraphNodeIR,
  subgraphMap: Map<string, SubgraphIR>,
  ir: GraphFamilyIR,
  compositeStack: Array<{ sg: SubgraphIR; stmts: GenericStatementAST[] }>,
  currentStmts: () => GenericStatementAST[],
  inline: string | undefined,
  diagnostics: Diagnostic[],
): boolean {
  if (toks.length < 2) {
    diagnostics.push(makeError(toks[0].span.start.line, toks[0].span.start.column, "Incomplete 'state' statement", lineOffset));
    return true;
  }

  // `state id <<fork>>` / `<<join>>` / `<<choice>>` or `[[fork]]` / `[[join]]` / `[[choice]]`
  const last = toks[toks.length - 1];
  if (
    toks.length >= 6 &&
    ((toks[toks.length - 5].text === '<' && toks[toks.length - 4].text === '<' && toks[toks.length - 2].text === '>' && last.text === '>') ||
      (toks[toks.length - 5].text === '[' && toks[toks.length - 4].text === '[' && toks[toks.length - 2].text === ']' && last.text === ']'))
  ) {
    const kindWord = toks[toks.length - 3].text;
    if (kindWord === 'fork' || kindWord === 'join' || kindWord === 'choice') {
      const id = rawSlice(body, toks[1], toks[toks.length - 6]).trim();
      const node = registerNode(id, { start: toks[1].span.start, end: toks[toks.length - 6].span.end });
      node.shape = kindWord;
      const bracketed = toks[toks.length - 5].text === '[';
      currentStmts().push({
        kind: 'stateSpecial',
        ...(inline ? { inlineComment: inline } : {}),
        data: { id, shape: kindWord, bracketed },
      });
      return true;
    }
  }

  const hasBrace = last.text === '{';
  const bodyEndIdx = hasBrace ? toks.length - 1 : toks.length;
  const asIdx = toks.findIndex((t, k) => k >= 1 && k < bodyEndIdx && t.text === 'as');

  let id = '';
  let title: string | undefined;
  let form: 'as' | 'bare' | 'colon' = 'bare';
  if (asIdx !== -1 && asIdx + 1 < bodyEndIdx) {
    const descTok = toks[asIdx + 1 === toks.length ? asIdx : 1];
    title = toks[1]?.kind === 'string' && asIdx === 2
      ? (toks[1].value ?? toks[1].text.slice(1, -1))
      : rawSlice(body, descTok, toks[asIdx - 1]).trim();
    id = rawSlice(body, toks[asIdx + 1], toks[bodyEndIdx - 1]).trim();
    form = 'as';
  } else {
    id = rawSlice(body, toks[1], toks[bodyEndIdx - 1]).trim();
  }

  if (hasBrace) {
    const parentSg = compositeStack.length > 0 ? compositeStack[compositeStack.length - 1].sg : undefined;
    const prevNode = ir.nodes.find((n) => n.id === id);
    const sgTitle = title ?? prevNode?.label;
    const sg: SubgraphIR = {
      id,
      ...(sgTitle !== undefined ? { title: sgTitle, titleQuoted: title !== undefined } : {}),
      parentId: parentSg?.id,
      nodeIds: [],
      childSubgraphIds: [],
      kind: 'compositeState',
      span: shiftSpan({ start: toks[0].span.start, end: last.span.end }, lineOffset),
    };
    if (parentSg) parentSg.childSubgraphIds.push(id);
    subgraphMap.set(id, sg);
    ir.subgraphs.push(sg);
    const innerStmts: GenericStatementAST[] = [];
    currentStmts().push({
      kind: 'stateComposite',
      ...(inline ? { inlineComment: inline } : {}),
      data: { subgraph: sg, hasAsTitle: form === 'as', rawTitle: title, statements: innerStmts },
    });
    compositeStack.push({ sg, stmts: innerStmts });
    return true;
  }

  const node = registerNode(id, { start: toks[1].span.start, end: toks[bodyEndIdx - 1].span.end });
  if (title !== undefined) node.label = title;
  currentStmts().push({
    kind: 'stateDecl',
    ...(inline ? { inlineComment: inline } : {}),
    data: { id, ...(title !== undefined ? { description: title } : {}), form },
  });
  return true;
}

function serializeStateStmt(
  stmt: GenericStatementAST,
  indent: string,
  nodeMap: ReadonlyMap<string, GraphNodeIR>,
): string[] {
  const shared = serializeSharedStatement(stmt, indent);
  if (shared !== null) return shared;
  const tail = stmt.inlineComment ? ` ${stmt.inlineComment}` : '';
  switch (stmt.kind) {
    case 'hideEmpty':
      return [`${indent}hide empty description${tail}`];
    case 'scale':
      return [`${indent}scale ${String(stmt.data.width ?? 100)} width${tail}`];
    case 'click': {
      const d = stmt.data as unknown as ClickDecl;
      const act = d.actionKind === 'href' ? `href ${JSON.stringify(d.actionValue)}` : JSON.stringify(d.actionValue);
      const tip = d.tooltip ? ` ${JSON.stringify(d.tooltip)}` : '';
      return [`${indent}click ${d.target} ${act}${tip}${tail}`];
    }
    case 'note': {
      const d = stmt.data as unknown as NoteDecl;
      if (d.multiline) {
        return [`${indent}note ${d.position ?? 'right of'} ${d.target ?? ''}`, ...d.text.split('\n').map((l) => `${indent}  ${l}`), `${indent}end note`];
      }
      return [`${indent}note ${d.position ?? 'right of'} ${d.target ?? ''} : ${d.text}${tail}`];
    }
    case 'stateDivider':
      return [`${indent}--${tail}`];
    case 'stateSpecial': {
      const d = stmt.data as { id: string; shape: string; bracketed?: boolean };
      const marker = d.bracketed ? `[[${d.shape}]]` : `<<${d.shape}>>`;
      return [`${indent}state ${d.id} ${marker}${tail}`];
    }
    case 'stateDecl': {
      const d = stmt.data as { id: string; description?: string; inlineClasses?: string[]; form: string };
      const node = nodeMap.get(d.id);
      const clsSuffix = d.inlineClasses?.length ? d.inlineClasses.map((c) => `:::${c}`).join('') : '';
      if (d.form === 'as') {
        const desc = node?.label ?? d.description ?? '';
        return [`${indent}state ${JSON.stringify(desc)} as ${d.id}${tail}`];
      }
      if (d.form === 'colon') {
        const desc = node?.label ?? d.description ?? '';
        return [`${indent}${d.id}: ${desc}${tail}`];
      }
      return [`${indent}${d.id}${clsSuffix}${tail}`];
    }
    case 'stateTransition': {
      const d = stmt.data as { from: string; fromClasses?: string[]; to: string; toClasses?: string[]; label?: string };
      const lhs = d.from + (d.fromClasses?.length ? d.fromClasses.map((c) => `:::${c}`).join('') : '');
      const rhs = d.to + (d.toClasses?.length ? d.toClasses.map((c) => `:::${c}`).join('') : '');
      const lbl = d.label !== undefined ? `: ${d.label}` : '';
      return [`${indent}${lhs} --> ${rhs}${lbl}${tail}`];
    }
    case 'stateComposite': {
      const sg = stmt.data.subgraph as SubgraphIR;
      const inner = (stmt.data.statements as GenericStatementAST[]) ?? [];
      const header = stmt.data.hasAsTitle && stmt.data.rawTitle !== undefined
        ? `state ${JSON.stringify(stmt.data.rawTitle)} as ${sg.id} {`
        : `state ${sg.id} {`;
      const lines = [`${indent}${header}${tail}`];
      for (const s of inner) lines.push(...serializeStateStmt(s, `${indent}  `, nodeMap));
      lines.push(`${indent}}`);
      return lines;
    }
    default:
      return [];
  }
}

/** Serialize State Diagram IR (`state` / `stateDiagram`) back to Mermaid source. */
export function serializeState(ir: GraphFamilyIR): string {
  const nodeMap = new Map<string, GraphNodeIR>(ir.nodes.map((n) => [n.id, n]));
  const out: string[] = [];
  const beforeHeader = ir.statements.filter((s) => Boolean(s.data?.beforeHeader));
  const bodyStmts = ir.statements.filter((s) => !s.data?.beforeHeader);

  for (const s of beforeHeader) out.push(...serializeStateStmt(s, '', nodeMap));
  const headerComment = ir.meta?.headerComment ? ` ${String(ir.meta.headerComment)}` : '';
  out.push(`${ir.keyword}${headerComment}`);
  for (const s of bodyStmts) out.push(...serializeStateStmt(s, '  ', nodeMap));
  return serializeWithEnvelope(ir, out);
}
