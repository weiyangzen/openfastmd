import type { DocumentOpened, OpenVia } from '@fastmd/diagram-port';
import { validateWire } from '@fastmd/diagram-port';
import type { BridgeEndpoint } from '@fastmd/diagram-port/bridge';

export const WINDOWS_HOST_ID = 'windows' as const;
export const WINDOWS_EXPLORER_CLASSES = ['CabinetWClass', 'ExploreWClass'] as const;
export const WINDOWS_TRIGGER_MUTEX_NAME = 'fastmd.trigger.v1' as const;
export const WINDOWS_ASSOCIATED_EXTENSIONS = ['.md', '.markdown'] as const;

export interface WindowsSelectionItem {
  path: string;
  kind: 'file' | 'directory';
  local?: boolean;
}

export interface WindowsSelectionSnapshot {
  state?: 'known' | 'unknown';
  foreground?: 'file-manager' | 'other' | 'elevated';
  windowClass?: string;
  editingText?: boolean;
  items?: WindowsSelectionItem[];
}

export interface WindowsKeyInput {
  key: string;
  modifiers?: string[];
  repeat?: boolean;
}

export interface WindowsTriggerStatus {
  host: typeof WINDOWS_HOST_ID;
  triggerInstalled: boolean;
  otherEditionHoldsTrigger: boolean;
  elevatedForegroundBlocked: boolean;
  fallbackEntry: 'open-with';
  mutexName: typeof WINDOWS_TRIGGER_MUTEX_NAME;
  notice: string | null;
}

export interface WindowsTriggerControllerOptions {
  otherEditionHoldsTrigger?: boolean;
  endpoint?: BridgeEndpoint;
  now?: () => string;
  onPreviewRequest?: (path: string) => void;
  onClosePreview?: () => void;
}

export interface WindowsTriggerController {
  readonly fileReads: number;
  status(): WindowsTriggerStatus;
  updateSelection(snapshot: WindowsSelectionSnapshot): void;
  handleKey(input: WindowsKeyInput): 'preview' | 'close' | 'pass';
  setPreviewVisible(visible: boolean): void;
  openAssociatedFile(
    rawPath: string,
    via?: OpenVia,
  ): Promise<{ documentId: string; event: DocumentOpened } | null>;
}

const WINDOWS_DRIVE_PREFIX = /^[A-Za-z]:[\\/]/;
const WINDOWS_UNC_PREFIX = /^\\\\\?\\/;

export function normalizeWindowsLaunchPath(rawPath: string): string | null {
  const trimmed = String(rawPath ?? '').trim();
  if (!trimmed) return null;
  if (trimmed.toLowerCase().startsWith('file://')) {
    const rest = trimmed.slice('file://'.length);
    const decoded = decodeURIComponent(rest);
    if (/^\/[A-Za-z]:\//.test(decoded)) {
      return decoded.slice(1).replaceAll('/', '\\');
    }
    if (decoded.startsWith('/')) {
      return decoded;
    }
    return null;
  }
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    return null;
  }
  return trimmed.replace(WINDOWS_UNC_PREFIX, '');
}

export function isMarkdownExtension(path: string, allowed: readonly string[] = ['.md']): boolean {
  const normalized = path.trim().toLowerCase();
  return allowed.some((ext) => normalized.endsWith(ext));
}

export function redactWindowsPath(path: string): string {
  const clean = normalizeWindowsLaunchPath(path) ?? path.trim();
  const slash = clean.replaceAll('\\', '/');
  const userHome = /^[A-Za-z]:\/Users\/[^/]+\/(.+)$/i.exec(slash);
  if (userHome?.[1]) {
    return `~/${userHome[1]}`;
  }
  if (WINDOWS_DRIVE_PREFIX.test(clean)) {
    const parts = slash.split('/').filter(Boolean);
    return parts.slice(1).join('/') || 'document.md';
  }
  const stripped = slash.replace(/^\/+/, '');
  return stripped || 'document.md';
}

export function displayNameFromPath(path: string): string {
  const clean = path.replaceAll('\\', '/').split('/').filter(Boolean).pop();
  return clean && clean.length > 0 ? clean : 'document.md';
}

