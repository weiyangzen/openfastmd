import { validate, type MatrixIR } from '@mallard/core';
import { budget, box, measure, run, geometry } from '../core/metrics.ts';
import { Plan } from '../core/plan.ts';
import type { Cell } from '../core/types.ts';

export function matrixPanel(
  plan: Plan,
  m: MatrixIR,
  x = 28,
  labels = new Map<string, string>(),
  totals?: number[],
) {
  const cols = m.cols ?? m.rows,
    rows = m.rows;
  budget(cols.length * rows.length <= 4096);
  geometry(cols.length && rows.length && !validate(m).some((d) => d.severity === 'error'), 'Invalid matrix');
  const name = (k: string) => labels.get(k) ?? k;
  const rowWidth = Math.max(...rows.map((k) => measure(name(k)))) + 32;
  const width = Math.max(
    64,
    ...cols.map((k) => measure(name(k)) + 24),
    ...m.values.flat().map((n) => measure(String(n), 'mono') + 20),
  );
  const height = 40,
    start = x + rowWidth,
    top = 100;
  const transition = m.kind === 'transition';
  const cells: Cell[] = [];
  const rowLabels = rows.map((k, i) => run(name(k), start - 16, top + i * height + 25, 'math', 'end'));
  const colLabels = cols.map((k, j) => run(name(k), start + (j + 0.5) * width, top - 18));
  for (let i = 0; i < rows.length; i++) {
    for (let j = 0; j < cols.length; j++) {
      const value = m.values[i][j],
        left = start + j * width,
        y = top + i * height;
      const ref = { rowId: rows[i], colId: cols[j] },
        label = run(String(value), left + width / 2, y + 5 + height / 2, 'mono');
      cells.push({
        ref,
        box: box(left, y, width, height),
        value,
        label,
        ink: value === 0 ? 'muted' : value < 0 ? 'danger' : 'primary',
        edgeIds: m.edgeIds?.[i]?.[j] ?? [],
        hit: { cellRef: ref, tab: cells.length, label: rows[i] + ' → ' + cols[j] + ' ' + value },
      });
    }
    if (totals)
      plan.glyph(
        run('Σ ' + totals[i], start + cols.length * width + 18, top + i * height + 25, 'mono', 'start'),
        'secondary',
      );
  }
  const bounds = box(x, 56, rowWidth + width * cols.length + 2, top - 54 + height * rows.length);
  plan.add('matrixGrid', 'surfaces', bounds, { rows: rowLabels, cols: colLabels, cells });
  const cycle = m.kind === 'dsm' && m.values.some((row, i) => row.some((v, j) => j < i && v !== 0));
  plan.glyph(run((transition ? 'P' : m.kind) + (cycle ? ' [CYCLE]' : ''), x, 36, 'title', 'start'));
}
export function compileMatrixScene(ir: MatrixIR) {
  const plan = new Plan();
  matrixPanel(plan, ir);
  return plan.finish(ir.kind === 'transition' ? 'Transition matrix P' : 'Matrix');
}
