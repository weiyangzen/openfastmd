import {
  blockSource,
  escapeHtml,
  renderMarkdown,
  resolveLocalHref,
  sourceLines,
} from "@fastmd/ui-host";
import type {
  DiagramSlot,
  RenderMarkdownOptions,
  RenderMarkdownResult,
} from "@fastmd/ui-host";
import type { BackgroundMode } from "./types";

export { blockSource, escapeHtml, renderMarkdown, resolveLocalHref, sourceLines };
export type { DiagramSlot, RenderMarkdownOptions, RenderMarkdownResult };

export async function renderMarkdownDocument(
  root: HTMLElement,
  markdown: string,
  _backgroundMode: BackgroundMode,
  contentBaseUrl?: string | null,
): Promise<DiagramSlot[]> {
  try {
    const result = renderMarkdown(markdown, {
      baseHref: contentBaseUrl ?? null,
    });
    root.innerHTML = result.html;
    return result.diagramSlots;
  } catch (error) {
    root.innerHTML = `<div class="fallback md-block"><pre>${escapeHtml(markdown)}</pre></div>`;
    console.warn("FastMD shared renderer fallback engaged.", error);
    return [];
  }
}
