import { Component, ItemView, Notice, TFile, WorkspaceLeaf, setIcon } from "obsidian";
import {
  filterAndSortTasks,
  formatRelativeTime,
  getAgentStateLabel,
  getPriorityLabel,
  getStatusLabel,
} from "../services/frontmatter-parser";
import {
  createSampleWorkspace,
  isPathRelevantToSettings,
  scanVaultBoard,
} from "../services/vault-scanner";
import type {
  AgentOutputItem,
  AgentTaskItem,
  BoardSnapshot,
  ExternalAgentStatusSnapshot,
  StatusFilter,
  VaultAgentHubSettings,
} from "../types";

export const VIEW_TYPE_AGENT_HUB = "vault-agent-hub-board";

export interface AgentHubViewHost {
  getSettings(): VaultAgentHubSettings;
}

const FILTER_ORDER: readonly StatusFilter[] = [
  "all",
  "in_progress",
  "todo",
  "review",
  "blocked",
  "done",
];

function getFilterLabel(filter: StatusFilter): string {
  if (filter === "all") {
    return "All";
  }
  return getStatusLabel(filter);
}

export class AgentHubView extends ItemView {
  private readonly host: AgentHubViewHost;
  private activeFilter: StatusFilter = "all";
  private searchQuery = "";
  private snapshot: BoardSnapshot | null = null;
  private debounceTimer: number | null = null;
  private renderComponent: Component | null = null;

  private rootEl: HTMLElement | null = null;
  private liveRegionEl: HTMLElement | null = null;
  private statusStripContainerEl: HTMLElement | null = null;
  private kpiContainerEl: HTMLElement | null = null;
  private emptyContainerEl: HTMLElement | null = null;
  private mainGridEl: HTMLElement | null = null;
  private tabsContainerEl: HTMLElement | null = null;
  private taskCountEl: HTMLElement | null = null;
  private taskListEl: HTMLElement | null = null;
  private outputCountEl: HTMLElement | null = null;
  private outputListEl: HTMLElement | null = null;
  private searchInputEl: HTMLInputElement | null = null;
  private clearSearchBtnEl: HTMLButtonElement | null = null;

  constructor(leaf: WorkspaceLeaf, host: AgentHubViewHost) {
    super(leaf);
    this.host = host;
  }

  getViewType(): string {
    return VIEW_TYPE_AGENT_HUB;
  }

  getDisplayText(): string {
    return "Agent hub";
  }

  getIcon(): string {
    return "layout-dashboard";
  }

