import { afterEach, describe, expect, it, vi } from "vitest";
import type { DiagramSurfacePort, Polarity, ReaderHost } from "@fastmd/diagram-port";
import { PreviewShellApp } from "../app";
import { ChromeStore } from "../reader_chrome";
import { demoBootstrapPayload } from "../fixtures";
import styles from "../styles.css?inline";
import {
  applySearchHighlights,
  clearSearchHighlights,
  formatSearchCount,
  renderQuietReaderState,
  renderReaderToolbarMarkup,
  tokenizeDocumentText,
} from "./index";

let app: PreviewShellApp | null = null;
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function bindChrome(sync?: (polarity: Polarity) => void) {
  document.body.innerHTML = '<div class="shell">' + renderReaderToolbarMarkup("desktop") + "</div>";
  const shell = document.querySelector<HTMLElement>(".shell")!;
  const store = new ChromeStore(shell.querySelector(".toolbar")!, "desktop");
  let host!: ReaderHost;
  store.bind(
    {} as DiagramSurfacePort,
    (_, reader) => {
      host = reader;
      return () => {};
    },
    vi.fn(),
    vi.fn(),
    vi.fn(),
    sync,
  );
  return { shell, store, host };
}

describe("ZenLayout Phase 2 reader chrome", () => {
  afterEach(() => {
    app?.destroy();
    app = null;
    document.body.innerHTML = "";
    delete document.body.dataset.backgroundMode;
  });

  it("forwards only light and dark while the reader is bound", () => {
    const sync = vi.fn();
    const { store, host } = bindChrome(sync);
    host.syncPolarity!("dark");
    host.syncPolarity!("auto" as Polarity);
    host.syncPolarity!("light");
    store.dispose();
    host.syncPolarity!("dark");
    expect(sync.mock.calls).toEqual([["dark"], ["light"]]);
  });

  it("uses the validated pattern snapshot and supplies missing paper colors from the parent", () => {
    const { shell, host, store } = bindChrome();
    const pattern = vi.fn().mockReturnValueOnce("grid").mockReturnValue("bad");
    host.applyTokens({ get "--fm-doc-paper-pattern"() { return pattern(); } });
    expect(pattern).toHaveBeenCalledOnce();
    expect(shell.dataset.paper).toBe("grid");
    const rules = Array.from(shell.querySelector("style")!.sheet!.cssRules) as CSSStyleRule[];
    const defaults = rules.find((r) => r.selectorText === "body:has(.shell[data-paper])")!.style;
    expect(defaults.getPropertyValue("--fm-doc-page-bg")).toBe("var(--page-bg)");
    expect(defaults.getPropertyValue("--fm-doc-ink")).toBe("var(--text)");
    expect(defaults.getPropertyValue("--fm-doc-code-surface")).toBe("var(--code-bg)");
    store.dispose();
  });

  it("targets the lazy highlighter markup and preserves focus and selection in accessibility modes", () => {
    const sheet = document.body.appendChild(document.createElement("style"));
    sheet.textContent = styles;
    const rules = Array.from(sheet.sheet!.cssRules);
    const css = (query: string) => rules.find((r) => r.cssText.includes(query))!.cssText;
    const keyword = document.createElement("main");
    keyword.className = "render-root";
    keyword.innerHTML = '<pre><code class="language-ts"><span class="hljs-keyword">const</span></code></pre>';
    const selector = (rules as CSSStyleRule[]).find((r) => r.style?.color === "var(--accent)" &&
      keyword.querySelector("span")!.matches(r.selectorText));
    expect(selector).toBeDefined();
    const forced = css("forced-colors: active");
    expect(forced).toContain("aria-pressed");
    expect(forced).toContain("underline double");
    expect(forced).toMatch(/outline-color:\s*highlight/i);
    expect(css("prefers-reduced-motion")).toMatch(/html,\s*body/);
  });

  it("maps a paper palette to the shell, subtle workspace rules and dialogs, then restores defaults", () => {
    const { store, host, shell } = bindChrome();
    host.applyTokens({
      "--fm-doc-paper-pattern": "grid",
      "--fm-doc-page-bg": "#fff9ed",
      "--fm-doc-code-surface": "#f9f5e9",
      "--fm-doc-table-header": "#e9dfce",
      "--fm-doc-ink": "#211910",
      "--fm-doc-link-ink": "#794616",
      "--fm-doc-muted": "#635845",
      "--fm-doc-quote-border": "#bb8844",
    });
    expect(shell.dataset.paper).toBe("grid");
    const sheet = shell.querySelector("style")!.sheet!;
    const rules = Array.from(sheet.cssRules) as CSSStyleRule[];
    const palette = rules.find((rule) => rule.selectorText?.startsWith(".shell[data-paper]"))!.style;
    const expected = {
      "--page-bg": "var(--fm-doc-page-bg)",
      "--surface": "color-mix(in srgb, var(--fm-doc-page-bg) 90%, var(--fm-doc-code-surface) 10%)",
      "--surface-strong": "color-mix(in srgb, var(--fm-doc-page-bg) 92%, var(--fm-doc-table-header) 8%)",
      "--text": "var(--fm-doc-ink)",
      "--muted": "var(--fm-doc-muted)",
      "--border": "color-mix(in srgb, var(--fm-doc-ink) 15%, transparent)",
      "--accent": "var(--fm-doc-link-ink)",
      "--accent-soft": "color-mix(in srgb, var(--fm-doc-table-header) 58%, transparent)",
      "--quote": "var(--fm-doc-quote-border)",
      "--code-bg": "var(--fm-doc-code-surface)",
      "--editor-bg": "color-mix(in srgb, var(--fm-doc-code-surface) 88%, var(--fm-doc-page-bg) 12%)",
      "--editor-border": "color-mix(in srgb, var(--fm-doc-ink) 26%, transparent)",
    };
    const normalize = (css: string) => css.replace(/,\s*/g, ", ");
    for (const [key, value] of Object.entries(expected)) expect(normalize(palette.getPropertyValue(key))).toBe(value);
    const css = normalize(rules.map((rule) => rule.cssText).join("\n"));
    expect(css).toContain("color-mix(in srgb, var(--fm-doc-muted) 24%, transparent)");
    expect(css).toContain("radial-gradient(var(--paper-ink)");
    expect(css).toContain("linear-gradient(var(--paper-ink)");
    const dialog = document.body.appendChild(document.createElement("dialog"));
    expect(getComputedStyle(dialog).getPropertyValue("--fm-doc-page-bg")).toBe("#fff9ed");
    expect(() => host.applyTokens({ "--fm-doc-paper-pattern": "dots", "--fm-doc-ink": "red" })).toThrow();
    expect(shell.dataset.paper).toBe("grid");
    host.applyTokens({ "--fm-doc-paper-pattern": "dots", "--fm-doc-page-bg": "#141312" });
    expect(shell.dataset.paper).toBe("dots");
    expect(shell.querySelectorAll("style")).toHaveLength(1);
    expect(getComputedStyle(dialog).getPropertyValue("--fm-doc-page-bg")).toBe("#141312");
    expect(shell.style.getPropertyValue("--fm-doc-quote-border")).toBe("");
    host.applyTokens({});
    expect(shell.hasAttribute("data-paper")).toBe(false);
    expect(shell.style.getPropertyValue("--fm-doc-page-bg")).toBe("");
    expect(getComputedStyle(dialog).getPropertyValue("--fm-doc-page-bg")).toBe("");
    store.dispose();
    expect(shell.querySelector("style")).toBeNull();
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
