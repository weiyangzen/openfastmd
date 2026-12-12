import type {
  CanvasOperation,
  HeaderCanvasOperation,
  MallardCanvasState,
  MallardHeaderMeta,
  MallardStyleHint,
  NodeCoordTuple,
} from './types.ts';

export const HEADER_CANVAS_OPS = Object.freeze([
  'moveNode',
  'setCollapsed',
  'setStyle',
  'setView',
  'reorderAxis',
] as const);

export const BODY_CANVAS_OPS = Object.freeze([
  'editCell',
  'relabel',
  'reconnect',
] as const);

const HEADER_OP_SET = new Set<string>(HEADER_CANVAS_OPS);

function notHeaderOpError(opName: string): Error & { code: string } {
  const err = new Error(
    `Canvas operation "${opName}" mutates diagram body and is refused by applyCanvasOperation.`,
  ) as Error & { code: string };
  err.code = 'E_NOT_A_HEADER_OP';
  return err;
}

function cloneNodes(
  nodes: Readonly<Record<string, NodeCoordTuple>> | undefined,
): Record<string, NodeCoordTuple> {
  const next: Record<string, NodeCoordTuple> = {};
  if (!nodes) return next;
  for (const key of Object.keys(nodes)) {
    const coords = nodes[key];
    Object.defineProperty(next, key, {
      value: [coords[0], coords[1]] as NodeCoordTuple,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return next;
}

function cloneCanvas(canvas: MallardCanvasState | undefined): MallardCanvasState {
  const next: MallardCanvasState = {};
  if (!canvas) return next;
  if (canvas.nodes !== undefined) next.nodes = cloneNodes(canvas.nodes);
  if (canvas.collapsed !== undefined) next.collapsed = [...canvas.collapsed];
  if (canvas.matrixOrder !== undefined) next.matrixOrder = [...canvas.matrixOrder];
  return next;
}

function cloneMeta(meta: MallardHeaderMeta | null | undefined): MallardHeaderMeta {
  if (!meta) return {};
  const next: MallardHeaderMeta = { ...meta };
  if (meta.style !== undefined) {
    next.style = { ...meta.style };
  }
  if (meta.canvas !== undefined) {
    next.canvas = cloneCanvas(meta.canvas);
  }
  return next;
}

/** Return true when `op` is a header-level canvas operation. */
export function isHeaderCanvasOperation(op: CanvasOperation): op is HeaderCanvasOperation {
  return Boolean(op && typeof op.op === 'string' && HEADER_OP_SET.has(op.op));
}

/**
 * Pure non-mutating reducer over the `mallard:` header metadata object.
 * Body-mutating operations throw `err.code = 'E_NOT_A_HEADER_OP'`.
 */
export function applyCanvasOperation(
  meta: MallardHeaderMeta | null | undefined,
  op: CanvasOperation,
): MallardHeaderMeta {
  if (!isHeaderCanvasOperation(op)) {
    throw notHeaderOpError(String((op as { op?: unknown } | null)?.op ?? 'unknown'));
  }

  const next = cloneMeta(meta);

  switch (op.op) {
    case 'moveNode': {
      const canvas = next.canvas ?? {};
      const nodes = cloneNodes(canvas.nodes);
      Object.defineProperty(nodes, op.nodeId, {
        value: [op.x, op.y] as NodeCoordTuple,
        enumerable: true,
        writable: true,
        configurable: true,
      });
      next.canvas = { ...canvas, nodes };
      return next;
    }

    case 'setCollapsed': {
      const canvas = next.canvas ?? {};
      const set = new Set<string>(canvas.collapsed ?? []);
      if (op.collapsed) {
        set.add(op.nodeId);
      } else {
        set.delete(op.nodeId);
      }
      next.canvas = {
        ...canvas,
        collapsed: Array.from(set).sort(),
      };
      return next;
    }

    case 'setStyle': {
      const style: MallardStyleHint = { ...(next.style ?? {}) };
      if (op.preset !== undefined) {
        if (op.preset === null) {
          delete style.preset;
        } else {
          style.preset = op.preset;
        }
      }
      if (op.background !== undefined) {
        if (op.background === null) {
          delete style.background;
        } else {
          style.background = op.background;
        }
      }
      next.style = style;
      return next;
    }

    case 'setView': {
      next.view = op.view;
      return next;
    }

    case 'reorderAxis': {
      const canvas = next.canvas ?? {};
      next.canvas = {
        ...canvas,
        matrixOrder: [...op.order],
      };
      return next;
    }
  }
}
