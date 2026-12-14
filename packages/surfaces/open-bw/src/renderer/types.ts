import type { Diagnostic, DialectTable } from '@mallard/spec';
import type { MallardDocumentIR } from '@mallard/core';
import type { MermaidLike, Polarity } from '@mallard/render-bw';
import type { DiagramFenceSpec, DualViewMode } from '@fastmd/diagram-port';

export interface OpenBWDiagramSurfaceOptions {
  dialects?: DialectTable;
  mermaid?: MermaidLike;
  document?: unknown;
  taskLane?: {
    render(
      fence: DiagramFenceSpec,
      opts: RenderOpenBWFenceOptions,
      signal?: AbortSignal,
    ): Promise<RenderOpenBWFenceResult> | undefined;
    dispose(): void;
  };
  polarity?: Polarity;
  readOnly?: boolean;
}

export interface RenderOpenBWFenceOptions {
  dialects?: DialectTable;
  mermaid?: MermaidLike;
  polarity?: Polarity;
  dualViewMode?: DualViewMode;
  renderId?: string;
  cached?: CompiledFence;
}
export interface CompiledFence {
  source: string;
  view: DualViewMode;
  parsed: ParsedSurfaceFence;
  geometry: import('@mallard/scene').SceneIR;
}

export interface RenderOpenBWFenceResult {
  html: string;
  sceneBytes?: number;
  compiled?: CompiledFence;
  hits?: readonly import('@mallard/scene').HitArea[];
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
