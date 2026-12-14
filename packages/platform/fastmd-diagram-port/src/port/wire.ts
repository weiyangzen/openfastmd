import sourcePatch from '../../schema/sourcePatch.schema.json' with { type: 'json' };
import fingerprint from '../../schema/fingerprint.schema.json' with { type: 'json' };
import documentEdit from '../../schema/documentEdit.schema.json' with { type: 'json' };
import saveRequest from '../../schema/saveRequest.schema.json' with { type: 'json' };
import saveResult from '../../schema/saveResult.schema.json' with { type: 'json' };
import documentOpened from '../../schema/documentOpened.schema.json' with { type: 'json' };
import appDataRequest from '../../schema/appDataRequest.schema.json' with { type: 'json' };
import recentLedger from '../../schema/recentLedger.schema.json' with { type: 'json' };
import bridgeMessage from '../../schema/bridgeMessage.schema.json' with { type: 'json' };
import type { WireKind, WireValidationResult } from './types.ts';

export const WIRE_KINDS = Object.freeze([
  'sourcePatch',
  'fingerprint',
  'documentEdit',
  'saveRequest',
  'saveResult',
  'documentOpened',
  'appDataRequest',
  'recentLedger',
  'bridgeMessage',
] as const satisfies readonly WireKind[]);

export const WIRE_SCHEMA_IDS: Readonly<Record<WireKind, string>> = Object.freeze({
  sourcePatch: 'https://weiyangzen.github.io/openfastmd/schemas/diagram-port/sourcePatch.schema.json',
  fingerprint: 'https://weiyangzen.github.io/openfastmd/schemas/diagram-port/fingerprint.schema.json',
  documentEdit: 'https://weiyangzen.github.io/openfastmd/schemas/diagram-port/documentEdit.schema.json',
  saveRequest: 'https://weiyangzen.github.io/openfastmd/schemas/diagram-port/saveRequest.schema.json',
  saveResult: 'https://weiyangzen.github.io/openfastmd/schemas/diagram-port/saveResult.schema.json',
  documentOpened: 'https://weiyangzen.github.io/openfastmd/schemas/diagram-port/documentOpened.schema.json',
  appDataRequest: 'https://weiyangzen.github.io/openfastmd/schemas/diagram-port/appDataRequest.schema.json',
  recentLedger: 'https://weiyangzen.github.io/openfastmd/schemas/diagram-port/recentLedger.schema.json',
  bridgeMessage: 'https://weiyangzen.github.io/openfastmd/schemas/diagram-port/bridgeMessage.schema.json',
});

const APPDATA_KEY_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const ISO_UTC_RE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?Z$/;
const ABSOLUTE_PATH_RE = /^(?:[/\\]|[A-Za-z]:)/;

const SAVE_STATUSES = new Set(['saved', 'conflict', 'rejected']);
const OPEN_VIAS = new Set(['space', 'open-with', 'picker', 'share', 'explicit-path']);
const APPDATA_OPS = new Set(['get', 'put', 'delete', 'clear']);
const BRIDGE_KINDS = new Set(['request', 'response', 'event']);

/** Return the filesystem path to the JSON Schema file for `kind`. */
export function wireSchemaPath(kind: WireKind): string {
  const path = decodeURIComponent(new URL(/* @vite-ignore */ '../../schema/', import.meta.url).pathname);
  return path.replace(/^\/([A-Za-z]:)/, '$1') + kind + '.schema.json';
}

