import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import * as core from '@mallard/core';
import { decodeFence } from '@mallard/envelope';
import {
  diagramIds,
  parse,
  parseBehaviorTree,
  parseSearchTree,
  parseTree,
  serialize,
  TREE_FAMILY_KEYWORDS,
} from './index.ts';

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const errors = (res: { diagnostics: Array<{ severity: string; code: string; line: number; column: number }> }) =>
  res.diagnostics.filter((d) => d.severity === 'error');

function assertRoundTripIdempotent(source: string, label: string): string {
  const r0 = parse(source);
  assert.deepEqual(errors(r0), [], `${label}: expected zero parse errors`);
  const s1 = serialize(r0.ir);
  const r1 = parse(s1);
  assert.deepEqual(errors(r1), [], `${label}: serialized output failed re-parse`);
  const s2 = serialize(r1.ir);
  assert.equal(s2, s1, `${label}: serialize(parse(S1).ir) !== S1`);
  return s1;
}

test('diagramIds and TREE_FAMILY_KEYWORDS expose expected entries', () => {
  assert.deepEqual([...diagramIds], ['tree', 'behaviorTree', 'searchTree']);
  for (const kw of ['tree', 'trie', 'merkle', 'dendrogram', 'behaviorTree', 'bt', 'searchTree', 'mcts', 'tot', 'beam', 'proofTree']) {
    assert.ok(TREE_FAMILY_KEYWORDS.includes(kw), `missing keyword ${kw}`);
  }
});

test('tree: ordered, trie (empty root label), dendrogram forest, spanning + extra edges', () => {
  const ordered = [
    'tree TD',
    '  root "Release Plan"',
    '    spec "Write Spec" [collapsed=false]',
    '    impl "Implement"',
    '      core "Core IR"',
    '      render "Renderer"',
    '    ship "Ship"',
  ].join('\n');
  const sOrdered = assertRoundTripIdempotent(ordered, 'ordered');
  assert.equal(sOrdered, ordered);

  const trie = [
    'tree TD',
    '  mode: trie',
    '  r ""',
    '    s "/s"',
    '      sk "kill" [terminal=true]',
    '      se "earch" [terminal=true]',
    '    d "/deploy" [terminal=true]',
  ].join('\n');
  const sTrie = assertRoundTripIdempotent(trie, 'trie');
  assert.equal(sTrie, trie);
  assert.equal((parseTree(trie).ir.root as core.TreeNode).label, '');

  const dendrogram = [
    'tree TD',
    '  mode: dendrogram',
    '  forest: true',
    '  c1 "Cluster 1" [height=0.82]',
    '    m1 "memory: tools" [height=0.0]',
    '    m2 "memory: routes" [height=0.0]',
    '  c2 "Cluster 2" [height=0.64]',
    '    m3 "memory: owner prefs" [height=0.0]',
  ].join('\n');
  const sDendro = assertRoundTripIdempotent(dendrogram, 'dendrogram-forest');
  assert.equal(sDendro, dendrogram);
  const dendroIr = parseTree(dendrogram).ir;
  assert.equal(dendroIr.forest, true);
  assert.equal(Array.isArray(dendroIr.root), true);
  assert.equal((dendroIr.root as core.TreeNode[]).length, 2);

  const spanning = [
    'tree LR',
    '  app "App"',
    '    ui "UI Shell"',
    '      bridge "Bridge"',
    '    core "Core"',
    '      ir "IR"',
    '  back bridge -> app "reload loop"',
    '  cross bridge -> ir "shared types"',
    '  forward app -> ir "shortcut"',
  ].join('\n');
  const sSpanning = assertRoundTripIdempotent(spanning, 'spanning');
  assert.equal(sSpanning, spanning);
  const spanIr = parseTree(spanning).ir;
  assert.equal(spanIr.extraEdges?.length, 3);
  const adj = core.toAdjacencyMatrix(spanIr);
  assert.equal(adj.rows.length, 5);
  assert.equal(adj.values[adj.rows.indexOf('bridge')][adj.cols.indexOf('app')], 1);
  assert.equal(adj.values[adj.rows.indexOf('bridge')][adj.cols.indexOf('ir')], 1);
});

