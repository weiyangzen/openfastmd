import { afterEach, describe, expect, it } from "vitest";
import type { FileSystemFileHandleLike, StorageLike } from "@fastmd/web-host";
import { checkShellHtmlCsp, renderCspMetaTag } from "@fastmd/diagram-port/shell";
import { mountWebHostApp } from "./controller.ts";
import type { WebHostAppHandle } from "./controller.ts";

function createTestStorage(): { storage: StorageLike; map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    storage: {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => void map.set(k, String(v)),
      removeItem: (k) => void map.delete(k),
    },
  };
}

function createHandleMock(name: string, initialText: string, initialPerm: "granted" | "prompt" | "denied") {
  let text = initialText;
  let perm = initialPerm;
  let lastModified = 1767225600000;

  const handle: FileSystemFileHandleLike = {
    kind: "file",
    name,
    async getFile() {
      return {
        name,
        size: new TextEncoder().encode(text).byteLength,
        lastModified,
        async text() {
          return text;
        },
      };
    },
    async queryPermission() {
      return perm;
    },
    async requestPermission() {
      perm = "granted";
      return perm;
    },
    async createWritable() {
      let next = "";
      return {
        async write(data) {
          next = typeof data === "string" ? data : new TextDecoder().decode(data);
        },
        async close() {
          text = next;
          lastModified += 10;
        },
      };
    },
  };

  return {
    handle,
    readText: () => text,
    setPerm: (next: "granted" | "prompt" | "denied") => {
      perm = next;
    },
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 15));

let webApp: WebHostAppHandle | null = null;

