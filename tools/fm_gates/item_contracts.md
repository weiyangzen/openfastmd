# FM item contracts (what each `verify/gates/fm/<ID>.sh` runs)

Written by FM-M-02. Gates are run by the master on the candidate work tree, after the master's `npm install`
(root and `closed/`); gates never install, never touch the network and have no bypass. Every gate ends with the
standard guards over the item's `owned_paths` (`std_guards`: `file_loc_cap --item`, `no_source_text_assertion`,
`head_leak_scan`, `dep_graph_guard`, `budget_tally . HEAD <ID>`, scope) and, unless stated, `run.sh --slice <ID>`.

## Shared contracts

- **TS packages are source-consumable**: `package.json` with the contracted name, `"type": "module"`, `exports`/`main`
  pointing at erasable TypeScript (Node >= 22.18 type stripping, no build step), and a `test` script. Gate runs:
  `node -e "await import('<name>')"` and `npm test --workspace <dir>` (closed: `npm --prefix closed test --workspace <dir>`).
- **Items owning a sub-directory but no package.json** ship `*.test.ts` inside it; gate runs `node --test "<dir>/**/*.test.ts"`.
- **Endpoint packages** (`packages/endpoints/*/<x>/`, root workspace glob) are npm packages in the `@fastmd/` scope.
- **Closed package**: the closed leaf root comes from `Docs/refactor/blueprint_stack.json` `boundaries.leaf_roots`;
  its package is named `<closed workspace scope>/<leaf root basename>` (the scope is assembled at run time, never written in the open tree).
- **Dialect entry** (`src/<family>/index.ts` and package `src/index.ts`): exports `diagramIds: string[]`,
  `parse(source) -> { ir, diagnostics: {code, severity, line, column, message}[] }`, `serialize(ir) -> string`.
  Mermaid: `mermaid_diff/family_roundtrip.mjs` (accept: no error, upstream differ equal after round trip, byte idempotent;
  reject: error with line/column). Topology: `topology_corpus.mjs` (valid round trip; invalid -> annotated `%% expect-error` code).
- **Acceptance runner** (FM-M-09): `bash Tests/acceptance/run.sh --slice <ID> | --journey <J-xx> | --all | --list`;
  a missing runner is a FAIL. Evidence: `Tests/acceptance/evidence/<ID>/*.{json,jsonl,log}`, each passing
  `python3 Tests/acceptance/evidence/validate.py <file>` and recording host version, session type and per-scenario pass/release;
  any committed screenshot/recording (outside `Docs/zenlayout/`, icons, asset catalogs, Android mipmaps) fails.
- **Build matrix** (FM-M-08): `Scripts/build_matrix.sh --list` (ship cell ids, one per line), `--cell <id>`, `--all`;
  output `build/matrix/<cell-id>/`. Version identity: `tools/fm_release/fm_release check`.
- **Mallard CLI** (FM-M-04): bin `mallard` of `@mallard/meta`; `mallard validate <file>` exits non-zero and prints the
  diagnostic code; `mallard svg <file>` prints SVG on stdout.

## Items

