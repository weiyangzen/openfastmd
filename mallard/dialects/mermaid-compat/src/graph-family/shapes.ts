export const VALID_V11_SHAPES: ReadonlySet<string> = new Set([
  // Documented v11 shapes + aliases (all lowercase, no underscores)
  'rect', 'proc', 'process', 'rectangle',
  'rounded', 'event',
  'stadium', 'terminal', 'pill',
  'fr-rect', 'subprocess', 'subproc', 'framed-rectangle', 'subroutine',
  'cyl', 'db', 'database', 'cylinder',
  'circle', 'circ',
  'bang',
  'cloud',
  'diam', 'decision', 'diamond', 'question',
  'hex', 'hexagon', 'prepare',
  'lean-r', 'lean-right', 'in-out',
  'lean-l', 'lean-left', 'out-in',
  'trap-b', 'priority', 'trapezoid-bottom', 'trapezoid',
  'trap-t', 'manual', 'trapezoid-top', 'inv-trapezoid',
  'dbl-circ', 'double-circle', 'doublecircle',
  'text',
  'notch-rect', 'card', 'notched-rectangle',
  'lin-rect', 'lined-rectangle', 'lined-process', 'lin-proc', 'shaded-process',
  'sm-circ', 'start', 'small-circle',
  'fr-circ', 'stop', 'framed-circle',
  'fork', 'join',
  'hourglass', 'collate',
  'brace', 'comment', 'brace-l', 'brace-r', 'braces',
  'bolt', 'com-link', 'lightning-bolt',
  'doc', 'document',
  'delay', 'half-rounded-rectangle',
  'h-cyl', 'das', 'horizontal-cylinder',
  'lin-cyl', 'disk', 'lined-cylinder',
  'curv-trap', 'curved-trapezoid', 'display',
  'div-rect', 'div-proc', 'divided-rectangle', 'divided-process',
  'tri', 'extract', 'triangle',
  'win-pane', 'internal-storage', 'window-pane',
  'f-circ', 'junction', 'filled-circle',
  'notch-pent', 'loop-limit', 'notched-pentagon',
  'flip-tri', 'manual-file', 'flipped-triangle',
  'sl-rect', 'manual-input', 'sloped-rectangle',
  'docs', 'documents', 'st-doc', 'stacked-document',
  'st-rect', 'procs', 'processes', 'stacked-rectangle',
  'bow-rect', 'stored-data', 'bow-tie-rectangle',
  'cross-circ', 'summary', 'crossed-circle',
  'tag-doc', 'tagged-document',
  'tag-rect', 'tagged-rectangle', 'tag-proc', 'tagged-process',
  'flag', 'paper-tape',
  'odd',
  'lin-doc', 'lined-document',
  // Undocumented internal lowercase shapes accepted by isValidShape
  'state', 'choice', 'note', 'anchor', 'icon',
]);

export function isValidFlowchartShapeName(name: string): boolean {
  if (!name || name !== name.toLowerCase() || name.includes('_')) {
    return false;
  }
  return VALID_V11_SHAPES.has(name);
}

export interface ClassicShapeDelimiters {
  shape: string;
  open: string;
  close: string;
}

export const CLASSIC_SHAPE_TABLE: readonly ClassicShapeDelimiters[] = [
  { shape: 'doublecircle', open: '(((', close: ')))' },
  { shape: 'circle', open: '((', close: '))' },
  { shape: 'stadium', open: '([', close: '])' },
  { shape: 'subroutine', open: '[[', close: ']]' },
  { shape: 'cylinder', open: '[(', close: ')]' },
  { shape: 'hexagon', open: '{{', close: '}}' },
  { shape: 'lean_right', open: '[/', close: '/]' },
  { shape: 'lean_left', open: '[\\', close: '\\]' },
  { shape: 'trapezoid', open: '[/', close: '\\]' },
  { shape: 'inv_trapezoid', open: '[\\', close: '/]' },
  { shape: 'rect', open: '[', close: ']' },
  { shape: 'rounded', open: '(', close: ')' },
  { shape: 'diamond', open: '{', close: '}' },
  { shape: 'odd', open: '>', close: ']' },
];

export const DELIMS_BY_SHAPE: ReadonlyMap<string, ClassicShapeDelimiters> = new Map(
  CLASSIC_SHAPE_TABLE.map((entry) => [entry.shape, entry]),
);

export function formatFlowchartLabel(
  label: string,
  labelType: 'text' | 'markdown' | undefined,
  quoted: boolean | undefined,
): string {
  if (labelType === 'markdown') {
    const escaped = label.replace(/\\/g, '\\\\').replace(/`/g, '\\`');
    return `"\`${escaped}\`"`;
  }
  if (quoted || /["()[\]{}<>|;\\/\n]/.test(label) || /^\s|\s$/.test(label) || label === '') {
    const escaped = label.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    return `"${escaped}"`;
  }
  return label;
}
