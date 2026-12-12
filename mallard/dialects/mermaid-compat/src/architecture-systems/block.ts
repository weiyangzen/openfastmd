import {
  buildBaseIr,
  consumeLeadingNonHeader,
  ensureNode,
  makeError,
  preprocessArchSource,
  serializeSharedStmt,
  serializeWithEnvelope,
  stripTrailingComment,
  tryConsumeSharedLine,
  withComment,
} from './shared.ts';
import type { PreprocessedArchSource } from './shared.ts';
import type { ArchitectureSystemsParseResult, BlockEdgeIR, BlockIR, BlockItemIR } from './types.ts';

const SHAPE_PAIRS: ReadonlyArray<readonly [string, string, string]> = [
  ['(((', ')))', 'doublecircle'],
  ['((', '))', 'circle'],
  ['([', '])', 'stadium'],
  ['[[', ']]', 'subroutine'],
  ['[(', ')]', 'cylinder'],
  ['[|', '|]', 'block_bar'],
  ['[/', '/]', 'lean_right'],
  ['[\\', '\\]', 'lean_left'],
  ['[/', '\\]', 'trapezoid'],
  ['[\\', '/]', 'inv_trapezoid'],
  ['{{', '}}', 'hexagon'],
  ['{', '}', 'diamond'],
  ['(', ')', 'round'],
  ['>', ']', 'odd'],
  ['[', ']', 'square'],
];

const BLOCK_OPEN_RE = /^block(?::([^\s:\[\](){}]+))?(?:\[("([^"]*)"|`([^`]*)`|([^\]]*))\])?(?::(\d+))?$/;
const ARROW_ONLY_RE = /^(?:[xo<]?--+[-xo>]|[xo<]?==+[=xo>]|[xo<]?-?\.+-[xo>]?|~~[~]+)$/;
const LABELED_EDGE_RE = /^([^\s<>\[\](){}]+)\s+([xo<]?(?:--|==|-\.))\s*(?:"([^"]*)"|"`([^`]*)`")\s*((?:--+[-xo>]|==+[=xo>]|-?\.+-[xo>]?))\s+([^\s<>\[\](){}]+)$/;
const SIMPLE_EDGE_RE = /^([^\s<>\[\](){}]+)\s+([xo<]?(?:--+[-xo>]|==+[=xo>]|-?\.+-[xo>]?|~~[~]+))\s+([^\s<>\[\](){}]+)$/;

function readLabelInside(src: string, start: number, close: string): { label: string; end: number } | null {
  if (src.startsWith('"`', start)) {
    const endTick = src.indexOf('`"', start + 2);
    if (endTick === -1) return null;
    const after = endTick + 2;
    if (!src.startsWith(close, after)) return null;
    return { label: src.slice(start + 2, endTick), end: after + close.length };
  }
  if (src[start] === '"') {
    let i = start + 1;
    while (i < src.length) {
      if (src[i] === '\\') {
        i += 2;
        continue;
      }
      if (src[i] === '"') break;
      i++;
    }
    if (i >= src.length || !src.startsWith(close, i + 1)) return null;
    return { label: src.slice(start + 1, i), end: i + 1 + close.length };
  }
  const closeIdx = src.indexOf(close, start);
  if (closeIdx === -1) return null;
  return { label: src.slice(start, closeIdx), end: closeIdx + close.length };
}

