import type { Diagnostic } from '@mallard/spec';
import {
  buildBaseIr,
  consumeLeadingNonHeader,
  makeError,
  preprocessInteractionSource,
  serializeSharedStmt,
  serializeWithEnvelope,
  stripTrailingComment,
  tryConsumeSharedLine,
} from './shared.ts';
import type { PreprocessedInteraction } from './shared.ts';
import type {
  InteractionStmt,
  InteractionTimelineParseResult,
  SequenceActorIR,
  SequenceBoxIR,
  SequenceIR,
  SequenceMessageIR,
} from './types.ts';

// Ordered longest-first so `-->>` matches before `-->` / `->` / `->>` etc.
const SEQ_ARROWS: readonly string[] = [
  '<<-->>',
  '<<->>',
  '--|\\',
  '--|/',
  '--\\\\',
  '--//',
  '/|--',
  '\\|--',
  '//--',
  '\\\\--',
  '-->>',
  '-|\\',
  '-|/',
  '-\\\\',
  '-//',
  '/|-',
  '\\|-',
  '//-',
  '\\\\-',
  '->>',
  '-->',
  '--x',
  '--)',
  '->',
  '-x',
  '-)',
];

const BLOCK_OPENERS = new Set([
  'loop',
  'rect',
  'opt',
  'alt',
  'par',
  'par_over',
  'critical',
  'break',
]);

interface BlockFrame {
  kind: string;
  line: number;
  col: number;
}

function parseActorDeclRest(rest: string): {
  ok: boolean;
  id: string;
  alias?: string;
  type?: string;
  configRaw?: string;
} {
  let s = rest.trim();
  if (!s) return { ok: false, id: '' };

  let configRaw: string | undefined;
  let type: string | undefined;
  let id = '';
  let alias: string | undefined;

  const cfgIdx = s.indexOf('@{');
  if (cfgIdx !== -1) {
    id = s.slice(0, cfgIdx).trim();
    const closeIdx = s.indexOf('}', cfgIdx + 2);
    if (closeIdx === -1) return { ok: false, id };
    configRaw = s.slice(cfgIdx + 2, closeIdx);
    try {
      const parsed = JSON.parse(`{${configRaw}}`) as Record<string, unknown>;
      if (typeof parsed.type === 'string') type = parsed.type;
      if (typeof parsed.alias === 'string') alias = parsed.alias;
    } catch {
      const typeM = /type\s*:\s*['"]?([^,'"\s}]+)['"]?/.exec(configRaw);
      if (typeM) type = typeM[1];
    }
    const afterCfg = s.slice(closeIdx + 1).trim();
    if (afterCfg) {
      const asM = /^as\s+(.+)$/i.exec(afterCfg);
      if (!asM) return { ok: false, id };
      alias = asM[1].trim();
    }
    return { ok: Boolean(id), id, alias, type, configRaw };
  }

  const asM = /^(.*?)\s+as\s+(.+)$/i.exec(s);
  if (asM) {
    id = asM[1].trim();
    alias = asM[2].trim();
    return { ok: Boolean(id), id, alias };
  }
  return { ok: true, id: s };
}

