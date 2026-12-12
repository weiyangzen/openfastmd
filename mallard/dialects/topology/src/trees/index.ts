import { findKeywordLocation } from '@mallard/spec';
import { BEHAVIOR_TREE_KEYWORDS, parseBehaviorTree, serializeBehaviorTree } from './behavior_tree.ts';
import { SEARCH_TREE_KEYWORDS, parseSearchTree, serializeSearchTree } from './search_tree.ts';
import { makeError, preprocessTreeSource } from './shared.ts';
import { parseTree, serializeTree, TREE_KEYWORDS } from './tree.ts';
import type {
  BehaviorTreeWithMeta,
  SearchTreeWithMeta,
  TreeDialectId,
  TreeFamilyIR,
  TreeParseResult,
  TreeWithMeta,
} from './types.ts';

export type {
  BehaviorNode,
  BehaviorNodeKind,
  BehaviorStatus,
  BehaviorTreeIR,
  BehaviorTreeWithMeta,
  Diagnostic,
  EdgeFormatMeta,
  HeaderPropKey,
  NodeFormatMeta,
  SearchNode,
  SearchNodeStatus,
  SearchTreeIR,
  SearchTreeMode,
  SearchTreeWithMeta,
  SourceSpan,
  TreeDialectId,
  TreeExtraEdge,
  TreeExtraEdgeKind,
  TreeFamilyIR,
  TreeIR,
  TreeMode,
  TreeNode,
  TreeParseResult,
  TreeSyntaxMeta,
  TreeWithMeta,
} from './types.ts';

export {
  BEHAVIOR_TREE_KEYWORDS,
  parseBehaviorTree,
  serializeBehaviorTree,
} from './behavior_tree.ts';
export {
  SEARCH_TREE_KEYWORDS,
  parseSearchTree,
  serializeSearchTree,
} from './search_tree.ts';
export { TREE_KEYWORDS, parseTree, serializeTree } from './tree.ts';

export const diagramIds: readonly TreeDialectId[] = Object.freeze([
  'tree',
  'behaviorTree',
  'searchTree',
]);

export const TREE_FAMILY_KEYWORDS: readonly string[] = Object.freeze([
  ...TREE_KEYWORDS,
  ...BEHAVIOR_TREE_KEYWORDS,
  ...SEARCH_TREE_KEYWORDS,
]);

/**
 * Parse any tree-family topology diagram (`tree`/`trie`/`merkle`/`dendrogram`,
 * `behaviorTree`/`bt`, `searchTree`/`mcts`/`tot`/`beam`/`proofTree`) into a
 * `@mallard/core`-compatible IR with 1-based diagnostics.
 */
export function parse(source: string): TreeParseResult {
  const pre = preprocessTreeSource(source);
  const loc = findKeywordLocation(pre.body);
  const kw = loc?.keyword ?? '';

  if (TREE_KEYWORDS.includes(kw)) {
    return parseTree(source, pre);
  }
  if (BEHAVIOR_TREE_KEYWORDS.includes(kw)) {
    return parseBehaviorTree(source, pre);
  }
  if (SEARCH_TREE_KEYWORDS.includes(kw)) {
    return parseSearchTree(source, pre);
  }

  const diagnostics = [...pre.diagnostics];
  diagnostics.push(
    makeError(
      loc?.line ?? 1,
      loc?.column ?? 1,
      kw ? `Unsupported or invalid tree-family diagram keyword '${kw}'` : 'Missing tree-family diagram keyword',
      pre.bodyLineOffset,
    ),
  );
  return {
    ir: {
      type: 'tree',
      keyword: kw || 'tree',
      root: [],
      envelope: pre.envelope,
      meta: { eol: pre.eol, trailingNewline: pre.trailingNewline },
    },
    diagnostics,
  };
}

/** Serialize any `TreeIR`, `BehaviorTreeIR`, or `SearchTreeIR` to lossless, byte-idempotent Mallard text. */
export function serialize(ir: TreeFamilyIR): string {
  switch (ir.type) {
    case 'tree':
      return serializeTree(ir as TreeWithMeta);
    case 'behaviorTree':
      return serializeBehaviorTree(ir as BehaviorTreeWithMeta);
    case 'searchTree':
      return serializeSearchTree(ir as SearchTreeWithMeta);
    default:
      throw new Error(`Unsupported tree-family IR type '${String((ir as { type?: unknown })?.type)}'`);
  }
}
