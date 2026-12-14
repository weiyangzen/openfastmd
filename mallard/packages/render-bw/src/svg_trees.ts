import { renderDiagramToSvg } from './svg_topologies.ts';
import type { MonochromePalette } from './svg_primitives.ts';
import type { TreeIR, BehaviorTreeIR, SearchTreeIR } from '@mallard/core';
export function renderTreeSvg(ir: TreeIR, palette: MonochromePalette) {
  return renderDiagramToSvg(ir, { polarity: palette.polarity });
}
export function renderBehaviorTreeSvg(ir: BehaviorTreeIR, palette: MonochromePalette) {
  return renderDiagramToSvg(ir, { polarity: palette.polarity });
}
export function renderSearchTreeSvg(ir: SearchTreeIR, palette: MonochromePalette) {
  return renderDiagramToSvg(ir, { polarity: palette.polarity });
}
