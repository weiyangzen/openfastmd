import { findKeywordLocation } from '@mallard/spec';
import { parseGantt, serializeGantt } from './gantt.ts';
import { parseGitGraph, serializeGitGraph } from './git_graph.ts';
import { parseJourney, serializeJourney } from './journey.ts';
import { parseKanban, serializeKanban } from './kanban.ts';
import { parseSequence, serializeSequence } from './sequence.ts';
import { buildBaseIr, makeError, preprocessInteractionSource } from './shared.ts';
import { parseTimeline, serializeTimeline } from './timeline.ts';
import type {
  InteractionTimelineId,
  InteractionTimelineIR,
  InteractionTimelineParseResult,
} from './types.ts';

export type {
  GanttClickIR,
  GanttIR,
  GanttTaskIR,
  GitBranchIR,
  GitCommitIR,
  GitGraphIR,
  InteractionBaseIR,
  InteractionStmt,
  InteractionStmtKind,
  InteractionTimelineId,
  InteractionTimelineIR,
  InteractionTimelineParseResult,
  JourneyIR,
  JourneyTaskIR,
  KanbanIR,
  KanbanItemIR,
  KanbanSectionIR,
  SequenceActorIR,
  SequenceBoxIR,
  SequenceIR,
  SequenceMessageIR,
  TimelineIR,
  TimelinePeriodIR,
} from './types.ts';

export { parseGantt, serializeGantt } from './gantt.ts';
export { parseGitGraph, serializeGitGraph } from './git_graph.ts';
export { parseJourney, serializeJourney } from './journey.ts';
export { parseKanban, serializeKanban } from './kanban.ts';
export { parseSequence, serializeSequence } from './sequence.ts';
export { parseTimeline, serializeTimeline } from './timeline.ts';

export const diagramIds: readonly InteractionTimelineId[] = Object.freeze([
  'sequence',
  'gantt',
  'timeline',
  'journey',
  'gitGraph',
  'kanban',
]);

/**
 * Parse any Mermaid interaction/timeline dialect (`sequenceDiagram`, `gantt`,
 * `timeline`, `journey`, `gitGraph`, `kanban`) into structured IR with 1-based diagnostics.
 */
export function parse(source: string): InteractionTimelineParseResult {
  const pre = preprocessInteractionSource(source);
  const loc = findKeywordLocation(pre.body);
  const kw = loc?.keyword ?? '';

  if (kw === 'sequenceDiagram') return parseSequence(source, pre);
  if (kw === 'gantt') return parseGantt(source, pre);
  if (kw === 'timeline') return parseTimeline(source, pre);
  if (kw === 'journey') return parseJourney(source, pre);
  if (kw === 'gitGraph') return parseGitGraph(source, pre);
  if (kw === 'kanban') return parseKanban(source, pre);

  const diagnostics = [...pre.diagnostics];
  diagnostics.push(
    makeError(
      loc?.line ?? 1,
      loc?.column ?? 1,
      kw
        ? `Unsupported or invalid interaction-timeline diagram keyword '${kw}'`
        : 'Missing interaction-timeline diagram keyword',
      pre.bodyLineOffset,
    ),
  );
  return {
    ir: {
      ...buildBaseIr('sequence', kw || 'sequenceDiagram', kw || 'sequenceDiagram', pre.envelope),
      boxes: [],
      actors: [],
      messages: [],
    },
    diagnostics,
  };
}

/** Serialize any `InteractionTimelineIR` back to lossless, byte-idempotent Mermaid source. */
export function serialize(ir: InteractionTimelineIR): string {
  switch (ir.type) {
    case 'sequence':
      return serializeSequence(ir);
    case 'gantt':
      return serializeGantt(ir);
    case 'timeline':
      return serializeTimeline(ir);
    case 'journey':
      return serializeJourney(ir);
    case 'gitGraph':
      return serializeGitGraph(ir);
    case 'kanban':
      return serializeKanban(ir);
  }
}
