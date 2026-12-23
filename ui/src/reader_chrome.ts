import type {
  DiagramSurfacePort,
  Polarity,
  ReaderActionSpec,
  ReaderHost,
  ReadSnapshot,
  RuntimeEntitlementStatus,
} from "@fastmd/diagram-port";
import type { ShellMountOptions } from "./types";
import type { HostSurface } from "./reader-chrome/toolbar";

const SAFE_ICON_SVG = /^(?:<(?:path|circle|rect|line|polyline|polygon)\b[^>]*\/?>\s*)+$/i;
function isSafeIconMarkup(svg?: string): svg is string {
  return Boolean(svg && svg.length <= 512 && SAFE_ICON_SVG.test(svg) && !/\son\w+|javascript:|https?:/i.test(svg));
}

export interface ChromeBindServices {
  readLocalAsset?: ReaderHost["readLocalAsset"];
  overlayHost?: () => HTMLElement | null;
  renderRoot?: () => HTMLElement | null;
  readAppData?: (key: string) => Promise<string | null>;
  writeAppData?: (key: string, value: string | null) => Promise<boolean>;
  entitlement?: () => Promise<RuntimeEntitlementStatus>;
  requestPurchase?: ReaderHost["requestPurchase"];
  restorePurchases?: ReaderHost["restorePurchases"];
  exportPdf?: ReaderHost["exportPdf"];
}

