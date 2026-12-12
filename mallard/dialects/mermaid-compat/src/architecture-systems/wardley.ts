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
  WardleyComponentIR,
  WardleyIR,
  WardleyLinkIR,
  WardleyStageIR,
} from './types.ts';

const NAME_PART = `(?:"(?:[^"\\\\]|\\\\.)*"|'(?:[^'\\\\]|\\\\.)*'|[A-Za-z][A-Za-z0-9_()&]*(?:[ \\t]+[A-Za-z(][A-Za-z0-9_()&]*)*|[0-9]\\w*)`;
const NUM_PART = `(?:\\d+\\.\\d+|0|[1-9]\\d*)`;
const SIZE_RE = /^size\s*\[\s*(\d+)\s*,\s*(\d+)\s*\]$/;
const ANCHOR_RE = new RegExp(`^anchor\\s+(${NAME_PART})\\s*\\[\\s*(${NUM_PART})\\s*,\\s*(${NUM_PART})\\s*\\]$`);
const COMP_RE = new RegExp(
  `^component\\s+(${NAME_PART})\\s*\\[\\s*(${NUM_PART})\\s*,\\s*(${NUM_PART})\\s*\\]` +
    `(?:\\s+label\\s*\\[\\s*(-?\\d+)\\s*,\\s*(-?\\d+)\\s*\\])?` +
    `(?:\\s*\\(\\s*(build|buy|outsource|market)\\s*\\))?` +
    `(?:\\s+(inertia)|\\s*\\(\\s*(inertia)\\s*\\))?$`,
);
const PIPE_OPEN_RE = new RegExp(`^pipeline\\s+(${NAME_PART})\\s*\\{$`);
const PIPE_COMP_RE = new RegExp(
  `^component\\s+(${NAME_PART})\\s*\\[\\s*(${NUM_PART})\\s*\\]` +
    `(?:\\s+label\\s*\\[\\s*(-?\\d+)\\s*,\\s*(-?\\d+)\\s*\\])?$`,
);
const EVOLVE_RE = new RegExp(`^evolve\\s+(${NAME_PART})\\s+(${NUM_PART})$`);
const NOTE_RE = new RegExp(`^note\\s+("([^"\\\\]|\\\\.)*"|'([^'\\\\]|\\\\.)*')\\s*\\[\\s*(${NUM_PART})\\s*,\\s*(${NUM_PART})\\s*\\]$`);
const ANNS_BOX_RE = new RegExp(`^annotations\\s*\\[\\s*(${NUM_PART})\\s*,\\s*(${NUM_PART})\\s*\\]$`);
const ANN_RE = new RegExp(`^annotation\\s+(\\d+)\\s*,\\s*\\[\\s*(${NUM_PART})\\s*,\\s*(${NUM_PART})\\s*\\]\\s+("([^"\\\\]|\\\\.)*"|'([^'\\\\]|\\\\.)*')$`);
const ACCEL_RE = new RegExp(`^(accelerator|deaccelerator)\\s+(${NAME_PART})\\s*\\[\\s*(${NUM_PART})\\s*,\\s*(${NUM_PART})\\s*\\]$`);
const LINK_CONN_RE = `(\\+<>|\\+>|\\+<)?\\s*(-->|-.->|->|>|\\+'[^']*'(?:<>|<|>))?`;
const LINK_RE = new RegExp(`^(${NAME_PART})\\s*${LINK_CONN_RE}\\s*(${NAME_PART})\\s*(\\+<>|\\+>|\\+<)?(?:\\s*;\\s*(.+))?$`);

function validatePercent(raw: string): { ok: boolean; value: number } {
  const n = Number(raw);
  if (!Number.isFinite(n)) return { ok: false, value: 0 };
  const norm = n <= 1 ? n * 100 : n;
  return { ok: norm >= 0 && norm <= 100, value: norm };
}

