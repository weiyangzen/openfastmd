export type { HostCapability, HostClient } from './capabilities.ts';
export { createHostClient, HOST_CAPABILITIES } from './capabilities.ts';

export type {
  DiagramSlot,
  RenderMarkdownOptions,
  RenderMarkdownResult,
} from './markdown.ts';
export {
  blockSource,
  escapeHtml,
  renderMarkdown,
  resolveLocalHref,
  sourceLines,
} from './markdown.ts';
