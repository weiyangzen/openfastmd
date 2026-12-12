# Acceptance API contract (FM-M-09)

The journey suite `J-01..J-16` binds to the public surface below. It extends, and never contradicts,
`tools/fm_gates/item_contracts.md` (package names, dialect entry `diagramIds/parse/serialize`, runner, evidence).
Only what a journey test calls is listed; everything else is the owner's choice. `[ID]` names the owning item.
All TS is erasable TypeScript loaded by Node >= 22.18 without a build step.

## 0. Conventions

- `Diagnostic = { code, severity: 'error'|'warning'|'info', line, column, message }`; `line`/`column` are 1-based for
  source-derived diagnostics and `0` for IR built by builders. Error codes of topology invariants are the
  `topology_error_codes` of `mallard/conformance/manifest.json`.
- Line ranges are 1-based. `SourcePatch` and `DocumentEdit` are half-open `[startLine, endLine)`; a fence's
  `startLine`/`endLine` are the opening and closing fence lines (inclusive). Text is LF-joined.
- `DialectCodec = { parse(source) => { ir, diagnostics }, serialize(ir) => string }`; `DialectTable = { mermaid?: DialectCodec, mallard?: DialectCodec }`.
- Missing implementation: every test fails with `missing package <name> (owner <ID>)` or `missing module <path> (owner <ID>)`.

## 1. Mallard platform

### `@mallard/spec` [FM-P-01]
| Symbol | Contract |
|---|---|
| `lex(source)` | `{ tokens, comments, diagnostics }`. `Token = { kind: 'word'|'string'|'markdownString'|'number'|'arrow'|'punct'|'newline'|'indent'|'dedent', text, value?, span }`, `span = { start, end }` of `{ offset (0-based, UTF-16, end exclusive), line, column }`. For every non-zero-width token `source.slice(start.offset, end.offset) === text`. `"..."` strings carry the unescaped `value`; `` "`...`" `` is `markdownString`. `comments = [{ line, text }]` keeps every `%%` line verbatim (directives `%%{...}%%` included). An unclosed `[`/`(`/`{` is an `error` at the bracket's line/column. Indentation increases/decreases emit `indent`/`dedent`. |
| `parseOpaque(source)` / `serializeOpaque(ir)` | `ir = { type: 'opaque', keyword, source }`, `W_UNKNOWN_DIAGRAM` warning at the keyword line, serialization byte-identical. |
| `FORWARD_ALIASES` | exactly `{ radar: 'radar-beta', venn: 'venn-beta', treeView: 'treeView-beta', treeview: 'treeView-beta', wardley: 'wardley-beta', fishbone: 'ishikawa' }`. |
| `normalizeAlias(source)` | `{ source, alias, diagnostics }`: an alias keyword is replaced by its upstream spelling (`alias` = original, `W_ALIAS_NOT_UPSTREAM`); any other source is returned unchanged with `alias: null`. |
| `createDialectRegistry()` | `{ register(codec & { id, keywords }), parse(source), serialize(ir), keywords() }`; unregistered keywords take the opaque path; registering a keyword twice throws. |

### `@mallard/core` [FM-P-02]
Builders return plain JSON-serialisable IR with a `type` field; tests build every IR through them.
| Builder | Input |
|---|---|
| `graph({ nodes, edges, directed? })` | nodes `(string \| { id, label?, attrs? })[]`; edges `({ id?, from, to, weight?, label?, span? } \| [from, to, weight?])[]`; default edge id `e<1-based index>`, weight 1 |
| `dag({ nodes, edges, mode?, interventions? })` | `mode: 'dependency'\|'causal'\|'hasse'\|'lattice'`, `interventions: { variable, value }[]` |
| `tree({ mode?, root, extraEdges? })` | `root: TreeSpec \| TreeSpec[]` (array = forest), `TreeSpec = { id, label?, attrs?, children? }`; merkle digests in `attrs.digest = 'sha256:<hex>'`; `extraEdges: { kind: 'back'\|'cross'\|'forward', from, to }[]` |
| `behaviorTree(root)` | `{ id, kind: 'seq'\|'fallback'\|'parallel'\|'reactiveSeq'\|'reactiveFallback'\|'retry'\|'timeout'\|'inverter'\|'guard'\|'humanGate'\|'act'\|'cond', label?, m?, n?, status?, children? }` |
| `searchTree({ mode, root, collapsePruned?, highlightPrincipalVariation? })` | nodes `{ id, label?, N?, V?, P?, ucb?, status?, pv?, rule?, children? }` |
| `matrix({ kind, rows, cols?, values, rowStochastic?, symmetric? })` | `cols` defaults to `rows` |
| `hypergraph({ mode?, vertices, edges })` | edges `{ id, members? , tail?, head?, label? }` |
| `petriNet({ places, transitions, arcs })` | `{ id, tokens? }`, `{ id, gate? }`, `{ from, to, weight?, inhibitor? }` |
| `wiringDiagram({ boxes, wires })` | boxes `{ id, inputs: {name,type}[], outputs: {name,type}[] }`, wires `{ from: 'box.port', to: 'box.port' }` |

