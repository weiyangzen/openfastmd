import type {
  DiagramFenceLang,
  DiagramSourcePatch,
  DiagramSurfacePort,
  Fingerprint,
  Polarity,
  SaveStatus,
  ReaderHost,
  ShellSession,
} from "@fastmd/diagram-port";
import type { BridgeEndpoint } from "@fastmd/diagram-port/bridge";
import type { HostClient } from "@fastmd/ui-host";

export type BackgroundMode = "white" | "black";
export type PlatformId = "macos" | "windows" | "ubuntu" | "web" | "android" | "ios" | "shell";
export type RuntimeMode = "desktop" | "fallback";
export type CloseReason = "escape" | "focus-lost" | "outside-click" | "app-switch" | string;

export interface ShellState {
  sessionId?: string;
  seq?: number;
  revision?: number;
  documentId?: string | null;
  writable?: boolean;
  grantRef?: string;
  contentDigest?: string;
  canPromptWrite?: boolean;
  documentTitle: string;
  markdown: string;
  fingerprint?: Fingerprint | null;
  contentBaseUrl?: string | null;
  sourceDocumentPath?: string | null;
  widthTiers: number[];
  selectedWidthTierIndex: number;
  backgroundMode: BackgroundMode;
  pinned?: boolean;
}

export interface HostCapabilities {
  platformId: PlatformId;
  runtimeMode: RuntimeMode;
  previewWindowPositioning: boolean;
  globalShortcutRegistered: boolean;
  closeOnBlurEnabled: boolean;
  canPersistPreviewEdits: boolean;
  windowDragSupported?: boolean;
}

export interface BootstrapPayload extends Partial<ShellSession> {
  shellState: ShellState;
  hostCapabilities: HostCapabilities;
}

export interface CloseRequest {
  reason: CloseReason;
}

export interface DiagramSlotDescriptor {
  index: number;
  lang: DiagramFenceLang;
  source: string;
  startLine: number;
  endLine: number;
}

export interface ShellMountOptions {
  endpoint?: BridgeEndpoint | null;
  client?: HostClient | null;
  surface?: DiagramSurfacePort | null;
  exists?: (documentId: string) => boolean | Promise<boolean>;
  onCloseRequested?: (reason: CloseReason) => void;
  hostSurface?: "desktop" | "mobile" | "web";
  prepareFirst?: (surface: DiagramSurfacePort, fence: DiagramSlotDescriptor, signal: AbortSignal) => void;
  bindReader?: (surface: DiagramSurfacePort, host: ReaderHost) => () => void;
  onDocumentCommit?: (state: ShellState) => void | Promise<void>;
  onHistory?: (id: string) => Promise<void>;
  onTheme?: (theme: BackgroundMode) => void;
  resolveNested?: (href: string, sourceId: string, signal: AbortSignal) => Promise<ShellState>;
  restoreDocument?: (documentId: string, signal: AbortSignal) => Promise<ShellState>;
  promptDirty?: () => Promise<"save" | "discard" | "cancel">;
  saveCopy?: ReaderHost["saveCopy"];
  readLocalAsset?: ReaderHost["readLocalAsset"];
  onPinChange?: (pinned: boolean) => void;
}

export interface SaveOutcome {
  status: SaveStatus | "local";
  markdown: string;
  fingerprint?: Fingerprint | null;
  message?: string;
}

export type SurfacePolarity = Polarity;
export type SurfacePatch = DiagramSourcePatch;
