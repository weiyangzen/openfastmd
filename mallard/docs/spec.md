# Mallard Core Spec, Lexer, Diagnostics, and Dialect Contract (`@mallard/spec`)

This document specifies the normative lexical, diagnostic, schema, and dialect-registration primitives exported by `@mallard/spec`.

## 1. Source Positions & `SourceSpan`

All source-derived locations use 0-based UTF-16 code unit offsets and 1-based line and column coordinates:

```ts
interface SourcePos {
  offset: number; // 0-based UTF-16 code unit index
  line: number;   // 1-based line number (LF increments line)
  column: number; // 1-based UTF-16 column on the current line
}

interface SourceSpan {
  start: SourcePos; // inclusive
  end: SourcePos;   // exclusive
}
```

Programmatically constructed IR nodes and diagnostics that do not originate from source text use `line: 0, column: 0`.

## 2. Shared Lexical Scanner (`lex(source)`)

`lex(source)` returns `{ tokens, comments, diagnostics }`.

### 2.1 Token Stream

Each token has the form `{ kind, text, value?, span }` where `kind` is one of:

- `'word'`: Unicode identifier runs (`[\p{L}_][\p{L}\p{N}_]*`)
- `'string'`: double-quoted `"..."` string with unescaped `value` (`\"`, `\\`, `\n`, `\r`, `\t`, `\b`, `\f`, `\uXXXX`, `\xXX`)
- `'markdownString'`: Mermaid Markdown rich-text string ``"`...`"`` with unescaped `value`
- `'number'`: integer or decimal literal (`[0-9]+(?:\.[0-9]+)?`)
- `'arrow'`: single or variable-length Mermaid/Mallard connectors (`-->`, `---`, `-.->`, `==>`, `~~~`, `--o`, `--x`, `->>`, `-->>`, `-)`, `--)`, `||--o{`, `}|..|{`, `o-->`, `=>`, etc.)
- `'punct'`: structural delimiters and single-character punctuation (`(`, `)`, `[`, `]`, `{`, `}`, `:`, `;`, `,`, `|`, `@`, `#`, `-`, etc.)
- `'newline'`: line terminator (`\n` or `\r\n`)
- `'indent'` / `'dedent'`: zero-width (`start.offset === end.offset`, `text === ''`) tokens emitted when line indentation increases or decreases at non-blank, non-comment lines (remaining open indents emit `'dedent'` at EOF)

**Slice Invariant**: for every non-zero-width token (`span.end.offset > span.start.offset`), `source.slice(span.start.offset, span.end.offset) === text`.

### 2.2 Verbatim Comments & Directives

`comments` preserves every `%%` line comment and `%%{...}%%` directive (single-line or multi-line) verbatim as `{ line, text }` with its 1-based starting line number. Comments never affect the bracket-matching or indentation stacks.

### 2.3 Bracket Stack & Lexical Errors

The scanner maintains a bracket stack for `(`, `[`, and `{` (and Mermaid dialect-specific paired forms such as `mindmap` cloud `)text(` and `flowchart` asymmetric `id>text]`):

- Unclosed `[`, `(`, or `{` emits an `error` diagnostic (`E_UNCLOSED_BRACKET`) at the opening bracket's exact `line` and `column`.
- Unmatched `]`, `)`, or `}` emits `E_UNMATCHED_BRACKET` at the closing bracket's `line` and `column`.
- Unclosed `"..."` or ``"`...`"`` emits `E_UNCLOSED_STRING` at the opening quote's `line` and `column`.

## 3. Structured Diagnostics

```ts
interface Diagnostic {
  code: string;
  severity: 'error' | 'warning' | 'info';
  line: number;
  column: number;
  message: string;
}
```

Core spec diagnostic codes:

| Code | Severity | Meaning |
|---|---|---|
| `E_UNCLOSED_BRACKET` | `error` | Unclosed `(`, `[`, or `{` at reported position |
| `E_UNMATCHED_BRACKET` | `error` | Closing `)`, `]`, or `}` with no matching opener |
| `E_UNCLOSED_STRING` | `error` | Unterminated `"..."` or ``"`...`"`` literal |
| `E_SYNTAX` | `error` | General syntax error |
| `W_UNKNOWN_DIAGRAM` | `warning` | Unrecognized keyword handled via lossless `OpaqueDiagram` |
| `W_ALIAS_NOT_UPSTREAM` | `warning` | Forward alias rewritten to upstream Mermaid keyword |
| `W_SIDECAR_RESERVED` | `warning` | Reserved `mallard.sidecar` key preserved verbatim without I/O |
| `W_UNSUPPORTED_CLAUSE` | `warning` | Clause preserved verbatim without deeper semantic lowering |

See [topology-spec.md](./topology-spec.md) for the 25 normative `E_*` topology error codes.

## 4. Dialect Codec Interface, Opaque Passthrough, and Forward Aliases

### 4.1 `MallardDialectCodec` & `createDialectRegistry()`

```ts
interface DialectCodec<TIr = any> {
  parse(source: string): { ir: TIr; diagnostics: Diagnostic[] };
  serialize(ir: TIr): string;
}

interface MallardDialectCodec<TIr = any> extends DialectCodec<TIr> {
  id: string;
  keywords: readonly string[];
  diagramIds?: readonly string[];
}
```

`createDialectRegistry()` provides `{ register(codec), parse(source), serialize(ir), keywords() }`:

- `register(codec)` rejects duplicate keywords by throwing an error.
- `parse(source)` resolves the first diagram keyword after optional YAML frontmatter, blank lines, and `%%` comments/directives, delegating to the matching codec or falling back to `parseOpaque(source)`.
- `serialize(ir)` dispatches `type: 'opaque'` to `serializeOpaque(ir)` and registered IRs to their owning codec.

### 4.2 Lossless `OpaqueDiagram` (`parseOpaque` / `serializeOpaque`)

Unregistered or future diagram types produce `{ type: 'opaque', keyword, source }` with a single `W_UNKNOWN_DIAGRAM` warning at the keyword's 1-based line and column and zero errors. `serializeOpaque(ir)` returns `ir.source` byte-for-byte.

### 4.3 `FORWARD_ALIASES` & `normalizeAlias(source)`

The canonical forward alias table maps un-suffixed or alternate spellings to their upstream `mermaid@11.14.0` keywords:

```json
{
  "radar": "radar-beta",
  "venn": "venn-beta",
  "treeView": "treeView-beta",
  "treeview": "treeView-beta",
  "wardley": "wardley-beta",
  "fishbone": "ishikawa"
}
```

`normalizeAlias(source)` replaces a matching alias keyword on the diagram header line with its upstream spelling, returning `{ source, alias, diagnostics }` with `W_ALIAS_NOT_UPSTREAM`. Non-alias inputs are returned unchanged with `alias: null` and empty `diagnostics`.
