import {
  assertDiagramSurfacePort,
  type DiagramSourcePatch,
  type DiagramSurfaceMountHandle as Handle,
  type DiagramSurfacePort,
  type Polarity,
  type DiagramFenceInput,
  type DualViewMode,
} from "@fastmd/diagram-port";
import type { DiagramSlot } from "@fastmd/ui-host";
import { HeightIndex, PriorityQueue, type Priority } from "./diagram_queue";

export interface DiagramSlotManagerOptions {
  surface: DiagramSurfacePort | null;
  getPolarity: () => Polarity;
  prepareFirst?: import("./types").ShellMountOptions["prepareFirst"];
  writable?: () => boolean;
  cache?: { get: (index: number) => unknown; put: (index: number, scene: unknown, bytes: number) => void };
  onEditSource: (slot: DiagramSlot) => void;
  onPatch: (patch: DiagramSourcePatch) => void | Promise<void>;
  onExpandedChange?: (expanded: boolean) => void;
}
type Card = Priority & {
  el: HTMLElement;
  label: HTMLElement;
  slot: DiagramSlot;
  body: HTMLElement;
  controls: HTMLElement;
  near: boolean;
  outside: number;
  generation: number;
  abort?: AbortController;
  handle?: Handle;
  running: boolean;
  view?: DualViewMode;
  scene?: unknown;
  bytes: number;
};
type Completion = { card: Card; generation: number; handle: Handle; target: HTMLElement; attachChrome: () => void };
type Stage = { card: Card; generation: number; run: () => void };
type DiagramCellChrome = Parameters<NonNullable<DiagramFenceInput["onCellChrome"]>>[0];
const cellColors = new Set([
  "--fm-cell-bg",
  "--fm-cell-stage-bg",
  "--fm-cell-stage-a",
  "--fm-cell-stage-b",
  "--fm-cell-stage-halo",
  "--fm-cell-border",
  "--fm-cell-inner-border",
  "--fm-cell-bar-bg",
  "--fm-cell-bar-border",
  "--fm-cell-bar-ink",
  "--fm-cell-bar-muted",
  "--fm-cell-pill-bg",
  "--fm-cell-pill-border",
  "--fm-cell-accent",
  "--fm-cell-shadow",
]);
function validCellToken(key: string, value: string) {
  if (typeof value !== "string") return false;
  if (key === "--fm-cell-pattern" || key === "--fm-cell-stage-pattern")
    return /^(none|dots|grid|grain|lines|bevel)$/.test(value);
  if (key === "--fm-cell-radius") return /^(?:[0-9]|[12][0-9])px$/.test(value);
  return cellColors.has(key) && /^[#][a-f0-9]{6}$/i.test(value);
}

// Snapshot the whole contribution before touching the DOM or queuing a detached mount.
function readCellChrome(chrome: DiagramCellChrome): DiagramCellChrome | undefined {
  try {
    if (!chrome || typeof chrome !== "object" || Array.isArray(chrome)) return;
    const { badge, tokens = {}, polarity } = chrome;
    if (!tokens || typeof tokens !== "object" || Array.isArray(tokens)) return;
    const entries = Object.entries(tokens);
    if (entries.some(([key, value]) => !validCellToken(key, value))) return;
    return {
      badge: typeof badge === "string" && badge.length <= 80 ? badge.trim() : undefined,
      polarity: polarity === "dark" || polarity === "light" ? polarity : undefined,
      tokens: Object.fromEntries(entries),
    };
  } catch {
    return;
  }
}

// Each mount generation has its own signal and one pending update, even when the element is reused.
function bindCellChrome(el: HTMLElement, label: HTMLElement, lang: string, signal: AbortSignal) {
  let attached = false;
  let pending: DiagramCellChrome | undefined;
  let applied: string[] = [];
  const apply = ({ badge, tokens = {}, polarity }: DiagramCellChrome) => {
    label.textContent = badge ? lang + " · " + badge : lang;
    label.title = label.textContent;
    for (const key of applied) el.style.removeProperty(key);
    applied = Object.keys(tokens);
    for (const key of applied) el.style.setProperty(key, tokens[key]);
    if (applied.length) {
      el.dataset.cellStyled = "true";
      el.dataset.cellPattern = tokens["--fm-cell-stage-pattern"] ?? tokens["--fm-cell-pattern"] ?? "none";
    } else {
      delete el.dataset.cellStyled;
      delete el.dataset.cellPattern;
    }
    if (polarity) el.dataset.cellPolarity = polarity;
    else delete el.dataset.cellPolarity;
  };
  signal.addEventListener(
    "abort",
    () => {
      pending = undefined;
      if (attached) apply({});
    },
    { once: true },
  );
  return {
    onCellChrome(chrome: DiagramCellChrome) {
      if (signal.aborted) return;
      const next = readCellChrome(chrome);
      if (!next || signal.aborted) return;
      if (attached) apply(next);
      else pending = next;
    },
    attachChrome() {
      attached = true;
      if (pending) apply(pending);
      pending = undefined;
    },
  };
}

function button(label: string, name: string, click: () => void) {
  const b = document.createElement("button");
  b.type = "button";
  b.className = "diagram-action-btn";
  b.dataset.action = name;
  b.textContent = label;
  b.onclick = click;
  return b;
}
// Some framed vectors include a large empty coordinate origin. Measure the ink once
// without the full-viewport backing rectangle, leaving plate artwork and paths alone.
function fitVector(target: HTMLElement) {
  const svg = target.querySelector("svg");
  if (!svg) return;
  svg.setAttribute("preserveAspectRatio", "xMidYMid meet");
  if (!svg.parentElement?.matches(".fastmd-open-bw-surface") || !svg.getBBox) return;
  const paper = svg.querySelector(':scope > rect[fill="var(--bw-background)"][stroke="none"]:not([display])');
  const box = svg.viewBox?.baseVal;
  if (!paper || !box?.width || !box.height || box.x || box.y ||
      Number(paper.getAttribute("width")) !== box.width || Number(paper.getAttribute("height")) !== box.height)
    return;
  paper.setAttribute("display", "none");
  try {
    const { x, y, width, height } = svg.getBBox();
    if (!(x >= 0 && y >= 0 && width > 0 && height > 0 && x + width <= box.width && y + height <= box.height))
      return;
    const left = x > box.width / 4 ? Math.max(0, Math.floor(x) - 18) : 0;
    const top = y > box.height / 4 ? Math.max(0, Math.floor(y) - 18) : 0;
    if (left || top)
      svg.setAttribute("viewBox", [left, top, box.width - left, box.height - top].join(" "));
  } catch {
    // A hidden SVG can have no layout box. Keep its original viewport.
  } finally {
    paper.removeAttribute("display");
  }
}
function viewControls(handle: Handle, controls: HTMLElement, target: HTMLElement, card: Pick<Card, "view">) {
  fitVector(target);
  controls.replaceChildren();
  controls.removeAttribute("aria-busy");
  const views = handle.views;
  if (!views?.length || !handle.setView) return;
  controls.setAttribute("role", "group");
  controls.setAttribute("aria-label", "Diagram view");
  const rendered = target.querySelector<HTMLElement>("[data-view-mode], [data-fastmd-view]")?.dataset;
  const active = rendered?.viewMode ?? rendered?.fastmdView ?? card.view ?? "graph";
  card.view = views.find((v) => v === active) ?? views[0];
  for (const mode of views) {
    const b = button(mode[0].toUpperCase() + mode.slice(1), "diagram-view", async () => {
      if (controls.hasAttribute("aria-busy") || !controls.contains(b) || card.view === mode) return;
      const buttons = Array.from(controls.querySelectorAll("button"));
      controls.setAttribute("aria-busy", "true");
      for (const btn of buttons) btn.setAttribute("aria-disabled", "true");
      try {
        await handle.setView!(mode);
        if (!controls.contains(b)) return;
        card.view = mode;
        fitVector(target);
        b.removeAttribute("title");
        for (const btn of buttons) btn.setAttribute("aria-pressed", String(btn === b));
      } catch {
        if (controls.contains(b)) b.title = "View unavailable. Try again.";
      } finally {
        if (controls.contains(b)) controls.removeAttribute("aria-busy");
        for (const btn of buttons) btn.removeAttribute("aria-disabled");
      }
    });
    b.dataset.viewMode = mode;
    b.setAttribute("aria-pressed", String(mode === card.view));
    controls.append(b);
  }
}
export class DiagramSlotManager {
  private options: DiagramSlotManagerOptions;
  private surface: DiagramSurfacePort | null;
  private observer?: IntersectionObserver;
  private resize?: ResizeObserver;
  private cards: Card[] = [];
  private byElement = new Map<Element, Card>();
  private pending = new PriorityQueue<Card>();
  private near = new Set<Card>();
  private live = new Set<Card>();
  private done: Completion[] = [];
  private ledger?: { run: (c: Card, work: () => void) => boolean };
  private stages: Stage[] = [];
  private epoch = 0;
  private inFlight = 0;
  private frame = 0;
  private tick = 0;
  private idle?: number;
  private speculative = false;
  private seed?: AbortController;
  private prev = 0;
  private y = 0;
  private geometry?: HeightIndex;
  private life?: AbortController;
  private readOnly = true;
  private updateSourceAction(c: Card) {
    const action = c.controls.parentElement!.querySelector(
      '[data-action="diagram-copy"],[data-action="diagram-edit-source"]',
    );
    const current = this.readOnly
      ? button("Copy source", "diagram-copy", () => void navigator.clipboard?.writeText(c.slot.source))
      : button("Edit source", "diagram-edit-source", () => this.options.onEditSource(c.slot));
    if (action) action.replaceWith(current);
    else c.controls.parentElement!.append(current);
  }
  private cacheBytes = 0;
  private inspector?: { element: HTMLElement; handle?: Handle; abort: AbortController; card?: Card };
  constructor(options: DiagramSlotManagerOptions) {
    this.options = options;
    this.surface = options.surface;
    if (this.surface) assertDiagramSurfacePort(this.surface);
    this.setReadOnly(!options.writable?.());
  }
  getSurfacePort() {
    return this.surface;
  }
  setSurfacePort(surface: DiagramSurfacePort | null) {
    if (surface) assertDiagramSurfacePort(surface);
    if (this.surface !== surface) {
      this.clear();
      this.surface?.dispose();
      this.surface = surface;
    }
    surface?.setPolarity(this.options.getPolarity());
    surface?.setReadOnly(this.readOnly);
  }
  setPolarity(p: Polarity) {
    this.surface?.setPolarity(p);
  }
  setReadOnly(value: boolean) {
    if (this.readOnly !== value) {
      this.readOnly = value;
      for (const card of this.cards) this.updateSourceAction(card);
    }
    this.surface?.setReadOnly(value);
  }
  isExpanded() {
    return !!this.inspector;
  }
  syncSlots(root: HTMLElement, slots: readonly DiagramSlot[], overlay: HTMLElement) {
    this.clear();
    if (!slots.length) return;
    const epoch = this.epoch;
    const first = slots[0];
    if (
      this.surface &&
      this.options.prepareFirst &&
      this.inFlight < 2 &&
      first.startLine <= 12 &&
      first.source.length <= 32768 &&
      !this.options.cache?.get(first.index)
    ) {
      this.seed = new AbortController();
      this.options.prepareFirst(this.surface, first, this.seed.signal);
    }
    const nodes = root.querySelectorAll<HTMLElement>(".diagram-slot[data-diagram-index]");
    for (const el of nodes) {
      const slot = slots[Number(el.dataset.diagramIndex)];
      if (!slot) continue;
      const card = this.decorate(el, slot, overlay);
      this.cards.push(card);
      this.byElement.set(el, card);
    }
    if (!this.surface) return;
    const { signal } = (this.life = new AbortController());
    if (typeof IntersectionObserver !== "undefined") {
      this.observer = new IntersectionObserver(
        (entries) => {
          if (this.epoch !== epoch) return;
          for (const entry of entries) {
            const card = this.byElement.get(entry.target);
            if (card) this.visibility(card, entry.isIntersecting);
          }
          this.schedule();
        },
        { rootMargin: "400px 0px", threshold: 0 },
      );
      for (const c of this.cards) this.observer.observe(c.el);
    } else if (typeof ResizeObserver !== "undefined") {
      this.resize = new ResizeObserver(this.invalidate);
      this.resize.observe(root);
    }
    window.addEventListener("scroll", this.schedule, { passive: true, signal });
    window.addEventListener("resize", this.invalidate, { passive: true, signal });
    root.addEventListener("focusout", this.schedule, { signal });
    this.schedule();
  }
  private decorate(el: HTMLElement, slot: DiagramSlot, overlay: HTMLElement): Card {
    el.classList.add("diagram-card");
    el.setAttribute("role", "figure");
    el.setAttribute("aria-label", slot.lang + " " + (slot.index + 1));
    const bar = document.createElement("div");
    bar.className = "diagram-card-bar";
    bar.dataset.role = "diagram-card-bar";
    const label = document.createElement("span");
    label.textContent = slot.lang;
    label.className = "diagram-lang-badge";
    const actions = document.createElement("div");
    actions.className = "diagram-card-actions";
    const controls = document.createElement("span");
    const body = document.createElement("div");
    body.className = "diagram-mount-target";
    body.dataset.role = "diagram-mount";
    body.dataset.surfaceStatus = this.surface ? "reserved" : "unattached";
    body.title = "Double-click to edit diagram source";
    const card: Card = {
      el,
      label,
      body,
      slot,
      controls,
      ordinal: slot.index,
      visible: false,
      ahead: false,
      near: false,
      outside: 0,
      distance: 0,
      tick: 0,
      generation: 0,
      running: false,
      bytes: 0,
    };
    actions.append(controls);
    if (this.surface)
      actions.append(button("Inspect", "diagram-expand", () => void this.openExpandedCanvas(slot, overlay)));
    this.updateSourceAction(card);
    bar.append(label, actions);
    el.replaceChildren(bar, body);
    return card;
  }
  private visibility(c: Card, near: boolean) {
    if (c.near === near) return;
    c.near = near;
    c.outside = 0;
    if (near) {
      c.tick = this.tick;
      this.near.add(c);
    } else {
      if (c.ordinal === 0) this.cancelSeed();
      this.near.delete(c);
      this.pending.remove(c);
      if (c.running) {
        c.generation++;
        c.abort?.abort();
      }
    }
  }
  private invalidate = () => {
    this.geometry = undefined;
    this.schedule();
  };
  private schedule = () => {
    if (this.life && !this.frame) this.frame = requestAnimationFrame(this.pump);
  };
  private measure() {
    const y = window.scrollY,
      h = window.innerHeight,
      down = y >= this.y;
    this.y = y;
    // Seed the first visible vector before indexing the full fallback range.
    const first = this.tick === 1 ? this.cards[0] : undefined;
    const rect = first?.el.getBoundingClientRect();
    if (first && rect?.height && rect.bottom > 0 && rect.top < h) {
      this.visibility(first, true);
      if (!this.observer) this.schedule();
    } else if (!this.observer) {
      this.geometry ??= new HeightIndex(this.cards.map((c) => c.el.getBoundingClientRect().top + y));
      const start = this.geometry.lower(y - 400),
        end = this.geometry.lower(y + h + 400);
      for (const c of this.near) if (c.ordinal < start || c.ordinal > end) this.visibility(c, false);
      for (let i = start; i <= end && i < this.cards.length; i++) {
        const c = this.cards[i],
          r = c.el.getBoundingClientRect();
        this.visibility(c, r.bottom >= -400 && r.top <= h + 400);
      }
    }
    if (first && !first.near) this.cancelSeed();
    for (const c of this.near) {
      const r = c.el.getBoundingClientRect();
      c.visible = r.bottom >= 0 && r.top <= h;
      c.ahead = down ? r.top >= 0 : r.bottom <= h;
      c.distance = Math.max(0, -r.bottom, r.top - h);
      if (c !== this.inspector?.card && !c.handle && !c.running && c.body.dataset.surfaceStatus !== "error")
        this.pending.add(c);
    }
  }
  private park(c: Card) {
    // CSS height retains subpixels and excludes the reader's transient width transform.
    const height = parseFloat(getComputedStyle(c.body).height) || c.body.offsetHeight;
    if (height >= 120) c.body.style.setProperty("--fm-cell-parked-h", height + "px");
    const vector = c.body.firstElementChild;
    const panes = vector?.querySelectorAll<SVGSVGElement>(
      ":scope > .fastmd-open-bw-surface > svg, :scope > [data-view-mode] > [data-pane] > svg",
    );
    const ratios = Array.from(panes ?? [], (svg) => {
      const box = svg.viewBox?.baseVal;
      return box?.width > 0 ? box.height / box.width : 0;
    });
    // Reflow known plates in CSS while parked, without observers or retained surface DOM.
    c.body.removeAttribute("data-plates");
    if (ratios.length && ratios.length <= 2 && ratios.every((r) => Number.isFinite(r) && r > 0)) {
      c.body.dataset.plates = String(ratios.length);
      c.body.style.setProperty("--plate-a", String(ratios[0]));
      c.body.style.setProperty("--plate-b", String(ratios[1] ?? 0));
      const framed = vector?.firstElementChild?.matches(".fastmd-open-bw-surface");
      c.body.style.setProperty("--frame-inset", framed ? "18px" : "0px");
    }
    this.live.delete(c);
    c.abort?.abort();
    c.generation++;
    c.handle?.dispose();
    c.handle = undefined;
    c.body.replaceChildren();
    c.controls.replaceChildren();
    c.body.dataset.surfaceStatus = "parked";
  }
  private attach({ card: c, generation, handle, target, attachChrome }: Completion) {
    this.inFlight--;
    c.running = false;
    if (generation !== c.generation || !c.near || c.abort?.signal.aborted) {
      handle.dispose();
      this.schedule();
      return;
    }
    c.handle = handle;
    c.body.replaceChildren(target);
    c.body.dataset.surfaceStatus = "mounted";
    attachChrome();
    this.live.add(c);
    viewControls(handle, c.controls, target, c);
    c.controls.toggleAttribute("data-has-views", !!c.controls.childElementCount);
    if (!this.observer) this.geometry = undefined;
    if (!c.scene && handle.scene) {
      const bytes = handle.sceneBytes ?? 0;
      if (this.options.cache) this.options.cache.put(c.ordinal, handle.scene, bytes);
      else if (bytes > 0 && this.cacheBytes + bytes <= 4 * 1024 * 1024) {
        c.scene = handle.scene;
        this.cacheBytes += c.bytes = bytes;
      }
    }
  }
  private pump = (time: number) => {
    this.frame = 0;
    this.tick++;
    const start = performance.now(),
      slice = time - this.prev < 11 && this.prev > 0 ? 2 : 4;
    this.prev = time;
    const admitted = new Set<Card>();
    // Count work across rAF, worker messages and promise completions, excluding worker wait time.
    let spent = 0;
    const fits = (card: Card) => performance.now() - start < slice - 0.5 && (admitted.size < 2 || admitted.has(card));
    this.ledger = undefined;
    this.measure();
    let again = false;
    for (const c of this.live) {
      if (c.near || c.el.contains(document.activeElement) || c.el.closest(".is-editing")) continue;
      if (++c.outside >= 2 && fits(c)) this.park(c);
      else again = true;
    }
    while (this.stages.length && fits(this.stages[0].card)) {
      const stage = this.stages.shift()!;
      admitted.add(stage.card);
      stage.run();
    }
    while (this.done.length && fits(this.done[0].card)) {
      const completion = this.done.shift()!;
      admitted.add(completion.card);
      this.attach(completion);
    }
    while (this.pending.size && this.inFlight < 2 && fits(this.pending.first)) {
      const c = this.pending.first;
      if (this.live.size + this.inFlight >= 6) {
        const victim = [...this.live]
          .filter(
            (v) => (!v.near || !v.visible) && !v.el.contains(document.activeElement) && !v.el.closest(".is-editing"),
          )
          .sort((a, b) => Number(a.near) - Number(b.near) || b.distance - a.distance)[0];
        if (!victim || (!c.visible && victim.near && victim.distance <= c.distance)) break;
        this.park(victim);
        if (!fits(c)) {
          again = true;
          break;
        }
      }
      if (!c.visible && !this.speculative && typeof requestIdleCallback === "function") {
        if (this.idle === undefined)
          this.idle = requestIdleCallback(
            (deadline) => {
              this.idle = undefined;
              this.speculative = deadline.timeRemaining() > 1 || deadline.didTimeout;
              this.schedule();
            },
            { timeout: 32 },
          );
        break;
      }
      this.pending.remove(c);
      admitted.add(c);
      this.start(c);
    }
    this.speculative = false;
    spent = performance.now() - start;
    this.ledger = {
      run: (card, work) => {
        if (!admitted.has(card) || spent >= slice - 0.5) return false;
        const then = performance.now();
        try {
          work();
        } finally {
          spent += performance.now() - then;
        }
        return true;
      },
    };
    if (
      again ||
      this.done.length ||
      this.stages.length ||
      (this.pending.size && this.inFlight < 2 && this.live.size < 6 && this.idle === undefined)
    )
      this.schedule();
  };
  private input(
    slot: DiagramSlot,
    signal: AbortSignal,
    onCellChrome: DiagramFenceInput["onCellChrome"],
  ): DiagramFenceInput {
    return {
      fence: slot,
      polarity: this.options.getPolarity(),
      signal,
      chromeOwner: "host",
      onCellChrome,
      ...(!this.readOnly
        ? {
            onPatch: (patch: DiagramSourcePatch) => {
              if (!signal.aborted && !this.readOnly && patch.fenceIndex === slot.index)
                void this.options.onPatch(patch);
            },
          }
        : {}),
    };
  }
  private start(card: Card) {
    const generation = ++card.generation;
    const { signal } = (card.abort = card.ordinal === 0 && this.seed ? this.seed : new AbortController());
    if (card.ordinal === 0) this.seed = undefined;
    else this.cancelSeed();
    const target = document.createElement("div");
    target.className = "diagram-vector";
    card.running = true;
    this.inFlight++;
    card.body.dataset.surfaceStatus = "mounting";
    const { onCellChrome, attachChrome } = bindCellChrome(card.el, card.label, card.slot.lang, signal);
    const input = this.input(card.slot, signal, onCellChrome);
    const scene = this.options.cache?.get(card.ordinal) ?? card.scene;
    if (scene) input.scene = scene;
    if (card.view) input.view = card.view;
    input.stage = (work) =>
      new Promise((resolve, reject) => {
        if (signal.aborted) return reject(signal.reason);
        let more = true;
        const step = {
          card,
          generation,
          run: () => {
            more = false;
            try {
              signal.throwIfAborted();
              more = work() === false;
              if (!more) resolve();
            } catch (e) {
              reject(e);
            }
          },
        };
        // A ready worker can finish several small batches in the remaining frame credit.
        while (more && this.ledger?.run(card, step.run)) {}
        const resume: Stage = {
          card,
          generation,
          run: () => {
            step.run();
            if (more) this.stages.push(resume);
          },
        };
        if (more) this.stages.push(resume);
        this.schedule();
      });
    const finish = (handle?: Handle) => {
      if (!handle || signal.aborted || card.generation !== generation) {
        handle?.dispose();
        card.running = false;
        this.inFlight--;
        if (!signal.aborted) {
          card.abort?.abort();
          card.body.dataset.surfaceStatus = "error";
          card.body.replaceChildren(
            button("Retry", "diagram-retry", () => {
              card.body.dataset.surfaceStatus = "reserved";
              this.schedule();
            }),
          );
        }
      } else {
        const completion = { card, generation, handle, target, attachChrome };
        if (!this.ledger?.run(card, () => this.attach(completion))) this.done.push(completion);
      }
      this.schedule();
    };
    try {
      void this.surface!.mountInline(target, input).then(finish, () => finish());
    } catch {
      finish();
    }
  }
  async openExpandedCanvas(slot: DiagramSlot, overlay: HTMLElement) {
    if (!this.surface) return;
    this.collapseExpandedCanvas();
    const abort = new AbortController();
    const card = this.cards[slot.index];
    this.inspector = { element: overlay, abort, card };
    if (card) {
      this.pending.remove(card);
      if (card.handle) this.park(card);
      else if (card.running) card.abort?.abort();
    }
    this.options.onExpandedChange?.(true);
    const panel = document.createElement("div");
    panel.className = "diagram-expanded-panel";
    panel.setAttribute("role", "region");
    panel.setAttribute("aria-label", "Inspect " + slot.lang + " " + (slot.index + 1));
    const header = document.createElement("div");
    header.className = "diagram-expanded-header";
    const title = document.createElement("strong");
    title.className = "diagram-lang-badge";
    title.textContent = slot.lang;
    const controls = document.createElement("div");
    controls.className = "diagram-expanded-controls";
    const close = button("Done", "diagram-collapse", () => this.collapseExpandedCanvas());
    header.append(title, controls, close);
    const body = document.createElement("div");
    body.className = "diagram-expanded-mount";
    body.dataset.role = "diagram-expanded-mount";
    body.tabIndex = 0;
    panel.append(header, body);
    overlay.replaceChildren(panel);
    overlay.hidden = false;
    close.focus({ preventScroll: true });
    const { onCellChrome, attachChrome } = bindCellChrome(panel, title, slot.lang, abort.signal);
    const input = this.input(slot, abort.signal, onCellChrome);
    if (card?.view) input.view = card.view;
    try {
      const handle = await (this.surface.supportsInteractiveCanvas
        ? this.surface.mountExpandedCanvas(body, input)
        : this.surface.mountInline(body, input));
      if (this.inspector?.abort !== abort) {
        handle.dispose();
        return;
      }
      this.inspector.handle = handle;
      attachChrome();
      viewControls(handle, controls, body, card ?? {});
    } catch {
      if (!abort.signal.aborted) {
        abort.abort();
        body.textContent = "Diagram unavailable.";
      }
    }
  }
  collapseExpandedCanvas() {
    if (!this.inspector) return false;
    const { abort, handle, element, card } = this.inspector;
    this.inspector = undefined;
    abort.abort();
    element.querySelector(".diagram-expanded-controls")?.replaceChildren();
    handle?.dispose();
    element.hidden = true;
    element.replaceChildren();
    this.options.onExpandedChange?.(false);
    if (this.life && card) {
      card.el.querySelector<HTMLElement>("[data-action=diagram-expand]")?.focus({ preventScroll: true });
      this.schedule();
    }
    return true;
  }
  private cancelSeed() {
    this.seed?.abort();
    this.seed = undefined;
  }
  onMemoryPressure() {
    this.cancelSeed();
    this.cacheBytes = 0;
    for (const c of this.cards) {
      c.scene = undefined;
      c.bytes = 0;
      if (c.running && !c.visible) {
        c.generation++;
        c.abort?.abort();
      }
      if (!c.near && c.handle && !c.el.contains(document.activeElement)) this.park(c);
    }
  }
  private clear() {
    this.cancelSeed();
    this.epoch++;
    this.tick = 0;
    this.ledger = undefined;
    this.life?.abort();
    this.life = undefined;
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    if (this.idle !== undefined) window.cancelIdleCallback?.(this.idle);
    this.idle = undefined;
    this.geometry = undefined;
    this.observer?.disconnect();
    this.observer = undefined;
    this.resize?.disconnect();
    for (const c of this.cards) {
      c.generation++;
      c.abort?.abort();
      c.handle?.dispose();
    }
    for (const s of this.stages) s.run();
    for (const x of this.done) {
      x.handle.dispose();
      this.inFlight--;
    }
    this.done = [];
    this.stages = [];
    this.live.clear();
    this.cards = [];
    this.byElement.clear();
    this.cacheBytes = 0;
    this.near.clear();
    this.pending.clear();
    this.collapseExpandedCanvas();
  }
  dispose() {
    this.clear();
    this.surface?.dispose();
  }
}
