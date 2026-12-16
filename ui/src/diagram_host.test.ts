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
    slots,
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

const palette = {
  "--fm-cell-bg": "#f5eedc",
  "--fm-cell-stage-a": "#ede6d9",
  "--fm-cell-stage-b": "#dfd5c0",
  "--fm-cell-stage-halo": "#FFF9EA",
  "--fm-cell-border": "#c0ac90",
  "--fm-cell-inner-border": "#d6c9b8",
  "--fm-cell-bar-bg": "#fff8ec",
  "--fm-cell-bar-border": "#cdbcac",
  "--fm-cell-bar-ink": "#302013",
  "--fm-cell-bar-muted": "#634d3c",
  "--fm-cell-pill-bg": "#f7f3e9",
  "--fm-cell-pill-border": "#d8c7b1",
  "--fm-cell-accent": "#704a27",
  "--fm-cell-shadow": "#786652",
  "--fm-cell-radius": "29px",
  "--fm-cell-pattern": "grid",
};

it("buffers the latest snapshot per card until attach and replaces it on live refresh and reset", async () => {
  const t = setup(2);
  const [card, other] = t.nodes;
  const badge = card.querySelector(".diagram-lang-badge")!;
  const mount = t.surface.mountInline;
  const mutable = { ...palette };
  t.surface.mountInline = (el, input) => {
    input.onCellChrome!({ badge: "First", tokens: { "--fm-cell-bg": "#ffffff" } });
    if (input.fence.index === 0) input.onCellChrome!({ badge: "Editorial warm", tokens: mutable, polarity: "light" });
    return mount(el, input);
  };
  t.show([0, 1]);
  await t.frame();
  mutable["--fm-cell-bg"] = "invalid";
  expect(badge.textContent).toBe("mallard");
  expect(card.dataset.cellStyled).toBeUndefined();
  expect(card.style.getPropertyValue("--fm-cell-bg")).toBe("");
  t.finish[1]();
  t.finish[0]();
  await t.frame();
  expect(badge.textContent).toBe("mallard · Editorial warm");
  expect(other.querySelector(".diagram-lang-badge")!.textContent).toBe("mallard · First");
  expect(card.dataset.cellStyled).toBe("true");
  expect(card.dataset.cellPattern).toBe("grid");
  expect(card.dataset.cellPolarity).toBe("light");
  for (const [key, value] of Object.entries(palette)) expect(card.style.getPropertyValue(key)).toBe(value);
  const refresh = t.starts[0].onCellChrome!;
  for (const pattern of ["none", "dots", "lines", "grain", "bevel"]) {
    refresh({ badge: "<em>Text</em>", tokens: { "--fm-cell-pattern": pattern, "--fm-cell-radius": "0px" } });
    expect(badge.textContent).toBe("mallard · <em>Text</em>");
    expect(badge.childElementCount).toBe(0);
    expect(card.dataset.cellPattern).toBe(pattern);
    expect(card.style.getPropertyValue("--fm-cell-radius")).toBe("0px");
    expect(card.style.getPropertyValue("--fm-cell-bg")).toBe("");
  }
  refresh({ badge: "a".repeat(80), tokens: { "--fm-cell-bg": "#000000" }, polarity: "dark" });
  expect(card.dataset.cellPattern).toBe("none");
  expect(card.dataset.cellPolarity).toBe("dark");
  expect(badge.textContent).toBe("mallard · " + "a".repeat(80));
  for (const invalid of ["", "   ", "b".repeat(81), 1, null]) {
    refresh({ badge: invalid as string });
    expect(badge.textContent).toBe("mallard");
  }
  refresh({ badge: "Text only" });
  expect(badge.textContent).toBe("mallard · Text only");
  expect(card.dataset.cellStyled).toBeUndefined();
  refresh({ tokens: palette });
  refresh({});
  expect(badge.textContent).toBe("mallard");
  expect(card.dataset.cellStyled).toBeUndefined();
  expect(card.dataset.cellPattern).toBeUndefined();
  expect(card.dataset.cellPolarity).toBeUndefined();
  for (const key of Object.keys(palette)) expect(card.style.getPropertyValue(key)).toBe("");
  expect(other.style.getPropertyValue("--fm-cell-bg")).toBe("#ffffff");
  refresh({ badge: "Plate", tokens: { "--fm-cell-stage-bg": "#112233", "--fm-cell-stage-pattern": "grid" } });
  expect(card.dataset.cellPattern).toBe("grid");
  expect(card.style.getPropertyValue("--fm-cell-stage-bg")).toBe("#112233");
  expect(badge.getAttribute("title")).toBe("mallard · Plate");
});