| Function | Contract |
|---|---|
| `validate(ir)` | `Diagnostic[]` of the static invariants (acyclicity, single parent, Merkle: internal digest = sha256 of the concatenated lowercase hex digests of its children in order, row sums within 1e-6, bipartiteness, port types). |
| `toAdjacencyMatrix(ir, { aggregate? })` | `MatrixIR = { type: 'matrix', kind: 'adjacency', rows, cols, values, edgeIds }`; axes = node ids in IR order; `edgeIds[i][j]` = ids of every edge `rows[i] -> cols[j]`; default aggregate `sum`. Trees contribute parent->child and extra edges. |
| `fromMatrixToGraph(m)` | graph IR, one edge per non-zero cell, `weight = value`. |
| `toIncidenceMatrix(ir)` | hypergraph: rows = vertices, cols = hyperedges, 1 for members (directed: tail -1, head +1); Petri: rows = places, cols = transitions, `W(t->p) - W(p->t)`. |
| `fromIncidenceMatrix(m, { mode? })` / `toLeviBipartite(h)` | inverse of the above; Levi graph has a node per vertex and per hyperedge and one edge per membership. |
| `reorder(m, kind, opts?)` | `kind: 'topological'\|'rcm'\|'spectral'\|'manual'` (`opts.order` for manual) -> `{ order, matrix, feedback: { row, col }[] }`. After `topological`, every non-zero cell above the diagonal of `matrix` is listed in `feedback` (and nothing else). |

### `@mallard/canvas-contract` and `@mallard/envelope` [FM-P-03]
| Symbol | Contract |
|---|---|
| `applySourcePatch(source, { startLine, endLine, lines })` | splice, half-open, 1-based. |
| `mergeSourcePatches(source, patches)` | throws `err.code = 'E_PATCH_OVERLAP'` on overlap; a `%%` comment line inside a replaced range that the replacement does not repeat is re-inserted right after the replacement lines, in order. |
| `applyCanvasOperation(meta, op)` | pure reducer on the `mallard:` header object for header ops: `moveNode {nodeId,x,y}` -> `canvas.nodes[id] = [x,y]`; `setCollapsed {nodeId,collapsed}` -> `canvas.collapsed` (sorted, unique); `setStyle {preset?,background?}` -> `style`; `setView {view}`; `reorderAxis {order}` -> `canvas.matrixOrder`. Body ops (`editCell`, `relabel`, `reconnect`) throw `err.code = 'E_NOT_A_HEADER_OP'`. Input is not mutated. |
| `createLinkageMap(cells)` | cells `{ rowId, colId, edgeIds, spans }[]`; `select(rowId, colId)` -> `[{ type: 'highlightEdges', edgeIds }, { type: 'highlightSourceSpans', spans }]`; `cellOfEdge(edgeId)` -> `{ rowId, colId } \| null`. |
| `decodeFence(text)` / `encodeFence(decoded)` | decoded `{ frontmatter, mallard, init, accTitle, accDescr, keyword, diagnostics, ... }`; `encodeFence(decodeFence(t)) === t`; changing only `mallard` rewrites only the `mallard:` block of the frontmatter (creating a frontmatter when absent), every other byte unchanged. `mallard.sidecar` is kept verbatim with `W_SIDECAR_RESERVED`. |

