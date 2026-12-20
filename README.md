# OpenFastMD

**Instant, offline-first Markdown preview, inline editing, and 45-dialect Mallard mathematical & topology diagram rendering across macOS, Windows 11, Ubuntu, iOS, Android, and Web.**

> **中文简介**：OpenFastMD 是 FastMD 的 **MITNC-1.0（MIT + No Claude）开源免费基础版**。选中本地 `.md` 文件按一下空格即可即时预览、双击块原地编辑写回，完全离线（零外网请求、纯黑白单色零皮肤），内置完整的 **Mallard v0.2** 图表语言标准（Mermaid 严格超集 + 8 类 Agent/HAI 数学拓扑 + **7 类基础数学图表** + 16 原语中立 `@mallard/scene` 中台解释器）。闭源商业版 **FastMD** 在完全相同的壳、触发器与单文件格式之上，提供 **99 套正交设计语言**（文档阅读皮肤 + 图表视觉工作室）、交互式联动画布与 **零脚本离线单文件 HTML 导出**。

---

## What's New in `v0.2.0`

- **Zero-Redundancy Cross-Platform UX & Multi-Window Independent Pin**:
  - Clean single-arrow width controls on Desktop (`[←] 1/4 [→]`), zero desktop width/Pin chrome on Mobile & Web, single unified HTML Pin control on macOS, and clean mobile reader headers.
  - **Desktop (`macOS`, `Windows 11`, `Ubuntu 24.04`)**: Clicking relative `.md` links spawns independent peer preview windows with independent per-window `Pin` (always-on-top) state — focusing parent A never closes pinned child B.
  - **Mobile & Web (`Android`, `iOS`, `Web`)**: Browser-style Back/Forward `DocumentNavStack` with exact `{blockIndex, offsetPx}` scroll restoration, deferred forward-branch truncation, edit-dirty guard, and an 8-version / 16 MiB memory-aware LRU cache.
- **Anti-Cartesian `O(M + N + P)` `@mallard/scene` Mid-Platform & 7 Essential Mathematical Diagrams (Open MIT)**:
  - Shared neutral 16-primitive `SceneIR` v1 schema, deterministic 9-bucket `SceneInterpreter`, SHA-256 per-instance scoped SVG IDs, and XML-safe typed vector writer.
  - **7 new open MITNC-1.0 mathematical diagram dialects** powered by a safe zero-`eval` flat typed-array bytecode VM and bounded RK4 / cover-reduction kernels: `commutativeDiagram`, `hasseDiagram`, `mathPlot`, `vennDiagram`, `proofTree`, `phasePortrait`, and `markovChain` (with lossless Transition Matrix `P` dual-view).
- **60fps Virtualized Rendering & Lean Offline Bundles**:
  - 4-store UI architecture (`Document`, `Viewport`, `Appearance`, `Chrome`) decouples chrome interactions from Markdown re-parsing.
  - Continuous `400px` `IntersectionObserver` diagram scheduler with zero layout shift (`CLS = 0`), bounded active vectors, and WOFF2-only KaTeX font bundling (saving `816 KB` per bundle).

---

## Open Edition vs. Closed Edition vs. Mallard Standard

The FastMD ecosystem is organized cleanly into **three repositories** with a **single functional distinction** between the open-source and commercial editions:

```
┌─────────────────────────────────────────────────────────────────────────┐
│  weiyangzen/mallard  (MITNC-1.0 — Open Diagram Standard & Scene Mid-Platform) │
│  • Strict superset of mermaid@11.14.0 (all 30 upstream diagram types)   │
│  • 8 Agent & HAI topologies + 7 Essential Mathematical Diagrams (45 IDs)│
│  • Neutral @mallard/scene 16-primitive SceneIR + deterministic writer   │
│  • Safe zero-eval math bytecode VM, RK4 integrator & cover reduction    │
│  • Monochrome reference renderer (`chroma = 0`) + `mallard` CLI         │
└───────────────────────────────┬─────────────────────────────────────────┘
                                │ shared standard & single-file format
          ┌─────────────────────┴─────────────────────┐
          ▼                                           ▼
┌───────────────────────────────────┐   ┌───────────────────────────────────┐
│  OpenFastMD (MITNC-1.0, Free/Open)    │   │  FastMD (Closed / Commercial)     │
│  github.com/weiyangzen/openfastmd │   │  Commercial Desktop & Mobile App  │
├───────────────────────────────────┤   ├───────────────────────────────────┤
│ • All 6 hosts (macOS, Windows,    │   │ • Identical 6 hosts, triggers,    │
│   Ubuntu, iOS, Android, Web)      │   │   offline CSP, search & editor    │
│ • Instant Space preview, desktop  │   │ • Identical 45-dialect Mallard +  │
│   multi-window Pin & mobile       │   │   Mermaid grammar & single-file   │
│   Back/Forward nested `.md` stack │   │   Markdown format                 │
│ • Zero skins, pure monochrome     │   │ • 99 orthogonal design languages  │
│   wireframe (`chroma = 0`, RO)    │   │   (doc skins + diagram studio)    │
│ • Lossless round-trip of closed   │   │ • Coupled interactive canvas &    │
│   `mallard:` fence headers        │   │   zero-script offline HTML export │
└───────────────────────────────────┘   └───────────────────────────────────┘
```

