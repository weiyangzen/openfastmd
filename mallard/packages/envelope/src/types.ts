import type { Diagnostic } from '@mallard/spec';
import type { MallardHeaderMeta } from '@mallard/canvas-contract';

export interface FrontmatterConfig {
  theme?: string;
  layout?: string;
  elk?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface FrontmatterData {
  title?: string;
  config?: FrontmatterConfig;
  mallard?: MallardHeaderMeta | null;
  [key: string]: unknown;
}

export interface DecodedFence {
  frontmatter: FrontmatterData | null;
  mallard: MallardHeaderMeta | null;
  init: Record<string, unknown> | null;
  accTitle: string | null;
  accDescr: string | null;
  keyword: string | null;
  body: string;
  diagnostics: Diagnostic[];
  raw?: string;
}

export interface YamlDiagnostic {
  line: number;
  column: number;
  message: string;
}

export interface YamlTopLevelSpan {
  key: string;
  startLine: number;
  endLine: number;
}

export interface SidecarInfo {
  line: number;
  column: number;
  rawEntry: string;
  value: unknown;
}

export interface ParsedYamlDocument {
  data: Record<string, unknown>;
  topSpans: YamlTopLevelSpan[];
  sidecar: SidecarInfo | null;
  diagnostics: YamlDiagnostic[];
}
