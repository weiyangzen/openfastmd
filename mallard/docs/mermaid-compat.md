# Mallard Mermaid Compatibility Matrix (`mermaid@11.14.0`)

Mallard targets exact syntactic compatibility with pinned **`mermaid@11.14.0`** as a **strict superset**: every diagram accepted by upstream Mermaid must parse into IR and serialize back cleanly without silently dropping clauses, metadata, comments, or formatting directives.

## 1. Upstream Diagram Registry (`mermaid@11.14.0`)

Upstream `detectType()` registers **30 diagram IDs** across **41 accepted keyword spellings**:

```text
architecture block c4 class classDiagram er flowchart flowchart-v2 gantt gitGraph
info ishikawa journey kanban mindmap packet pie quadrantChart radar requirement
sankey sequence state stateDiagram timeline treemap treeView venn wardley-beta xychart
```

Notes on keyword-to-ID mapping:
- `graph` maps to `flowchart`; `flowchart` / `flowchart-elk` map to `flowchart-v2` (with `config.layout: elk` for ELK layout).
- `stateDiagram` maps to `state`; `stateDiagram-v2` maps to `stateDiagram`.
- `classDiagram` maps to `class`; `classDiagram-v2` maps to `classDiagram`.
- `C4Context`, `C4Container`, `C4Component`, `C4Dynamic`, `C4Deployment` share ID `c4`.
- `architecture`/`architecture-beta`, `block`/`block-beta`, `packet`/`packet-beta`, `xychart`/`xychart-beta`, `sankey`/`sankey-beta`, `treemap`/`treemap-beta`, `ishikawa`/`ishikawa-beta` accept both bare and `-beta` forms.

## 2. Classification of Non-Upstream Spellings

| Category | Keywords | Handling |
|---|---|---|
| **Upstream Diagrams** (30 IDs / 41 spellings) | All keywords listed in Section 1 | Full dialect parsing to IR and round-trip serialization; native rendering delegates to pinned upstream `mermaid@11.14.0` |
| **Forward Aliases** (6 spellings) | `radar` -> `radar-beta`, `venn` -> `venn-beta`, `treeView` / `treeview` -> `treeView-beta`, `wardley` -> `wardley-beta`, `fishbone` -> `ishikawa` | Accepted with `W_ALIAS_NOT_UPSTREAM`; normalized via `normalizeAlias()` before upstream rendering; user's original keyword preserved on round-trip serialization |
| **Unknown Diagrams** (11+ spellings) | `zenuml`, `eventmodeling(-beta)`, `swimlane(-beta)`, `agentflow(-beta)`, `usecase(-beta)`, `cynefin(-beta)`, and future keywords | Lossless `OpaqueDiagram` passthrough (`W_UNKNOWN_DIAGRAM` warning, zero errors, byte-identical serialization) |

## 3. Shared Grammar Superset Requirements

Every Mermaid dialect implementation in Mallard preserves the full shared grammar layer:

1. **YAML Frontmatter**: `---` header blocks with `title`, `config.theme`, `config.layout: dagre | elk`, ELK options, and the `mallard:` namespace.
2. **Directives**: single-line and multi-line `%%{init: {...}}%%` directives.
3. **Accessibility Metadata**: `accTitle: ...`, `accDescr: ...`, and multi-line `accDescr { ... }`.
4. **Verbatim Comments**: `%% ...` comment lines and anchors preserved across round-trip edits.
5. **Subgraphs & Scope**: nested `subgraph id [Title] ... direction ... end` and cross-boundary edges.
6. **Styling & Interaction**: `classDef`, `class`, `:::className`, `style`, `linkStyle`, and `click` bindings (preserved in source even when rendered in monochrome `chroma = 0` mode).
7. **Extended v11 Node & Edge Syntax**: `@{ shape: ... }` extended shapes, edge IDs `e1@-->` with `e1@{ ... }`, full arrow matrix (`--o`, `--x`, `<-->`, `o--o`, `x--x`, `~~~`, variable-length arrows, `&` node chains), and Markdown rich-text labels ``"`...`"``.

## 4. Machine-Verifiable Acceptance Bar

1. **Zero Silent Drop**: for any upstream-accepted input `S`, `serialize(parse(S))` retains all semantic entities, styling clauses, frontmatter, directives, and comments; unsupported clauses emit structured warnings rather than being discarded silently.
2. **Round-Trip Idempotence**: `S1 = serialize(parse(S))` satisfies `parse(S1) ≡ parse(S)` under the upstream differential oracle and `serialize(parse(S1)) === S1` byte-for-byte.
3. **Upstream Differential Conformance**: acceptance and rejection parity is verified against the MIT conformance corpus under `mallard/conformance/`.
