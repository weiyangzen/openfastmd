import { afterEach, describe, expect, it, vi } from "vitest";
import { createMemoryHost } from "@fastmd/diagram-port/bridge";
import type { BridgeMessage } from "@fastmd/diagram-port";

const { invokeMock, listenMock } = vi.hoisted(() => ({
  invokeMock: vi.fn<(_cmd: string, _args?: Record<string, unknown>) => Promise<unknown>>(
    async () => null,
  ),
  listenMock: vi.fn<
    (_event: string, _handler: (event: { payload: unknown }) => void) => Promise<() => void>
  >(async () => () => {}),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: invokeMock,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: listenMock,
}));

import {
  bootstrapShell,
  createShellBridge,
  HOST_CAPABILITIES,
  listenToShellState,
  SHELL_STATE_EVENT,
} from "./bridge";
import { demoBootstrapPayload } from "./fixtures";

describe("FastMD typed FM-P-07 host bridge", () => {
  afterEach(() => {
    delete window.__TAURI_INTERNALS__;
    delete window.__TAURI__;
    delete window.webkit;
    invokeMock.mockReset();
    listenMock.mockReset();
  });

  it("exposes the contracted host capability list and null fallback outside host runtimes", async () => {
    expect(HOST_CAPABILITIES).toEqual([
      "loadDocument",
      "saveDocument",
      "appData",
      "recentLedger",
    ]);

    const bridge = createShellBridge();
    expect(bridge.hasEndpoint).toBe(false);
    await expect(bridge.loadDocument("doc.md")).resolves.toBeNull();
    await expect(bridge.recentLedger()).resolves.toBeNull();
    await expect(bootstrapShell()).resolves.toBeNull();
    expect(invokeMock).not.toHaveBeenCalled();
    bridge.dispose();
  });

  it("executes loadDocument, saveDocument, appData, recentLedger, and documentOpened over FM-P-07 endpoint", async () => {
    const host = createMemoryHost({
      documents: {
        "notes.md": "# Notes\n\nFirst line",
      },
    });
    const bridge = createShellBridge({ endpoint: host.shell });
    expect(bridge.hasEndpoint).toBe(true);

    const openedIds: string[] = [];
    const off = bridge.onDocumentOpened((ev) => {
      openedIds.push(`${ev.documentId}:${ev.via}`);
    });

    await host.openDocument("notes.md", "space");
    expect(openedIds).toEqual(["notes.md:space"]);

    const doc = await bridge.loadDocument("notes.md");
    expect(doc?.text).toBe("# Notes\n\nFirst line");

    const saved = await bridge.saveDocument("notes.md", doc!.fingerprint, {
      startLine: 3,
      endLine: 4,
      lines: ["Updated line"],
    });
    expect(saved?.status).toBe("saved");
    expect(host.readDisk("notes.md")).toBe("# Notes\n\nUpdated line");

    await bridge.appData({ op: "put", key: "theme", value: "black" });
    expect((await bridge.appData({ op: "get", key: "theme" }))?.value).toBe("black");

    const ledger = await bridge.recentLedger();
    expect(ledger?.entries.map((e) => e.entryId)).toEqual(["notes.md"]);

    off();
    bridge.dispose();
    host.dispose();
  });

  it("routes FM-P-07 bridge messages over Tauri IPC and macOS WKWebView transports", async () => {
    window.__TAURI_INTERNALS__ = {};
    invokeMock.mockImplementationOnce(async (_cmd, args) => {
      const msg = args?.message as BridgeMessage | undefined;
      return {
        v: 1,
        id: msg?.id ?? "1",
        kind: "response",
        type: msg?.type ?? "recentLedger",
        payload: { entries: [] },
      };
    });

    const tauriBridge = createShellBridge();
    expect(tauriBridge.hasEndpoint).toBe(true);
    await expect(tauriBridge.recentLedger()).resolves.toEqual({ entries: [] });
    expect(invokeMock).toHaveBeenCalledWith(
      "fastmd_bridge_message",
      expect.objectContaining({
        message: expect.objectContaining({
          v: 1,
          kind: "request",
          type: "recentLedger",
        }),
      }),
    );

    const payload = {
      ...demoBootstrapPayload.shellState,
      documentTitle: "Bridge.md",
    };
    listenMock.mockImplementationOnce(async (_event, handler) => {
      handler({ payload });
      return () => {};
    });
    const listener = vi.fn();
    await listenToShellState(listener);
    expect(listenMock).toHaveBeenCalledWith(SHELL_STATE_EVENT, expect.any(Function));
    expect(listener).toHaveBeenCalledWith(payload);

    tauriBridge.dispose();
    delete window.__TAURI_INTERNALS__;

    const posted: unknown[] = [];
    window.webkit = {
      messageHandlers: {
        fastmdBridge: {
          postMessage(msg) {
            posted.push(msg);
          },
        },
      },
    };

    const macBridge = createShellBridge();
    expect(macBridge.hasEndpoint).toBe(true);
    await macBridge.requestPreviewClose("escape");
    expect(posted.length).toBe(1);
    macBridge.dispose();
  });
});
