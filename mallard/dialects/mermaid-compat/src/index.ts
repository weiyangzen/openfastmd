import {
  createDiagnostic,
  findKeywordLocation,
  normalizeAlias,
  parseOpaque,
  serializeOpaque,
  SPEC_DIAGNOSTIC_CODES,
  UPSTREAM_DIAGRAM_IDS,
} from '@mallard/spec';
import type { OpaqueDiagramIR, ParseResult } from '@mallard/spec';
import {
  diagramIds as archIds,
  parse as parseArch,
  serialize as serializeArch,
} from './architecture-systems/index.ts';
import type { ArchitectureSystemsIR } from './architecture-systems/index.ts';
import {
  diagramIds as chartsIds,
  parse as parseCharts,
  serialize as serializeCharts,
} from './charts-hierarchy/index.ts';
import type { ChartsHierarchyIR } from './charts-hierarchy/index.ts';
import {
  diagramIds as graphIds,
  parse as parseGraph,
  serialize as serializeGraph,
} from './graph-family/index.ts';
import type { GraphFamilyIR } from './graph-family/index.ts';
import {
  diagramIds as interactionIds,
  parse as parseInteraction,
  serialize as serializeInteraction,
} from './interaction-timeline/index.ts';
import type { InteractionTimelineIR } from './interaction-timeline/index.ts';

export * from './graph-family/index.ts';
export * from './interaction-timeline/index.ts';
export * from './architecture-systems/index.ts';
export * from './charts-hierarchy/index.ts';
export { FORWARD_ALIASES, normalizeAlias } from '@mallard/spec';

export type MermaidCompatIR =
  | GraphFamilyIR
  | InteractionTimelineIR
  | ArchitectureSystemsIR
  | ChartsHierarchyIR
  | OpaqueDiagramIR;

export const diagramIds: readonly string[] = Object.freeze([...UPSTREAM_DIAGRAM_IDS]);

const GRAPH_SET = new Set<string>(graphIds);
const INTERACTION_SET = new Set<string>(interactionIds);
const ARCH_SET = new Set<string>(archIds);
const CHARTS_SET = new Set<string>(chartsIds);

const GRAPH_DETECTOR_RE = /^(?:flowchart|graph|stateDiagram|classDiagram|erDiagram)/;
const INTERACTION_DETECTOR_RE = /^(?:sequenceDiagram|gantt|timeline|journey|gitGraph|kanban)/;
const ARCH_DETECTOR_RE = /^(?:architecture|C4|block|packet|requirement)/;
const CHARTS_DETECTOR_RE = /^(?:pie|quadrantChart|xychart|sankey|radar-beta|treemap|mindmap|venn-beta|treeView-beta|info)/;
const CHARTS_ALIAS_KW = new Set(['radar', 'venn', 'treeView', 'treeview', 'fishbone', 'fishbone-beta']);

function parseWardleyAlias(source: string): ParseResult<ArchitectureSystemsIR> {
  const norm = normalizeAlias(source);
  const res = parseArch(norm.source);
  const ir = res.ir;
  ir.keyword = 'wardley';
  ir.headerLine = ir.headerLine.replace('wardley-beta', 'wardley');
  if (ir.envelope) {
    ir.envelope = {
      ...ir.envelope,
      keyword: 'wardley',
      ...(ir.envelope.raw !== undefined ? { raw: source } : {}),
    };
  }
  const hasAliasWarn = res.diagnostics.some((d) => d.code === SPEC_DIAGNOSTIC_CODES.W_ALIAS_NOT_UPSTREAM);
  const diagnostics = hasAliasWarn ? res.diagnostics : [...norm.diagnostics, ...res.diagnostics];
  return { ir, diagnostics };
}

/**
 * Parse any Mermaid diagram across all 30 upstream diagram types, the forward
 * aliases (`radar`, `venn`, `treeView`, `treeview`, `wardley`, `fishbone`), and
 * unknown diagrams (lossless `OpaqueDiagramIR` passthrough with `W_UNKNOWN_DIAGRAM`).
 */
export function parse(source: string): ParseResult<MermaidCompatIR> {
  const loc = findKeywordLocation(source);
  if (!loc) {
    return parseOpaque(source);
  }
  const kw = loc.keyword;
  const tail = source.slice(loc.startOffset);

  if (CHARTS_ALIAS_KW.has(kw)) {
    return parseCharts(source);
  }
  if (kw === 'wardley') {
    return parseWardleyAlias(source);
  }

  if (GRAPH_DETECTOR_RE.test(tail)) {
    return parseGraph(source);
  }
  if (INTERACTION_DETECTOR_RE.test(tail)) {
    return parseInteraction(source);
  }
  if (ARCH_DETECTOR_RE.test(tail) || /^wardley-beta\b/i.test(tail)) {
    return parseArch(source);
  }
  if (CHARTS_DETECTOR_RE.test(tail) || /^ishikawa(?:-beta)?\b/i.test(tail)) {
    return parseCharts(source);
  }

  // Fallback check: malformed wardley-beta / unknown diagram passthrough
  return parseOpaque(source);
}

/** Serialize any `MermaidCompatIR` (30 dialects, forward aliases, or opaque) back to Mermaid source. */
export function serialize(ir: MermaidCompatIR): string {
  if (ir.type === 'opaque') {
    return serializeOpaque(ir as OpaqueDiagramIR);
  }
  if (GRAPH_SET.has(ir.type)) {
    return serializeGraph(ir as GraphFamilyIR);
  }
  if (INTERACTION_SET.has(ir.type)) {
    return serializeInteraction(ir as InteractionTimelineIR);
  }
  if (ARCH_SET.has(ir.type)) {
    return serializeArch(ir as ArchitectureSystemsIR);
  }
  if (CHARTS_SET.has(ir.type)) {
    return serializeCharts(ir as ChartsHierarchyIR);
  }
  return '';
}

export function createAliasWarning(keyword: string, upstream: string, line: number, column: number) {
  return createDiagnostic(
    SPEC_DIAGNOSTIC_CODES.W_ALIAS_NOT_UPSTREAM,
    'warning',
    line,
    column,
    `Forward alias "${keyword}" normalized to upstream keyword "${upstream}".`,
  );
}