test('tree: mode aliases (trie/merkle/dendrogram), hyphenated ids, and node named back', () => {
  const hLeaf = sha('leaf');
  const hRoot = sha(hLeaf);
  const merkleAlias = [
    'merkle LR',
    `  root-1 "Root" [digest=sha256:${hRoot}, verified=true]`,
    `    leaf-1 "Leaf" [digest=sha256:${hLeaf}, verified=true]`,
  ].join('\n');
  const rMerkle = parse(merkleAlias);
  assert.deepEqual(errors(rMerkle), []);
  assert.equal(rMerkle.ir.type, 'tree');
  assert.equal((rMerkle.ir as core.TreeIR).mode, 'merkle');
  assertRoundTripIdempotent(merkleAlias, 'merkle-alias');

  const backNode = [
    'tree TD',
    '  root "Top"',
    '    back "Go Back"',
    '    forward "Go Forward"',
  ].join('\n');
  assert.equal(assertRoundTripIdempotent(backNode, 'node-named-back'), backNode);
});

test('tree validation errors: E_MERKLE_MISMATCH, E_TREE_MULTIPLE_PARENTS, E_TREE_MULTIPLE_ROOTS', () => {
  const a = sha('spec');
  const b = sha('core');
  const c = sha('render');
  const mid = sha(b + c);
  const root = sha(a + mid);

  const validMerkle = [
    'tree TD',
    '  mode: merkle',
    `  root "Bundle" [digest=sha256:${root}, verified=true]`,
    `    spec "spec.md" [digest=sha256:${a}, verified=true]`,
    `    src "src/" [digest=sha256:${mid}, verified=true]`,
    `      core "core.ts" [digest=sha256:${b}, verified=true]`,
    `      render "render.ts" [digest=sha256:${c}, verified=true]`,
  ].join('\n');
  assert.equal(assertRoundTripIdempotent(validMerkle, 'valid-merkle'), validMerkle);

  const tamperedMerkle = [
    '%% expect-error: E_MERKLE_MISMATCH',
    'tree TD',
    '  mode: merkle',
    `  root "Bundle" [digest=sha256:${root}, verified=true]`,
    `    spec "spec.md" [digest=sha256:${a}, verified=true]`,
    `    src "src/" [digest=sha256:${mid}, verified=true]`,
    `      core "core.ts" [digest=sha256:${sha('evil')}, verified=true]`,
    `      render "render.ts" [digest=sha256:${c}, verified=true]`,
  ].join('\n');
  const merkleErrs = errors(parse(tamperedMerkle));
  assert.ok(merkleErrs.some((d) => d.code === 'E_MERKLE_MISMATCH' && d.line === 6 && d.column >= 1));

  const twoParents = [
    '%% expect-error: E_TREE_MULTIPLE_PARENTS',
    'tree TD',
    '  root "Root"',
    '    a "A"',
    '      x "Shared"',
    '    b "B"',
    '      x "Shared"',
  ].join('\n');
  const parentErrs = errors(parse(twoParents));
  assert.ok(parentErrs.some((d) => d.code === 'E_TREE_MULTIPLE_PARENTS' && d.line === 7 && d.column >= 1));

  const twoRoots = [
    '%% expect-error: E_TREE_MULTIPLE_ROOTS',
    'tree TD',
    '  first "First"',
    '    a "A"',
    '  second "Second"',
    '    b "B"',
  ].join('\n');
  const rootErrs = errors(parse(twoRoots));
  assert.ok(rootErrs.some((d) => d.code === 'E_TREE_MULTIPLE_ROOTS' && d.line === 5 && d.column >= 1));
});

