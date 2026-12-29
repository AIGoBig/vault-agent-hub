import { App, Modal, Notice, Setting } from "obsidian";
import { detectVaultFolderCandidates } from "../services/vault-scanner";
import type { FolderCandidate } from "../types";

export class AutoDetectFoldersModal extends Modal {
  private readonly currentFolders: readonly string[];
  private readonly onApply: (folders: string[]) => Promise<void>;
  private readonly selected = new Set<string>();
  private candidates: FolderCandidate[] = [];

  constructor(
    app: App,
    currentFolders: readonly string[],
    onApply: (folders: string[]) => Promise<void>,
  ) {
    super(app);
    this.currentFolders = currentFolders;
    this.onApply = onApply;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    this.modalEl.addClass("vault-agent-hub-modal");

    contentEl.createEl("h2", { text: "Auto-detect task folders" });
    contentEl.createEl("p", {
      cls: "vault-agent-hub-modal__desc",
      text: "Folders with frontmatter status notes or Markdown task checkboxes are ranked below. Select the folders you want to scan.",
    });

    this.candidates = detectVaultFolderCandidates(this.app, this.currentFolders);

    const hasExistingSelected = this.candidates.some(
      (candidate) => candidate.alreadySelected,
    );
    for (let index = 0; index < this.candidates.length; index += 1) {
      const candidate = this.candidates[index];
      if (candidate.alreadySelected || (!hasExistingSelected && index < 3)) {
        this.selected.add(candidate.folder);
      }
    }

    if (this.candidates.length === 0) {
      contentEl.createEl("p", {
        cls: "vault-agent-hub-modal__empty",
        text: "No folders with status frontmatter or task checkboxes were detected yet. You can create a sample workspace from the board or add folders manually in settings.",
      });
    } else {
      const listContainer = contentEl.createDiv({
        cls: "vault-agent-hub-modal__list",
      });

      for (const candidate of this.candidates.slice(0, 30)) {
        const descParts: string[] = [];
        if (candidate.statusNoteCount > 0) {
          descParts.push(`${candidate.statusNoteCount} status notes`);
        }
        if (candidate.checkboxTaskCount > 0) {
          descParts.push(`${candidate.checkboxTaskCount} checkboxes`);
        }
        descParts.push(`${candidate.markdownCount} Markdown files`);

        new Setting(listContainer)
          .setName(candidate.folder)
          .setDesc(descParts.join(" · "))
          .addToggle((toggle) =>
            toggle
              .setValue(this.selected.has(candidate.folder))
              .onChange((checked) => {
                if (checked) {
                  this.selected.add(candidate.folder);
                } else {
                  this.selected.delete(candidate.folder);
                }
              }),
          );
      }
    }

    const actions = contentEl.createDiv({
      cls: "vault-agent-hub-modal__actions",
    });

    const cancelBtn = actions.createEl("button", {
      cls: "vault-agent-hub__button",
      text: "Cancel",
      attr: { type: "button" },
    });
    cancelBtn.addEventListener("click", () => {
      this.close();
    });

    const applyBtn = actions.createEl("button", {
      cls: "vault-agent-hub__button is-primary",
      text: "Apply selected folders",
      attr: { type: "button" },
    });
    applyBtn.disabled = this.candidates.length === 0;
    applyBtn.addEventListener("click", () => {
      void this.handleApply();
    });

    if (this.candidates.length > 0) {
      applyBtn.focus();
    } else {
      cancelBtn.focus();
    }
  }

  onClose(): void {
    this.contentEl.empty();
  }

  private async handleApply(): Promise<void> {
    const nextFolders = this.candidates
      .map((candidate) => candidate.folder)
      .filter((folder) => this.selected.has(folder));

    if (nextFolders.length === 0) {
      new Notice("Select at least one folder to apply.");
      return;
    }

    await this.onApply(nextFolders);
    new Notice(`Updated task folders (${nextFolders.length} selected).`);
    this.close();
  }
}
