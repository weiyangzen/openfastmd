import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validShellRequest, validShellReply } from './commands.ts';
test('v2 rejects unexpected keys, version downgrade, unsafe paths and spoofed replies', () => {
  const id = crypto.randomUUID();
  const base = { v: 2, id, sessionId: crypto.randomUUID(), revision: 4 };
  const req = { ...base, pinned: true };
  assert.ok(validShellRequest('set_pinned', JSON.parse(JSON.stringify(req))));
  for (const patch of [{ v: 1 }, { revision: -1 }, { id: 'x' }, { pinned: 1 }, { label: 'target' }])
    assert.ok(!validShellRequest('set_pinned', { ...req, ...patch }));
  assert.ok(!validShellRequest('open_nested_markdown', { ...base, documentId: 'd', rawHref: 'file:///x.md' }));
  assert.ok(validShellRequest('open_nested_markdown', { ...base, documentId: 'd', rawHref: 'sub/x.md' }));
  const r = { id, ok: true, value: { pinned: true, seq: 2 } };
  assert.ok(validShellReply('set_pinned', id, r));
  assert.ok(!validShellReply('set_pinned', crypto.randomUUID(), r));
  assert.ok(!validShellReply('set_pinned', id, { ...r, code: 'IO' }));
});
test('ready, edit and close share v2 ownership and reject malformed state', () => {
  const envelope = { v: 2, id: crypto.randomUUID(), sessionId: crypto.randomUUID(), revision: 1 };
  assert.ok(validShellRequest('reader_ready', { ...envelope, seq: 0 }));
  assert.ok(validShellRequest('set_editing_state', { ...envelope, editing: true, dirty: true, saving: false }));
  assert.ok(!validShellRequest('set_editing_state', { ...envelope, editing: true }));
  assert.ok(!validShellRequest('request_preview_close', { ...envelope, reason: 'bad' }));
  assert.ok(
    validShellReply('reader_ready', envelope.id, {
      id: envelope.id,
      ok: true,
      value: { seq: 1, accepted: true },
    }),
  );
  assert.ok(
    validShellReply('save_copy', envelope.id, {
      id: envelope.id,
      ok: true,
      value: { outcome: 'saved', savedPath: '/tmp/report.html' },
    }),
  );
  assert.ok(
    !validShellReply('save_copy', envelope.id, {
      id: envelope.id,
      ok: true,
      value: { outcome: 'staged', savedPath: '/tmp/report.html' },
    }),
  );
});
