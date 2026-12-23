import type { DiagramSurfacePort } from "@fastmd/diagram-port";
import {
  createBrowserHost,
  type BrowserFileLike,
  type BrowserHost,
  type DownloadCopyResult,
  type FileSystemFileHandleLike,
  type StorageLike,
} from "@fastmd/web-host";
import { mountPreviewShell } from "../src/app";
import { demoBootstrapPayload } from "../src/fixtures";
import type { ShellMountOptions, ShellState } from "../src/types";
import { attach, single, sibling, uploaded, type Directory, type Upload } from "./workspace";

export interface WebHostAppOptions {
  host?: BrowserHost;
  storage?: StorageLike | null;
  surface?: DiagramSurfacePort | null;
  prepareFirst?: ShellMountOptions["prepareFirst"];
  bindReader?: ShellMountOptions["bindReader"];
  showOpenFilePicker?: (() => Promise<FileSystemFileHandleLike[]>) | null;
  showDirectoryPicker?: (() => Promise<Directory>) | null;
  promptDirty?: ShellMountOptions["promptDirty"];
  onDownload?: (payload: { filename: string; text: string; byteSize: number }) => void;
  initialMarkdown?: string;
  initialTitle?: string;
}
export interface WebHostAppHandle {
  readonly host: BrowserHost;
  readonly root: HTMLElement;
  openFile(file: BrowserFileLike): Promise<boolean>;
  openFileHandle(handle: FileSystemFileHandleLike): Promise<boolean>;
  openFolder(files: Upload[], start?: string): Promise<boolean>;
  goBack(): Promise<boolean>;
  goForward(): Promise<boolean>;
  downloadCurrentCopy(): DownloadCopyResult;
  setSurfacePort(surface: DiagramSurfacePort | null): void;
  destroy(): void;
}
type Ref = ReturnType<typeof single>;

