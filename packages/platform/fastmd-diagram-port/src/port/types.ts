import type { Diagnostic } from '@mallard/spec';
import type {
  CanvasOperation,
  LinkageEvent,
  MallardHeaderMeta,
  StyleColorMode,
  StylePolarity,
  StyleSlotEdition,
} from '@mallard/canvas-contract';

export type EditionKind = StyleSlotEdition;
export type ColorMode = StyleColorMode;
export type Polarity = StylePolarity;
export type DualViewMode = 'graph' | 'matrix' | 'split';

export type DiagramFenceLang = 'mermaid' | 'mallard';

export interface DiagramFenceSpec {
  index: number;
  lang: DiagramFenceLang | (string & {});
  source: string;
}

export interface DiagramSurfaceElement {
  innerHTML?: string;
  textContent?: string | null;
  setAttribute?(name: string, value: string): void;
  querySelector?(selector: string): unknown;
  appendChild?(node: unknown): unknown;
}

export interface DiagramSourceRange {
  startLine: number;
  endLine: number;
  lines: string[];
}

export interface DiagramSourcePatch {
  fenceIndex: number;
  mallard?: MallardHeaderMeta | Record<string, unknown>;
  source?: DiagramSourceRange;
}

export interface DiagramFenceInput {
  fence: DiagramFenceSpec;
  polarity?: Polarity;
  onPatch?: (patch: DiagramSourcePatch) => void;
}

export interface DiagramSurfaceMountHandle {
  diagnostics: Diagnostic[];
  dispose(): void;
}

export interface ExpandedCanvasHandle extends DiagramSurfaceMountHandle {
  dispatch(op: CanvasOperation): Promise<void> | void;
  selectCell(rowId: string, colId: string): LinkageEvent[];
}

export interface DiagramSurfacePort {
  edition: EditionKind;
  colorMode: ColorMode;
  supportsInteractiveCanvas: boolean;
  supportsStylePresets: boolean;
  mountInline(el: DiagramSurfaceElement, input: DiagramFenceInput): Promise<DiagramSurfaceMountHandle>;
  mountExpandedCanvas(el: DiagramSurfaceElement, input: DiagramFenceInput): Promise<ExpandedCanvasHandle>;
  setPolarity(polarity: Polarity): void;
  setDualViewMode(mode: DualViewMode): void;
  applyExternalSourceUpdate(fenceIndex: number, source: string): Promise<void> | void;
  setReadOnly(readOnly: boolean): void;
  dispose(): void;
}

export type WireKind =
  | 'sourcePatch'
  | 'fingerprint'
  | 'documentEdit'
  | 'saveRequest'
  | 'saveResult'
  | 'documentOpened'
  | 'appDataRequest'
  | 'recentLedger'
  | 'bridgeMessage';

export interface WireValidationResult {
  ok: boolean;
  errors: string[];
}

export interface Fingerprint {
  mtimeMs: number;
  byteSize: number;
}

export interface DocumentEdit {
  startLine: number;
  endLine: number;
  lines: string[];
}

export interface SaveRequest {
  documentId: string;
  expectedFingerprint: Fingerprint;
  edit: DocumentEdit;
}

export type SaveStatus = 'saved' | 'conflict' | 'rejected';

export interface SaveResult {
  documentId: string;
  status: SaveStatus;
  fingerprint?: Fingerprint;
  message?: string;
}

export type OpenVia = 'space' | 'open-with' | 'picker' | 'share' | 'explicit-path';

export interface DocumentOpened {
  documentId: string;
  displayName: string;
  redactedPath: string;
  openedAt: string;
  via: OpenVia;
}

export type AppDataOp = 'get' | 'put' | 'delete' | 'clear';

export interface AppDataRequest {
  op: AppDataOp;
  key?: string;
  value?: string;
}

export interface RecentLedgerEntry {
  entryId: string;
  displayName: string;
  redactedPath: string;
  lastOpenedAt: string;
  missing: boolean;
}

export interface RecentLedger {
  entries: RecentLedgerEntry[];
}

export type BridgeMessageKind = 'request' | 'response' | 'event';

export interface BridgeMessage {
  v: 1;
  id: string;
  kind: BridgeMessageKind;
  type: string;
  payload: Record<string, unknown>;
}
