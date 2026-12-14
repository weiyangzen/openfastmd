import { applySourcePatch, createLinkageMap, type SourcePatch } from '@mallard/canvas-contract';
import { parse, sourceIndex } from '@mallard/dialect-math';
import {
  numeric,
  projectMarkov,
  requireMath,
  sha256Hex,
  compensatedSum,
  type At,
  type MarkovIR,
} from '@mallard/core';

export function markovLinkage(ir: MarkovIR, order?: readonly string[]) {
  const projection = projectMarkov(ir, order);
  const linkage = createLinkageMap(projection.cells.flat());
  const byId = new Map(ir.edges.map((e) => [e.id, e]));
  return {
    ...projection,
    ...linkage,
    selectEdge(id: string) {
      const edge = byId.get(id);
      return edge ? { cell: linkage.cellOfEdge(id), spans: [edge.span] } : null;
    },
  };
}

export type MarkovCellEdit = {
  rowId: string;
  colId: string;
  weight: number;
  create?: boolean;
  probabilities?: Readonly<Record<string, string>>;
};
export type MarkovSnapshot = { source: string; epoch: number; writable: boolean };

/** Produce a single fence-local patch. The caller commits only if the same epoch remains current. */
export function stageMarkovPatch(
  ir: At<MarkovIR>,
  edits: readonly MarkovCellEdit[],
  snapshot: MarkovSnapshot,
  expectedEpoch: number,
) {
  const source = sourceIndex(ir)?.source;
  requireMath(snapshot.writable, 'E_MATH_READ_ONLY', 'Read-only fence');
  requireMath(
    source !== undefined && snapshot.epoch === expectedEpoch && snapshot.source === source,
    'E_MATH_STALE',
    'Source changed',
  );
  requireMath(edits.length > 0 && edits.length <= 512, 'E_MATH_LIMIT', 'Invalid change count');
  const seen = new Set<string>(),
    ids = new Set([...ir.states, ...ir.edges].map((item) => item.id));
  const positions = new Map(ir.states.map((s, i) => [s.id, i]));
  const { cells } = projectMarkov(ir);
  const edges = new Map(ir.edges.map((e) => [e.id, e]));
  const replacements: { start: number; end: number; value: string }[] = [];
  const additions: string[] = [];
  let next = 1;
  for (const edit of edits) {
    const { rowId, colId, weight, probabilities } = edit;
    const key = rowId + ':' + colId;
    requireMath(!seen.has(key), 'E_MATH_DUPLICATE', 'Repeated cell');
    seen.add(key);
    const i = positions.get(rowId),
      j = positions.get(colId);
    requireMath(i !== undefined && j !== undefined, 'E_MATH_REF', 'Unknown state');
    requireMath(weight >= 0 && weight <= 1 && Number.isFinite(weight), 'E_MARKOV_PROB', 'Invalid cell weight');
    const { edgeIds } = cells[i][j];
    if (!edgeIds.length) {
      requireMath(edit.create && !probabilities, 'E_MATH_REF', 'Explicit create required');
      while (ids.has('e' + next)) next++;
      const id = 'e' + next++;
      ids.add(id);
      additions.push('edge ' + id + ': ' + rowId + ' -> ' + colId + ' p=' + weight);
      continue;
    }
    requireMath(!edit.create, 'E_MATH_DUPLICATE', 'Existing transition');
    requireMath(
      probabilities ? Object.keys(probabilities).length === edgeIds.length : edgeIds.length === 1,
      'E_MARKOV_PROB',
      'Supply one probability per parallel edge',
    );
    const weights = edgeIds.map((id) => {
      const edge = edges.get(id)!;
      const value =
        probabilities && Object.hasOwn(probabilities, id)
          ? probabilities[id]
          : probabilities
            ? undefined
            : String(weight);
      requireMath(typeof value === 'string', 'E_MARKOV_PROB', 'Missing edge probability');
      const v = numeric(value, edge.pSpan);
      requireMath(v >= 0 && v <= 1, 'E_MARKOV_PROB', 'Probability outside [0,1]', edge.pSpan);
      replacements.push({ start: edge.pSpan.start.offset, end: edge.pSpan.end.offset, value });
      return v;
    });
    requireMath(
      Math.abs(compensatedSum(weights) - weight) <= 1e-12,
      'E_MARKOV_PROB',
      'Parallel probabilities disagree',
    );
  }
  let updated = source;
  for (const { start, end, value } of replacements.sort((a, b) => b.start - a.start))
    updated = updated.slice(0, start) + value + updated.slice(end);
  if (additions.length) {
    const eol = source.includes('\r\n') ? '\r\n' : '\n';
    const terminal = source.endsWith('\n');
    updated += (terminal ? '' : eol) + additions.join(eol) + (terminal ? eol : '');
  }
  const result = parse(updated);
  const err = result.diagnostics.find((d) => d.severity === 'error');
  requireMath(
    result.ir.type === 'markovChain' && !err,
    err?.code ?? 'E_MATH_SYNTAX',
    err?.message ?? 'Invalid Markov update',
  );
  const before = source.split('\n'),
    after = updated.split('\n');
  let first = 0,
    tail = 0;
  while (first < before.length && before[first] === after[first]) first++;
  while (tail < before.length - first && before[before.length - 1 - tail] === after[after.length - 1 - tail])
    tail++;
  const patch: SourcePatch = {
    startLine: first + 1,
    endLine: before.length - tail + 1,
    lines: after.slice(first, after.length - tail),
  };
  requireMath(applySourcePatch(source, patch) === updated, 'E_MATH_STALE', 'Patch mismatch');
  return {
    patch,
    source: updated,
    ir: result.ir,
    epoch: expectedEpoch,
    sourceDigest: sha256Hex(source),
    projection: markovLinkage(result.ir),
  };
}