function findSequenceArrow(line: string): {
  from: string;
  preCentral: boolean;
  arrow: string;
  postMod: '+' | '-' | '()' | '';
  to: string;
  text: string;
} | null {
  // Scan outside message text (before first `:` if any). Wait: actor names don't contain `:`
  // and messages start after `:`, so find the first `:` after an arrow if possible.
  let bestIdx = -1;
  let bestArrow = '';
  for (const op of SEQ_ARROWS) {
    const idx = line.indexOf(op);
    if (idx > 0 && (bestIdx === -1 || idx < bestIdx || (idx === bestIdx && op.length > bestArrow.length))) {
      bestIdx = idx;
      bestArrow = op;
    }
  }
  if (bestIdx === -1) return null;

  let left = line.slice(0, bestIdx).trim();
  let preCentral = false;
  if (left.endsWith('()')) {
    preCentral = true;
    left = left.slice(0, -2).trim();
  }
  if (!left) return null;

  let right = line.slice(bestIdx + bestArrow.length);
  let postMod: '+' | '-' | '()' | '' = '';
  const trimmedRightStart = right.trimStart();
  if (trimmedRightStart.startsWith('()')) {
    postMod = '()';
    right = trimmedRightStart.slice(2);
  } else if (trimmedRightStart.startsWith('+') || trimmedRightStart.startsWith('-')) {
    postMod = trimmedRightStart[0] as '+' | '-';
    right = trimmedRightStart.slice(1);
  }

  const colonIdx = right.indexOf(':');
  if (colonIdx === -1) {
    const to = right.trim();
    if (!to) return null;
    return { from: left, preCentral, arrow: bestArrow, postMod, to, text: '' };
  }
  const to = right.slice(0, colonIdx).trim();
  if (!to) return null;
  const text = right.slice(colonIdx + 1).trim();
  return { from: left, preCentral, arrow: bestArrow, postMod, to, text };
}

function parseBoxHeader(rest: string): { color?: string; title?: string } {
  const trimmed = rest.trim();
  if (!trimmed) return {};
  const m = /^((?:rgba?|hsla?)\s*\([^)]*\)|\S+)(?:\s+(.*))?$/.exec(trimmed);
  if (!m) return { title: trimmed };
  return { color: m[1], ...(m[2] ? { title: m[2].trim() } : {}) };
}

