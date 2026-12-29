import { App, Component, Modal, Notice, Setting, TFolder, normalizePath } from "obsidian";
import {
  DEFAULT_EXCLUDED_FOLDER_PATTERNS,
  DEFAULT_PLACEHOLDER_TASK_FOLDERS,
  sanitizeRelativeFolder,
} from "../settings/defaults";
import { computeInitialAutoDetectSelection } from "../services/folder-detector";
import {
  classifyNoisePatternReason,
  cleanPlaceholderTaskFolders,
  matchExcludedFolderPattern,
} from "../services/task-filter";
import { detectVaultFolderCandidates } from "../services/vault-scanner";
import type { FolderCandidate } from "../types";

const MAX_VISIBLE_PER_GROUP = 25;

export class AutoDetectFoldersModal extends Modal {
  private readonly currentFolders: readonly string[];
  private readonly excludedPatterns: readonly string[];
  private readonly onApply: (folders: string[]) => Promise<void>;
  private readonly selected = new Set<string>();
  private readonly existingFoldersSet = new Set<string>();
  private candidates: FolderCandidate[] = [];
  private stalePlaceholderCount = 0;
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
    excludedPatterns: readonly string[] = DEFAULT_EXCLUDED_FOLDER_PATTERNS,
  ) {
    super(app);
    this.currentFolders = currentFolders;
    this.excludedPatterns = excludedPatterns;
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
      text: "Folders are ranked by agent metadata, tags, and status notes. Daily, archive, and chat folders are grouped separately and left unchecked by default.",
    });

    const detected = detectVaultFolderCandidates(
      this.app,
      this.currentFolders,
      this.excludedPatterns,
    );
    const detectedSet = new Set<string>();
    for (const item of detected) {
      detectedSet.add(item.folder);
      if (item.existsInVault) {
        this.existingFoldersSet.add(item.folder);
      }
    }

    const placeholderSet = new Set(
      DEFAULT_PLACEHOLDER_TASK_FOLDERS.map((folder) =>
        sanitizeRelativeFolder(folder),
      ),
    );
    const preservedEmpty: FolderCandidate[] = [];
    this.stalePlaceholderCount = 0;

    for (const rawFolder of this.currentFolders) {
      const folder = sanitizeRelativeFolder(rawFolder);
      if (!folder || detectedSet.has(folder)) {
        continue;
      }
      const abstractFile = this.app.vault.getAbstractFileByPath(
        normalizePath(folder),
      );
      const existsInVault = abstractFile instanceof TFolder;
      if (existsInVault) {
        this.existingFoldersSet.add(folder);
      } else if (placeholderSet.has(folder)) {
        this.stalePlaceholderCount += 1;
        continue;
      }

      detectedSet.add(folder);
      const matchedNoise = matchExcludedFolderPattern(
        folder,
        this.excludedPatterns,
      );
      preservedEmpty.push({
        folder,
        agentNoteCount: 0,
        statusNoteCount: 0,
        checkboxTaskCount: 0,
        markdownCount: 0,
        dateNamedNoteCount: 0,
        score: 0,
        confidence: matchedNoise ? "noise" : "possible",
        noiseReason: matchedNoise
          ? classifyNoisePatternReason(matchedNoise)
          : "",
        sampleTitles: [],
        alreadySelected: true,
        existsInVault,
      });
    }

    this.candidates = [...detected, ...preservedEmpty];

    const initialSelection = computeInitialAutoDetectSelection(this.candidates);
    this.selected.clear();
    for (const folder of initialSelection) {
      this.selected.add(folder);
    }

    if (this.candidates.length === 0) {
      contentEl.createEl("p", {
        cls: "vault-agent-hub-modal__empty",
        text: "No folders with agent metadata, status frontmatter, or task checkboxes were detected yet. Create a sample workspace from the board or add folders manually in settings.",
      });
    } else {
      if (this.candidates.length > 6) {
        const filterRow = contentEl.createDiv({
          cls: "vault-agent-hub-modal__filter-row",
        });
        const filterInput = filterRow.createEl("input", {
          cls: "vault-agent-hub__search-input",
          attr: {
            type: "search",
            placeholder: "Filter detected folders or sample titles...",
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
      ? this.candidates.filter(
          (item) =>
            item.folder.toLowerCase().includes(normalizedQuery) ||
            item.noiseReason.toLowerCase().includes(normalizedQuery) ||
            item.sampleTitles.some((title) =>
              title.toLowerCase().includes(normalizedQuery),
            ),
        )
      : this.candidates;

    const recommended = matching.filter(
      (item) => item.confidence === "recommended",
    );
    const possible = matching.filter((item) => item.confidence === "possible");
    const noise = matching.filter((item) => item.confidence === "noise");

    if (this.summaryEl) {
      const parts = [
        `${this.selected.size} selected`,
        `${recommended.length} recommended`,
      ];
      if (possible.length > 0) {
        parts.push(`${possible.length} other`);
      }
      if (noise.length > 0) {
        parts.push(`${noise.length} daily or archive`);
      }
      if (this.stalePlaceholderCount > 0) {
        parts.push(
          `${this.stalePlaceholderCount} unused default paths will be cleaned`,
        );
      }
      this.summaryEl.setText(parts.join(" · "));
    }

    if (matching.length === 0) {
      this.listContainerEl.createEl("p", {
        cls: "vault-agent-hub-modal__empty",
        text: "No detected folders match that filter.",
      });
      return;
    }

    if (recommended.length > 0) {
      this.renderCandidateGroup(
        this.listContainerEl,
        "Recommended folders",
        recommended,
      );
    }

    if (possible.length > 0) {
      this.renderCandidateGroup(
        this.listContainerEl,
        "Other task folders",
        possible,
      );
    }

    if (noise.length > 0) {
      const detailsEl = this.listContainerEl.createEl("details", {
        cls: "vault-agent-hub-modal__details",
      });
      if (normalizedQuery.length > 0) {
        detailsEl.open = true;
      }
      detailsEl.createEl("summary", {
        cls: "vault-agent-hub-modal__details-summary",
        text: `Low-confidence, daily, and archive folders (${noise.length})`,
      });
      const noiseBody = detailsEl.createDiv({
        cls: "vault-agent-hub-modal__details-body",
      });
      for (const candidate of noise.slice(0, MAX_VISIBLE_PER_GROUP)) {
        this.renderCandidateRow(noiseBody, candidate);
      }
      if (noise.length > MAX_VISIBLE_PER_GROUP) {
        noiseBody.createEl("p", {
          cls: "vault-agent-hub-modal__meta",
          text: `Showing top ${MAX_VISIBLE_PER_GROUP} of ${noise.length} low-confidence folders. Use the search box to narrow down.`,
        });
      }
    }
  }

  private renderCandidateGroup(
    parent: HTMLElement,
    heading: string,
    items: readonly FolderCandidate[],
  ): void {
    const groupEl = parent.createDiv({
      cls: "vault-agent-hub-modal__group",
    });
    groupEl.createEl("h3", {
      cls: "vault-agent-hub-modal__group-title",
      text: `${heading} (${items.length})`,
    });

    for (const candidate of items.slice(0, MAX_VISIBLE_PER_GROUP)) {
      this.renderCandidateRow(groupEl, candidate);
    }

    if (items.length > MAX_VISIBLE_PER_GROUP) {
      groupEl.createEl("p", {
        cls: "vault-agent-hub-modal__meta",
        text: `Showing top ${MAX_VISIBLE_PER_GROUP} of ${items.length} folders. Use the search box to find more.`,
      });
    }
  }

  private renderCandidateRow(
    parent: HTMLElement,
    candidate: FolderCandidate,
  ): void {
    const descParts: string[] = [];
    if (candidate.agentNoteCount > 0) {
      descParts.push(
        `${candidate.agentNoteCount} agent ${candidate.agentNoteCount === 1 ? "note" : "notes"}`,
      );
    }
    if (candidate.statusNoteCount > 0) {
      descParts.push(
        `${candidate.statusNoteCount} status ${candidate.statusNoteCount === 1 ? "task" : "tasks"}`,
      );
    }
    if (candidate.checkboxTaskCount > 0) {
      descParts.push(
        `${candidate.checkboxTaskCount} ${candidate.checkboxTaskCount === 1 ? "checkbox" : "checkboxes"}`,
      );
    }
    if (descParts.length === 0) {
      if (candidate.markdownCount > 0) {
        descParts.push(`${candidate.markdownCount} Markdown notes`);
      } else if (!candidate.existsInVault) {
        descParts.push("Folder not found in vault");
      } else {
        descParts.push("Currently configured (empty)");
      }
    }
    if (candidate.sampleTitles.length > 0) {
      descParts.push(`e.g. ${candidate.sampleTitles.join(", ")}`);
    }

    const setting = new Setting(parent)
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
            this.refreshSummaryText();
          }),
      );

    if (candidate.noiseReason) {
      setting.nameEl.createSpan({
        cls: "vault-agent-hub-modal__reason-pill",
        text: candidate.noiseReason,
      });
    }
  }

  private refreshSummaryText(): void {
    if (!this.summaryEl) {
      return;
    }
    const recommended = this.candidates.filter(
      (item) => item.confidence === "recommended",
    ).length;
    const noise = this.candidates.filter(
      (item) => item.confidence === "noise",
    ).length;
    const parts = [
      `${this.selected.size} selected`,
      `${recommended} recommended`,
    ];
    if (noise > 0) {
      parts.push(`${noise} daily or archive`);
    }
    this.summaryEl.setText(parts.join(" · "));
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
    const rawNextFolders = this.candidates
      .map((candidate) => candidate.folder)
      .filter((folder) => this.selected.has(folder));

    const nextFolders = cleanPlaceholderTaskFolders(
      rawNextFolders,
      this.existingFoldersSet,
    );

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
