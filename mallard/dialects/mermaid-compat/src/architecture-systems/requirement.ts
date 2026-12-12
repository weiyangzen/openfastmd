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
  unquoteArg,
  withComment,
} from './shared.ts';
import type { PreprocessedArchSource } from './shared.ts';
import type {
  ArchitectureSystemsParseResult,
  RequirementDefIR,
  RequirementElementIR,
  RequirementIR,
  RequirementRelIR,
} from './types.ts';

const REQ_TYPES = new Map<string, string>([
  ['requirement', 'requirement'],
  ['functionalrequirement', 'functionalRequirement'],
  ['interfacerequirement', 'interfaceRequirement'],
  ['performancerequirement', 'performanceRequirement'],
  ['physicalrequirement', 'physicalRequirement'],
  ['designconstraint', 'designConstraint'],
]);

const RISKS = new Set(['low', 'medium', 'high']);
const VERIFY_METHODS = new Set(['analysis', 'demonstration', 'inspection', 'test']);
const REL_TYPES = new Set(['contains', 'copies', 'derives', 'satisfies', 'verifies', 'refines', 'traces']);

const DEF_OPEN_RE = /^(requirement|functionalRequirement|interfaceRequirement|performanceRequirement|physicalRequirement|designConstraint|element)\s+("([^"]*)"|[^\s:{]+)(?:\s*:::\s*([\w-]+))?\s*(\{)?$/i;
const FWD_REL_RE = /^("[^"]*"|[^\s<-]+)\s*-\s*([A-Za-z]+)\s*->\s*("[^"]*"|[^\s<-]+)$/;
const REV_REL_RE = /^("[^"]*"|[^\s<-]+)\s*<-\s*([A-Za-z]+)\s*-\s*("[^"]*"|[^\s<-]+)$/;

function stripHashOrPctComment(raw: string): { code: string; comment?: string } {
  const pct = stripTrailingComment(raw);
  let inDouble = false;
  for (let i = 0; i < pct.code.length; i++) {
    const ch = pct.code[i];
    if (ch === '"') inDouble = !inDouble;
    else if (!inDouble && (ch === '#' || ch === '%')) {
      return {
        code: pct.code.slice(0, i).replace(/[ \t]+$/, ''),
        comment: raw.slice(i),
      };
    }
  }
  return pct;
}

function parseFieldValue(raw: string): { ok: boolean; value: string } {
  const t = raw.trim();
  if (!t) return { ok: false, value: '' };
  if (t.startsWith('"')) {
    if (!t.endsWith('"') || t.length < 2) return { ok: false, value: '' };
    return { ok: true, value: t.slice(1, -1) };
  }
  if (/[:{}\<\>=]/.test(t)) return { ok: false, value: '' };
  return { ok: true, value: t };
}

