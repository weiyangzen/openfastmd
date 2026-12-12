import { afterEach, describe, expect, it } from "vitest";
import { createMemoryHost } from "@fastmd/diagram-port/bridge";
import { PreviewShellApp } from "../app";
import { demoBootstrapPayload } from "../fixtures";

let app: PreviewShellApp | null = null;
const flush = () => new Promise((resolve) => setTimeout(resolve, 10));

describe("Shared ui/ history panel integrated with @fastmd/history", () => {
  afterEach(() => {
    app?.destroy();
    app = null;
    document.body.innerHTML = "";
    delete document.body.dataset.backgroundMode;
  });

  it("starts collapsed, ignores selectionChanged, searches ranked history, flags missing files, and clears all entries", async () => {
    const gone = new Set<string>();
    const host = createMemoryHost({
      documents: {
        "topologies.md": "# Topologies\n\nHypergraph and behavior tree documentation.",
        "checklist.md": "# Release Checklist\n\nOffline packaging and identity notes.",
      },
    });

    document.body.innerHTML = '<div id="app"></div>';
    const container = document.getElementById("app") as HTMLElement;
    app = new PreviewShellApp(
      container,
      demoBootstrapPayload,
      {
        endpoint: host.shell,
        exists: (id) => !gone.has(id),
      },
    );
    await app.connect();
    await flush();

    const panel = container.querySelector<HTMLElement>('[data-role="history-panel"]')!;
    const toggleBtn = container.querySelector<HTMLButtonElement>('[data-action="history-toggle"]')!;
    expect(panel.hidden).toBe(true);
    expect(toggleBtn.getAttribute("aria-expanded")).toBe("false");
    expect(app.getHistory().panel.collapsed).toBe(true);
    expect(app.getHistory().semanticRecall.enabled).toBe(false);

    // Passive selection changes never write history or read files.
    host.selectionChanged(["topologies.md"]);
    await flush();
    expect(await app.getHistory().entries()).toEqual([]);

    // Opening documents via Space records history and persists via appData.
    await host.openDocument("topologies.md", "space");
    await host.openDocument("checklist.md", "space");
    await flush();

    // Expand history drawer and search with Trie prefix + BM25.
    toggleBtn.click();
    await flush();
    expect(panel.hidden).toBe(false);
    expect(toggleBtn.getAttribute("aria-expanded")).toBe("true");

    const listItems = () =>
      Array.from(container.querySelectorAll<HTMLButtonElement>('[data-action="history-open"]'));
    expect(listItems().map((el) => el.dataset.entryId)).toEqual([
      "checklist.md",
      "topologies.md",
    ]);

    const searchInput = container.querySelector<HTMLInputElement>('[data-role="history-search-input"]')!;
    searchInput.value = "hyper";
    searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    await flush();
    expect(listItems().map((el) => el.dataset.entryId)).toEqual(["topologies.md"]);

    // Clicking an available entry opens it in the reader surface.
    listItems()[0]?.click();
    await flush();
    await flush();
    expect(container.querySelector('[data-role="doc-title"]')?.textContent).toBe("topologies.md");
    expect(container.querySelector('[data-role="render-root"]')?.textContent).toContain(
      "Hypergraph and behavior tree",
    );

    // Clear search and mark checklist.md missing; UI shows Missing badge and quiet missing state on click.
    searchInput.value = "";
    searchInput.dispatchEvent(new Event("input", { bubbles: true }));
    gone.add("checklist.md");
    host.deleteExternal("checklist.md");
    await app.getHistory().entries();
    await toggleBtn.click();
    await toggleBtn.click();
    await flush();

    const missingRow = container.querySelector<HTMLElement>('.history-item[data-missing="true"]');
    expect(missingRow).not.toBeNull();
    expect(missingRow?.querySelector('[data-role="history-missing-badge"]')?.textContent).toBe("Missing");

    missingRow?.querySelector<HTMLButtonElement>('[data-action="history-open"]')?.click();
    await flush();
    expect(container.querySelector<HTMLElement>('[data-role="reader-state"]')?.dataset.readerState).toBe(
      "missing",
    );

    // Clear history removes entries and persisted appData history/index files.
    container.querySelector<HTMLButtonElement>('[data-action="history-clear"]')?.click();
    await flush();
    await flush();
    expect(listItems().length).toBe(0);
    expect(host.listFiles().filter((f) => f.startsWith("appdata/"))).toEqual([]);

    host.dispose();
  });
});
