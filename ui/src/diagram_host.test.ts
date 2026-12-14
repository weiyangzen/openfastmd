import { afterEach, it, expect, vi } from "vitest";
import type { DiagramFenceInput, DiagramSurfaceMountHandle, DiagramSurfacePort } from "@fastmd/diagram-port";
import { DiagramSlotManager } from "./diagram_host";

let manager: DiagramSlotManager;
afterEach(() => {
  manager?.dispose();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.body.replaceChildren();
});
function setup(
  n: number,
  io = true,
  prepareFirst?: (surface: DiagramSurfacePort, slot: DiagramFenceInput["fence"], signal: AbortSignal) => void,
) {
  const frames = new Map<number, FrameRequestCallback>();
  let serial = 0,
    clock = 0;
  vi.stubGlobal("requestAnimationFrame", (f: FrameRequestCallback) => {
    frames.set(++serial, f);
    return serial;
  });
  vi.stubGlobal("cancelAnimationFrame", (n: number) => frames.delete(n));
  vi.stubGlobal("requestIdleCallback", undefined);
  vi.spyOn(performance, "now").mockImplementation(() => clock);
  const frame = async () => {
    await Promise.resolve();
    clock += 17;
    const list = [...frames.values()];
    frames.clear();
    for (const callback of list) callback(clock);
    await Promise.resolve();
    await Promise.resolve();
  };
  const unobserve = vi.fn(),
    disconnect = vi.fn();
  let emit: (entries: Partial<IntersectionObserverEntry>[]) => void;
  vi.stubGlobal(
    "IntersectionObserver",
    io
      ? class {
          constructor(cb: typeof emit, opts: IntersectionObserverInit) {
            emit = cb;
            expect(opts.rootMargin).toBe("400px 0px");
          }
          observe() {}
          unobserve = unobserve;
          disconnect = disconnect;
        }
      : undefined,
  );
  const starts: DiagramFenceInput[] = [],
    finish: Array<() => void> = [],
    disposed: number[] = [];
  const surface: DiagramSurfacePort = {
    edition: "open",
    colorMode: "monochrome-bw",
    supportsInteractiveCanvas: false,
    supportsStylePresets: false,
    mountInline(el, input) {
      const n = starts.push(input) - 1;
      expect(input.onPatch).toBeUndefined();
      expect(input.chromeOwner).toBe("host");
      return new Promise<DiagramSurfaceMountHandle>((resolve) => {
        finish.push(() => {
          el.innerHTML = "<svg></svg>";
          resolve({
            diagnostics: [],
            scene: { id: n },
            sceneBytes: 16,
            dispose() {
              disposed.push(n);
            },
          });
        });
      });
    },
    async mountExpandedCanvas() {
      throw Error();
    },
    setPolarity() {},
    setDualViewMode() {},
    applyExternalSourceUpdate() {},
    setReadOnly() {},
    dispose() {},
  };
  manager = new DiagramSlotManager({
    surface,
    prepareFirst,
    onEditSource() {},
    onPatch() {},
    getPolarity: () => "light",
  });
  const root = document.createElement("article"),
    overlay = document.createElement("aside");
  document.body.append(root, overlay);
  const slots = Array.from({ length: n }, (_, index) => ({
    index,
    source: "tree TD",
    lang: "mallard" as const,
    startLine: 1,
    endLine: 3,
  }));
  const nodes = slots.map(({ index }) => {
    const node = document.createElement("div");
    node.className = "diagram-slot";
    node.dataset.diagramIndex = String(index);
    root.append(node);
    return node;
  });
  manager.syncSlots(root, slots, overlay);
  const show = (indices: number[], enter = true) =>
    emit(indices.map((i) => ({ target: nodes[i], isIntersecting: enter })));
  return {
    frame,
    show,
    root,
    nodes,
    starts,
    finish,
    disposed,
    unobserve,
    disconnect,
    overlay,
    charge: (n: number) => {
      clock += n;
    },
    surface,
  };
}
it("keeps a shared two-job ledger and disposes a late result exactly once after cancellation or replacement", async () => {
  const t = setup(5);
  t.show([4, 0, 1, 2, 3]);
  await t.frame();
  expect(t.starts.map((s) => s.fence.index)).toEqual([0, 1]);
  t.show([1], false);
  expect(t.starts[1].signal?.aborted).toBe(true);
  t.finish[1]();
  t.finish[0]();
  await t.frame();
  expect(t.root.querySelectorAll("svg")).toHaveLength(1);
  expect(t.disposed).toEqual([1]);
  expect(t.starts.length).toBeLessThanOrEqual(4);
  manager.syncSlots(t.root, [], t.overlay);
  for (const done of t.finish.slice(2)) done();
  await t.frame();
  expect(t.disposed.sort()).toEqual([0, 1, 2, 3]);
  expect(t.disconnect).toHaveBeenCalledOnce();
  expect(t.unobserve).not.toHaveBeenCalled();
});
it("parks after two outside frames, restores the scene and evicts under pressure", async () => {
  const t = setup(1);
  t.show([0]);
  await t.frame();
  t.finish[0]();
  await t.frame();
  t.show([0], false);
  await t.frame();
  expect(t.root.querySelector("svg")).not.toBeNull();
  await t.frame();
  expect(t.root.querySelector("svg")).toBeNull();
  t.show([0]);
  await t.frame();
  expect(t.starts[1].scene).toEqual({ id: 0 });
  t.finish[1]();
  await t.frame();
  t.show([0], false);
  manager.onMemoryPressure();
  t.show([0]);
  await t.frame();
  expect(t.starts[2].scene).toBeUndefined();
});
it("fallback obeys frame budget and never schedules the whole document in one turn", async () => {
  const t = setup(50, false);
  const mount = t.surface.mountInline;
  t.surface.mountInline = (el, input) => {
    t.charge(3.6);
    return mount(el, input);
  };
  await t.frame();
  expect(t.starts).toHaveLength(1);
  t.finish[0]();
  await t.frame();
  expect(t.starts).toHaveLength(2);
  await t.frame();
  expect(t.starts).toHaveLength(3);
  await t.frame();
  expect(t.starts).toHaveLength(3);
});

