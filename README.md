# OpenFastMD

**Instant, offline-first Markdown preview, inline editing, and Mallard diagram rendering across macOS, Windows 11, Ubuntu, iOS, Android, and Web.**

> **中文简介**：OpenFastMD 是 FastMD 的 **MIT 开源版本**。选中本地 `.md` 文件按一下空格即可即时预览、双击块原地编辑写回，完全离线（零外网请求），并内置 **Mallard** 图表语言标准（Mermaid 严格超集 + Agent/HAI 数学拓扑）。闭源商业版 **FastMD** 在完全相同的壳、触发器与单文件格式之上，提供多风格彩色视觉工作室与交互式联动画布。

---

## Why FastMD / OpenFastMD

Markdown won — specs, RFCs, READMEs, runbooks, design notes, and AI agent plans all live in `.md` files. Yet desktop operating systems still treat Markdown like a dead text file instead of a living surface you can read and edit in place.

Select a single `.md` file in your OS file manager and press **Space**: preview opens instantly. Double-click any rendered block to edit its original Markdown source and write it straight back to disk — with fingerprint conflict checks and zero sidecar files.

---

## Open Edition vs. Closed Edition vs. Mallard Standard

The FastMD ecosystem is organized cleanly into **three repositories** with a **single functional distinction** between the open-source and commercial editions:

```
┌─────────────────────────────────────────────────────────────────────────┐
│  weiyangzen/mallard  (MIT — Open Diagram Standard & Headless Toolkit)   │
│  • Strict superset of mermaid@11.14.0 (all 30 upstream diagram types)   │
│  • 3 families / 7 classes of Agent & HAI mathematical topologies        │
│  • Single-file `mallard:` YAML fence envelope + Graph ↔ Matrix algebra  │
│  • Monochrome reference renderer (`chroma = 0`) + `mallard` CLI         │
└───────────────────────────────┬─────────────────────────────────────────┘
                                │ shared standard & single-file format
          ┌─────────────────────┴─────────────────────┐
          ▼                                           ▼
┌───────────────────────────────────┐   ┌───────────────────────────────────┐
│  OpenFastMD (MIT, Open Source)    │   │  FastMD (Closed / Commercial)     │
│  github.com/weiyangzen/openfastmd │   │  Commercial Desktop & Mobile App  │
├───────────────────────────────────┤   ├───────────────────────────────────┤
│ • All 6 hosts (macOS, Windows,    │   │ • Identical 6 hosts, triggers,    │
│   Ubuntu, iOS, Android, Web)      │   │   offline CSP, search & editor    │
│ • Instant Space preview + inline  │   │ • Identical Mallard + Mermaid     │
│   block editing + KaTeX + search  │   │   grammar & single-file format    │
│ • Monochrome wireframe diagram    │   │ • 21 polychrome visual style      │
│   rendering (`chroma = 0`, RO)    │   │   presets & background programs   │
│ • Lossless round-trip of closed   │   │ • Interactive coupled canvas      │
│   `mallard:` fence headers        │   │   (drag/restyle → writes back to  │
│                                   │   │   same `.md` fence header only)   │
└───────────────────────────────────┘   └───────────────────────────────────┘
```

### Side-by-Side Comparison（开源版 vs 闭源版边界）

