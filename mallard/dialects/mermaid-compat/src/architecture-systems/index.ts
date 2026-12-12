import { findKeywordLocation } from '@mallard/spec';
import { parseArchitecture, serializeArchitecture } from './architecture.ts';
import { parseBlock, serializeBlock } from './block.ts';
import { parseC4, serializeC4 } from './c4.ts';
import { parsePacket, serializePacket } from './packet.ts';
import { parseRequirement, serializeRequirement } from './requirement.ts';
import { buildBaseIr, makeError, preprocessArchSource } from './shared.ts';
import { parseWardley, serializeWardley } from './wardley.ts';
import type {
  ArchitectureSystemsId,
  ArchitectureSystemsIR,
  ArchitectureSystemsParseResult,
} from './types.ts';

export type {
  ArchEdgeIR,
  ArchGroupIR,
  ArchJunctionIR,
  ArchServiceIR,
  ArchStmt,
  ArchStmtKind,
  ArchitectureIR,
  ArchitectureSystemsId,
  ArchitectureSystemsIR,
  ArchitectureSystemsParseResult,
  BlockEdgeIR,
  BlockIR,
  BlockItemIR,
  C4BoundaryIR,
  C4ElementIR,
  C4IR,
  C4RelIR,
  C4StyleUpdateIR,
  PacketBlockIR,
  PacketIR,
  RequirementDefIR,
  RequirementElementIR,
  RequirementIR,
  RequirementRelIR,
  WardleyComponentIR,
  WardleyIR,
  WardleyLinkIR,
  WardleyStageIR,
} from './types.ts';

export { parseArchitecture, serializeArchitecture } from './architecture.ts';
export { parseBlock, serializeBlock } from './block.ts';
export { parseC4, serializeC4 } from './c4.ts';
export { parsePacket, serializePacket } from './packet.ts';
export { parseRequirement, serializeRequirement } from './requirement.ts';
export { parseWardley, serializeWardley } from './wardley.ts';

export const diagramIds: readonly ArchitectureSystemsId[] = Object.freeze([
  'architecture',
  'c4',
  'block',
  'packet',
  'requirement',
  'wardley-beta',
]);

const C4_KEYWORDS = new Set([
  'C4Context',
  'C4Container',
  'C4Component',
  'C4Dynamic',
  'C4Deployment',
]);

/**
 * Parse any Mermaid architecture/systems/protocol/requirement dialect
 * (`architecture-beta`, `C4*`, `block(-beta)`, `packet(-beta)`,
 * `requirementDiagram`, `wardley-beta`) into structured IR with 1-based diagnostics.
 */
export function parse(source: string): ArchitectureSystemsParseResult {
  const pre = preprocessArchSource(source);
  const loc = findKeywordLocation(pre.body);
  const kw = loc?.keyword ?? '';

  if (kw === 'architecture-beta') return parseArchitecture(source, pre);
  if (C4_KEYWORDS.has(kw)) return parseC4(source, pre);
  if (kw === 'block' || kw === 'block-beta') return parseBlock(source, pre);
  if (kw === 'packet' || kw === 'packet-beta') return parsePacket(source, pre);
  if (kw.toLowerCase() === 'requirementdiagram') return parseRequirement(source, pre);
  if (kw === 'wardley-beta') return parseWardley(source, pre);

  const diagnostics = [...pre.diagnostics];
  diagnostics.push(
    makeError(
      loc?.line ?? 1,
      loc?.column ?? 1,
      kw
        ? `Unsupported or invalid architecture-systems diagram keyword '${kw}'`
        : 'Missing architecture-systems diagram keyword',
      pre.bodyLineOffset,
    ),
  );
  return {
    ir: {
      ...buildBaseIr('architecture', kw || 'architecture-beta', kw || 'architecture-beta', pre.envelope),
      groups: [],
      services: [],
      junctions: [],
      archEdges: [],
    },
    diagnostics,
  };
}

/** Serialize any `ArchitectureSystemsIR` back to lossless, byte-idempotent Mermaid source. */
export function serialize(ir: ArchitectureSystemsIR): string {
  switch (ir.type) {
    case 'architecture':
      return serializeArchitecture(ir);
    case 'c4':
      return serializeC4(ir);
    case 'block':
      return serializeBlock(ir);
    case 'packet':
      return serializePacket(ir);
    case 'requirement':
      return serializeRequirement(ir);
    case 'wardley-beta':
      return serializeWardley(ir);
  }
}