function scanBlockRow(code: string): BlockItemIR[] | null {
  const items: BlockItemIR[] = [];
  let i = 0;
  while (i < code.length) {
    while (i < code.length && (code[i] === ' ' || code[i] === '\t')) i++;
    if (i >= code.length) break;
    const startPos = i;

    const spaceM = /^space(?::(\d+))?(?=$|\s)/.exec(code.slice(i));
    if (spaceM) {
      i += spaceM[0].length;
      const width = spaceM[1] !== undefined ? Number(spaceM[1]) : undefined;
      items.push({
        kind: 'space',
        id: 'space',
        ...(width !== undefined ? { widthInColumns: width } : {}),
        raw: code.slice(startPos, i),
      });
      continue;
    }

    const idM = /^[^\(\[\n\-\)\{\}\s\<\>:]+/.exec(code.slice(i));
    if (!idM) return null;
    const id = idM[0];
    if (id === 'end' || id === 'block' || id === 'columns' || id === 'style' || id === 'class' || id === 'classDef') {
      return null;
    }
    i += id.length;

    let shape: string | undefined;
    let label: string | undefined;
    let directions: string[] | undefined;

    if (code.startsWith('<[', i)) {
      const inner = readLabelInside(code, i + 2, ']>');
      if (!inner) return null;
      const dirM = /^\s*\(\s*([^)]+)\s*\)/.exec(code.slice(inner.end));
      if (!dirM) return null;
      const dirs = dirM[1]
        .split(',')
        .map((d) => d.trim())
        .filter(Boolean);
      if (dirs.length === 0 || !dirs.every((d) => /^(?:left|right|up|down|x|y)$/.test(d))) {
        return null;
      }
      shape = 'block_arrow';
      label = inner.label;
      directions = dirs;
      i = inner.end + dirM[0].length;
    } else {
      for (const [open, close, shapeName] of SHAPE_PAIRS) {
        if (code.startsWith(open, i)) {
          const inner = readLabelInside(code, i + open.length, close);
          if (!inner) return null;
          shape = shapeName;
          label = inner.label;
          i = inner.end;
          break;
        }
      }
    }

    let widthInColumns: number | undefined;
    if (code[i] === ':') {
      const wm = /^:(\d+)(?=$|\s)/.exec(code.slice(i));
      if (!wm) return null;
      widthInColumns = Number(wm[1]);
      i += wm[0].length;
    }

    if (i < code.length && code[i] !== ' ' && code[i] !== '\t') {
      return null;
    }

    items.push({
      kind: 'node',
      id,
      ...(label !== undefined ? { label } : {}),
      ...(shape ? { shape } : {}),
      ...(directions ? { directions } : {}),
      ...(widthInColumns !== undefined ? { widthInColumns } : {}),
      raw: code.slice(startPos, i),
    });
  }
  return items.length > 0 ? items : null;
}

