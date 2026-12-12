import type { DiagramSurfacePort, Fingerprint, RecentLedgerEntry } from "@fastmd/diagram-port";
import { createBrowserHost } from "@fastmd/web-host";
import type {
  BrowserFileLike,
  BrowserHost,
  DownloadCopyResult,
  FileSystemFileHandleLike,
  StorageLike,
} from "@fastmd/web-host";
import { PreviewShellApp, mountPreviewShell } from "../src/app.ts";
import { WIDTH_TIERS } from "../src/constants.ts";
import { demoBootstrapPayload } from "../src/fixtures.ts";
import type { BackgroundMode, BootstrapPayload } from "../src/types.ts";

export interface WebHostAppOptions {
  host?: BrowserHost;
  storage?: StorageLike | null;
  surface?: DiagramSurfacePort | null;
  showOpenFilePicker?: (() => Promise<FileSystemFileHandleLike[]>) | null;
  onDownload?: (payload: { filename: string; text: string; byteSize: number }) => void;
  initialMarkdown?: string;
  initialTitle?: string;
}

export interface WebHostAppHandle {
  readonly host: BrowserHost;
  readonly root: HTMLElement;
  openFile(file: BrowserFileLike): Promise<boolean>;
  openFileHandle(handle: FileSystemFileHandleLike): Promise<boolean>;
  downloadCurrentCopy(): DownloadCopyResult;
  setSurfacePort(surface: DiagramSurfacePort | null): void;
  destroy(): void;
}

interface ShellAppWithState {
  shellState?: {
    markdown?: string;
    fingerprint?: Fingerprint | null;
    selectedWidthTierIndex?: number;
    backgroundMode?: BackgroundMode;
  };
}

function isSupportedMarkdownName(name: string): boolean {
  const lower = String(name ?? "").trim().toLowerCase();
  return lower.endsWith(".md") || lower.endsWith(".markdown");
}

function readInitialThemeFromStorage(storage?: StorageLike | null): BackgroundMode {
  try {
    const store = storage ?? (typeof window !== "undefined" ? window.localStorage : undefined);
    const val = store?.getItem("fastmd.web.appdata.reader.theme");
    return val === "black" ? "black" : "white";
  } catch {
    return "white";
  }
}

