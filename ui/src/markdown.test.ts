import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { PreviewShellApp } from "./app";
import { demoBootstrapPayload } from "./fixtures";
import { renderMarkdown } from "./markdown";

const FIXTURES_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../../Tests/Fixtures/Markdown");

function loadMarkdownFixture(name: string): string {
  return readFileSync(resolve(FIXTURES_DIR, name), "utf8");
}

let app: PreviewShellApp | null = null;
const flush = () => new Promise((resolveDone) => setTimeout(resolveDone, 0));

function mountFixture(
  markdown: string,
  overrides: Partial<typeof demoBootstrapPayload.shellState> = {},
): PreviewShellApp {
  document.body.innerHTML = '<div id="app"></div>';
  const container = document.getElementById("app") as HTMLElement;
  app = new PreviewShellApp(container, {
    ...demoBootstrapPayload,
    shellState: {
      ...demoBootstrapPayload.shellState,
      ...overrides,
      markdown,
    },
  });
  return app;
}

describe("Migrated macOS renderer fixture and baseHref intents", () => {
  afterEach(() => {
    app?.destroy();
    app = null;
    document.body.innerHTML = "";
  });

  it("resolves local relative media and links under baseHref while keeping raw video tags inert", async () => {
    const md = [
      "![Pipeline](media/pipeline.svg)",
      "",
      "[Notes](./media/notes.txt)",
      "",
      "<video></video>",
    ].join("\n");

    const { html } = renderMarkdown(md, {
      baseHref: "fastmd-local://doc/",
    });
    expect(html).toContain('src="fastmd-local://doc/media/pipeline.svg"');
    expect(html).toContain('href="fastmd-local://doc/media/notes.txt"');

    mountFixture(md, {
      documentTitle: "media.md",
      contentBaseUrl: "file:///Users/example/Docs/Markdown/",
    });
    await flush();

    const img = document.querySelector<HTMLImageElement>('[data-role="render-root"] img');
    const link = document.querySelector<HTMLAnchorElement>('[data-role="render-root"] a');
    expect(img?.getAttribute("src")).toBe("file:///Users/example/Docs/Markdown/media/pipeline.svg");
    expect(link?.getAttribute("href")).toBe("file:///Users/example/Docs/Markdown/media/notes.txt");
    expect(document.querySelector('[data-role="render-root"] video')).toBeNull();
    expect(document.querySelector('[data-role="render-root"]')?.textContent).toContain("<video></video>");
  });

  it("renders basic.md fixture with title, inline code, external link, and Swift code block", async () => {
    const basicMd = loadMarkdownFixture("basic.md");
    mountFixture(basicMd, { documentTitle: "basic.md" });
    await flush();

    expect(document.querySelector('[data-role="doc-title"]')?.textContent).toBe("basic.md");
    const root = document.querySelector('[data-role="render-root"]') as HTMLElement;
    expect(root.textContent).toContain("FastMD Smoke Fixture");
    expect(root.querySelector("code")?.textContent).toContain("inline code");
    expect(root.querySelector('a[href="https://example.com"]')).not.toBeNull();
    expect(root.textContent).toContain('print("FastMD")');
  });

  it("renders rich-preview.md fixture with tier 3 width, KaTeX, task lists, footnotes, inert raw HTML, diagram slots, and inline edit", async () => {
    const richMd = loadMarkdownFixture("rich-preview.md");
    const rendered = renderMarkdown(richMd);
    expect(rendered.diagramSlots.map((slot) => slot.lang)).toEqual([
      "mermaid",
      "mermaid",
      "mermaid",
    ]);

    mountFixture(richMd, {
      documentTitle: "rich-preview.md",
      selectedWidthTierIndex: 3,
    });
    await flush();

    expect(document.querySelector("#width-label")?.textContent).toBe("← 4/4 →");
    expect((document.querySelector(".shell") as HTMLElement)?.dataset.widthTierPx).toBe("1920");

    const root = document.querySelector('[data-role="render-root"]') as HTMLElement;
    expect(root.querySelectorAll(".diagram-slot").length).toBe(3);
    expect(root.querySelectorAll(".katex").length).toBeGreaterThanOrEqual(4);
    expect(root.querySelector(".katex-display")).not.toBeNull();
    expect(root.querySelectorAll('input[type="checkbox"]').length).toBe(3);
    expect(root.querySelector(".footnotes")).not.toBeNull();
    expect(root.querySelector("table")).not.toBeNull();
    expect(root.querySelector("details, video")).toBeNull();
    expect(root.textContent).toContain("<details open>");

    const firstBlock = root.querySelector(".md-block");
    firstBlock?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    await flush();
    expect(document.body.textContent).toContain("Double-click returned this rendered block to raw Markdown.");
  });

  it("preserves UTF-8 CJK text and default width tiers from cjk.md fixture", async () => {
    const cjkMd = loadMarkdownFixture("cjk.md");
    mountFixture(cjkMd, { documentTitle: "cjk.md" });
    await flush();

    const root = document.querySelector('[data-role="render-root"]') as HTMLElement;
    expect(root.textContent).toContain("中文预览");
    expect(root.textContent).toContain("UTF-8 Markdown 内容");
    expect(root.querySelectorAll("li").length).toBe(2);
    expect(demoBootstrapPayload.shellState.widthTiers).toEqual([560, 960, 1440, 1920]);
  });
});
