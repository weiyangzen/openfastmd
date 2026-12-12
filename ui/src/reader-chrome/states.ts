import { redactPath } from "@fastmd/history";

export type ReaderChromeState =
  | { kind: "ready" }
  | { kind: "empty"; hasHistory?: boolean }
  | { kind: "loading"; title?: string }
  | { kind: "missing"; displayName: string; redactedPath: string; entryId?: string }
  | { kind: "error"; message: string };

export interface QuietStateActions {
  onOpenHistory?: () => void;
  onRemoveMissing?: (entryId: string) => void;
  onDismiss?: () => void;
}

function appendQuietAction(
  parent: HTMLElement,
  label: string,
  action: string,
  onClick: () => void,
): void {
  const btn = parent.ownerDocument.createElement("button");
  btn.type = "button";
  btn.className = "chrome-action-btn";
  btn.dataset.action = action;
  btn.textContent = label;
  btn.addEventListener("click", onClick);
  parent.appendChild(btn);
}

/**
 * Render calm, monochrome empty/loading/missing/error states per ZenLayout Phase 2.
 */
export function renderQuietReaderState(
  container: HTMLElement,
  state: ReaderChromeState,
  actions: QuietStateActions = {},
): void {
  container.replaceChildren();
  if (state.kind === "ready") {
    container.hidden = true;
    delete container.dataset.readerState;
    return;
  }

  const doc = container.ownerDocument;
  container.hidden = false;
  container.dataset.readerState = state.kind;

  const card = doc.createElement("div");
  card.className = "reader-state-card";

  const heading = doc.createElement("p");
  heading.className = "reader-state-title";

  const body = doc.createElement("p");
  body.className = "reader-state-detail";

  const row = doc.createElement("div");
  row.className = "reader-state-actions";

  switch (state.kind) {
    case "empty": {
      heading.textContent = "No document open";
      body.textContent =
        "Select a Markdown file and press Space, or open a recent item from History.";
      if (actions.onOpenHistory) {
        appendQuietAction(row, "Open History", "state-open-history", actions.onOpenHistory);
      }
      break;
    }
    case "loading": {
      heading.textContent = "Opening document…";
      body.textContent = state.title ? redactPath(state.title) : "Loading local Markdown.";
      break;
    }
    case "missing": {
      const safePath = redactPath(state.redactedPath, state.displayName || "untitled.md");
      heading.textContent = "Document unavailable";
      body.textContent = `${state.displayName || safePath} (${safePath}) is no longer available on disk.`;
      if (state.entryId && actions.onRemoveMissing) {
        const entryId = state.entryId;
        appendQuietAction(row, "Remove from History", "state-remove-missing", () => {
          actions.onRemoveMissing?.(entryId);
        });
      }
      if (actions.onDismiss) {
        appendQuietAction(row, "Dismiss", "state-dismiss", actions.onDismiss);
      }
      break;
    }
    case "error": {
      heading.textContent = "Unable to load document";
      body.textContent = redactPath(state.message, "The document could not be opened.");
      if (actions.onDismiss) {
        appendQuietAction(row, "Dismiss", "state-dismiss", actions.onDismiss);
      }
      break;
    }
  }

  card.append(heading, body);
  if (row.childElementCount > 0) {
    card.appendChild(row);
  }
  container.appendChild(card);
}