### `@mallard/render-bw` [FM-P-04]
| Symbol | Contract |
|---|---|
| `renderSvg(ir, { polarity? })` | deterministic SVG for the 7 topologies and `MatrixIR`; chroma 0, no `<script`, no external reference. |
| `renderMatrixHtml(m)` | `<table>` with a header row/column and one cell per entry; chroma 0. |
| `chromaPostPass(svg)` | maps every non-neutral colour to the equal-luminance grey; elements are kept. |
| `renderMermaid(source, { mermaid, themeVariables?, id? })` | `mermaid: { initialize(cfg), render(id, text) => Promise<{ svg }> }`; calls `initialize({ startOnLoad: false, securityLevel: 'strict', theme: 'base', themeVariables })`, renders the source without the `mallard:` header key (other frontmatter kept) and with forward aliases normalised; returns the chroma post-passed SVG. |
| `runCli(argv, { dialects: DialectCodec, readFile, stdout, stderr })` | `validate <file>` prints `<code> <line>:<column> <message>` per diagnostic, exit 1 on any error; `svg <file>` prints the SVG, exit 0. |

### Dialect entries [FM-MC-01..04, FM-MT-01..04]
`item_contracts.md` dialect entry at `src/<family>/index.ts` and `src/index.ts`. Additionally:
`src/matrices/index.ts` [FM-MT-02] `matrixLinkage(source)` -> `{ cells: { rowId, colId, edgeIds, spans }[], editCell(rowId, colId, weight, label?) => SourcePatch }`
(a sparse entry is rewritten in place or appended; a dense row line is rewritten); `src/dag-hypergraph/index.ts` [FM-MT-03]
`backdoorPaths(ir, treatment, outcome)` -> node-id paths that start with an edge into `treatment` and are open given no conditioning.
The matrix dialect IR is a `MatrixIR` (`rows`, `cols`, `values`). The dialect IR of graph-like families is consumable by `@mallard/core` (`toAdjacencyMatrix`, `validate`).

## 2. `@fastmd/diagram-port` (`packages/platform/fastmd-diagram-port`)

| Module | Symbol | Contract |
|---|---|---|
| `src/port/` [FM-P-05] | `DiagramSurfacePort` | `{ edition: 'open'\|'closed', colorMode: 'monochrome-bw'\|'polychrome', supportsInteractiveCanvas, supportsStylePresets, mountInline(el, input), mountExpandedCanvas(el, input), setPolarity('light'\|'dark'), setDualViewMode('graph'\|'matrix'\|'split'), applyExternalSourceUpdate(fenceIndex, source), setReadOnly(bool), dispose() }`. `input = { fence: { index, lang, source }, polarity?, onPatch?(DiagramSourcePatch) }`; `mountInline` resolves `{ diagnostics, dispose() }`; `mountExpandedCanvas` resolves that plus `dispatch(op)` and `selectCell(rowId, colId) => LinkageEvent[]`. |
| | `PORT_MEMBERS`, `assertDiagramSurfacePort(x)` | member list; throws naming every missing member. |
| | `WIRE_KINDS`, `validateWire(kind, value)` | `{ ok, errors }` for the wire formats of section 2.1 (the JSON Schemas in `schema/` say the same). |
| `src/linkage/` [FM-P-06] | `extractDiagramFences(md)` | `{ index, lang: 'mermaid'\|'mallard', startLine, endLine, source }[]` for fences whose info string is exactly `mermaid`/`mallard`; `source` = lines between the fence lines. |
| | `diagramPatchToDocumentEdit(md, patch)`, `applyDocumentEdit(md, edit)`, `applyDiagramSourcePatch(md, patch)` | `patch: DiagramSourcePatch`; the source patch (relative to the fence `source`) applies first, then `mallard` is deep-merged into the header (`null` deletes a key); the edit never covers a line outside the fence. |
| | `compareFingerprint(expected, current)`, `MAX_DOCUMENT_BYTES` | `'match'\|'conflict'` on `{ mtimeMs, byteSize }`; `8 * 1024 * 1024`. |
| `src/shell/` [FM-P-07] | `OFFLINE_CSP`, `checkCsp(policy)` | the shell CSP (passes `offline_csp_check`); `{ ok, violations }`. |
| `src/bridge/` [FM-P-07] | `HOST_KINDS` | `['macos-wkwebview', 'tauri-ipc', 'ios-wkwebview', 'android-webview', 'browser']` |
| | `createMemoryBridge()` | `{ shell, host }` endpoints `{ request(type, payload), handle(type, fn), emit(type, payload), on(type, fn) }`; envelopes and known payloads are validated; invalid -> rejection with `err.code = 'E_BRIDGE_INVALID'`. |
| | `createMemoryHost({ documents })` | `documents: { [documentId]: text }`; in-memory host for leaf gates: `{ shell, openDocument(id, via), selectionChanged(ids), writeExternal(id, text), readDisk(id), listFiles(), stats: { fileReads, fileWrites } }`; requests `loadDocument {documentId}` -> `{ text, fingerprint }`, `saveDocument` (saveRequest) -> saveResult, `appData` (appDataRequest) -> `{ value?, keys? }` (entries listed as `appdata/<key>`), `recentLedger {}` -> recentLedger; `openDocument` emits `documentOpened` (`displayName` = `redactedPath` = the id); `selectionChanged` reads nothing and emits nothing. |
| `src/index.ts` [FM-P-07] | package entry | re-exports the four modules. |

