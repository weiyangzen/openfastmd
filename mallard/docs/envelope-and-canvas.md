# Mallard Fence Envelope, Coupled Canvas, and Style-Slot Contract

This document defines the self-contained Markdown fence envelope, header-preserving canvas operations, source-patch merging, graph–matrix linkage events, and declarative style slots.

## 1. Self-Contained Markdown Fence Envelope

Visual coordinates, collapse states, matrix ordering, and style hints live inside the YAML frontmatter of the diagram's ` ```mermaid ` or ` ```mallard ` fence:

````markdown
```mermaid
---
title: Agent Plan
config:
  layout: elk
mallard:
  style:
    preset: "slot:neutral-wireframe"
    background: "slot:neutral-paper"
  view: "split"
  canvas:
    nodes: { plan: [120, 80], gate: [420, 80] }
    collapsed: [plan]
    matrixOrder: [plan, gate]
---
flowchart LR
  plan[Draft Plan] --> gate{Human Gate}
```
````

### Envelope Rules

- **Minimal Header Rewriting**: `encodeFence(decodeFence(text)) === text` byte-for-byte when unchanged. Modifying only `mallard` rewrites only the `mallard:` block inside frontmatter (creating frontmatter if absent), leaving all other frontmatter keys and the diagram body byte-identical.
- **`mallard.sidecar` Reservation**: v1 defines no external `.mallard.json` sidecar file I/O. If a fence header contains `mallard.sidecar`, implementations preserve the key verbatim and emit `W_SIDECAR_RESERVED` without reading or writing external files.
- **Downstream Compatibility**: standard Mermaid parsers, Markdown viewers, and open monochrome hosts ignore unknown `mallard:` keys while preserving them untouched across edits elsewhere in the Markdown document.

## 2. Coupled Canvas Operations & `SourcePatch`

### 2.1 Header Operations (`applyCanvasOperation`)

Pure reducer over the `mallard:` metadata object (input object is never mutated):

| Operation | Effect on `mallard:` Header |
|---|---|
| `moveNode { nodeId, x, y }` | Sets `canvas.nodes[nodeId] = [x, y]` |
| `setCollapsed { nodeId, collapsed }` | Updates `canvas.collapsed` as a sorted, deduplicated array |
| `setStyle { preset?, background? }` | Updates `style.preset` / `style.background` |
| `setView { view }` | Sets `view` (`graph` \| `matrix` \| `split` \| `canvas` \| `inline`) |
| `reorderAxis { order }` | Sets `canvas.matrixOrder = order` |

Body-mutating operations (`editCell`, `relabel`, `reconnect`) are rejected by the header reducer with `err.code = 'E_NOT_A_HEADER_OP'` and instead produce diagram-body `SourcePatch` edits.

### 2.2 Comment-Preserving `SourcePatch`

- Line numbers are 1-based; `SourcePatch = { startLine, endLine, lines }` uses half-open `[startLine, endLine)` bounds.
- `mergeSourcePatches(source, patches)` throws `err.code = 'E_PATCH_OVERLAP'` if any two patches overlap.
- Any `%%` comment line inside a replaced range that is omitted from the replacement `lines` is automatically re-inserted immediately after the replacement lines in original order.

### 2.3 Graph–Matrix–Source Linkage (`LinkageEvent`)

`createLinkageMap(cells)` indexes `{ rowId, colId, edgeIds, spans }[]`:

- `select(rowId, colId)` returns `[ { type: 'highlightEdges', edgeIds }, { type: 'highlightSourceSpans', spans } ]` (yielding `edgeIds: []` for zero cells).
- `cellOfEdge(edgeId)` returns `{ rowId, colId } | null`.

## 3. Style-Slot Contract (`mallard-style-slots.v1`)

`StyleSlotContract` cleanly separates open monochrome reference rendering from host-supplied polychrome themes:

- **Open Monochrome (`colorMode: 'monochrome-bw'`, `chromaMax: 0`)**: `slots` (`background`, `surface`, `text`, `edge`, `accent`) MUST be neutral black, white, or grays (`#rrggbb` with `r === g === b`), paired with non-color visual markers (`[CYCLE]`, `[PV]`, `[HUMAN]`, double borders, dashed strokes, hatch patterns).
- **Host-Supplied Polychrome (`colorMode: 'polychrome'`)**: host studio implementations may bind custom color palettes and backgrounds to the same five `slots` keys and metadata schema without altering the underlying diagram syntax or `mallard:` namespace structure.