describe("FastMD standalone web host", () => {
  afterEach(() => {
    webApp?.destroy();
    webApp = null;
    document.body.innerHTML = "";
    delete document.body.dataset.backgroundMode;
  });

  it("opens read-only Markdown via drop, keeps edits in memory, and exports edited content via Download Copy with zero fetch", async () => {
    const realFetch = globalThis.fetch;
    let fetches = 0;
    globalThis.fetch = (async () => {
      fetches += 1;
      throw new Error("offline");
    }) as typeof fetch;

    const { storage, map } = createTestStorage();
    const downloads: Array<{ filename: string; text: string; byteSize: number }> = [];
    document.body.innerHTML = '<div id="app"></div>';
    const container = document.getElementById("app") as HTMLElement;

    try {
      webApp = mountWebHostApp(container, {
        storage,
        onDownload: (payload) => downloads.push(payload),
      });
      await flush();

      expect(container.querySelector('[data-role="capability-summary"]')?.textContent).toBe("Read-only");
      expect(container.querySelector<HTMLElement>('[data-role="history-panel"]')?.hidden).toBe(true);

      const file = {
        name: "guide.md",
        size: 32,
        lastModified: 1767225600000,
        async text() {
          return "# Guide\n\nInitial paragraph.";
        },
      };

      const dropEvent = new Event("drop", { bubbles: true, cancelable: true }) as unknown as DragEvent;
      Object.defineProperty(dropEvent, "dataTransfer", {
        value: {
          items: [],
          files: [file],
        },
      });
      webApp.root.dispatchEvent(dropEvent);
      await flush();
      await flush();

      expect(container.querySelector('[data-role="capability-summary"]')?.textContent).toBe("Read-only");
      expect(container.querySelector('[data-role="doc-title"]')?.textContent).toBe("guide.md");
      expect(container.querySelector<HTMLElement>('[data-action="save-file"]')).toBeNull();
      expect(container.querySelector('[data-web-action="save-file"]')).toBeNull();
      expect(container.querySelector('[data-role="render-root"]')?.textContent).toContain("Initial paragraph.");

      // Double-click paragraph to edit in memory, save inline edit, then Download Copy.
      const blocks = container.querySelectorAll(".md-block");
      blocks[1]?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
      await flush();
      const textarea = container.querySelector<HTMLTextAreaElement>("#inline-editor-textarea");
      expect(textarea).not.toBeNull();
      if (textarea) {
        textarea.value = "Edited offline draft.";
      }
      container.querySelector<HTMLButtonElement>("#inline-editor-save")?.click();
      await flush();

      container.querySelector<HTMLButtonElement>('[data-web-action="download-copy"]')?.click();
      expect(downloads.length).toBe(1);
      expect(downloads[0].filename).toBe("guide.md");
      expect(downloads[0].text).toContain("Edited offline draft.");

      // Tab traverses focus. Only the Theme action changes polarity.
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Tab", bubbles: true }));
      await flush();
      expect(document.body.dataset.backgroundMode).toBe("white");
      container.querySelector<HTMLButtonElement>('[data-action="theme-toggle"]')!.click();
      await flush();
      expect(document.body.dataset.backgroundMode).toBe("black");
      expect([...map.values()]).toContain("black");

      // Recent ledger stays session-only and updates toggle count.
      const recentToggle = container.querySelector<HTMLButtonElement>('[data-action="history-toggle"]')!;
      expect(recentToggle.getAttribute("aria-label")).toBe("Local history");
      expect(recentToggle.querySelector("svg.chrome-icon")).not.toBeNull();
      recentToggle.click();
      expect(container.querySelector<HTMLElement>('[data-role="history-panel"]')?.hidden).toBe(false);
      expect(container.querySelector('[data-role="history-list"]')?.textContent).toContain("guide.md");

      const policyDoc = `<!doctype html><html><head>${renderCspMetaTag()}</head><body></body></html>`;
      expect(checkShellHtmlCsp(policyDoc).ok).toBe(true);
    } finally {
      globalThis.fetch = realFetch;
    }

    expect(fetches).toBe(0);
  });

  it("opens FileSystemFileHandle via picker, upgrades prompt permission on Enable Write, and saves back to disk", async () => {
    const mock = createHandleMock("spec.md", "# Spec\n\nOriginal line.", "prompt");
    const { storage } = createTestStorage();
    document.body.innerHTML = '<div id="app"></div>';
    const container = document.getElementById("app") as HTMLElement;

    webApp = mountWebHostApp(container, {
      storage,
      showOpenFilePicker: async () => [mock.handle],
    });
    await flush();

    container.querySelector<HTMLButtonElement>('[data-web-action="open-file"]')?.click();
    await flush();
    await flush();

    expect(container.querySelector('[data-role="capability-summary"]')?.textContent).toBe("Read-only");
    const enableWriteBtn = container.querySelector<HTMLButtonElement>('[data-web-action="enable-write"]')!;
    expect(enableWriteBtn.hidden).toBe(false);

    enableWriteBtn.click();
    await flush();
    await flush();

    expect(container.querySelector('[data-role="capability-summary"]')?.textContent).toBe("");
    expect(container.querySelector('[data-web-action="save-file"]')).toBeNull();

    const blocks = container.querySelectorAll(".md-block");
    blocks[1]?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await flush();
    const textarea = container.querySelector<HTMLTextAreaElement>("#inline-editor-textarea");
    if (textarea) {
      textarea.value = "Updated via handle.";
    }
    container.querySelector<HTMLButtonElement>("#inline-editor-save")?.click();
    await flush();
    await flush();

    expect(mock.readText()).toBe("# Spec\n\nUpdated via handle.");
  });

  it("rejects non-markdown dropped files quietly without replacing the active preview", async () => {
    const { storage } = createTestStorage();
    document.body.innerHTML = '<div id="app"></div>';
    const container = document.getElementById("app") as HTMLElement;

    webApp = mountWebHostApp(container, {
      storage,
      initialTitle: "Welcome.md",
      initialMarkdown: "# Welcome\n\nReady.",
    });
    await flush();

    const badFile = {
      name: "secret.txt",
      size: 10,
      lastModified: 100,
      async text() {
        return "plain text";
      },
    };
    const dropEvent = new Event("drop", { bubbles: true, cancelable: true }) as unknown as DragEvent;
    Object.defineProperty(dropEvent, "dataTransfer", {
      value: { items: [], files: [badFile] },
    });
    webApp.root.dispatchEvent(dropEvent);
    await flush();

    expect(container.querySelector<HTMLElement>('[data-role="status-banner"]')?.hidden).toBe(false);
    expect(container.querySelector('[data-role="status-banner"]')?.textContent).toContain(".md or .markdown");
    expect(container.querySelector('[data-role="render-root"]')?.textContent).toContain("Ready.");
  });
});
