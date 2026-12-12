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
import type {
  ArchEdgeIR,
  ArchGroupIR,
  ArchJunctionIR,
  ArchServiceIR,
  ArchitectureIR,
  ArchitectureSystemsParseResult,
} from './types.ts';

const ID_RE = /^[\w](?:[-\w]*\w)?/;
const ICON_RE = /^\(([\w-:]+)\)/;
const QUOTED_RE = /^(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)')/;
const TITLE_RE = /^\[(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([\w ]+))\]/;
const DIR_RE = /^[LRTB]/;

interface ScanCursor {
  src: string;
  pos: number;
}

function skipWs(c: ScanCursor): void {
  while (c.pos < c.src.length && (c.src[c.pos] === ' ' || c.src[c.pos] === '\t')) {
    c.pos++;
  }
}

function eatLiteral(c: ScanCursor, lit: string): boolean {
  skipWs(c);
  if (c.src.startsWith(lit, c.pos)) {
    c.pos += lit.length;
    return true;
  }
  return false;
}

function eatRegex(c: ScanCursor, re: RegExp): RegExpExecArray | null {
  skipWs(c);
  const m = re.exec(c.src.slice(c.pos));
  if (!m) return null;
  c.pos += m[0].length;
  return m;
}

function parseTitleBracket(c: ScanCursor): { title: string; quote?: '"' | "'" } | null {
  const m = eatRegex(c, TITLE_RE);
  if (!m) return null;
  if (m[1] !== undefined) {
    return { title: m[1].replace(/\\"/g, '"').replace(/\\'/g, "'").trim(), quote: '"' };
  }
  if (m[2] !== undefined) {
    return { title: m[2].replace(/\\"/g, '"').replace(/\\'/g, "'").trim(), quote: "'" };
  }
  return { title: (m[3] ?? '').trim() };
}

function parseOptionalIn(c: ScanCursor): { ok: boolean; parent?: string } {
  skipWs(c);
  if (c.pos >= c.src.length) return { ok: true };
  const m = /^in(?=[ \t])/.exec(c.src.slice(c.pos));
  if (!m) return { ok: false };
  c.pos += m[0].length;
  const pid = eatRegex(c, ID_RE);
  if (!pid) return { ok: false };
  skipWs(c);
  return c.pos === c.src.length ? { ok: true, parent: pid[0] } : { ok: false };
}

function validateParent(
  kind: string,
  id: string,
  parent: string | undefined,
  registered: Map<string, 'node' | 'group'>,
): string | null {
  if (registered.has(id)) {
    return `The ${kind} id [${id}] is already in use by another ${registered.get(id)}`;
  }
  if (parent !== undefined) {
    if (parent === id) return `The ${kind} [${id}] cannot be placed within itself`;
    const pKind = registered.get(parent);
    if (!pKind) {
      return `The ${kind} [${id}]'s parent [${parent}] does not exist before this ${kind}`;
    }
    if (pKind === 'node') {
      return `The ${kind} [${id}]'s parent [${parent}] is not a group`;
    }
  }
  return null;
}

function parseArchEdgeLine(code: string): ArchEdgeIR | null {
  const c: ScanCursor = { src: code, pos: 0 };
  const lhsId = eatRegex(c, ID_RE)?.[0];
  if (!lhsId) return null;
  const lhsGroup = eatLiteral(c, '{group}');
  if (!eatLiteral(c, ':')) return null;
  const lhsDir = eatRegex(c, DIR_RE)?.[0] as ArchEdgeIR['lhsDir'] | undefined;
  if (!lhsDir) return null;
  skipWs(c);
  let lhsInto: '<' | '>' | undefined;
  if (c.src[c.pos] === '<' || c.src[c.pos] === '>') {
    lhsInto = c.src[c.pos] as '<' | '>';
    c.pos++;
  }
  let title: string | undefined;
  let titleQuoted: string | undefined;
  if (!eatLiteral(c, '--')) {
    if (!eatLiteral(c, '-')) return null;
    const tb = parseTitleBracket(c);
    if (!tb || !eatLiteral(c, '-')) return null;
    title = tb.title;
    titleQuoted = tb.quote;
  }
  skipWs(c);
  let rhsInto: '<' | '>' | undefined;
  if (c.src[c.pos] === '<' || c.src[c.pos] === '>') {
    rhsInto = c.src[c.pos] as '<' | '>';
    c.pos++;
  }
  const rhsDir = eatRegex(c, DIR_RE)?.[0] as ArchEdgeIR['rhsDir'] | undefined;
  if (!rhsDir || !eatLiteral(c, ':')) return null;
  const rhsId = eatRegex(c, ID_RE)?.[0];
  if (!rhsId) return null;
  const rhsGroup = eatLiteral(c, '{group}');
  skipWs(c);
  if (c.pos !== c.src.length) return null;
  return {
    lhsId,
    ...(lhsGroup ? { lhsGroup: true } : {}),
    lhsDir,
    ...(lhsInto ? { lhsInto } : {}),
    ...(title !== undefined ? { title, ...(titleQuoted ? { titleQuoted } : {}) } : {}),
    ...(rhsInto ? { rhsInto } : {}),
    rhsDir,
    rhsId,
    ...(rhsGroup ? { rhsGroup: true } : {}),
  };
}