  async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.contentEl.addClass("view-type-vault-agent-hub");
    this.buildShell();
    this.registerVaultWatchers();
    await this.refresh(false);
  }

  onClose(): Promise<void> {
    this.clearPendingTimer();
    if (this.renderComponent) {
      this.removeChild(this.renderComponent);
      this.renderComponent = null;
    }
    this.contentEl.empty();
    return Promise.resolve();
  }

  async refresh(announce = false): Promise<void> {
    const settings = this.host.getSettings();
    this.snapshot = await scanVaultBoard(this.app, settings);
    this.renderSnapshot();
    if (announce && this.snapshot) {
      this.announce(
        `Board refreshed: ${this.snapshot.counts.total} tasks and ${this.snapshot.outputs.length} recent outputs.`,
      );
    }
  }

  private buildShell(): void {
    const root = this.contentEl.createDiv({ cls: "vault-agent-hub" });
    this.rootEl = root;

    this.liveRegionEl = root.createDiv({
      cls: "vault-agent-hub__sr-only",
      attr: {
        role: "status",
        "aria-live": "polite",
        "aria-atomic": "true",
      },
    });

    const header = root.createEl("header", { cls: "vault-agent-hub__header" });
    const headingGroup = header.createDiv({
      cls: "vault-agent-hub__heading-group",
    });
    headingGroup.createEl("p", {
      cls: "vault-agent-hub__eyebrow",
      text: "Workspace overview",
    });
    headingGroup.createEl("h1", {
      cls: "vault-agent-hub__title",
      text: "Agent hub",
    });
    headingGroup.createEl("p", {
      cls: "vault-agent-hub__subtitle",
      text: "Track agent tasks, runtime status, and recent vault outputs in one board.",
    });

    const headerActions = header.createDiv({
      cls: "vault-agent-hub__header-actions",
    });
    const refreshBtn = headerActions.createEl("button", {
      cls: "vault-agent-hub__button",
      attr: {
        type: "button",
        "aria-label": "Refresh board",
        "data-tooltip-position": "bottom",
      },
    });
    const refreshIcon = refreshBtn.createSpan({
      cls: "vault-agent-hub__button-icon",
      attr: { "aria-hidden": "true" },
    });
    setIcon(refreshIcon, "refresh-cw");
    refreshBtn.createSpan({ text: "Refresh" });
    this.registerDomEvent(refreshBtn, "click", () => {
      void this.refresh(true);
    });

    this.statusStripContainerEl = root.createDiv();
    this.kpiContainerEl = root.createDiv();
    this.emptyContainerEl = root.createDiv();

    const mainGrid = root.createDiv({ cls: "vault-agent-hub__main-grid" });
    this.mainGridEl = mainGrid;

    const tasksPanel = mainGrid.createEl("section", {
      cls: "vault-agent-hub__panel",
      attr: { "aria-label": "Agent tasks" },
    });
    const tasksHead = tasksPanel.createDiv({
      cls: "vault-agent-hub__panel-head",
    });
    tasksHead.createEl("h2", {
      cls: "vault-agent-hub__panel-title",
      text: "Tasks",
    });
    this.taskCountEl = tasksHead.createSpan({
      cls: "vault-agent-hub__panel-count",
    });

    const toolbar = tasksPanel.createDiv({ cls: "vault-agent-hub__toolbar" });
    this.tabsContainerEl = toolbar.createDiv({
      cls: "vault-agent-hub__tabs",
      attr: {
        role: "tablist",
        "aria-label": "Filter tasks by status",
      },
    });

    const searchRow = toolbar.createDiv({ cls: "vault-agent-hub__search-row" });
    const searchInput = searchRow.createEl("input", {
      cls: "vault-agent-hub__search-input",
      attr: {
        type: "search",
        placeholder: "Search by title, agent, summary, or tag...",
        "aria-label": "Search tasks",
      },
    });
    this.searchInputEl = searchInput;

    const clearBtn = searchRow.createEl("button", {
      cls: "vault-agent-hub__button",
      text: "Clear",
      attr: {
        type: "button",
        "aria-label": "Clear search query",
        "data-tooltip-position": "bottom",
      },
    });
    clearBtn.hidden = true;
    this.clearSearchBtnEl = clearBtn;

    this.registerDomEvent(searchInput, "input", () => {
      this.searchQuery = searchInput.value;
      clearBtn.hidden = this.searchQuery.trim().length === 0;
      this.renderTasksSection();
    });

    this.registerDomEvent(clearBtn, "click", () => {
      this.searchQuery = "";
      searchInput.value = "";
      clearBtn.hidden = true;
      this.renderTasksSection();
      searchInput.focus();
    });

    this.taskListEl = tasksPanel.createDiv({
      cls: "vault-agent-hub__task-list",
      attr: { role: "list" },
    });

    const outputsPanel = mainGrid.createEl("section", {
      cls: "vault-agent-hub__panel",
      attr: { "aria-label": "Recent outputs" },
    });
    const outputsHead = outputsPanel.createDiv({
      cls: "vault-agent-hub__panel-head",
    });
    outputsHead.createEl("h2", {
      cls: "vault-agent-hub__panel-title",
      text: "Recent outputs",
    });
    this.outputCountEl = outputsHead.createSpan({
      cls: "vault-agent-hub__panel-count",
    });
    this.outputListEl = outputsPanel.createDiv({
      cls: "vault-agent-hub__output-list",
      attr: { role: "list" },
    });
  }

  private registerVaultWatchers(): void {
    const scheduleForPath = (path: string): void => {
      const settings = this.host.getSettings();
      if (!settings.autoRefresh) {
        return;
      }
      if (!isPathRelevantToSettings(path, settings)) {
        return;
      }
      this.scheduleRefresh(settings.refreshDebounceMs);
    };

    this.registerEvent(
      this.app.vault.on("create", (file) => scheduleForPath(file.path)),
    );
    this.registerEvent(
      this.app.vault.on("modify", (file) => scheduleForPath(file.path)),
    );
    this.registerEvent(
      this.app.vault.on("delete", (file) => scheduleForPath(file.path)),
    );
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        scheduleForPath(file.path);
        scheduleForPath(oldPath);
      }),
    );
    this.registerEvent(
      this.app.metadataCache.on("changed", (file) => scheduleForPath(file.path)),
    );
  }

  private scheduleRefresh(delayMs: number): void {
    this.clearPendingTimer();
    const win = this.containerEl.win ?? activeWindow;
    this.debounceTimer = win.setTimeout(() => {
      this.debounceTimer = null;
      void this.refresh(false);
    }, delayMs);
  }

  private clearPendingTimer(): void {
    if (this.debounceTimer !== null) {
      const win = this.containerEl.win ?? activeWindow;
      win.clearTimeout(this.debounceTimer);
      this.debounceTimer = null;
    }
  }

  private resetRenderComponent(): Component {
    if (this.renderComponent) {
      this.removeChild(this.renderComponent);
    }
    const nextComponent = new Component();
    this.addChild(nextComponent);
    this.renderComponent = nextComponent;
    return nextComponent;
  }

  private renderSnapshot(): void {
    if (!this.snapshot) {
      return;
    }
    const component = this.resetRenderComponent();
    this.renderExternalStatus(this.snapshot.externalStatus);
    this.renderKpis(this.snapshot);
    this.renderEmptyState(this.snapshot, component);
    this.renderTabs(this.snapshot, component);
    this.renderTasksSection(component);
    this.renderOutputsSection(this.snapshot, component);
  }

  private renderExternalStatus(status: ExternalAgentStatusSnapshot): void {
    const container = this.statusStripContainerEl;
    if (!container) {
      return;
    }
    container.empty();
    if (!status.exists) {
      return;
    }

    const strip = container.createEl("section", {
      cls: status.parseError
        ? "vault-agent-hub__status-strip is-error"
        : "vault-agent-hub__status-strip",
      attr: { "aria-label": "Agent runtime status" },
    });

    const head = strip.createDiv({ cls: "vault-agent-hub__status-strip-head" });
    head.createEl("h2", {
      cls: "vault-agent-hub__status-strip-title",
      text: "Runtime status",
    });

    const metaParts: string[] = [status.sourcePath];
    if (status.updatedAt) {
      const parsed = Date.parse(status.updatedAt);
      if (Number.isFinite(parsed)) {
        metaParts.push(`Updated ${formatRelativeTime(parsed)}`);
      }
    }
    head.createSpan({
      cls: "vault-agent-hub__status-strip-meta",
      text: metaParts.join(" · "),
    });

    if (status.parseError) {
      strip.createEl("p", {
        cls: "vault-agent-hub__muted-note",
        text: status.parseError,
      });
      return;
    }

    if (status.agents.length === 0) {
      strip.createEl("p", {
        cls: "vault-agent-hub__muted-note",
        text: "No agent entries listed in the status file.",
      });
      return;
    }

    const badges = strip.createDiv({ cls: "vault-agent-hub__agent-badges" });
    for (const agent of status.agents) {
      const badge = badges.createDiv({
        cls: `vault-agent-hub__agent-badge is-${agent.state}`,
      });
      badge.createSpan({
        cls: "vault-agent-hub__agent-dot",
        attr: { "aria-hidden": "true" },
      });
      badge.createSpan({
        cls: "vault-agent-hub__agent-name",
        text: agent.name,
      });
      badge.createSpan({
        cls: "vault-agent-hub__agent-state",
        text: getAgentStateLabel(agent.state),
      });
      if (agent.task) {
        badge.createSpan({
          cls: "vault-agent-hub__agent-task",
          text: agent.task,
        });
      }
      if (agent.updatedMs !== null) {
        badge.createSpan({
          cls: "vault-agent-hub__status-strip-meta",
          text: formatRelativeTime(agent.updatedMs),
        });
      }
    }
  }

  private renderKpis(snapshot: BoardSnapshot): void {
    const container = this.kpiContainerEl;
    if (!container) {
      return;
    }
    container.empty();

    const settings = this.host.getSettings();
    const kpiGrid = container.createEl("section", {
      cls: "vault-agent-hub__kpis",
      attr: { "aria-label": "Board metrics" },
    });

    const items: Array<{
      label: string;
      value: number;
      sub: string;
      extraClass?: string;
    }> = [
      {
        label: "Total tasks",
        value: snapshot.counts.total,
        sub: "Across scanned folders",
      },
      {
        label: "In progress",
        value: snapshot.counts.inProgress,
        sub:
          snapshot.counts.blocked > 0
            ? `${snapshot.counts.blocked} blocked`
            : "Active right now",
      },
      {
        label: "Todo & review",
        value: snapshot.counts.todoAndReview,
        sub: `${snapshot.counts.todo} todo · ${snapshot.counts.review} review`,
        extraClass: "is-pending",
      },
      {
        label: "Done",
        value: snapshot.counts.done,
        sub: "Completed tasks",
        extraClass: "is-done",
      },
      {
        label: `Outputs (${settings.recentWindowDays}d)`,
        value: snapshot.counts.recentOutputs,
        sub: `${snapshot.outputs.length} shown`,
      },
    ];

    for (const item of items) {
      const card = kpiGrid.createDiv({
        cls: item.extraClass
          ? `vault-agent-hub__kpi-card ${item.extraClass}`
          : "vault-agent-hub__kpi-card",
      });
      card.createSpan({ cls: "vault-agent-hub__kpi-label", text: item.label });
      card.createEl("strong", {
        cls: "vault-agent-hub__kpi-value",
        text: String(item.value),
      });
      card.createSpan({ cls: "vault-agent-hub__kpi-sub", text: item.sub });
    }
  }

  private renderEmptyState(snapshot: BoardSnapshot, component: Component): void {
    const container = this.emptyContainerEl;
    if (!container) {
      return;
    }
    container.empty();

    const hasNoContent =
      snapshot.tasks.length === 0 && snapshot.outputs.length === 0;
    const missingFolders =
      !snapshot.configuredTaskFoldersExist &&
      !snapshot.configuredOutputFoldersExist;

    if (!hasNoContent) {
      if (this.mainGridEl) {
        this.mainGridEl.hidden = false;
      }
      return;
    }

    if (this.mainGridEl) {
      this.mainGridEl.hidden = missingFolders;
    }

    const settings = this.host.getSettings();
    const card = container.createEl("section", {
      cls: "vault-agent-hub__empty-card",
      attr: { "aria-label": "Get started" },
    });

    card.createEl("h2", {
      cls: "vault-agent-hub__empty-title",
      text: missingFolders
        ? "No configured agent folders found yet"
        : "Your configured folders do not contain Markdown notes yet",
    });

    card.createEl("p", {
      cls: "vault-agent-hub__empty-desc",
      text: "Create a starter workspace with sample agent tasks, recent outputs, and a status file, or point the plugin to existing folders in plugin settings.",
    });

    const folderInfo = [
      `Task folders: ${settings.taskFolders.join(", ") || "(none)"}`,
      `Output folders: ${settings.outputFolders.join(", ") || "(none)"}`,
      `Optional status JSON: ${settings.statusJsonPath || "(disabled)"}`,
    ].join("\n");

    card.createEl("pre", {
      cls: "vault-agent-hub__empty-paths",
      text: folderInfo,
    });

    const actions = card.createDiv({ cls: "vault-agent-hub__empty-actions" });
    const createBtn = actions.createEl("button", {
      cls: "vault-agent-hub__button is-primary",
      attr: {
        type: "button",
        "aria-label": "Create sample workspace",
        "data-tooltip-position": "bottom",
      },
    });
    const iconSpan = createBtn.createSpan({
      cls: "vault-agent-hub__button-icon",
      attr: { "aria-hidden": "true" },
    });
    setIcon(iconSpan, "sparkles");
    createBtn.createSpan({ text: "Create sample workspace" });

    component.registerDomEvent(createBtn, "click", () => {
      void this.handleCreateSampleWorkspace();
    });
  }

  private renderTabs(snapshot: BoardSnapshot, component: Component): void {
    const container = this.tabsContainerEl;
    if (!container) {
      return;
    }
    container.empty();

    const tabCountMap: Record<StatusFilter, number> = {
      all: snapshot.counts.total,
      in_progress: snapshot.counts.inProgress,
      todo: snapshot.counts.todo,
      review: snapshot.counts.review,
      blocked: snapshot.counts.blocked,
      done: snapshot.counts.done,
    };

    const tabButtons: HTMLButtonElement[] = [];

    for (let index = 0; index < FILTER_ORDER.length; index += 1) {
      const filter = FILTER_ORDER[index];
      const isSelected = this.activeFilter === filter;
      const label = getFilterLabel(filter);
      const count = tabCountMap[filter];

      const tab = container.createEl("button", {
        cls: isSelected
          ? "vault-agent-hub__tab is-active"
          : "vault-agent-hub__tab",
        attr: {
          type: "button",
          role: "tab",
          "aria-selected": isSelected ? "true" : "false",
          "aria-label": `${label} (${count})`,
        },
      });
      tab.createSpan({ text: label });
      tab.createSpan({
        cls: "vault-agent-hub__tab-count",
        text: String(count),
      });

      component.registerDomEvent(tab, "click", () => {
        this.selectFilter(filter);
      });

      component.registerDomEvent(tab, "keydown", (evt: KeyboardEvent) => {
        if (evt.key === "ArrowRight" || evt.key === "ArrowLeft") {
          evt.preventDefault();
          const delta = evt.key === "ArrowRight" ? 1 : -1;
          const nextIndex =
            (index + delta + tabButtons.length) % tabButtons.length;
          const nextFilter = FILTER_ORDER[nextIndex];
          this.selectFilter(nextFilter);
          const refreshedButtons =
            this.tabsContainerEl?.querySelectorAll<HTMLButtonElement>(
              ".vault-agent-hub__tab",
            );
          refreshedButtons?.[nextIndex]?.focus();
        }
      });

      tabButtons.push(tab);
    }
  }

  private selectFilter(filter: StatusFilter): void {
    if (this.activeFilter === filter) {
      return;
    }
    this.activeFilter = filter;
    if (!this.snapshot) {
      return;
    }
    const component = this.resetRenderComponent();
    this.renderEmptyState(this.snapshot, component);
    this.renderTabs(this.snapshot, component);
    this.renderTasksSection(component);
    this.renderOutputsSection(this.snapshot, component);
    this.announce(`Filtered tasks by ${getFilterLabel(filter)}.`);
  }

  private renderTasksSection(componentOverride?: Component): void {
    if (!this.snapshot || !this.taskListEl || !this.taskCountEl) {
      return;
    }

    const component = componentOverride ?? this.renderComponent ?? this;
    const filtered = filterAndSortTasks(
      this.snapshot.tasks,
      this.activeFilter,
      this.searchQuery,
    );

    this.taskCountEl.setText(
      `${filtered.length} of ${this.snapshot.tasks.length}`,
    );
    this.taskListEl.empty();

    if (filtered.length === 0) {
      this.taskListEl.createEl("p", {
        cls: "vault-agent-hub__muted-note",
        text:
          this.snapshot.tasks.length === 0
            ? "No task notes found in the configured task folders."
            : "No tasks match the current filter or search query.",
      });
      return;
    }

    for (const task of filtered) {
      this.renderTaskCard(this.taskListEl, task, component);
    }
  }

  private renderTaskCard(
    listEl: HTMLElement,
    task: AgentTaskItem,
    component: Component,
  ): void {
    const statusLabel = getStatusLabel(task.status);
    const priorityLabel = getPriorityLabel(task.priority);
    const ariaParts = [task.title, statusLabel];
    if (task.agent) {
      ariaParts.push(`Agent ${task.agent}`);
    }

    const itemWrapper = listEl.createDiv({ attr: { role: "listitem" } });
    const card = itemWrapper.createEl("button", {
      cls: "vault-agent-hub__task-card",
      attr: {
        type: "button",
        "aria-label": `Open note ${ariaParts.join(", ")}`,
      },
    });

    const topRow = card.createDiv({ cls: "vault-agent-hub__task-card-top" });
    topRow.createSpan({
      cls: `vault-agent-hub__status-pill is-${task.status}`,
      text: statusLabel,
    });

    if (priorityLabel) {
      topRow.createSpan({
        cls: `vault-agent-hub__priority-pill is-${task.priority}`,
        text: priorityLabel,
      });
    }

    card.createSpan({
      cls: "vault-agent-hub__task-title",
      text: task.title,
    });

    if (task.summary) {
      card.createSpan({
        cls: "vault-agent-hub__task-summary",
        text: task.summary,
      });
    }

    const metaRow = card.createDiv({ cls: "vault-agent-hub__task-meta" });
    if (task.agent) {
      metaRow.createSpan({
        cls: "vault-agent-hub__agent-chip",
        text: task.agent,
      });
    }
    metaRow.createSpan({
      text: formatRelativeTime(task.updatedMs),
    });

    if (task.tags.length > 0) {
      const tagRow = card.createDiv({ cls: "vault-agent-hub__tag-row" });
      for (const tag of task.tags.slice(0, 3)) {
        tagRow.createSpan({
          cls: "vault-agent-hub__tag",
          text: `#${tag}`,
        });
      }
    }

    component.registerDomEvent(card, "click", () => {
      void this.openVaultNote(task.path);
    });
  }

  private renderOutputsSection(
    snapshot: BoardSnapshot,
    component: Component,
  ): void {
    if (!this.outputListEl || !this.outputCountEl) {
      return;
    }

    this.outputCountEl.setText(String(snapshot.outputs.length));
    this.outputListEl.empty();

    if (snapshot.outputs.length === 0) {
      this.outputListEl.createEl("p", {
        cls: "vault-agent-hub__muted-note",
        text: "No recent output notes found in the configured output folders.",
      });
      return;
    }

    for (const output of snapshot.outputs) {
      this.renderOutputRow(this.outputListEl, output, component);
    }
  }

  private renderOutputRow(
    listEl: HTMLElement,
    output: AgentOutputItem,
    component: Component,
  ): void {
    const itemWrapper = listEl.createDiv({ attr: { role: "listitem" } });
    const row = itemWrapper.createEl("button", {
      cls: "vault-agent-hub__output-row",
      attr: {
        type: "button",
        "aria-label": `Open output note ${output.title}`,
      },
    });

    row.createSpan({
      cls: "vault-agent-hub__output-title",
      text: output.title,
    });

    const meta = row.createDiv({ cls: "vault-agent-hub__output-meta" });
    if (output.agent) {
      meta.createSpan({
        cls: "vault-agent-hub__agent-chip",
        text: output.agent,
      });
    }
    meta.createSpan({ text: formatRelativeTime(output.mtimeMs) });
    if (output.folder) {
      meta.createSpan({ text: output.folder });
    }

    if (output.summary) {
      row.createSpan({
        cls: "vault-agent-hub__output-summary",
        text: output.summary,
      });
    }

    component.registerDomEvent(row, "click", () => {
      void this.openVaultNote(output.path);
    });
  }

  private async openVaultNote(path: string): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) {
      const leaf = this.app.workspace.getLeaf(false);
      await leaf.openFile(file);
      return;
    }
    new Notice("Could not locate note in vault.");
  }

  private async handleCreateSampleWorkspace(): Promise<void> {
    try {
      const result = await createSampleWorkspace(
        this.app,
        this.host.getSettings(),
      );
      if (result.createdFiles.length > 0) {
        new Notice(
          `Created ${result.createdFiles.length} sample files in your vault.`,
        );
      } else {
        new Notice("Sample workspace files already exist.");
      }
      await this.refresh(true);
    } catch {
      new Notice("Unable to create sample workspace files.");
    }
  }

  private announce(message: string): void {
    if (this.liveRegionEl) {
      this.liveRegionEl.setText(message);
    }
  }
}