export function parseRequirement(
  source: string,
  preInput?: PreprocessedArchSource,
): ArchitectureSystemsParseResult<RequirementIR> {
  const pre = preInput ?? preprocessArchSource(source);
  const diagnostics = [...pre.diagnostics];
  const ir: RequirementIR = {
    ...buildBaseIr('requirement', 'requirementDiagram', 'requirementDiagram', pre.envelope, true),
    requirements: [],
    elements: [],
    relationships: [],
    classDefs: [],
    classAssignments: [],
    styles: [],
  };

  const headerIdx = consumeLeadingNonHeader(pre.lines, ir.statements, true);
  if (headerIdx === -1) {
    diagnostics.push(makeError(1, 1, 'Missing requirementDiagram header', pre.bodyLineOffset));
    return { ir, diagnostics };
  }

  const headerLine = pre.lines[headerIdx];
  const { code: headerCode, comment: headerComment } = stripHashOrPctComment(headerLine.trimmed);
  if (headerCode.toLowerCase() !== 'requirementdiagram') {
    diagnostics.push(
      makeError(
        headerLine.line,
        headerLine.col,
        `Expected 'requirementDiagram' header, found '${headerCode}'`,
        pre.bodyLineOffset,
      ),
    );
    return { ir, diagnostics };
  }
  ir.keyword = headerCode;
  ir.headerLine = headerComment
    ? `${headerLine.indent}${headerCode} ${headerComment}`
    : `${headerLine.indent}${headerCode}`;

  let idx = headerIdx + 1;
  while (idx < pre.lines.length) {
    const nextIdx = tryConsumeSharedLine(
      pre.lines,
      idx,
      pre.bodyLineOffset,
      ir,
      diagnostics,
      ir.statements,
      { allowTitle: false, allowAcc: true, allowHashComment: true },
    );
    if (nextIdx !== -1) {
      idx = nextIdx;
      continue;
    }

    const cur = pre.lines[idx];
    const { code, comment } = stripHashOrPctComment(cur.trimmed);
    const err = (msg: string, line = cur.line, col = cur.col): void => {
      diagnostics.push(makeError(line, col, msg, pre.bodyLineOffset));
    };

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

    const defMatch = DEF_OPEN_RE.exec(code);
    if (defMatch) {
      const rawKind = defMatch[1];
      const isElement = rawKind.toLowerCase() === 'element';
      const quoted = defMatch[3] !== undefined;
      const name = quoted ? defMatch[3] : defMatch[2];
      const inlineCls = defMatch[4];
      let hasBrace = defMatch[5] === '{';
      let j = idx + 1;
      if (!hasBrace) {
        while (j < pre.lines.length && (!pre.lines[j].trimmed || pre.lines[j].trimmed.startsWith('%%'))) {
          j++;
        }
        if (j < pre.lines.length && stripHashOrPctComment(pre.lines[j].trimmed).code === '{') {
          hasBrace = true;
          j++;
        }
      }
      if (!hasBrace) {
        err(`Expected '{' opening body for ${rawKind} '${name}'`);
        idx++;
        continue;
      }

      const fields: Array<{ key: string; value: string; rawLine: string }> = [];
      let reqId: string | undefined;
      let reqText: string | undefined;
      let reqRisk: string | undefined;
      let reqVerify: string | undefined;
      let elType: string | undefined;
      let elDocRef: string | undefined;
      let closed = false;

      while (j < pre.lines.length) {
        const inner = pre.lines[j];
        const innerT = inner.trimmed;
        if (!innerT || innerT.startsWith('%%') || innerT.startsWith('#') || innerT.startsWith('%')) {
          fields.push({ key: '__raw__', value: inner.raw, rawLine: inner.raw });
          j++;
          continue;
        }
        const { code: innerCode } = stripHashOrPctComment(innerT);
        if (innerCode === '}') {
          closed = true;
          j++;
          break;
        }
        const colonIdx = innerCode.indexOf(':');
        if (colonIdx === -1) {
          err(`Invalid property inside ${rawKind} '${name}': '${innerCode}'`, inner.line, inner.col);
          j++;
          continue;
        }
        const propKey = innerCode.slice(0, colonIdx).trim();
        const propLower = propKey.toLowerCase();
        const parsedVal = parseFieldValue(innerCode.slice(colonIdx + 1));
        if (!parsedVal.ok) {
          err(`Invalid property value for '${propKey}' inside '${name}'`, inner.line, inner.col);
          j++;
          continue;
        }
        fields.push({ key: propKey, value: parsedVal.value, rawLine: inner.raw });
        if (isElement) {
          if (propLower === 'type') elType = parsedVal.value;
          else if (propLower === 'docref') elDocRef = parsedVal.value;
          else err(`Unknown element property '${propKey}'`, inner.line, inner.col);
        } else {
          if (propLower === 'id') reqId = parsedVal.value;
          else if (propLower === 'text') reqText = parsedVal.value;
          else if (propLower === 'risk') {
            const rv = parsedVal.value.toLowerCase();
            if (!RISKS.has(rv)) err(`Invalid requirement risk '${parsedVal.value}'`, inner.line, inner.col);
            reqRisk = parsedVal.value;
          } else if (propLower === 'verifymethod') {
            const vm = parsedVal.value.toLowerCase();
            if (!VERIFY_METHODS.has(vm)) {
              err(`Invalid requirement verifyMethod '${parsedVal.value}'`, inner.line, inner.col);
            }
            reqVerify = parsedVal.value;
          } else {
            err(`Unknown requirement property '${propKey}'`, inner.line, inner.col);
          }
        }
        j++;
      }

      if (!closed) {
        err(`Unclosed ${rawKind} '${name}' block missing '}'`);
      }

      const classes = inlineCls ? [inlineCls] : [];
      if (isElement) {
        const el: RequirementElementIR = { name, quoted, classes, type: elType, docRef: elDocRef, fields };
        const eIdx = ir.elements.push(el) - 1;
        ensureNode(ir, name, name, { kind: 'element', type: elType, docRef: elDocRef });
        ir.statements.push({
          kind: 'reqElement',
          indent: cur.indent,
          inlineComment: comment,
          data: { index: eIdx, rawHeader: cur.raw },
        });
      } else {
        const kind = REQ_TYPES.get(rawKind.toLowerCase()) ?? rawKind;
        const req: RequirementDefIR = {
          kind,
          name,
          quoted,
          classes,
          id: reqId,
          text: reqText,
          risk: reqRisk,
          verifyMethod: reqVerify,
          fields,
        };
        const rIdx = ir.requirements.push(req) - 1;
        ensureNode(ir, name, reqText ?? name, { kind, reqId, risk: reqRisk, verifyMethod: reqVerify });
        ir.statements.push({
          kind: 'reqDef',
          indent: cur.indent,
          inlineComment: comment,
          data: { index: rIdx, rawHeader: cur.raw },
        });
      }
      idx = j;
      continue;
    }

    const fwd = FWD_REL_RE.exec(code);
    const rev = fwd ? null : REV_REL_RE.exec(code);
    if (fwd || rev) {
      const m = (fwd ?? rev)!;
      const reversed = Boolean(rev);
      const relType = m[2].toLowerCase();
      if (!REL_TYPES.has(relType)) {
        err(`Invalid requirement relationship type '${m[2]}'`);
      } else {
        const a = unquoteArg(m[1]);
        const b = unquoteArg(m[3]);
        const src = reversed ? b : a;
        const dst = reversed ? a : b;
        const rel: RequirementRelIR = { src, dst, type: relType, reversed };
        const relIdx = ir.relationships.push(rel) - 1;
        ir.edges.push({ from: src, to: dst, label: relType });
        ir.statements.push({
          kind: 'reqRel',
          indent: cur.indent,
          inlineComment: comment,
          data: {
            index: relIdx,
            rawSrc: reversed ? m[3] : m[1],
            rawDst: reversed ? m[1] : m[3],
            rawType: m[2],
          },
        });
      }
      idx++;
      continue;
    }

    const styleMatch = /^(classDef|class|style)\s+([^\s]+)\s+(.+)$/i.exec(code);
    if (styleMatch) {
      const kw = styleMatch[1].toLowerCase();
      const target = styleMatch[2];
      const rest = styleMatch[3];
      if (kw === 'classdef') {
        const cIdx = ir.classDefs.push({ ids: target, styles: rest, raw: cur.raw }) - 1;
        ir.statements.push({ kind: 'reqClassDef', indent: cur.indent, inlineComment: comment, data: { index: cIdx } });
      } else if (kw === 'class') {
        const cIdx = ir.classAssignments.push({ ids: target, classes: rest, raw: cur.raw }) - 1;
        ir.statements.push({ kind: 'reqClass', indent: cur.indent, inlineComment: comment, data: { index: cIdx } });
      } else {
        const sIdx = ir.styles.push({ ids: target, styles: rest, raw: cur.raw }) - 1;
        ir.statements.push({ kind: 'reqStyle', indent: cur.indent, inlineComment: comment, data: { index: sIdx } });
      }
      idx++;
      continue;
    }

    err(`Unrecognized requirementDiagram statement: '${code}'`);
    idx++;
  }

  return { ir, diagnostics };
}

