import type { DocumentOpened } from "@fastmd/diagram-port";
import {
  bootstrapShell,
  listenToShellState,
  listenToCloseRequests,
  listenToHostCapabilities,
  isTauriRuntime,
  type ShellBridge,
} from "./bridge";
import type { BootstrapPayload, ShellState, CloseRequest, HostCapabilities } from "./types";

interface SessionHost {
  own(dispose: () => void): void;
  disposed(): boolean;
  lost(): void;
  bootstrap(payload: BootstrapPayload): Promise<void>;
  update(delta: ShellState): Promise<void>;
  opened(event: DocumentOpened): Promise<void>;
  capabilities(next: HostCapabilities): void;
  close(next: CloseRequest): void;
}

// Subscribe before bootstrap. Serialize deltas across asynchronous render and gap recovery.
export async function connectReader(bridge: ShellBridge, host: SessionHost) {
  const buffered: ShellState[] = [];
  let ready = false;
  let chain = Promise.resolve();
  const receive = async (payload: ShellState) => {
    if (host.disposed()) return;
    const session = bridge.session;
    if (session) {
      if (
        payload.sessionId !== session.sessionId ||
        payload.seq === undefined ||
        payload.revision === undefined ||
        payload.seq <= session.seq
      )
        return;
      if (!bridge.acceptDelta(payload.sessionId, payload.revision, payload.seq)) {
        const fresh = await bootstrapShell();
        if (host.disposed()) return;
        if (fresh && fresh.sessionId === session.sessionId && (fresh.seq ?? -1) >= session.seq)
          await host.bootstrap(fresh);
        else host.lost();
        return;
      }
    }
    await host.update(payload);
  };
  const enqueue = (payload: ShellState) => {
    if (!ready) {
      if (buffered.length >= 64) buffered.shift();
      buffered.push(payload);
      return;
    }
    chain = chain
      .then(() => receive(payload))
      .catch(() => {
        if (!host.disposed()) host.lost();
      });
  };
  host.own(await listenToShellState(enqueue));
  if (host.disposed()) return;
  const payload = await bootstrapShell();
  if (host.disposed()) return;
  if (payload) await host.bootstrap(payload);
  else if (isTauriRuntime()) {
    host.lost();
    return;
  }
  ready = true;
  for (const delta of buffered.splice(0)) enqueue(delta);
  await chain;
  if (host.disposed()) return;
  if (bridge.session && !(await bridge.readerReady())) {
    if (!host.disposed()) host.lost();
    return;
  }
  if (host.disposed()) return;
  host.own(
    bridge.onDocumentOpened(async (opened) => {
      if (!bridge.session && !host.disposed()) await host.opened(opened);
    }),
  );
  host.own(await listenToHostCapabilities(host.capabilities));
  if (!host.disposed()) host.own(await listenToCloseRequests(host.close));
}
