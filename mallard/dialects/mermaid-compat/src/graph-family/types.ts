import type { Diagnostic, EdgeSpec, NodeSpec, SourceSpan } from '@mallard/spec';
import type { DecodedFence } from '@mallard/envelope';

export type GraphFamilyId =
  | 'flowchart'
  | 'flowchart-v2'
  | 'state'
  | 'stateDiagram'
  | 'class'
  | 'classDiagram'
  | 'er';

export interface SubgraphIR {
  id: string;
  title?: string;
  titleQuoted?: boolean;
  direction?: string;
  parentId?: string;
  nodeIds: string[];
  childSubgraphIds: string[];
  kind?: 'subgraph' | 'compositeState' | 'concurrentRegion' | 'namespace';
  span?: SourceSpan;
}

export interface GraphNodeIR extends NodeSpec {
  shape?: string;
  labelType?: 'text' | 'markdown';
  classes?: string[];
  styles?: string[];
  parentSubgraphId?: string;
}

export interface GraphEdgeIR extends EdgeSpec {
  arrow?: string;
  stroke?: 'normal' | 'thick' | 'dotted' | 'invisible';
  bidirectional?: boolean;
  meta?: Record<string, unknown>;
}

export interface ClassDefDecl {
  id: string;
  styles: string[];
  inlineComment?: string;
}

export interface ClassAssignDecl {
  targets: string[];
  classNames: string[];
  syntax: 'class' | 'cssClass';
  quotedTargets?: boolean;
  inlineComment?: string;
}

export interface StyleDecl {
  targets: string[];
  styles: string[];
  inlineComment?: string;
}

export interface LinkStyleDecl {
  targets: string[];
  interpolate?: string;
  styles: string[];
  inlineComment?: string;
}

export interface ClickDecl {
  target: string;
  actionKind: 'url' | 'href' | 'call';
  actionValue: string;
  tooltip?: string;
  linkTarget?: string;
  inlineComment?: string;
}

export interface NoteDecl {
  target?: string;
  position?: 'left of' | 'right of';
  text: string;
  multiline?: boolean;
  quoted?: boolean;
  inlineComment?: string;
}

export interface ClassMemberSpec {
  visibility?: string;
  raw: string;
  isMethod: boolean;
  classifier?: string;
}

export interface ErAttributeSpec {
  type: string;
  name: string;
  keys: string[];
  comment?: string;
}

export type StatementKind =
  | 'comment'
  | 'directive'
  | 'blank'
  | 'accTitle'
  | 'accDescr'
  | 'title'
  | 'direction'
  | 'hideEmpty'
  | 'scale'
  | 'classDef'
  | 'classAssign'
  | 'style'
  | 'linkStyle'
  | 'click'
  | 'note'
  | 'edgeMeta'
  | 'flowchartChain'
  | 'flowchartSubgraph'
  | 'stateDecl'
  | 'stateSpecial'
  | 'stateTransition'
  | 'stateComposite'
  | 'stateDivider'
  | 'classDecl'
  | 'classMemberLine'
  | 'classAnnotation'
  | 'classRelation'
  | 'classNamespace'
  | 'erEntity'
  | 'erRelation';

export interface GenericStatementAST {
  kind: StatementKind;
  inlineComment?: string;
  data: Record<string, unknown>;
}

export interface GraphFamilyIR {
  type: GraphFamilyId;
  keyword: string;
  directed: boolean;
  direction?: string;
  title?: string;
  accTitle?: string;
  accDescr?: string;
  accDescrBlock?: boolean;
  hideEmptyDescription?: boolean;
  scaleWidth?: number;
  nodes: GraphNodeIR[];
  edges: GraphEdgeIR[];
  subgraphs: SubgraphIR[];
  classDefs?: ClassDefDecl[];
  styles?: StyleDecl[];
  linkStyles?: LinkStyleDecl[];
  clicks?: ClickDecl[];
  notes?: NoteDecl[];
  statements: GenericStatementAST[];
  envelope: DecodedFence;
  meta?: Record<string, unknown>;
  span?: SourceSpan;
}

export interface GraphFamilyParseResult {
  ir: GraphFamilyIR;
  diagnostics: Diagnostic[];
}