| Capability | **OpenFastMD** (`weiyangzen/openfastmd`, MIT) | **FastMD** (Closed Commercial Edition) |
| --- | --- | --- |
| **License** | MIT | Proprietary |
| **Platforms** | macOS (Universal), Windows 11 (x64/ARM64), Ubuntu 24.04 (amd64/arm64), iOS, Android, Static Web | Identical 6 platforms & 16-cell build matrix |
| **OS File-Manager Trigger** | Select single `.md` + **Space** (macOS Finder, Windows 11 Explorer, Ubuntu GNOME Files Wayland & X11) | Identical |
| **Markdown, KaTeX, Search & Inline Edit** | Full offline Markdown (`html: false`), CJK, tables, task lists, footnotes, KaTeX, full-text search, inline block writeback | Identical |
| **Diagram Grammar** | Full **Mallard** standard (30 Mermaid v11.14.0 types + 7 Agent/HAI topology classes) | Identical |
| **Diagram Visual Style** | **Single monochrome wireframe style** (strictly `chroma = 0`, black/white/neutral greys, read-only) | **Multi-style polychrome studio** (21 visual presets, themed backgrounds, light/dark polarity, semantic status coloring) |
| **Interactive Diagram Canvas** | Read-only preview | **Coupled interactive canvas** (node dragging, style switching, Matrix ↔ Graph dual view, single-file writeback to `mallard:` header) |
| **File Compatibility** | Opens closed-edition `.md` files with zero errors; preserves `mallard:` headers byte-for-byte when editing prose | Opens any plain Markdown, Mermaid, or Mallard `.md` file; never creates sidecar files |
| **Side-by-Side Coexistence** | Distinct bundle IDs (`io.github.weiyangzen.openfastmd.*`), binary names (`openfastmd`), and cross-edition trigger mutex | Distinct bundle IDs (`ai.zenkit.fastmd.*`) and binary names (`fastmd`); safely coexists with OpenFastMD |

---

## Mallard Diagram Language Relationship（Mallard 语法关系）