test('behaviorTree: frontmatter preservation, controls, decorators, bt alias, and exact line errors', () => {
  const publishWithFm = [
    '---',
    'mallard:',
    '  view: canvas',
    '  style:',
    '    preset: slot:neutral-wireframe',
    '---',
    'behaviorTree TD',
    '  root: seq "Publish Release" [status=running]',
    '    check: cond "All Oracles Green" [status=success]',
    '    plan: fallback "Acquire Artifact" [status=success]',
    '      cache: act "Fetch Verified Build" [status=failure]',
    '      build: act "Compile Clean Release" [status=success]',
    '    gate: humanGate "Owner Sign-off" [status=blocked_human, owner=human]',
    '      push: act "Publish Public Tag" [status=idle]',
  ].join('\n');
  const sPub = assertRoundTripIdempotent(publishWithFm, 'bt-publish');
  assert.equal(sPub, publishWithFm);
  assert.deepEqual(decodeFence(sPub).mallard, { view: 'canvas', style: { preset: 'slot:neutral-wireframe' } });

  const decoratorsAndParallel = [
    'behaviorTree TD',
    '  root: parallel(2/3) "Gather Evidence" [status=running]',
    '    a: retry(3) "Retry Fetch"',
    '      fetch: act "Fetch Logs" [status=running]',
    '    b: timeout(5000) "Bounded Probe"',
    '      probe: act "Probe Host" [status=success]',
    '    c: inverter "Not Blocked"',
    '      blocked: cond "Is Blocked" [status=failure]',
  ].join('\n');
  assert.equal(assertRoundTripIdempotent(decoratorsAndParallel, 'bt-parallel-decorators'), decoratorsAndParallel);

  const btReactive = [
    'bt LR',
    '  root: reactiveSeq "Keep Safe"',
    '    safe: guard(battery > 20) "Battery Guard"',
    '      ok: cond "Battery OK" [status=success]',
    '    work: reactiveFallback "Do Work"',
    '      fast: act "Fast Path" [status=failure]',
    '      slow: act "Slow Path" [status=running]',
    '    gate: humanGate(owner-signoff) "Sign off" [status=blocked_human, owner=human]',
    '      done: act "Done" [status=idle]',
  ].join('\n');
  assert.equal(assertRoundTripIdempotent(btReactive, 'bt-reactive-alias'), btReactive);

  const badParallel = [
    '%% expect-error: E_BT_PARALLEL_THRESHOLD',
    'behaviorTree TD',
    '  root: parallel(4/3) "Impossible"',
    '    a: act "A"',
    '    b: act "B"',
    '    c: act "C"',
  ].join('\n');
  assert.ok(errors(parse(badParallel)).some((d) => d.code === 'E_BT_PARALLEL_THRESHOLD' && d.line === 3));

  const badDecorator = [
    '%% expect-error: E_BT_DECORATOR_ARITY',
    'behaviorTree TD',
    '  root: seq "Root"',
    '    r: retry(2) "Retry"',
    '      a: act "A"',
    '      b: act "B"',
  ].join('\n');
  assert.ok(errors(parse(badDecorator)).some((d) => d.code === 'E_BT_DECORATOR_ARITY' && d.line === 4));

  const emptyCtrl = [
    '%% expect-error: E_BT_EMPTY_CONTROL',
    'behaviorTree TD',
    '  root: seq "Root"',
    '    empty: fallback "Empty"',
    '    a: act "A"',
  ].join('\n');
  assert.ok(errors(parse(emptyCtrl)).some((d) => d.code === 'E_BT_EMPTY_CONTROL' && d.line === 4));

  const badStatus = [
    '%% expect-error: E_BT_STATUS_INVALID',
    'behaviorTree TD',
    '  root: seq "Root" [status=sleeping]',
    '    a: act "A" [status=idle]',
  ].join('\n');
  assert.ok(errors(parse(badStatus)).some((d) => d.code === 'E_BT_STATUS_INVALID' && d.line === 3));
});

