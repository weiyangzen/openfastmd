export type {
  DiagnosticCardOptions,
  MatrixTableOptions,
  OpenBWDiagramSurfaceOptions,
  ParsedSurfaceFence,
  RenderOpenBWFenceOptions,
  RenderOpenBWFenceResult,
} from './types.ts';

export {
  buildMonochromeThemeVariables,
  escapeHtml,
  sanitizeMonochromeMarkup,
  wrapMonochromeContainer,
} from './theme.ts';

export { renderDiagnosticCardHtml, selectCardDiagnostics } from './diagnostics_card.ts';

export {
  parseFenceForSurface,
  renderOpenBWFence,
  renderOpenBWMatrixTable,
  TOPOLOGY_IR_TYPES,
  toMatrixIrForSurface,
} from './render_pipeline.ts';

export { createOpenBWDiagramSurface, OpenBWDiagramSurfaceAdapter } from './surface.ts';
