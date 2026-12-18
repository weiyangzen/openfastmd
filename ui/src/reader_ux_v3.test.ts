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
});
