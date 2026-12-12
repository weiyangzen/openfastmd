// Inline journey sources shared by a leaf slice and the assembled full journey (FM-M-04).
import { createHash } from 'node:crypto';

/** J-01: statements of the superset flowchart that a lossless serializer must keep. */
export const SURVIVORS: [string, RegExp][] = [
  ['comment', /%% top-level comment survives the round trip/], ['init directive', /%%\{\s*init\s*:/], ['layout', /layout:\s*["']?elk/],
  ['mallard header', /mallard:/], ['accTitle', /accTitle\s*:\s*Release pipeline/], ['accDescr', /accDescr\s*:\s*Plan, build/],
  ['nested direction', /direction TB[\s\S]*direction LR/], ['classDef', /classDef\s+warn/], ['class', /class\s+gate\s+warn/],
  ['style', /style\s+archive/], ['linkStyle', /linkStyle\s+1/], ['click', /click\s+plan/], ['edge id', /e1@/], ['invisible edge', /~~~/],
  ['shape', /shape:\s*cyl/], ['markdown string', /"`\*\*Ship\*\* _it_`"/],
];

export const sha = (s: string) => createHash('sha256').update(s).digest('hex');
/** J-03 Merkle tree: internal digest = sha256(concatenated child hex digests); `tamper` alters one leaf. */
export function merkle(tamper = false) {
  const a = sha('alpha'), b = sha('beta'), c = sha('gamma'), mid = sha(b + c), root = sha(a + mid);
  return ['tree TD', '  mode: merkle', `  root "Bundle" [digest=sha256:${root}, verified=true]`, `    a "notes" [digest=sha256:${a}, verified=true]`,
    `    mid "src" [digest=sha256:${mid}, verified=true]`, `      b "core" [digest=sha256:${tamper ? sha('evil') : b}, verified=true]`,
    `      c "render" [digest=sha256:${c}, verified=true]`].join('\n');
}

/** J-03: the five tree kinds, each with the markers its serialization must keep. */
export const J03: { name: string; text: string; keep: RegExp[] }[] = [
  { name: 'spanning tree + back/cross edges', keep: [/back\s+bridge\s*->\s*app/, /cross\s+bridge\s*->\s*ir/],
    text: 'tree LR\n  app "App"\n    ui "UI Shell"\n      bridge "Bridge"\n    core "Core"\n      ir "IR"\n  back bridge -> app "reload loop"\n  cross bridge -> ir "shared types"' },
  { name: 'merkle tree', keep: [/mode:\s*merkle/, /sha256:/], text: merkle() },
  { name: 'behaviorTree seq/fallback/parallel(2/3)/humanGate', keep: [/parallel\(2\/3\)/, /humanGate/, /fallback/, /blocked_human/],
    text: 'behaviorTree TD\n  root: seq "Release" [status=running]\n    gather: parallel(2/3) "Gather"\n      a: act "Logs" [status=success]\n      b: act "Metrics" [status=running]\n      c: act "Traces" [status=failure]\n    pick: fallback "Artifact"\n      cache: act "Cache" [status=failure]\n      build: act "Build" [status=success]\n    gate: humanGate "Owner Sign-off" [status=blocked_human]\n      push: act "Publish" [status=idle]' },
  { name: 'searchTree N/V/P/UCB + pv + collapsePruned', keep: [/collapsePruned:\s*true/, /pv=true/, /ucb=1\.21/, /status=pruned/],
    text: 'searchTree TD\n  mode: mcts\n  collapsePruned: true\n  s0 "Root" [N=120, V=0.74, status=active]\n    s1 "Plan A" [N=82, V=0.86, P=0.60, ucb=1.21, status=verified, pv=true]\n      s1a "Split" [N=54, V=0.91, status=verified, pv=true]\n    s2 "Plan B" [N=38, V=0.32, P=0.40, status=pruned]' },
  { name: 'proofTree', keep: [/rule=impI/, /discharge=h1/, /premises=h1/],
    text: 'proofTree TD\n  c "A and B implies B and A" [rule=impI, discharge=h1, status=verified]\n    d "B and A" [rule=andI, status=verified]\n      b "B" [rule=andE2, premises=h1, status=verified]\n      a "A" [rule=andE1, premises=h1, status=verified]' },
];
export const PARALLEL_4_OF_3 = 'behaviorTree TD\n  root: parallel(4/3) "Impossible Quorum"\n    a: act "A"\n    b: act "B"\n    c: act "C"';

/** J-05 invalid sources -> expected error code reported on one of `lines`. */
export const J05_INVALID: { name: string; text: string; code: string; lines: number[] }[] = [
  { name: 'planted 3-cycle', code: 'E_DAG_CYCLE', lines: [5, 6, 7], text: 'dag dependency\n  a "A"\n  b "B"\n  c "C"\n  a --> b\n  b --> c\n  c --> a' },
  { name: 'petri place -> place', code: 'E_PETRI_NOT_BIPARTITE', lines: [6], text: 'petriNet LR\n  place p_a "A" [tokens=1]\n  place p_b "B"\n  transition t "T"\n  p_a --> t\n  p_a --> p_b' },
  { name: 'wiring type mismatch', code: 'E_PORT_TYPE_MISMATCH', lines: [4],
    text: 'wiringDiagram LR\n  box planner "Planner" (in prompt: Text) -> (out plan: PlanTree)\n  box exec "Executor" (in input: Report) -> (out result: Report)\n  wire planner.plan -> exec.input' },
];
export const CAUSAL = 'causalDag LR\n  observed X "Treatment"\n  observed Y "Outcome"\n  observed Z "Age"\n  observed W "Noise"\n  observed C "Collider"\n  Z --> X\n  Z --> Y\n  X --> Y\n  W --> Y\n  X --> C\n  Y --> C\n  do(X=1)';
export const HYPER = 'hypergraph directed\n  vertex A "Spec A"\n  vertex B "Spec B"\n  vertex C "Draft C"\n  vertex D "Reviewer"\n  hyperedge e1 "Synthesize" { A, B } => { C }\n  hyperedge e2 "Review" { C } => { D }';
