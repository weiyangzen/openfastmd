import { applySourcePatch } from '@mallard/canvas-contract';
import type { MallardHeaderMeta } from '@mallard/canvas-contract';
import { decodeFence, encodeFence } from '@mallard/envelope';
import type { DiagramSourcePatch, DiagramSourceRange, DocumentEdit } from '../port/types.ts';
import { extractDiagramFences } from './fences.ts';

function codedError(code: string, message: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function definePlainProp(obj: Record<string, unknown>, key: string, value: unknown): void {
  Object.defineProperty(obj, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

function cloneValue<T>(value: T): T {
  if (value === null || value === undefined || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => cloneValue(item)) as unknown as T;
  if (isPlainObject(value)) return clonePlainObject(value) as unknown as T;
  return value;
}

function clonePlainObject(obj: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(obj)) {
    const val = obj[key];
    if (val === undefined) continue;
    definePlainProp(out, key, cloneValue(val));
  }
  return out;
}

/**
 * Recursively merge plain-object `patch` onto `target` without mutating either input.
 * Keys mapped to `null` in `patch` are deleted from the resulting object.
 */
export function deepMergeMallard(
  target: MallardHeaderMeta | Record<string, unknown> | null | undefined,
  patch: Record<string, unknown>,
): Record<string, unknown> {
  if (!isPlainObject(patch)) {
    throw codedError('E_INVALID_PATCH', 'Mallard header patch must be a plain object.');
  }
  const out = isPlainObject(target) ? clonePlainObject(target) : {};
  for (const key of Object.keys(patch)) {
    const patchVal = patch[key];
    if (patchVal === undefined) continue;
    if (patchVal === null) {
      delete out[key];
      continue;
    }
    if (isPlainObject(patchVal)) {
      const existing = Object.hasOwn(out, key) && isPlainObject(out[key])
        ? (out[key] as Record<string, unknown>)
        : {};
      definePlainProp(out, key, deepMergeMallard(existing, patchVal));
      continue;
    }
    definePlainProp(out, key, cloneValue(patchVal));
  }
  return out;
}

function validateLineEditShape(edit: DiagramSourceRange | DocumentEdit, label: string, code: string): void {
  if (!edit || typeof edit !== 'object' || Array.isArray(edit)) {
    throw codedError(code, `${label} must be an object.`);
  }
  if (!Number.isInteger(edit.startLine) || !Number.isInteger(edit.endLine)) {
    throw codedError(code, `${label} requires integer startLine and endLine.`);
  }
  if (!Array.isArray(edit.lines) || !edit.lines.every((line) => typeof line === 'string')) {
    throw codedError(code, `${label}.lines must be a string array.`);
  }
}

function minimalFenceEdit(
  origFenceLines: readonly string[],
  nextFenceLines: readonly string[],
  fenceStartLine: number,
  fenceEndLine: number,
): DocumentEdit {
  let prefix = 0;
  while (
    prefix < origFenceLines.length &&
    prefix < nextFenceLines.length &&
    origFenceLines[prefix] === nextFenceLines[prefix]
  ) {
    prefix++;
  }

  if (prefix === origFenceLines.length && prefix === nextFenceLines.length) {
    return { startLine: fenceStartLine + 1, endLine: fenceStartLine + 1, lines: [] };
  }

  let suffix = 0;
  while (
    suffix < origFenceLines.length - prefix &&
    suffix < nextFenceLines.length - prefix &&
    origFenceLines[origFenceLines.length - 1 - suffix] ===
      nextFenceLines[nextFenceLines.length - 1 - suffix]
  ) {
    suffix++;
  }

  return {
    startLine: fenceStartLine + 1 + prefix,
    endLine: fenceEndLine - suffix,
    lines: nextFenceLines.slice(prefix, nextFenceLines.length - suffix),
  };
}

/**
 * Convert a fence-relative `DiagramSourcePatch` into a document-level `DocumentEdit`
 * strictly confined inside the target fence (`edit.startLine > fence.startLine && edit.endLine <= fence.endLine`).
 */
export function diagramPatchToDocumentEdit(md: string, patch: DiagramSourcePatch): DocumentEdit {
  if (typeof md !== 'string') {
    throw new TypeError('diagramPatchToDocumentEdit expects a string Markdown document.');
  }
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
    throw codedError('E_INVALID_PATCH', 'DiagramSourcePatch must be a plain object.');
  }
  if (!Number.isInteger(patch.fenceIndex) || patch.fenceIndex < 0) {
    throw codedError('E_INVALID_PATCH', 'DiagramSourcePatch.fenceIndex must be a non-negative integer.');
  }

  const fences = extractDiagramFences(md);
  if (patch.fenceIndex >= fences.length) {
    throw codedError(
      'E_FENCE_OUT_OF_RANGE',
      `fenceIndex ${patch.fenceIndex} is out of range (found ${fences.length} diagram fence(s)).`,
    );
  }

  const hasSource = patch.source !== undefined;
  const hasMallard = patch.mallard !== undefined;
  if (!hasSource && !hasMallard) {
    throw codedError('E_INVALID_PATCH', 'DiagramSourcePatch requires at least one of source or mallard.');
  }
  if (hasMallard && !isPlainObject(patch.mallard)) {
    throw codedError('E_INVALID_PATCH', 'DiagramSourcePatch.mallard must be a plain object.');
  }

  const fence = fences[patch.fenceIndex];
  const docLines = md.split('\n');
  const origFenceLines = docLines.slice(fence.startLine, fence.endLine - 1);
  let nextSource = fence.source;
  let nextLines: string[] = [...origFenceLines];

  if (hasSource) {
    const srcPatch = patch.source as DiagramSourceRange;
    validateLineEditShape(srcPatch, 'DiagramSourcePatch.source', 'E_INVALID_PATCH');
    nextSource = applySourcePatch(fence.source, srcPatch);
    if (origFenceLines.length > 0) {
      const spliced = [...origFenceLines];
      const expanded = srcPatch.lines.flatMap((line) => line.split('\n'));
      spliced.splice(srcPatch.startLine - 1, srcPatch.endLine - srcPatch.startLine, ...expanded);
      nextLines = spliced;
    } else {
      nextLines = nextSource === '' ? [] : nextSource.split('\n');
    }
  }

  if (hasMallard) {
    const decoded = decodeFence(nextSource);
    const mergedMallard = deepMergeMallard(decoded.mallard ?? {}, patch.mallard as Record<string, unknown>);
    nextSource = encodeFence({
      ...decoded,
      mallard: mergedMallard as MallardHeaderMeta,
    });
    nextLines = nextSource === '' && origFenceLines.length === 0 ? [] : nextSource.split('\n');
  }

  return minimalFenceEdit(origFenceLines, nextLines, fence.startLine, fence.endLine);
}

/**
 * Apply a 1-based half-open `[startLine, endLine)` `DocumentEdit` line splice to `md`.
 */
export function applyDocumentEdit(md: string, edit: DocumentEdit): string {
  if (typeof md !== 'string') {
    throw new TypeError('applyDocumentEdit expects a string Markdown document.');
  }
  validateLineEditShape(edit, 'DocumentEdit', 'E_INVALID_EDIT');
  return applySourcePatch(md, edit);
}

/**
 * Apply a `DiagramSourcePatch` to `md`, guaranteeing byte-identical preservation outside the target fence.
 */
export function applyDiagramSourcePatch(md: string, patch: DiagramSourcePatch): string {
  const edit = diagramPatchToDocumentEdit(md, patch);
  return applyDocumentEdit(md, edit);
}
