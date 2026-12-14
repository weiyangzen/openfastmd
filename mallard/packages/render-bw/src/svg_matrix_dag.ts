import { renderDiagramToSvg } from './svg_topologies.ts';
import type { MonochromePalette } from './svg_primitives.ts';
import type { GraphIR, DagIR, MatrixIR } from '@mallard/core';
export function renderGraphSvg(ir: GraphIR, palette: MonochromePalette) {
  return renderDiagramToSvg(ir, { polarity: palette.polarity });
}
export function renderDagSvg(ir: DagIR, palette: MonochromePalette) {
  return renderDiagramToSvg(ir, { polarity: palette.polarity });
}
export function renderMatrixSvg(ir: MatrixIR, palette: MonochromePalette) {
  return renderDiagramToSvg(ir, { polarity: palette.polarity });
}
