# Mallard Agent & HAI Mathematical Topology Specification

Mallard Standard v1.0 defines **3 mathematical families** and **7 orthogonal primary topology primitives** for Agent orchestration, Human-AI interaction (HAI), multi-agent coordination, and causal/structural analysis.

## 1. Orthogonal Topology Taxonomy

| Family | # | Keyword (and Aliases) | Mathematical Object | Primary Use Cases |
|---|---|---|---|---|
| **I: Trees & Hierarchy** | 1 | `tree` (`trie`, `merkle`, `dendrogram`) | Rooted ordered labeled tree $T = (V, r, p, \prec, \lambda, \mu)$ | Task decomposition, ASTs, prefix tries, Merkle provenance chains, dendrograms, spanning trees + non-tree edges (`back`, `cross`, `forward`) |
| **I: Trees & Hierarchy** | 2 | `behaviorTree` (`bt`) | Control-flow tree $BT = (V_{\text{ctrl}} \cup V_{\text{leaf}}, r, \sigma, \text{status})$ | Reactive agent plans, `seq`/`fallback`/`parallel(m/n)`/`reactive*`, decorators (`retry`, `timeout`, `inverter`, `guard`, `humanGate`) |
| **I: Trees & Hierarchy** | 3 | `searchTree` (`mcts`, `tot`, `proofTree`) | Valued search / resolution tree | MCTS/ToT/beam search telemetry ($N, V, P, \text{UCB}$, `pv`, `collapsePruned`), natural deduction proof trees (`rule`, `premises`, `discharge`) |
| **II: Matrices & Algebra** | 4 | `matrix` (`adjacency`, `dsm`, `transition`, `incidence`, `attention`, `alignment`, `confusion`) | Typed matrix $M \in \mathbb{K}^{m \times n}$ with axis permutations | Multi-agent communication, architecture DSM (exposing upper-triangular feedback cycles), Markov/MDP transitions, incidence/attention matrices |
| **III: Partial Order, N-ary & Concurrent** | 5 | `dag` (`poset`, `causalDag`, `hasse`, `lattice`) | Acyclic digraph / SCM / Hasse lattice | Execution DAGs, causal models with `observed`/`latent`/`do(X=x)`/backdoor paths, Hasse transitive reduction and lattice extrema |
| **III: Partial Order, N-ary & Concurrent** | 6 | `hypergraph` (`bipartite`, `factorGraph`) | Hypergraph $H = (V, \mathcal{E})$ | Multi-party collaboration hyperedges, bipartite matching, probabilistic factor graphs (with Levi bipartite / incidence bijection) |
| **III: Partial Order, N-ary & Concurrent** | 7 | `petriNet` (`petri`) & `wiringDiagram` (`stringDiagram`, `portGraph`) | Petri net $(P, T, F, W, M_0)$; typed monoidal port graph | Concurrent resource locks, human approval gates (`gate=human`), inhibitor arcs (`o-->`), typed pipeline composition |

## 2. Syntax Overview

### 2.1 Behavior Trees, Search Trees, and Spanning/Merkle Trees

```mallard
behaviorTree TD
  root: seq "Publish Release" [status=running]
    check: cond "All Oracles Green" [status=success]
    plan: fallback "Acquire Artifact" [status=success]
      cache: act "Fetch Build" [status=failure]
      build: act "Clean Build" [status=success]
    gate: humanGate "Owner Sign-off" [status=blocked_human, owner=human]
      push: act "Publish Tag" [status=idle]
```

```mallard
searchTree TD
  mode: mcts
  collapsePruned: true
  s0 "Root Prompt" [N=120, V=0.74, status=active]
    s1 "Plan A" [N=82, V=0.86, P=0.60, ucb=1.21, status=verified, pv=true]
    s2 "Plan B" [N=38, V=0.32, P=0.40, status=pruned]
```

### 2.2 Sparse and Dense Matrices

Mallard supports both LLM-friendly sparse entries and dense tables:

```mallard
matrix dsm
  order: topological
  axes: [spec, core, dialects, surfaces]
  symmetric: false
  sparse:
    (spec, core) = 1 "schema"
    (core, dialects) = 1 "ir"
    (core, surfaces) = 1 "port"
    (surfaces, core) = 0.5 "feedback" [flag=cycle_violation]
```

```mallard
matrix transition
  axes: [Planner, Coder, Reviewer, Human]
  rowStochastic: true
  dense:
    |          | Planner | Coder | Reviewer | Human |
    | Planner  | 0.0     | 0.85  | 0.05     | 0.10  |
    | Coder    | 0.10    | 0.20  | 0.70     | 0.00  |
    | Reviewer | 0.15    | 0.55  | 0.00     | 0.30  |
    | Human    | 0.40    | 0.10  | 0.00     | 0.50  |
```

