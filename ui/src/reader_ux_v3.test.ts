import { describe, expect, it, vi } from "vitest";
import type { DiagramSurfacePort } from "@fastmd/diagram-port";
import { mountPreviewShell } from "./app";
import { demoBootstrapPayload } from "./fixtures";

function stubSurface(): DiagramSurfacePort {
  return {
    edition: "open",
    colorMode: "monochrome-bw",
    supportsInteractiveCanvas: false,
    supportsStylePresets: false,
    async mountInline(el) {
      el.innerHTML = '<svg viewBox="0 0 240 120"><text x="12" y="24">Graph</text></svg>';
      return { diagnostics: [], dispose() {} };
    },
    async mountExpandedCanvas(el) {
      el.innerHTML = '<svg viewBox="0 0 240 120"><text x="12" y="24">Expanded</text></svg>';
      return { diagnostics: [], dispatch() {}, selectCell: () => [], dispose() {} };
    },
    setPolarity() {},
    setDualViewMode() {},
    applyExternalSourceUpdate() {},
    setReadOnly() {},
    dispose() {},
  };
}

async function flush() {
  await Promise.resolve();
  await new Promise((r) => setTimeout(r, 25));
}

describe("FastMD v3.3 shared UX upgrades (Mallard dblclick inline edit + icon toolbar)", () => {
  it("opens inline block editor when double-clicking a rendered Mallard diagram body and saves edits", async () => {
    document.body.innerHTML = '<div id="app"></div>';
    const root = document.getElementById("app")!;
    const md = [
      "# Heading",
      "",
      "```mallard",
      "---",
      "mallard:",
      "  style: { preset: clean-bw }",
      "---",
      "markovChain",
      'state A "Alpha" initial',
      'state B "Beta"',
      "edge ab: A -> B p=1",
      "```",
      "",
    ].join("\n");

    const app = mountPreviewShell(
      root,
      {
        ...demoBootstrapPayload,
        shellState: {
          ...demoBootstrapPayload.shellState,
          documentTitle: "mallard.md",
          markdown: md,
          writable: true,
        },
        hostCapabilities: {
          ...demoBootstrapPayload.hostCapabilities,
          canPersistPreviewEdits: true,
        },
      },
      { surface: stubSurface() },
    );
    await flush();

    const slot = root.querySelector<HTMLElement>(".diagram-slot[data-diagram-index='0']");
    expect(slot).not.toBeNull();
    const bar = slot!.querySelector<HTMLElement>(".diagram-card-bar")!;
    const body = slot!.querySelector<HTMLElement>(".diagram-mount-target")!;
    expect(body.title).toContain("Double-click");

    // Double-clicking the card toolbar bar must NOT hijack into inline edit.
    bar.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await flush();
    expect(root.querySelector("#inline-editor-textarea")).toBeNull();

    // Double-clicking the diagram body MUST open inline block editing with exact Mallard source.
    body.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await flush();
    const textarea = root.querySelector<HTMLTextAreaElement>("#inline-editor-textarea");
    expect(textarea).not.toBeNull();
    expect(textarea!.value).toContain("```mallard");
    expect(textarea!.value).toContain('state A "Alpha" initial');

    textarea!.value = textarea!.value.replace("Alpha", "Gamma");
    root.querySelector<HTMLButtonElement>("#inline-editor-save")?.click();
    await flush();
    expect(app.state.markdown).toContain('state A "Gamma" initial');
    app.destroy();
  });

  it("renders crisp SVG icons instead of text words in the top-right toolbar and supports icon-placed reader actions", async () => {
    document.body.innerHTML = '<div id="app"></div>';
    const root = document.getElementById("app")!;
    const invoked = vi.fn(async () => ({ ok: true as const, value: undefined }));

    const app = mountPreviewShell(
      root,
      {
        ...demoBootstrapPayload,
        shellState: { ...demoBootstrapPayload.shellState, markdown: "# Hello" },
      },
      {
        surface: stubSurface(),
        bindReader: (_surface, host) => {
          const off = host.register({
            id: "custom_icon_tool",
            label: "Custom tool",
            placement: "toolbar",
            icon: '<circle cx="8" cy="8" r="4"/>',
            run: invoked,
          });
          return () => off();
        },
      },
    );
    await flush();

    const iconActions = ["theme-toggle", "search-toggle", "history-toggle", "pin-toggle"];
    for (const act of iconActions) {
      const btn = root.querySelector<HTMLButtonElement>(`[data-action="${act}"]`);
      expect(btn).not.toBeNull();
      expect(btn!.textContent?.trim()).toBe("");
      expect(btn!.querySelector("svg.chrome-icon")).not.toBeNull();
      expect((btn!.getAttribute("aria-label") || "").length).toBeGreaterThan(2);
    }
    const moreSummary = root.querySelector<HTMLElement>(".reader-more > summary");
    expect(moreSummary).not.toBeNull();
    expect(moreSummary!.textContent?.trim()).toBe("");
    expect(moreSummary!.querySelector("svg.chrome-icon")).not.toBeNull();

    const customBtn = root.querySelector<HTMLButtonElement>('[data-reader-action="custom_icon_tool"]');
    expect(customBtn).not.toBeNull();
    expect(customBtn!.querySelector("svg.chrome-icon")).not.toBeNull();
    expect(customBtn!.textContent?.trim()).toBe("");
    customBtn!.click();
    await flush();
    expect(invoked).toHaveBeenCalledTimes(1);
    app.destroy();
  });

  it("recovers from stale revision on unpin, shows exported HTML/PDF paths with reveal action, and ignores cancelled PDF", async () => {
    document.body.innerHTML = '<div id="app"></div>';
    const root = document.getElementById("app")!;
    const sessionId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    let hostRev = 1;
    let hostSeq = 1;
    let hostPinned = false;
    const revealedPaths: string[] = [];
    let pdfOutcome: "saved" | "cancelled" = "saved";
    const printSpy = vi.spyOn(window, "print").mockImplementation(() => {});

    const mockBootstrap = () => ({
      shellVersion: 2 as const,
      sessionId,
      revision: hostRev,
      seq: hostSeq,
      launchKind: "manager",
      capabilities: { canPin: true, canOpenNested: true, canResize: true, canSaveCopy: true },
      shellState: {
        ...demoBootstrapPayload.shellState,
        sessionId,
        revision: hostRev,
        seq: hostSeq,
        documentTitle: "atlas.md",
        markdown: "# Atlas\n\nBody.",
        pinned: hostPinned,
      },
      hostCapabilities: {
        ...demoBootstrapPayload.hostCapabilities,
        platformId: "macos" as const,
        runtimeMode: "desktop" as const,
      },
    });

    (window as unknown as Record<string, unknown>).__TAURI_EVENT_PLUGIN_INTERNALS__ = {
      unregisterListener() {},
    };
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
      transformCallback: () => 1,
      unregisterCallback: () => {},
      invoke: async (cmd: string, args?: Record<string, unknown>) => {
        if (cmd === "plugin:event|listen") return 1;
        if (cmd === "plugin:event|unlisten") return null;
        if (cmd === "fastmd_bridge_message") {
          const msg = args?.message as { id?: string; type?: string } | undefined;
          return { v: 1, id: msg?.id ?? "m1", kind: "response", type: msg?.type ?? "recentLedger", payload: { entries: [] } };
        }
        if (cmd === "bootstrap_shell") return mockBootstrap();
        const req = args?.request as Record<string, unknown> | undefined;
        const reqId = (req?.id as string) ?? "11111111-2222-4333-8444-555555555555";
        if (cmd === "reader_ready") return { id: reqId, ok: true, value: { seq: hostSeq, accepted: true } };
        if (cmd === "set_pinned") {
          if (req?.revision !== hostRev) {
            return { id: reqId, ok: false, code: "STALE", retryable: false };
          }
          hostPinned = Boolean(req?.pinned);
          hostSeq += 1;
          return { id: reqId, ok: true, value: { pinned: hostPinned, seq: hostSeq } };
        }
        if (cmd === "save_copy") {
          if (req?.revision !== hostRev) {
            return { id: reqId, ok: false, code: "STALE", retryable: false };
          }
          return {
            id: reqId,
            ok: true,
            value: req?.final ? { outcome: "saved", savedPath: "/Users/test/Desktop/atlas.html" } : { outcome: "staged" },
          };
        }
        if (cmd === "export_pdf") {
          return pdfOutcome === "saved"
            ? { ok: true, outcome: "saved", savedPath: "/Users/test/Desktop/atlas.pdf" }
            : { ok: true, outcome: "cancelled" };
        }
        if (cmd === "reveal_in_file_manager") {
          revealedPaths.push(String(args?.path ?? ""));
          return { ok: true };
        }
        return null;
      },
    };

    let boundHost: import("@fastmd/diagram-port").ReaderHost | undefined;
    const app = mountPreviewShell(root, mockBootstrap(), {
      surface: stubSurface(),
      bindReader: (_surface, host) => {
        boundHost = host;
        return () => {};
      },
    });
    await app.connect();
    await flush();

    // 1. Pin succeeds
    const pinBtn = root.querySelector<HTMLButtonElement>('[data-action="pin-toggle"]')!;
    pinBtn.click();
    await flush();
    expect(app.isPinned()).toBe(true);
    expect(pinBtn.getAttribute("aria-label")).toBe("Unpin preview window");

    // 2. Host revision bumps behind the scenes (e.g., external save); unpin auto-resyncs and succeeds!
    hostRev = 2;
    hostSeq += 1;
    pinBtn.click();
    await flush();
    await flush();
    expect(app.isPinned()).toBe(false);
    expect(pinBtn.getAttribute("aria-pressed")).toBe("false");
    expect(pinBtn.getAttribute("aria-label")).toBe("Pin preview window");

    // 3. HTML saveCopy returns savedPath -> banner displays path + Show in Finder button
    const htmlRes = await boundHost!.saveCopy(
      { suggestedName: "atlas.html", mediaType: "text/html", bytes: new TextEncoder().encode("<html></html>") },
      hostRev,
      new AbortController().signal,
    );
    expect(htmlRes.ok).toBe(true);
    const banner = root.querySelector<HTMLElement>('[data-role="status-banner"]')!;
    expect(banner.hidden).toBe(false);
    expect(banner.textContent).toContain("/Users/test/Desktop/atlas.html");
    const revealBtn = banner.querySelector<HTMLButtonElement>('[data-action="status-reveal"]')!;
    expect(revealBtn.textContent).toBe("Show in Finder");
    revealBtn.click();
    await flush();
    expect(revealedPaths).toEqual(["/Users/test/Desktop/atlas.html"]);

    // 4. PDF export displays saved PDF path + Reveal button
    const pdfRes = await boundHost!.exportPdf!("<html></html>", "atlas.pdf");
    expect(pdfRes.ok).toBe(true);
    expect(banner.textContent).toContain("Exported PDF");
    expect(banner.textContent).toContain("/Users/test/Desktop/atlas.pdf");

    // 5. Cancelled PDF export does NOT call window.print() and leaves dismissed banner hidden
    banner.querySelector<HTMLButtonElement>('[data-action="status-dismiss"]')!.click();
    expect(banner.hidden).toBe(true);
    pdfOutcome = "cancelled";
    const cancelRes = await boundHost!.exportPdf!("<html></html>", "atlas.pdf");
    expect(cancelRes).toEqual({ ok: false, code: "cancelled" });
    expect(printSpy).not.toHaveBeenCalled();
    expect(banner.hidden).toBe(true);

    app.destroy();
    printSpy.mockRestore();
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    delete (window as unknown as Record<string, unknown>).__TAURI_EVENT_PLUGIN_INTERNALS__;
  });
});
