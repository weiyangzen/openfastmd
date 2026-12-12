# Mallard Open Diagram Standard (v1.0)

Mallard (`weiyangzen/mallard`, MIT) is an open diagram-as-text specification designed as:

1. **A strict superset of Mermaid (`mermaid@11.14.0`)**: every diagram accepted by the pinned upstream Mermaid parser parses into structured IR and serializes losslessly without dropping frontmatter, `%%{init}%%` directives, comments, subgraphs, shapes, or styling declarations.
2. **A formal Agent & Human-AI Interaction (HAI) topology standard**: three orthogonal mathematical families covering seven primary topology types (`tree`, `behaviorTree`, `searchTree`, `matrix`, `dag`, `hypergraph`, `petriNet` & `wiringDiagram`), with machine-checkable static invariants and graph–matrix duality.
3. **A self-contained Markdown fence envelope and coupled-canvas contract**: bidirectional visual/matrix/source linkage embedded cleanly in Markdown fence headers while preserving full interoperability across open monochrome reference renderers and host-supplied style extensions.

## Specification Documents

| Document | Scope |
|---|---|
| [Spec & Lexer (`spec.md`)](./spec.md) | Lexical scanner, UTF-16 `SourceSpan`, comment preservation, diagnostic model, `MallardDialectCodec` registry, `OpaqueDiagram` passthrough, forward aliases, and v1 JSON Schemas |
| [Agent Topology Spec (`topology-spec.md`)](./topology-spec.md) | 3 mathematical families, 7 primary topology primitives, syntax, graph–matrix duality, reordering, and all 25 topology error codes |
| [Mermaid Compatibility (`mermaid-compat.md`)](./mermaid-compat.md) | Pinned `mermaid@11.14.0` baseline, 30 upstream diagram IDs, 6 forward aliases, unknown opaque keywords, and shared grammar superset rules |
| [Envelope & Canvas Contract (`envelope-and-canvas.md`)](./envelope-and-canvas.md) | Fence frontmatter (`config:` and `mallard:`), `mallard.sidecar` reservation, `CanvasOperation`, `SourcePatch`, `LinkageEvent`, and `StyleSlotContract` |

## Versioned JSON Schemas

Located under `packages/spec/schemas/`:

- `mallard-ir.v1.schema.json` — canonical IR node/edge/tree/matrix/hypergraph/petri/wiring/opaque types, `SourceSpan`, and `Diagnostic`
- `mallard-envelope.v1.schema.json` — decoded fence metadata (`frontmatter`, `mallard`, `init`, `accTitle`, `accDescr`, `keyword`, `diagnostics`)
- `mallard-canvas-contract.v1.schema.json` — `CanvasLayoutHint`, `CanvasOperation`, `SourcePatch`, `LinkageCell`, and `LinkageEvent`
- `mallard-style-slots.v1.schema.json` — declarative `StyleSlotContract` separating open monochrome (`chroma = 0`) slots from polychrome extension slots

## License

MIT License. Contributions under MIT apply uniformly across open specifications, core libraries, and downstream compatible hosts.
