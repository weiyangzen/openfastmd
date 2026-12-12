import type { Diagnostic, EdgeSpec, NodeSpec, SourceSpan } from '@mallard/spec';
import type { DecodedFence } from '@mallard/envelope';

export type ArchitectureSystemsId =
  | 'architecture'
  | 'c4'
  | 'block'
  | 'packet'
  | 'requirement'
  | 'wardley-beta';

export type ArchStmtKind =
  | 'comment'
  | 'directive'
  | 'blank'
  | 'accTitle'
  | 'accDescr'
  | 'title'
  | 'direction'
  | 'rawLine'
  | 'archGroup'
  | 'archService'
  | 'archJunction'
  | 'archEdge'
  | 'c4BoundaryOpen'
  | 'c4BoundaryClose'
  | 'c4Element'
  | 'c4Rel'
  | 'c4StyleUpdate'
  | 'c4LayoutConfig'
  | 'blockColumns'
  | 'blockOpen'
  | 'blockClose'
  | 'blockRow'
  | 'blockEdge'
  | 'blockClassDef'
  | 'blockClass'
  | 'blockStyle'
  | 'packetBlock'
  | 'reqDef'
  | 'reqElement'
  | 'reqRel'
  | 'reqClassDef'
  | 'reqClass'
  | 'reqStyle'
  | 'wardleySize'
  | 'wardleyEvolution'
  | 'wardleyAnchor'
  | 'wardleyComponent'
  | 'wardleyEvolve'
  | 'wardleyPipeline'
  | 'wardleyNote'
  | 'wardleyAnnotationsBox'
  | 'wardleyAnnotation'
  | 'wardleyAccelerator'
  | 'wardleyLink';

export interface ArchStmt {
  kind: ArchStmtKind;
  indent?: string;
  inlineComment?: string;
  data: Record<string, unknown>;
}

export interface ArchGroupIR {
  id: string;
  icon?: string;
  title?: string;
  titleQuoted?: string;
  in?: string;
}

export interface ArchServiceIR {
  id: string;
  icon?: string;
  iconText?: string;
  title?: string;
  titleQuoted?: string;
  in?: string;
}

export interface ArchJunctionIR {
  id: string;
  in?: string;
}

export interface ArchEdgeIR {
  lhsId: string;
  lhsGroup?: boolean;
  lhsDir: 'L' | 'R' | 'T' | 'B';
  lhsInto?: '<' | '>';
  title?: string;
  titleQuoted?: string;
  rhsInto?: '<' | '>';
  rhsDir: 'L' | 'R' | 'T' | 'B';
  rhsId: string;
  rhsGroup?: boolean;
}

export interface C4BoundaryIR {
  macro: string;
  alias: string;
  label: string;
  parentAlias?: string;
  args: string[];
}

export interface C4ElementIR {
  macro: string;
  alias: string;
  label: string;
  parentAlias: string;
  args: string[];
}

export interface C4RelIR {
  macro: string;
  from: string;
  to: string;
  label: string;
  args: string[];
}

export interface C4StyleUpdateIR {
  macro: 'UpdateElementStyle' | 'UpdateRelStyle';
  args: string[];
}

export interface BlockItemIR {
  kind: 'node' | 'space' | 'composite';
  id: string;
  label?: string;
  shape?: string;
  widthInColumns?: number;
  directions?: string[];
  columns?: number | 'auto';
  children?: BlockItemIR[];
  raw: string;
}

export interface BlockEdgeIR {
  from: string;
  to: string;
  arrow: string;
  label?: string;
  raw: string;
}

export interface PacketBlockIR {
  start: number;
  end: number;
  bits: number;
  label: string;
  quoteChar: '"' | "'";
  syntax: 'range' | 'single' | 'relative';
  rawSpec: string;
}

export interface RequirementDefIR {
  kind: string;
  name: string;
  quoted?: boolean;
  classes: string[];
  id?: string;
  text?: string;
  risk?: string;
  verifyMethod?: string;
  fields: Array<{ key: string; value: string; rawLine: string }>;
}

