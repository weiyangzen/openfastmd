import type { DiagramSourcePatch, DocumentEdit } from "@fastmd/diagram-port";
import { applyDocumentEdit, diagramPatchToDocumentEdit } from "@fastmd/diagram-port/linkage";
import type { DiagramSlot } from "@fastmd/ui-host";
import type { ShellBridge } from "./bridge";
import { blockSource } from "@fastmd/ui-host/reader";
import type { ShellState } from "./types";
import { mountInlineBlockEditor } from "./reader-chrome";
import { CONFLICT_SAVE_MESSAGE, READ_ONLY_SAVE_MESSAGE } from "./app_chrome_helpers";

interface EditorHost {
  readonly state: ShellState;
  readonly slots: DiagramSlot[];
  readonly writable: boolean;
  bridge: ShellBridge;
  root: HTMLElement;
  notice(message: string | null): void;
  render(state: ShellState): Promise<void>;
  focus(): void;
}
export class ReaderEditor {
  editing = false;
  saving = false;
  localDirty = false;
  private currentEdit?: { startLine: number; endLine: number } | null;
  private transientStatus: string | null = null;
  private host: EditorHost;
  constructor(host: EditorHost) {
    this.host = host;
  }
  reset() {
    this.editing = this.saving = this.localDirty = false;
    this.currentEdit = null;
    this.transientStatus = null;
  }
  async editDiagramSlot(slot: DiagramSlot): Promise<void> {
    if (this.editing || this.saving) {
      return;
    }
    const blockNode = this.host.root
      .querySelector<HTMLElement>(`.diagram-slot[data-diagram-index="${slot.index}"]`)
      ?.closest<HTMLElement>(".md-block");
    if (blockNode) {
      await this.enterEdit(blockNode);
    }
  }

  async handleDiagramPatch(patch: DiagramSourcePatch): Promise<void> {
    if (!this.host.writable || this.saving || this.editing) return;
    const slot = this.host.slots[patch.fenceIndex];
    if (!slot) return;
    const edit = diagramPatchToDocumentEdit(this.host.state.markdown, patch);
    if (edit.startLine <= slot.startLine || edit.endLine > slot.endLine) return;
    this.saving = true;
    try {
      await this.persistDocumentEdit(edit);
    } finally {
      this.saving = false;
      this.host.notice(this.transientStatus);
    }
  }

  async persistDocumentEdit(edit: DocumentEdit): Promise<boolean> {
    const nextMarkdown = applyDocumentEdit(this.host.state.markdown, edit);
    const docId = this.host.state.documentId;
    const fingerprint = this.host.state.fingerprint;

    if (this.host.bridge.hasEndpoint && docId && fingerprint && this.host.writable) {
      const result = await this.host.bridge.saveDocument(docId, fingerprint, edit);
      if (result) {
        if (result.status === "saved") {
          this.localDirty = false;
          this.transientStatus = null;
          await this.host.render({
            ...this.host.state,
            markdown: nextMarkdown,
            fingerprint: result.fingerprint ?? fingerprint,
          });
          return true;
        }
        this.transientStatus =
          result.status === "conflict"
            ? result.message || CONFLICT_SAVE_MESSAGE
            : result.message || READ_ONLY_SAVE_MESSAGE;
        this.host.notice(this.transientStatus);
        return false;
      }
    }

    this.localDirty = true;
    this.transientStatus = null;
    await this.host.render({
      ...this.host.state,
      markdown: nextMarkdown,
    });
    return true;
  }

  async enterEdit(blockNode: HTMLElement): Promise<void> {
    const startLine = Number.parseInt(blockNode.dataset.startLine || "", 10);
    const endLine = Number.parseInt(blockNode.dataset.endLine || "", 10);
    if (!Number.isFinite(startLine) || !Number.isFinite(endLine) || endLine <= startLine) {
      return;
    }

    const blockHeight = Math.ceil(blockNode.getBoundingClientRect().height);
    this.editing = true;
    this.currentEdit = { startLine, endLine };
    this.transientStatus = null;
    document.body.classList.add("is-editing");
    blockNode.classList.add("is-editing");
    await this.host.bridge.setEditingState(true);
    this.host.notice(this.transientStatus);

    const originalSource = blockSource(this.host.state.markdown, startLine, endLine);
    if (!this.editing || !blockNode.isConnected) return;
    mountInlineBlockEditor({
      blockNode,
      startLine,
      endLine,
      originalSource,
      blockHeight,
      onCancel: () => void this.cancelEdit(),
      onSave: () => void this.saveEdit(),
    });
  }

  async cancelEdit(): Promise<void> {
    if (!this.editing || this.saving) {
      return;
    }
    this.editing = false;
    this.currentEdit = null;
    this.transientStatus = null;
    document.body.classList.remove("is-editing");
    await this.host.bridge.setEditingState(false, this.localDirty, false);
    await this.host.render(this.host.state);
    this.host.focus();
  }

  async saveEdit(): Promise<void> {
    if (!this.currentEdit || this.saving) {
      return;
    }
    const textarea = this.host.root.querySelector("#inline-editor-textarea");
    if (!(textarea instanceof HTMLTextAreaElement)) {
      return;
    }

    const replacementLines = textarea.value.replaceAll("\r\n", "\n").split("\n");
    const edit: DocumentEdit = {
      startLine: this.currentEdit.startLine + 1,
      endLine: this.currentEdit.endLine + 1,
      lines: replacementLines,
    };

    this.saving = true;
    this.transientStatus = null;
    this.host.notice(this.transientStatus);

    try {
      if (this.host.bridge.session) await this.host.bridge.setEditingState(true, true, true);
      const ok = await this.persistDocumentEdit(edit);
      this.saving = false;
      if (!ok) {
        if (this.host.bridge.session) await this.host.bridge.setEditingState(true, true, false);
        return;
      }
      this.editing = false;
      this.currentEdit = null;
      document.body.classList.remove("is-editing");
      await this.host.bridge.setEditingState(false, this.localDirty, false);
      this.host.notice(this.transientStatus);
      this.host.focus();
    } catch {
      this.saving = false;
      if (this.host.bridge.session) await this.host.bridge.setEditingState(true, true, false);
      this.transientStatus = "Save failed. Your draft is still open.";
      this.host.notice(this.transientStatus);
    }
  }
}