### Side-by-Side Comparison（开源基础版 vs 闭源商业版边界）

| Capability | **OpenFastMD** (`weiyangzen/openfastmd`, MITNC-1.0) | **FastMD** (Closed Commercial Edition) |
| --- | --- | --- |
| **License** | MITNC-1.0 (MIT No Claude) | Proprietary |
| **Platforms** | macOS (Universal), Windows 11 (x64/ARM64), Ubuntu 24.04 (amd64/arm64), iOS, Android, Static Web | Identical 6 platforms & 16-cell build matrix |
| **OS File-Manager Trigger** | Select single `.md` + **Space** (macOS Finder, Windows 11 Explorer, Ubuntu GNOME Files Wayland & X11) | Identical |
| **Multi-Window Pin & Nested `.md`** | Desktop independent peer windows & per-window Pin; Mobile/Web browser-style Back/Forward stack with scroll restore | Identical |
| **Markdown, KaTeX, Search & Inline Edit** | Full offline Markdown (`html: false`), CJK, tables, task lists, footnotes, WOFF2 KaTeX, full-text search, inline block writeback | Identical |
| **Diagram Grammar** | Full **Mallard v0.2** standard (**45 dialects**: 30 Mermaid v11.14.0 + 8 Agent/HAI topologies + **7 Mathematical Diagrams**) | Identical |
| **Document Skins & Diagram Style** | **Zero skins / pure monochrome wireframe** (strictly `chroma = 0`, black/white/neutral greys, read-only) | **99 orthogonal design languages** (9 collections × 11, light/dark polarity, WCAG verified, unified doc skin + 16-primitive polychrome mid-platform) |
| **Interactive Canvas & Offline Export** | Read-only monochrome diagram preview | **Coupled interactive canvas** (including atomic Markov row-stochastic editing) + **standalone zero-script offline HTML export** |
| **File Compatibility** | Opens closed-edition `.md` files with zero errors; preserves `mallard:` headers byte-for-byte when editing prose | Opens any plain Markdown, Mermaid, or Mallard `.md` file; never creates sidecar files |
| **Side-by-Side Coexistence** | Distinct bundle IDs (`io.github.weiyangzen.openfastmd.*`), binary names (`openfastmd`), and cross-edition trigger mutex | Distinct bundle IDs (`ai.zenkit.fastmd.*`) and binary names (`fastmd`); safely coexists with OpenFastMD |

---

## Mallard Diagram Language Relationship（Mallard 语法关系）