test('searchTree: mcts, tot, beam, proofTree aliases and invariant checks', () => {
  const mcts = [
    'searchTree TD',
    '  mode: mcts',
    '  s0 "Root Prompt" [N=120, V=0.74, status=active]',
    '    s1 "Plan A: Monorepo" [N=82, V=0.86, P=0.60, status=verified, pv=true]',
    '      s1a "Split Spec & Studio" [N=54, V=0.91, status=verified, pv=true]',
    '      s1b "Keep Monolith" [N=28, V=0.41, status=pruned]',
    '    s2 "Plan B: Fork Mermaid" [N=38, V=0.32, P=0.40, status=pruned]',
  ].join('\n');
  assert.equal(assertRoundTripIdempotent(mcts, 'mcts'), mcts);

  const tot = [
    'tot TD',
    '  collapsePruned: true',
    '  highlightPrincipalVariation: true',
    '  t0 "Question" [N=10, status=expanded, actor=human]',
    '    t1 "Thought 1" [N=6, V=0.7, P=0.5, ucb=1.12, status=expanded, actor=agent, pv=true]',
    '      t1a "Thought 1a" [N=4, V=0.8, status=terminal, actor=agent, pv=true]',
    '    t2 "Thought 2" [N=4, V=0.2, P=0.5, status=pruned, actor=agent]',
  ].join('\n');
  assert.equal(assertRoundTripIdempotent(tot, 'tot'), tot);
  const totIr = parseSearchTree(tot).ir;
  assert.equal(totIr.mode, 'tot');
  assert.equal(totIr.collapsePruned, true);
  assert.equal(totIr.highlightPrincipalVariation, true);

  const proof = [
    'proofTree TD',
    '  c "A and B implies B and A" [rule=impI, discharge=h1, status=verified]',
    '    d "B and A" [rule=andI, status=verified]',
    '      b "B" [rule=andE2, premises=h1, status=verified]',
    '      a "A" [rule=andE1, premises=h1, status=verified]',
  ].join('\n');
  assert.equal(assertRoundTripIdempotent(proof, 'proofTree'), proof);
  assert.equal(parseSearchTree(proof).ir.mode, 'proof');

  const negVisits = [
    '%% expect-error: E_SEARCH_NEGATIVE_VISITS',
    'searchTree TD',
    '  mode: mcts',
    '  s0 "Root" [N=10, V=0.5, status=active]',
    '    s1 "Child" [N=-3, V=0.2, P=0.5, status=expanded]',
  ].join('\n');
  assert.ok(errors(parse(negVisits)).some((d) => d.code === 'E_SEARCH_NEGATIVE_VISITS' && d.line === 5));

  const badPrior = [
    '%% expect-error: E_SEARCH_PRIOR_RANGE',
    'mcts TD',
    '  s0 "Root" [N=10, status=active]',
    '    s1 "Child" [N=4, V=0.2, P=1.4, status=expanded]',
  ].join('\n');
  assert.ok(errors(parse(badPrior)).some((d) => d.code === 'E_SEARCH_PRIOR_RANGE' && d.line === 4));

  const badSearchStatus = [
    '%% expect-error: E_SEARCH_STATUS_INVALID',
    'searchTree TD',
    '  mode: mcts',
    '  s0 "Root" [N=10, status=dreaming]',
  ].join('\n');
  assert.ok(errors(parse(badSearchStatus)).some((d) => d.code === 'E_SEARCH_STATUS_INVALID' && d.line === 4));
});

