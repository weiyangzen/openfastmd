import type { Diagnostic, EdgeSpec, NodeSpec, SourceSpan } from '@mallard/spec';
import type { DecodedFence } from '@mallard/envelope';

export type InteractionTimelineId =
  | 'sequence'
  | 'gantt'
  | 'timeline'
  | 'journey'
  | 'gitGraph'
  | 'kanban';

export type InteractionStmtKind =
  | 'comment'
  | 'directive'
  | 'blank'
  | 'accTitle'
  | 'accDescr'
  | 'title'
  | 'rawLine'
  | 'seqBox'
  | 'seqActor'
  | 'seqAutonumber'
  | 'seqActivate'
  | 'seqBlock'
  | 'seqBranch'
  | 'seqNote'
  | 'seqMessage'
  | 'seqMeta'
  | 'ganttSetting'
  | 'ganttSection'
  | 'ganttTask'
  | 'ganttClick'
  | 'timelineSection'
  | 'timelinePeriod'
  | 'journeySection'
  | 'journeyTask'
  | 'gitOptions'
  | 'gitCommit'
  | 'gitBranch'
  | 'gitCheckout'
  | 'gitMerge'
  | 'gitCherryPick'
  | 'kanbanSection'
  | 'kanbanItem';

export interface InteractionStmt {
  kind: InteractionStmtKind;
  indent?: string;
  inlineComment?: string;
  data: Record<string, unknown>;
}

export interface SequenceBoxIR {
  color?: string;
  title?: string;
  rawHeader: string;
  actorKeys: string[];
}

export interface SequenceActorIR {
  id: string;
  kind: 'participant' | 'actor';
  alias?: string;
  type?: string;
  boxIndex?: number;
  created?: boolean;
  destroyed?: boolean;
  configRaw?: string;
  links?: Record<string, string>;
  properties?: Record<string, unknown>;
}

export interface SequenceMessageIR {
  from: string;
  to: string;
  arrow: string;
  activate?: boolean;
  deactivate?: boolean;
  central?: 'both' | 'target' | 'source';
  text: string;
}

export interface GanttTaskIR {
  id: string;
  label: string;
  rawLabel: string;
  rawData: string;
  section: string;
  tags: string[];
  afterIds: string[];
  untilIds: string[];
  start?: string;
  end?: string;
  duration?: string;
  milestone?: boolean;
  vert?: boolean;
  crit?: boolean;
  done?: boolean;
  active?: boolean;
}

export interface GanttClickIR {
  ids: string[];
  actionKind: 'href' | 'call';
  target: string;
  args?: string;
}

export interface TimelinePeriodIR {
  section: string;
  period: string;
  rawPeriod: string;
  events: string[];
  rawEvents: string[];
}

export interface JourneyTaskIR {
  section: string;
  task: string;
  rawTask: string;
  score: number | string;
  rawScore: string;
  people: string[];
  rawPeople?: string;
  hasPeopleColon: boolean;
}

export interface GitBranchIR {
  name: string;
  quoted?: boolean;
  order?: number;
  headId: string | null;
}

export interface GitCommitIR {
  id: string;
  customId: boolean;
  branch: string;
  seq: number;
  parents: string[];
  type: 'NORMAL' | 'REVERSE' | 'HIGHLIGHT' | 'MERGE' | 'CHERRY_PICK';
  customType?: 'NORMAL' | 'REVERSE' | 'HIGHLIGHT';
  message: string;
  tags: string[];
}

export interface KanbanSectionIR {
  id: string;
  label: string;
  level: number;
  shape: string;
  rawLine: string;
}

export interface KanbanItemIR {
  id: string;
  label: string;
  sectionId: string;
  level: number;
  shape: string;
  ticket?: string;
  assigned?: string;
  priority?: string;
  icon?: string;
  cssClasses?: string;
  metaRaw?: string;
  rawLine: string;
}

export interface InteractionBaseIR {
  type: InteractionTimelineId;
  keyword: string;
  headerLine: string;
  directed: boolean;
  title?: string;
  accTitle?: string;
  accDescr?: string;
  accDescrBlock?: boolean;
  nodes: NodeSpec[];
  edges: EdgeSpec[];
  statements: InteractionStmt[];
  envelope: DecodedFence;
  span?: SourceSpan;
}

export interface SequenceIR extends InteractionBaseIR {
  type: 'sequence';
  autonumber?: { visible: boolean; start?: number; step?: number };
  boxes: SequenceBoxIR[];
  actors: SequenceActorIR[];
  messages: SequenceMessageIR[];
}

export interface GanttIR extends InteractionBaseIR {
  type: 'gantt';
  dateFormat?: string;
  axisFormat?: string;
  tickInterval?: string;
  todayMarker?: string;
  weekday?: string;
  weekend?: string;
  excludes: string[];
  includes: string[];
  inclusiveEndDates?: boolean;
  topAxis?: boolean;
  sections: string[];
  tasks: GanttTaskIR[];
  clicks: GanttClickIR[];
}

export interface TimelineIR extends InteractionBaseIR {
  type: 'timeline';
  direction: string;
  sections: string[];
  periods: TimelinePeriodIR[];
}

export interface JourneyIR extends InteractionBaseIR {
  type: 'journey';
  sections: string[];
  tasks: JourneyTaskIR[];
}

export interface GitGraphIR extends InteractionBaseIR {
  type: 'gitGraph';
  direction: string;
  branches: GitBranchIR[];
  commits: GitCommitIR[];
  currentBranch: string;
}

export interface KanbanIR extends InteractionBaseIR {
  type: 'kanban';
  sections: KanbanSectionIR[];
  items: KanbanItemIR[];
}

export type InteractionTimelineIR =
  | SequenceIR
  | GanttIR
  | TimelineIR
  | JourneyIR
  | GitGraphIR
  | KanbanIR;

export interface InteractionTimelineParseResult<T extends InteractionTimelineIR = InteractionTimelineIR> {
  ir: T;
  diagnostics: Diagnostic[];
}