## 3. Graph–Matrix Duality & Reordering Contract

1. **Deterministic Projections**:
   - `toAdjacencyMatrix(ir, { aggregate? })`: maps `graph`, `dag`, `tree` (including `extraEdges`), and graph-like dialects to a square `MatrixIR` tracking `edgeIds[i][j]` per cell.
   - `fromMatrixToGraph(m)`: maps `adjacency`, `dsm`, and `transition` matrices back to weighted graph IR.
   - `toIncidenceMatrix(ir)` / `fromIncidenceMatrix(m)` / `toLeviBipartite(h)`: bijections between `hypergraph` / `petriNet` and signed incidence matrices ($-w$ for inputs/tails, $+w$ for outputs/heads) or Levi bipartite graphs.
2. **Matrix Reordering**:
   - `topological`: Kahn topological ordering exposing upper-triangular non-zero entries as `feedback` cycles.
   - `rcm`: Reverse Cuthill–McKee ordering minimizing matrix bandwidth.
   - `spectral`: normalized Laplacian Fiedler-vector ordering clustering cohesive blocks.
   - `manual`: preserves explicit user order stored in `mallard.canvas.matrixOrder`.

## 4. Machine-Checkable Topology Error Codes

All 25 static invariant diagnostics emitted by Mallard topology validators:

| Code | Invariant Violated |
|---|---|
| `E_TREE_MULTIPLE_PARENTS` | Node ID appears under more than one parent |
| `E_TREE_MULTIPLE_ROOTS` | Multiple top-level roots without `forest: true` |
| `E_MERKLE_MISMATCH` | Internal node digest != `sha256` of concatenated lowercase child hex digests in source order |
| `E_BT_PARALLEL_THRESHOLD` | `parallel(m/n)` violates `1 <= m <= n` or `n != children.length` |
| `E_BT_DECORATOR_ARITY` | Decorator (`retry`, `timeout`, `inverter`, `guard`, `humanGate`) child count != 1 |
| `E_BT_EMPTY_CONTROL` | Control node (`seq`, `fallback`, `parallel`, `reactive*`) has zero children |
| `E_BT_STATUS_INVALID` | Behavior tree status outside `idle\|running\|success\|failure\|blocked_human` |
| `E_SEARCH_NEGATIVE_VISITS` | Search tree visit count `N < 0` |
| `E_SEARCH_PRIOR_RANGE` | Search tree prior `P` outside `[0, 1]` |
| `E_SEARCH_STATUS_INVALID` | Search tree status outside `active\|expanded\|pruned\|terminal\|verified\|refuted` |
| `E_MATRIX_NOT_SQUARE` | `adjacency`, `dsm`, or `transition` matrix with `rows.length !== cols.length` |
| `E_MATRIX_DIMENSION` | Dense matrix row length differs from declared axis count |
| `E_ROW_STOCHASTIC` | `rowStochastic: true` row sum differs from `1` by more than `1e-6` |
| `E_MATRIX_NOT_SYMMETRIC` | `symmetric: true` matrix violates `M[i][j] === M[j][i]` |
| `E_MATRIX_UNKNOWN_AXIS` | Sparse entry references an undeclared axis ID |
| `E_DAG_CYCLE` | Directed cycle detected in `dag` (Kahn witness fails) |
| `E_HASSE_TRANSITIVE_EDGE` | `hasse` / `lattice` contains redundant transitive edge `u -> w` while `u -> v -> w` exists |
| `E_CAUSAL_UNKNOWN_INTERVENTION` | `do(X=x)` references an undeclared variable |
| `E_HYPEREDGE_EMPTY` | Hyperedge declares zero endpoints |
| `E_HYPEREDGE_UNKNOWN_VERTEX` | Hyperedge endpoint references an undeclared vertex |
| `E_BIPARTITE_COLORING` | `bipartite` graph/hypergraph is not 2-colorable (odd cycle) |
| `E_PETRI_NOT_BIPARTITE` | Arc connects `place -> place` or `transition -> transition` |
| `E_PETRI_NEGATIVE_TOKENS` | Place initial marking `tokens < 0` |
| `E_PORT_TYPE_MISMATCH` | Wire connects output port and input port of incompatible types |
| `E_PORT_UNKNOWN` | Wire endpoint references an undeclared box port |

## 5. Monochrome Open Reference Rendering (`chroma = 0`)

The open Mallard reference renderer produces deterministic, script-free, strictly monochrome (`r === g === b`, `chroma = 0`) SVGs and semantic HTML tables for the 7 topology families and `MatrixIR`. Structural highlights (DSM feedback cycles, MCTS principal variations, `humanGate` nodes) are encoded via double borders, dashed/hatched geometry, and inverted badges (`[CYCLE]`, `[PV]`, `[HUMAN]`).
