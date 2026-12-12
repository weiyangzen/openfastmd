export type { ExtractedDiagramFence } from './fences.ts';
export { extractDiagramFences } from './fences.ts';

export {
  applyDiagramSourcePatch,
  applyDocumentEdit,
  deepMergeMallard,
  diagramPatchToDocumentEdit,
} from './patch.ts';

export type {
  DocumentByteSizeValidation,
  DocumentExtensionValidation,
  FingerprintComparison,
  MarkdownPolicyErrorCode,
  MarkdownPolicyFixtureCase,
  SavePreconditionInput,
  SavePreconditionResult,
  SavePreconditionStatus,
} from './fingerprint.ts';
export {
  compareFingerprint,
  evaluateSavePrecondition,
  MARKDOWN_POLICY_FIXTURES,
  MAX_DOCUMENT_BYTES,
  validateDocumentByteSize,
  validateDocumentExtension,
} from './fingerprint.ts';