### 2.1 Wire formats [FM-P-05] (shared by TS, Swift, Kotlin, Rust; cases in `fixtures/wire_cases.json`)
- `sourcePatch` (DiagramSourcePatch): `{ fenceIndex: int >= 0, mallard?: object, source?: { startLine >= 1, endLine >= startLine, lines: string[] } }`, at least one of `mallard`/`source`, no other key.
- `fingerprint`: `{ mtimeMs: number >= 0, byteSize: int >= 0 }`. `documentEdit`: `{ startLine >= 1, endLine >= startLine, lines: string[] }`.
- `saveRequest`: `{ documentId, expectedFingerprint, edit: documentEdit }`; `saveResult`: `{ documentId, status: 'saved'|'conflict'|'rejected', fingerprint?, message? }` (`saved` requires `fingerprint`).
- `documentOpened`: `{ documentId, displayName, redactedPath, openedAt (ISO-8601 UTC), via: 'space'|'open-with'|'picker'|'share'|'explicit-path' }`; `redactedPath` is never absolute (no leading `/`, `\` or drive letter).
- `appDataRequest`: `{ op: 'get'|'put'|'delete'|'clear', key?, value? }`, key `^[a-z0-9][a-z0-9._-]{0,63}$` required except for `clear`, `value` string required for `put` only.
- `recentLedger`: `{ entries: { entryId, displayName, redactedPath, lastOpenedAt, missing: boolean }[] }`.
- `bridgeMessage`: `{ v: 1, id, kind: 'request'|'response'|'event', type, payload: object }`.
Strings named `*Id`, `displayName`, `type` are non-empty; unknown keys are invalid everywhere.

## 3. Surfaces
- `@fastmd/open-bw` [FM-O-02] and `src/renderer/` [FM-O-01]: `createOpenBWDiagramSurface({ dialects, mermaid?, document? })` -> port with `open`,
  `monochrome-bw`, no canvas, no presets; `mountExpandedCanvas` rejects with `err.code = 'E_CANVAS_UNSUPPORTED'`; diagnostics render as an
  element with `data-diagnostic-code`, `data-line`, `data-column`. [FM-O-02] adds `toolbarActions()` = `['copy-source', 'view-matrix', 'edit-markdown-block']`,
  `copySource(fence)` (byte-exact `fence.source`), `viewMatrixTable(fence)` (HTML table).
- Closed leaf (root from `blueprint_stack.json`, never written in the open tree):
  `src/stylization/` [FM-S-01] `presetIds` (21), `backgroundIds` (5), `resolveStyleTokens({ diagramType, styleKey, backgroundId, polarity })` ->
  `{ background, surface, text, edge, accent }` (`#rrggbb`), `mermaidThemeFor(presetId, polarity)` -> `{ theme: 'base', themeVariables }`, `compileCssVariables(tokens)`;
  `src/layout-geometry/` [FM-S-02] `interactiveFamilies`, `layoutGraph(ir)` -> `{ nodes: {id,x,y,width,height}[], edges: {id, points}[], bounds }` (orthogonal polylines);
  `src/topology-layouts/` [FM-S-05] `layoutTopology(ir)` -> same, plus `order` for matrices (= `@mallard/core` `reorder`);
  `src/canvas/` [FM-S-03] `createClosedColorMallardAdapter({ dialects?, mermaid?, document? })` -> port (`closed`, `polychrome`, canvas, presets);
  `src/session/` [FM-S-04] `createCanvasSession({ bridge, documentId })` -> `{ open(), apply(fenceIndex, op), undo(), redo(), save(), draft(), reload() }`
  (`save` resolves the saveResult; on `conflict` the disk is untouched and `draft()` keeps the edited text); the package entry re-exports all of them.

## 4. Hosts
- `@fastmd/ui-host` (`packages/endpoints/desktop/ui-host`) [FM-D-02]: `HOST_CAPABILITIES = ['loadDocument', 'saveDocument', 'appData', 'recentLedger']`,
  `createHostClient(endpoint)`, `renderMarkdown(md, { baseHref })` -> `{ html, diagramSlots: { index, lang }[] }` (the single shell pipeline: `html: false`, CJK, KaTeX, footnotes, task lists, local media under `baseHref`).
- `@fastmd/web-host` (`packages/endpoints/desktop/web`) [FM-D-06]: `createBrowserHost({ storage, file? })` -> `{ shell }`; app data in `storage` (`getItem/setItem/removeItem`); without a writable `file` handle `saveDocument` answers `rejected`.
- `@fastmd/history` (`packages/endpoints/desktop/history`) [FM-D-07]: `tokenize(text)`, `createSearchIndex(docs)` -> `{ query(text, k) => { id, score }[] }`,
  `createHistory({ client, exists? })` -> `{ panel: { collapsed }, attach(endpoint), entries(), clear(), search(text, k), diagnostics(), semanticRecall: { enabled } }`;
  `client`/`endpoint` are bridge endpoints; history is written only on `documentOpened` (never on selection changes) and persisted
  through `appData` (so `clear()` leaves no `appdata/` entry); `entries()` -> `{ entryId, displayName, redactedPath, lastOpenedAt, missing }[]`
  (`missing` from `exists(documentId)`); `search` -> `{ id: entryId, score }[]`; `panel.collapsed` and `!semanticRecall.enabled` by default; no `fetch`.
- Other endpoint packages are `@fastmd/<name>`; journeys only require them to load.
- **Host probes** (oracle stays here, hosts only execute): a test named as below does nothing unless `FASTMD_PROBE_IN` is set; then it reads that JSON, runs the real host code and writes `FASTMD_PROBE_OUT`.
  | Item | Command | Ops |
  |---|---|---|
  | FM-D-01 | `swift test --package-path apps/macos --filter FastMDTests.ProbeTests` | `wire`, `save` |
  | FM-D-03 | `cargo test --offline -p fastmd-desktop-tauri fastmd_probe` and `-p fastmd-platform fastmd_probe` | `wire`, `save` / `trigger` |
  | FM-D-04 / FM-D-05 | `cargo test --offline -p fastmd-platform-windows` / `-p fastmd-platform-linux-nautilus fastmd_probe` | `trigger` |
  | FM-B-01 / FM-B-04 | `swift test --package-path ios --filter FastMDMobileCoreTests.ProbeTests` / `FastMDMobileHistoryTests.ProbeTests` | `fences`, `wire` / `rank` |
  | FM-B-02 / FM-B-05 | `./gradlew --offline :core:testDebugUnitTest --tests com.fastmd.mobile.core.ProbeTest` / `...core.search.ProbeTest` (in `android/`, `--rerun`) | `fences`, `wire` / `rank` |
  Ops: `{op:'wire', cases:[{name,kind,value}]}` -> `{cases:[{name,valid}]}`; `{op:'save', cases:[{name,text,edit,expectedFingerprint,diskFingerprint}]}` -> `{cases:[{name,status,text}]}`;
  `{op:'fences', documents:[{name,markdown}]}` -> `{documents:[{name,fences:[{lang,startLine,endLine}]}]}`; `{op:'rank', fixture}` -> `{results:{<queryId>:[docId...]}}`;
  `{op:'trigger', scenarios}` (`fixtures/trigger_scenarios.json`) -> `{scenarios:[{name, triggerInstalled, fileReads, decisions:[{step, outcome}]}]}` with
  `outcome: 'preview'|'close'|'pass'|'forward'|'none'` (`none` = selection steps; Linux never consumes a key: `pass`).

## 5. Assembly, sync, matrix
- `@fastmd/edition-wiring` [FM-M-04]: `createOpenEdition({ mermaid?, document? })` -> `{ edition: 'open', surface, dialects }`; closed edition package (name assembled at run time)
  `createClosedEdition(...)` -> same with `closed`. `@mallard/meta` [FM-M-04]: `diagramIds` (30 upstream ids + 8 topology keywords), `parse`, `serialize`, bin `mallard`.
- Sync scripts [FM-M-05]: env `FASTMD_SYNC_MALLARD_REMOTE`, `FASTMD_SYNC_OPENFASTMD_REMOTE` (remote URL or path), `FASTMD_SYNC_CONFIRM=yes` (owner confirmation for `push`),
  `FASTMD_SYNC_REGRESSION_CMD` (dual-edition regression run inside the imported tree); `pull-community --pr N` fetches `refs/pull/N/head`; `push --dry-run` prints `pending: <n>`; exports go to branch `main` of each remote; `pull-community` exits non-zero and leaves `HEAD` untouched when a patch touches an excluded path;
  cursors in `sync/upstream_pins.json` `repos.<repo>.last_synced_sha`.
- Build matrix [FM-M-08]: every built cell writes `build/matrix/<cell>/cell.json` = `{ id, edition, host, arch, version, identity }` (`identity` = the edition block of `release/identity.json`).

## 6. Search ranking (`golden/search_rank_fixture.json`, reference `reference/bm25_reference.py`)
Tokenizer: NFKC, lower-case; maximal `[a-z0-9]` runs are one token; maximal CJK runs (U+3040-30FF, U+3400-4DBF, U+4E00-9FFF) yield the single character
(length 1) or every overlapping bigram; everything else separates. Document tokens = tokens(title) + tokens(body). BM25 with `k1 = 1.2`, `b = 0.75`,
`idf = ln(1 + (N - df + 0.5) / (df + 0.5))`, summed over distinct full query terms in first-occurrence order. When the NFKC lower-cased query ends with an
`[a-z0-9]` character its last token is a prefix: it contributes the maximum score over all indexed terms starting with it (trie). Keep score > 0; sort by score
descending, scores within 1e-9 are equal, ties by id ascending; first `k = 5`. The fixture is generated so that unequal scores differ by more than 1e-6.

## 7. Behaviour pinned by the journeys (beyond the signatures above)
- Port: header canvas ops (`moveNode`, `setCollapsed`, `setStyle`, `setView`, `reorderAxis`) reach `onPatch` as `{ fenceIndex, mallard }`
  (the merged header values, e.g. the full sorted `collapsed` list); a matrix `editCell` arrives as `{ fenceIndex, source }`; after
  `setReadOnly(true)` no patch is emitted. `selectCell` on a zero cell yields `highlightEdges` with `[]`; `applyExternalSourceUpdate`
  re-derives the linkage from the new source. Closed cards for every preset and polarity are polychrome; open output is chroma 0.
- `renderMarkdown` leaves diagram fences as empty slots (no `<svg` in `html`); the surface port mounts them.
- `createBrowserHost`: `appData` lives in `storage`; `clear` removes it; no `fetch`.
- `Scripts/build_matrix.sh --cell <id>` writes exactly the six `cell.json` keys of section 5.
- Runner: test files live in `journeys/J-xx/` (journey + slice), `selftest/` (FM-M-09) or `closure/` (slice only: FM-M-06 closure checks,
  which `run.sh --all` includes but `--journey` does not, because FM-M-04 runs those journeys before FM-M-06 exists).