function formatArchTitle(title: string, quote?: string): string {
  if (quote === '"') return `["${title.replace(/"/g, '\\"')}"]`;
  if (quote === "'") return `['${title.replace(/'/g, "\\'")}']`;
  return `[${title}]`;
}

export function parseArchitecture(
  source: string,
  preInput?: PreprocessedArchSource,
): ArchitectureSystemsParseResult<ArchitectureIR> {
  const pre = preInput ?? preprocessArchSource(source);
  const diagnostics = [...pre.diagnostics];
  const ir: ArchitectureIR = {
    ...buildBaseIr('architecture', 'architecture-beta', 'architecture-beta', pre.envelope, true),
    groups: [],
    services: [],
    junctions: [],
    archEdges: [],
  };

  const headerIdx = consumeLeadingNonHeader(pre.lines, ir.statements);
  if (headerIdx === -1) {
    diagnostics.push(makeError(1, 1, 'Missing architecture-beta diagram header', pre.bodyLineOffset));
    return { ir, diagnostics };
  }

  const headerLine = pre.lines[headerIdx];
  const { code: headerCode, comment: headerComment } = stripTrailingComment(headerLine.trimmed);
  if (headerCode !== 'architecture-beta') {
    diagnostics.push(
      makeError(
        headerLine.line,
        headerLine.col,
        `Expected 'architecture-beta' header, found '${headerCode}'`,
        pre.bodyLineOffset,
      ),
    );
    return { ir, diagnostics };
  }
  ir.headerLine = headerComment ? `${headerLine.indent}${headerCode} ${headerComment}` : `${headerLine.indent}${headerCode}`;

  const registered = new Map<string, 'node' | 'group'>();
  const nodeParents = new Map<string, string | undefined>();
  let idx = headerIdx + 1;

  while (idx < pre.lines.length) {
    const nextIdx = tryConsumeSharedLine(
      pre.lines,
      idx,
      pre.bodyLineOffset,
      ir,
      diagnostics,
      ir.statements,
      { allowTitle: true, allowAcc: true },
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

    const kwMatch = /^(group|service|junction)(?=[ \t]|$)/.exec(code);
    if (kwMatch) {
      const kw = kwMatch[1];
      const c: ScanCursor = { src: code, pos: kw.length };
      const id = eatRegex(c, ID_RE)?.[0];
      if (!id) {
        err(`Invalid architecture ${kw} identifier`);
        idx++;
        continue;
      }

      if (kw === 'group') {
        const iconMatch = eatRegex(c, ICON_RE);
        const titleInfo = parseTitleBracket(c);
        const inRes = parseOptionalIn(c);
        if (!inRes.ok) {
          err(`Invalid group syntax in '${code}'`);
          idx++;
          continue;
        }
        const bad = validateParent('group', id, inRes.parent, registered);
        if (bad) err(bad);
        registered.set(id, 'group');
        const g: ArchGroupIR = {
          id,
          ...(iconMatch ? { icon: iconMatch[1] } : {}),
          ...(titleInfo ? { title: titleInfo.title, ...(titleInfo.quote ? { titleQuoted: titleInfo.quote } : {}) } : {}),
          ...(inRes.parent ? { in: inRes.parent } : {}),
        };
        const gIdx = ir.groups.push(g) - 1;
        ir.statements.push({ kind: 'archGroup', indent: cur.indent, inlineComment: comment, data: { index: gIdx } });
      } else if (kw === 'service') {
        skipWs(c);
        let icon: string | undefined;
        let iconText: string | undefined;
        const qIcon = QUOTED_RE.exec(c.src.slice(c.pos));
        if (qIcon) {
          c.pos += qIcon[0].length;
          iconText = qIcon[0];
        } else {
          const ic = eatRegex(c, ICON_RE);
          if (ic) icon = ic[1];
        }
        const titleInfo = parseTitleBracket(c);
        const inRes = parseOptionalIn(c);
        if (!inRes.ok) {
          err(`Invalid service syntax in '${code}'`);
          idx++;
          continue;
        }
        const bad = validateParent('service', id, inRes.parent, registered);
        if (bad) err(bad);
        registered.set(id, 'node');
        nodeParents.set(id, inRes.parent);
        const svc: ArchServiceIR = {
          id,
          ...(icon !== undefined ? { icon } : {}),
          ...(iconText !== undefined ? { iconText } : {}),
          ...(titleInfo ? { title: titleInfo.title, ...(titleInfo.quote ? { titleQuoted: titleInfo.quote } : {}) } : {}),
          ...(inRes.parent ? { in: inRes.parent } : {}),
        };
        const sIdx = ir.services.push(svc) - 1;
        ensureNode(ir, id, svc.title ?? id, { kind: 'service', icon: svc.icon, in: svc.in });
        ir.statements.push({ kind: 'archService', indent: cur.indent, inlineComment: comment, data: { index: sIdx } });
      } else {
        const inRes = parseOptionalIn(c);
        if (!inRes.ok) {
          err(`Invalid junction syntax in '${code}'`);
          idx++;
          continue;
        }
        const bad = validateParent('junction', id, inRes.parent, registered);
        if (bad) err(bad);
        registered.set(id, 'node');
        nodeParents.set(id, inRes.parent);
        const junc: ArchJunctionIR = { id, ...(inRes.parent ? { in: inRes.parent } : {}) };
        const jIdx = ir.junctions.push(junc) - 1;
        ensureNode(ir, id, id, { kind: 'junction', in: junc.in });
        ir.statements.push({ kind: 'archJunction', indent: cur.indent, inlineComment: comment, data: { index: jIdx } });
      }
      idx++;
      continue;
    }

    const edge = parseArchEdgeLine(code);
    if (!edge) {
      err(`Unrecognized architecture statement: '${code}'`);
      idx++;
      continue;
    }
    if (registered.get(edge.lhsId) !== 'node') {
      err(`The left-hand id [${edge.lhsId}] is not a declared service or junction`);
    }
    if (registered.get(edge.rhsId) !== 'node') {
      err(`The right-hand id [${edge.rhsId}] is not a declared service or junction`);
    }
    const lhsParent = nodeParents.get(edge.lhsId);
    const rhsParent = nodeParents.get(edge.rhsId);
    if ((edge.lhsGroup || edge.rhsGroup) && lhsParent && rhsParent && lhsParent === rhsParent) {
      err(`Edge with {group} modifier between [${edge.lhsId}] and [${edge.rhsId}] does not cross two groups`);
    }
    const eIdx = ir.archEdges.push(edge) - 1;
    ir.edges.push({
      from: edge.lhsId,
      to: edge.rhsId,
      ...(edge.title !== undefined ? { label: edge.title } : {}),
      attrs: { lhsDir: edge.lhsDir, rhsDir: edge.rhsDir },
    });
    ir.statements.push({ kind: 'archEdge', indent: cur.indent, inlineComment: comment, data: { index: eIdx } });
    idx++;
  }

  return { ir, diagnostics };
}

export function serializeArchitecture(ir: ArchitectureIR): string {
  const out: string[] = [];
  let headerEmitted = false;
  const emitHeader = (): void => {
    if (!headerEmitted) {
      out.push(ir.headerLine || 'architecture-beta');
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
    if (stmt.kind === 'archGroup') {
      const g = ir.groups[Number(stmt.data.index)];
      if (!g) continue;
      let line = `${ind}group ${g.id}`;
      if (g.icon) line += `(${g.icon})`;
      if (g.title !== undefined) line += formatArchTitle(g.title, g.titleQuoted);
      if (g.in) line += ` in ${g.in}`;
      out.push(withComment(line, stmt.inlineComment));
    } else if (stmt.kind === 'archService') {
      const s = ir.services[Number(stmt.data.index)];
      if (!s) continue;
      let line = `${ind}service ${s.id}`;
      if (s.iconText) line += s.iconText;
      else if (s.icon) line += `(${s.icon})`;
      if (s.title !== undefined) line += formatArchTitle(s.title, s.titleQuoted);
      if (s.in) line += ` in ${s.in}`;
      out.push(withComment(line, stmt.inlineComment));
    } else if (stmt.kind === 'archJunction') {
      const j = ir.junctions[Number(stmt.data.index)];
      if (!j) continue;
      const line = `${ind}junction ${j.id}${j.in ? ` in ${j.in}` : ''}`;
      out.push(withComment(line, stmt.inlineComment));
    } else if (stmt.kind === 'archEdge') {
      const e = ir.archEdges[Number(stmt.data.index)];
      if (!e) continue;
      const lhs = `${e.lhsId}${e.lhsGroup ? '{group}' : ''}:${e.lhsDir}`;
      const rhs = `${e.rhsDir}:${e.rhsId}${e.rhsGroup ? '{group}' : ''}`;
      const mid = e.title !== undefined ? `-${formatArchTitle(e.title, e.titleQuoted)}-` : '--';
      const arrow = `${e.lhsInto ?? ''}${mid}${e.rhsInto ?? ''}`;
      out.push(withComment(`${ind}${lhs} ${arrow} ${rhs}`, stmt.inlineComment));
    }
  }
  emitHeader();
  return serializeWithEnvelope(ir, out);
}