function parseEvolutionStages(raw: string): WardleyStageIR[] | null {
  const parts = raw.split(/\s*->\s*/);
  if (parts.length < 2) return null;
  const stages: WardleyStageIR[] = [];
  for (const part of parts) {
    const slashParts = part.split('/').map((s) => s.trim());
    if (slashParts.length > 2 || !slashParts[0]) return null;
    const first = slashParts[0];
    const atIdx = first.indexOf('@');
    const name = (atIdx === -1 ? first : first.slice(0, atIdx)).trim();
    const boundary = atIdx === -1 ? undefined : first.slice(atIdx + 1).trim();
    if (!name || (boundary !== undefined && !/^\d+(?:\.\d+)?$/.test(boundary))) return null;
    stages.push({
      name: unquoteArg(name),
      ...(boundary !== undefined ? { boundary } : {}),
      ...(slashParts[1] ? { secondName: unquoteArg(slashParts[1]) } : {}),
    });
  }
  return stages;
}

export function parseWardley(
  source: string,
  preInput?: PreprocessedArchSource,
): ArchitectureSystemsParseResult<WardleyIR> {
  const pre = preInput ?? preprocessArchSource(source);
  const diagnostics = [...pre.diagnostics];
  const ir: WardleyIR = {
    ...buildBaseIr('wardley-beta', 'wardley-beta', 'wardley-beta', pre.envelope, true),
    stages: [],
    components: [],
    pipelines: [],
    links: [],
    evolves: [],
    notes: [],
    annotations: [],
    accelerators: [],
  };

  const headerIdx = consumeLeadingNonHeader(pre.lines, ir.statements);
  if (headerIdx === -1) {
    diagnostics.push(makeError(1, 1, 'Missing wardley-beta diagram header', pre.bodyLineOffset));
    return { ir, diagnostics };
  }

  const headerLine = pre.lines[headerIdx];
  const { code: headerCode, comment: headerComment } = stripTrailingComment(headerLine.trimmed);
  if (headerCode !== 'wardley-beta') {
    diagnostics.push(
      makeError(
        headerLine.line,
        headerLine.col,
        `Expected 'wardley-beta' header, found '${headerCode}'`,
        pre.bodyLineOffset,
      ),
    );
    return { ir, diagnostics };
  }
  ir.headerLine = headerComment
    ? `${headerLine.indent}${headerCode} ${headerComment}`
    : `${headerLine.indent}${headerCode}`;

  const componentCoords = new Set<string>();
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
    const err = (msg: string, line = cur.line, col = cur.col): void => {
      diagnostics.push(makeError(line, col, msg, pre.bodyLineOffset));
    };

    const sizeM = SIZE_RE.exec(code);
    if (sizeM) {
      ir.size = { width: Number(sizeM[1]), height: Number(sizeM[2]) };
      ir.statements.push({ kind: 'wardleySize', indent: cur.indent, inlineComment: comment, data: {} });
      idx++;
      continue;
    }

    if (code.startsWith('evolution ')) {
      const stages = parseEvolutionStages(code.slice('evolution '.length).trim());
      if (!stages) {
        err(`Invalid evolution declaration: '${code}'`);
      } else {
        ir.stages = stages;
        ir.statements.push({
          kind: 'wardleyEvolution',
          indent: cur.indent,
          inlineComment: comment,
          data: { raw: cur.raw },
        });
      }
      idx++;
      continue;
    }

    const ancM = ANCHOR_RE.exec(code);
    if (ancM) {
      const name = unquoteArg(ancM[1]);
      const vis = validatePercent(ancM[2]);
      const evo = validatePercent(ancM[3]);
      if (!vis.ok || !evo.ok) err(`Anchor '${name}' coordinates out of range [0-1 or 0-100]`);
      componentCoords.add(name);
      const comp: WardleyComponentIR = {
        kind: 'anchor',
        name,
        rawName: ancM[1],
        visibility: vis.value,
        evolution: evo.value,
        visRaw: ancM[2],
        evoRaw: ancM[3],
      };
      const cIdx = ir.components.push(comp) - 1;
      ensureNode(ir, name, name, { kind: 'anchor', visibility: vis.value, evolution: evo.value });
      ir.statements.push({ kind: 'wardleyAnchor', indent: cur.indent, inlineComment: comment, data: { index: cIdx } });
      idx++;
      continue;
    }

    const compM = COMP_RE.exec(code);
    if (compM) {
      const name = unquoteArg(compM[1]);
      const vis = validatePercent(compM[2]);
      const evo = validatePercent(compM[3]);
      if (!vis.ok || !evo.ok) err(`Component '${name}' coordinates out of range [0-1 or 0-100]`);
      componentCoords.add(name);
      const comp: WardleyComponentIR = {
        kind: 'component',
        name,
        rawName: compM[1],
        visibility: vis.value,
        evolution: evo.value,
        visRaw: compM[2],
        evoRaw: compM[3],
        ...(compM[4] !== undefined ? { labelOffset: { x: compM[4], y: compM[5] } } : {}),
        ...(compM[6] ? { strategy: compM[6] } : {}),
        ...(compM[7] ? { inertia: 'bare' } : compM[8] ? { inertia: 'paren' } : {}),
      };
      const cIdx = ir.components.push(comp) - 1;
      ensureNode(ir, name, name, { kind: 'component', visibility: vis.value, evolution: evo.value });
      ir.statements.push({ kind: 'wardleyComponent', indent: cur.indent, inlineComment: comment, data: { index: cIdx } });
      idx++;
      continue;
    }

    const pipeM = PIPE_OPEN_RE.exec(code);
    if (pipeM) {
      const parent = unquoteArg(pipeM[1]);
      if (!componentCoords.has(parent)) {
        err(`Pipeline "${parent}" must reference an existing component with coordinates.`);
      }
      const children: WardleyComponentIR[] = [];
      let j = idx + 1;
      let closed = false;
      while (j < pre.lines.length) {
        const inner = pre.lines[j];
        const innerT = inner.trimmed;
        if (!innerT || innerT.startsWith('%%')) {
          j++;
          continue;
        }
        const { code: innerCode } = stripTrailingComment(innerT);
        if (innerCode === '}') {
          closed = true;
          j++;
          break;
        }
        const pm = PIPE_COMP_RE.exec(innerCode);
        if (!pm) {
          err(`Invalid pipeline component: '${innerCode}'`, inner.line, inner.col);
          j++;
          continue;
        }
        const cName = unquoteArg(pm[1]);
        const evo = validatePercent(pm[2]);
        if (!evo.ok) err(`Pipeline component '${cName}' evolution out of range`, inner.line, inner.col);
        const child: WardleyComponentIR = {
          kind: 'pipelineComponent',
          name: cName,
          rawName: pm[1],
          evolution: evo.value,
          evoRaw: pm[2],
          ...(pm[3] !== undefined ? { labelOffset: { x: pm[3], y: pm[4] } } : {}),
          parent,
        };
        children.push(child);
        ensureNode(ir, `${parent}_${cName}`, cName, { kind: 'pipeline-component', parent });
        j++;
      }
      if (!closed) err(`Unclosed pipeline '${parent}' block missing '}'`);
      else if (children.length === 0) err(`Pipeline '${parent}' must contain at least one component`);
      const pIdx = ir.pipelines.push({ parent, rawParent: pipeM[1], children }) - 1;
      ir.statements.push({ kind: 'wardleyPipeline', indent: cur.indent, inlineComment: comment, data: { index: pIdx } });
      idx = j;
      continue;
    }

    const evM = EVOLVE_RE.exec(code);
    if (evM) {
      const comp = unquoteArg(evM[1]);
      const target = validatePercent(evM[2]);
      if (!target.ok) err(`Evolve target for '${comp}' out of range`);
      const eIdx = ir.evolves.push({ component: comp, rawComponent: evM[1], target: target.value, targetRaw: evM[2] }) - 1;
      ir.statements.push({ kind: 'wardleyEvolve', indent: cur.indent, inlineComment: comment, data: { index: eIdx } });
      idx++;
      continue;
    }

    const noteM = NOTE_RE.exec(code);
    if (noteM) {
      const vis = validatePercent(noteM[4]);
      const evo = validatePercent(noteM[5]);
      if (!vis.ok || !evo.ok) err('Note coordinates out of range');
      const nIdx = ir.notes.push({ text: unquoteArg(noteM[1]), rawText: noteM[1], visRaw: noteM[4], evoRaw: noteM[5] }) - 1;
      ir.statements.push({ kind: 'wardleyNote', indent: cur.indent, inlineComment: comment, data: { index: nIdx } });
      idx++;
      continue;
    }

    const abM = ANNS_BOX_RE.exec(code);
    if (abM) {
      const x = validatePercent(abM[1]);
      const y = validatePercent(abM[2]);
      if (!x.ok || !y.ok) err('Annotations box coordinates out of range');
      ir.annotationsBox = { xRaw: abM[1], yRaw: abM[2] };
      ir.statements.push({ kind: 'wardleyAnnotationsBox', indent: cur.indent, inlineComment: comment, data: {} });
      idx++;
      continue;
    }

    const annM = ANN_RE.exec(code);
    if (annM) {
      const x = validatePercent(annM[2]);
      const y = validatePercent(annM[3]);
      if (!x.ok || !y.ok) err(`Annotation ${annM[1]} coordinates out of range`);
      const aIdx = ir.annotations.push({ num: Number(annM[1]), xRaw: annM[2], yRaw: annM[3], textRaw: annM[4] }) - 1;
      ir.statements.push({ kind: 'wardleyAnnotation', indent: cur.indent, inlineComment: comment, data: { index: aIdx } });
      idx++;
      continue;
    }

    const accM = ACCEL_RE.exec(code);
    if (accM) {
      const x = validatePercent(accM[3]);
      const y = validatePercent(accM[4]);
      if (!x.ok || !y.ok) err(`${accM[1]} coordinates out of range`);
      const aIdx = ir.accelerators.push({
        kind: accM[1] as 'accelerator' | 'deaccelerator',
        name: unquoteArg(accM[2]),
        rawName: accM[2],
        xRaw: accM[3],
        yRaw: accM[4],
      }) - 1;
      ir.statements.push({ kind: 'wardleyAccelerator', indent: cur.indent, inlineComment: comment, data: { index: aIdx } });
      idx++;
      continue;
    }

    const linkM = LINK_RE.exec(code);
    if (linkM && (linkM[2] || linkM[3])) {
      const from = unquoteArg(linkM[1]);
      const to = unquoteArg(linkM[4]);
      const link: WardleyLinkIR = {
        from,
        rawFrom: linkM[1],
        ...(linkM[2] ? { fromPort: linkM[2] } : {}),
        arrow: linkM[3] ?? '',
        to,
        rawTo: linkM[4],
        ...(linkM[5] ? { toPort: linkM[5] } : {}),
        ...(linkM[6] ? { label: linkM[6].trim() } : {}),
      };
      const lIdx = ir.links.push(link) - 1;
      ir.edges.push({ from, to, ...(link.label ? { label: link.label } : {}) });
      ir.statements.push({ kind: 'wardleyLink', indent: cur.indent, inlineComment: comment, data: { index: lIdx } });
      idx++;
      continue;
    }

    err(`Unrecognized wardley-beta statement: '${code}'`);
    idx++;
  }

  return { ir, diagnostics };
}

