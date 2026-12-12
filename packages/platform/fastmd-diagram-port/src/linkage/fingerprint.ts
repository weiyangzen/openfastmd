import type { Fingerprint } from '../port/types.ts';

/** 8 MiB document size ceiling matching macOS `MarkdownDocumentPolicy.maximumByteCount`. */
export const MAX_DOCUMENT_BYTES = 8 * 1024 * 1024;

export type FingerprintComparison = 'match' | 'conflict';

export type MarkdownPolicyErrorCode =
  | 'unsupportedExtension'
  | 'fileTooLarge'
  | 'invalidByteSize'
  | 'changedOnDisk';

export interface DocumentExtensionValidation {
  ok: boolean;
  code?: 'unsupportedExtension';
  message?: string;
}

export interface DocumentByteSizeValidation {
  ok: boolean;
  actual: number;
  maximum: number;
  code?: 'fileTooLarge' | 'invalidByteSize';
  message?: string;
}

export type SavePreconditionStatus = 'ready' | 'conflict' | 'rejected';

export interface SavePreconditionInput {
  expectedFingerprint: Fingerprint;
  currentFingerprint: Fingerprint;
  byteSize: number;
  path?: string;
}

export interface SavePreconditionResult {
  ok: boolean;
  status: SavePreconditionStatus;
  policyError: MarkdownPolicyErrorCode | null;
  message?: string;
}

export interface MarkdownPolicyFixtureCase {
  name: string;
  input: SavePreconditionInput;
  expected: {
    ok: boolean;
    status: SavePreconditionStatus;
    policyError: MarkdownPolicyErrorCode | null;
    comparison: FingerprintComparison;
  };
}

function isValidFingerprint(fp: unknown): fp is Fingerprint {
  if (typeof fp !== 'object' || fp === null || Array.isArray(fp)) return false;
  const rec = fp as Record<string, unknown>;
  return (
    typeof rec.mtimeMs === 'number' &&
    Number.isFinite(rec.mtimeMs) &&
    rec.mtimeMs >= 0 &&
    typeof rec.byteSize === 'number' &&
    Number.isInteger(rec.byteSize) &&
    rec.byteSize >= 0
  );
}

/**
 * Compare expected and current `(mtimeMs, byteSize)` document fingerprints.
 * Any missing, malformed, or changed field reports `'conflict'`.
 */
export function compareFingerprint(expected: Fingerprint, current: Fingerprint): FingerprintComparison {
  if (!isValidFingerprint(expected) || !isValidFingerprint(current)) {
    return 'conflict';
  }
  return expected.mtimeMs === current.mtimeMs && expected.byteSize === current.byteSize
    ? 'match'
    : 'conflict';
}

/**
 * Validate that a document path has an `.md` extension (case-insensitive), matching macOS
 * `MarkdownDocumentPolicy.validatedURL` (`URL.pathExtension.lowercased() == "md"`).
 */
export function validateDocumentExtension(filePath: string): DocumentExtensionValidation {
  if (typeof filePath !== 'string' || filePath.length === 0 || filePath.includes('\0') || /[\\/]$/.test(filePath)) {
    return {
      ok: false,
      code: 'unsupportedExtension',
      message: 'FastMD only previews files whose extension is .md.',
    };
  }
  const segments = filePath.split(/[\\/]/);
  const base = segments[segments.length - 1] ?? '';
  const dot = base.lastIndexOf('.');
  if (base === '' || base === '.' || base === '..' || dot <= 0 || dot === base.length - 1) {
    return {
      ok: false,
      code: 'unsupportedExtension',
      message: 'FastMD only previews files whose extension is .md.',
    };
  }
  if (base.slice(dot + 1).toLowerCase() !== 'md') {
    return {
      ok: false,
      code: 'unsupportedExtension',
      message: 'FastMD only previews files whose extension is .md.',
    };
  }
  return { ok: true };
}

/**
 * Validate that `byteSize` is a non-negative integer within `MAX_DOCUMENT_BYTES` (8 MiB).
 */
export function validateDocumentByteSize(byteSize: number): DocumentByteSizeValidation {
  if (typeof byteSize !== 'number' || !Number.isInteger(byteSize) || byteSize < 0) {
    return {
      ok: false,
      actual: byteSize,
      maximum: MAX_DOCUMENT_BYTES,
      code: 'invalidByteSize',
      message: 'Document byteSize must be a non-negative integer.',
    };
  }
  if (byteSize > MAX_DOCUMENT_BYTES) {
    return {
      ok: false,
      actual: byteSize,
      maximum: MAX_DOCUMENT_BYTES,
      code: 'fileTooLarge',
      message: `The Markdown document is too large (${byteSize} bytes; limit ${MAX_DOCUMENT_BYTES} bytes).`,
    };
  }
  return {
    ok: true,
    actual: byteSize,
    maximum: MAX_DOCUMENT_BYTES,
  };
}

/**
 * Evaluate document save preconditions aligned with macOS `MarkdownDocumentPolicy`:
 * 1. `.md` extension check (when `path` is provided),
 * 2. non-negative integer `byteSize <= MAX_DOCUMENT_BYTES`,
 * 3. `(mtimeMs, byteSize)` fingerprint match against `currentFingerprint`.
 */