export function serializeRequirement(ir: RequirementIR): string {
  const out: string[] = [];
  let headerEmitted = false;
  const emitHeader = (): void => {
    if (!headerEmitted) {
      out.push(ir.headerLine || ir.keyword || 'requirementDiagram');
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
    } else if (stmt.kind === 'reqDef') {
      const r = ir.requirements[Number(stmt.data.index)];
      if (!r) continue;
      const nameTok = r.quoted ? `"${r.name}"` : r.name;
      const cls = r.classes.length ? `:::${r.classes.join(',')}` : '';
      out.push(withComment(`${ind}${r.kind} ${nameTok}${cls} {`, stmt.inlineComment));
      for (const f of r.fields) {
        const k = f.key.toLowerCase();
        const curVal = k === 'id' ? r.id : k === 'text' ? r.text : k === 'risk' ? r.risk : k === 'verifymethod' ? r.verifyMethod : undefined;
        if (curVal !== undefined && curVal !== f.value) {
          const lead = /^[ \t]*/.exec(f.rawLine)?.[0] ?? `${ind}  `;
          const formatted = /[:{}\<\>=]/.test(curVal) ? `"${curVal.replace(/"/g, '\\"')}"` : curVal;
          out.push(`${lead}${f.key}: ${formatted}`);
        } else {
          out.push(f.rawLine);
        }
      }
      out.push(`${ind}}`);
    } else if (stmt.kind === 'reqElement') {
      const el = ir.elements[Number(stmt.data.index)];
      if (!el) continue;
      const nameTok = el.quoted ? `"${el.name}"` : el.name;
      const cls = el.classes.length ? `:::${el.classes.join(',')}` : '';
      out.push(withComment(`${ind}element ${nameTok}${cls} {`, stmt.inlineComment));
      for (const f of el.fields) {
        const k = f.key.toLowerCase();
        const curVal = k === 'type' ? el.type : k === 'docref' ? el.docRef : undefined;
        if (curVal !== undefined && curVal !== f.value) {
          const lead = /^[ \t]*/.exec(f.rawLine)?.[0] ?? `${ind}  `;
          out.push(`${lead}${f.key}: ${curVal}`);
        } else {
          out.push(f.rawLine);
        }
      }
      out.push(`${ind}}`);
    } else if (stmt.kind === 'reqRel') {
      const rel = ir.relationships[Number(stmt.data.index)];
      if (!rel) continue;
      const rawSrc = String(stmt.data.rawSrc ?? rel.src);
      const rawDst = String(stmt.data.rawDst ?? rel.dst);
      const rawType = String(stmt.data.rawType ?? rel.type);
      const src = unquoteArg(rawSrc) === rel.src ? rawSrc : rel.src;
      const dst = unquoteArg(rawDst) === rel.dst ? rawDst : rel.dst;
      const rType = rawType.toLowerCase() === rel.type.toLowerCase() ? rawType : rel.type;
      const body = rel.reversed ? `${dst} <- ${rType} - ${src}` : `${src} - ${rType} -> ${dst}`;
      out.push(withComment(`${ind}${body}`, stmt.inlineComment));
    } else if (stmt.kind === 'reqClassDef') {
      const c = ir.classDefs[Number(stmt.data.index)];
      if (c) out.push(c.raw);
    } else if (stmt.kind === 'reqClass') {
      const c = ir.classAssignments[Number(stmt.data.index)];
      if (c) out.push(c.raw);
    } else if (stmt.kind === 'reqStyle') {
      const s = ir.styles[Number(stmt.data.index)];
      if (s) out.push(s.raw);
    }
  }
  emitHeader();
  return serializeWithEnvelope(ir, out);
}