**[Mallard](https://github.com/weiyangzen/mallard)** (developed under `mallard/` in this workspace and mirrored to `weiyangzen/mallard` under MITNC-1.0) is the open diagram specification shared by OpenFastMD and FastMD:

1. **Strict Superset of Mermaid (`mermaid@11.14.0`)**:
   - All **30 upstream Mermaid diagram keywords** (`flowchart`, `sequenceDiagram`, `classDiagram`, `stateDiagram-v2`, `erDiagram`, `gantt`, `pie`, `mindmap`, `timeline`, `architecture-beta`, `block-beta`, `c4`, `xychart-beta`, etc.) parse and render with zero migration effort.
2. **Agent & Human-Agent Interaction (HAI) Topologies** (8 dialect IDs in ```` ```mallard ```` fences):
   - **Tree family**: `tree`, `behaviorTree` / `bt`, `searchTree` / `mcts` / `tot`.
   - **Matrix family**: `matrix` (`adjacency`, `dsm`, `transition`, `incidence`) with deterministic reorderings and Graph ↔ Matrix projection.
   - **Composite family**: `dag`, `causalDag`, `hypergraph`, `petriNet`, and `wiringDiagram`.
3. **7 Essential Mathematical Diagram Families** (open MITNC-1.0 `mallard/dialects/math/` + `@mallard/scene`):
   - `commutativeDiagram` — lattice objects, 6 morphism styles (`->`, `-->`, `hook->`, `->>`, `~>`, `=>`), opposing curved lanes, pullback/pushout corners.
   - `hasseDiagram` — poset cover reduction (`reduce on|off`), verified `⊥`/`⊤` bounds, and `join`/`meet` interval emphasis.
   - `mathPlot` — safe zero-`eval` recursive-descent bytecode evaluator, pole/asymptote breaks, signed `integral`, `tangent`, and `critical` points.
   - `vennDiagram` — 2/3-set Euler/Venn diagrams with atomic Boolean masks, `subset`/`disjoint`/`overlap` templates, and single-pass even-odd loops.
   - `proofTree` — natural-deduction inference trees with formula-ink-accurate bars, rule names, and assumption discharge checks.
   - `phasePortrait` — 2D autonomous ODE vector fields, RK4 streamlines with strict operation budgets, and equilibrium markers (`sink`/`source`/`saddle`/`center`).
   - `markovChain` — directed state graphs with radial self-loops, absorbing rings, stochastic row checks, and lossless Transition Matrix `P` dual-view.
4. **Single-File `mallard:` Envelope (Zero Sidecar Files)**:
   - Optional YAML frontmatter inside any ```` ```mermaid ```` or ```` ```mallard ```` fence stores view mode, visual preset hint, and node coordinates under a single `mallard:` namespace — preserved byte-for-byte in OpenFastMD and editable in FastMD.

---

## Supported Platforms & Release Artifacts (`v0.2.0`)

Every open-edition ship target is built from the declarative matrix in `release/matrix.json` and audited for zero chroma (`artifact_chroma`), zero closed symbols (`closed_symbol_scan`), and zero leaks (`head_leak_scan`):

| Platform | Architecture | Packaging | Trigger |
| --- | --- | --- | --- |
| **macOS** (14+) | Universal (`arm64` + `x86_64`) | Native Swift `.app` / `.dmg` | Finder select single `.md` + **Space** |
| **Windows 11** | `x64` & `ARM64` | Tauri NSIS `.exe` installer | Explorer select single `.md` + **Space** |
| **Ubuntu 24.04 LTS** | `amd64` & `arm64` | Tauri `.deb` package (`openfastmd`) | GNOME Files (Wayland & X11) D-Bus previewer + **Space** |
| **iOS** | `arm64` | Native Swift `.xcarchive` (unsigned) | Document picker / Share |
| **Android** (API 27–35) | `arm64-v8a` + `x86_64` | Native Kotlin `.apk` & `.aab` | Document picker / `VIEW` intent |
| **Web** | `noarch` | Offline static site bundle | File picker / Drag & Drop |

Download prebuilt `v0.2.0` open-edition releases from [GitHub Releases](https://github.com/weiyangzen/openfastmd/releases).

---

## Quick Start & Controls

### Desktop (`macOS`, `Windows 11`, `Ubuntu 24.04`)
- **`Space` / `Esc`**: Toggle preview open/close (routed strictly to the focused window).
- **`Left` / `Right Arrow`**: Switch preview width tiers (`[←] 1/4 [→]`).
- **`Tab`**: Toggle pure white / pure black preview background.
- **`Cmd/Ctrl + F`**: In-document search with `1 of N` match navigation.
- **Double-click a block**: Inline edit the underlying Markdown source and save back to disk atomically.
- **Top-right `Pin` toggle**: Independently pin any preview window on top; clicking a relative `.md` link spawns an independent peer preview window whose Pin state never interferes with the parent.

### Mobile (`Android`, `iOS`) & Web
- Tap relative `.md` links to drill down; use browser-style **Back / Forward** controls (or hardware Back / edge swipe) to move across layers with exact scroll restoration.

---

## Building From Source

```bash
git clone https://github.com/weiyangzen/openfastmd.git
cd openfastmd

# Install JS dependencies & run Mallard + UI + workspace tests (Node >= 24 recommended)
npm ci
npm --prefix ui ci
npm --prefix ui test
cargo test --workspace --exclude fastmd-desktop-tauri

# macOS native Swift app
swift test --package-path apps/macos

# Android & iOS
(cd android && ./gradlew :app:testOpenDebugUnitTest)
swift test --package-path ios

# Build any cell in the declarative matrix
bash Scripts/build_matrix.sh --dry-run --all
bash Scripts/build_matrix.sh --cell open-web-noarch
```

See [Docs/Development_Environments.md](Docs/Development_Environments.md), [Docs/Support_Matrix.md](Docs/Support_Matrix.md), and [Docs/Architecture_Notes.md](Docs/Architecture_Notes.md) for host prerequisites and verification details.

---

## Security, Contributing & License

- **Offline-by-default security**: Raw HTML inside Markdown is disabled (`html: false`), strict offline CSP blocks all remote origins, and relative media/links are confined to the authorized document directory. See [SECURITY.md](SECURITY.md).
- **Contributing**: PRs to `weiyangzen/openfastmd` and `weiyangzen/mallard` are welcome under **MITNC-1.0** (`LicenseRef-MITNC-1.0`). See [CONTRIBUTING.md](CONTRIBUTING.md).
- **License**: Released under **MIT + No Claude (`MITNC-1.0`, `LicenseRef-MITNC-1.0`)**. See [LICENSE](LICENSE). Excludes Anthropic, Claude, and Claude Code.
