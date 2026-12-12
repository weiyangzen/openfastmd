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
  JourneyIR,
  JourneyTaskIR,
} from './types.ts';

/** Parse Mermaid `journey` diagram into structured `JourneyIR`. */
export function parseJourney(
  source: string,
  pre?: PreprocessedInteraction,
): InteractionTimelineParseResult<JourneyIR> {
  const p = pre ?? preprocessInteractionSource(source);
  const { lines, bodyLineOffset, diagnostics, envelope } = p;
  const leading: InteractionStmt[] = [];
  const hdrIdx = consumeLeadingNonHeader(lines, leading);

  const ir: JourneyIR = {
    ...buildBaseIr('journey', 'journey', 'journey', envelope, true),
    sections: [],
    tasks: [],
  };

  if (hdrIdx === -1) {
    diagnostics.push(makeError(1, 1, 'Empty journey diagram', bodyLineOffset));
    ir.statements.push(...leading);
    return { ir, diagnostics };
  }

  const hdr = lines[hdrIdx];
  const hdrStrip = stripTrailingComment(hdr.trimmed);
  if (hdrStrip.code.trim().toLowerCase() !== 'journey') {
    diagnostics.push(
      makeError(hdr.line, hdr.col, `Invalid journey header '${hdr.trimmed}'`, bodyLineOffset),
    );
  }
  ir.headerLine = hdr.raw;
  ir.statements.push(...leading);

  let currentSection = '';
  let taskSeq = 0;
  let i = hdrIdx + 1;

  while (i < lines.length) {
    const nextShared = tryConsumeSharedLine(
      lines,
      i,
      bodyLineOffset,
      ir,
      diagnostics,
      ir.statements,
      { allowTitle: true, allowTitleColon: false },
    );
    if (nextShared !== -1) {
      i = nextShared;
      continue;
    }

    const cur = lines[i];
    const stripped = stripTrailingComment(cur.raw);
    const code = stripped.code.trim();
    const inlineComment = stripped.comment;

    const secMatch = /^section\s+(.+)$/i.exec(code);
    if (secMatch) {
      currentSection = secMatch[1].trim();
      ir.sections.push(currentSection);
      ir.statements.push({
        kind: 'journeySection',
        indent: cur.indent,
        ...(inlineComment ? { inlineComment } : {}),
        data: { name: currentSection, raw: stripped.code },
      });
      i++;
      continue;
    }

    const bodyPart = stripped.code.slice(cur.indent.length);
    const firstColon = bodyPart.indexOf(':');
    if (firstColon === -1) {
      diagnostics.push(
        makeError(cur.line, cur.col, `Unrecognized journey statement '${code}'`, bodyLineOffset),
      );
      i++;
      continue;
    }

    const rawTask = bodyPart.slice(0, firstColon);
    const afterScoreStart = bodyPart.slice(firstColon + 1);
    const secondColon = afterScoreStart.indexOf(':');
    const rawScore = secondColon === -1 ? afterScoreStart : afterScoreStart.slice(0, secondColon);
    const rawPeople = secondColon === -1 ? undefined : afterScoreStart.slice(secondColon + 1);
    const trimmedScore = rawScore.trim();
    const numScore = Number(trimmedScore);
    const score: number | string = trimmedScore !== '' && Number.isFinite(numScore) ? numScore : 'NaN';
    const people =
      rawPeople === undefined
        ? []
        : rawPeople.split(',').map((s) => s.trim());

    const task: JourneyTaskIR = {
      section: currentSection,
      task: rawTask.trim(),
      rawTask,
      score,
      rawScore,
      people,
      ...(rawPeople !== undefined ? { rawPeople } : {}),
      hasPeopleColon: secondColon !== -1,
    };
    ir.tasks.push(task);
    ir.nodes.push({
      id: `journey_${++taskSeq}`,
      label: task.task,
      attrs: { section: currentSection, score, people },
    });
    ir.statements.push({
      kind: 'journeyTask',
      indent: cur.indent,
      ...(inlineComment ? { inlineComment } : {}),
      data: { task, origTask: task.task, origScore: score },
    });
    i++;
  }

  return { ir, diagnostics };
}

/** Serialize `JourneyIR` back to lossless, byte-idempotent Mermaid `journey` source. */
export function serializeJourney(ir: JourneyIR): string {
  const out: string[] = [];
  let headerEmitted = false;
  for (const stmt of ir.statements) {
    if (!headerEmitted && stmt.kind !== 'comment' && stmt.kind !== 'directive' && stmt.kind !== 'blank') {
      out.push(ir.headerLine || ir.keyword || 'journey');
      headerEmitted = true;
    }
    const shared = serializeSharedStmt(stmt);
    if (shared) {
      out.push(...shared);
      continue;
    }
    const tail = stmt.inlineComment ? ` ${stmt.inlineComment}` : '';
    if (stmt.kind === 'journeySection') {
      out.push(`${String(stmt.data.raw ?? '')}${tail}`);
      continue;
    }
    if (stmt.kind === 'journeyTask') {
      const t = stmt.data.task as JourneyTaskIR;
      const ind = stmt.indent ?? '    ';
      const taskPart = t.task !== stmt.data.origTask ? t.task : t.rawTask;
      const scorePart = t.score !== stmt.data.origScore ? ` ${String(t.score)}` : t.rawScore;
      const peopleSeg = t.hasPeopleColon ? `:${t.rawPeople ?? ''}` : '';
      out.push(`${ind}${taskPart}:${scorePart}${peopleSeg}${tail}`);
    }
  }
  if (!headerEmitted) out.push(ir.headerLine || ir.keyword || 'journey');
  return serializeWithEnvelope(ir, out);
}
