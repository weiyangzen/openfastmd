# Mallard

Mallard is an **MIT-licensed open diagram language standard** and headless monochrome reference toolkit.
It is a strict superset of pinned `mermaid@11.14.0` (covering all 30 upstream diagram types with lossless
opaque passthrough for unknown keywords) extended with **3 families / 7 classes of mathematical topologies**
for Agent and Human-Agent Interaction (HAI) systems, plus bidirectional **Graph ↔ Matrix** algebra and seven mathematical dialects.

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
- `packages/scene` (`@mallard/scene`) — Frozen, versioned vector geometry, a typed writer and 16 registered components.
- `dialects/math` (`@mallard/dialect-math`) — Seven bounded math codecs with UTF-16 source indexes.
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
npx mallard render conformance/math/phasePortrait.mmd > field.svg
npx mallard matrix conformance/math/markovChain.mmd --json
npx mallard check-compat diagram.mmd
```

---

## Math and scene APIs

The CLI and the `mallard` fence recognize **45 dialect IDs**. The original 30 upstream and eight topology IDs also work in `mermaid` fences. Only the exact case-sensitive keywords below select math. The aliases `hasse TD` and `venn` keep their original meanings. A directional header such as `proofTree TD` retains the legacy search-tree grammar. Bare `proofTree` selects natural deduction in Mallard.

| Keyword | Example | Geometry |
| --- | --- | --- |
| `commutativeDiagram` | [Square](conformance/math/commutativeDiagram.mmd) | Objects, morphisms and corners |
| `hasseDiagram` | [Diamond](conformance/math/hasseDiagram.mmd) | Covers, bounds, joins and meets |
| `mathPlot` | [Curves](conformance/math/mathPlot.mmd) | Samples, gaps, shaded integrals and tangent lines |
| `vennDiagram` | [Three sets](conformance/math/vennDiagram.mmd) | Euler regions and set operations |
| `proofTree` | [Deduction](conformance/math/proofTree.mmd) | Measured inference bars and discharges |
| `phasePortrait` | [Oscillator](conformance/math/phasePortrait.mmd) | Vector field and RK4 trajectories |
| `markovChain` | [Transitions](conformance/math/markovChain.mmd) | Graph, matrix or split view with edge IDs |

`@mallard/dialect-math` exposes `parse`, `serialize`, and `serializeCanonical`. Check diagnostics before consuming IR. The source index retains half-open UTF-16 offsets, comments and original line endings. `@mallard/core` validates hydrated IR, runs bounded arithmetic bytecode, and exposes `projectMarkov` for a dense transition matrix with parallel edge IDs and source spans. Use [the math manifest](conformance/math/manifest.json) for independent fixture, geometry, and SVG hashes and rejection diagnostics.

For a transition view, `markovLinkage(ir, order)` in `@mallard/meta` maps cell selections to edge IDs and spans. `stageMarkovPatch` validates explicit per-edge changes and returns one fence-local line patch with the original digest and epoch. A host must recheck writability, digest and epoch before applying it. No file I/O occurs in these helpers.

`compileDiagramScene(ir, { view: 'split' })` in `@mallard/scene` returns immutable geometry. Its 16 primitives are `canvasField`, `nodeFrame`, `portRow`, `metricGrid`, `valueMeter`, `statusBadge`, `connector`, `contourHull`, `matrixGrid`, `axisPlot`, `vectorArrow`, `proofBar`, `vennRegion`, `annotationPill`, `vectorIcon`, and `mathGlyph`. Use `sceneDigest` to compare geometry across renders. The last two interpreter layers add focus and pick targets only in live mode.

```ts
import { parse, renderMathToSvg } from '@mallard/meta'
import { sha256Hex, isMathIR } from '@mallard/core'

const source = 'hasseDiagram\na < b\nb < c\na < c'
const { ir, diagnostics } = parse(source)
if (!isMathIR(ir)) throw new Error(JSON.stringify(diagnostics))
const sink = new Set<string>()
const copies = [0, 1].map(occurrence => renderMathToSvg(ir, {
  scope: { documentDigest: sha256Hex(source), fence: 0, occurrence, view: 'single' },
  sink
}))
```

For a single standalone SVG the renderer derives a deterministic scope. For a composed document pass its SHA-256 digest, zero-based fence and occurrence ordinals, view, and one shared sink per output. Reuse identical scopes on subsequent renders into a fresh sink. Static SVG contains no controls. `renderDiagramToSvg` requires supported geometry. Opaque input needs a separate upstream layout service.

## License & Contributions

MIT License (see `LICENSE`). Contributions submitted to `weiyangzen/mallard` are accepted under MIT.
