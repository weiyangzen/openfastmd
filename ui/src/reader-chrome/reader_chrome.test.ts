import { afterEach, describe, expect, it } from "vitest";
import { PreviewShellApp } from "../app";
import { demoBootstrapPayload } from "../fixtures";
import {
  applySearchHighlights,
  clearSearchHighlights,
  formatSearchCount,
  renderQuietReaderState,
  tokenizeDocumentText,
} from "./index";

let app: PreviewShellApp | null = null;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("ZenLayout Phase 2 reader chrome", () => {
  afterEach(() => {
    app?.destroy();
    app = null;
    document.body.innerHTML = "";
    delete document.body.dataset.backgroundMode;
  });

  it("formats 1 of N counts, highlights matches in DOM, and clears highlights cleanly", () => {
    expect(formatSearchCount(0, 0)).toBe("0 of 0");
    expect(formatSearchCount(0, 7)).toBe("1 of 7");
    expect(formatSearchCount(6, 7)).toBe("7 of 7");
    expect(tokenizeDocumentText("FastMD 预览")).toEqual(["fastmd", "预览"]);

    document.body.innerHTML =
      '<div id="root"><p>Alpha release alpha notes and alpha checks.</p><div class="diagram-card-bar">alpha</div></div>';
    const root = document.getElementById("root") as HTMLElement;
    const matches = applySearchHighlights(root, "alpha");
    expect(matches.length).toBe(3);
    expect(root.querySelectorAll('mark[data-search-match="true"]').length).toBe(3);

    clearSearchHighlights(root);
    expect(root.querySelectorAll("mark").length).toBe(0);
    expect(root.querySelector("p")?.textContent).toBe("Alpha release alpha notes and alpha checks.");
  });

  it("toggles collapsible in-document search bar with 1 of N navigation and Cmd/Ctrl+F shortcut", async () => {
    const md = [
      "# Release Notes",
      "",
      "Release verification runs release checks before release tagging.",
      "",
      "Final release step.",
    ].join("\n");

    document.body.innerHTML = '<div id="app"></div>';
    const container = document.getElementById("app") as HTMLElement;
    app = new PreviewShellApp(container, {
      ...demoBootstrapPayload,
      shellState: {
        ...demoBootstrapPayload.shellState,
        documentTitle: "Notes.md",
        markdown: md,
      },
    });
    await flush();

    const searchBar = container.querySelector<HTMLElement>('[data-role="reader-search-bar"]');
    expect(searchBar?.hidden).toBe(true);

    window.dispatchEvent(new KeyboardEvent("keydown", { key: "f", ctrlKey: true, bubbles: true }));
    await flush();
    expect(searchBar?.hidden).toBe(false);

    const input = container.querySelector<HTMLInputElement>('[data-role="doc-search-input"]')!;
    const count = container.querySelector<HTMLElement>('[data-role="doc-search-count"]')!;
    input.value = "release";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    await flush();

    expect(count.textContent).toBe("1 of 5");
    expect(container.querySelectorAll("mark.reader-search-match.is-active").length).toBe(1);

    container.querySelector<HTMLButtonElement>('[data-action="search-next"]')?.click();
    expect(count.textContent).toBe("2 of 5");

    container.querySelector<HTMLButtonElement>('[data-action="search-prev"]')?.click();
    expect(count.textContent).toBe("1 of 5");

    container.querySelector<HTMLButtonElement>('[data-action="search-prev"]')?.click();
    expect(count.textContent).toBe("5 of 5");

    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    await flush();
    expect(searchBar?.hidden).toBe(true);
    expect(container.querySelectorAll("mark.reader-search-match").length).toBe(0);
  });

  it("renders quiet empty, loading, missing, and path-redacted error states", async () => {
    document.body.innerHTML = '<div id="app"></div>';
    const container = document.getElementById("app") as HTMLElement;
    app = new PreviewShellApp(container, {
      ...demoBootstrapPayload,
      shellState: {
        ...demoBootstrapPayload.shellState,
        documentTitle: "Empty.md",
        markdown: "   ",
      },
    });
    await flush();

    const stateEl = container.querySelector<HTMLElement>('[data-role="reader-state"]')!;
    const renderRoot = container.querySelector<HTMLElement>('[data-role="render-root"]')!;
    expect(stateEl.hidden).toBe(false);
    expect(stateEl.dataset.readerState).toBe("empty");
    expect(renderRoot.hidden).toBe(true);

    renderQuietReaderState(stateEl, {
      kind: "missing",
      displayName: "spec.md",
      redactedPath: "/Users/alice/docs/spec.md",
    });
    expect(stateEl.dataset.readerState).toBe("missing");
    expect(stateEl.textContent).toContain("docs/spec.md");
    expect(stateEl.textContent).not.toContain("/Users/");

    renderQuietReaderState(stateEl, { kind: "loading", title: "guide.md" });
    expect(stateEl.dataset.readerState).toBe("loading");
    expect(stateEl.textContent).toContain("Opening document");

    renderQuietReaderState(stateEl, {
      kind: "error",
      message: "/home/bob/notes/broken.md unreadable",
    });
    expect(stateEl.dataset.readerState).toBe("error");
    expect(stateEl.textContent).not.toContain("/home/");
  });
});
