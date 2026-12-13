import { describe, expect, it } from "vitest";
import {
  createShellBridge,
  HOST_CAPABILITIES,
  isMacOSWKWebViewRuntime,
  isTauriRuntime,
} from "./bridge";
import {
  blockSource,
  escapeHtml,
  renderMarkdown,
  resolveLocalHref,
  sourceLines,
} from "./markdown";
import {
  applySearchHighlights,
  clearSearchHighlights,
  formatSearchCount,
  renderQuietReaderState,
  setActiveSearchMatch,
  tokenizeDocumentText,
} from "./reader-chrome";

describe("Markdown renderer and fence extraction behavior", () => {
  it("renders ATX headings H1 through H6 in order", () => {
    const md = ["# H1", "## H2", "### H3", "#### H4", "##### H5", "###### H6"].join("\n\n");
    const { html } = renderMarkdown(md);
    for (let level = 1; level <= 6; level += 1) {
      expect(html).toContain(`<h${level}`);
      expect(html).toContain(`H${level}</h${level}>`);
    }
  });

  it("renders emphasis, strong, inline code, and strikethrough spans", () => {
    const { html } = renderMarkdown("Use *italic*, **bold**, `code`, and ~~removed~~ text.");
    expect(html).toContain("<em>italic</em>");
    expect(html).toContain("<strong>bold</strong>");
    expect(html).toContain("<code>code</code>");
    expect(html).toContain("<s>removed</s>");
  });

  it("renders ordered lists, unordered lists, and nested blockquotes", () => {
    const md = ["- alpha", "- beta", "", "1. first", "2. second", "", "> quoted line"].join("\n");
    const { html } = renderMarkdown(md);
    expect(html).toContain("<ul>");
    expect(html).toContain("<ol>");
    expect(html).toContain("<blockquote>");
    expect(html).toContain("quoted line");
  });

  it("renders GitHub-style tables with header and body cells", () => {
    const md = ["| Key | Value |", "| --- | --- |", "| mode | offline |"].join("\n");
    const { html } = renderMarkdown(md);
    expect(html).toContain("<table>");
    expect(html).toContain("<th>Key</th>");
    expect(html).toContain("<td>offline</td>");
  });

  it("renders task list checkboxes for checked and unchecked items", () => {
    const md = ["- [x] done item", "- [ ] pending item"].join("\n");
    const { html } = renderMarkdown(md);
    expect(html).toContain('type="checkbox"');
    expect(html).toContain("checked");
    expect(html).toContain("done item");
    expect(html).toContain("pending item");
  });

  it("renders markdown footnotes with reference and backlink", () => {
    const md = ["Claim[^1].", "", "[^1]: Footnote body."].join("\n");
    const { html } = renderMarkdown(md);
    expect(html).toContain("Footnote body.");
    expect(html).toContain("footnote");
  });

  it("renders inline and display KaTeX equations without remote assets", () => {
    const md = ["Inline $a^2 + b^2 = c^2$ math.", "", "$$", "\\sum_{i=1}^{n} i", "$$"].join("\n");
    const { html } = renderMarkdown(md);
    expect(html).toContain("katex");
    expect(html).not.toContain("https://");
  });

  it("preserves CJK headings and body paragraphs verbatim", () => {
    const md = "# 架构总览\n\n离线优先的本地 Markdown 预览器。";
    const { html } = renderMarkdown(md);
    expect(html).toContain("架构总览");
    expect(html).toContain("离线优先的本地 Markdown 预览器。");
  });

  it("escapes raw script, iframe, and inline event handler HTML tags", () => {
    const md = [
      '<script>window.__xss = 1;</script>',
      '<iframe src="https://evil.example"></iframe>',
      '<img src="x" onerror="window.__xss = 2">',
    ].join("\n\n");
    const { html } = renderMarkdown(md);
    const host = document.createElement("div");
    host.innerHTML = html;
    expect(host.querySelector("script")).toBeNull();
    expect(host.querySelector("iframe")).toBeNull();
    expect(host.querySelector("img")).toBeNull();
  });

  it("escapes HTML special characters in escapeHtml helper", () => {
    expect(escapeHtml(`<a href="x">&'test'</a>`)).toBe(
      "&lt;a href=&quot;x&quot;&gt;&amp;'test'&lt;/a&gt;",
    );
  });

  it("resolves relative paths under baseHref and preserves absolute schemes", () => {
    expect(resolveLocalHref("img/chart.svg", "fastmd-local://doc/")).toBe(
      "fastmd-local://doc/img/chart.svg",
    );
    expect(resolveLocalHref("./notes.md", "fastmd-local://doc/sub/")).toBe(
      "fastmd-local://doc/sub/notes.md",
    );
    expect(resolveLocalHref("https://example.org/spec", "fastmd-local://doc/")).toBe(
      "https://example.org/spec",
    );
    expect(resolveLocalHref("#heading", "fastmd-local://doc/")).toBe("#heading");
    expect(resolveLocalHref("mailto:test@example.org", "fastmd-local://doc/")).toBe(
      "mailto:test@example.org",
    );
  });

  it("returns original href when baseHref is absent or blank", () => {
    expect(resolveLocalHref("media/pic.png", undefined)).toBe("media/pic.png");
    expect(resolveLocalHref("media/pic.png", "")).toBe("media/pic.png");
  });

  it("does not emit diagram slots for ordinary non-diagram code fences", () => {
    const md = ["```rust", "fn main() {}", "```", "", "```json", '{"ok":true}', "```"].join("\n");
    const rendered = renderMarkdown(md);
    expect(rendered.diagramSlots).toEqual([]);
    expect(rendered.html).toContain("fn");
    expect(rendered.html).toContain("main");
  });

  it("extracts mermaid and mallard diagram slots with accurate line spans", () => {
    const md = [
      "# Diagrams",
      "",
      "```mermaid",
      "flowchart LR",
      "  A --> B",
      "```",
      "",
      "```mallard",
      "agentGraph",
      "  planner --> worker",
      "```",
    ].join("\n");
    const rendered = renderMarkdown(md);
    expect(rendered.diagramSlots.map((s) => s.lang)).toEqual(["mermaid", "mallard"]);
    expect(rendered.diagramSlots[0].source).toContain("A --> B");
    expect(rendered.diagramSlots[1].source).toContain("planner --> worker");
    expect(rendered.diagramSlots[0].startLine).toBeLessThan(rendered.diagramSlots[1].startLine);
  });

  it("handles empty and whitespace-only markdown without throwing", () => {
    const empty = renderMarkdown("");
    const blanks = renderMarkdown("   \n\t\n  ");
    expect(empty.diagramSlots).toEqual([]);
    expect(blanks.diagramSlots).toEqual([]);
  });

  it("splits CRLF and LF inputs consistently in sourceLines and blockSource", () => {
    const raw = "line1\r\nline2\nline3";
    expect(sourceLines(raw)).toEqual(["line1", "line2", "line3"]);
    expect(blockSource(raw, 1, 3)).toBe("line2\nline3");
  });
});