export interface RequirementElementIR {
  name: string;
  quoted?: boolean;
  classes: string[];
  type?: string;
  docRef?: string;
  fields: Array<{ key: string; value: string; rawLine: string }>;
}

export interface RequirementRelIR {
  src: string;
  dst: string;
  type: string;
  reversed: boolean;
}

export interface WardleyStageIR {
  name: string;
  secondName?: string;
  boundary?: string;
}

export interface WardleyComponentIR {
  kind: 'anchor' | 'component' | 'pipelineComponent';
  name: string;
  rawName: string;
  visibility?: number;
  evolution: number;
  visRaw?: string;
  evoRaw: string;
  labelOffset?: { x: string; y: string };
  strategy?: string;
  inertia?: 'bare' | 'paren';
  parent?: string;
}

export interface WardleyLinkIR {
  from: string;
  rawFrom: string;
  fromPort?: string;
  arrow: string;
  to: string;
  rawTo: string;
  toPort?: string;
  label?: string;
}

export interface ArchBaseIR {
  type: ArchitectureSystemsId;
  keyword: string;
  headerLine: string;
  directed: boolean;
  title?: string;
  accTitle?: string;
  accDescr?: string;
  accDescrBlock?: boolean;
  nodes: NodeSpec[];
  edges: EdgeSpec[];
  statements: ArchStmt[];
  envelope: DecodedFence;
  span?: SourceSpan;
}

export interface ArchitectureIR extends ArchBaseIR {
  type: 'architecture';
  groups: ArchGroupIR[];
  services: ArchServiceIR[];
  junctions: ArchJunctionIR[];
  archEdges: ArchEdgeIR[];
}

export interface C4IR extends ArchBaseIR {
  type: 'c4';
  c4Type: 'C4Context' | 'C4Container' | 'C4Component' | 'C4Dynamic' | 'C4Deployment';
  direction?: string;
  boundaries: C4BoundaryIR[];
  elements: C4ElementIR[];
  rels: C4RelIR[];
  styleUpdates: C4StyleUpdateIR[];
  layoutConfig?: string[];
}

export interface BlockIR extends ArchBaseIR {
  type: 'block';
  columns?: number | 'auto';
  blocks: BlockItemIR[];
  blockEdges: BlockEdgeIR[];
  classDefs: Array<{ id: string; styles: string }>;
  classAssignments: Array<{ targets: string; className: string }>;
  styles: Array<{ targets: string; styles: string }>;
}

export interface PacketIR extends ArchBaseIR {
  type: 'packet';
  blocks: PacketBlockIR[];
}

export interface RequirementIR extends ArchBaseIR {
  type: 'requirement';
  direction?: string;
  requirements: RequirementDefIR[];
  elements: RequirementElementIR[];
  relationships: RequirementRelIR[];
  classDefs: Array<{ ids: string; styles: string; raw: string }>;
  classAssignments: Array<{ ids: string; classes: string; raw: string }>;
  styles: Array<{ ids: string; styles: string; raw: string }>;
}

export interface WardleyIR extends ArchBaseIR {
  type: 'wardley-beta';
  size?: { width: number; height: number };
  stages: WardleyStageIR[];
  components: WardleyComponentIR[];
  pipelines: Array<{ parent: string; rawParent: string; children: WardleyComponentIR[] }>;
  links: WardleyLinkIR[];
  evolves: Array<{ component: string; rawComponent: string; target: number; targetRaw: string }>;
  notes: Array<{ text: string; rawText: string; visRaw: string; evoRaw: string }>;
  annotationsBox?: { xRaw: string; yRaw: string };
  annotations: Array<{ num: number; xRaw: string; yRaw: string; textRaw: string }>;
  accelerators: Array<{ kind: 'accelerator' | 'deaccelerator'; name: string; rawName: string; xRaw: string; yRaw: string }>;
}

export type ArchitectureSystemsIR =
  | ArchitectureIR
  | C4IR
  | BlockIR
  | PacketIR
  | RequirementIR
  | WardleyIR;

export interface ArchitectureSystemsParseResult<T extends ArchitectureSystemsIR = ArchitectureSystemsIR> {
  ir: T;
  diagnostics: Diagnostic[];
}
