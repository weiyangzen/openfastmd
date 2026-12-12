export type {
  CreateHistoryOptions,
  HistoryClientLike,
  HistoryController,
  HistoryDiagnosticEntry,
  HistoryDiagnostics,
  HistoryEntry,
  HistoryPanelState,
  HostClientLike,
  SearchDocumentInput,
  SearchHit,
  SearchIndex,
  SemanticRecallState,
  SerializedSearchDoc,
  SerializedSearchIndex,
} from './types.ts';

export type { CharClass, QueryTerms } from './tokenizer.ts';
export { analyzeQuery, classifyChar, tokenize } from './tokenizer.ts';
export { createSearchIndex, deserializeSearchIndex } from './search_index.ts';
export {
  createHistory,
  HISTORY_ENTRIES_KEY,
  HISTORY_INDEX_KEY,
} from './history_store.ts';
export { containsSensitivePath, redactPath, safeDisplayName } from './redact.ts';