export function mountWebHostApp(
  container: HTMLElement,
  options: WebHostAppOptions = {},
): WebHostAppHandle {
  const ownsHost = !options.host;
  const host =
    options.host ??
    createBrowserHost({
      storage: options.storage,
      onDownload: options.onDownload,
    });

  let currentSurface: DiagramSurfacePort | null =
    options.surface ??
    (typeof window !== "undefined" ? window.__FASTMD_DIAGRAM_SURFACE__ ?? null : null);

  let shellApp: PreviewShellApp | null = null;
  let activeDocumentId: string | null = null;
  let activeDisplayName = options.initialTitle ?? demoBootstrapPayload.shellState.documentTitle;
  let activeRedactedPath: string | null = null;
  let activeFingerprint: Fingerprint | null = null;
  let activeDiskText = options.initialMarkdown ?? demoBootstrapPayload.shellState.markdown;
  let activeWritable = false;
  let activeCanPromptWrite = false;
  let currentBackgroundMode: BackgroundMode = readInitialThemeFromStorage(options.storage);
  let currentWidthTierIndex = 0;
  let recentEntries: RecentLedgerEntry[] = [];
  let recentExpanded = false;
  let destroyed = false;
  let dragDepth = 0;

  container.innerHTML = `
    <div class="web-host-root" data-web-role="root">
      <header class="web-host-bar" data-web-role="bar">
        <div class="web-host-meta">
          <span class="web-host-brand">FastMD Web</span>
          <span class="web-access-pill" data-web-role="access-pill">In-memory</span>
          <span class="web-file-name" data-web-role="file-name"></span>
        </div>
        <div class="web-host-controls">
          <input type="file" accept=".md,.markdown,text/markdown" hidden data-web-role="file-input" />
          <button type="button" class="web-host-btn primary" data-web-action="open-file">Open Markdown</button>
          <button type="button" class="web-host-btn" data-web-action="enable-write" hidden>Enable Write</button>
          <button type="button" class="web-host-btn primary" data-web-action="save-file" hidden>Save</button>
          <button type="button" class="web-host-btn" data-web-action="download-copy">Download Copy</button>
          <button type="button" class="web-host-btn" data-web-action="toggle-recent" aria-expanded="false">Recent (0)</button>
        </div>
      </header>
      <section class="web-recent-panel" data-web-role="recent-panel" hidden>
        <div class="web-recent-header">
          <span>Session documents (stay in memory unless write handle persists)</span>
        </div>
        <ul class="web-recent-list" data-web-role="recent-list"></ul>
      </section>
      <div class="web-notice" data-web-role="notice" hidden></div>
      <div class="web-drop-banner" data-web-role="drop-banner" hidden>Drop a .md or .markdown file to open locally offline</div>
      <div class="web-shell-mount" data-web-role="shell-mount"></div>
    </div>
  `;

  const rootEl = container.querySelector<HTMLElement>('[data-web-role="root"]')!;
  const accessPillEl = container.querySelector<HTMLElement>('[data-web-role="access-pill"]')!;
  const fileNameEl = container.querySelector<HTMLElement>('[data-web-role="file-name"]')!;
  const fileInputEl = container.querySelector<HTMLInputElement>('[data-web-role="file-input"]')!;
  const openBtnEl = container.querySelector<HTMLButtonElement>('[data-web-action="open-file"]')!;
  const enableWriteBtnEl = container.querySelector<HTMLButtonElement>('[data-web-action="enable-write"]')!;
  const saveBtnEl = container.querySelector<HTMLButtonElement>('[data-web-action="save-file"]')!;
  const downloadBtnEl = container.querySelector<HTMLButtonElement>('[data-web-action="download-copy"]')!;
  const recentToggleBtnEl = container.querySelector<HTMLButtonElement>('[data-web-action="toggle-recent"]')!;
  const recentPanelEl = container.querySelector<HTMLElement>('[data-web-role="recent-panel"]')!;
  const recentListEl = container.querySelector<HTMLElement>('[data-web-role="recent-list"]')!;
  const noticeEl = container.querySelector<HTMLElement>('[data-web-role="notice"]')!;
  const dropBannerEl = container.querySelector<HTMLElement>('[data-web-role="drop-banner"]')!;
  const shellMountEl = container.querySelector<HTMLElement>('[data-web-role="shell-mount"]')!;

  const showNotice = (message: string | null): void => {
    if (!message) {
      noticeEl.hidden = true;
      noticeEl.textContent = "";
      return;
    }
    noticeEl.hidden = false;
    noticeEl.textContent = message;
  };

  const syncBarControls = (): void => {
    if (!activeDocumentId) {
      accessPillEl.textContent = "In-memory";
      fileNameEl.textContent = "Drop .md or click Open Markdown";
      enableWriteBtnEl.hidden = true;
      saveBtnEl.hidden = true;
      return;
    }

    fileNameEl.textContent = activeDisplayName;
    if (activeWritable) {
      accessPillEl.textContent = "Writable";
      enableWriteBtnEl.hidden = true;
      saveBtnEl.hidden = false;
    } else if (activeCanPromptWrite) {
      accessPillEl.textContent = "Read-only (permission needed)";
      enableWriteBtnEl.hidden = false;
      saveBtnEl.hidden = true;
    } else {
      accessPillEl.textContent = "Read-only";
      enableWriteBtnEl.hidden = true;
      saveBtnEl.hidden = true;
    }
  };

  const renderRecentList = (): void => {
    recentToggleBtnEl.textContent = `Recent (${recentEntries.length})`;
    recentToggleBtnEl.setAttribute("aria-expanded", String(recentExpanded));
    recentPanelEl.hidden = !recentExpanded;
    recentListEl.replaceChildren();

    if (recentEntries.length === 0) {
      const empty = document.createElement("li");
      empty.className = "web-recent-empty";
      empty.textContent = "No files opened in this session yet.";
      recentListEl.appendChild(empty);
      return;
    }

    for (const entry of recentEntries) {
      const item = document.createElement("li");
      item.className = "web-recent-item";

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "web-recent-open";
      btn.dataset.webRecentId = entry.entryId;
      btn.textContent = entry.missing
        ? `${entry.displayName} (missing)`
        : entry.displayName;
      btn.addEventListener("click", () => {
        void openDocumentFromHost(entry.entryId);
      });

      item.appendChild(btn);
      recentListEl.appendChild(item);
    }
  };

  const readCurrentShellMarkdown = (): string => {
    const state = (shellApp as unknown as ShellAppWithState | null)?.shellState;
    if (typeof state?.markdown === "string") {
      return state.markdown;
    }
    return activeDiskText;
  };

  const captureShellPreferences = (): void => {
    const state = (shellApp as unknown as ShellAppWithState | null)?.shellState;
    if (typeof state?.selectedWidthTierIndex === "number") {
      currentWidthTierIndex = state.selectedWidthTierIndex;
    }
    if (state?.backgroundMode === "black" || state?.backgroundMode === "white") {
      currentBackgroundMode = state.backgroundMode;
    } else if (document.body.dataset.backgroundMode === "black") {
      currentBackgroundMode = "black";
    }
  };

  const remountShell = (markdown: string): void => {
    captureShellPreferences();
    shellApp?.destroy();
    shellMountEl.replaceChildren();

    const payload: BootstrapPayload = {
      shellState: {
        documentId: activeDocumentId,
        documentTitle: activeDisplayName,
        markdown,
        fingerprint: activeFingerprint,
        contentBaseUrl: null,
        sourceDocumentPath: activeRedactedPath,
        widthTiers: WIDTH_TIERS,
        selectedWidthTierIndex: currentWidthTierIndex,
        backgroundMode: currentBackgroundMode,
        pinned: false,
      },
      hostCapabilities: {
        platformId: "web",
        runtimeMode: "desktop",
        previewWindowPositioning: false,
        globalShortcutRegistered: false,
        closeOnBlurEnabled: false,
        canPersistPreviewEdits: activeWritable,
        windowDragSupported: false,
      },
    };

    shellApp = mountPreviewShell(shellMountEl, payload, {
      endpoint: host.shell,
      surface: currentSurface,
    });
  };

  const refreshRecentLedger = async (): Promise<void> => {
    recentEntries = (await host.shell.request("recentLedger", {})).entries;
    if (!destroyed) {
      renderRecentList();
    }
  };

  const openDocumentFromHost = async (
    documentId: string,
    overrideMarkdown?: string,
  ): Promise<void> => {
    try {
      const loaded = await host.shell.request("loadDocument", { documentId });
      const cap = await host.canSave(documentId);
      const info = await host.getDocumentInfo(documentId);
      if (destroyed) return;

      activeDocumentId = loaded.documentId ?? documentId;
      activeDisplayName = info?.displayName ?? documentId;
      activeRedactedPath = info?.redactedPath ?? documentId;
      activeFingerprint = loaded.fingerprint;
      activeDiskText = loaded.text;
      activeWritable = cap.writable;
      activeCanPromptWrite = cap.canRequestWrite;

      syncBarControls();
      remountShell(overrideMarkdown ?? loaded.text);
      await refreshRecentLedger();
    } catch (error) {
      showNotice(
        error instanceof Error ? error.message : "Unable to load selected document.",
      );
      await refreshRecentLedger();
    }
  };

  const openFileHandle = async (handle: FileSystemFileHandleLike): Promise<boolean> => {
    if (!isSupportedMarkdownName(handle.name)) {
      showNotice("FastMD Web only previews .md or .markdown files.");
      return false;
    }
    showNotice(null);
    try {
      await host.openFileHandle(handle, { via: "picker" });
      return true;
    } catch (error) {
      showNotice(error instanceof Error ? error.message : "Unable to open file handle.");
      return false;
    }
  };

  const openFile = async (file: BrowserFileLike): Promise<boolean> => {
    if (!isSupportedMarkdownName(file.name)) {
      showNotice("FastMD Web only previews .md or .markdown files.");
      return false;
    }
    showNotice(null);
    try {
      await host.openFile(file, { via: "picker" });
      return true;
    } catch (error) {
      showNotice(error instanceof Error ? error.message : "Unable to open Markdown file.");
      return false;
    }
  };

  const handleOpenClick = async (): Promise<void> => {
    const picker =
      options.showOpenFilePicker === undefined
        ? typeof window !== "undefined" && typeof window.showOpenFilePicker === "function"
          ? () =>
              window.showOpenFilePicker!({
                multiple: false,
                types: [
                  {
                    description: "Markdown files",
                    accept: { "text/markdown": [".md", ".markdown"] },
                  },
                ],
              })
          : null
        : options.showOpenFilePicker;

    if (picker) {
      try {
        const handles = await picker();
        if (handles.length > 0) {
          await openFileHandle(handles[0]);
        }
        return;
      } catch (error) {
        if (error && typeof error === "object" && (error as { name?: string }).name === "AbortError") {
          return;
        }
      }
    }

    fileInputEl.click();
  };

  const handleEnableWrite = async (): Promise<void> => {
    if (!activeDocumentId) return;
    const draft = readCurrentShellMarkdown();
    const granted = await host.requestWritePermission(activeDocumentId);
    const cap = await host.canSave(activeDocumentId);
    activeWritable = cap.writable;
    activeCanPromptWrite = cap.canRequestWrite;
    syncBarControls();
    if (granted && cap.writable) {
      remountShell(draft);
      showNotice("Write permission granted. Click Save or edit blocks inline.");
    } else {
      showNotice("Write permission was not granted; download a copy to keep changes.");
    }
  };

  const handleSave = async (): Promise<void> => {
    if (!activeDocumentId) return;
    const state = (shellApp as unknown as ShellAppWithState | null)?.shellState;
    const currentMarkdown = readCurrentShellMarkdown();
    const info = await host.getDocumentInfo(activeDocumentId);
    const expectedFingerprint = state?.fingerprint ?? activeFingerprint ?? info?.fingerprint;
    if (!expectedFingerprint) {
      showNotice("No file fingerprint available; download a copy instead.");
      return;
    }

    const latestLoaded = await host.shell.request("loadDocument", { documentId: activeDocumentId }).catch(() => null);
    const baseText = latestLoaded?.text ?? activeDiskText;
    const baseLines = baseText.split("\n");
    const result = await host.shell.request("saveDocument", {
      documentId: activeDocumentId,
      expectedFingerprint,
      edit: {
        startLine: 1,
        endLine: baseLines.length + 1,
        lines: currentMarkdown.split("\n"),
      },
    });

    if (result.status === "saved" && result.fingerprint) {
      activeFingerprint = result.fingerprint;
      activeDiskText = currentMarkdown;
      if (state) {
        state.fingerprint = result.fingerprint;
        state.markdown = currentMarkdown;
      }
      showNotice(`Saved ${activeDisplayName}.`);
      return;
    }

    if (result.status === "conflict") {
      showNotice(result.message ?? "The file changed on disk; download a copy instead.");
      return;
    }

    const cap = await host.canSave(activeDocumentId);
    activeWritable = cap.writable;
    activeCanPromptWrite = cap.canRequestWrite;
    syncBarControls();
    showNotice(result.message ?? "File is read-only; download a copy instead.");
  };

  const downloadCurrentCopy = (): DownloadCopyResult => {
    const markdown = readCurrentShellMarkdown();
    const result = host.downloadCopy({
      documentId: activeDocumentId ?? undefined,
      filename: activeDisplayName,
      text: markdown,
    });
    showNotice(`Downloaded copy: ${result.filename}`);
    return result;
  };

  const offOpened = host.shell.on("documentOpened", (opened) => {
    void openDocumentFromHost(opened.documentId);
  });

  const onFileInputChange = (): void => {
    const file = fileInputEl.files?.[0];
    fileInputEl.value = "";
    if (file) {
      void openFile(file);
    }
  };

  const setDropActive = (active: boolean): void => {
    rootEl.classList.toggle("is-drop-active", active);
    dropBannerEl.hidden = !active;
  };

  const onDragEnter = (event: DragEvent): void => {
    event.preventDefault();
    dragDepth += 1;
    setDropActive(true);
  };

  const onDragOver = (event: DragEvent): void => {
    event.preventDefault();
  };

  const onDragLeave = (event: DragEvent): void => {
    event.preventDefault();
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      setDropActive(false);
    }
  };

  const onDrop = (event: DragEvent): void => {
    event.preventDefault();
    dragDepth = 0;
    setDropActive(false);
    void handleDroppedTransfer(event.dataTransfer);
  };

  const handleDroppedTransfer = async (transfer: DataTransfer | null): Promise<void> => {
    if (!transfer) return;
    const firstItem = transfer.items?.[0];
    if (firstItem && typeof firstItem.getAsFileSystemHandle === "function") {
      try {
        const handle = await firstItem.getAsFileSystemHandle();
        if (handle && handle.kind === "file") {
          await openFileHandle(handle as FileSystemFileHandleLike);
          return;
        }
      } catch {
        // Fall back to DataTransfer.files when handle retrieval fails.
      }
    }
    const file = transfer.files?.[0];
    if (file) {
      await openFile(file);
    }
  };

  const onOpenClick = () => void handleOpenClick();
  const onEnableWriteClick = () => void handleEnableWrite();
  const onSaveClick = () => void handleSave();
  const onDownloadClick = () => void downloadCurrentCopy();
  const onToggleRecentClick = () => {
    recentExpanded = !recentExpanded;
    renderRecentList();
  };

  fileInputEl.addEventListener("change", onFileInputChange);
  openBtnEl.addEventListener("click", onOpenClick);
  enableWriteBtnEl.addEventListener("click", onEnableWriteClick);
  saveBtnEl.addEventListener("click", onSaveClick);
  downloadBtnEl.addEventListener("click", onDownloadClick);
  recentToggleBtnEl.addEventListener("click", onToggleRecentClick);
  rootEl.addEventListener("dragenter", onDragEnter);
  rootEl.addEventListener("dragover", onDragOver);
  rootEl.addEventListener("dragleave", onDragLeave);
  rootEl.addEventListener("drop", onDrop);

  let themeObserver: MutationObserver | null = null;
  if (typeof MutationObserver !== "undefined") {
    themeObserver = new MutationObserver(() => {
      const mode = document.body.dataset.backgroundMode === "black" ? "black" : "white";
      if (mode !== currentBackgroundMode) {
        currentBackgroundMode = mode;
        void host.shell.request("appData", { op: "put", key: "reader.theme", value: mode });
      }
    });
    themeObserver.observe(document.body, {
      attributes: true,
      attributeFilter: ["data-background-mode"],
    });
  }

  syncBarControls();
  renderRecentList();
  remountShell(activeDiskText);

  void host.shell.request("appData", { op: "get", key: "reader.theme" }).then((res) => {
    if (destroyed) return;
    if ((res.value === "black" || res.value === "white") && res.value !== currentBackgroundMode) {
      currentBackgroundMode = res.value;
      remountShell(readCurrentShellMarkdown());
    }
  });

  return {
    host,
    root: rootEl,
    openFile,
    openFileHandle,
    downloadCurrentCopy,
    setSurfacePort(surface: DiagramSurfacePort | null): void {
      currentSurface = surface;
      shellApp?.setSurfacePort(surface);
    },
    destroy(): void {
      if (destroyed) return;
      destroyed = true;
      offOpened();
      themeObserver?.disconnect();
      fileInputEl.removeEventListener("change", onFileInputChange);
      openBtnEl.removeEventListener("click", onOpenClick);
      enableWriteBtnEl.removeEventListener("click", onEnableWriteClick);
      saveBtnEl.removeEventListener("click", onSaveClick);
      downloadBtnEl.removeEventListener("click", onDownloadClick);
      recentToggleBtnEl.removeEventListener("click", onToggleRecentClick);
      rootEl.removeEventListener("dragenter", onDragEnter);
      rootEl.removeEventListener("dragover", onDragOver);
      rootEl.removeEventListener("dragleave", onDragLeave);
      rootEl.removeEventListener("drop", onDrop);
      shellApp?.destroy();
      shellApp = null;
      if (ownsHost) {
        host.dispose();
      }
    },
  };
}
