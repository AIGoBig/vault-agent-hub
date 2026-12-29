import { App, Component, Modal, Notice, Setting } from "obsidian";
import { sanitizeRelativeFolder } from "../settings/defaults";
import { detectVaultFolderCandidates } from "../services/vault-scanner";
import type { FolderCandidate } from "../types";

const MAX_VISIBLE_CANDIDATES = 40;

export class AutoDetectFoldersModal extends Modal {
  private readonly currentFolders: readonly string[];
  private readonly onApply: (folders: string[]) => Promise<void>;
  private readonly selected = new Set<string>();
  private candidates: FolderCandidate[] = [];
  private filterQuery = "";
  private isApplying = false;

  private modalComponent: Component | null = null;
  private listComponent: Component | null = null;
  private listContainerEl: HTMLElement | null = null;
  private summaryEl: HTMLElement | null = null;
  private applyBtnEl: HTMLButtonElement | null = null;
  private filterInputEl: HTMLInputElement | null = null;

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

    this.modalComponent = new Component();
    this.modalComponent.load();

    contentEl.createEl("h2", { text: "Auto-detect task folders" });
    contentEl.createEl("p", {
      cls: "vault-agent-hub-modal__desc",
      text: "Folders with frontmatter status notes or Markdown task checkboxes are ranked below. Select the folders you want to scan.",
    });

    const detected = detectVaultFolderCandidates(this.app, this.currentFolders);
    const detectedSet = new Set(detected.map((item) => item.folder));

    // Preserve currently configured folders even if they currently contain 0 notes.
    const preservedEmpty: FolderCandidate[] = [];
    for (const rawFolder of this.currentFolders) {
      const folder = sanitizeRelativeFolder(rawFolder);
      if (folder && !detectedSet.has(folder)) {
        detectedSet.add(folder);
        preservedEmpty.push({
          folder,
          statusNoteCount: 0,
          checkboxTaskCount: 0,
          markdownCount: 0,
          score: 0,
          alreadySelected: true,
        });
      }
    }
    this.candidates = [...detected, ...preservedEmpty];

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
      if (this.candidates.length > 8) {
        const filterRow = contentEl.createDiv({
          cls: "vault-agent-hub-modal__filter-row",
        });
        const filterInput = filterRow.createEl("input", {
          cls: "vault-agent-hub__search-input",
          attr: {
            type: "search",
            placeholder: "Filter detected folders...",
            "aria-label": "Filter detected folders",
          },
        });
        this.filterInputEl = filterInput;
        this.modalComponent.registerDomEvent(filterInput, "input", () => {
          this.filterQuery = filterInput.value;
          this.renderCandidateList();
        });
      }

      this.summaryEl = contentEl.createEl("p", {
        cls: "vault-agent-hub-modal__meta",
      });
      this.listContainerEl = contentEl.createDiv({
        cls: "vault-agent-hub-modal__list",
      });
    }

    const actions = contentEl.createDiv({
      cls: "vault-agent-hub-modal__actions",
    });

    const cancelBtn = actions.createEl("button", {
      cls: "vault-agent-hub__button",
      text: "Cancel",
      attr: { type: "button" },
    });
    this.modalComponent.registerDomEvent(cancelBtn, "click", () => {
      this.close();
    });

    const applyBtn = actions.createEl("button", {
      cls: "vault-agent-hub__button is-primary",
      text: "Apply selected folders",
      attr: { type: "button" },
    });
    this.applyBtnEl = applyBtn;
    this.modalComponent.registerDomEvent(applyBtn, "click", () => {
      void this.handleApply();
    });

    this.renderCandidateList();
    this.updateApplyButtonState();

    if (this.filterInputEl) {
      this.filterInputEl.focus();
    } else if (this.candidates.length > 0) {
      applyBtn.focus();
    } else {
      cancelBtn.focus();
    }
  }

  onClose(): void {
    if (this.listComponent) {
      this.listComponent.unload();
      this.listComponent = null;
    }
    if (this.modalComponent) {
      this.modalComponent.unload();
      this.modalComponent = null;
    }
    this.contentEl.empty();
  }

  private renderCandidateList(): void {
    if (!this.listContainerEl) {
      return;
    }

    if (this.listComponent) {
      this.listComponent.unload();
    }
    this.listComponent = new Component();
    this.listComponent.load();
    this.listContainerEl.empty();

    const normalizedQuery = this.filterQuery.trim().toLowerCase();
    const matching = normalizedQuery
      ? this.candidates.filter((item) =>
          item.folder.toLowerCase().includes(normalizedQuery),
        )
      : this.candidates;

    const visible = matching.slice(0, MAX_VISIBLE_CANDIDATES);

    if (this.summaryEl) {
      const parts = [`${this.selected.size} selected`];
      if (matching.length > visible.length) {
        parts.push(
          `Showing top ${visible.length} of ${matching.length} matching folders`,
        );
      } else {
        parts.push(`${matching.length} folders`);
      }
      this.summaryEl.setText(parts.join(" · "));
    }

    if (visible.length === 0) {
      this.listContainerEl.createEl("p", {
        cls: "vault-agent-hub-modal__empty",
        text: "No detected folders match that filter.",
      });
      return;
    }

    for (const candidate of visible) {
      const descParts: string[] = [];
      if (candidate.statusNoteCount > 0) {
        descParts.push(`${candidate.statusNoteCount} status notes`);
      }
      if (candidate.checkboxTaskCount > 0) {
        descParts.push(`${candidate.checkboxTaskCount} checkboxes`);
      }
      if (candidate.markdownCount > 0) {
        descParts.push(`${candidate.markdownCount} Markdown files`);
      } else if (candidate.alreadySelected) {
        descParts.push("Currently configured (empty)");
      }

      new Setting(this.listContainerEl)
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
              this.updateApplyButtonState();
            }),
        );
    }
  }

  private updateApplyButtonState(): void {
    if (!this.applyBtnEl) {
      return;
    }
    const count = this.selected.size;
    this.applyBtnEl.setText(
      count > 0
        ? `Apply selected folders (${count})`
        : "Apply selected folders",
    );
    this.applyBtnEl.disabled = this.isApplying || count === 0;
  }

  private async handleApply(): Promise<void> {
    if (this.isApplying) {
      return;
    }
    const nextFolders = this.candidates
      .map((candidate) => candidate.folder)
      .filter((folder) => this.selected.has(folder));

    if (nextFolders.length === 0) {
      new Notice("Select at least one folder to apply.");
      return;
    }

    this.isApplying = true;
    this.updateApplyButtonState();
    try {
      await this.onApply(nextFolders);
      new Notice(`Updated task folders (${nextFolders.length} selected).`);
      this.close();
    } catch {
      new Notice("Unable to save selected folders.");
      this.isApplying = false;
      this.updateApplyButtonState();
    }
  }
}