export function mountWebHostApp(container: HTMLElement, options: WebHostAppOptions = {}): WebHostAppHandle {
  const host = options.host ?? createBrowserHost({ storage: options.storage, onDownload: options.onDownload });
  const refs = new Map<string, Ref>();
  const abort = new AbortController();
  const { signal } = abort;
  let theme: "black" | "white" = "white";
  try {
    if ((options.storage ?? window.localStorage).getItem("fastmd.web.appdata.reader.theme") === "black")
      theme = "black";
  } catch {}
  const base = {
    ...demoBootstrapPayload.shellState,
    backgroundMode: theme,
    markdown: options.initialMarkdown ?? "",
    documentTitle: options.initialTitle ?? "Markdown",
  } satisfies ShellState;
  let active: Ref | undefined;
  const commits = new WeakMap<ShellState, () => Promise<void>>();
  const read = async (ref: Ref | undefined, token: AbortSignal): Promise<ShellState> => {
    if (!ref) throw Error("Reopen the file to grant access.");
    token.throwIfAborted();
    const { source, id } = ref;
    if (!/\.(md|markdown)$/i.test(source.name)) throw Error("Choose a .md or .markdown document.");
    if (
      "getFile" in source &&
      active &&
      refs.has(id) &&
      source.queryPermission &&
      (await source.queryPermission({ mode: "read" })) !== "granted"
    )
      throw Error("Reopen the file to restore read access.");
    token.throwIfAborted();
    let publish: (() => Promise<void>) | undefined;
    const args = {
      documentId: id,
      defer: (commit: () => Promise<void>) => {
        publish = commit;
      },
    };
    const result = "getFile" in source ? await host.openFileHandle(source, args) : await host.openFile(source, args);
    token.throwIfAborted();
    const state = {
      ...base,
      documentId: result.documentId,
      documentTitle: result.opened.displayName,
      grantRef: ref.grant?.id ?? id,
      markdown: result.text,
      fingerprint: result.fingerprint,
      writable: result.writable,
      canPromptWrite: result.canPromptWrite,
    };
    commits.set(state, async () => {
      refs.set(result.documentId, ref);
      await publish?.();
    });
    return state;
  };
  const shell = mountPreviewShell(
    container,
    { shellState: base, hostCapabilities: { ...demoBootstrapPayload.hostCapabilities, platformId: "web" } },
    {
      hostSurface: "web",
      surface: options.surface,
      bindReader: options.bindReader,
      prepareFirst: options.prepareFirst,
      endpoint: host.shell,
      promptDirty: options.promptDirty,
      exists: (id) => refs.has(id),
      onTheme: (mode) => {
        void host.shell.request("appData", { op: "put", key: "reader.theme", value: mode }).catch(() => {});
      },
      onHistory: async (id) => {
        await shell.openRoot((s) => read(refs.get(id), s));
      },
      resolveNested: async (href, id, s) => {
        const ref = refs.get(id);
        if (!ref) throw Error("Open a folder to follow local links.");
        return read(await sibling(ref, href, refs.values()), s);
      },
      restoreDocument: (id, s) => read(refs.get(id), s),
      onDocumentCommit: async (state) => {
        const committed = commits.get(state)?.();
        commits.delete(state);
        active = refs.get(state.documentId!);
        write.hidden = !state.canPromptWrite || !!state.writable;
        await committed;
        if (signal.aborted) return;
        host.release?.(new Set(shell.navigation.entries.map((e) => e.documentKey)));
        const ids = new Set(host.listDocuments());
        for (const key of refs.keys()) if (!ids.has(key)) refs.delete(key);
      },
      saveCopy: async (file, _revision, stop) => {
        if (stop.aborted) return { ok: false, code: "cancelled" };
        const safeName = file.suggestedName.replace(/[/\\]/g, "_");
        const savePicker = (
          window as Window & {
            showSaveFilePicker?: (opts?: {
              suggestedName?: string;
              types?: Array<{ description?: string; accept: Record<string, string[]> }>;
            }) => Promise<{
              name?: string;
              createWritable(): Promise<{ write(data: BlobPart): Promise<void>; close(): Promise<void> }>;
            }>;
          }
        ).showSaveFilePicker;
        if (typeof savePicker === "function") {
          try {
            const ext = file.mediaType === "application/pdf" ? ".pdf" : file.mediaType === "text/html" ? ".html" : "";
            const handle = await savePicker({
              suggestedName: safeName,
              ...(ext ? { types: [{ description: file.mediaType, accept: { [file.mediaType]: [ext] } }] } : {}),
            });
            if (stop.aborted) return { ok: false, code: "cancelled" };
            const writable = await handle.createWritable();
            await writable.write(new Uint8Array(file.bytes));
            await writable.close();
            shell.notice(`Exported ${handle.name || safeName} to selected folder.`);
            return { ok: true, value: undefined };
          } catch (err) {
            if (err instanceof DOMException && err.name === "AbortError") {
              return { ok: false, code: "cancelled" };
            }
          }
        }
        const url = URL.createObjectURL(new Blob([new Uint8Array(file.bytes)], { type: file.mediaType }));
        try {
          const a = document.createElement("a");
          a.href = url;
          a.download = safeName;
          a.click();
          shell.notice(`Downloaded ${safeName} to your browser Downloads folder.`);
          return { ok: true, value: undefined };
        } finally {
          setTimeout(() => URL.revokeObjectURL(url), 1000);
        }
      },
    },
  );
  const root = container.querySelector<HTMLElement>(".shell")!;
  root.dataset.webRole = "root";
  const more = root.querySelector<HTMLDetailsElement>("details.reader-more")!;
  const actions = more.querySelector<HTMLElement>(".reader-actions")!;
  more.hidden = false;
  const file = document.createElement("input"),
    folder = document.createElement("input");
  for (const input of [file, folder]) {
    input.type = "file";
    input.hidden = true;
    input.accept = ".md,.markdown";
    root.append(input);
  }
  file.dataset.webRole = "file-input";
  folder.setAttribute("webkitdirectory", "");
  folder.multiple = true;
  const open = (ref: Ref) => shell.openRoot((s) => read(ref, s));
  const openFolder = async (files: Upload[], start?: string) => shell.openRoot((s) => read(uploaded(files, start), s));
  file.onchange = () => {
    if (file.files?.[0]) void open(single(file.files[0]));
    file.value = "";
  };
  folder.onchange = () => {
    if (folder.files?.length) void openFolder([...folder.files]);
    folder.value = "";
  };
  function action(label: string, id: string, run: () => void | Promise<unknown>) {
    const b = document.createElement("button");
    b.type = "button";
    b.dataset.webAction = id;
    b.textContent = label;
    b.onclick = async () => {
      try {
        await run();
      } catch (e) {
        if (!signal.aborted && !(e instanceof DOMException && e.name === "AbortError"))
          shell.notice("Could not complete this action. Check file access.");
      }
    };
    actions.append(b);
    return b;
  }
  const pick =
    options.showOpenFilePicker === undefined ? window.showOpenFilePicker?.bind(window) : options.showOpenFilePicker;
  const directory =
    options.showDirectoryPicker === undefined
      ? (window as Window & { showDirectoryPicker?: () => Promise<Directory> }).showDirectoryPicker?.bind(window)
      : options.showDirectoryPicker;
  action("Open file", "open-file", async () => {
    if (!pick) return file.click();
    const [handle] = await pick();
    if (handle && !signal.aborted) await open(single(handle));
  });
  action("Open folder", "open-folder", async () => {
    if (!directory || !active || !("getFile" in active.source)) return folder.click();
    const ref = active;
    await attach(await directory(), ref);
    if (ref === active && !signal.aborted) shell.notice("Folder access granted. Select the link again.");
  });
  const write = action("Enable Write", "enable-write", async () => {
    if (shell.dirty) {
      shell.notice("Finish this draft and reopen the original before enabling write access.");
      return;
    }
    const id = shell.state.documentId;
    if (
      id &&
      (await host.requestWritePermission(id)) &&
      id === shell.state.documentId &&
      !shell.dirty &&
      !signal.aborted
    ) {
      shell.setWritable(true);
      write.hidden = true;
    } else shell.notice("Write permission was not granted.");
  });
  write.hidden = true;
  function downloadCurrentCopy() {
    return host.downloadCopy({
      documentId: shell.state.documentId ?? undefined,
      filename: shell.state.documentTitle,
      text: shell.state.markdown,
    });
  }
  action("Download Markdown copy", "download-copy", () => {
    downloadCurrentCopy();
  });
  root.addEventListener("dragover", (e) => e.preventDefault(), { signal });
  root.addEventListener(
    "drop",
    async (e) => {
      e.preventDefault();
      const files = Array.from(e.dataTransfer?.files ?? []);
      if (files.length && files.every((file) => file.webkitRelativePath)) {
        await openFolder(files);
        return;
      }
      const item = e.dataTransfer?.items[0],
        file = files[0];
      const handle = await item?.getAsFileSystemHandle?.().catch(() => null);
      if (signal.aborted) return;
      if (handle?.kind === "file" && "getFile" in handle) await open(single(handle));
      else if (file) await open(single(file));
    },
    { signal },
  );
  window.addEventListener(
    "beforeunload",
    (event) => {
      if (shell.dirty) {
        event.preventDefault();
        event.returnValue = true;
      }
    },
    { signal },
  );
  window.addEventListener("pagehide", () => shell.onMemoryPressure(), { signal });
  document.addEventListener("freeze", () => shell.onMemoryPressure(), { signal });
  void shell.connect();
  return {
    root,
    host,
    openFile: (file) => open(single(file)),
    openFileHandle: (h) => open(single(h)),
    openFolder,
    goBack: () => shell.navigate("back"),
    goForward: () => shell.navigate("forward"),
    downloadCurrentCopy,
    setSurfacePort: (s) => shell.setSurfacePort(s),
    destroy() {
      abort.abort();
      shell.destroy();
      refs.clear();
      if (!options.host) host.dispose();
      container.replaceChildren();
    },
  };
}
