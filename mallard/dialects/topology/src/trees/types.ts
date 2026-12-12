import type {
  BehaviorNode,
  BehaviorNodeKind,
  BehaviorStatus,
  BehaviorTreeIR,
  Diagnostic,
  SearchNode,
  SearchNodeStatus,
  SearchTreeIR,
  SearchTreeMode,
  SourceSpan,
  TreeExtraEdge,
  TreeExtraEdgeKind,
  TreeIR,
  TreeMode,
  TreeNode,
} from '@mallard/core';
import type { DecodedFence } from '@mallard/envelope';

export type {
  BehaviorNode,
  BehaviorNodeKind,
  BehaviorStatus,
  BehaviorTreeIR,
  Diagnostic,
  SearchNode,
  SearchNodeStatus,
  SearchTreeIR,
  SearchTreeMode,
  SourceSpan,
  TreeExtraEdge,
  TreeExtraEdgeKind,
  TreeIR,
  TreeMode,
  TreeNode,
};

export type TreeDialectId = 'tree' | 'behaviorTree' | 'searchTree';

export type HeaderPropKey =
  | 'mode'
  | 'forest'
  | 'collapsePruned'
  | 'highlightPrincipalVariation'
  | 'accTitle'
  | 'accDescr'
  | 'direction';

export interface NodeFormatMeta {
  id?: string;
  attrOrder?: string[];
  rawNumbers?: Record<string, string>;
  quotedAttrs?: Record<string, boolean>;
  labelMarkdown?: boolean;
  ucbKey?: 'ucb' | 'UCB';
  inlineComment?: string;
  leadingComments?: string[];
}

export interface EdgeFormatMeta {
  labelMarkdown?: boolean;
  inlineComment?: string;
  leadingComments?: string[];
}

export interface TreeSyntaxMeta {
  direction?: string;
  inferredMode?: string;
  eol?: '\n' | '\r\n';
  trailingNewline?: boolean;
  leadingComments?: string[];
  headerInlineComment?: string;
  headerOrder?: HeaderPropKey[];
  headerComments?: Record<string, string[]>;
  headerInlineComments?: Record<string, string>;
  accTitle?: string;
  accDescr?: string;
  accDescrBlock?: boolean;
  bodyDirection?: string;
  nodeMeta?: NodeFormatMeta[];
  edgeMeta?: EdgeFormatMeta[];
  eofComments?: string[];
}

export type TreeWithMeta = TreeIR & {
  envelope?: DecodedFence;
  meta?: TreeSyntaxMeta;
};

export type BehaviorTreeWithMeta = BehaviorTreeIR & {
  envelope?: DecodedFence;
  meta?: TreeSyntaxMeta;
};

export type SearchTreeWithMeta = SearchTreeIR & {
  envelope?: DecodedFence;
  meta?: TreeSyntaxMeta;
};

export type TreeFamilyIR = TreeWithMeta | BehaviorTreeWithMeta | SearchTreeWithMeta;

export interface TreeParseResult<TIr = TreeFamilyIR> {
  ir: TIr;
  diagnostics: Diagnostic[];
}
