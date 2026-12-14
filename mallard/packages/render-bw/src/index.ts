export { chromaPostPass, hasZeroChroma, neutralizeCssValue } from './chroma.ts';
export type { MonochromePalette, Polarity } from './svg_primitives.ts';
export { DARK_PALETTE, getPalette, LIGHT_PALETTE } from './svg_primitives.ts';
export type { RenderSvgOptions } from './svg_topologies.ts';
export { isSupportedSvgIr, renderSvg } from './svg_topologies.ts';
export type { RenderMatrixHtmlOptions } from './matrix_html.ts';
export { renderMatrixHtml } from './matrix_html.ts';
export type {
  MermaidLike,
  PreparedMermaidSource,
  RenderMermaidOptions,
} from './upstream_adapter.ts';
export { prepareUpstreamMermaid, renderMermaid } from './upstream_adapter.ts';
export type { CliEnv } from './cli.ts';
export { runCli } from './cli.ts';
export { renderDiagramToSvg, renderMathToSvg, renderSceneToSvg } from './svg_topologies.ts'
export { bwRegistry, BW_REGISTRY, type BWContext } from './bw_registry.ts'
