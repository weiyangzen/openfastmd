import { escapeHtml } from "@fastmd/ui-host/reader";

export interface InlineEditorMountOptions {
  blockNode: HTMLElement;
  startLine: number;
  endLine: number;
  originalSource: string;
  blockHeight: number;
  onCancel: () => void;
  onSave: () => void;
}

/**
 * Mount the ZenLayout inline Markdown block editor inside `blockNode`.
 */
export function mountInlineBlockEditor(options: InlineEditorMountOptions): void {
  const { blockNode, startLine, endLine, originalSource, blockHeight, onCancel, onSave } = options;
  blockNode.innerHTML = `
    <div class="inline-editor">
      <div class="inline-editor-meta">
        <span>Editing source lines ${startLine + 1}-${endLine}</span>
        <span>Double-click returned this rendered block to raw Markdown.</span>
      </div>
      <textarea id="inline-editor-textarea">${escapeHtml(originalSource)}</textarea>
      <div class="inline-editor-actions">
        <button type="button" id="inline-editor-cancel">Cancel</button>
        <button type="button" class="primary" id="inline-editor-save">Save</button>
      </div>
    </div>
  `;

  const textarea = blockNode.querySelector("#inline-editor-textarea") as HTMLTextAreaElement;
  const saveButton = blockNode.querySelector("#inline-editor-save") as HTMLButtonElement;
  const cancelButton = blockNode.querySelector("#inline-editor-cancel") as HTMLButtonElement;

  cancelButton.addEventListener("click", onCancel);
  saveButton.addEventListener("click", onSave);
  textarea.addEventListener("keydown", (event) => {
    if ((event.metaKey || event.ctrlKey) && (event.key.toLowerCase() === "s" || event.key === "Enter")) {
      event.preventDefault();
      onSave();
    }
  });

  requestAnimationFrame(() => {
    textarea.style.height = `${Math.max(48, blockHeight)}px`;
    textarea.focus();
    textarea.selectionStart = textarea.value.length;
    textarea.selectionEnd = textarea.value.length;
  });
}