it("charges yielded vector staging and never publishes a partial tree", async () => {
  const t = setup(1);
  let chunks = 0;
  t.surface.mountInline = async (el, input) => {
    await input.stage!(() => {
      t.charge(0.5);
      if (++chunks < 10) return false;
      el.innerHTML = "<svg></svg>";
    });
    return { diagnostics: [], dispose() {} };
  };
  t.show([0]);
  await t.frame();
  await t.frame();
  expect(chunks).toBe(7);
  expect(t.root.querySelector("svg")).toBeNull();
  await t.frame();
  await t.frame();
  expect(chunks).toBe(10);
  expect(t.root.querySelectorAll("svg")).toHaveLength(1);
});

it("keeps the selected view across parking", async () => {
  const t = setup(1);
  const views: string[] = [];
  t.surface.mountInline = async (el, input) => {
    views.push(input.view ?? "graph");
    el.innerHTML = "<svg></svg>";
    return { diagnostics: [], views: ["graph", "matrix", "split"], setView() {}, dispose() {} };
  };
  t.show([0]);
  await t.frame();
  await t.frame();
  t.root.querySelector<HTMLButtonElement>("[data-view-mode=split]")!.click();
  await t.frame();
  t.show([0], false);
  await t.frame();
  await t.frame();
  t.show([0]);
  await t.frame();
  await t.frame();
  expect(views).toEqual(["graph", "split"]);
  expect(t.root.querySelector("[data-view-mode=split]")!.getAttribute("aria-pressed")).toBe("true");
});

it("speculates on at most one early slot without mounting, and cancels it on document reset", async () => {
  const prepare = vi.fn();
  const t = setup(50, true, prepare);
  expect(prepare).toHaveBeenCalledOnce();
  expect(t.starts).toHaveLength(0);
  const signal = prepare.mock.calls[0][2];
  t.show([0]);
  await t.frame();
  expect(t.starts[0].signal).toBe(signal);
  manager.syncSlots(t.root, [], t.overlay);
  expect(signal.aborted).toBe(true);
  t.finish[0]();
  await t.frame();
  expect(t.disposed).toEqual([0]);
});
