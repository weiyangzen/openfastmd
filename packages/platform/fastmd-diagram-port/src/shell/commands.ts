import type { ActionResult, OutputFile } from '../port/types.ts';
import { classifyLink } from '../navigation/links.ts';

export interface ShellHost {
  setPinned(pinned: boolean): Promise<ActionResult<ShellResponses['set_pinned']>>;
  openNestedMarkdown(href: string, sourceDocumentId?: string): Promise<ActionResult<{ opened: true }>>;
  saveCopy(file: OutputFile, revision: number, signal: AbortSignal): Promise<ActionResult<void>>;
}
export interface ShellCapabilities {
  canPin: boolean;
  canOpenNested: boolean;
  canResize: boolean;
  canSaveCopy?: boolean;
}
export interface ShellSession {
  shellVersion: 2;
  sessionId: string;
  revision: number;
  seq: number;
  capabilities: ShellCapabilities;
  launchKind: string;
}
export interface ShellFields {
  reader_ready: { seq: number };
  set_editing_state: { editing: boolean; dirty: boolean; saving: boolean };
  request_preview_close: { reason: string };
  set_pinned: { pinned: boolean };
  open_nested_markdown: { documentId: string; rawHref: string };
  save_copy: {
    ticket: string;
    suggestedName: string;
    mediaType: string;
    offset: number;
    bytes: number[];
    final: boolean;
  };
  adjust_width_tier: { delta: 1 | -1 };
  toggle_background_mode: Record<never, never>;
}
type Layout = {
  seq: number;
  selectedWidthTierIndex: number;
  actualWidth: number;
  backgroundMode: 'black' | 'white';
};
export interface ShellResponses {
  reader_ready: { seq: number; accepted: boolean };
  set_editing_state: { seq: number; accepted: boolean };
  request_preview_close: { seq: number; accepted: boolean };
  set_pinned: { pinned: boolean; seq: number };
  open_nested_markdown: { opened: true };
  save_copy: { outcome: 'saved' | 'cancelled' | 'staged'; savedPath?: string };
  adjust_width_tier: Layout;
  toggle_background_mode: Layout;
}
export type ShellCommand = keyof ShellFields;
export type ShellRequest<K extends ShellCommand> = {
  v: 2;
  id: string;
  sessionId: string;
  revision: number;
} & ShellFields[K];
export const shellErrors = [
  'INVALID',
  'STALE',
  'BUSY',
  'OUTSIDE_ROOT',
  'GRANT_REQUIRED',
  'UNSUPPORTED',
  'NOT_FOUND',
  'TOO_LARGE',
  'DECODE',
  'CONFLICT',
  'CANCELLED',
  'IO',
] as const;
export type ShellError = (typeof shellErrors)[number];
export type ShellReply<K extends ShellCommand> =
  | { id: string; ok: true; value: ShellResponses[K] }
  | { id: string; ok: false; code: ShellError; retryable: boolean };

const uuid = (s: unknown) => typeof s === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(s);
const count = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) >= 0;
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const exact = (v: Record<string, unknown>, ...keys: string[]) =>
  Object.keys(v).length === keys.length && keys.every((k) => Object.hasOwn(v, k));
