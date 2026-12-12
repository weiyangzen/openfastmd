import type {
  DiagramFenceLang,
  DiagramSourcePatch,
  DiagramSurfacePort,
  Fingerprint,
  Polarity,
  SaveStatus,
} from "@fastmd/diagram-port";
import type { BridgeEndpoint } from "@fastmd/diagram-port/bridge";
import type { HostClient } from "@fastmd/ui-host";

export type BackgroundMode = "white" | "black";
export type PlatformId = "macos" | "windows" | "ubuntu" | "web" | "shell";
export type RuntimeMode = "desktop" | "fallback";
export type CloseReason = "escape" | "focus-lost" | "outside-click" | "app-switch" | string;

export interface ShellState {
  documentId?: string | null;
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

export interface BootstrapPayload {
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
