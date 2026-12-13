import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createMemoryHost } from '@fastmd/diagram-port/bridge';
import {
  classifyPreviewUriList,
  createLinuxBridgeClient,
  createLinuxEndpointCapabilities,
  LINUX_MARKDOWN_MIME_TYPES,
  LINUX_PLATFORM_ID,
  NAUTILUS_PREVIEWER_BUS,
  resolveOpenWithLaunch,
} from './index.ts';

test('classifyPreviewUriList accepts single local .md URIs and forwards all others', () => {
  assert.deepEqual(
    classifyPreviewUriList(['file:///srv/notes/Read%20Me.md']),
    { outcome: 'preview', localPath: '/srv/notes/Read Me.md' },
  );
  assert.deepEqual(
    classifyPreviewUriList(['file:///srv/notes/plain.txt']),
    { outcome: 'forward', uris: ['file:///srv/notes/plain.txt'], reason: 'non-markdown' },
  );
  assert.deepEqual(
    classifyPreviewUriList(['file:///srv/notes/a.md', 'file:///srv/notes/b.md']),
    {
      outcome: 'forward',
      uris: ['file:///srv/notes/a.md', 'file:///srv/notes/b.md'],
      reason: 'multi-selection',
    },
  );
  assert.deepEqual(
    classifyPreviewUriList(['sftp://files.example/notes/a.md']),
    { outcome: 'forward', uris: ['sftp://files.example/notes/a.md'], reason: 'remote-uri' },
  );
  assert.deepEqual(
    classifyPreviewUriList(['file:///srv/notes/folder.md/']),
    { outcome: 'forward', uris: ['file:///srv/notes/folder.md/'], reason: 'directory-target' },
  );
  assert.deepEqual(
    classifyPreviewUriList(['file:///srv/notes/a.md'], { triggerInstalled: false }),
    { outcome: 'forward', uris: ['file:///srv/notes/a.md'], reason: 'trigger-disabled' },
  );
  assert.deepEqual(
    classifyPreviewUriList(['file:///srv/notes/a.md'], { triggerMode: 'open-with' }),
    { outcome: 'forward', uris: ['file:///srv/notes/a.md'], reason: 'open-with-only' },
  );
});

test('resolveOpenWithLaunch handles local paths and file URIs while rejecting remote/non-md', () => {
  assert.equal(resolveOpenWithLaunch('file:///srv/notes/guide.md'), '/srv/notes/guide.md');
  assert.equal(resolveOpenWithLaunch('/srv/notes/guide.MD'), '/srv/notes/guide.MD');
  assert.equal(resolveOpenWithLaunch('file:///srv/notes/image.png'), null);
  assert.equal(resolveOpenWithLaunch('sftp://files.example/guide.md'), null);
  assert.equal(resolveOpenWithLaunch('relative/guide.md'), null);
});

test('createLinuxEndpointCapabilities never intercepts keys and respects peer trigger mutex', () => {
  const normal = createLinuxEndpointCapabilities({ displayServer: 'wayland' });
  assert.equal(normal.platformId, LINUX_PLATFORM_ID);
  assert.equal(normal.interceptsKeyboard, false);
  assert.equal(normal.dbusTakeoverActive, true);
  assert.equal(normal.offlineCspOk, true);
  assert.equal(NAUTILUS_PREVIEWER_BUS, 'org.gnome.NautilusPreviewer');
  assert.ok(LINUX_MARKDOWN_MIME_TYPES.includes('text/markdown'));

  const yielded = createLinuxEndpointCapabilities({
    displayServer: 'x11',
    otherEditionHoldsTrigger: true,
  });
  assert.equal(yielded.dbusTakeoverActive, false);
  assert.equal(yielded.interceptsKeyboard, false);
});

test('createLinuxBridgeClient interacts cleanly with memory host bridge', async () => {
  const mem = createMemoryHost({
    documents: {
      'notes/a.md': '# Hello Linux\n',
    },
  });
  const client = createLinuxBridgeClient(mem.shell);
  const opened: string[] = [];
  const off = client.onDocumentOpened((evt) => {
    opened.push(`${evt.documentId}:${evt.via}`);
  });

  await mem.openDocument('notes/a.md', 'open-with');
  const loaded = await client.loadDocument('notes/a.md');
  assert.equal(loaded.text, '# Hello Linux\n');
  assert.deepEqual(opened, ['notes/a.md:open-with']);

  await client.appData({ op: 'put', key: 'linux.session', value: 'wayland' });
  const got = await client.appData({ op: 'get', key: 'linux.session' });
  assert.equal(got.value, 'wayland');
  off();
});
