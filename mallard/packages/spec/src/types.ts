export interface SourcePos {
  offset: number;
  line: number;
  column: number;
}

export interface SourceSpan {
  start: SourcePos;
  end: SourcePos;
}

export type Severity = 'error' | 'warning' | 'info';

export type DiagnosticCode = string;

export interface Diagnostic {
  code: DiagnosticCode;
  severity: Severity;
  line: number;
  column: number;
  message: string;
}

export type TokenKind =
  | 'word'
  | 'string'
  | 'markdownString'
  | 'number'
  | 'arrow'
  | 'punct'
  | 'newline'
  | 'indent'
  | 'dedent';

export interface Token {
  kind: TokenKind;
  text: string;
  value?: string;
  span: SourceSpan;
}

export interface CommentLine {
  line: number;
  text: string;
}

export interface LexResult {
  tokens: Token[];
  comments: CommentLine[];
  diagnostics: Diagnostic[];
}

export interface OpaqueDiagramIR {
  type: 'opaque';
  keyword: string;
  source: string;
}

export interface ParseResult<TIr = Record<string, unknown>> {
  ir: TIr;
  diagnostics: Diagnostic[];
}

export interface DialectCodec<TIr = any> {
  parse(source: string): ParseResult<TIr>;
  serialize(ir: TIr): string;
}

export interface MallardDialectCodec<TIr = any> extends DialectCodec<TIr> {
  id: string;
  keywords: readonly string[];
  diagramIds?: readonly string[];
}

export interface DialectTable {
  mermaid?: DialectCodec;
  mallard?: DialectCodec;
}

export interface AliasNormalizationResult {
  source: string;
  alias: string | null;
  diagnostics: Diagnostic[];
}

export interface DialectRegistry {
  register(codec: MallardDialectCodec): void;
  parse(source: string): ParseResult<any>;
  serialize(ir: any): string;
  keywords(): string[];
}

export interface NodeSpec {
  id: string;
  label?: string;
  attrs?: Record<string, unknown>;
  span?: SourceSpan;
}

export interface EdgeSpec {
  id?: string;
  from: string;
  to: string;
  weight?: number;
  label?: string;
  attrs?: Record<string, unknown>;
  span?: SourceSpan;
}