it("rejects an entire malformed contribution without crashing or partially replacing the last valid palette", async () => {
  const t = setup(1);
  t.show([0]);
  await t.frame();
  const emit = t.starts[0].onCellChrome!;
  const card = t.nodes[0];
  emit({ badge: "Keep", tokens: palette });
  emit({ tokens: { "--fm-cell-bg": "red" } });
  t.finish[0]();
  await t.frame();
  const original = card.outerHTML;
  expect(card.dataset.cellStyled).toBe("true");
  const reject = (value: unknown) => {
    expect(() => emit(value as Parameters<typeof emit>[0])).not.toThrow();
    expect(card.outerHTML).toBe(original);
  };
  for (const [key, bad] of [
    ["--fm-cell-bg", "url(elsewhere)"],
    ["--fm-cell-bar-ink", "#abc"],
    ["--fm-cell-accent", "#11223344"],
    ["--fm-cell-shadow", "var(--text)"],
    ["--fm-cell-stage-a", "#abcdeg"],
    ["--fm-cell-stage-b", ["#abcdef"]],
    ["--fm-cell-stage-bg", "url(elsewhere)"],
    ["--fm-cell-stage-pattern", "repeat"],
    ["--fm-cell-pill-bg", "#ffffff;display:none"],
    ["--fm-cell-border", null],
    ["--fm-cell-pattern", "Dots"],
    ["--fm-cell-pattern", "unknown"],
    ["--fm-cell-pattern", "grid "],
    ["--fm-cell-radius", "30px"],
    ["--fm-cell-radius", "09px"],
    ["--fm-cell-radius", "-1px"],
    ["--fm-cell-radius", "1em"],
    ["--fm-cell-radius", "1.5px"],
    ["--fm-cell-radius", "0"],
    ["--fm-cell-other", "#123456"],
    ["--fm-cell-parked-h", "5px"],
    ["--fm-doc-ink", "#123456"],
    ["color", "#000000"],
    ["--FM-CELL-BG", "#012345"],
  ] as const) {
    reject({ badge: "Replace", tokens: { "--fm-cell-inner-border": "#101010", [key]: bad } });
  }
  for (const malformed of [null, 1, [], { tokens: null }, { tokens: [] }, { tokens: false }]) reject(malformed);
  reject({
    get tokens() {
      throw Error("Unavailable");
    },
  });
  expect(card.querySelector("svg")).toBeTruthy();
});

it("holds the measured height before disposal, resets styling on park and ignores obsolete generations", async () => {
  const t = setup(1);
  const card = t.nodes[0];
  const body = card.querySelector<HTMLElement>(".diagram-mount-target")!;
  const badge = card.querySelector(".diagram-lang-badge")!;
  let height = 427;
  Object.defineProperty(body, "offsetHeight", { get: () => (body.querySelector("svg") ? height : 0) });
  const mount = t.surface.mountInline;
  t.surface.mountInline = async (el, input) => {
    const handle = await mount(el, input);
    return {
      ...handle,
      dispose() {
        el.innerHTML = "";
        handle.dispose();
      },
    };
  };
  for (const [i, expected] of ["427px", "427px", "120px"].entries()) {
    t.show([0]);
    await t.frame();
    const emit = t.starts[i].onCellChrome!;
    emit({ badge: "New", tokens: palette });
    t.finish[i]();
    await t.frame();
    await t.frame();
    expect(body.dataset.surfaceStatus).toBe("mounted");
    if (i) t.starts[i - 1].onCellChrome!({ badge: "Stale" });
    expect(badge.textContent).toBe("mallard · New");
    t.show([0], false);
    await t.frame();
    await t.frame();
    expect(body.dataset.surfaceStatus).toBe("parked");
    expect(body.style.getPropertyValue("--fm-cell-parked-h")).toBe(expected);
    emit({ badge: "Stale", tokens: palette });
    expect(badge.textContent).toBe("mallard");
    expect(card.dataset.cellStyled).toBeUndefined();
    expect(card.style.getPropertyValue("--fm-cell-bg")).toBe("");
    height = i === 0 ? 119 : 120;
  }
});