/** Parse and return the JSON Schema document for `kind`. */
export function loadWireSchema(kind: WireKind): Record<string, unknown> {
  return structuredClone(
    {
      sourcePatch,
      fingerprint,
      documentEdit,
      saveRequest,
      saveResult,
      documentOpened,
      appDataRequest,
      recentLedger,
      bridgeMessage,
    }[kind],
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function hasField(obj: Record<string, unknown>, key: string): boolean {
  return Object.hasOwn(obj, key) && obj[key] !== undefined;
}

function expectObject(
  value: unknown,
  allowedKeys: readonly string[],
  path: string,
  errors: string[],
): Record<string, unknown> | null {
  if (!isPlainObject(value)) {
    errors.push(`${path}: expected plain object`);
    return null;
  }
  const allowed = new Set(allowedKeys);
  for (const key of Object.keys(value)) {
    if (!allowed.has(key)) errors.push(`${path}: unknown key "${key}"`);
  }
  return value;
}

function checkNonEmptyString(obj: Record<string, unknown>, key: string, path: string, errors: string[]): void {
  if (!hasField(obj, key)) {
    errors.push(`${path}.${key}: required non-empty string`);
    return;
  }
  const val = obj[key];
  if (typeof val !== 'string' || val.length === 0) {
    errors.push(`${path}.${key}: expected non-empty string`);
  }
}

function checkIntMin(
  obj: Record<string, unknown>,
  key: string,
  min: number,
  path: string,
  errors: string[],
): number | null {
  if (!hasField(obj, key)) {
    errors.push(`${path}.${key}: required integer >= ${min}`);
    return null;
  }
  const val = obj[key];
  if (typeof val !== 'number' || !Number.isInteger(val) || val < min) {
    errors.push(`${path}.${key}: expected integer >= ${min}`);
    return null;
  }
  return val;
}

function checkNumberMin(
  obj: Record<string, unknown>,
  key: string,
  min: number,
  path: string,
  errors: string[],
): void {
  if (!hasField(obj, key)) {
    errors.push(`${path}.${key}: required number >= ${min}`);
    return;
  }
  const val = obj[key];
  if (typeof val !== 'number' || !Number.isFinite(val) || val < min) {
    errors.push(`${path}.${key}: expected finite number >= ${min}`);
  }
}

function checkEnum(
  obj: Record<string, unknown>,
  key: string,
  allowed: Set<string>,
  path: string,
  errors: string[],
): string | null {
  if (!hasField(obj, key)) {
    errors.push(`${path}.${key}: required enum (${[...allowed].join('|')})`);
    return null;
  }
  const val = obj[key];
  if (typeof val !== 'string' || !allowed.has(val)) {
    errors.push(`${path}.${key}: expected one of ${[...allowed].join('|')}`);
    return null;
  }
  return val;
}

function checkRedactedPath(obj: Record<string, unknown>, path: string, errors: string[]): void {
  if (!hasField(obj, 'redactedPath')) {
    errors.push(`${path}.redactedPath: required non-absolute string`);
    return;
  }
  const val = obj.redactedPath;
  if (typeof val !== 'string' || val.length === 0) {
    errors.push(`${path}.redactedPath: expected non-empty string`);
    return;
  }
  if (ABSOLUTE_PATH_RE.test(val)) {
    errors.push(`${path}.redactedPath: must be relative (no leading /, \\, or drive letter)`);
  }
}

function checkIsoUtc(obj: Record<string, unknown>, key: string, path: string, errors: string[]): void {
  if (!hasField(obj, key)) {
    errors.push(`${path}.${key}: required ISO-8601 UTC timestamp`);
    return;
  }
  const val = obj[key];
  if (typeof val !== 'string') {
    errors.push(`${path}.${key}: expected ISO-8601 UTC timestamp string`);
    return;
  }
  const m = ISO_UTC_RE.exec(val);
  if (!m) {
    errors.push(`${path}.${key}: must match ISO-8601 UTC format (YYYY-MM-DDTHH:MM:SSZ)`);
    return;
  }
  const year = Number(m[1]),
    month = Number(m[2]),
    day = Number(m[3]);
  const hour = Number(m[4]),
    minute = Number(m[5]),
    second = Number(m[6]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) {
    errors.push(`${path}.${key}: invalid calendar timestamp`);
    return;
  }
  const dt = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (dt.getUTCFullYear() !== year || dt.getUTCMonth() !== month - 1 || dt.getUTCDate() !== day) {
    errors.push(`${path}.${key}: invalid calendar date`);
  }
}

function validateFingerprint(value: unknown, path: string, errors: string[]): void {
  const obj = expectObject(value, ['mtimeMs', 'byteSize'], path, errors);
  if (!obj) return;
  checkNumberMin(obj, 'mtimeMs', 0, path, errors);
  checkIntMin(obj, 'byteSize', 0, path, errors);
}

function validateDocumentEdit(value: unknown, path: string, errors: string[]): void {
  const obj = expectObject(value, ['startLine', 'endLine', 'lines'], path, errors);
  if (!obj) return;
  const start = checkIntMin(obj, 'startLine', 1, path, errors);
  const end = checkIntMin(obj, 'endLine', 1, path, errors);
  if (start !== null && end !== null && end < start) {
    errors.push(`${path}.endLine: must be >= startLine (${start})`);
  }
  if (!hasField(obj, 'lines') || !Array.isArray(obj.lines)) {
    errors.push(`${path}.lines: required string[]`);
  } else {
    for (let i = 0; i < obj.lines.length; i++) {
      if (typeof obj.lines[i] !== 'string') {
        errors.push(`${path}.lines[${i}]: expected string`);
      }
    }
  }
}

function validateSourcePatch(value: unknown, path: string, errors: string[]): void {
  const obj = expectObject(value, ['fenceIndex', 'mallard', 'source'], path, errors);
  if (!obj) return;
  checkIntMin(obj, 'fenceIndex', 0, path, errors);
  const hasMallard = hasField(obj, 'mallard');
  const hasSource = hasField(obj, 'source');
  if (!hasMallard && !hasSource) {
    errors.push(`${path}: at least one of "mallard" or "source" is required`);
  }
  if (hasMallard && !isPlainObject(obj.mallard)) {
    errors.push(`${path}.mallard: expected plain object`);
  }
  if (hasSource) {
    validateDocumentEdit(obj.source, `${path}.source`, errors);
  }
}

function validateSaveRequest(value: unknown, path: string, errors: string[]): void {
  const obj = expectObject(value, ['documentId', 'expectedFingerprint', 'edit'], path, errors);
  if (!obj) return;
  checkNonEmptyString(obj, 'documentId', path, errors);
  if (!hasField(obj, 'expectedFingerprint')) {
    errors.push(`${path}.expectedFingerprint: required fingerprint`);
  } else {
    validateFingerprint(obj.expectedFingerprint, `${path}.expectedFingerprint`, errors);
  }
  if (!hasField(obj, 'edit')) {
    errors.push(`${path}.edit: required documentEdit`);
  } else {
    validateDocumentEdit(obj.edit, `${path}.edit`, errors);
  }
}

function validateSaveResult(value: unknown, path: string, errors: string[]): void {
  const obj = expectObject(value, ['documentId', 'status', 'fingerprint', 'message'], path, errors);
  if (!obj) return;
  checkNonEmptyString(obj, 'documentId', path, errors);
  const status = checkEnum(obj, 'status', SAVE_STATUSES, path, errors);
  if (hasField(obj, 'fingerprint')) {
    validateFingerprint(obj.fingerprint, `${path}.fingerprint`, errors);
  } else if (status === 'saved') {
    errors.push(`${path}.fingerprint: required when status is "saved"`);
  }
  if (hasField(obj, 'message') && typeof obj.message !== 'string') {
    errors.push(`${path}.message: expected string`);
  }
}

function validateDocumentOpened(value: unknown, path: string, errors: string[]): void {
  const obj = expectObject(
    value,
    ['documentId', 'displayName', 'redactedPath', 'openedAt', 'via'],
    path,
    errors,
  );
  if (!obj) return;
  checkNonEmptyString(obj, 'documentId', path, errors);
  checkNonEmptyString(obj, 'displayName', path, errors);
  checkRedactedPath(obj, path, errors);
  checkIsoUtc(obj, 'openedAt', path, errors);
  checkEnum(obj, 'via', OPEN_VIAS, path, errors);
}

function validateAppDataRequest(value: unknown, path: string, errors: string[]): void {
  const obj = expectObject(value, ['op', 'key', 'value'], path, errors);
  if (!obj) return;
  const op = checkEnum(obj, 'op', APPDATA_OPS, path, errors);
  if (hasField(obj, 'key')) {
    if (typeof obj.key !== 'string' || !APPDATA_KEY_RE.test(obj.key)) {
      errors.push(`${path}.key: must match ${APPDATA_KEY_RE.source}`);
    }
  } else if (op !== 'clear') {
    errors.push(`${path}.key: required for op "${op ?? 'unknown'}"`);
  }
  if (hasField(obj, 'value')) {
    if (typeof obj.value !== 'string') {
      errors.push(`${path}.value: expected string`);
    }
  } else if (op === 'put') {
    errors.push(`${path}.value: required for op "put"`);
  }
}

function validateRecentLedger(value: unknown, path: string, errors: string[]): void {
  const obj = expectObject(value, ['entries'], path, errors);
  if (!obj) return;
  if (!hasField(obj, 'entries') || !Array.isArray(obj.entries)) {
    errors.push(`${path}.entries: required array`);
    return;
  }
  for (let i = 0; i < obj.entries.length; i++) {
    const entryPath = `${path}.entries[${i}]`;
    const entry = expectObject(
      obj.entries[i],
      ['entryId', 'displayName', 'redactedPath', 'lastOpenedAt', 'missing'],
      entryPath,
      errors,
    );
    if (!entry) continue;
    checkNonEmptyString(entry, 'entryId', entryPath, errors);
    checkNonEmptyString(entry, 'displayName', entryPath, errors);
    checkRedactedPath(entry, entryPath, errors);
    checkIsoUtc(entry, 'lastOpenedAt', entryPath, errors);
    if (!hasField(entry, 'missing') || typeof entry.missing !== 'boolean') {
      errors.push(`${entryPath}.missing: required boolean`);
    }
  }
}

function validateBridgeMessage(value: unknown, path: string, errors: string[]): void {
  const obj = expectObject(value, ['v', 'id', 'kind', 'type', 'payload'], path, errors);
  if (!obj) return;
  if (!hasField(obj, 'v') || obj.v !== 1) {
    errors.push(`${path}.v: expected integer 1`);
  }
  checkNonEmptyString(obj, 'id', path, errors);
  checkEnum(obj, 'kind', BRIDGE_KINDS, path, errors);
  checkNonEmptyString(obj, 'type', path, errors);
  if (!hasField(obj, 'payload') || !isPlainObject(obj.payload)) {
    errors.push(`${path}.payload: required plain object`);
  }
}

const WIRE_VALIDATORS: Readonly<Record<WireKind, (value: unknown, path: string, errors: string[]) => void>> = {
  sourcePatch: validateSourcePatch,
  fingerprint: validateFingerprint,
  documentEdit: validateDocumentEdit,
  saveRequest: validateSaveRequest,
  saveResult: validateSaveResult,
  documentOpened: validateDocumentOpened,
  appDataRequest: validateAppDataRequest,
  recentLedger: validateRecentLedger,
  bridgeMessage: validateBridgeMessage,
};

/** Validate a wire payload against the shared `API_CONTRACT.md` section 2.1 rules for `kind`. */
export function validateWire(kind: WireKind | (string & {}), value: unknown): WireValidationResult {
  if (!Object.hasOwn(WIRE_VALIDATORS, kind)) {
    return { ok: false, errors: [`unknown wire kind: ${String(kind)}`] };
  }
  const errors: string[] = [];
  WIRE_VALIDATORS[kind as WireKind](value, kind, errors);
  return { ok: errors.length === 0, errors };
}
