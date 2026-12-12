import type { Diagnostic, DialectTable } from '@mallard/spec';
import type { MallardDocumentIR } from '@mallard/core';
import type { MermaidLike, Polarity } from '@mallard/render-bw';
import type { DiagramFenceSpec, DualViewMode } from '@fastmd/diagram-port';

export interface OpenBWDiagramSurfaceOptions {
  dialects?: DialectTable;
  mermaid?: MermaidLike;
  document?: unknown;
  polarity?: Polarity;
  readOnly?: boolean;
}

export interface RenderOpenBWFenceOptions {
  dialects?: DialectTable;
  mermaid?: MermaidLike;
  polarity?: Polarity;
  dualViewMode?: DualViewMode;
  renderId?: string;
}

export interface RenderOpenBWFenceResult {
  html: string;
  svg?: string;
  matrixHtml?: string;
  diagnostics: Diagnostic[];
  isDiagnosticCard: boolean;
  ir?: MallardDocumentIR;
}

export interface DiagnosticCardOptions {
  polarity?: Polarity;
  source?: string;
  keyword?: string;
}

export interface MatrixTableOptions {
  dialects?: DialectTable;
  polarity?: Polarity;
}

export interface ParsedSurfaceFence {
  ir?: MallardDocumentIR;
  keyword: string;
  diagnostics: Diagnostic[];
  body: string;
  bodyStartLine: number;
}