it("drops cancelled buffered updates and clears a mounted card when the manager is disposed", async () => {
  const t = setup(1);
  const card = t.nodes[0];
  t.show([0]);
  await t.frame();
  t.starts[0].onCellChrome!({ badge: "Old", tokens: palette });
  t.show([0], false);
  t.finish[0]();
  await t.frame();
  t.show([0]);
  await t.frame();
  t.finish[1]();
  await t.frame();
  t.starts[0].onCellChrome!({ badge: "Old", tokens: palette });
  expect(card.querySelector(".diagram-lang-badge")!.textContent).toBe("mallard");
  expect(card.dataset.cellStyled).toBeUndefined();
  const refresh = t.starts[1].onCellChrome!;
  refresh({ badge: "New", tokens: palette });
  expect(card.dataset.cellStyled).toBe("true");
  manager.dispose();
  refresh({ badge: "Late", tokens: palette });
  expect(card.dataset.cellStyled).toBeUndefined();
  expect(card.style.getPropertyValue("--fm-cell-bg")).toBe("");
  expect(card.querySelector(".diagram-lang-badge")!.textContent).toBe("mallard");
});

it.each([
  [385, "475 367 225 461"],
  [19.4, "475 0 225 828"],
  [null, "0 0 700 828"],
])("only trims large, measurable frame margins at y=%s", async (y, expected) => {
  const t = setup(1);
  const bounds = vi.fn(() => {
    if (y === null) throw Error("hidden");
    return { x: 493, y, width: 184, height: 403 };
  });
  t.surface.mountInline = async (el) => {
    el.innerHTML = '<div class="fastmd-open-bw-surface"><svg viewBox="0 0 700 828">' +
      '<rect width="700" height="828" fill="var(--bw-background)" stroke="none"/></svg></div>';
    Object.assign(el.querySelector("svg")!, { getBBox: bounds });
    return { diagnostics: [], dispose() {} };
  };
  t.show([0]);
  await t.frame();
  expect(bounds).toHaveBeenCalledOnce();
  expect(t.root.querySelector("rect")!.hasAttribute("display")).toBe(false);
  expect(t.root.querySelector("svg")!.getAttribute("viewBox")).toBe(expected);
});

it("reserves subpixel height and both plate ratios through parking and remount", async () => {
  const t = setup(1);
  t.surface.mountInline = async (el) => {
    el.innerHTML = '<div data-view-mode="split"><div data-pane="graph"><svg viewBox="0 0 400 200"></svg></div>' +
      '<div data-pane="matrix"><svg viewBox="0 0 200 300"></svg></div></div>';
    return { diagnostics: [], views: ["graph", "split"], setView() {}, dispose() {} };
  };
  t.show([0]);
  await t.frame();
  const body = t.root.querySelector<HTMLElement>(".diagram-mount-target")!;
  const controls = t.root.querySelector('[role="group"]')!;
  expect(controls.querySelector('[aria-pressed="true"]')?.textContent).toBe("Split");
  body.style.height = "317.625px";
  t.show([0], false);
  await t.frame();
  await t.frame();
  expect(body.style.getPropertyValue("--fm-cell-parked-h")).toBe("317.625px");
  expect(body.dataset.plates).toBe("2");
  expect(body.style.getPropertyValue("--plate-a")).toBe("0.5");
  expect(body.style.getPropertyValue("--plate-b")).toBe("1.5");
  expect(controls.childElementCount).toBe(0);
  expect(controls.hasAttribute("data-has-views")).toBe(true);
  t.show([0]);
  await t.frame();
  expect(body.dataset.surfaceStatus).toBe("mounted");
  expect(controls.querySelector('[aria-pressed="true"]')?.textContent).toBe("Split");
});

