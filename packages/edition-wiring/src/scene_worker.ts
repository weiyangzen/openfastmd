import { createMallardDialectTable } from '@mallard/meta';
import { renderOpenBWFence } from '@fastmd/open-bw';
const dialects = createMallardDialectTable();
const scope = globalThis as unknown as {
  onmessage: (message: MessageEvent) => void;
  postMessage: (message: unknown) => void;
};
scope.onmessage = async ({ data }) => {
  const { version, id, fence, opts } = data;
  if (version !== 1 || !Number.isSafeInteger(id)) return;
  try {
    const result = await renderOpenBWFence(fence, { ...opts, dialects });
    if (result.compiled) result.sceneBytes = 256 + 4 * JSON.stringify(result.compiled).length;
    delete result.svg;
    scope.postMessage({ version, id, result });
  } catch {
    scope.postMessage({ version, id });
  }
};
