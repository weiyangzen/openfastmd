import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateWire } from '@fastmd/diagram-port';
import { createMemoryBridge } from '@fastmd/diagram-port/bridge';
import {
  createWindowsTriggerController,
  normalizeWindowsLaunchPath,
  redactWindowsPath,
} from './index.ts';

test('Windows trigger controller previews single local .md, closes on second Space, and passes all rejections with zero file reads', () => {
  const opened: string[] = [];
  let closed = 0;
  const ctrl = createWindowsTriggerController({
    onPreviewRequest: (p) => opened.push(p),
    onClosePreview: () => {
      closed += 1;
    },
  });

  assert.equal(ctrl.status().triggerInstalled, true);

  // Unknown initial state passes Space.
  assert.equal(ctrl.handleKey({ key: 'space' }), 'pass');

  // Single .md in Explorer opens preview.
  ctrl.updateSelection({
    foreground: 'file-manager',
    windowClass: 'CabinetWClass',
    editingText: false,
    items: [{ path: 'C:\\Users\\example\\Docs\\guide.md', kind: 'file' }],
  });
  assert.equal(ctrl.handleKey({ key: 'space' }), 'preview');
  assert.deepEqual(opened, ['C:\\Users\\example\\Docs\\guide.md']);

  // Auto-repeat or modifiers pass untouched without closing.
  assert.equal(ctrl.handleKey({ key: 'space', repeat: true }), 'pass');
  assert.equal(ctrl.handleKey({ key: 'space', modifiers: ['shift'] }), 'pass');

  // Second clean Space closes preview.
  assert.equal(ctrl.handleKey({ key: 'space' }), 'close');
  assert.equal(closed, 1);

  // Zero, multi, non-md, directory, text-editing, non-Explorer, elevated, unknown all pass.
  const passSnapshots = [
    { foreground: 'file-manager' as const, editingText: false, items: [] },
    {
      foreground: 'file-manager' as const,
      editingText: false,
      items: [
        { path: 'notes/a.md', kind: 'file' as const },
        { path: 'notes/b.md', kind: 'file' as const },
      ],
    },
    {
      foreground: 'file-manager' as const,
      editingText: false,
      items: [{ path: 'notes/a.txt', kind: 'file' as const }],
    },
    {
      foreground: 'file-manager' as const,
      editingText: false,
      items: [{ path: 'notes/dir.md', kind: 'directory' as const }],
    },
    {
      foreground: 'file-manager' as const,
      editingText: true,
      items: [{ path: 'notes/a.md', kind: 'file' as const }],
    },
    {
      foreground: 'other' as const,
      editingText: false,
      items: [{ path: 'notes/a.md', kind: 'file' as const }],
    },
    {
      foreground: 'elevated' as const,
      editingText: false,
      items: [{ path: 'notes/a.md', kind: 'file' as const }],
    },
    { state: 'unknown' as const },
  ];

  for (const snap of passSnapshots) {
    ctrl.updateSelection(snap);
    assert.equal(ctrl.handleKey({ key: 'space' }), 'pass');
  }
  assert.equal(ctrl.fileReads, 0);
});

test('Second edition mutex disables Space trigger and Explorer Open With association emits valid wire events', async () => {
  const bridge = createMemoryBridge();
  const events: unknown[] = [];
  bridge.shell.on('documentOpened', (ev) => events.push(ev));

  const ctrl = createWindowsTriggerController({
    otherEditionHoldsTrigger: true,
    endpoint: bridge.host,
    now: () => '2026-12-09T12:00:00Z',
  });

  const status = ctrl.status();
  assert.equal(status.triggerInstalled, false);
  assert.equal(status.otherEditionHoldsTrigger, true);
  assert.ok(status.notice);

  ctrl.updateSelection({
    foreground: 'file-manager',
    editingText: false,
    items: [{ path: 'C:\\Users\\example\\Docs\\a.md', kind: 'file' }],
  });
  assert.equal(ctrl.handleKey({ key: 'space' }), 'pass');

  assert.equal(
    normalizeWindowsLaunchPath('file:///C:/Users/example/Docs/Read%20Me.markdown'),
    'C:\\Users\\example\\Docs\\Read Me.markdown',
  );
  assert.equal(redactWindowsPath('C:\\Users\\example\\Docs\\note.md'), '~/Docs/note.md');

  const opened = await ctrl.openAssociatedFile('\\\\?\\C:\\Users\\example\\Docs\\note.markdown');
  assert.ok(opened);
  assert.equal(opened.event.displayName, 'note.markdown');
  assert.equal(opened.event.via, 'open-with');
  assert.equal(validateWire('documentOpened', opened.event).ok, true);
  assert.equal(events.length, 1);

  assert.equal(await ctrl.openAssociatedFile('C:\\Users\\example\\Docs\\readme.txt'), null);
});
