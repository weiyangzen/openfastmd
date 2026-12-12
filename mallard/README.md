# Mallard

Mallard is an MIT-licensed open diagram language standard and headless monochrome reference toolkit.
It is a strict superset of pinned `mermaid@11.14.0` (covering all 30 upstream diagram types with lossless
opaque passthrough for unknown keywords) extended with 3 families / 7 classes of mathematical topologies
for Agent and Human-Agent Interaction (HAI) systems, plus bidirectional Graph <-> Matrix algebra.

## Workspace Layout

- `packages/spec` (`@mallard/spec`) — AST/IR/envelope/canvas JSON Schemas, lexer, keywords, and diagnostic codes.
- `packages/core` (`@mallard/core`) — Unified IR, adjacency/DSM/transition/incidence matrix projections, and deterministic reorderings (`topological`, `rcm`, `spectral`).
- `packages/canvas-contract` (`@mallard/canvas-contract`) — Three-state coupled canvas operation contract and linkage map.
- `packages/envelope` (`@mallard/envelope`) — Single-file Markdown fence header (`mallard:`) encoder/decoder with lossless foreign-key preservation.
- `packages/render-bw` (`@mallard/render-bw`) — Strictly monochrome (`chroma = 0`) deterministic SVG/matrix reference renderer and upstream Mermaid adapter.
- `dialects/mermaid-compat` (`@mallard/mermaid-compat`) — Full `mermaid@11.14.0` dialect suite across all 30 upstream diagram types and forward aliases.
- `dialects/topology` (`@mallard/topology`) — Tree (`tree`, `behaviorTree`, `searchTree`), matrix (`matrix` / `dsm` / `transition` / `incidence`), DAG/poset (`dag`, `causalDag`, `hasse`), hypergraph (`hypergraph`), Petri net (`petriNet`), and typed wiring (`wiringDiagram`) dialects.
- `meta` (`@mallard/meta`) — Unified meta package (`parse`, `serialize`, `diagramIds`) and headless `mallard` CLI.
- `docs/` — Normative Mallard specification and Agent/HAI topology specification.
- `conformance/` — Pinned upstream Mermaid conformance corpus and topology positive/negative test fixtures.

## CLI Usage

```bash
npx mallard parse diagram.mmd
npx mallard validate diagram.mmd
npx mallard format diagram.mmd
npx mallard matrix diagram.mmd --reorder topological
npx mallard svg diagram.mmd --polarity light
npx mallard check-compat diagram.mmd
```

## License & Contributions

MIT License (see `LICENSE`). Contributions submitted to `weiyangzen/mallard` are accepted under MIT.
