import { decodeFence } from '@mallard/envelope';
import type { DiagramFenceSpec, DocumentEdit } from '@fastmd/diagram-port';
import { applyDocumentEdit, extractDiagramFences } from '@fastmd/diagram-port/linkage';
import type {
  ClosedMetadataSummary,
  FenceByteMismatch,
  FencePreservationReport,
  MarkdownBlockTarget,
  ProseEditResult,
} from './types.ts';

function codedError(code: string, message: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Inspect `mallard:` frontmatter metadata in read-only mode without mutating or rejecting
 * closed-edition `mallard.style` or `mallard.canvas` coordinates.
 */
export function inspectClosedMetadata(
  fenceOrSource: DiagramFenceSpec | string,
): ClosedMetadataSummary {
  const source = typeof fenceOrSource === 'string' ? fenceOrSource : fenceOrSource?.source;
  if (typeof source !== 'string') {
    throw new TypeError('inspectClosedMetadata requires a DiagramFenceSpec or string source.');
  }
  const decoded = decodeFence(source);
  const mallard = decoded.mallard;
  const sidecar =
    isRecord(mallard) && typeof mallard.sidecar === 'string' ? mallard.sidecar : null;
  return {
    hasMallardHeader: mallard !== null,
    mallard,
    hasStyle: isRecord(mallard) && isRecord(mallard.style),
    hasCanvas: isRecord(mallard) && isRecord(mallard.canvas),
    sidecar,
    keyword: decoded.keyword,
    diagnostics: decoded.diagnostics,
    errorDiagnostics: decoded.diagnostics.filter((d) => d.severity === 'error'),
  };
}

/**
 * Resolve the exact Markdown block line span `[startLine, endLine]` (1-based inclusive) and raw
 * fenced block text for jumping from the diagram card to plain Markdown block editing.
 */
export function resolveMarkdownBlockTarget(
  markdown: string,
  fenceIndex: number,
): MarkdownBlockTarget {
  if (typeof markdown !== 'string') {
    throw new TypeError('resolveMarkdownBlockTarget expects a string Markdown document.');
  }
  if (!Number.isInteger(fenceIndex) || fenceIndex < 0) {
    throw codedError('E_FENCE_OUT_OF_RANGE', `Invalid fenceIndex: ${String(fenceIndex)}`);
  }
  const fences = extractDiagramFences(markdown);
  const fence = fences[fenceIndex];
  if (!fence) {
    throw codedError(
      'E_FENCE_OUT_OF_RANGE',
      `Diagram fence ${fenceIndex} not found (document has ${fences.length} diagram fence(s)).`,
    );
  }
  const lines = markdown.split('\n');
  const rawBlock = lines.slice(fence.startLine - 1, Math.min(fence.endLine, lines.length)).join('\n');
  return {
    fenceIndex: fence.index,
    lang: fence.lang,
    startLine: fence.startLine,
    endLine: fence.endLine,
    lineCount: fence.endLine - fence.startLine + 1,
    source: fence.source,
    rawBlock,
    selectionRange: {
      startLine: fence.startLine,
      endLine: fence.endLine,
    },
  };
}

/**
 * Verify that every diagram fence (including closed `mallard.style` / `mallard.canvas` YAML
 * headers) in `beforeMd` survives byte-for-byte in `afterMd`.
 */
export function verifyFenceBytesPreserved(
  beforeMd: string,
  afterMd: string,
): FencePreservationReport {
  const beforeFences = extractDiagramFences(beforeMd);
  const afterFences = extractDiagramFences(afterMd);
  const mismatches: FenceByteMismatch[] = [];

  for (let i = 0; i < beforeFences.length; i++) {
    const prev = beforeFences[i];
    const next = afterFences[i];
    if (!next || next.lang !== prev.lang || next.source !== prev.source) {
      mismatches.push({
        fenceIndex: prev.index,
        expectedLang: prev.lang,
        actualLang: next ? next.lang : null,
        startLine: prev.startLine,
        endLine: prev.endLine,
      });
    }
  }

  if (afterFences.length > beforeFences.length) {
    for (let i = beforeFences.length; i < afterFences.length; i++) {
      const extra = afterFences[i];
      mismatches.push({
        fenceIndex: extra.index,
        expectedLang: extra.lang,
        actualLang: extra.lang,
        startLine: extra.startLine,
        endLine: extra.endLine,
      });
    }
  }

  return {
    preserved: mismatches.length === 0,
    fenceCount: beforeFences.length,
    mismatches,
  };
}

function editOverlapsFence(edit: DocumentEdit, fenceStartLine: number, fenceEndLine: number): boolean {
  if (edit.startLine === edit.endLine) {
    // Insertion before `edit.startLine` is inside the fence only if strictly inside `(start, end]`.
    return edit.startLine > fenceStartLine && edit.startLine <= fenceEndLine;
  }
  return edit.startLine <= fenceEndLine && edit.endLine > fenceStartLine;
}

/**
 * Apply a plain-Markdown prose `DocumentEdit` outside diagram fences and verify that every
 * diagram fence (including closed `mallard:` YAML headers) remains byte-identical.
 */
export function applyProseEditPreservingFences(
  markdown: string,
  edit: DocumentEdit,
): ProseEditResult {
  if (typeof markdown !== 'string') {
    throw new TypeError('applyProseEditPreservingFences expects a string Markdown document.');
  }
  if (
    !edit ||
    typeof edit !== 'object' ||
    !Number.isInteger(edit.startLine) ||
    !Number.isInteger(edit.endLine) ||
    edit.startLine < 1 ||
    edit.endLine < edit.startLine ||
    !Array.isArray(edit.lines)
  ) {
    throw codedError('E_INVALID_EDIT', 'Prose edit must have valid 1-based half-open [startLine, endLine).');
  }

  const beforeFences = extractDiagramFences(markdown);
  for (const fence of beforeFences) {
    if (editOverlapsFence(edit, fence.startLine, fence.endLine)) {
      throw codedError(
        'E_EDIT_OVERLAPS_FENCE',
        `Prose edit [${edit.startLine}, ${edit.endLine}) overlaps diagram fence #${fence.index} (lines ${fence.startLine}..${fence.endLine}).`,
      );
    }
  }

  const nextMarkdown = applyDocumentEdit(markdown, edit);
  const report = verifyFenceBytesPreserved(markdown, nextMarkdown);
  if (!report.preserved) {
    throw codedError(
      'E_FENCE_INTEGRITY_VIOLATION',
      `Prose edit altered diagram fence #${report.mismatches[0]?.fenceIndex ?? 0} boundaries or bytes.`,
    );
  }

  return {
    markdown: nextMarkdown,
    fences: extractDiagramFences(nextMarkdown),
    metadataPreserved: true,
  };
}
