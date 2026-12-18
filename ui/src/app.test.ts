import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  Appearance,
  DiagramFenceInput,
  DiagramSourcePatch,
  DiagramSurfaceElement,
  DiagramSurfacePort,
  DualViewMode,
  Polarity,
  ReaderHost,
} from "@fastmd/diagram-port";
import { createMemoryHost } from "@fastmd/diagram-port/bridge";
import { checkCsp, checkShellHtmlCsp, OFFLINE_CSP, renderCspMetaTag } from "@fastmd/diagram-port/shell";
import { normalizeWheelScrollDelta, PreviewShellApp, resolvePagedScrollTargets } from "./app";
import { DiagramSlotManager } from "./diagram_host";
import * as reader from "@fastmd/ui-host/reader";
import { demoBootstrapPayload } from "./fixtures";
import type { CloseReason } from "./types";

interface StubSurfaceRecorder {
  surface: DiagramSurfacePort;
  inlineMounts: Array<{ index: number; lang: string; source: string; el: DiagramSurfaceElement }>;
  expandedMounts: Array<{ index: number; lang: string; source: string; el: DiagramSurfaceElement }>;
  polarities: Polarity[];
  dualViewModes: DualViewMode[];
  inlineDisposes: number;
  expandedDisposes: number;
  emitPatchOnLast(patch: DiagramSourcePatch): void;
}

function createStubSurface(
  options: {
    interactive?: boolean;
    presets?: boolean;
  } = {},
): StubSurfaceRecorder {
  const inlineMounts: StubSurfaceRecorder["inlineMounts"] = [];
  const expandedMounts: StubSurfaceRecorder["expandedMounts"] = [];
  const polarities: Polarity[] = [];
  const dualViewModes: DualViewMode[] = [];
  let inlineDisposes = 0;
  let expandedDisposes = 0;
  let lastOnPatch: ((patch: DiagramSourcePatch) => void) | undefined;

  const surface: DiagramSurfacePort = {
    edition: options.interactive ? "closed" : "open",
    colorMode: options.interactive ? "polychrome" : "monochrome-bw",
    supportsInteractiveCanvas: Boolean(options.interactive),
    supportsStylePresets: Boolean(options.presets),
    async mountInline(el: DiagramSurfaceElement, input: DiagramFenceInput) {
      inlineMounts.push({ ...input.fence, el });
      lastOnPatch = input.onPatch;
      el.innerHTML = `<div class="stub-diagram" data-stub-index="${input.fence.index}" data-polarity="${input.polarity ?? "light"}">${input.fence.lang}</div>`;
      return {
        diagnostics: [],
        dispose() {
          inlineDisposes += 1;
        },
      };
    },
    async mountExpandedCanvas(el: DiagramSurfaceElement, input: DiagramFenceInput) {
      expandedMounts.push({ ...input.fence, el });
      lastOnPatch = input.onPatch;
      el.innerHTML = `<div class="stub-expanded-diagram" data-stub-index="${input.fence.index}">${input.fence.lang}</div>`;
      return {
        diagnostics: [],
        dispatch() {},
        selectCell() {
          return [];
        },
        dispose() {
          expandedDisposes += 1;
        },
      };
    },
    setPolarity(polarity: Polarity) {
      polarities.push(polarity);
    },
    setDualViewMode(mode: DualViewMode) {
      dualViewModes.push(mode);
    },
    applyExternalSourceUpdate() {},
    setReadOnly() {},
    dispose() {},
  };

  return {
    surface,
    inlineMounts,
    expandedMounts,
    polarities,
    dualViewModes,
    get inlineDisposes() {
      return inlineDisposes;
    },
    get expandedDisposes() {
      return expandedDisposes;
    },
    emitPatchOnLast(patch: DiagramSourcePatch) {
      lastOnPatch?.(patch);
    },
  };
}

let app: PreviewShellApp | null = null;
const OriginalIntersectionObserver = globalThis.IntersectionObserver;

