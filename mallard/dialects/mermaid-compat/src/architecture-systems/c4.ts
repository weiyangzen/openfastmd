import {
  buildBaseIr,
  consumeLeadingNonHeader,
  ensureNode,
  makeError,
  preprocessArchSource,
  serializeSharedStmt,
  serializeWithEnvelope,
  splitCommaArgs,
  stripTrailingComment,
  tryConsumeSharedLine,
  unquoteArg,
  withComment,
} from './shared.ts';
import type { PreprocessedArchSource } from './shared.ts';
import type {
  ArchitectureSystemsParseResult,
  C4BoundaryIR,
  C4ElementIR,
  C4IR,
  C4RelIR,
  C4StyleUpdateIR,
} from './types.ts';

const C4_HEADERS = new Set<C4IR['c4Type']>([
  'C4Context',
  'C4Container',
  'C4Component',
  'C4Dynamic',
  'C4Deployment',
]);

const BOUNDARY_MACROS = new Set([
  'Enterprise_Boundary',
  'System_Boundary',
  'Container_Boundary',
  'Boundary',
  'Deployment_Node',
  'Node',
  'Node_L',
  'Node_R',
]);

const ELEMENT_MACROS = new Set([
  'Person',
  'Person_Ext',
  'System',
  'System_Ext',
  'SystemDb',
  'SystemDb_Ext',
  'SystemQueue',
  'SystemQueue_Ext',
  'Container',
  'Container_Ext',
  'ContainerDb',
  'ContainerDb_Ext',
  'ContainerQueue',
  'ContainerQueue_Ext',
  'Component',
  'Component_Ext',
  'ComponentDb',
  'ComponentDb_Ext',
  'ComponentQueue',
  'ComponentQueue_Ext',
]);

const REL_MACROS = new Set([
  'Rel',
  'BiRel',
  'Rel_U',
  'Rel_Up',
  'Rel_D',
  'Rel_Down',
  'Rel_L',
  'Rel_Left',
  'Rel_R',
  'Rel_Right',
  'Rel_Back',
  'RelIndex',
]);

