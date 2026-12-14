# Mallard

Mallard is an **MIT-licensed open diagram language standard** and headless monochrome reference toolkit.
It is a strict superset of pinned `mermaid@11.14.0` (covering all 30 upstream diagram types with lossless
opaque passthrough for unknown keywords) extended with **3 families / 7 classes of mathematical topologies**
for Agent and Human-Agent Interaction (HAI) systems, plus bidirectional **Graph ↔ Matrix** algebra.

> **中文简介**：Mallard 是 MIT 协议开源的图表语言标准与纯黑白无头参考工具集（Mermaid v11.14.0 严格超集 + 7 类 Agent/HAI 数学拓扑 + `mallard:` 单文件围栏元数据规范）。

---

## Ecosystem Relationship（与 OpenFastMD / FastMD 的关系）

Mallard is the shared diagram layer behind both editions of the FastMD Markdown viewer:

- **[weiyangzen/mallard](https://github.com/weiyangzen/mallard)** (this repository, **MIT**):
  The standalone diagram specification, AST/IR/envelope/canvas JSON Schemas, Mermaid compatibility suite, Agent/HAI topology dialects, bidirectional Graph ↔ Matrix projections, strictly monochrome (`chroma = 0`) SVG reference renderer, and the headless `mallard` CLI.
- **[weiyangzen/openfastmd](https://github.com/weiyangzen/openfastmd)** (**MIT**, Open Edition):
  Cross-platform offline Markdown viewer & inline editor (macOS, Windows 11, Ubuntu, iOS, Android, Web) that embeds Mallard with a single **monochrome wireframe (`chroma = 0`)** read-only diagram surface and lossless `mallard:` fence preservation.
- **FastMD** (Commercial Closed Edition):
  Uses the exact same Mallard syntax and single-file `mallard:` YAML fence envelope, adding a multi-style polychrome visual studio (21 style presets + background programs) and a coupled interactive canvas that writes visual edits back directly to the same Markdown fence without creating sidecar files.

Because every style hint and canvas coordinate lives inside the optional `mallard:` YAML frontmatter block of a ```` ```mermaid ```` or ```` ```mallard ```` fence, documents move freely between `mallard` CLI, OpenFastMD, and FastMD with zero lock-in and zero sidecar files.

---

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

---

## CLI Usage

```bash
npx mallard parse diagram.mmd
npx mallard validate diagram.mmd
npx mallard format diagram.mmd
npx mallard matrix diagram.mmd --reorder topological
npx mallard svg diagram.mmd --polarity light
npx mallard check-compat diagram.mmd
```

---

## License & Contributions

MIT License (see `LICENSE`). Contributions submitted to `weiyangzen/mallard` are accepted under MIT.