function createApp(
  payload = demoBootstrapPayload,
  options: ConstructorParameters<typeof PreviewShellApp>[2] = {},
): PreviewShellApp {
  document.body.innerHTML = '<div id="app"></div>';
  const container = document.getElementById("app");
  if (!container) {
    throw new Error("missing test mount");
  }
  app = new PreviewShellApp(container, payload, options);
  return app;
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("FastMD single preview shell", () => {
  afterEach(() => {
    app?.destroy();
    app = null;
    globalThis.IntersectionObserver = OriginalIntersectionObserver;
    document.body.innerHTML = "";
  });

  it("embeds preview chrome, width tiers, Tab polarity toggle, KaTeX, hljs, and zero CDN references", async () => {
    const md = ["# Title", "", "Some `inline` code and $x^2$ math.", "", "```swift", 'print("hi")', "```"].join("\n");

    createApp({
      ...demoBootstrapPayload,
      shellState: {
        ...demoBootstrapPayload.shellState,
        documentTitle: "Test",
        markdown: md,
      },
    });
    await flush();

    expect(document.querySelectorAll("[data-role=doc-title]")).toHaveLength(1);
    const widthLabel = document.querySelector("#width-label");
    expect(widthLabel?.textContent).toBe("1/4");
    const themeBtn = document.querySelector<HTMLButtonElement>('[data-action="theme-toggle"]');
    expect(themeBtn?.querySelector("svg.chrome-icon")).not.toBeNull();
    expect(themeBtn?.textContent?.trim()).toBe("");
    expect(themeBtn?.getAttribute("aria-label")).toContain("Theme");
    expect(document.body.textContent).not.toContain("PgUp/PgDn");
    expect(document.body.textContent).not.toContain("(⇧+) Space");
    expect(document.querySelector('[src*="cdn.jsdelivr.net"], [href*="cdn.jsdelivr.net"]')).toBeNull();
    await vi.waitFor(() => expect(document.querySelector(".katex")).not.toBeNull());
    expect(document.querySelector("pre code.language-swift, pre code .hljs-string")).not.toBeNull();

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await flush();
    expect(widthLabel?.textContent).toBe("2/4");
    expect((document.querySelector(".shell") as HTMLElement)?.dataset.widthTierPx).toBe("960");

    document.querySelector<HTMLButtonElement>('[data-action="width-next"]')?.click();
    await flush();
    expect(widthLabel?.textContent).toBe("3/4");
    expect((document.querySelector(".shell") as HTMLElement)?.dataset.widthTierPx).toBe("1440");

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    await flush();
    expect(widthLabel?.textContent).toBe("2/4");
    expect((document.querySelector(".shell") as HTMLElement)?.dataset.widthTierPx).toBe("960");

    document.querySelector<HTMLButtonElement>('[data-action="width-prev"]')?.click();
    await flush();
    expect(widthLabel?.textContent).toBe("1/4");
    expect((document.querySelector(".shell") as HTMLElement)?.dataset.widthTierPx).toBe("560");

    document.querySelector<HTMLButtonElement>('[data-action="theme-toggle"]')?.click();
    await flush();
    expect(document.body.dataset.backgroundMode).toBe("black");
  });

  it("disables raw HTML and enforces strict offline CSP without eval or remote sources", async () => {
    createApp({
      ...demoBootstrapPayload,
      shellState: {
        ...demoBootstrapPayload.shellState,
        markdown: '<img src=x onerror="alert(1)"><iframe src="https://example.com"></iframe><script>alert(1)</script>',
      },
    });
    await flush();

    const renderRoot = document.querySelector('[data-role="render-root"]') as HTMLElement;
    expect(renderRoot.querySelector("img, iframe, script")).toBeNull();
    expect(renderRoot.textContent).toContain("<img src=x onerror=");
    expect(renderRoot.innerHTML).toContain("&lt;script&gt;");

    expect(checkCsp(OFFLINE_CSP)).toEqual({ ok: true, violations: [] });
    const shellDoc = `<!doctype html><html><head>${renderCspMetaTag()}</head><body><div id="app"></div></body></html>`;
    expect(checkShellHtmlCsp(shellDoc)).toEqual({ ok: true, violations: [] });
  });

  it("mounts both mermaid and mallard slots lazily via IntersectionObserver and syncs Tab polarity", async () => {
    const callbacks: Array<(entries: IntersectionObserverEntry[]) => void> = [];
    const observed: Element[] = [];
    globalThis.IntersectionObserver = class FakeIntersectionObserver {
      constructor(cb: (entries: IntersectionObserverEntry[]) => void) {
        callbacks.push(cb);
      }
      observe(el: Element) {
        observed.push(el);
      }
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
      root = null;
      rootMargin = "";
      thresholds = [];
    } as unknown as typeof IntersectionObserver;

    const recorder = createStubSurface({ interactive: true, presets: true });
    const md = [
      "# Diagrams",
      "",
      "```mermaid",
      "flowchart LR",
      "  a --> b",
      "```",
      "",
      "```mallard",
      "tree TD",
      '  root "Root"',
      "```",
    ].join("\n");

    createApp(
      {
        ...demoBootstrapPayload,
        shellState: {
          ...demoBootstrapPayload.shellState,
          markdown: md,
        },
      },
      { surface: recorder.surface },
    );
    await flush();

    expect(observed.length).toBe(2);
    expect(recorder.inlineMounts.length).toBe(0);

    callbacks[0]([{ target: observed[0], isIntersecting: true, intersectionRatio: 1 } as IntersectionObserverEntry]);
    await vi.waitFor(() => expect(recorder.inlineMounts.length).toBe(1));
    expect(recorder.inlineMounts.map((m) => [m.index, m.lang])).toEqual([[0, "mermaid"]]);

    callbacks[0]([{ target: observed[1], isIntersecting: true, intersectionRatio: 1 } as IntersectionObserverEntry]);
    await vi.waitFor(() => expect(recorder.inlineMounts.length).toBe(2));
    expect(recorder.inlineMounts.map((m) => [m.index, m.lang])).toEqual([
      [0, "mermaid"],
      [1, "mallard"],
    ]);

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    await flush();
    expect(document.body.dataset.backgroundMode).toBe("black");
    expect(recorder.polarities).toContain("dark");

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
    await flush();
    expect(document.body.dataset.backgroundMode).toBe("white");
    expect(recorder.polarities).toContain("light");
  });

  it("performs Esc layered exit (inline edit -> collapse expanded canvas -> close preview) and never hijacks Space, arrows, or pin control", async () => {
    const recorder = createStubSurface({ interactive: true, presets: true });
    const closeReasons: CloseReason[] = [];
    const pinStates: boolean[] = [];

    const md = ["# Heading", "", "```mallard", "tree TD", '  root "A"', "```"].join("\n");

    const instance = createApp(
      {
        ...demoBootstrapPayload,
        shellState: {
          ...demoBootstrapPayload.shellState,
          markdown: md,
        },
      },
      {
        surface: recorder.surface,
        onCloseRequested: (reason) => closeReasons.push(reason),
        onPinChange: (pinned) => pinStates.push(pinned),
      },
    );
    await flush();

    const expandBtn = document.querySelector<HTMLButtonElement>('[data-action="diagram-expand"]');
    expect(expandBtn).not.toBeNull();
    instance.toggleHistory(true);
    expect(document.querySelector<HTMLElement>(".history-panel")!.hidden).toBe(false);
    expandBtn?.click();
    await flush();

    const overlay = document.querySelector<HTMLElement>('[data-role="diagram-expanded-overlay"]');
    expect(overlay?.hidden).toBe(false);
    expect(document.querySelector<HTMLElement>(".history-panel")!.hidden).toBe(true);
    expect(document.querySelector("main")!.inert).toBe(true);
    expect(document.activeElement).toBe(overlay!.querySelector("[data-action=diagram-collapse]"));
    expect(recorder.expandedMounts.length).toBe(1);

    // Inspector arrow keys must stay inside the inspector.
    const seenSpaceOnWindow: boolean[] = [];
    const onSpaceCheck = (ev: KeyboardEvent) => {
      if (ev.code === "Space") {
        seenSpaceOnWindow.push(true);
      }
    };
    window.addEventListener("keydown", onSpaceCheck);

    const mountEl = document.querySelector<HTMLElement>('[data-role="diagram-expanded-mount"]');
    mountEl?.dispatchEvent(new KeyboardEvent("keydown", { code: "Space", key: " ", bubbles: true }));
    mountEl?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await flush();
    expect(seenSpaceOnWindow.length).toBe(1);
    expect(document.querySelector("#width-label")?.textContent).toBe("1/4");

    const pinBtn = document.querySelector<HTMLButtonElement>('[data-action="pin-toggle"]');
    pinBtn?.click();
    expect(instance.isPinned()).toBe(true);
    expect(pinStates).toEqual([true]);

    window.removeEventListener("keydown", onSpaceCheck);

    // Layer 2: Esc collapses expanded canvas without requesting preview close.
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await flush();
    expect(overlay?.hidden).toBe(true);
    expect(document.querySelector("main")!.inert).toBe(false);
    expect(document.activeElement).toBe(expandBtn);
    expect(closeReasons).toEqual([]);

    // Layer 1: Enter inline edit on heading, Esc exits edit without requesting preview close.
    const block = document.querySelector(".md-block");
    block?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await flush();
    expect(document.body.classList.contains("is-editing")).toBe(true);

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await flush();
    expect(document.body.classList.contains("is-editing")).toBe(false);
    expect(closeReasons).toEqual([]);

    // Layer 3: Esc when neither editing nor expanded requests preview close.
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await flush();
    expect(closeReasons).toEqual(["escape"]);
  });

  it("persists inline edits and diagram patches through the FM-P-07 host bridge and guards against conflicts", async () => {
    const initialDoc = ["# Alpha", "", "Original paragraph.", "", "```mallard", "tree TD", '  root "Node"', "```"].join(
      "\n",
    );

    const host = createMemoryHost({
      documents: {
        "alpha.md": initialDoc,
      },
    });
    const recorder = createStubSurface({ interactive: true, presets: true });

    const instance = createApp(
      {
        ...demoBootstrapPayload,
        hostCapabilities: {
          ...demoBootstrapPayload.hostCapabilities,
          platformId: "ubuntu",
          runtimeMode: "desktop",
          canPersistPreviewEdits: true,
        },
      },
      {
        endpoint: host.shell,
        surface: recorder.surface,
      },
    );
    await instance.connect();
    await host.openDocument("alpha.md", "space");
    await flush();
    await flush();

    expect(document.body.textContent).toContain("Original paragraph.");
    expect(document.querySelector('[data-role="status-banner"]')?.getAttribute("hidden")).not.toBeNull();

    await vi.waitFor(() => expect(recorder.inlineMounts.at(-1)?.lang).toBe("mallard"));
    // DiagramSurfacePort patch persists directly inside the fence.
    recorder.emitPatchOnLast({
      fenceIndex: 0,
      mallard: { view: "split" },
    });
    await flush();
    await flush();
    expect(host.readDisk("alpha.md")).toContain("view: split");
    expect(host.readDisk("alpha.md")).toContain("Original paragraph.");

    // External modification triggers conflict banner and leaves disk untouched.
    host.writeExternal("alpha.md", "# Changed externally\n\nExternal body.\n");
    const blocks = document.querySelectorAll(".md-block");
    blocks[1]?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await flush();

    const textarea = document.querySelector<HTMLTextAreaElement>("#inline-editor-textarea");
    expect(textarea).not.toBeNull();
    if (textarea) {
      textarea.value = "My unsaved draft.";
    }
    document.querySelector<HTMLButtonElement>("#inline-editor-save")?.click();
    await flush();
    await flush();

    const banner = document.querySelector<HTMLElement>('[data-role="status-banner"]');
    expect(banner?.hidden).toBe(false);
    expect(banner?.textContent).toContain("changed on disk");
    expect(host.readDisk("alpha.md")).toBe("# Changed externally\n\nExternal body.\n");
    expect(document.querySelector<HTMLTextAreaElement>("#inline-editor-textarea")?.value).toBe("My unsaved draft.");

    host.dispose();
  });

  it("shows the access state once beside the title", async () => {
    createApp({
      ...demoBootstrapPayload,
      hostCapabilities: {
        ...demoBootstrapPayload.hostCapabilities,
        platformId: "ubuntu",
        runtimeMode: "desktop",
        canPersistPreviewEdits: true,
      },
      shellState: {
        ...demoBootstrapPayload.shellState,
        sourceDocumentPath: "docs/attached.md",
      },
    });
    await flush();

    const statusBanner = document.querySelector<HTMLElement>('[data-role="status-banner"]');
    expect(statusBanner?.hidden).toBe(true);

    app?.destroy();
    createApp({
      ...demoBootstrapPayload,
      hostCapabilities: {
        ...demoBootstrapPayload.hostCapabilities,
        platformId: "ubuntu",
        runtimeMode: "desktop",
        canPersistPreviewEdits: false,
      },
    });
    await flush();

    const unattachedBanner = document.querySelector<HTMLElement>('[data-role="status-banner"]');
    expect(unattachedBanner?.hidden).toBe(true);
    expect(document.querySelector("[data-role=capability-summary]")?.textContent).toContain("Read-only");
  });

  it("keeps scroll helpers consistent with paged overshoot and wheel delta normalization", () => {
    expect(resolvePagedScrollTargets(100, 1000, 4000, 1)).toEqual({
      target: 1020,
      overshootTarget: 1054,
    });
    expect(resolvePagedScrollTargets(3600, 1000, 4000, 1)).toEqual({
      target: 4000,
      overshootTarget: 4000,
    });
    expect(normalizeWheelScrollDelta(18, 0, 900)).toBe(18);
    expect(normalizeWheelScrollDelta(3, 1, 900)).toBe(30);
    expect(normalizeWheelScrollDelta(1, 2, 900)).toBe(900);
    expect(normalizeWheelScrollDelta(0, 0, 900)).toBe(0);
  });

  it("keeps the current preview visible until an offscreen staged render swaps atomically", async () => {
    const first = createApp({
      ...demoBootstrapPayload,
      shellState: {
        ...demoBootstrapPayload.shellState,
        documentTitle: "Old.md",
        markdown: "# Old\n\nCurrent body",
      },
    });
    await flush();
    expect(document.querySelector('[data-role="render-root"]')?.textContent).toContain("Current body");

    await (
      first as unknown as {
        applyShellState(next: typeof demoBootstrapPayload.shellState, pulse: boolean): Promise<void>;
      }
    ).applyShellState(
      {
        ...demoBootstrapPayload.shellState,
        documentTitle: "New.md",
        markdown: "# New\n\nNext body",
      },
      false,
    );
    expect(document.querySelector('[data-role="render-root"]')?.textContent).toContain("Next body");
    expect(document.querySelector('[data-role="render-root"]')?.textContent).not.toContain("Current body");
    expect(document.querySelector('[data-role="render-stage-host"]')?.children.length).toBe(0);
  });

  it("keeps 50 slots and the document stable through chrome-only inputs and host refusal", async () => {
    const recorder = createStubSurface();
    const md = "[Child](./next.md#intro)\n\n" + "```mallard\ntree TD\n```\n\n".repeat(50);
    const instance = createApp(
      {
        ...demoBootstrapPayload,
        shellState: { ...demoBootstrapPayload.shellState, documentId: "parent", markdown: md },
      },
      { surface: recorder.surface, onPinChange: () => {} },
    );
    await flush();
    const bridge = instance.getBridge();
    bridge.configure(
      {
        shellVersion: 2,
        sessionId: crypto.randomUUID(),
        seq: 0,
        revision: 1,
        launchKind: "picker",
        capabilities: { canOpenNested: true, canPin: true, canResize: true },
      },
      "parent",
    );
    const root = document.querySelector("[data-role=render-root]")!;
    const first = root.firstChild;
    const pin = document.querySelector<HTMLButtonElement>("[data-action=pin-toggle]")!;
    const pending = Promise.withResolvers<{ ok: true; value: { pinned: boolean; seq: number } }>();
    vi.spyOn(bridge, "setPinned").mockReturnValue(pending.promise);
    const nested = vi.spyOn(bridge, "openNestedMarkdown").mockResolvedValue({ ok: true, value: { opened: true } });
    const sync = vi.spyOn(DiagramSlotManager.prototype, "syncSlots");
    const parse = vi.spyOn(reader, "renderMarkdown");
    const bounds = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect");
    const width = vi.spyOn(bridge, "adjustWidthTier").mockResolvedValue({ selectedWidthTierIndex: 1 });
    try {
      pin.click();
      expect(pin.disabled).toBe(true);
      expect(instance.isPinned()).toBe(false);
      pending.resolve({ ok: true, value: { pinned: false, seq: 1 } });
      await pending.promise;
      await Promise.resolve();
      expect(pin.getAttribute("aria-pressed")).toBe("false");
      document.querySelector<HTMLButtonElement>("[data-action=width-next]")!.click();
      await Promise.resolve();
      expect(width).toHaveBeenCalledOnce();
      instance.openSearch();
      instance.closeSearch();
      root.querySelector<HTMLElement>("a")!.click();
      await Promise.resolve();
      expect(nested).toHaveBeenCalledWith("./next.md#intro", "parent");
      expect(bounds).not.toHaveBeenCalled();
      expect(parse).not.toHaveBeenCalled();
      expect(sync).not.toHaveBeenCalled();
      expect(root.firstChild).toBe(first);
      expect(root.querySelectorAll(".diagram-slot")).toHaveLength(50);
      expect(recorder.polarities).toEqual(["light"]);
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("routes mobile links and restores visits without exposing a desktop action or reparsing a cache hit", async () => {
    const state = (id: string) => ({
      ...demoBootstrapPayload.shellState,
      documentId: id,
      documentTitle: id,
      markdown: "[" + id + "](sub.md)",
    });
    const instance = createApp(
      { ...demoBootstrapPayload, shellState: state("root") },
      {
        hostSurface: "mobile",
        resolveNested: async () => state("child"),
        restoreDocument: async (id) => state(id),
      },
    );
    await flush();
    expect(document.querySelector("[data-host-surface=mobile]")).toBeTruthy();
    expect(document.querySelector("[data-group=width],[data-action=pin-toggle]")).toBeNull();
    document.querySelector<HTMLElement>("[data-link-id]")!.click();
    await flush();
    expect(instance.state.documentId).toBe("child");
    const parse = vi.spyOn(reader, "renderMarkdown");
    try {
      expect(await instance.navigate("back")).toBe(true);
      expect(instance.state.documentId).toBe("root");
      expect(await instance.navigate("forward")).toBe(true);
      expect(parse).not.toHaveBeenCalled();
      instance.onMemoryPressure();
      expect(await instance.navigate("back")).toBe(true);
      expect(parse).toHaveBeenCalledOnce();
    } finally {
      vi.restoreAllMocks();
    }
  });

  it("synchronizes skin and toolbar changes without echoing them to the surface or saving twice", async () => {
    const { surface, polarities } = createStubSurface();
    const onTheme = vi.fn();
    let host!: ReaderHost;
    const setPolarity = surface.setPolarity;
    surface.setPolarity = (polarity) => {
      setPolarity(polarity);
      host.syncPolarity!(polarity);
    };
    const instance = createApp(demoBootstrapPayload, {
      surface,
      onTheme,
      bindReader: (_, reader) => {
        host = reader;
        return () => {};
      },
    });
    await flush();
    expect(polarities).toEqual(["light"]);
    const toggle = document.querySelector<HTMLButtonElement>("[data-action=theme-toggle]")!;
    const check = (mode: "black" | "white") => {
      expect(instance.state.backgroundMode).toBe(mode);
      expect(document.body.dataset.backgroundMode).toBe(mode);
      expect(toggle.getAttribute("aria-pressed")).toBe(String(mode === "black"));
      expect(toggle.title).toContain(mode === "black" ? "light" : "dark");
      expect(host.snapshot().polarity).toBe(mode === "black" ? "dark" : "light");
      expect(onTheme).toHaveBeenLastCalledWith(mode);
    };
    host.syncPolarity!("dark");
    host.syncPolarity!("dark");
    check("black");
    expect(polarities).toEqual(["light"]);
    toggle.click();
    await flush();
    check("white");
    toggle.click();
    await flush();
    check("black");
    host.syncPolarity!("light");
    check("white");
    expect(polarities).toEqual(["light", "light", "dark"]);
    expect(onTheme.mock.calls.flat()).toEqual(["white", "black", "white", "black", "white"]);
    instance.setSurfacePort(null);
    host.syncPolarity!("dark");
    check("white");
  });

  it("applies a compact toolbar change in the same turn and leaves a later skin selection intact", async () => {
    const { surface, polarities } = createStubSurface();
    let host!: ReaderHost;
    const hostCapabilities = { ...demoBootstrapPayload.hostCapabilities, windowDragSupported: true };
    const instance = createApp({ ...demoBootstrapPayload, hostCapabilities }, {
      surface,
      hostSurface: "mobile",
      bindReader: (_, reader) => {
        host = reader;
        return () => {};
      },
    });
    const menu = document.querySelector("details")!;
    const drag = vi.spyOn(instance.getBridge(), "startPreviewWindowDrag");
    menu.querySelector("summary")!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(drag).not.toHaveBeenCalled();
    menu.open = true;
    const button = menu.querySelector<HTMLButtonElement>("[data-action=theme-toggle]")!;
    button.focus();
    button.click();
    expect(document.activeElement).toBe(menu.querySelector("summary"));
    expect(menu.open).toBe(false);
    expect(host.snapshot().polarity).toBe("dark");
    host.syncPolarity!("dark");
    await flush();
    expect(instance.state.backgroundMode).toBe("black");
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(polarities).toEqual(["light", "dark"]);
  });

  it("serializes native toggles across delayed replies, resizes and inline editing", async () => {
    const { surface, polarities } = createStubSurface();
    let host!: ReaderHost;
    const instance = createApp(demoBootstrapPayload, {
      surface,
      bindReader: (_, reader) => {
        host = reader;
        return () => {};
      },
    });
    await flush();
    const bridge = instance.getBridge();
    bridge.configure({
      shellVersion: 2, sessionId: crypto.randomUUID(), seq: 0, revision: 1, launchKind: "picker",
      capabilities: { canOpenNested: true, canPin: true, canResize: true },
    });
    const pending = Promise.withResolvers<{ backgroundMode: "black" }>();
    const toggle = vi.spyOn(bridge, "toggleBackgroundMode").mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce({ backgroundMode: "white" }).mockResolvedValue({ backgroundMode: "black" });
    vi.spyOn(bridge, "adjustWidthTier").mockResolvedValue({ backgroundMode: "white", selectedWidthTierIndex: 1 });
    const theme = document.querySelector<HTMLButtonElement>("[data-action=theme-toggle]")!;
    document.querySelector<HTMLButtonElement>("[data-action=width-next]")!.click();
    theme.click();
    await flush();
    expect(instance.state.selectedWidthTierIndex).toBe(1);
    expect(instance.state.backgroundMode).toBe("black");
    host.syncPolarity!("light");
    expect(toggle).toHaveBeenCalledOnce();
    pending.resolve({ backgroundMode: "black" });
    await flush();
    expect(toggle).toHaveBeenCalledTimes(2);
    expect(instance.state.backgroundMode).toBe("white");
    document.querySelector(".md-block")!.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await flush();
    const editor = document.querySelector("textarea")!;
    editor.value = "draft";
    theme.click();
    expect(document.body.dataset.backgroundMode).toBe("black");
    expect(document.querySelector("textarea")!.value).toBe("draft");
    expect(toggle).toHaveBeenCalledTimes(2);
    document.querySelector<HTMLButtonElement>("#inline-editor-cancel")!.click();
    await flush();
    expect(toggle).toHaveBeenCalledTimes(3);
    expect(polarities).toEqual(["light", "dark", "dark"]);
  });

  it("tracks skin selections when a reader binding contributes only document tokens", () => {
    const { surface: stub, polarities } = createStubSurface();
    const listeners = new Set<(appearance: Appearance) => void>();
    let current: Appearance = { id: "editorial-warm", polarity: "light", tokens: {} };
    const documentSkin: DiagramSurfacePort["documentSkin"] = {
      current: () => current,
      search: () => [],
      subscribe(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      select(id, polarity) {
        current = { id, polarity, tokens: { "--fm-doc-ink": polarity === "light" ? "#121212" : "#ededed" } };
        for (const listener of listeners) listener(current);
        return { ok: true, value: current };
      },
    };
    const instance = createApp(demoBootstrapPayload, {
      surface: { ...stub, documentSkin },
      bindReader: (port, host) => port.documentSkin!.subscribe(({ tokens }) => host.applyTokens(tokens)),
    });
    documentSkin.select("console-dark", "dark");
    expect(document.body.dataset.backgroundMode).toBe("black");
    expect(instance.state.backgroundMode).toBe("black");
    expect(document.querySelector<HTMLElement>(".shell")!.style.getPropertyValue("--fm-doc-ink")).toBe("#ededed");
    expect(polarities).toEqual(["light"]);
    instance.setSurfacePort(null);
    expect(listeners.size).toBe(0);
  });

  it("keeps the native background in step for the next toolbar toggle after a skin selection", async () => {
    const { surface, polarities } = createStubSurface();
    let host!: ReaderHost;
    const instance = createApp(
      {
        ...demoBootstrapPayload,
        shellVersion: 2,
        sessionId: crypto.randomUUID(),
        seq: 0,
        revision: 1,
        launchKind: "picker",
        capabilities: { canOpenNested: true, canPin: true, canResize: true },
      },
      {
        surface,
        bindReader: (_, reader) => {
          host = reader;
          return () => {};
        },
      },
    );
    let nativeMode = "white";
    const toggle = vi.spyOn(instance.getBridge(), "toggleBackgroundMode").mockImplementation(async () => {
      const backgroundMode = nativeMode === "white" ? "black" : "white";
      nativeMode = backgroundMode;
      return { backgroundMode };
    });
    host.syncPolarity!("dark");
    host.syncPolarity!("dark");
    expect(toggle).toHaveBeenCalledOnce();
    expect(nativeMode).toBe("black");
    expect(polarities).toEqual(["light"]);
    document.querySelector<HTMLButtonElement>("[data-action=theme-toggle]")!.click();
    await flush();
    expect(toggle).toHaveBeenCalledTimes(2);
    expect(nativeMode).toBe("white");
    expect(instance.state.backgroundMode).toBe("white");
    expect(polarities).toEqual(["light", "light"]);
  });

  it("mounts injected actions only for the bound reader and drops stale tokens and registrations", async () => {
    let host!: ReaderHost;
    const { surface } = createStubSurface();
    const instance = createApp(
      { ...demoBootstrapPayload, shellState: { ...demoBootstrapPayload.shellState, markdown: "# Document" } },
      {
        surface,
        bindReader: (_, bound) => {
          host = bound;
          return () => {};
        },
      },
    );
    await flush();
    const shell = document.querySelector<HTMLElement>(".shell")!;
    expect(shell.querySelector("style,dialog")).toBeNull();
    const root = shell.querySelector("[data-role=render-root]")!.firstChild;
    const action = vi.fn(async () => ({ ok: true as const, value: undefined }));
    host.register({ id: "sample", label: "Sample", run: action });
    shell.querySelector<HTMLButtonElement>(".reader-actions button")!.click();
    expect(action).toHaveBeenCalledOnce();
    expect(() => host.applyTokens({ "--fm-doc-ink": "url(elsewhere)" })).toThrow();
    host.applyTokens({ "--fm-doc-ink": "#101010" });
    expect(shell.style.getPropertyValue("--fm-doc-ink")).toBe("#101010");
    expect(shell.querySelector("[data-role=render-root]")!.firstChild).toBe(root);
    instance.setSurfacePort(null);
    expect(shell.querySelector("style,.reader-actions button")).toBeNull();
    expect(shell.style.getPropertyValue("--fm-doc-ink")).toBe("");
    expect(() => host.applyTokens({ "--fm-doc-ink": "#101010" })).toThrow();
  });
});
