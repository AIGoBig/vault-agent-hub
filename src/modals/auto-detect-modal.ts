import {
  App,
  Component,
  Modal,
  Notice,
  Setting,
  TFolder,
  normalizePath,
  setIcon,
} from "obsidian";
import {
  DEFAULT_EXCLUDED_FOLDER_PATTERNS,
  DEFAULT_PLACEHOLDER_OUTPUT_FOLDERS,
  DEFAULT_PLACEHOLDER_TASK_FOLDERS,
  sanitizeRelativeFolder,
} from "../settings/defaults";
import {
  computeInitialAutoDetectSelection,
  computeInitialOutputFolderSelection,
} from "../services/folder-detector";
import {
  classifyNoisePatternReason,
  cleanPlaceholderOutputFolders,
  cleanPlaceholderTaskFolders,
  matchExcludedFolderPattern,
} from "../services/task-filter";
import { detectVaultFolderDiscovery } from "../services/vault-scanner";
import type { FolderCandidate, OutputFolderCandidate } from "../types";

const MAX_VISIBLE_PER_GROUP = 20;

export interface AutoDetectApplyResult {
  taskFolders: string[];
  outputFolders: string[];
}

export class AutoDetectFoldersModal extends Modal {
  private readonly currentTaskFolders: readonly string[];
  private readonly currentOutputFolders: readonly string[];
  private readonly excludedPatterns: readonly string[];
  private readonly onApply: (result: AutoDetectApplyResult) => Promise<void>;
  private readonly selectedTasks = new Set<string>();
  private readonly selectedOutputs = new Set<string>();
  private readonly existingTaskFoldersSet = new Set<string>();
  private readonly existingOutputFoldersSet = new Set<string>();
  private taskCandidates: FolderCandidate[] = [];
  private outputCandidates: OutputFolderCandidate[] = [];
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
    currentTaskFolders: readonly string[],
    currentOutputFolders: readonly string[],
    onApply: (result: AutoDetectApplyResult) => Promise<void>,
    excludedPatterns: readonly string[] = DEFAULT_EXCLUDED_FOLDER_PATTERNS,
  ) {
    super(app);
    this.currentTaskFolders = currentTaskFolders;
    this.currentOutputFolders = currentOutputFolders;
    this.excludedPatterns = excludedPatterns;
    this.onApply = onApply;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    this.modalEl.addClass("vault-agent-hub-modal");

    this.modalComponent = new Component();
    this.modalComponent.load();

    const modalHeader = contentEl.createDiv({
      cls: "vault-agent-hub-modal__header",
    });
    const headerIcon = modalHeader.createDiv({
      cls: "vault-agent-hub-modal__header-icon",
      attr: { "aria-hidden": "true" },
    });
    setIcon(headerIcon, "folder-search");
    const headerCopy = modalHeader.createDiv({
      cls: "vault-agent-hub-modal__header-copy",
    });
    headerCopy.createEl("h2", {
      cls: "vault-agent-hub-modal__title",
      text: "Auto-detect workspace folders",
    });
    headerCopy.createEl("p", {
      cls: "vault-agent-hub-modal__desc",
      text: "Detects task folders (agent metadata, status notes, checkboxes) and optional output folders (recently updated deliverables). Daily, archive, and chat folders are grouped separately and left unchecked.",
    });

    const discovery = detectVaultFolderDiscovery(
      this.app,
      this.currentTaskFolders,
      this.currentOutputFolders,
      this.excludedPatterns,
    );

    this.stalePlaceholderCount = 0;
    this.taskCandidates = this.mergePreservedTaskFolders(
      discovery.taskCandidates,
    );
    this.outputCandidates = this.mergePreservedOutputFolders(
      discovery.outputCandidates,
    );

    this.selectedTasks.clear();
    for (const folder of computeInitialAutoDetectSelection(
      this.taskCandidates,
    )) {
      this.selectedTasks.add(folder);
    }

    this.selectedOutputs.clear();
    for (const folder of computeInitialOutputFolderSelection(
      this.outputCandidates,
    )) {
      this.selectedOutputs.add(folder);
    }

    const totalCandidates =
      this.taskCandidates.length + this.outputCandidates.length;

    if (totalCandidates === 0) {
      contentEl.createEl("p", {
        cls: "vault-agent-hub-modal__empty",
        text: "No folders with agent metadata, status frontmatter, task checkboxes, or recent output notes were detected yet. Create a sample workspace from the board or add folders manually in settings.",
      });
    } else {
      if (totalCandidates > 6) {
        const filterRow = contentEl.createDiv({
          cls: "vault-agent-hub-modal__filter-row",
        });
        const filterInput = filterRow.createEl("input", {
          cls: "vault-agent-hub__search-input",
          attr: {
            type: "search",
            placeholder: "Filter detected task or output folders...",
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
    } else if (totalCandidates > 0) {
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

  private mergePreservedTaskFolders(
    detected: readonly FolderCandidate[],
  ): FolderCandidate[] {
    const detectedSet = new Set<string>();
    for (const item of detected) {
      detectedSet.add(item.folder);
      if (item.existsInVault) {
        this.existingTaskFoldersSet.add(item.folder);
      }
    }

    const placeholderSet = new Set(
      DEFAULT_PLACEHOLDER_TASK_FOLDERS.map((folder) =>
        sanitizeRelativeFolder(folder),
      ),
    );
    const preservedEmpty: FolderCandidate[] = [];

    for (const rawFolder of this.currentTaskFolders) {
      const folder = sanitizeRelativeFolder(rawFolder);
      if (!folder || detectedSet.has(folder)) {
        continue;
      }
      const abstractFile = this.app.vault.getAbstractFileByPath(
        normalizePath(folder),
      );
      const existsInVault = abstractFile instanceof TFolder;
      if (existsInVault) {
        this.existingTaskFoldersSet.add(folder);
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

    return [...detected, ...preservedEmpty];
  }

  private mergePreservedOutputFolders(
    detected: readonly OutputFolderCandidate[],
  ): OutputFolderCandidate[] {
    const detectedSet = new Set<string>();
    for (const item of detected) {
      detectedSet.add(item.folder);
      if (item.existsInVault) {
        this.existingOutputFoldersSet.add(item.folder);
      }
    }

    const placeholderSet = new Set(
      DEFAULT_PLACEHOLDER_OUTPUT_FOLDERS.map((folder) =>
        sanitizeRelativeFolder(folder),
      ),
    );
    const preservedEmpty: OutputFolderCandidate[] = [];

    for (const rawFolder of this.currentOutputFolders) {
      const folder = sanitizeRelativeFolder(rawFolder);
      if (!folder || detectedSet.has(folder)) {
        continue;
      }
      const abstractFile = this.app.vault.getAbstractFileByPath(
        normalizePath(folder),
      );
      const existsInVault = abstractFile instanceof TFolder;
      if (existsInVault) {
        this.existingOutputFoldersSet.add(folder);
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
        recentNoteCount: 0,
        agentOutputCount: 0,
        markdownCount: 0,
        latestMtimeMs: 0,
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

    return [...detected, ...preservedEmpty];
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
    const matchingTasks = normalizedQuery
      ? this.taskCandidates.filter(
          (item) =>
            item.folder.toLowerCase().includes(normalizedQuery) ||
            item.noiseReason.toLowerCase().includes(normalizedQuery) ||
            item.sampleTitles.some((title) =>
              title.toLowerCase().includes(normalizedQuery),
            ),
        )
      : this.taskCandidates;

    const matchingOutputs = normalizedQuery
      ? this.outputCandidates.filter(
          (item) =>
            item.folder.toLowerCase().includes(normalizedQuery) ||
            item.noiseReason.toLowerCase().includes(normalizedQuery) ||
            item.sampleTitles.some((title) =>
              title.toLowerCase().includes(normalizedQuery),
            ),
        )
      : this.outputCandidates;

    this.refreshSummaryText();

    if (matchingTasks.length === 0 && matchingOutputs.length === 0) {
      this.listContainerEl.createEl("p", {
        cls: "vault-agent-hub-modal__empty",
        text: "No detected folders match that filter.",
      });
      return;
    }

    this.renderTaskSection(
      this.listContainerEl,
      matchingTasks,
      normalizedQuery.length > 0,
    );
    this.renderOutputSection(
      this.listContainerEl,
      matchingOutputs,
      normalizedQuery.length > 0,
    );
  }

  private renderTaskSection(
    parent: HTMLElement,
    matching: readonly FolderCandidate[],
    isFiltering: boolean,
  ): void {
    if (matching.length === 0) {
      return;
    }

    const sectionEl = parent.createDiv({
      cls: "vault-agent-hub-modal__section",
    });
    const head = sectionEl.createDiv({
      cls: "vault-agent-hub-modal__section-head",
    });
    head.createEl("h3", {
      cls: "vault-agent-hub-modal__section-title",
      text: "Task folders",
    });
    head.createSpan({
      cls: "vault-agent-hub-modal__section-count",
      text: `${this.selectedTasks.size} selected`,
    });

    const recommended = matching.filter(
      (item) => item.confidence === "recommended",
    );
    const possible = matching.filter((item) => item.confidence === "possible");
    const noise = matching.filter((item) => item.confidence === "noise");

    if (recommended.length > 0) {
      this.renderTaskGroup(sectionEl, "Recommended", recommended);
    }

    if (possible.length > 0) {
      this.renderTaskGroup(sectionEl, "Other task folders", possible);
    }

    if (noise.length > 0) {
      const detailsEl = sectionEl.createEl("details", {
        cls: "vault-agent-hub-modal__details",
      });
      if (isFiltering) {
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
        this.renderTaskRow(noiseBody, candidate);
      }
      if (noise.length > MAX_VISIBLE_PER_GROUP) {
        noiseBody.createEl("p", {
          cls: "vault-agent-hub-modal__meta",
          text: `Showing top ${MAX_VISIBLE_PER_GROUP} of ${noise.length} low-confidence folders. Use the search box to narrow down.`,
        });
      }
    }
  }

  private renderOutputSection(
    parent: HTMLElement,
    matching: readonly OutputFolderCandidate[],
    isFiltering: boolean,
  ): void {
    if (matching.length === 0) {
      return;
    }

    const sectionEl = parent.createDiv({
      cls: "vault-agent-hub-modal__section",
    });
    const head = sectionEl.createDiv({
      cls: "vault-agent-hub-modal__section-head",
    });
    head.createEl("h3", {
      cls: "vault-agent-hub-modal__section-title",
      text: "Output folders (optional)",
    });
    head.createSpan({
      cls: "vault-agent-hub-modal__section-count",
      text: `${this.selectedOutputs.size} selected`,
    });

    const recommended = matching.filter(
      (item) => item.confidence === "recommended",
    );
    const possible = matching.filter((item) => item.confidence === "possible");
    const noise = matching.filter((item) => item.confidence === "noise");

    if (recommended.length > 0) {
      this.renderOutputGroup(
        sectionEl,
        "Recommended deliverable folders",
        recommended,
      );
    }

    if (possible.length > 0) {
      const detailsEl = sectionEl.createEl("details", {
        cls: "vault-agent-hub-modal__details",
      });
      if (isFiltering || recommended.length === 0) {
        detailsEl.open = true;
      }
      detailsEl.createEl("summary", {
        cls: "vault-agent-hub-modal__details-summary",
        text: `Other recently updated folders (${possible.length})`,
      });
      const body = detailsEl.createDiv({
        cls: "vault-agent-hub-modal__details-body",
      });
      for (const candidate of possible.slice(0, MAX_VISIBLE_PER_GROUP)) {
        this.renderOutputRow(body, candidate);
      }
      if (possible.length > MAX_VISIBLE_PER_GROUP) {
        body.createEl("p", {
          cls: "vault-agent-hub-modal__meta",
          text: `Showing top ${MAX_VISIBLE_PER_GROUP} of ${possible.length} folders. Use the search box to narrow down.`,
        });
      }
    }

    if (noise.length > 0) {
      const detailsEl = sectionEl.createEl("details", {
        cls: "vault-agent-hub-modal__details",
      });
      if (isFiltering) {
        detailsEl.open = true;
      }
      detailsEl.createEl("summary", {
        cls: "vault-agent-hub-modal__details-summary",
        text: `Excluded daily and archive folders (${noise.length})`,
      });
      const noiseBody = detailsEl.createDiv({
        cls: "vault-agent-hub-modal__details-body",
      });
      for (const candidate of noise.slice(0, MAX_VISIBLE_PER_GROUP)) {
        this.renderOutputRow(noiseBody, candidate);
      }
    }
  }

  private renderTaskGroup(
    parent: HTMLElement,
    heading: string,
    items: readonly FolderCandidate[],
  ): void {
    const groupEl = parent.createDiv({
      cls: "vault-agent-hub-modal__group",
    });
    groupEl.createEl("h4", {
      cls: "vault-agent-hub-modal__group-title",
      text: `${heading} (${items.length})`,
    });

    for (const candidate of items.slice(0, MAX_VISIBLE_PER_GROUP)) {
      this.renderTaskRow(groupEl, candidate);
    }

    if (items.length > MAX_VISIBLE_PER_GROUP) {
      groupEl.createEl("p", {
        cls: "vault-agent-hub-modal__meta",
        text: `Showing top ${MAX_VISIBLE_PER_GROUP} of ${items.length} folders. Use the search box to find more.`,
      });
    }
  }

  private renderOutputGroup(
    parent: HTMLElement,
    heading: string,
    items: readonly OutputFolderCandidate[],
  ): void {
    const groupEl = parent.createDiv({
      cls: "vault-agent-hub-modal__group",
    });
    groupEl.createEl("h4", {
      cls: "vault-agent-hub-modal__group-title",
      text: `${heading} (${items.length})`,
    });

    for (const candidate of items.slice(0, MAX_VISIBLE_PER_GROUP)) {
      this.renderOutputRow(groupEl, candidate);
    }

    if (items.length > MAX_VISIBLE_PER_GROUP) {
      groupEl.createEl("p", {
        cls: "vault-agent-hub-modal__meta",
        text: `Showing top ${MAX_VISIBLE_PER_GROUP} of ${items.length} folders. Use the search box to find more.`,
      });
    }
  }

  private renderTaskRow(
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
          .setValue(this.selectedTasks.has(candidate.folder))
          .onChange((checked) => {
            if (checked) {
              this.selectedTasks.add(candidate.folder);
            } else {
              this.selectedTasks.delete(candidate.folder);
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

  private renderOutputRow(
    parent: HTMLElement,
    candidate: OutputFolderCandidate,
  ): void {
    const descParts: string[] = [];
    if (candidate.agentOutputCount > 0) {
      descParts.push(
        `${candidate.agentOutputCount} agent ${candidate.agentOutputCount === 1 ? "output" : "outputs"}`,
      );
    }
    if (candidate.recentNoteCount > 0) {
      descParts.push(
        `${candidate.recentNoteCount} recent ${candidate.recentNoteCount === 1 ? "note" : "notes"} (30d)`,
      );
    }
    if (descParts.length === 0) {
      if (!candidate.existsInVault) {
        descParts.push("Folder not found in vault");
      } else {
        descParts.push("Currently configured (no recent notes)");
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
          .setValue(this.selectedOutputs.has(candidate.folder))
          .onChange((checked) => {
            if (checked) {
              this.selectedOutputs.add(candidate.folder);
            } else {
              this.selectedOutputs.delete(candidate.folder);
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
    const recommendedTasks = this.taskCandidates.filter(
      (item) => item.confidence === "recommended",
    ).length;
    const recommendedOutputs = this.outputCandidates.filter(
      (item) => item.confidence === "recommended",
    ).length;
    const parts = [
      `${this.selectedTasks.size} task selected (${recommendedTasks} recommended)`,
      `${this.selectedOutputs.size} output selected (${recommendedOutputs} recommended)`,
    ];
    if (this.stalePlaceholderCount > 0) {
      parts.push(
        `${this.stalePlaceholderCount} unused defaults will be cleaned`,
      );
    }
    this.summaryEl.setText(parts.join(" · "));
  }

  private updateApplyButtonState(): void {
    if (!this.applyBtnEl) {
      return;
    }
    const total = this.selectedTasks.size + this.selectedOutputs.size;
    this.applyBtnEl.setText(
      total > 0
        ? `Apply folders (${this.selectedTasks.size} task, ${this.selectedOutputs.size} output)`
        : "Apply selected folders",
    );
    this.applyBtnEl.disabled = this.isApplying || total === 0;
  }

  private async handleApply(): Promise<void> {
    if (this.isApplying) {
      return;
    }

    const rawTaskFolders = this.taskCandidates
      .map((candidate) => candidate.folder)
      .filter((folder) => this.selectedTasks.has(folder));
    const nextTaskFolders = cleanPlaceholderTaskFolders(
      rawTaskFolders,
      this.existingTaskFoldersSet,
    );

    const rawOutputFolders = this.outputCandidates
      .map((candidate) => candidate.folder)
      .filter((folder) => this.selectedOutputs.has(folder));
    const nextOutputFolders = cleanPlaceholderOutputFolders(
      rawOutputFolders,
      this.existingOutputFoldersSet,
    );

    if (nextTaskFolders.length === 0 && nextOutputFolders.length === 0) {
      new Notice("Select at least one folder to apply.");
      return;
    }

    this.isApplying = true;
    this.updateApplyButtonState();
    try {
      await this.onApply({
        taskFolders: nextTaskFolders,
        outputFolders: nextOutputFolders,
      });
      new Notice(
        `Updated folders (${nextTaskFolders.length} task, ${nextOutputFolders.length} output).`,
      );
      this.close();
    } catch {
      new Notice("Unable to save selected folders.");
      this.isApplying = false;
      this.updateApplyButtonState();
    }
  }
}
