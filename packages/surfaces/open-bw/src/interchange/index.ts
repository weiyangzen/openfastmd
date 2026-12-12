export type {
  ClosedMetadataSummary,
  DiagramFenceSpec,
  FenceByteMismatch,
  FencePreservationReport,
  MarkdownBlockTarget,
  OpenBWInterchangeViewerOptions,
  OpenBWMountedSlotHandle,
  OpenBWSlotSummary,
  OpenBWToolbarActionDescriptor,
  OpenBWToolbarActionId,
  OpenBWToolbarRenderOptions,
  OpenDocumentReport,
  ProseEditResult,
  ToolbarActionOutcome,
} from './types.ts';

export {
  copySource,
  describeToolbarActions,
  OPEN_BW_TOOLBAR_ACTIONS,
  renderOpenBWToolbarHtml,
  toolbarActions,
  viewMatrixTable,
} from './actions.ts';

export {
  applyProseEditPreservingFences,
  inspectClosedMetadata,
  resolveMarkdownBlockTarget,
  verifyFenceBytesPreserved,
} from './metadata.ts';

export {
  createOpenBWInterchangeViewer,
  OpenBWInterchangeViewer,
} from './viewer.ts';
