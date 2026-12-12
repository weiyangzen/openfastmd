import { tokenize } from "@fastmd/history";

const SKIP_SELECTOR =
  ".diagram-card-bar, .diagram-mount-target, .inline-editor, .reader-state-panel, script, style";

/**
 * Format the compact ZenLayout Phase 2 search counter (`1 of N`, or `0 of 0`).
 */
export function formatSearchCount(activeIndex: number, total: number): string {
  if (total <= 0) {
    return "0 of 0";
  }
  const safeIndex = Math.max(0, Math.min(activeIndex, total - 1));
  return `${safeIndex + 1} of ${total}`;
}

/**
 * Tokenize text using the shared offline `@fastmd/history` tokenizer.
 */
export function tokenizeDocumentText(text: string): string[] {
  return tokenize(text);
}

/**
 * Unwrap all `<mark data-search-match="true">` elements inside `root` cleanly.
 */
export function clearSearchHighlights(root: HTMLElement): void {
  const marks = Array.from(root.querySelectorAll<HTMLElement>('mark[data-search-match="true"]'));
  if (marks.length === 0) {
    return;
  }
  const parents = new Set<Node>();
  for (const mark of marks) {
    const parent = mark.parentNode;
    if (!parent) {
      continue;
    }
    parents.add(parent);
    parent.replaceChild(root.ownerDocument.createTextNode(mark.textContent ?? ""), mark);
  }
  for (const parent of parents) {
    parent.normalize();
  }
}

/**
 * Highlight case-insensitive query matches inside rendered Markdown text nodes
 * and return the ordered `<mark>` elements for `1 of N` navigation.
 */
export function applySearchHighlights(root: HTMLElement, query: string): HTMLElement[] {
  clearSearchHighlights(root);
  const needle = query.trim().toLowerCase();
  if (!needle) {
    return [];
  }

  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
  const textNodes: Text[] = [];
  let current = walker.nextNode();
  while (current) {
    const parentEl = current.parentElement;
    if (
      current.nodeValue &&
      current.nodeValue.length > 0 &&
      parentEl &&
      !parentEl.closest(SKIP_SELECTOR)
    ) {
      textNodes.push(current as Text);
    }
    current = walker.nextNode();
  }

  const matches: HTMLElement[] = [];
  for (const textNode of textNodes) {
    const raw = textNode.nodeValue ?? "";
    const lower = raw.toLowerCase();
    let idx = lower.indexOf(needle);
    if (idx < 0) {
      continue;
    }

    const fragment = doc.createDocumentFragment();
    let cursor = 0;
    while (idx >= 0) {
      if (idx > cursor) {
        fragment.appendChild(doc.createTextNode(raw.slice(cursor, idx)));
      }
      const mark = doc.createElement("mark");
      mark.className = "reader-search-match";
      mark.dataset.searchMatch = "true";
      mark.textContent = raw.slice(idx, idx + needle.length);
      fragment.appendChild(mark);
      matches.push(mark);
      cursor = idx + needle.length;
      idx = lower.indexOf(needle, cursor);
    }
    if (cursor < raw.length) {
      fragment.appendChild(doc.createTextNode(raw.slice(cursor)));
    }
    textNode.parentNode?.replaceChild(fragment, textNode);
  }

  return matches;
}

/**
 * Mark the active match index (`0`-based) and scroll it into view when supported.
 */
export function setActiveSearchMatch(
  matches: readonly HTMLElement[],
  activeIndex: number,
): number {
  for (const el of matches) {
    el.classList.remove("is-active");
    el.removeAttribute("aria-current");
  }
  if (matches.length === 0) {
    return -1;
  }
  const normalized = ((activeIndex % matches.length) + matches.length) % matches.length;
  const active = matches[normalized];
  active.classList.add("is-active");
  active.setAttribute("aria-current", "true");
  if (typeof active.scrollIntoView === "function") {
    active.scrollIntoView({ block: "center", behavior: "auto" });
  }
  return normalized;
}