export function evaluateSavePrecondition(input: SavePreconditionInput): SavePreconditionResult {
  if (input.path !== undefined) {
    const ext = validateDocumentExtension(input.path);
    if (!ext.ok) {
      return {
        ok: false,
        status: 'rejected',
        policyError: 'unsupportedExtension',
        message: ext.message,
      };
    }
  }

  const size = validateDocumentByteSize(input.byteSize);
  if (!size.ok) {
    return {
      ok: false,
      status: 'rejected',
      policyError: size.code ?? 'fileTooLarge',
      message: size.message,
    };
  }

  if (compareFingerprint(input.expectedFingerprint, input.currentFingerprint) === 'conflict') {
    return {
      ok: false,
      status: 'conflict',
      policyError: 'changedOnDisk',
      message: 'The file changed on disk after it was opened; reload it before saving.',
    };
  }

  return {
    ok: true,
    status: 'ready',
    policyError: null,
  };
}

const BASE_FP: Fingerprint = Object.freeze({ mtimeMs: 1767225600000, byteSize: 2048 });

/** Cross-host alignment fixture cases mirroring macOS `MarkdownDocumentPolicy` rules. */
export const MARKDOWN_POLICY_FIXTURES: readonly MarkdownPolicyFixtureCase[] = Object.freeze([
  {
    name: 'valid-lowercase-md-match',
    input: { expectedFingerprint: BASE_FP, currentFingerprint: { ...BASE_FP }, byteSize: 2048, path: 'notes/plan.md' },
    expected: { ok: true, status: 'ready', policyError: null, comparison: 'match' },
  },
  {
    name: 'valid-uppercase-md-match',
    input: { expectedFingerprint: BASE_FP, currentFingerprint: { ...BASE_FP }, byteSize: 2048, path: 'docs/README.MD' },
    expected: { ok: true, status: 'ready', policyError: null, comparison: 'match' },
  },
  {
    name: 'valid-empty-document-zero-bytes',
    input: {
      expectedFingerprint: { mtimeMs: 1767225600000, byteSize: 0 },
      currentFingerprint: { mtimeMs: 1767225600000, byteSize: 0 },
      byteSize: 0,
      path: 'empty.md',
    },
    expected: { ok: true, status: 'ready', policyError: null, comparison: 'match' },
  },
  {
    name: 'valid-exact-8mib-limit',
    input: {
      expectedFingerprint: { mtimeMs: 1767225600000, byteSize: MAX_DOCUMENT_BYTES },
      currentFingerprint: { mtimeMs: 1767225600000, byteSize: MAX_DOCUMENT_BYTES },
      byteSize: MAX_DOCUMENT_BYTES,
      path: 'large.md',
    },
    expected: { ok: true, status: 'ready', policyError: null, comparison: 'match' },
  },
  {
    name: 'reject-txt-extension',
    input: { expectedFingerprint: BASE_FP, currentFingerprint: { ...BASE_FP }, byteSize: 512, path: 'preview.txt' },
    expected: { ok: false, status: 'rejected', policyError: 'unsupportedExtension', comparison: 'match' },
  },
  {
    name: 'reject-markdown-extension',
    input: { expectedFingerprint: BASE_FP, currentFingerprint: { ...BASE_FP }, byteSize: 512, path: 'notes.markdown' },
    expected: { ok: false, status: 'rejected', policyError: 'unsupportedExtension', comparison: 'match' },
  },
  {
    name: 'reject-dotfile-md-without-stem',
    input: { expectedFingerprint: BASE_FP, currentFingerprint: { ...BASE_FP }, byteSize: 512, path: 'dir/.md' },
    expected: { ok: false, status: 'rejected', policyError: 'unsupportedExtension', comparison: 'match' },
  },
  {
    name: 'reject-oversized-over-8mib',
    input: {
      expectedFingerprint: BASE_FP,
      currentFingerprint: { ...BASE_FP },
      byteSize: MAX_DOCUMENT_BYTES + 1,
      path: 'oversized.md',
    },
    expected: { ok: false, status: 'rejected', policyError: 'fileTooLarge', comparison: 'match' },
  },
  {
    name: 'conflict-mtime-moved',
    input: {
      expectedFingerprint: BASE_FP,
      currentFingerprint: { mtimeMs: BASE_FP.mtimeMs + 5, byteSize: BASE_FP.byteSize },
      byteSize: BASE_FP.byteSize,
      path: 'notes/plan.md',
    },
    expected: { ok: false, status: 'conflict', policyError: 'changedOnDisk', comparison: 'conflict' },
  },
  {
    name: 'conflict-bytesize-moved',
    input: {
      expectedFingerprint: BASE_FP,
      currentFingerprint: { mtimeMs: BASE_FP.mtimeMs, byteSize: BASE_FP.byteSize + 1 },
      byteSize: BASE_FP.byteSize,
      path: 'notes/plan.md',
    },
    expected: { ok: false, status: 'conflict', policyError: 'changedOnDisk', comparison: 'conflict' },
  },
]);