**[Mallard](https://github.com/weiyangzen/mallard)** (also developed under `mallard/` in this workspace and mirrored to `weiyangzen/mallard` under MIT) is the open diagram specification shared by OpenFastMD and FastMD:

1. **Strict Superset of Mermaid (`mermaid@11.14.0`)**:
   - All **30 upstream Mermaid diagram keywords** (`flowchart`, `sequenceDiagram`, `classDiagram`, `stateDiagram-v2`, `erDiagram`, `gantt`, `pie`, `mindmap`, `timeline`, `architecture-beta`, `block-beta`, `c4`, `xychart-beta`, etc.) parse and render with zero migration effort.
   - 6 forward aliases normalize cleanly with diagnostics, and unknown future diagram keywords pass through opaquely without losing a single byte.
2. **Agent & Human-Agent Interaction (HAI) Topologies** (3 families / 7 classes in ```` ```mallard ```` fences):
   - **Tree family**: `tree` (spanning tree + back/cross edges), `behaviorTree` / `bt` (`seq`, `fallback`, `parallel(k/n)`, `humanGate`, decorators, semantic status), `searchTree` / `mcts` / `tot` / `proofTree` (`N`, `V`, `P`, `ucb`, principal variation `pv=true`, pruned collapse).
   - **Matrix family**: `matrix` (`adjacency`, `dsm`, `transition`, `incidence`) with deterministic `topological`, `rcm`, and `spectral` reorderings, cycle flags, and bidirectional Graph ↔ Matrix projection.
   - **Composite family**: `dag` / `causalDag` / `hasse` (`observed`, `latent`, `do(...)` interventions), `hypergraph` (multi-vertex hyperedges), `petriNet` (places with tokens, weighted arcs, human-gated transitions), and `wiringDiagram` (typed input/output ports and wires).
3. **Single-File `mallard:` Envelope (Zero Sidecar Files)**:
   - Optional YAML frontmatter inside any ```` ```mermaid ```` or ```` ```mallard ```` fence stores view mode, visual preset hint, and node coordinates under a single `mallard:` namespace:

````markdown
```mallard
---
mallard:
  view: split
---
behaviorTree TD
  root: seq "Release Orchestrator" [status=running]
    check: cond "All Oracles Green" [status=success]
    gate: humanGate "Owner Sign-off" [status=blocked_human]
      push: act "Publish Release" [status=idle]
```
````

- In **OpenFastMD**, this renders as a crisp monochrome diagram and every `mallard:` key is preserved untouched across edits.
- In **FastMD (closed edition)**, the same header drives full polychrome styling and coupled interactive canvas editing, writing changes back only to that fence's `mallard:` block.

---

## Supported Platforms & Release Artifacts (`v0.1.0`)

Every open-edition ship target is built from the declarative matrix in `release/matrix.json` and audited for zero chroma (`artifact_chroma`), zero closed symbols (`closed_symbol_scan`), and zero leaks (`head_leak_scan`):

| Platform | Architecture | Packaging | Trigger |
| --- | --- | --- | --- |
| **macOS** (14+) | Universal (`arm64` + `x86_64`) | Native Swift `.app` / `.dmg` | Finder select single `.md` + **Space** |
| **Windows 11** | `x64` & `ARM64` | Tauri NSIS `.exe` installer | Explorer select single `.md` + **Space** |
| **Ubuntu 24.04 LTS** | `amd64` & `arm64` | Tauri `.deb` package (`openfastmd`) | GNOME Files (Wayland & X11) D-Bus previewer + **Space** |
| **iOS** | `arm64` | Native Swift `.xcarchive` (unsigned) | Document picker / Share |
| **Android** (API 27–35) | `arm64-v8a` + `x86_64` | Native Kotlin `.apk` & `.aab` | Document picker / `VIEW` intent |
| **Web** | `noarch` | Offline static site bundle | File picker / Drag & Drop |

Download prebuilt `v0.1.0` open-edition binaries from [GitHub Releases](https://github.com/weiyangzen/openfastmd/releases).

---

## Quick Start & Controls

### macOS
1. Download `openfastmd-0.1.0-universal.dmg` from Releases and drag **OpenFastMD.app** to `/Applications`.
2. Launch **OpenFastMD** (or approve in `System Settings → Privacy & Security` since open builds are unsigned).
3. Grant **Accessibility** and **Input Monitoring** in `System Settings → Privacy & Security`.
4. Select any single local `.md` file in Finder and press **Space**.

### Windows 11 & Ubuntu 24.04
- **Windows 11**: Run `openfastmd-0.1.0-x64.exe` (or `arm64.exe`). Select a single `.md` file in File Explorer and press **Space** (text boxes such as F2 rename, address bar, and search automatically release Space).
- **Ubuntu 24.04**: Install `sudo dpkg -i openfastmd-0.1.0-amd64.deb` (or `arm64.deb`). OpenFastMD integrates with GNOME Files (`org.gnome.NautilusPreviewer` / `NautilusPreviewer2`) on both Wayland and X11 and restores the system previewer on uninstall.

### Preview Controls
- **`Space` / `Esc`**: Toggle preview open/close (reserved for file-manager toggle; never hijacked for scrolling).
- **`Left` / `Right Arrow`**: Switch preview width tiers (up to `1920x1440`).
- **`Tab`**: Toggle pure white / pure black preview background.
- **`Cmd/Ctrl + F`**: In-document search with `1 of N` match navigation.
- **Double-click a block**: Inline edit the underlying Markdown source and save back to disk.
- **Top-right `Pin` toggle**: Keep the preview window open across focus changes; external `http`/`https` clicks open in a child window and auto-pin the parent.

---

## Building From Source

```bash
git clone https://github.com/weiyangzen/openfastmd.git
cd openfastmd

# Install JS dependencies & run Mallard + UI + workspace tests
npm ci
npm --prefix ui ci
npm --prefix ui test
cargo test --workspace --offline

# macOS native Swift app
swift test --package-path apps/macos
swift run --package-path apps/macos

# Build any cell in the declarative matrix
bash Scripts/build_matrix.sh --dry-run --all
bash Scripts/build_matrix.sh --cell open-web-noarch
```

See [Docs/Development_Environments.md](Docs/Development_Environments.md), [Docs/Support_Matrix.md](Docs/Support_Matrix.md), and [Docs/Architecture_Notes.md](Docs/Architecture_Notes.md) for host prerequisites and verification details.

---

## Security, Contributing & License

- **Offline-by-default security**: Raw HTML inside Markdown is disabled (`html: false`), strict offline CSP blocks all remote origins, and relative media is confined to the active document's directory. See [SECURITY.md](SECURITY.md).
- **Contributing**: PRs to `weiyangzen/openfastmd` and `weiyangzen/mallard` are welcome under MIT. See [CONTRIBUTING.md](CONTRIBUTING.md).
- **License**: Released under the **MIT License**. See [LICENSE](LICENSE).