function findBalancedParenEnd(text: string, openIdx: number): number {
  let depth = 0;
  let quote: '"' | "'" | null = null;
  for (let i = openIdx; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') i++;
      else if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function formatC4Arg(currentRaw: string | undefined, value: string): string {
  if (currentRaw !== undefined && unquoteArg(currentRaw) === value) return currentRaw;
  if (/^[A-Za-z_][\w-]*$/.test(value) && currentRaw && !currentRaw.startsWith('"') && !currentRaw.startsWith("'")) {
    return value;
  }
  return `"${value.replace(/"/g, '\\"')}"`;
}

export function parseC4(
  source: string,
  preInput?: PreprocessedArchSource,
): ArchitectureSystemsParseResult<C4IR> {
  const pre = preInput ?? preprocessArchSource(source);
  const diagnostics = [...pre.diagnostics];
  const ir: C4IR = {
    ...buildBaseIr('c4', 'C4Context', 'C4Context', pre.envelope, true),
    c4Type: 'C4Context',
    boundaries: [],
    elements: [],
    rels: [],
    styleUpdates: [],
  };

  const headerIdx = consumeLeadingNonHeader(pre.lines, ir.statements);
  if (headerIdx === -1) {
    diagnostics.push(makeError(1, 1, 'Missing C4 diagram header', pre.bodyLineOffset));
    return { ir, diagnostics };
  }

  const headerLine = pre.lines[headerIdx];
  const { code: headerCode, comment: headerComment } = stripTrailingComment(headerLine.trimmed);
  if (!C4_HEADERS.has(headerCode as C4IR['c4Type'])) {
    diagnostics.push(
      makeError(
        headerLine.line,
        headerLine.col,
        `Invalid C4 diagram header '${headerCode}'`,
        pre.bodyLineOffset,
      ),
    );
    return { ir, diagnostics };
  }
  ir.c4Type = headerCode as C4IR['c4Type'];
  ir.keyword = headerCode;
  ir.headerLine = headerComment
    ? `${headerLine.indent}${headerCode} ${headerComment}`
    : `${headerLine.indent}${headerCode}`;

  const boundaryStack: Array<{ alias: string; line: number; col: number }> = [];
  let idx = headerIdx + 1;

  while (idx < pre.lines.length) {
    const nextIdx = tryConsumeSharedLine(
      pre.lines,
      idx,
      pre.bodyLineOffset,
      ir,
      diagnostics,
      ir.statements,
      { allowTitle: true, allowAcc: true, allowAccDescrSpace: true },
    );
    if (nextIdx !== -1) {
      idx = nextIdx;
      continue;
    }

    const cur = pre.lines[idx];
    const { code, comment } = stripTrailingComment(cur.trimmed);
    const err = (msg: string): void => {
      diagnostics.push(makeError(cur.line, cur.col, msg, pre.bodyLineOffset));
    };

    if (code === '}') {
      if (boundaryStack.length === 0) {
        err("Unexpected '}' outside any C4 boundary");
      } else {
        boundaryStack.pop();
      }
      ir.statements.push({ kind: 'c4BoundaryClose', indent: cur.indent, inlineComment: comment, data: {} });
      idx++;
      continue;
    }

    const dirMatch = /^(?:.*\s)?direction\s+(TB|BT|RL|LR)$/i.exec(code);
    if (dirMatch) {
      ir.direction = dirMatch[1].toUpperCase();
      ir.statements.push({
        kind: 'direction',
        indent: cur.indent,
        inlineComment: comment,
        data: { value: ir.direction, raw: cur.raw },
      });
      idx++;
      continue;
    }

    const macroMatch = /^([A-Za-z_][A-Za-z0-9_]*)\s*\(/.exec(code);
    if (!macroMatch) {
      err(`Unrecognized C4 statement: '${code}'`);
      idx++;
      continue;
    }

    const macro = macroMatch[1];
    let combined = code;
    let endLineIdx = idx;
    let closeParen = findBalancedParenEnd(combined, macroMatch[0].length - 1);
    while (closeParen === -1 && endLineIdx + 1 < pre.lines.length) {
      endLineIdx++;
      const nextPart = stripTrailingComment(pre.lines[endLineIdx].trimmed).code;
      combined += `\n${nextPart}`;
      closeParen = findBalancedParenEnd(combined, macroMatch[0].length - 1);
    }
    if (closeParen === -1) {
      err(`Unclosed '(' in C4 macro '${macro}'`);
      idx = endLineIdx + 1;
      continue;
    }

    const rawArgBody = combined.slice(macroMatch[0].length, closeParen);
    const args = rawArgBody.trim() ? splitCommaArgs(rawArgBody) : [];
    const trailing = combined.slice(closeParen + 1).trim();

    if (BOUNDARY_MACROS.has(macro)) {
      let hasOpenBrace = false;
      let braceSeparateLine = false;
      if (trailing === '{') {
        hasOpenBrace = true;
      } else if (trailing === '') {
        let look = endLineIdx + 1;
        while (look < pre.lines.length && (!pre.lines[look].trimmed || pre.lines[look].trimmed.startsWith('%%'))) {
          look++;
        }
        if (look < pre.lines.length && stripTrailingComment(pre.lines[look].trimmed).code === '{') {
          hasOpenBrace = true;
          braceSeparateLine = true;
          endLineIdx = look;
        }
      } else {
        err(`Unexpected trailing tokens after ${macro}(...): '${trailing}'`);
      }

      if (args.length < 2) {
        err(`${macro} requires at least (alias, label) arguments`);
      }
      if (!hasOpenBrace) {
        err(`${macro} requires an opening '{' block`);
      } else {
        const alias = unquoteArg(args[0] ?? '');
        const label = unquoteArg(args[1] ?? '');
        const parentAlias = boundaryStack.length > 0 ? boundaryStack[boundaryStack.length - 1].alias : 'global';
        const boundary: C4BoundaryIR = { macro, alias, label, parentAlias, args };
        const bIdx = ir.boundaries.push(boundary) - 1;
        boundaryStack.push({ alias, line: cur.line, col: cur.col });
        ir.statements.push({
          kind: 'c4BoundaryOpen',
          indent: cur.indent,
          inlineComment: comment,
          data: { index: bIdx, braceSeparateLine },
        });
      }
      idx = endLineIdx + 1;
      continue;
    }

    if (trailing !== '') {
      err(`Unexpected trailing tokens after ${macro}(...): '${trailing}'`);
      idx = endLineIdx + 1;
      continue;
    }

    if (ELEMENT_MACROS.has(macro)) {
      if (args.length < 2) {
        err(`${macro} requires at least (alias, label) arguments`);
      } else {
        const alias = unquoteArg(args[0]);
        const label = unquoteArg(args[1]);
        const parentAlias = boundaryStack.length > 0 ? boundaryStack[boundaryStack.length - 1].alias : 'global';
        const el: C4ElementIR = { macro, alias, label, parentAlias, args };
        const eIdx = ir.elements.push(el) - 1;
        ensureNode(ir, alias, label, { macro, parentAlias });
        ir.statements.push({ kind: 'c4Element', indent: cur.indent, inlineComment: comment, data: { index: eIdx } });
      }
      idx = endLineIdx + 1;
      continue;
    }

    if (REL_MACROS.has(macro)) {
      const isIndexed = macro === 'RelIndex';
      const minArgs = isIndexed ? 4 : 3;
      if (args.length < minArgs) {
        err(`${macro} requires at least ${minArgs} arguments`);
      } else {
        const from = unquoteArg(args[isIndexed ? 1 : 0]);
        const to = unquoteArg(args[isIndexed ? 2 : 1]);
        const label = unquoteArg(args[isIndexed ? 3 : 2]);
        const rel: C4RelIR = { macro, from, to, label, args };
        const rIdx = ir.rels.push(rel) - 1;
        ir.edges.push({ from, to, label, attrs: { macro } });
        ir.statements.push({ kind: 'c4Rel', indent: cur.indent, inlineComment: comment, data: { index: rIdx } });
      }
      idx = endLineIdx + 1;
      continue;
    }

    if (macro === 'UpdateElementStyle' || macro === 'UpdateRelStyle') {
      const minArgs = macro === 'UpdateElementStyle' ? 1 : 2;
      if (args.length < minArgs) {
        err(`${macro} requires at least ${minArgs} arguments`);
      } else {
        const upd: C4StyleUpdateIR = { macro, args };
        const uIdx = ir.styleUpdates.push(upd) - 1;
        ir.statements.push({ kind: 'c4StyleUpdate', indent: cur.indent, inlineComment: comment, data: { index: uIdx } });
      }
      idx = endLineIdx + 1;
      continue;
    }

    if (macro === 'UpdateLayoutConfig') {
      if (args.length < 1) {
        err('UpdateLayoutConfig requires at least 1 configuration argument');
      } else {
        ir.layoutConfig = args;
        ir.statements.push({ kind: 'c4LayoutConfig', indent: cur.indent, inlineComment: comment, data: {} });
      }
      idx = endLineIdx + 1;
      continue;
    }

    err(`Unsupported C4 macro '${macro}'`);
    idx = endLineIdx + 1;
  }

  for (const unclosed of boundaryStack) {
    diagnostics.push(
      makeError(unclosed.line, unclosed.col, `Unclosed C4 boundary '${unclosed.alias}' missing '}'`, pre.bodyLineOffset),
    );
  }

  return { ir, diagnostics };
}

export function serializeC4(ir: C4IR): string {
  const out: string[] = [];
  let headerEmitted = false;
  const emitHeader = (): void => {
    if (!headerEmitted) {
      out.push(ir.headerLine || ir.c4Type || 'C4Context');
      headerEmitted = true;
    }
  };

  for (const stmt of ir.statements) {
    if (stmt.kind === 'blank' || stmt.kind === 'comment' || stmt.kind === 'directive') {
      out.push(...(serializeSharedStmt(stmt) ?? []));
      continue;
    }
    emitHeader();
    const shared = serializeSharedStmt(stmt);
    if (shared) {
      out.push(...shared);
      continue;
    }
    const ind = stmt.indent ?? '  ';
    if (stmt.kind === 'direction') {
      out.push(typeof stmt.data.raw === 'string' ? stmt.data.raw : `${ind}direction ${ir.direction ?? 'TB'}`);
    } else if (stmt.kind === 'c4BoundaryOpen') {
      const b = ir.boundaries[Number(stmt.data.index)];
      if (!b) continue;
      const args = [...b.args];
      if (args.length >= 2) {
        args[0] = formatC4Arg(args[0], b.alias);
        args[1] = formatC4Arg(args[1], b.label);
      }
      if (stmt.data.braceSeparateLine) {
        out.push(withComment(`${ind}${b.macro}(${args.join(', ')})`, stmt.inlineComment));
        out.push(`${ind}{`);
      } else {
        out.push(withComment(`${ind}${b.macro}(${args.join(', ')}) {`, stmt.inlineComment));
      }
    } else if (stmt.kind === 'c4BoundaryClose') {
      out.push(withComment(`${ind}}`, stmt.inlineComment));
    } else if (stmt.kind === 'c4Element') {
      const el = ir.elements[Number(stmt.data.index)];
      if (!el) continue;
      const args = [...el.args];
      if (args.length >= 2) {
        args[0] = formatC4Arg(args[0], el.alias);
        args[1] = formatC4Arg(args[1], el.label);
      }
      out.push(withComment(`${ind}${el.macro}(${args.join(', ')})`, stmt.inlineComment));
    } else if (stmt.kind === 'c4Rel') {
      const rel = ir.rels[Number(stmt.data.index)];
      if (!rel) continue;
      const args = [...rel.args];
      const off = rel.macro === 'RelIndex' ? 1 : 0;
      if (args.length >= off + 3) {
        args[off] = formatC4Arg(args[off], rel.from);
        args[off + 1] = formatC4Arg(args[off + 1], rel.to);
        args[off + 2] = formatC4Arg(args[off + 2], rel.label);
      }
      out.push(withComment(`${ind}${rel.macro}(${args.join(', ')})`, stmt.inlineComment));
    } else if (stmt.kind === 'c4StyleUpdate') {
      const upd = ir.styleUpdates[Number(stmt.data.index)];
      if (!upd) continue;
      out.push(withComment(`${ind}${upd.macro}(${upd.args.join(', ')})`, stmt.inlineComment));
    } else if (stmt.kind === 'c4LayoutConfig') {
      const args = ir.layoutConfig ?? [];
      out.push(withComment(`${ind}UpdateLayoutConfig(${args.join(', ')})`, stmt.inlineComment));
    }
  }
  emitHeader();
  return serializeWithEnvelope(ir, out);
}