/** Parse Mermaid `sequenceDiagram` into structured `SequenceIR`. */
export function parseSequence(
  source: string,
  pre?: PreprocessedInteraction,
): InteractionTimelineParseResult<SequenceIR> {
  const p = pre ?? preprocessInteractionSource(source);
  const { lines, bodyLineOffset, diagnostics, envelope } = p;
  const leading: InteractionStmt[] = [];
  const hdrIdx = consumeLeadingNonHeader(lines, leading);

  const ir: SequenceIR = {
    ...buildBaseIr('sequence', 'sequenceDiagram', 'sequenceDiagram', envelope, true),
    boxes: [],
    actors: [],
    messages: [],
  };

  if (hdrIdx === -1) {
    diagnostics.push(makeError(1, 1, 'Empty sequence diagram', bodyLineOffset));
    ir.statements.push(...leading);
    return { ir, diagnostics };
  }

  const hdr = lines[hdrIdx];
  const hdrStrip = stripTrailingComment(hdr.trimmed);
  if (hdrStrip.code.trim().toLowerCase() !== 'sequencediagram') {
    diagnostics.push(
      makeError(hdr.line, hdr.col, `Invalid sequence header '${hdr.trimmed}'`, bodyLineOffset),
    );
  }
  ir.headerLine = hdr.raw;
  ir.statements.push(...leading);

  const actorMap = new Map<string, SequenceActorIR>();
  const activeCount = new Map<string, number>();
  const blockStack: BlockFrame[] = [];
  let currentBoxIdx: number | undefined;
  let pendingCreated: { id: string; line: number; col: number } | undefined;
  let pendingDestroyed: { id: string; line: number; col: number } | undefined;

  const ensureActor = (
    id: string,
    kind: 'participant' | 'actor' = 'participant',
    alias?: string,
    type?: string,
    configRaw?: string,
  ): SequenceActorIR => {
    let a = actorMap.get(id);
    if (!a) {
      a = {
        id,
        kind,
        ...(alias !== undefined ? { alias } : {}),
        ...(type !== undefined ? { type } : {}),
        ...(configRaw !== undefined ? { configRaw } : {}),
        ...(currentBoxIdx !== undefined ? { boxIndex: currentBoxIdx } : {}),
      };
      actorMap.set(id, a);
      ir.actors.push(a);
      if (currentBoxIdx !== undefined) {
        ir.boxes[currentBoxIdx].actorKeys.push(id);
      }
      ir.nodes.push({ id, label: alias ?? id, attrs: { actorType: type ?? kind } });
    } else {
      if (alias !== undefined) a.alias = alias;
      if (type !== undefined) a.type = type;
      if (currentBoxIdx !== undefined && a.boxIndex === undefined) {
        a.boxIndex = currentBoxIdx;
        ir.boxes[currentBoxIdx].actorKeys.push(id);
      }
    }
    return a;
  };

  let i = hdrIdx + 1;
  while (i < lines.length) {
    const nextShared = tryConsumeSharedLine(
      lines,
      i,
      bodyLineOffset,
      ir,
      diagnostics,
      ir.statements,
      { allowTitle: true, allowTitleColon: true },
    );
    if (nextShared !== -1) {
      i = nextShared;
      continue;
    }

    const cur = lines[i];
    // Sequence comments use `%` or `%%` (note `#` can start a line comment in sequence too)
    if (cur.trimmed.startsWith('%') || cur.trimmed.startsWith('#')) {
      ir.statements.push({ kind: 'comment', data: { text: cur.raw } });
      i++;
      continue;
    }

    const stripped = stripTrailingComment(cur.raw);
    const code = stripped.code.trim();
    const inlineComment = stripped.comment;
    const bodyPart = stripped.code.slice(cur.indent.length).trim();

    if (/^autonumber\b/i.test(bodyPart)) {
      const rest = bodyPart.slice(10).trim();
      if (!rest) {
        ir.autonumber = { visible: true };
      } else if (/^off$/i.test(rest)) {
        ir.autonumber = { visible: false };
      } else {
        const nums = rest.split(/\s+/).map(Number);
        if (nums.some((n) => !Number.isFinite(n)) || nums.length > 2) {
          diagnostics.push(
            makeError(cur.line, cur.col, `Invalid autonumber arguments '${rest}'`, bodyLineOffset),
          );
        } else {
          ir.autonumber = {
            visible: true,
            start: nums[0],
            ...(nums[1] !== undefined ? { step: nums[1] } : {}),
          };
        }
      }
      ir.statements.push({
        kind: 'seqAutonumber',
        indent: cur.indent,
        ...(inlineComment ? { inlineComment } : {}),
        data: { raw: stripped.code },
      });
      i++;
      continue;
    }

    if (/^box\b/i.test(bodyPart)) {
      if (currentBoxIdx !== undefined) {
        diagnostics.push(makeError(cur.line, cur.col, 'Nested box blocks are not allowed', bodyLineOffset));
      }
      const boxRest = bodyPart.slice(3).trim();
      const boxMeta = parseBoxHeader(boxRest);
      currentBoxIdx = ir.boxes.length;
      ir.boxes.push({
        ...(boxMeta.color ? { color: boxMeta.color } : {}),
        ...(boxMeta.title ? { title: boxMeta.title } : {}),
        rawHeader: boxRest,
        actorKeys: [],
      });
      blockStack.push({ kind: 'box', line: cur.line, col: cur.col });
      ir.statements.push({
        kind: 'seqBox',
        indent: cur.indent,
        ...(inlineComment ? { inlineComment } : {}),
        data: { raw: stripped.code, boxIndex: currentBoxIdx },
      });
      i++;
      continue;
    }

    if (/^end$/i.test(code)) {
      if (blockStack.length === 0) {
        diagnostics.push(makeError(cur.line, cur.col, "Unexpected 'end' in sequence diagram", bodyLineOffset));
      } else {
        const closed = blockStack.pop()!;
        if (closed.kind === 'box') currentBoxIdx = undefined;
      }
      ir.statements.push({
        kind: 'seqBlock',
        indent: cur.indent,
        ...(inlineComment ? { inlineComment } : {}),
        data: { op: 'end', raw: stripped.code },
      });
      i++;
      continue;
    }

    const createM = /^create\s+(participant|actor)\s+(.+)$/i.exec(bodyPart);
    if (createM) {
      const kind = createM[1].toLowerCase() as 'participant' | 'actor';
      const parsed = parseActorDeclRest(createM[2]);
      if (!parsed.ok) {
        diagnostics.push(makeError(cur.line, cur.col, 'Invalid create actor declaration', bodyLineOffset));
      } else if (actorMap.has(parsed.id)) {
        diagnostics.push(
          makeError(cur.line, cur.col, `Cannot create duplicate actor '${parsed.id}'`, bodyLineOffset),
        );
      } else {
        const a = ensureActor(parsed.id, kind, parsed.alias, parsed.type, parsed.configRaw);
        a.created = true;
        pendingCreated = { id: parsed.id, line: cur.line, col: cur.col };
      }
      ir.statements.push({
        kind: 'seqActor',
        indent: cur.indent,
        ...(inlineComment ? { inlineComment } : {}),
        data: { raw: stripped.code },
      });
      i++;
      continue;
    }

    const destroyM = /^destroy\s+(.+)$/i.exec(bodyPart);
    if (destroyM) {
      const targetId = destroyM[1].trim();
      const existing = actorMap.get(targetId);
      if (!existing) {
        diagnostics.push(
          makeError(
            cur.line,
            cur.col,
            `Destroyed participant '${targetId}' is not declared`,
            bodyLineOffset,
          ),
        );
      } else {
        existing.destroyed = true;
        pendingDestroyed = { id: targetId, line: cur.line, col: cur.col };
      }
      ir.statements.push({
        kind: 'seqActor',
        indent: cur.indent,
        ...(inlineComment ? { inlineComment } : {}),
        data: { raw: stripped.code },
      });
      i++;
      continue;
    }

    const partM = /^(participant|actor)\s+(.+)$/i.exec(bodyPart);
    if (partM) {
      const kind = partM[1].toLowerCase() as 'participant' | 'actor';
      const parsed = parseActorDeclRest(partM[2]);
      if (!parsed.ok) {
        diagnostics.push(
          makeError(cur.line, cur.col, `Invalid ${kind} declaration`, bodyLineOffset),
        );
      } else {
        ensureActor(parsed.id, kind, parsed.alias, parsed.type, parsed.configRaw);
      }
      ir.statements.push({
        kind: 'seqActor',
        indent: cur.indent,
        ...(inlineComment ? { inlineComment } : {}),
        data: { raw: stripped.code },
      });
      i++;
      continue;
    }

    if (currentBoxIdx !== undefined) {
      diagnostics.push(
        makeError(cur.line, cur.col, 'Only participant/actor declarations are allowed inside box', bodyLineOffset),
      );
      i++;
      continue;
    }

    const actM = /^(activate|deactivate)\s+(.+)$/i.exec(bodyPart);
    if (actM) {
      const op = actM[1].toLowerCase();
      const target = actM[2].trim();
      if (op === 'activate') {
        activeCount.set(target, (activeCount.get(target) ?? 0) + 1);
      } else {
        const curCnt = activeCount.get(target) ?? 0;
        if (curCnt < 1) {
          diagnostics.push(
            makeError(
              cur.line,
              cur.col,
              `Trying to inactivate an inactive participant (${target})`,
              bodyLineOffset,
            ),
          );
        } else {
          activeCount.set(target, curCnt - 1);
        }
      }
      ir.statements.push({
        kind: 'seqActivate',
        indent: cur.indent,
        ...(inlineComment ? { inlineComment } : {}),
        data: { op, actor: target, raw: stripped.code },
      });
      i++;
      continue;
    }

    const blockM = /^([a-z_]+)(?:\s+(.*))?$/i.exec(bodyPart);
    if (blockM && BLOCK_OPENERS.has(blockM[1].toLowerCase())) {
      const kind = blockM[1].toLowerCase();
      blockStack.push({ kind, line: cur.line, col: cur.col });
      ir.statements.push({
        kind: 'seqBlock',
        indent: cur.indent,
        ...(inlineComment ? { inlineComment } : {}),
        data: { op: kind, text: (blockM[2] ?? '').trim(), raw: stripped.code },
      });
      i++;
      continue;
    }

    if (blockM && (blockM[1].toLowerCase() === 'else' || blockM[1].toLowerCase() === 'and' || blockM[1].toLowerCase() === 'option')) {
      const branchOp = blockM[1].toLowerCase();
      const top = blockStack[blockStack.length - 1]?.kind;
      const expected =
        branchOp === 'else' ? ['alt'] : branchOp === 'and' ? ['par', 'par_over'] : ['critical'];
      if (!top || !expected.includes(top)) {
        diagnostics.push(
          makeError(cur.line, cur.col, `'${branchOp}' outside matching block`, bodyLineOffset),
        );
      }
      ir.statements.push({
        kind: 'seqBranch',
        indent: cur.indent,
        ...(inlineComment ? { inlineComment } : {}),
        data: { op: branchOp, raw: stripped.code },
      });
      i++;
      continue;
    }

    const noteM = /^note\s+(left of|right of|over)\s+([^:]+):(.*)$/i.exec(bodyPart);
    if (noteM) {
      const targets = noteM[2].split(',').map((s) => s.trim()).filter(Boolean);
      for (const t of targets) ensureActor(t);
      ir.statements.push({
        kind: 'seqNote',
        indent: cur.indent,
        ...(inlineComment ? { inlineComment } : {}),
        data: { placement: noteM[1].toLowerCase(), actors: targets, raw: stripped.code },
      });
      i++;
      continue;
    }

    const metaM = /^(links|link|properties|details)\s+([^:]+):(.*)$/i.exec(bodyPart);
    if (metaM) {
      const kind = metaM[1].toLowerCase();
      const target = metaM[2].trim();
      const restVal = metaM[3].trim();
      const actor = actorMap.get(target) ?? ensureActor(target);
      if (kind === 'links') {
        try {
          const obj = JSON.parse(restVal) as Record<string, string>;
          actor.links = { ...(actor.links ?? {}), ...obj };
        } catch {
          diagnostics.push(makeError(cur.line, cur.col, 'Invalid JSON in sequence links statement', bodyLineOffset));
        }
      } else if (kind === 'link') {
        const atPos = restVal.indexOf('@');
        if (atPos === -1) {
          diagnostics.push(makeError(cur.line, cur.col, "Malformed sequence link (expected 'Label @ url')", bodyLineOffset));
        } else {
          const lbl = restVal.slice(0, atPos).trim();
          const url = restVal.slice(atPos + 1).trim();
          actor.links = { ...(actor.links ?? {}), [lbl]: url };
        }
      } else if (kind === 'properties') {
        try {
          const obj = JSON.parse(restVal) as Record<string, unknown>;
          actor.properties = { ...(actor.properties ?? {}), ...obj };
        } catch {
          diagnostics.push(makeError(cur.line, cur.col, 'Invalid JSON in sequence properties statement', bodyLineOffset));
        }
      }
      ir.statements.push({
        kind: 'seqMeta',
        indent: cur.indent,
        ...(inlineComment ? { inlineComment } : {}),
        data: { kind, actor: target, raw: stripped.code },
      });
      i++;
      continue;
    }

    const msg = findSequenceArrow(bodyPart);
    if (!msg) {
      diagnostics.push(
        makeError(cur.line, cur.col, `Unrecognized sequence statement '${bodyPart}'`, bodyLineOffset),
      );
      i++;
      continue;
    }

    if (pendingCreated) {
      if (msg.to !== pendingCreated.id) {
        diagnostics.push(
          makeError(
            pendingCreated.line,
            pendingCreated.col,
            `Created participant '${pendingCreated.id}' does not have an associated creating message`,
            bodyLineOffset,
          ),
        );
      }
      pendingCreated = undefined;
    } else if (pendingDestroyed) {
      if (msg.to !== pendingDestroyed.id && msg.from !== pendingDestroyed.id) {
        diagnostics.push(
          makeError(
            pendingDestroyed.line,
            pendingDestroyed.col,
            `Destroyed participant '${pendingDestroyed.id}' does not have an associated destroying message`,
            bodyLineOffset,
          ),
        );
      }
      pendingDestroyed = undefined;
    }

    ensureActor(msg.from);
    ensureActor(msg.to);

    if (msg.postMod === '+') {
      activeCount.set(msg.to, (activeCount.get(msg.to) ?? 0) + 1);
    } else if (msg.postMod === '-') {
      const cnt = activeCount.get(msg.from) ?? 0;
      if (cnt < 1) {
        diagnostics.push(
          makeError(
            cur.line,
            cur.col,
            `Trying to inactivate an inactive participant (${msg.from})`,
            bodyLineOffset,
          ),
        );
      } else {
        activeCount.set(msg.from, cnt - 1);
      }
    }

    const msgIr: SequenceMessageIR = {
      from: msg.from,
      to: msg.to,
      arrow: msg.arrow,
      ...(msg.postMod === '+' ? { activate: true } : {}),
      ...(msg.postMod === '-' ? { deactivate: true } : {}),
      ...(msg.preCentral && msg.postMod === '()'
        ? { central: 'both' }
        : msg.preCentral
          ? { central: 'source' }
          : msg.postMod === '()'
            ? { central: 'target' }
            : {}),
      text: msg.text,
    };
    ir.messages.push(msgIr);
    ir.edges.push({
      from: msg.from,
      to: msg.to,
      label: msg.text,
      attrs: { arrow: msg.arrow, ...(msgIr.activate ? { activate: true } : {}) },
    });
    ir.statements.push({
      kind: 'seqMessage',
      indent: cur.indent,
      ...(inlineComment ? { inlineComment } : {}),
      data: {
        message: msgIr,
        origFrom: msgIr.from,
        origTo: msgIr.to,
        origArrow: msgIr.arrow,
        origText: msgIr.text,
        raw: stripped.code,
      },
    });
    i++;
  }

  if (pendingCreated) {
    diagnostics.push(
      makeError(
        pendingCreated.line,
        pendingCreated.col,
        `Created participant '${pendingCreated.id}' lacks a creating message`,
        bodyLineOffset,
      ),
    );
  }
  if (pendingDestroyed) {
    diagnostics.push(
      makeError(
        pendingDestroyed.line,
        pendingDestroyed.col,
        `Destroyed participant '${pendingDestroyed.id}' lacks a destroying message`,
        bodyLineOffset,
      ),
    );
  }
  for (const frame of blockStack) {
    diagnostics.push(
      makeError(frame.line, frame.col, `Unclosed sequence '${frame.kind}' block`, bodyLineOffset),
    );
  }

  return { ir, diagnostics };
}