export function serializeWardley(ir: WardleyIR): string {
  const out: string[] = [];
  let headerEmitted = false;
  const emitHeader = (): void => {
    if (!headerEmitted) {
      out.push(ir.headerLine || ir.keyword || 'wardley-beta');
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
    const ind = stmt.indent ?? '';
    if (stmt.kind === 'wardleySize' && ir.size) {
      out.push(withComment(`${ind}size [${ir.size.width}, ${ir.size.height}]`, stmt.inlineComment));
    } else if (stmt.kind === 'wardleyEvolution') {
      const text = ir.stages
        .map((s) => `${s.name}${s.boundary !== undefined ? `@${s.boundary}` : ''}${s.secondName ? ` / ${s.secondName}` : ''}`)
        .join(' -> ');
      out.push(withComment(`${ind}evolution ${text}`, stmt.inlineComment));
    } else if (stmt.kind === 'wardleyAnchor') {
      const c = ir.components[Number(stmt.data.index)];
      if (c) out.push(withComment(`${ind}anchor ${c.rawName} [${c.visRaw}, ${c.evoRaw}]`, stmt.inlineComment));
    } else if (stmt.kind === 'wardleyComponent') {
      const c = ir.components[Number(stmt.data.index)];
      if (!c) continue;
      let line = `${ind}component ${c.rawName} [${c.visRaw}, ${c.evoRaw}]`;
      if (c.labelOffset) line += ` label [${c.labelOffset.x}, ${c.labelOffset.y}]`;
      if (c.strategy) line += ` (${c.strategy})`;
      if (c.inertia === 'paren') line += ' (inertia)';
      else if (c.inertia === 'bare') line += ' inertia';
      out.push(withComment(line, stmt.inlineComment));
    } else if (stmt.kind === 'wardleyPipeline') {
      const p = ir.pipelines[Number(stmt.data.index)];
      if (!p) continue;
      out.push(withComment(`${ind}pipeline ${p.rawParent} {`, stmt.inlineComment));
      for (const ch of p.children) {
        const lbl = ch.labelOffset ? ` label [${ch.labelOffset.x}, ${ch.labelOffset.y}]` : '';
        out.push(`${ind}  component ${ch.rawName} [${ch.evoRaw}]${lbl}`);
      }
      out.push(`${ind}}`);
    } else if (stmt.kind === 'wardleyEvolve') {
      const e = ir.evolves[Number(stmt.data.index)];
      if (e) out.push(withComment(`${ind}evolve ${e.rawComponent} ${e.targetRaw}`, stmt.inlineComment));
    } else if (stmt.kind === 'wardleyNote') {
      const n = ir.notes[Number(stmt.data.index)];
      if (n) out.push(withComment(`${ind}note ${n.rawText} [${n.visRaw}, ${n.evoRaw}]`, stmt.inlineComment));
    } else if (stmt.kind === 'wardleyAnnotationsBox' && ir.annotationsBox) {
      out.push(withComment(`${ind}annotations [${ir.annotationsBox.xRaw}, ${ir.annotationsBox.yRaw}]`, stmt.inlineComment));
    } else if (stmt.kind === 'wardleyAnnotation') {
      const a = ir.annotations[Number(stmt.data.index)];
      if (a) out.push(withComment(`${ind}annotation ${a.num},[${a.xRaw}, ${a.yRaw}] ${a.textRaw}`, stmt.inlineComment));
    } else if (stmt.kind === 'wardleyAccelerator') {
      const a = ir.accelerators[Number(stmt.data.index)];
      if (a) out.push(withComment(`${ind}${a.kind} ${a.rawName} [${a.xRaw}, ${a.yRaw}]`, stmt.inlineComment));
    } else if (stmt.kind === 'wardleyLink') {
      const l = ir.links[Number(stmt.data.index)];
      if (!l) continue;
      const mid = [l.fromPort, l.arrow].filter(Boolean).join('');
      const right = l.toPort ? `${l.rawTo}${l.toPort}` : l.rawTo;
      const tail = l.label ? ` ; ${l.label}` : '';
      out.push(withComment(`${ind}${l.rawFrom} ${mid} ${right}${tail}`, stmt.inlineComment));
    }
  }
  emitHeader();
  return serializeWithEnvelope(ir, out);
}
