import type {
  Diagnostic,
  PetriArc,
  PetriNetIR,
  PetriPlace,
  PetriTransition,
  SourcePos,
  SourceSpan,
  WiringBox,
  WiringDiagramIR,
  WiringPort,
  WiringWire,
} from '@mallard/core';
import type { DecodedFence } from '@mallard/envelope';

export type {
  Diagnostic,
  PetriArc,
  PetriNetIR,
  PetriPlace,
  PetriTransition,
  SourcePos,
  SourceSpan,
  WiringBox,
  WiringDiagramIR,
  WiringPort,
  WiringWire,
};

export type PetriWiringDiagramId = 'petriNet' | 'wiringDiagram';

export interface PetriPlaceSnapshot {
  id: string;
  label?: string;
  tokens?: number;
}

export interface PetriTransitionSnapshot {
  id: string;
  label?: string;
  gate?: string;
}

export interface PetriArcSnapshot {
  id?: string;
  from: string;
  to: string;
  weight?: number;
  inhibitor?: boolean;
}

export interface PetriNetSnapshot {
  accTitle?: string;
  accDescr?: string;
  places: PetriPlaceSnapshot[];
  transitions: PetriTransitionSnapshot[];
  arcs: PetriArcSnapshot[];
}

export interface PetriNetSyntaxMeta {
  direction?: string;
  bodyDirection?: string;
  eol: '\n' | '\r\n';
  trailingNewline: boolean;
  indentUnit: string;
  rawLines: string[];
  accTitle?: string;
  accDescr?: string;
  placeExtras?: Array<Record<string, unknown> | undefined>;
  transitionExtras?: Array<Record<string, unknown> | undefined>;
  arcLabels?: Array<string | undefined>;
  snapshot: PetriNetSnapshot;
}

export type PetriNetDialectIR = PetriNetIR & {
  accTitle?: string;
  accDescr?: string;
  envelope?: DecodedFence;
  meta?: PetriNetSyntaxMeta;
};

export interface WiringPortSnapshot {
  name: string;
  type: string;
}

export interface WiringBoxSnapshot {
  id: string;
  label?: string;
  inputs: WiringPortSnapshot[];
  outputs: WiringPortSnapshot[];
}

export interface WiringWireSnapshot {
  id?: string;
  from: string;
  to: string;
  label?: string;
  trace?: boolean;
}

export interface WiringDiagramSnapshot {
  accTitle?: string;
  accDescr?: string;
  boxes: WiringBoxSnapshot[];
  wires: WiringWireSnapshot[];
}

export interface WiringDiagramSyntaxMeta {
  direction?: string;
  bodyDirection?: string;
  eol: '\n' | '\r\n';
  trailingNewline: boolean;
  indentUnit: string;
  rawLines: string[];
  accTitle?: string;
  accDescr?: string;
  boxAttrs?: Array<Record<string, unknown> | undefined>;
  wireAttrs?: Array<Record<string, unknown> | undefined>;
  snapshot: WiringDiagramSnapshot;
}

export type WiringDiagramDialectIR = WiringDiagramIR & {
  accTitle?: string;
  accDescr?: string;
  envelope?: DecodedFence;
  meta?: WiringDiagramSyntaxMeta;
};

export type PetriWiringIR = PetriNetDialectIR | WiringDiagramDialectIR;

export interface PetriWiringParseResult<TIr = PetriWiringIR> {
  ir: TIr;
  diagnostics: Diagnostic[];
}
