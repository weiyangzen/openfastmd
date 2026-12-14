export type { HostCapability, HostClient } from './capabilities.ts';
export { createHostClient, HOST_CAPABILITIES } from './capabilities.ts';

export type { DiagramSlot, RenderMarkdownOptions, RenderMarkdownResult } from './markdown.ts';
export {
  blockSource,
  escapeHtml,
  renderMarkdown,
  tokenizeMarkdown,
  extractDiagramFenceInventory,
  resolveLocalHref,
  sourceLines,
} from './markdown.ts';
export { prepareReader, highlightCode } from './markdown.ts';