/** Serialize `SequenceIR` back to lossless, byte-idempotent Mermaid `sequenceDiagram` source. */
export function serializeSequence(ir: SequenceIR): string {
  const out: string[] = [];
  let headerEmitted = false;
  for (const stmt of ir.statements) {
    if (!headerEmitted && stmt.kind !== 'comment' && stmt.kind !== 'directive' && stmt.kind !== 'blank') {
      out.push(ir.headerLine || ir.keyword || 'sequenceDiagram');
      headerEmitted = true;
    }
    const shared = serializeSharedStmt(stmt);
    if (shared) {
      out.push(...shared);
      continue;
    }
    const tail = stmt.inlineComment ? ` ${stmt.inlineComment}` : '';
    if (stmt.kind === 'seqMessage') {
      const m = stmt.data.message as SequenceMessageIR;
      const changed =
        m.from !== stmt.data.origFrom ||
        m.to !== stmt.data.origTo ||
        m.arrow !== stmt.data.origArrow ||
        m.text !== stmt.data.origText;
      if (changed) {
        const ind = stmt.indent ?? '    ';
        const mod = m.activate ? '+' : m.deactivate ? '-' : m.central === 'target' ? '()' : '';
        const pre = m.central === 'source' || m.central === 'both' ? '()' : '';
        out.push(`${ind}${m.from}${pre}${m.arrow}${mod}${m.to}: ${m.text}${tail}`);
        continue;
      }
    }
    out.push(`${String(stmt.data.raw ?? '')}${tail}`);
  }
  if (!headerEmitted) out.push(ir.headerLine || ir.keyword || 'sequenceDiagram');
  return serializeWithEnvelope(ir, out);
}
