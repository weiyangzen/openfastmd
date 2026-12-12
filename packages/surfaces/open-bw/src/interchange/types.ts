import type { Diagnostic, DialectTable } from '@mallard/spec';
import type { MallardHeaderMeta } from '@mallard/canvas-contract';
import type { MermaidLike, Polarity } from '@mallard/render-bw';
import type {
  DiagramFenceLang,
  DiagramFenceSpec,
  DiagramSurfaceMountHandle,
  DualViewMode,
} from '@fastmd/diagram-port';
import type { ExtractedDiagramFence } from '@fastmd/diagram-port/linkage';

export type OpenBWToolbarActionId = 'copy-source' | 'view-matrix' | 'edit-markdown-block';

export interface OpenBWToolbarActionDescriptor {
  id: OpenBWToolbarActionId;
  label: string;
  ariaLabel: string;
  readOnlySafe: boolean;
  active?: boolean;
}

export interface OpenBWToolbarRenderOptions {
  polarity?: Polarity;
  viewMode?: 'graph' | 'matrix';
  fenceIndex?: number;
  lang?: DiagramFenceLang | (string & {});
}

export interface ClosedMetadataSummary {
  hasMallardHeader: boolean;
  mallard: MallardHeaderMeta | null;
  hasStyle: boolean;
  hasCanvas: boolean;
  sidecar: string | null;
  keyword: string | null;
  diagnostics: Diagnostic[];
  errorDiagnostics: Diagnostic[];
}

export interface MarkdownBlockTarget {
  fenceIndex: number;
  lang: DiagramFenceLang;
  startLine: number;
  endLine: number;
  lineCount: number;
  source: string;
  rawBlock: string;
  selectionRange: {
    startLine: number;
    endLine: number;
  };
}

export interface FenceByteMismatch {
  fenceIndex: number;
  expectedLang: DiagramFenceLang;
  actualLang: DiagramFenceLang | null;
  startLine: number;
  endLine: number;
}

export interface FencePreservationReport {
  preserved: boolean;
  fenceCount: number;
  mismatches: FenceByteMismatch[];
}

export interface ProseEditResult {
  markdown: string;
  fences: ExtractedDiagramFence[];
  metadataPreserved: boolean;
}

export interface OpenBWInterchangeViewerOptions {
  dialects?: DialectTable;
  mermaid?: MermaidLike;
  document?: unknown;
  polarity?: Polarity;
  onCopySource?: (text: string, fence: ExtractedDiagramFence) => void | Promise<void>;
  onEditMarkdownBlock?: (target: MarkdownBlockTarget) => void | Promise<void>;
}

export interface OpenBWSlotSummary {
  fence: ExtractedDiagramFence;
  metadata: ClosedMetadataSummary;
  diagnostics: Diagnostic[];
}

export interface OpenDocumentReport {
  markdown: string;
  fences: ExtractedDiagramFence[];
  slots: OpenBWSlotSummary[];
  diagnostics: Diagnostic[];
  errorCount: number;
  hasClosedMetadata: boolean;
}

export type ToolbarActionOutcome =
  | { action: 'copy-source'; fenceIndex: number; text: string }
  | { action: 'view-matrix'; fenceIndex: number; mode: 'graph' | 'matrix'; matrixHtml: string }
  | { action: 'edit-markdown-block'; fenceIndex: number; target: MarkdownBlockTarget };

export interface OpenBWMountedSlotHandle extends DiagramSurfaceMountHandle {
  fenceIndex: number;
  getViewMode(): 'graph' | 'matrix';
  setViewMode(mode: 'graph' | 'matrix'): void;
  toggleMatrixView(): DualViewMode;
  copySource(): string;
  getMarkdownBlockTarget(): MarkdownBlockTarget;
}

export type { DiagramFenceSpec };
