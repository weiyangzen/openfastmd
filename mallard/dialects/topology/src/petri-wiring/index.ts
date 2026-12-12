import { findKeywordLocation } from '@mallard/spec';
import { toAdjacencyMatrix, toIncidenceMatrix, toLeviBipartite } from '@mallard/core';
import {
  enabledTransitions,
  fireTransition,
  parsePetriNet,
  PETRI_NET_KEYWORDS,
  serializePetriNet,
} from './petri_net.ts';
import { makeError, preprocessSource } from './shared.ts';
import {
  addTrace,
  composeParallel,
  composeSerial,
  parseWiringDiagram,
  serializeWiringDiagram,
  WIRING_DIAGRAM_KEYWORDS,
} from './wiring_diagram.ts';
import type {
  PetriNetDialectIR,
  PetriWiringDiagramId,
  PetriWiringIR,
  PetriWiringParseResult,
  WiringDiagramDialectIR,
} from './types.ts';

export type {
  Diagnostic,
  PetriArc,
  PetriArcSnapshot,
  PetriNetDialectIR,
  PetriNetIR,
  PetriNetSnapshot,
  PetriNetSyntaxMeta,
  PetriPlace,
  PetriPlaceSnapshot,
  PetriTransition,
  PetriTransitionSnapshot,
  PetriWiringDiagramId,
  PetriWiringIR,
  PetriWiringParseResult,
  SourcePos,
  SourceSpan,
  WiringBox,
  WiringBoxSnapshot,
  WiringDiagramDialectIR,
  WiringDiagramIR,
  WiringDiagramSnapshot,
  WiringDiagramSyntaxMeta,
  WiringPort,
  WiringPortSnapshot,
  WiringWire,
  WiringWireSnapshot,
} from './types.ts';

export {
  enabledTransitions,
  fireTransition,
  parsePetriNet,
  PETRI_NET_KEYWORDS,
  serializePetriNet,
} from './petri_net.ts';
export {
  addTrace,
  composeParallel,
  composeSerial,
  parseWiringDiagram,
  serializeWiringDiagram,
  WIRING_DIAGRAM_KEYWORDS,
} from './wiring_diagram.ts';
export { toAdjacencyMatrix, toIncidenceMatrix, toLeviBipartite };

export const diagramIds: readonly PetriWiringDiagramId[] = Object.freeze([
  'petriNet',
  'wiringDiagram',
]);

export const PETRI_WIRING_KEYWORDS: readonly string[] = Object.freeze([
  ...PETRI_NET_KEYWORDS,
  ...WIRING_DIAGRAM_KEYWORDS,
]);

/**
 * Parse any Petri net (`petriNet`, `petri`) or typed wiring diagram
 * (`wiringDiagram`, `stringDiagram`, `portGraph`) into a `@mallard/core`-compatible IR.
 */
export function parse(source: string): PetriWiringParseResult {
  const pre = preprocessSource(source);
  const loc = findKeywordLocation(pre.body);
  const kw = loc?.keyword ?? '';

  if (PETRI_NET_KEYWORDS.includes(kw)) {
    return parsePetriNet(source, pre);
  }
  if (WIRING_DIAGRAM_KEYWORDS.includes(kw)) {
    return parseWiringDiagram(source, pre);
  }

  const diagnostics = [...pre.diagnostics];
  diagnostics.push(
    makeError(
      loc?.line ?? 1,
      loc?.column ?? 1,
      kw
        ? `Unsupported or invalid petri/wiring diagram keyword '${kw}'`
        : 'Missing petri/wiring diagram keyword',
      pre.bodyLineOffset,
    ),
  );
  return {
    ir: {
      type: 'petriNet',
      keyword: kw || 'petriNet',
      places: [],
      transitions: [],
      arcs: [],
      envelope: pre.envelope,
    },
    diagnostics,
  };
}

/** Serialize any `PetriNetIR` or `WiringDiagramIR` to lossless, byte-idempotent Mallard text. */
export function serialize(ir: PetriWiringIR): string {
  switch (ir.type) {
    case 'petriNet':
      return serializePetriNet(ir as PetriNetDialectIR);
    case 'wiringDiagram':
      return serializeWiringDiagram(ir as WiringDiagramDialectIR);
    default:
      throw new Error(
        `Unsupported petri/wiring IR type '${String((ir as { type?: unknown })?.type)}'`,
      );
  }
}