export function createWindowsTriggerController(
  options: WindowsTriggerControllerOptions = {},
): WindowsTriggerController {
  const otherEditionHoldsTrigger = Boolean(options.otherEditionHoldsTrigger);
  const triggerInstalled = !otherEditionHoldsTrigger;
  const nowIso = options.now ?? (() => new Date().toISOString());

  let selectionKnown = false;
  let foregroundIsExplorer = false;
  let elevatedBlocked = false;
  let editingText = false;
  let singleMarkdownPath: string | null = null;
  let previewVisible = false;
  const fileReads = 0;

  const isExplorerSnapshot = (snap: WindowsSelectionSnapshot): boolean => {
    if (snap.foreground !== 'file-manager') return false;
    if (!snap.windowClass) return true;
    return WINDOWS_EXPLORER_CLASSES.some(
      (cls) => cls.toLowerCase() === snap.windowClass!.toLowerCase(),
    );
  };

  return {
    get fileReads(): number {
      return fileReads;
    },
    status(): WindowsTriggerStatus {
      return {
        host: WINDOWS_HOST_ID,
        triggerInstalled,
        otherEditionHoldsTrigger,
        elevatedForegroundBlocked: elevatedBlocked,
        fallbackEntry: 'open-with',
        mutexName: WINDOWS_TRIGGER_MUTEX_NAME,
        notice: otherEditionHoldsTrigger
          ? 'Another FastMD edition already holds the Explorer Space trigger; using Open With fallback.'
          : null,
      };
    },
    updateSelection(snapshot: WindowsSelectionSnapshot): void {
      if (snapshot.state === 'unknown') {
        selectionKnown = false;
        foregroundIsExplorer = false;
        elevatedBlocked = false;
        editingText = false;
        singleMarkdownPath = null;
        return;
      }
      selectionKnown = true;
      elevatedBlocked = snapshot.foreground === 'elevated';
      foregroundIsExplorer = !elevatedBlocked && isExplorerSnapshot(snapshot);
      editingText = Boolean(snapshot.editingText);
      const items = snapshot.items ?? [];
      if (items.length === 1 && items[0].kind === 'file' && items[0].local !== false) {
        const candidate = normalizeWindowsLaunchPath(items[0].path);
        singleMarkdownPath =
          candidate && isMarkdownExtension(candidate, ['.md']) ? candidate : null;
      } else {
        singleMarkdownPath = null;
      }
    },
    handleKey(input: WindowsKeyInput): 'preview' | 'close' | 'pass' {
      const key = String(input.key ?? '').trim().toLowerCase();
      const modifiers = input.modifiers ?? [];
      if (input.repeat || modifiers.length > 0) {
        return 'pass';
      }
      if (!triggerInstalled) {
        return 'pass';
      }
      if (key === 'escape' || key === 'esc') {
        if (!previewVisible) return 'pass';
        previewVisible = false;
        options.onClosePreview?.();
        return 'close';
      }
      if (key !== 'space') {
        return 'pass';
      }
      if (
        !selectionKnown ||
        !foregroundIsExplorer ||
        elevatedBlocked ||
        editingText ||
        !singleMarkdownPath
      ) {
        return 'pass';
      }
      if (previewVisible) {
        previewVisible = false;
        options.onClosePreview?.();
        return 'close';
      }
      previewVisible = true;
      options.onPreviewRequest?.(singleMarkdownPath);
      return 'preview';
    },
    setPreviewVisible(visible: boolean): void {
      previewVisible = Boolean(visible);
    },
    async openAssociatedFile(
      rawPath: string,
      via: OpenVia = 'open-with',
    ): Promise<{ documentId: string; event: DocumentOpened } | null> {
      const normalized = normalizeWindowsLaunchPath(rawPath);
      if (!normalized || !isMarkdownExtension(normalized, WINDOWS_ASSOCIATED_EXTENSIONS)) {
        return null;
      }
      const documentId = redactWindowsPath(normalized);
      const event: DocumentOpened = {
        documentId,
        displayName: displayNameFromPath(normalized),
        redactedPath: documentId,
        openedAt: nowIso(),
        via,
      };
      const valid = validateWire('documentOpened', event);
      if (!valid.ok) {
        throw new Error(`Invalid documentOpened payload: ${valid.errors.join('; ')}`);
      }
      if (options.endpoint) {
        await options.endpoint.emit('documentOpened', event);
      }
      return { documentId, event };
    },
  };
}