export function isShellSession(v: unknown): v is ShellSession {
  if (
    !record(v) ||
    v.shellVersion !== 2 ||
    !uuid(v.sessionId) ||
    !count(v.revision) ||
    !count(v.seq) ||
    typeof v.launchKind !== 'string' ||
    !record(v.capabilities)
  )
    return false;
  const c = v.capabilities;
  return (
    ['canPin', 'canOpenNested', 'canResize'].every((k) => typeof c[k] === 'boolean') &&
    (c.canSaveCopy === undefined || typeof c.canSaveCopy === 'boolean')
  );
}
export function validShellRequest<K extends ShellCommand>(name: K, v: unknown): v is ShellRequest<K> {
  if (!record(v) || v.v !== 2 || !uuid(v.id) || !uuid(v.sessionId) || !count(v.revision)) return false;
  const keys = (...extra: string[]) => exact(v, 'v', 'id', 'sessionId', 'revision', ...extra);
  switch (name) {
    case 'reader_ready':
      return keys('seq') && count(v.seq);
    case 'set_editing_state':
      return (
        keys('editing', 'dirty', 'saving') &&
        typeof v.editing === 'boolean' &&
        typeof v.dirty === 'boolean' &&
        typeof v.saving === 'boolean'
      );
    case 'request_preview_close':
      return (
        keys('reason') &&
        typeof v.reason === 'string' &&
        ['escape', 'space', 'focus-lost', 'outside-click', 'app-switch'].includes(v.reason)
      );
    case 'set_pinned':
      return keys('pinned') && typeof v.pinned === 'boolean';
    case 'open_nested_markdown':
      return (
        keys('documentId', 'rawHref') &&
        typeof v.documentId === 'string' &&
        !!v.documentId &&
        v.documentId.length <= 4096 &&
        typeof v.rawHref === 'string' &&
        classifyLink(v.rawHref).type === 'nested'
      );
    case 'adjust_width_tier':
      return keys('delta') && (v.delta === -1 || v.delta === 1);
    case 'toggle_background_mode':
      return keys();
    case 'save_copy':
      return (
        keys('ticket', 'suggestedName', 'mediaType', 'offset', 'bytes', 'final') &&
        uuid(v.ticket) &&
        typeof v.suggestedName === 'string' &&
        /^[^/\\:\u0000-\u001f]{1,255}$/.test(v.suggestedName) &&
        !['.', '..'].includes(v.suggestedName) &&
        typeof v.mediaType === 'string' &&
        /^[\w+-]+\/[\w.+-]+$/i.test(v.mediaType) &&
        typeof v.final === 'boolean' &&
        count(v.offset) &&
        Array.isArray(v.bytes) &&
        v.bytes.length <= 262144 &&
        v.offset + v.bytes.length <= 33554432 &&
        v.bytes.every((n) => count(n) && n < 256)
      );
    default:
      return false;
  }
}
export function validShellReply<K extends ShellCommand>(name: K, id: string, r: unknown): r is ShellReply<K> {
  if (
    !record(r) ||
    r.id !== id ||
    !uuid(id) ||
    ![
      'reader_ready',
      'set_editing_state',
      'request_preview_close',
      'set_pinned',
      'open_nested_markdown',
      'save_copy',
      'adjust_width_tier',
      'toggle_background_mode',
    ].includes(name)
  )
    return false;
  if (r.ok === false)
    return (
      exact(r, 'id', 'ok', 'code', 'retryable') &&
      shellErrors.includes(r.code as ShellError) &&
      typeof r.retryable === 'boolean'
    );
  if (r.ok !== true || !exact(r, 'id', 'ok', 'value') || !record(r.value)) return false;
  const v = r.value;
  switch (name) {
    case 'reader_ready':
    case 'set_editing_state':
    case 'request_preview_close':
      return exact(v, 'seq', 'accepted') && count(v.seq) && typeof v.accepted === 'boolean';
    case 'set_pinned':
      return exact(v, 'seq', 'pinned') && count(v.seq) && typeof v.pinned === 'boolean';
    case 'open_nested_markdown':
      return exact(v, 'opened') && v.opened === true;
    case 'save_copy':
      return (
        (exact(v, 'outcome') && ['saved', 'cancelled', 'staged'].includes(v.outcome as string)) ||
        (exact(v, 'outcome', 'savedPath') &&
          v.outcome === 'saved' &&
          typeof v.savedPath === 'string' &&
          v.savedPath.length > 0 &&
          v.savedPath.length <= 4096)
      );
    default:
      return (
        exact(v, 'seq', 'selectedWidthTierIndex', 'actualWidth', 'backgroundMode') &&
        count(v.seq) &&
        count(v.selectedWidthTierIndex) &&
        count(v.actualWidth) &&
        (v.backgroundMode === 'black' || v.backgroundMode === 'white')
      );
  }
}
