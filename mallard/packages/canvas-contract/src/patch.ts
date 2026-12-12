import type { SourcePatch } from './types.ts';

function codedError(code: string, message: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

function validatePatchBounds(patch: SourcePatch, lineCount: number): void {
  const { startLine, endLine, lines } = patch;
  if (!Number.isInteger(startLine) || !Number.isInteger(endLine) || !Array.isArray(lines)) {
    throw codedError('E_INVALID_PATCH', 'SourcePatch requires integer startLine/endLine and lines array.');
  }
  if (startLine < 1 || endLine < startLine || endLine > lineCount + 1) {
    throw codedError(
      'E_INVALID_PATCH',
      `SourcePatch range [${startLine}, ${endLine}) is out of bounds for ${lineCount} source lines.`,
    );
  }
}

/**
 * Apply a 1-based half-open `[startLine, endLine)` line splice to `source`.
 */
export function applySourcePatch(source: string, patch: SourcePatch): string {
  const sourceLines = source.split('\n');
  validatePatchBounds(patch, sourceLines.length);
  sourceLines.splice(patch.startLine - 1, patch.endLine - patch.startLine, ...patch.lines);
  return sourceLines.join('\n');
}

function patchesOverlap(a: SourcePatch, b: SourcePatch): boolean {
  if (a.endLine > b.startLine) return true;
  // Two pure insertions at the exact same line cannot be ordered unambiguously.
  return a.startLine === a.endLine && b.startLine === b.endLine && a.startLine === b.startLine;
}

function preserveOmittedComments(
  replacedLines: readonly string[],
  replacementLines: readonly string[],
): string[] {
  const replacedComments = replacedLines.filter((line) => line.trimStart().startsWith('%%'));
  if (replacedComments.length === 0) {
    return [...replacementLines];
  }
  const remaining = new Map<string, number>();
  for (const line of replacementLines) {
    if (!line.trimStart().startsWith('%%')) continue;
    const key = line.trim();
    remaining.set(key, (remaining.get(key) ?? 0) + 1);
  }
  const preserved: string[] = [];
  for (const comment of replacedComments) {
    const key = comment.trim();
    const count = remaining.get(key) ?? 0;
    if (count > 0) {
      remaining.set(key, count - 1);
    } else {
      preserved.push(comment);
    }
  }
  return [...replacementLines, ...preserved];
}

/**
 * Validate, sort, and comment-preserve a batch of non-overlapping SourcePatches so
 * `merged.reduceRight((text, patch) => applySourcePatch(text, patch), source)` yields the patched source.
 * Throws `err.code = 'E_PATCH_OVERLAP'` if any two patches overlap.
 */
export function mergeSourcePatches(source: string, patches: readonly SourcePatch[]): SourcePatch[] {
  if (patches.length === 0) return [];
  const sourceLines = source.split('\n');
  for (const patch of patches) {
    validatePatchBounds(patch, sourceLines.length);
  }

  const sorted = [...patches].sort(
    (a, b) => (a.startLine - b.startLine) || (a.endLine - b.endLine),
  );

  for (let i = 1; i < sorted.length; i++) {
    if (patchesOverlap(sorted[i - 1], sorted[i])) {
      throw codedError(
        'E_PATCH_OVERLAP',
        `SourcePatches overlap: [${sorted[i - 1].startLine}, ${sorted[i - 1].endLine}) and [${sorted[i].startLine}, ${sorted[i].endLine}).`,
      );
    }
  }

  return sorted.map((patch) => {
    const replaced = sourceLines.slice(patch.startLine - 1, patch.endLine - 1);
    return {
      startLine: patch.startLine,
      endLine: patch.endLine,
      lines: preserveOmittedComments(replaced, patch.lines),
    };
  });
}
