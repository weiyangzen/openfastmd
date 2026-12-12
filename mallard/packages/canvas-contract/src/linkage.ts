import type { SourceSpan } from '@mallard/spec';
import type { LinkageCell, LinkageEvent, LinkageMap } from './types.ts';

function cloneSpan(span: SourceSpan): SourceSpan {
  return {
    start: { ...span.start },
    end: { ...span.end },
  };
}

/**
 * Index `{ rowId, colId, edgeIds, spans }[]` for O(1) cell <-> edge <-> source span linkage.
 */
export function createLinkageMap(cells: readonly LinkageCell[]): LinkageMap {
  const byRow = new Map<string, Map<string, { edgeIds: string[]; spans: SourceSpan[] }>>();
  const edgeToCell = new Map<string, { rowId: string; colId: string }>();

  for (const cell of cells) {
    let cols = byRow.get(cell.rowId);
    if (!cols) {
      cols = new Map();
      byRow.set(cell.rowId, cols);
    }
    let entry = cols.get(cell.colId);
    if (!entry) {
      entry = { edgeIds: [], spans: [] };
      cols.set(cell.colId, entry);
    }
    for (const edgeId of cell.edgeIds) {
      entry.edgeIds.push(edgeId);
      if (!edgeToCell.has(edgeId)) {
        edgeToCell.set(edgeId, { rowId: cell.rowId, colId: cell.colId });
      }
    }
    for (const span of cell.spans) {
      entry.spans.push(cloneSpan(span));
    }
  }

  return {
    select(rowId: string, colId: string): LinkageEvent[] {
      const entry = byRow.get(rowId)?.get(colId);
      if (!entry) {
        return [
          { type: 'highlightEdges', edgeIds: [] },
          { type: 'highlightSourceSpans', spans: [] },
        ];
      }
      return [
        { type: 'highlightEdges', edgeIds: [...entry.edgeIds] },
        { type: 'highlightSourceSpans', spans: entry.spans.map(cloneSpan) },
      ];
    },

    cellOfEdge(edgeId: string): { rowId: string; colId: string } | null {
      const hit = edgeToCell.get(edgeId);
      return hit ? { rowId: hit.rowId, colId: hit.colId } : null;
    },
  };
}