const tokens = new Set(
  "page-bg paper-pattern ink muted prose-font heading-font mono-font heading-ink quote-border code-surface table-header katex-accent link-ink selection focus".split(
    " ",
  ),
);
function validToken(key: string, value: string) {
  if (typeof value !== "string" || !key.startsWith("--fm-doc-") || !tokens.has(key.slice(9)) || value.length > 256)
    return false;
  if (key.endsWith("-font")) return /^[a-z0-9 ,"'-]+$/i.test(value);
  if (key.endsWith("-pattern")) return /^(none|dots|grid|grain|lines)$/.test(value);
  return /^#[a-f0-9]{6}$/i.test(value);
}

export class ChromeStore {
  pinned = false;
  pending = false;
  private more: HTMLDetailsElement;
  readonly actions: HTMLElement;
  private toolbar: HTMLElement;
  private theme: HTMLButtonElement;
  private media?: MediaQueryList;
  private abort = new AbortController();
  private cleanup?: () => void;
  private applied: string[] = [];
  private drawer?: HTMLDialogElement;
  private previous?: HTMLButtonElement;
  private next?: HTMLButtonElement;
  private renderListeners = new Set<(snapshot: ReadSnapshot) => void>();
  private toolbarActions: HTMLButtonElement[] = [];
  private surface: HostSurface;
  private row: Element;
  constructor(toolbar: HTMLElement, surface: HostSurface) {
    this.surface = surface;
    this.toolbar = toolbar;
    this.more = toolbar.querySelector("details")!;
    this.actions = this.more.querySelector(".reader-actions")!;
    this.previous = toolbar.querySelector("[data-action=back]") ?? undefined;
    this.next = toolbar.querySelector("[data-action=forward]") ?? undefined;
    const row = (this.row = toolbar.querySelector(".toolbar-actions")!);
    const find = row.querySelector("[data-action=search-toggle]")!;
    const pin = row.querySelector("[data-action=pin-toggle]");
    const width = row.querySelector("[data-group=width]");
    const theme = (this.theme = row.querySelector<HTMLButtonElement>("[data-action=theme-toggle]")!);
    theme.setAttribute("aria-label", "Theme (dark mode)");
    const history = row.querySelector("[data-action=history-toggle]")!;
    this.media = window.matchMedia?.(
      surface === "desktop" ? "(max-width: 630px)" : "(max-width: 767px), (pointer: coarse)",
    );
    const layout = () => {
      const compact = surface === "mobile" || this.media?.matches;
      if (compact) {
        this.actions.prepend(theme, history, ...this.toolbarActions);
        if (width) this.actions.prepend(width);
      } else {
        if (width) row.insertBefore(width, find);
        row.insertBefore(theme, find);
        row.insertBefore(history, pin ?? this.more);
        for (const extra of this.toolbarActions) row.insertBefore(extra, this.more);
      }
      this.refresh();
    };
    if (surface !== "desktop") {
      const size = document.createElement("button");
      size.type = "button";
      size.textContent = "Text size";
      let step = 0;
      size.onclick = () => {
        step = (step + 1) % 4;
        toolbar.parentElement?.style.setProperty("--reading-size", 14 + step * 2 + "px");
        size.textContent = "Text size · " + (14 + step * 2);
      };
      this.actions.append(size);
    }
    this.media?.addEventListener?.("change", layout, { signal: this.abort.signal });
    this.actions.addEventListener(
      "click",
      (e) => {
        if ((e.target as Element)?.closest("button")) {
          this.more.open = false;
          if (this.actions.contains(document.activeElement)) this.more.querySelector("summary")?.focus();
        }
      },
      { signal: this.abort.signal },
    );
    layout();
  }
  refresh() {
    this.more.hidden = !this.actions.children.length;
  }
  setPolarity(polarity: Polarity) {
    this.theme.setAttribute("aria-pressed", String(polarity === "dark"));
    this.theme.title = polarity === "dark" ? "Switch to light mode" : "Switch to dark mode";
  }
  setDirections(back: boolean, forward: boolean, busy = false) {
    if (this.previous) this.previous.disabled = busy || !back;
    if (this.next) this.next.disabled = busy || !forward;
  }
  closeOverlay() {
    if (this.drawer) {
      this.drawer.close();
      return true;
    }
    if (!this.more.open) return false;
    this.more.open = false;
    return true;
  }
  notifyRendered(snapshot: ReadSnapshot) {
    for (const listener of this.renderListeners) {
      try {
        listener(snapshot);
      } catch {}
    }
  }
  bind(
    surface: DiagramSurfacePort | null,
    binder: ShellMountOptions["bindReader"],
    snapshot: () => ReadSnapshot,
    save: ReaderHost["saveCopy"],
    notice: (message: string) => void,
    onSyncPolarity?: (polarity: Polarity) => void,
    services: ChromeBindServices = {},
  ) {
    this.cleanup?.();
    this.cleanup = undefined;
    if (!surface || !binder) return;
    const controller = new AbortController();
    const ids = new Set<string>();
    const disposals = new Set<() => void>();
    const shell = this.toolbar.parentElement!;
    let stylesheet: HTMLStyleElement | undefined;
    let dialogTokens: CSSStyleDeclaration | undefined;
    const removeTokens = () => {
      for (const key of this.applied) {
        shell.style.removeProperty(key);
        dialogTokens?.removeProperty(key);
      }
      this.applied = [];
      delete shell.dataset.paper;
    };
    const syncPolarity = (polarity: Polarity) => {
      if (!controller.signal.aborted && (polarity === "light" || polarity === "dark")) onSyncPolarity?.(polarity);
    };
    const unbind = binder(surface, {
      snapshot,
      syncPolarity,
      readLocalAsset: services.readLocalAsset,
      overlayHost: services.overlayHost,
      renderRoot: services.renderRoot,
      readAppData: services.readAppData,
      writeAppData: services.writeAppData,
      entitlement: services.entitlement,
      requestPurchase: services.requestPurchase,
      restorePurchases: services.restorePurchases,
      exportPdf: services.exportPdf,
      onDocumentRendered: (listener) => {
        if (controller.signal.aborted) return () => {};
        this.renderListeners.add(listener);
        const off = () => {
          this.renderListeners.delete(listener);
          disposals.delete(off);
        };
        disposals.add(off);
        return off;
      },
      register: (action: ReaderActionSpec) => {
        if (controller.signal.aborted || !action.id || !action.label || ids.has(action.id))
          throw Error("Invalid action");
        ids.add(action.id);
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.readerAction = action.id;
        button.setAttribute("aria-label", action.label);
        button.title = action.label;
        const asToolbarIcon = action.placement === "toolbar" && isSafeIconMarkup(action.icon);
        if (asToolbarIcon) {
          button.className = "chrome-action-btn chrome-icon-btn";
          button.innerHTML = `<svg class="chrome-icon" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${action.icon}</svg>`;
        } else {
          button.textContent = action.label;
        }
        button.onclick = async () => {
          button.disabled = true;
          try {
            const result = await action.run(controller.signal);
            if (!controller.signal.aborted && result.ok === false && result.code !== "cancelled") {
              const messages: Record<string, string> = {
                denied: "Export blocked: could not access a referenced local image or destination path.",
                tooLarge: "Document or embedded media exceeds the offline export size limit.",
                stale: "Document changed while exporting — please retry.",
                io: "Could not write the exported file to the selected folder.",
                conflict: "Another export is already in progress.",
              };
              notice(messages[result.code] ?? "Action unavailable.");
            }
          } catch {
            if (!controller.signal.aborted) notice("Action failed.");
          } finally {
            button.disabled = false;
          }
        };
        if (asToolbarIcon) {
          this.toolbarActions.push(button);
          const compact = this.surface === "mobile" || this.media?.matches;
          if (compact) this.actions.append(button);
          else this.row.insertBefore(button, this.more);
        } else {
          this.actions.append(button);
        }
        this.refresh();
        const off = () => {
          ids.delete(action.id);
          const idx = this.toolbarActions.indexOf(button);
          if (idx >= 0) this.toolbarActions.splice(idx, 1);
          button.remove();
          disposals.delete(off);
          this.refresh();
        };
        disposals.add(off);
        return off;
      },
      choose: (search, signal) =>
        new Promise((resolve) => {
          if (this.drawer || signal.aborted || controller.signal.aborted)
            return resolve({ ok: false, code: "cancelled" });
          const dialog = (this.drawer = document.createElement("dialog"));
          const input = document.createElement("input"),
            list = document.createElement("div"),
            cancel = document.createElement("button");
          input.type = "search";
          input.maxLength = 64;
          input.setAttribute("aria-label", "Filter choices");
          cancel.textContent = "Cancel";
          const close = () => dialog.close();
          cancel.onclick = close;
          const render = () => {
            const rows = search(input.value.slice(0, 64), 32).slice(0, 32);
            list.replaceChildren(
              ...rows.map((row) => {
                const button = document.createElement("button");
                button.textContent = row.label;
                button.onclick = () => {
                  resolve({ ok: true, value: row.id });
                  close();
                };
                return button;
              }),
            );
          };
          dialog.onclose = () => {
            signal.removeEventListener("abort", close);
            controller.signal.removeEventListener("abort", close);
            dialog.remove();
            this.drawer = undefined;
            resolve({ ok: false, code: "cancelled" });
          };
          signal.addEventListener("abort", close);
          controller.signal.addEventListener("abort", close);
          input.oninput = render;
          dialog.append(input, list, cancel);
          render();
          shell.append(dialog);
          dialog.showModal();
        }),
      applyTokens: (values) => {
        const pairs = Object.entries(values);
        if (controller.signal.aborted || pairs.some(([k, v]) => !validToken(k, v)))
          throw Error("Invalid reader tokens");
        removeTokens();
        if (!pairs.length) return;
        if (!stylesheet) {
          stylesheet = document.createElement("style");
          stylesheet.textContent = `
            /* Resolve defaults on the parent before the shell and dialogs remap the palette. */
            body:has(.shell[data-paper]) {
              --fm-doc-page-bg: var(--page-bg);
              --fm-doc-ink: var(--text);
              --fm-doc-muted: var(--muted);
              --fm-doc-link-ink: var(--accent);
              --fm-doc-code-surface: var(--code-bg);
              --fm-doc-table-header: var(--code-bg);
              --fm-doc-quote-border: var(--quote);
              --fm-doc-mono-font: var(--font-code);
              --fm-doc-prose-font: var(--font-body);
              --fm-doc-heading-font: var(--font-ui);
            }
            .shell[data-paper], body:has(.shell[data-paper]) > dialog {
              --page-bg: var(--fm-doc-page-bg);
              --surface: color-mix(in srgb, var(--fm-doc-page-bg) 90%, var(--fm-doc-code-surface) 10%);
              --surface-strong: color-mix(in srgb, var(--fm-doc-page-bg) 92%, var(--fm-doc-table-header) 8%);
              --text: var(--fm-doc-ink);
              --muted: var(--fm-doc-muted);
              --border: color-mix(in srgb, var(--fm-doc-ink) 15%, transparent);
              --accent: var(--fm-doc-link-ink);
              --accent-soft: color-mix(in srgb, var(--fm-doc-table-header) 58%, transparent);
              --quote: var(--fm-doc-quote-border);
              --code-bg: var(--fm-doc-code-surface);
              --editor-bg: color-mix(in srgb, var(--fm-doc-code-surface) 88%, var(--fm-doc-page-bg) 12%);
              --editor-border: color-mix(in srgb, var(--fm-doc-ink) 26%, transparent);
              background-color: var(--page-bg);
              color: var(--text);
            }
            .shell[data-paper] .shell-workspace {background-color:var(--page-bg)}
            .shell[data-paper] .render-root {
              color:var(--text);background:var(--page-bg);font-family:var(--fm-doc-prose-font);
              --font-code:var(--fm-doc-mono-font);
            }
            .shell[data-paper] .render-root :is(h1,h2,h3,h4,h5,h6) {
              font-family:var(--fm-doc-heading-font);color:var(--fm-doc-heading-ink,var(--text))
            }
            .shell[data-paper] .render-root blockquote {border-inline-start:3px solid var(--fm-doc-quote-border)}
            .shell[data-paper] .render-root th {background:var(--fm-doc-table-header)}
            .shell[data-paper] .render-root .katex .tag {color:var(--fm-doc-katex-accent)}
            .shell[data-paper] .render-root a {color:var(--fm-doc-link-ink);text-decoration:underline}
            .shell[data-paper] .render-root ::selection {background:var(--fm-doc-selection,var(--accent-soft));color:var(--text)}
            @media screen and (forced-colors:none){
              .shell[data-paper] .shell-workspace {
                --paper-ink: color-mix(in srgb, var(--fm-doc-muted) 24%, transparent);
              }
              .shell:is([data-paper=dots],[data-paper=grain]) .shell-workspace {
                background-image:radial-gradient(var(--paper-ink) .4px,transparent .8px);background-size:12px 12px
              }
              .shell:is([data-paper=lines],[data-paper=grid]) .shell-workspace {
                --rule:linear-gradient(var(--paper-ink) .4px,transparent .8px);
                background-image:var(--rule);background-size:20px 20px
              }
              .shell[data-paper=grid] .shell-workspace {
                background-image:var(--rule),linear-gradient(90deg,var(--paper-ink) .4px,transparent .8px)
              }
            }`;
          shell.append(stylesheet);
          // Modal contributions may append to body, outside the shell's inheritance tree.
          const sheet = stylesheet.sheet;
          if (sheet) {
            const index = sheet.insertRule("body > dialog {}");
            dialogTokens = (sheet.cssRules[index] as CSSStyleRule).style;
          }
        }
        for (const [k, v] of pairs) {
          shell.style.setProperty(k, v);
          dialogTokens?.setProperty(k, v);
          this.applied.push(k);
        }
        shell.dataset.paper = shell.style.getPropertyValue("--fm-doc-paper-pattern") || "none";
      },
      saveCopy: (file, revision, signal) => {
        if (controller.signal.aborted || signal.aborted || snapshot().revision !== revision)
          return Promise.resolve({ ok: false, code: "stale" });
        if (file.bytes.length > 33554432) return Promise.resolve({ ok: false, code: "tooLarge" });
        return save(file, revision, signal);
      },
    });
    // A reader binding may publish only the skin's tokens. Polarity changes are idempotent in the app.
    const unsubscribe = surface.documentSkin?.subscribe(({ polarity }) => syncPolarity(polarity));
    this.cleanup = () => {
      controller.abort();
      unsubscribe?.();
      unbind();
      stylesheet?.remove();
      for (const off of disposals) off();
      removeTokens();
    };
  }
  dispose() {
    this.cleanup?.();
    this.abort.abort();
  }
}