test('comments, directives, accTitle/accDescr, CRLF, synthetic builder IRs, and mutations round-trip cleanly', () => {
  const withExtras = [
    '---',
    'title: Tree Suite',
    'mallard:',
    '  view: canvas',
    '---',
    '%%{init: {"theme": "base"}}%%',
    '%% top comment',
    'tree TD',
    '  accTitle: Release Hierarchy',
    '  accDescr {',
    '    Multi line',
    '    description',
    '  }',
    '  %% before root',
    '  root "Root" %% inline on root',
    '    child "Child" [note="has, comma"]',
  ].join('\n');
  assert.equal(assertRoundTripIdempotent(withExtras, 'extras'), withExtras);

  const crlf = 'tree TD\r\n  root "A"\r\n    b "B"\r\n';
  assert.equal(assertRoundTripIdempotent(crlf, 'crlf'), crlf);

  const synTree = core.tree({
    mode: 'spanning',
    root: { id: 'r', label: 'Root', children: [{ id: 'a' }] },
    extraEdges: [{ kind: 'back', from: 'a', to: 'r', label: 'up' }],
  });
  const sSynTree = serialize(synTree);
  assert.equal(serialize(parse(sSynTree).ir), sSynTree);

  const synBt = core.behaviorTree({
    id: 'r',
    kind: 'retry',
    attrs: { arg: '3' },
    children: [{ id: 'a', kind: 'act', status: 'success' }],
  });
  const sSynBt = serialize(synBt);
  assert.match(sSynBt, /retry\(3\)/);
  assert.equal(serialize(parse(sSynBt).ir), sSynBt);

  const synSearch = core.searchTree({
    mode: 'beam',
    collapsePruned: true,
    root: { id: 'b0', N: 5, V: 0.9, P: 0.8, ucb: 1.4, pv: true, status: 'verified' },
  });
  const sSynSearch = serialize(synSearch);
  assert.equal(serialize(parse(sSynSearch).ir), sSynSearch);

  // Mutating a parsed IR reflects in serialize() output cleanly.
  const parsed = parse('tree TD\n  root "Old"\n    c "Child" [height=0.0]\n');
  const treeIr = parsed.ir as core.TreeIR;
  treeIr.mode = 'dendrogram';
  treeIr.forest = true;
  (treeIr.root as core.TreeNode).label = 'New';
  (treeIr.root as core.TreeNode).children![0].attrs!.height = 0.5;
  const mutated = serialize(treeIr);
  assert.match(mutated, /mode: dendrogram/);
  assert.match(mutated, /forest: true/);
  assert.match(mutated, /root "New"/);
  assert.match(mutated, /height=0\.5/);
  assert.equal(serialize(parse(mutated).ir), mutated);

  const parsedSearch = parse('searchTree TD\n  s0 "Root" [N=1, status=active]\n');
  const searchIr = parsedSearch.ir as core.SearchTreeIR;
  searchIr.mode = 'tot';
  searchIr.collapsePruned = true;
  const mutatedSearch = serialize(searchIr);
  assert.match(mutatedSearch, /mode: tot/);
  assert.match(mutatedSearch, /collapsePruned: true/);
  assert.equal(serialize(parse(mutatedSearch).ir), mutatedSearch);

  // JSON round-trip of parsed IR still serializes idempotently.
  const jsonClone = JSON.parse(JSON.stringify(parse(withExtras).ir));
  assert.equal(serialize(jsonClone), withExtras);
});

test('syntax error reporting with 1-based line and column', () => {
  assert.ok(errors(parse('')).some((d) => d.code === 'E_SYNTAX' && d.line === 1 && d.column === 1));
  assert.ok(errors(parse('unknownDiagram TD\n  a')).some((d) => d.code === 'E_SYNTAX' && d.line === 1 && d.column === 1));
  assert.ok(errors(parse('tree TD')).some((d) => d.code === 'E_SYNTAX' && d.line === 1));
  assert.ok(errors(parse('behaviorTree TD\n  r: unknownKind "X"')).some((d) => d.code === 'E_SYNTAX' && d.line === 2));
  assert.ok(errors(parse('searchTree TD\n  s0 "R" [N=oops]')).some((d) => d.code === 'E_SYNTAX' && d.line === 2));
  assert.ok(errors(parse('tree TD\n  r "unclosed')).some((d) => d.code === 'E_UNCLOSED_STRING' && d.line === 2));
  assert.ok(errors(parse('tree TD\n  r "ok" [a=1')).some((d) => d.code === 'E_UNCLOSED_BRACKET' && d.line === 2));

  // Frontmatter line offset shifts diagnostics onto the real source line.
  const withFmErr = [
    '---',
    'mallard:',
    '  view: canvas',
    '---',
    'behaviorTree TD',
    '  root: parallel(4/3) "Bad"',
    '    a: act "A"',
    '    b: act "B"',
    '    c: act "C"',
  ].join('\n');
  assert.ok(errors(parse(withFmErr)).some((d) => d.code === 'E_BT_PARALLEL_THRESHOLD' && d.line === 6 && d.column === 3));

  assert.throws(() => parseBehaviorTree('behaviorTree TD\n  r: act "A"').ir && serialize({ type: 'invalid' } as any));
});