describe("Reader chrome search, highlight, and redaction behavior", () => {
  it("formats zero, middle, and final search match indices", () => {
    expect(formatSearchCount(0, 0)).toBe("0 of 0");
    expect(formatSearchCount(0, 1)).toBe("1 of 1");
    expect(formatSearchCount(2, 5)).toBe("3 of 5");
  });

  it("tokenizes mixed Latin, digits, and CJK text consistently", () => {
    expect(tokenizeDocumentText("FastMD v2 预览-测试!")).toEqual(["fastmd", "v2", "预览", "测试"]);
    expect(tokenizeDocumentText("   ")).toEqual([]);
  });

  it("matches search queries case-insensitively and ignores diagram toolbar text", () => {
    const root = document.createElement("div");
    root.innerHTML =
      '<p>Spec SPEC spec.</p><div class="diagram-card-bar">spec</div>';
    const matches = applySearchHighlights(root, "spec");
    expect(matches.length).toBe(3);
    setActiveSearchMatch(matches, 1);
    expect(matches[1].classList.contains("is-active")).toBe(true);
    expect(matches[0].classList.contains("is-active")).toBe(false);
    clearSearchHighlights(root);
    clearSearchHighlights(root);
    expect(root.querySelectorAll("mark").length).toBe(0);
  });

  it("redacts POSIX and Windows home directory prefixes in quiet error states", () => {
    const el = document.createElement("div");
    renderQuietReaderState(el, {
      kind: "missing",
      displayName: "notes.md",
      redactedPath: "/Users/alice/projects/notes.md",
    });
    expect(el.textContent).not.toContain("/Users/alice");
    expect(el.textContent).toContain("notes.md");

    renderQuietReaderState(el, {
      kind: "error",
      message: "Failed to read C:\\Users\\bob\\docs\\readme.md",
    });
    expect(el.textContent).not.toContain("C:\\Users\\bob");
  });
});

describe("Shell bridge runtime detection and fallback defaults", () => {
  it("reports false for native Tauri and WKWebView runtimes in plain jsdom", () => {
    expect(isTauriRuntime()).toBe(false);
    expect(isMacOSWKWebViewRuntime()).toBe(false);
  });

  it("exposes offline-safe default host capabilities", () => {
    expect(HOST_CAPABILITIES).toEqual([
      "loadDocument",
      "saveDocument",
      "appData",
      "recentLedger",
    ]);
    expect(Object.isFrozen(HOST_CAPABILITIES)).toBe(true);
  });

  it("creates a non-throwing fallback bridge when running outside native shells", async () => {
    const bridge = createShellBridge();
    expect(bridge.hasEndpoint).toBe(false);
    expect(bridge.client).toBeNull();
    expect(await bridge.loadDocument("doc-1")).toBeNull();
    expect(await bridge.recentLedger()).toBeNull();
    bridge.dispose();
  });

  it("allows closing a fallback bridge gracefully without host errors", async () => {
    const bridge = createShellBridge();
    await expect(bridge.requestPreviewClose("escape")).resolves.toBeUndefined();
    await expect(bridge.setEditingState(false)).resolves.toBeUndefined();
    bridge.dispose();
  });
});
