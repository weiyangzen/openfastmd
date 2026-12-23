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

export type DiagramCellChrome = Readonly<{
  badge?: string;
  polarity?: Polarity;
  tokens?: Readonly<Record<string, string>>;
}>;

export interface DiagramFenceInput {
  fence: DiagramFenceSpec;
  chromeOwner?: 'host';
  onCellChrome?: (chrome: DiagramCellChrome) => void;
  signal?: AbortSignal;
  scene?: unknown;
  view?: DualViewMode;
  /** Return false from a bounded detached build step to yield to the frame ledger. */
  stage?: (work: () => void | false) => Promise<void>;
  polarity?: Polarity;
  onPatch?: (patch: DiagramSourcePatch) => void;
}

export interface DiagramSurfaceMountHandle {
  diagnostics: Diagnostic[];
  readonly views?: readonly DualViewMode[];
  readonly scene?: unknown;
  readonly sceneBytes?: number;
  setView?(mode: DualViewMode): void | Promise<void>;
  dispose(): void;
}

export interface ExpandedCanvasHandle extends DiagramSurfaceMountHandle {
  dispatch(op: CanvasOperation): Promise<void> | void;
  selectCell(rowId: string, colId: string): LinkageEvent[];
}

export type ActionFailure =
  'cancelled' | 'stale' | 'invalid' | 'tooLarge' | 'unavailable' | 'conflict' | 'denied' | 'io';
export type ActionResult<T> = { ok: true; value: T } | { ok: false; code: ActionFailure };
export type ReadSnapshot = Readonly<{
  documentKey: string;
  revision: number;
  displayName: string;
  markdown: string;
  polarity: Polarity;
  fences: readonly Readonly<DiagramFenceSpec>[];
}>;
export type Appearance = Readonly<{
  id: string;
  polarity: Polarity;
  tokens: Readonly<Record<string, string>>;
}>;
export type OutputFile = Readonly<{
  suggestedName: string;
  mediaType: string;
  bytes: Uint8Array;
}>;
export type DocumentSkinContribution = Readonly<{
  search(query: string, limit: number): readonly Readonly<{ id: string; label: string }>[];
  current(): Appearance;
  select(id: string, polarity: Polarity): ActionResult<Appearance>;
  subscribe(listener: (next: Appearance) => void): () => void;
}>;
export type OfflineExportContribution = (
  doc: ReadSnapshot,
  signal: AbortSignal,
) => Promise<ActionResult<OutputFile>>;

export type RuntimeEntitlementProduct = Readonly<{
  id: string;
  displayName: string;
  displayPrice: string;
  kind?: 'lifetime' | 'subscription';
}>;

export type RuntimeEntitlementStatus = Readonly<{
  tier: 'free' | 'pro';
  source: 'store' | 'license' | 'dev' | 'open';
  products?: readonly RuntimeEntitlementProduct[];
}>;

export type ReaderActionSpec = Readonly<{
  id: string;
  label: string;
  /** Optional safe SVG path markup (paths/circles/rects/lines/polylines) rendered inside a 16x16 stroke icon. */
  icon?: string;
  placement?: 'menu' | 'toolbar';
  run(signal: AbortSignal): Promise<ActionResult<void>>;
}>;

export type SaveCopyOutcomeResult = Readonly<{ savedPath?: string }> | void;

export interface ReaderHost {
  snapshot(): ReadSnapshot;
  register(action: ReaderActionSpec): () => void;
  choose(
    search: (query: string, limit: number) => readonly Readonly<{ id: string; label: string }>[],
    signal: AbortSignal,
  ): Promise<ActionResult<string>>;
  applyTokens(values: Readonly<Record<string, string>>): void;
  syncPolarity?: (polarity: Polarity) => void;
  saveCopy(file: OutputFile, revision: number, signal: AbortSignal): Promise<ActionResult<void>>;
  readLocalAsset?: (
    relativePath: string,
    limit: number,
    signal: AbortSignal,
  ) => Promise<{ bytes: Uint8Array; mediaType?: string } | undefined>;
  overlayHost?: () => unknown;
  renderRoot?: () => unknown;
  readAppData?: (key: string) => Promise<string | null>;
  writeAppData?: (key: string, value: string | null) => Promise<boolean>;
  entitlement?: () => Promise<RuntimeEntitlementStatus>;
  requestPurchase?: (productId: string) => Promise<ActionResult<RuntimeEntitlementStatus>>;
  restorePurchases?: () => Promise<ActionResult<RuntimeEntitlementStatus>>;
  exportPdf?: (html: string, suggestedName: string) => Promise<ActionResult<void>>;
  onDocumentRendered?: (listener: (snapshot: ReadSnapshot) => void) => () => void;
}

export interface DiagramSurfacePort {
  readonly documentSkin?: DocumentSkinContribution;
  readonly exportOfflineHtml?: OfflineExportContribution;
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