it("transfers one live view to the inspector and returns the committed mode and focus to the card", async () => {
  const t = setup(1);
  const dispose = vi.fn();
  const pending = Promise.withResolvers<void>();
  const setView = vi.fn().mockRejectedValueOnce(Error()).mockReturnValueOnce(pending.promise);
  const modes: Array<string | undefined> = [];
  t.surface.mountInline = async (_el, input) => {
    modes.push(input.view);
    return { diagnostics: [], views: ["matrix", "split"], setView, dispose };
  };
  t.show([0]);
  await t.frame();
  const inspect = t.root.querySelector<HTMLButtonElement>("[data-action=diagram-expand]")!;
  inspect.click();
  await t.frame();
  expect(dispose).toHaveBeenCalledOnce();
  expect(t.root.querySelector("[data-surface-status=parked]")).toBeTruthy();
  const group = t.overlay.querySelector('[aria-label="Diagram view"]')!;
  const split = group.querySelector<HTMLButtonElement>("[data-view-mode=split]")!;
  split.focus();
  split.click();
  await t.frame();
  expect(split.title).toContain("Try again");
  expect(split.getAttribute("aria-pressed")).toBe("false");
  split.click();
  split.click();
  expect(setView).toHaveBeenCalledTimes(2);
  expect(group.getAttribute("aria-busy")).toBe("true");
  expect(document.activeElement).toBe(split);
  pending.resolve();
  await t.frame();
  expect(split.title).toBe("");
  expect(split.getAttribute("aria-pressed")).toBe("true");
  expect(group.hasAttribute("aria-busy")).toBe(false);
  expect(manager.collapseExpandedCanvas()).toBe(true);
  await t.frame();
  expect(document.activeElement).toBe(inspect);
  expect(modes).toEqual([undefined, "matrix", "split"]);
  expect(dispose).toHaveBeenCalledTimes(2);
  expect(t.root.querySelector('[aria-pressed="true"]')?.textContent).toBe("Split");
});

it("retains only the latest contribution while a completed mount waits for frame credit", async () => {
  const t = setup(1);
  const mount = t.surface.mountInline;
  t.surface.mountInline = (el, input) => {
    t.charge(4);
    return mount(el, input);
  };
  const card = t.nodes[0];
  t.show([0]);
  await t.frame();
  for (const [index, cancel] of [true, false].entries()) {
    const emit = t.starts[index].onCellChrome!;
    emit({ badge: "First", tokens: palette });
    t.finish[index]();
    await Promise.resolve();
    emit({ badge: "Latest", tokens: { "--fm-cell-pattern": "lines" } });
    expect(card.querySelector("svg")).toBeNull();
    expect(card.dataset.cellStyled).toBeUndefined();
    if (cancel) t.show([0], false);
    await t.frame();
    if (cancel) {
      expect(t.disposed).toEqual([0]);
      expect(card.dataset.cellStyled).toBeUndefined();
      t.show([0]);
      await t.frame();
    }
  }
  expect(card.querySelector("svg")).toBeTruthy();
  expect(card.dataset.cellPattern).toBe("lines");
  expect(card.querySelector(".diagram-lang-badge")!.textContent).toBe("mallard · Latest");
});

it.each([false, true])("uses the same validated chrome for expanded panels (interactive %s)", async (interactive) => {
  const t = setup(1);
  t.surface.supportsInteractiveCanvas = interactive;
  let input!: DiagramFenceInput;
  const mount = async (_: unknown, next: DiagramFenceInput) => {
    input = next;
    input.onCellChrome!({ badge: "Expanded", tokens: palette });
    return { diagnostics: [], dispatch() {}, selectCell: () => [], dispose() {} };
  };
  if (interactive) t.surface.mountExpandedCanvas = mount;
  else t.surface.mountInline = mount;
  await manager.openExpandedCanvas(t.slots[0], t.overlay);
  const panel = t.overlay.querySelector<HTMLElement>(".diagram-expanded-panel")!;
  const title = panel.querySelector(".diagram-expanded-header strong")!;
  expect(panel.dataset.cellStyled).toBe("true");
  expect(panel.dataset.cellPattern).toBe("grid");
  expect(panel.style.getPropertyValue("--fm-cell-stage-a")).toBe(palette["--fm-cell-stage-a"]);
  expect(title.textContent).toBe("mallard · Expanded");
  input.onCellChrome!({ badge: "Invalid", tokens: { "--fm-cell-pattern": "bad" } });
  expect(title.textContent).toBe("mallard · Expanded");
  input.onCellChrome!({ tokens: { "--fm-cell-bg": "#111111" } });
  expect(title.textContent).toBe("mallard");
  expect(panel.style.getPropertyValue("--fm-cell-bg")).toBe("#111111");
  expect(panel.style.getPropertyValue("--fm-cell-stage-a")).toBe("");
  expect(t.nodes[0].dataset.cellStyled).toBeUndefined();
  manager.collapseExpandedCanvas();
  input.onCellChrome!({ badge: "Late", tokens: palette });
  expect(panel.style.getPropertyValue("--fm-cell-bg")).toBe("");
  expect(panel.dataset.cellStyled).toBeUndefined();
  expect(title.textContent).toBe("mallard");
});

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