| ID | Packages / deliverables | Behavioural commands (beyond std_guards) | Extra guards | Slices |
|---|---|---|---|---|
| FM-M-01 | canon, matrix, identity (existing gate) | — | — | — |
| FM-M-02 | this toolchain (existing judge gate) | `tools/fm_gates/selfcheck.sh`, `verify/keep/check_kernel.sh` | — | — |
| FM-M-03 | baseline skeleton (existing gate) | — | — | — |
| FM-M-04 | `@fastmd/edition-wiring`, closed `edition`, `@mallard/meta` | 3 x pkg tests; `mallard validate` on 26 invalid topology samples reports the annotated code; `mallard svg` twice on 25 valid samples: identical, `<svg`, no `<script`, chroma 0; `build_matrix.sh --all`; 16 `build/matrix/<cell>/` | chroma + closed symbols on open cells, `head_leak_scan --all` on all cells | journeys J-01..J-11, J-13..J-16; evidence |
| FM-M-05 | `Scripts/sync_open_mallard.sh`, `Scripts/sync_openfastmd.sh`, runbook | both `export-check`; `commit_domain_guard .` | — | J-12; evidence |
| FM-M-06 | closure docs, `.github/` | every other gate; `run.sh --all`; old repo name absent from open metadata | `head_leak_scan`, `closed_symbol_scan` (whole open projection), `commit_domain_guard` | evidence |
| FM-M-07 | purge (ledger 2.1) | zero tracked files under the purge list; release checklist / CONTRIBUTING without hover steps | `head_leak_scan` whole open projection (also needs FM-D-01, FM-D-02, FM-B-02 to neutralise their test paths), `no_screenshots` | slice |
| FM-M-08 | `build_matrix.sh`, `tools/fm_release/fm_release`, `ci/local/` | `--list` == 16 ship cells; `fm_release check`; `--cell open-web-noarch` | chroma + closed symbols + leaks on the built cell; leaks + cell-specific on scripts | slice |
| FM-M-09 | `Tests/acceptance/run.sh`, `evidence/validate.py`, `golden/**/*.md`, `*rank*.json` | `--list` names J-01..J-16 and item slices; golden mermaid fences cover all 30 ids by the pinned upstream verdict; validator rejects an empty log | — | slice |
| FM-P-01 | `@mallard/spec`, `mallard/docs/` | pkg tests; schemas `mallard-{ir,envelope,canvas-contract,style-slots}.v1*.json` with `$schema`/`$id` | open (chroma tokens, closed symbols) | slice |
| FM-P-02 | `@mallard/core` | pkg tests; exports `toAdjacencyMatrix`, `fromMatrixToGraph`, `toIncidenceMatrix` | open | slice |
| FM-P-03 | `@mallard/canvas-contract`, `@mallard/envelope` | pkg tests | open | slice |
| FM-P-04 | `@mallard/render-bw` | pkg tests; mermaid only as optional peer pinned 11.14.0 | open | slice |
| FM-P-05 | `@fastmd/diagram-port`, `schema/` | pkg tests; >= 5 `*.schema.json` + `valid/` and `invalid/` JSON fixtures | closed symbols | slice |
| FM-P-06 | `src/linkage/` | node --test; `extractDiagramFences` finds exactly the mermaid + mallard fences; `applyDiagramSourcePatch` exported | closed symbols | slice |
| FM-P-07 | `src/shell/`, `src/bridge/`, `src/index.ts` | node --test on shell and bridge | closed symbols, cell-specific | slice |
| FM-MC-01 | `src/graph-family/` | node --test; differ: flowchart flowchart-v2 state stateDiagram class classDiagram er | open | slice |
| FM-MC-02 | `src/interaction-timeline/` | node --test; differ: sequence gantt timeline journey gitGraph kanban | open | slice |
| FM-MC-03 | `src/architecture-systems/` | node --test; differ: architecture c4 block packet requirement wardley-beta | open | slice |
| FM-MC-04 | `src/charts-hierarchy/`, `@mallard/mermaid-compat` | node --test; differ: pie quadrantChart xychart sankey radar treemap mindmap venn ishikawa treeView info; pkg tests; differ over `src/index.ts` for all 30 ids; `--aliases` (6 aliases -> `W_ALIAS_NOT_UPSTREAM`, 6 unknown keywords byte-identical -> `W_UNKNOWN_DIAGRAM`) | open | slice |
| FM-MT-01 | `src/trees/` | node --test; topology: tree behaviorTree searchTree | open | slice |
| FM-MT-02 | `src/matrices/` | node --test; topology: matrix | open | slice |
| FM-MT-03 | `src/dag-hypergraph/` | node --test; topology: dag hypergraph | open | slice |
| FM-MT-04 | `src/petri-wiring/`, `@mallard/topology` | node --test; topology: petriNet wiringDiagram; pkg tests; all 8 types via `src/index.ts` | open | slice |
| FM-O-01 | `src/renderer/` | node --test | open | slice |
| FM-O-02 | `@fastmd/open-bw` | node --test interchange; pkg tests; installed dependency tree holds no closed package | open over the whole package | slice |
| FM-S-01 | closed `src/stylization/` | node --test; `presetIds` = 21 distinct incl. every preset named in the private blueprint | `head_leak_scan --all` | slice |
| FM-S-02 / S-03 / S-05 | closed `src/layout-geometry/`, `src/canvas/`, `src/topology-layouts/` | node --test | `head_leak_scan --all` | slice |
| FM-S-04 | closed `src/session/`, closed package | node --test; closed pkg tests | `head_leak_scan --all` | slice |
| FM-D-01 | macOS host, `@fastmd/*` endpoint | `check_kernel.sh`; full `swift test`; the 6 inline-HTML tests absent from `swift test list`; `npm --prefix ui test`; `mermaid.min.js` deleted; `generate_xcodeproj.rb` -> configurations containing open and closed | pointer, cell-specific | slice; evidence |
| FM-D-02 | `ui/`, `@fastmd/*` ui-host | `npm --prefix ui test`, `npm --prefix ui run build`; no mermaid dependency in `ui/package.json` | offline CSP + chroma on `ui/dist`, closed symbols, pointer, cell-specific | slice |
| FM-D-03 | Rust workspace, Tauri shell, `@fastmd/*` tauri-host | `cargo test --workspace --offline` (default parallelism); hover/theater files and `crates/fastmd-platform-macos` deleted; `bundle.active` true | offline CSP on `tauri.conf.json` + `ui/dist`, pointer, cell-specific | slice |
| FM-D-04 | `crates/fastmd-platform-windows`, `@fastmd/*` windows | `cargo test -p fastmd-platform-windows --offline`; `tauri.windows.conf.json` targets nsis + `.md` association | pointer, cell-specific | slice; evidence |
| FM-D-05 | `crates/fastmd-platform-linux-nautilus`, `@fastmd/*` linux | `cargo test -p fastmd-platform-linux-nautilus --offline`; `tauri.linux.conf.json` targets deb + `.md`/`text/markdown` association; evidence covers Wayland and X11 | pointer, cell-specific | slice; evidence |
| FM-D-06 | `ui/web/`, `@fastmd/*` web | `npm --prefix ui run build:web` (output `ui/dist-web/`) | offline CSP on `ui/dist-web`, closed symbols, pointer, cell-specific | slice |
| FM-D-07 | `ui/src/history/`, `ui/src/reader-chrome/`, `@fastmd/*` history | `npm --prefix ui test` | closed symbols, pointer, cell-specific | slice |
| FM-B-01 | iOS core, `@fastmd/*` mobile ios | `swift test --package-path ios`; `IOSAutomatedValidationGates.swift` deleted | closed symbols, pointer, cell-specific | slice |
| FM-B-02 | `android/`, `@fastmd/*` mobile android | `./gradlew --offline testOpenDebugUnitTest testClosedDebugUnitTest` (proves both flavors) | closed symbols, pointer, cell-specific | slice |
| FM-B-03 | `ios/App/`, generated project | `generate_ios_xcodeproj.rb`; every open/closed configuration builds for the simulator unsigned | pointer, cell-specific | slice |
| FM-B-04 | `FastMDMobileHistory` | `swift test --package-path ios --filter FastMDMobileHistoryTests` | pointer, cell-specific | slice |
| FM-B-05 | Android history/library/search | `./gradlew --offline test` | pointer, cell-specific | slice |