export function parseBlock(
  source: string,
  preInput?: PreprocessedArchSource,
): ArchitectureSystemsParseResult<BlockIR> {
  const pre = preInput ?? preprocessArchSource(source);
  const diagnostics = [...pre.diagnostics];
  const ir: BlockIR = {
    ...buildBaseIr('block', 'block', 'block', pre.envelope, true),
    blocks: [],
    blockEdges: [],
    classDefs: [],
    classAssignments: [],
    styles: [],
  };

  const headerIdx = consumeLeadingNonHeader(pre.lines, ir.statements);
  if (headerIdx === -1) {
    diagnostics.push(makeError(1, 1, 'Missing block diagram header', pre.bodyLineOffset));
    return { ir, diagnostics };
  }

  const headerLine = pre.lines[headerIdx];
  const { code: headerCode, comment: headerComment } = stripTrailingComment(headerLine.trimmed);
  const hdrM = /^(block-beta|block)(?:\s+(.*))?$/.exec(headerCode);
  if (!hdrM) {
    diagnostics.push(
      makeError(
        headerLine.line,
        headerLine.col,
        `Expected 'block' or 'block-beta' header, found '${headerCode}'`,
        pre.bodyLineOffset,
      ),
    );
    return { ir, diagnostics };
  }
  ir.keyword = hdrM[1];
  ir.headerLine = headerComment
    ? `${headerLine.indent}${hdrM[1]} ${headerComment}`
    : `${headerLine.indent}${hdrM[1]}`;

  const declaredIds = new Set<string>();
  const compositeStack: Array<{ item: BlockItemIR; line: number; col: number }> = [];
  const pushItem = (item: BlockItemIR): void => {
    if (compositeStack.length > 0) {
      const top = compositeStack[compositeStack.length - 1].item;
      top.children ??= [];
      top.children.push(item);
    } else {
      ir.blocks.push(item);
    }
  };

  const processBodyLine = (raw: string, trimmed: string, indent: string, line: number, col: number): void => {
    const { code, comment } = stripTrailingComment(trimmed);
    const err = (msg: string): void => {
      diagnostics.push(makeError(line, col, msg, pre.bodyLineOffset));
    };

    if (code === 'end') {
      if (compositeStack.length === 0) {
        err("Unexpected 'end' without matching composite 'block'");
      } else {
        compositeStack.pop();
      }
      ir.statements.push({ kind: 'blockClose', indent, inlineComment: comment, data: {} });
      return;
    }

    const colM = /^columns\s+(auto|\d+)$/.exec(code);
    if (colM) {
      const val: number | 'auto' = colM[1] === 'auto' ? 'auto' : Number(colM[1]);
      if (compositeStack.length > 0) {
        compositeStack[compositeStack.length - 1].item.columns = val;
      } else {
        ir.columns = val;
      }
      ir.statements.push({
        kind: 'blockColumns',
        indent,
        inlineComment: comment,
        data: { value: val, raw },
      });
      return;
    }

    const blockM = BLOCK_OPEN_RE.exec(code);
    if (blockM) {
      const id = blockM[1] ?? `comp_${ir.blocks.length}_${line}`;
      const label = blockM[3] ?? blockM[4] ?? blockM[5];
      const width = blockM[6] !== undefined ? Number(blockM[6]) : undefined;
      declaredIds.add(id);
      ensureNode(ir, id, label ?? id, { composite: true });
      const comp: BlockItemIR = {
        kind: 'composite',
        id,
        ...(label !== undefined ? { label } : {}),
        ...(width !== undefined ? { widthInColumns: width } : {}),
        children: [],
        raw,
      };
      pushItem(comp);
      compositeStack.push({ item: comp, line, col });
      ir.statements.push({ kind: 'blockOpen', indent, inlineComment: comment, data: { raw } });
      return;
    }

    const cdM = /^classDef\s+(DEFAULT|[A-Za-z_]\w*)\s+(.+)$/.exec(code);
    if (cdM) {
      const idx = ir.classDefs.push({ id: cdM[1], styles: cdM[2] }) - 1;
      ir.statements.push({ kind: 'blockClassDef', indent, inlineComment: comment, data: { index: idx, raw } });
      return;
    }

    const clsM = /^class\s+([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)\s+(.+)$/.exec(code);
    if (clsM) {
      for (const tid of clsM[1].split(',').map((s) => s.trim())) {
        declaredIds.add(tid);
      }
      const idx = ir.classAssignments.push({ targets: clsM[1], className: clsM[2] }) - 1;
      ir.statements.push({ kind: 'blockClass', indent, inlineComment: comment, data: { index: idx, raw } });
      return;
    }

    const stM = /^style\s+([A-Za-z_]\w*(?:\s*,\s*[A-Za-z_]\w*)*)\s+(.+)$/.exec(code);
    if (stM) {
      const targets = stM[1].split(',').map((s) => s.trim());
      for (const tid of targets) {
        if (!declaredIds.has(tid)) {
          err(`Style target block '${tid}' does not exist`);
        }
      }
      const idx = ir.styles.push({ targets: stM[1], styles: stM[2] }) - 1;
      ir.statements.push({ kind: 'blockStyle', indent, inlineComment: comment, data: { index: idx, raw } });
      return;
    }

    const labEdgeM = LABELED_EDGE_RE.exec(code);
    const simpEdgeM = labEdgeM ? null : SIMPLE_EDGE_RE.exec(code);
    if (labEdgeM || simpEdgeM) {
      const edge: BlockEdgeIR = labEdgeM
        ? {
            from: labEdgeM[1],
            to: labEdgeM[6],
            arrow: `${labEdgeM[2]}...${labEdgeM[5]}`,
            label: labEdgeM[3] ?? labEdgeM[4] ?? '',
            raw,
          }
        : {
            from: simpEdgeM![1],
            to: simpEdgeM![3],
            arrow: simpEdgeM![2],
            raw,
          };
      declaredIds.add(edge.from);
      declaredIds.add(edge.to);
      ensureNode(ir, edge.from, edge.from);
      ensureNode(ir, edge.to, edge.to);
      const eIdx = ir.blockEdges.push(edge) - 1;
      ir.edges.push({
        from: edge.from,
        to: edge.to,
        ...(edge.label !== undefined ? { label: edge.label } : {}),
        attrs: { arrow: edge.arrow },
      });
      ir.statements.push({ kind: 'blockEdge', indent, inlineComment: comment, data: { index: eIdx } });
      return;
    }

    if (ARROW_ONLY_RE.test(code)) {
      err(`Invalid standalone edge '${code}'`);
      return;
    }

    const rowItems = scanBlockRow(code);
    if (!rowItems) {
      err(`Unrecognized block statement: '${code}'`);
      return;
    }
    for (const item of rowItems) {
      if (item.kind === 'node') {
        declaredIds.add(item.id);
        ensureNode(ir, item.id, item.label ?? item.id, { shape: item.shape ?? 'na' });
      }
      pushItem(item);
    }
    ir.statements.push({ kind: 'blockRow', indent, inlineComment: comment, data: { items: rowItems } });
  };

  if (hdrM[2]?.trim()) {
    processBodyLine(hdrM[2].trim(), hdrM[2].trim(), '  ', headerLine.line, headerLine.col);
  }

  let idx = headerIdx + 1;
  while (idx < pre.lines.length) {
    const nextIdx = tryConsumeSharedLine(
      pre.lines,
      idx,
      pre.bodyLineOffset,
      ir,
      diagnostics,
      ir.statements,
      { allowTitle: false, allowAcc: false },
    );
    if (nextIdx !== -1) {
      idx = nextIdx;
      continue;
    }
    const cur = pre.lines[idx];
    processBodyLine(cur.raw, cur.trimmed, cur.indent, cur.line, cur.col);
    idx++;
  }

  for (const unclosed of compositeStack) {
    diagnostics.push(
      makeError(unclosed.line, unclosed.col, `Unclosed composite block '${unclosed.item.id}' missing 'end'`, pre.bodyLineOffset),
    );
  }

  return { ir, diagnostics };
}

export function serializeBlock(ir: BlockIR): string {
  const out: string[] = [];
  let headerEmitted = false;
  const emitHeader = (): void => {
    if (!headerEmitted) {
      out.push(ir.headerLine || ir.keyword || 'block');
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
    if (stmt.kind === 'blockColumns') {
      out.push(withComment(`${ind}columns ${String(stmt.data.value ?? 1)}`, stmt.inlineComment));
    } else if (stmt.kind === 'blockOpen') {
      out.push(String(stmt.data.raw ?? `${ind}block`));
    } else if (stmt.kind === 'blockClose') {
      out.push(withComment(`${ind}end`, stmt.inlineComment));
    } else if (stmt.kind === 'blockRow') {
      const items = (stmt.data.items as BlockItemIR[] | undefined) ?? [];
      const rowText = items
        .map((item) => {
          if (item.kind === 'node' && item.label !== undefined) {
            const pair = SHAPE_PAIRS.find(([, , s]) => s === item.shape);
            if (pair && !item.raw.includes(item.label)) {
              const w = item.widthInColumns !== undefined ? `:${item.widthInColumns}` : '';
              return `${item.id}${pair[0]}"${item.label}"${pair[1]}${w}`;
            }
          }
          return item.raw;
        })
        .join(' ');
      out.push(withComment(`${ind}${rowText}`, stmt.inlineComment));
    } else if (stmt.kind === 'blockEdge') {
      const e = ir.blockEdges[Number(stmt.data.index)];
      if (e) {
        const line = e.raw.includes(e.from) && e.raw.includes(e.to) && (e.label === undefined || e.raw.includes(e.label))
          ? e.raw
          : `${ind}${e.from} ${e.label !== undefined ? `-- "${e.label}" -->` : e.arrow} ${e.to}`;
        out.push(line);
      }
    } else if (stmt.kind === 'blockClassDef' || stmt.kind === 'blockClass' || stmt.kind === 'blockStyle') {
      out.push(String(stmt.data.raw ?? ''));
    }
  }
  emitHeader();
  return serializeWithEnvelope(ir, out);
}
