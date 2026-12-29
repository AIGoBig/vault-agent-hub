import {
  Component,
  ItemView,
  Notice,
  TFile,
  WorkspaceLeaf,
  setIcon,
} from "obsidian";
import { AutoDetectFoldersModal } from "../modals/auto-detect-modal";
import { CreateTaskModal } from "../modals/create-task-modal";
import { DispatchTaskModal } from "../modals/dispatch-modal";
import {
  filterAndSortTasks,
  formatRelativeTime,
  getAgentStateLabel,
  getPriorityLabel,
  getStatusLabel,
} from "../services/frontmatter-parser";
import { getEffortLabel } from "../services/harness-registry";
import {
  createSampleWorkspace,
  isPathRelevantToSettings,
  scanVaultBoard,
  toggleCheckboxTaskInVault,
  updateTaskFrontmatterStatus,
} from "../services/vault-scanner";
import type {
  AgentOutputItem,
  AgentTaskItem,
  BoardSnapshot,
  BoardViewMode,
  ExternalAgentStatusSnapshot,
  HarnessFleetItem,
  StatusFilter,
  TaskStatusCategory,
  VaultAgentHubSettings,
} from "../types";

export const VIEW_TYPE_AGENT_HUB = "vault-agent-hub-board";

export interface AgentHubViewHost {
  getSettings(): VaultAgentHubSettings;
  updateTaskFolders(folders: string[]): Promise<void>;
  setDefaultViewMode(mode: BoardViewMode): Promise<void>;
}

const FILTER_ORDER: readonly StatusFilter[] = [
  "all",
  "in_progress",
  "todo",
  "review",
  "blocked",
  "done",
];

const KANBAN_COLUMNS: readonly TaskStatusCategory[] = [
  "todo",
  "in_progress",
  "review",
  "blocked",
  "done",
];

const BUILTIN_HARNESS_ICONS: Record<string, string> = {
  orca: "network",
  codex: "terminal",
  antigravity: "sparkles",
  cursor: "code-2",
  "claude-code": "bot",
  grok: "zap",
  opencode: "braces",
  dsh: "cpu",
  openclaw: "wrench",
};

const KNOWN_HARNESS_STYLE_IDS = new Set(Object.keys(BUILTIN_HARNESS_ICONS));

function getFilterLabel(filter: StatusFilter): string {
  if (filter === "all") {
    return "All";
  }
  return getStatusLabel(filter);
}

function getHarnessIconName(harnessId: string): string {
  return BUILTIN_HARNESS_ICONS[harnessId] ?? "box";
}

function getHarnessStyleClass(harnessId: string): string {
  if (!harnessId) {
    return "";
  }
  return KNOWN_HARNESS_STYLE_IDS.has(harnessId)
    ? `is-harness-${harnessId}`
    : "is-harness-custom";
}

export class AgentHubView extends ItemView {
  private readonly host: AgentHubViewHost;
  private activeFilter: StatusFilter = "all";
  private activeHarnessFilter = "";
  private viewMode: BoardViewMode = "board";
  private searchQuery = "";
  private snapshot: BoardSnapshot | null = null;
  private debounceTimer: number | null = null;
  private renderComponent: Component | null = null;

  private isViewOpen = false;
  private refreshSeq = 0;
  private isRefreshing = false;
  private queuedRefresh = false;
  private queuedAnnounce = false;

  private rootEl: HTMLElement | null = null;
  private liveRegionEl: HTMLElement | null = null;
  private fleetContainerEl: HTMLElement | null = null;
  private statusStripContainerEl: HTMLElement | null = null;
  private kpiContainerEl: HTMLElement | null = null;
  private emptyContainerEl: HTMLElement | null = null;
  private mainGridEl: HTMLElement | null = null;
  private tabsContainerEl: HTMLElement | null = null;
  private viewSwitchContainerEl: HTMLElement | null = null;
  private harnessFilterChipEl: HTMLElement | null = null;
  private taskCountEl: HTMLElement | null = null;
  private taskContainerEl: HTMLElement | null = null;
  private outputCountEl: HTMLElement | null = null;
  private outputListEl: HTMLElement | null = null;
  private searchInputEl: HTMLInputElement | null = null;

  constructor(leaf: WorkspaceLeaf, host: AgentHubViewHost) {
    super(leaf);
    this.host = host;
    this.viewMode = host.getSettings().defaultViewMode;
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
    this.isViewOpen = true;
    this.viewMode = this.host.getSettings().defaultViewMode;
    this.contentEl.empty();
    this.contentEl.addClass("view-type-vault-agent-hub");
    this.buildShell();
    this.registerVaultWatchers();
    await this.refresh(false);
  }

  onClose(): Promise<void> {
    this.isViewOpen = false;
    this.refreshSeq += 1;
    this.queuedRefresh = false;
    this.queuedAnnounce = false;
    this.clearPendingTimer();
    if (this.renderComponent) {
      this.removeChild(this.renderComponent);
      this.renderComponent = null;
    }
    this.contentEl.empty();
    return Promise.resolve();
  }

  requestDebouncedRefresh(delayMs?: number): void {
    if (!this.isViewOpen) {
      return;
    }
    const effectiveDelay =
      typeof delayMs === "number"
        ? delayMs
        : this.host.getSettings().refreshDebounceMs;
    this.scheduleRefresh(effectiveDelay);
  }

  async refresh(announce = false): Promise<void> {
    if (!this.isViewOpen) {
      return;
    }
    if (this.isRefreshing) {
      this.queuedRefresh = true;
      this.queuedAnnounce = this.queuedAnnounce || announce;
      return;
    }

    this.isRefreshing = true;
    this.rootEl?.addClass("is-refreshing");
    let shouldAnnounce = announce;

    try {
      do {
        this.queuedRefresh = false;
        const seq = this.refreshSeq + 1;
        this.refreshSeq = seq;

        const settings = this.host.getSettings();
        const nextSnapshot = await scanVaultBoard(this.app, settings);

        if (!this.isViewOpen || seq !== this.refreshSeq) {
          return;
        }

        this.snapshot = nextSnapshot;
        this.renderSnapshot();

        if (shouldAnnounce) {
          this.announce(
            `Board refreshed: ${nextSnapshot.counts.total} tasks and ${nextSnapshot.outputs.length} recent outputs.`,
          );
        }

        shouldAnnounce = this.queuedAnnounce;
        this.queuedAnnounce = false;
      } while (this.queuedRefresh && this.isViewOpen);
    } finally {
      this.isRefreshing = false;
      this.rootEl?.removeClass("is-refreshing");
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
      text: "Multi-harness workspace",
    });
    headingGroup.createEl("h1", {
      cls: "vault-agent-hub__title",
      text: "Agent hub",
    });
    headingGroup.createEl("p", {
      cls: "vault-agent-hub__subtitle",
      text: "Track agent tasks, harnesses, runtime status, and recent vault outputs in one board.",
    });

    const headerActions = header.createDiv({
      cls: "vault-agent-hub__header-actions",
    });

    const newTaskBtn = headerActions.createEl("button", {
      cls: "vault-agent-hub__button is-primary",
      attr: {
        type: "button",
        "aria-label": "Create agent task",
        "data-tooltip-position": "bottom",
      },
    });
    const newTaskIcon = newTaskBtn.createSpan({
      cls: "vault-agent-hub__button-icon",
      attr: { "aria-hidden": "true" },
    });
    setIcon(newTaskIcon, "plus");
    newTaskBtn.createSpan({ text: "New task" });
    this.registerDomEvent(newTaskBtn, "click", () => {
      this.openCreateTaskModal();
    });

    const detectBtn = headerActions.createEl("button", {
      cls: "vault-agent-hub__button",
      attr: {
        type: "button",
        "aria-label": "Auto-detect task folders",
        "data-tooltip-position": "bottom",
      },
    });
    const detectIcon = detectBtn.createSpan({
      cls: "vault-agent-hub__button-icon",
      attr: { "aria-hidden": "true" },
    });
    setIcon(detectIcon, "folder-search");
    detectBtn.createSpan({ text: "Auto-detect folders" });
    this.registerDomEvent(detectBtn, "click", () => {
      this.openAutoDetectModal();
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

    this.fleetContainerEl = root.createDiv();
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
    const tasksTitleGroup = tasksHead.createDiv({
      cls: "vault-agent-hub__panel-title-group",
    });
    tasksTitleGroup.createEl("h2", {
      cls: "vault-agent-hub__panel-title",
      text: "Tasks",
    });
    this.taskCountEl = tasksTitleGroup.createSpan({
      cls: "vault-agent-hub__panel-count",
    });

    this.viewSwitchContainerEl = tasksHead.createDiv({
      cls: "vault-agent-hub__view-switch",
      attr: {
        role: "group",
        "aria-label": "View mode",
      },
    });

    const toolbar = tasksPanel.createDiv({ cls: "vault-agent-hub__toolbar" });
    this.tabsContainerEl = toolbar.createDiv({
      cls: "vault-agent-hub__tabs",
      attr: {
        role: "tablist",
        "aria-label": "Filter tasks by status",
      },
    });

    this.harnessFilterChipEl = toolbar.createDiv({
      cls: "vault-agent-hub__active-filter-row",
    });

    const searchRow = toolbar.createDiv({ cls: "vault-agent-hub__search-row" });
    const searchInput = searchRow.createEl("input", {
      cls: "vault-agent-hub__search-input",
      attr: {
        type: "search",
        placeholder: "Search by title, harness, model, summary, or tag...",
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

    this.registerDomEvent(searchInput, "input", () => {
      this.searchQuery = searchInput.value;
      clearBtn.hidden = this.searchQuery.trim().length === 0;
      this.rerenderInteractiveSections();
    });

    this.registerDomEvent(searchInput, "keydown", (evt: KeyboardEvent) => {
      if (evt.key === "Escape" && this.searchQuery.length > 0) {
        evt.preventDefault();
        this.searchQuery = "";
        searchInput.value = "";
        clearBtn.hidden = true;
        this.rerenderInteractiveSections();
      }
    });

    this.registerDomEvent(clearBtn, "click", () => {
      this.searchQuery = "";
      searchInput.value = "";
      clearBtn.hidden = true;
      this.rerenderInteractiveSections();
      searchInput.focus();
    });

    this.taskContainerEl = tasksPanel.createDiv();

    const outputsPanel = mainGrid.createEl("section", {
      cls: "vault-agent-hub__panel vault-agent-hub__outputs-panel",
      attr: { "aria-label": "Recent outputs" },
    });
    const outputsHead = outputsPanel.createDiv({
      cls: "vault-agent-hub__panel-head",
    });
    const outputsTitleGroup = outputsHead.createDiv({
      cls: "vault-agent-hub__panel-title-group",
    });
    outputsTitleGroup.createEl("h2", {
      cls: "vault-agent-hub__panel-title",
      text: "Recent outputs",
    });
    this.outputCountEl = outputsTitleGroup.createSpan({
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
      this.app.metadataCache.on("changed", (file) =>
        scheduleForPath(file.path),
      ),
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

  private syncLayoutModeClasses(): void {
    if (!this.mainGridEl) {
      return;
    }
    this.mainGridEl.toggleClass("is-board-mode", this.viewMode === "board");
  }

  private renderSnapshot(): void {
    if (!this.snapshot) {
      return;
    }
    this.syncLayoutModeClasses();
    const component = this.resetRenderComponent();
    this.renderHarnessFleet(this.snapshot.fleet, component);
    this.renderExternalStatus(this.snapshot.externalStatus);
    this.renderKpis(this.snapshot);
    this.renderEmptyState(this.snapshot, component);
    this.renderViewSwitch(component);
    this.renderTabs(this.snapshot, component);
    this.renderActiveHarnessChip(component);
    this.renderTasksSection(component);
    this.renderOutputsSection(this.snapshot, component);
  }

  private rerenderInteractiveSections(): void {
    if (!this.snapshot) {
      return;
    }
    this.syncLayoutModeClasses();
    const component = this.resetRenderComponent();
    this.renderHarnessFleet(this.snapshot.fleet, component);
    this.renderEmptyState(this.snapshot, component);
    this.renderViewSwitch(component);
    this.renderTabs(this.snapshot, component);
    this.renderActiveHarnessChip(component);
    this.renderTasksSection(component);
    this.renderOutputsSection(this.snapshot, component);
  }

  private renderHarnessFleet(
    fleet: readonly HarnessFleetItem[],
    component: Component,
  ): void {
    const container = this.fleetContainerEl;
    if (!container) {
      return;
    }
    container.empty();
    if (fleet.length === 0) {
      return;
    }

    const section = container.createEl("section", {
      cls: "vault-agent-hub__fleet",
      attr: { "aria-label": "Harness fleet" },
    });
    const head = section.createDiv({ cls: "vault-agent-hub__fleet-head" });
    const titleGroup = head.createDiv({
      cls: "vault-agent-hub__panel-title-group",
    });
    titleGroup.createEl("h2", {
      cls: "vault-agent-hub__status-strip-title",
      text: "Harness fleet",
    });
    const liveCount = fleet.filter((item) => item.runState !== "none").length;
    titleGroup.createSpan({
      cls: "vault-agent-hub__status-strip-meta",
      text:
        liveCount > 0
          ? `${fleet.length} profiles · ${liveCount} live`
          : `${fleet.length} profiles`,
    });

    head.createSpan({
      cls: "vault-agent-hub__status-strip-meta",
      text: "Select a harness to filter board and outputs",
    });

    const list = section.createDiv({ cls: "vault-agent-hub__fleet-list" });
    for (const item of fleet) {
      const isSelected = this.activeHarnessFilter === item.harnessId;
      const isQuiet =
        !isSelected &&
        item.runState === "none" &&
        item.activeTaskCount === 0 &&
        item.recentOutputCount === 0;
      const harnessClass = getHarnessStyleClass(item.harnessId);

      const classes = [
        "vault-agent-hub__fleet-pill",
        `is-state-${item.runState}`,
      ];
      if (harnessClass) {
        classes.push(harnessClass);
      }
      if (isSelected) {
        classes.push("is-selected");
      }
      if (isQuiet) {
        classes.push("is-quiet");
      }

      const pill = list.createEl("button", {
        cls: classes.join(" "),
        attr: {
          type: "button",
          "aria-pressed": isSelected ? "true" : "false",
          "aria-label": `Filter by ${item.name}, ${item.activeTaskCount} active tasks, ${item.recentOutputCount} recent outputs`,
          "data-tooltip-position": "bottom",
        },
      });

      const iconWrap = pill.createSpan({
        cls: "vault-agent-hub__harness-icon",
        attr: { "aria-hidden": "true" },
      });
      setIcon(iconWrap, getHarnessIconName(item.harnessId));

      pill.createSpan({
        cls: "vault-agent-hub__fleet-name",
        text: item.name,
      });

      if (item.runState !== "none") {
        pill.createSpan({
          cls: "vault-agent-hub__agent-dot",
          attr: { "aria-hidden": "true" },
        });
        pill.createSpan({
          cls: "vault-agent-hub__agent-state",
          text: getAgentStateLabel(item.runState),
        });
      }

      pill.createSpan({
        cls: "vault-agent-hub__fleet-counts",
        text: `${item.activeTaskCount} active · ${item.recentOutputCount} out`,
      });

      component.registerDomEvent(pill, "click", () => {
        this.activeHarnessFilter =
          this.activeHarnessFilter === item.harnessId ? "" : item.harnessId;
        this.rerenderInteractiveSections();
        this.announce(
          this.activeHarnessFilter
            ? `Filtered tasks by harness ${item.name}.`
            : "Cleared harness filter.",
        );
      });
    }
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

    const metaParts: string[] = [
      status.sourcePath,
      `Schema v${status.schemaVersion}`,
    ];
    if (status.agents.length > 0) {
      metaParts.push(`${status.agents.length} entries`);
    }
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
      const harnessClass = getHarnessStyleClass(agent.harness);
      const badge = badges.createDiv({
        cls: harnessClass
          ? `vault-agent-hub__agent-badge is-${agent.state} ${harnessClass}`
          : `vault-agent-hub__agent-badge is-${agent.state}`,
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
      if (agent.model) {
        badge.createSpan({
          cls: "vault-agent-hub__meta-pill",
          text: agent.model,
        });
      }
      if (agent.effort) {
        badge.createSpan({
          cls: "vault-agent-hub__meta-pill",
          text: getEffortLabel(agent.effort),
        });
      }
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
      if (agent.sessionUrl) {
        badge.createEl("a", {
          cls: "vault-agent-hub__session-link",
          text: "Open session",
          attr: {
            href: agent.sessionUrl,
            rel: "noopener noreferrer",
            target: "_blank",
            "aria-label": `Open session for ${agent.name}`,
          },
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
      text: "Auto-detect existing folders in your vault that already contain status notes or task checkboxes, or generate a sample workspace to explore the board right away.",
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

    const detectBtn = actions.createEl("button", {
      cls: "vault-agent-hub__button is-primary",
      attr: {
        type: "button",
        "aria-label": "Auto-detect folders in vault",
        "data-tooltip-position": "bottom",
      },
    });
    const detectIcon = detectBtn.createSpan({
      cls: "vault-agent-hub__button-icon",
      attr: { "aria-hidden": "true" },
    });
    setIcon(detectIcon, "folder-search");
    detectBtn.createSpan({ text: "Auto-detect folders" });
    component.registerDomEvent(detectBtn, "click", () => {
      this.openAutoDetectModal();
    });

    const createBtn = actions.createEl("button", {
      cls: "vault-agent-hub__button",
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

  private renderViewSwitch(component: Component): void {
    const container = this.viewSwitchContainerEl;
    if (!container) {
      return;
    }
    container.empty();

    const modes: Array<{ id: BoardViewMode; label: string; icon: string }> = [
      { id: "board", label: "Board", icon: "columns-3" },
      { id: "list", label: "List", icon: "list" },
    ];

    for (const mode of modes) {
      const isActive = this.viewMode === mode.id;
      const btn = container.createEl("button", {
        cls: isActive
          ? "vault-agent-hub__view-btn is-active"
          : "vault-agent-hub__view-btn",
        attr: {
          type: "button",
          "aria-pressed": isActive ? "true" : "false",
          "aria-label": `Switch to ${mode.label.toLowerCase()} view`,
          "data-tooltip-position": "bottom",
        },
      });
      const iconSpan = btn.createSpan({
        cls: "vault-agent-hub__button-icon",
        attr: { "aria-hidden": "true" },
      });
      setIcon(iconSpan, mode.icon);
      btn.createSpan({ text: mode.label });

      component.registerDomEvent(btn, "click", () => {
        if (this.viewMode === mode.id) {
          return;
        }
        this.viewMode = mode.id;
        void this.host.setDefaultViewMode(mode.id);
        this.rerenderInteractiveSections();
        this.announce(`Switched to ${mode.label.toLowerCase()} view.`);
      });
    }
  }

  private renderActiveHarnessChip(component: Component): void {
    const container = this.harnessFilterChipEl;
    if (!container) {
      return;
    }
    container.empty();
    if (!this.activeHarnessFilter) {
      container.hidden = true;
      return;
    }

    container.hidden = false;
    const matched = this.snapshot?.fleet.find(
      (item) => item.harnessId === this.activeHarnessFilter,
    );
    const label = matched ? matched.name : this.activeHarnessFilter;

    container.createSpan({
      cls: "vault-agent-hub__status-strip-meta",
      text: `Filtered by harness: ${label}`,
    });

    const clearBtn = container.createEl("button", {
      cls: "vault-agent-hub__button vault-agent-hub__button--compact",
      text: "Show all harnesses",
      attr: {
        type: "button",
        "aria-label": "Clear harness filter",
      },
    });
    component.registerDomEvent(clearBtn, "click", () => {
      this.activeHarnessFilter = "";
      this.rerenderInteractiveSections();
      this.announce("Cleared harness filter.");
    });
  }

  private renderTabs(snapshot: BoardSnapshot, component: Component): void {
    const container = this.tabsContainerEl;
    if (!container) {
      return;
    }
    container.empty();

    const scopedTasks = this.activeHarnessFilter
      ? snapshot.tasks.filter(
          (task) => task.harness === this.activeHarnessFilter,
        )
      : snapshot.tasks;

    const tabCountMap: Record<StatusFilter, number> = {
      all: scopedTasks.length,
      in_progress: scopedTasks.filter((t) => t.status === "in_progress").length,
      todo: scopedTasks.filter((t) => t.status === "todo").length,
      review: scopedTasks.filter((t) => t.status === "review").length,
      blocked: scopedTasks.filter((t) => t.status === "blocked").length,
      done: scopedTasks.filter((t) => t.status === "done").length,
    };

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
        let nextIndex = -1;
        if (evt.key === "ArrowRight") {
          nextIndex = (index + 1) % FILTER_ORDER.length;
        } else if (evt.key === "ArrowLeft") {
          nextIndex =
            (index - 1 + FILTER_ORDER.length) % FILTER_ORDER.length;
        } else if (evt.key === "Home") {
          nextIndex = 0;
        } else if (evt.key === "End") {
          nextIndex = FILTER_ORDER.length - 1;
        }

        if (nextIndex >= 0) {
          evt.preventDefault();
          const nextFilter = FILTER_ORDER[nextIndex];
          this.selectFilter(nextFilter);
          const refreshedButtons =
            this.tabsContainerEl?.querySelectorAll<HTMLButtonElement>(
              ".vault-agent-hub__tab",
            );
          refreshedButtons?.[nextIndex]?.focus();
        }
      });
    }
  }

  private selectFilter(filter: StatusFilter): void {
    if (this.activeFilter === filter) {
      return;
    }
    this.activeFilter = filter;
    this.rerenderInteractiveSections();
    this.announce(`Filtered tasks by ${getFilterLabel(filter)}.`);
  }

  private renderTasksSection(component: Component): void {
    if (!this.snapshot || !this.taskContainerEl || !this.taskCountEl) {
      return;
    }

    const filtered = filterAndSortTasks(
      this.snapshot.tasks,
      this.activeFilter,
      this.searchQuery,
      this.activeHarnessFilter,
    );

    this.taskCountEl.setText(
      `${filtered.length} of ${this.snapshot.tasks.length}`,
    );
    this.taskContainerEl.empty();

    if (filtered.length === 0) {
      const emptyBox = this.taskContainerEl.createDiv({
        cls: "vault-agent-hub__empty-filter",
      });
      emptyBox.createEl("p", {
        cls: "vault-agent-hub__muted-note",
        text:
          this.snapshot.tasks.length === 0
            ? "No task notes found in the configured task folders."
            : "No tasks match the current filter or search query.",
      });
      if (
        this.activeFilter !== "all" ||
        this.activeHarnessFilter.length > 0 ||
        this.searchQuery.trim().length > 0
      ) {
        const resetBtn = emptyBox.createEl("button", {
          cls: "vault-agent-hub__button vault-agent-hub__button--compact",
          text: "Reset filters",
          attr: { type: "button" },
        });
        component.registerDomEvent(resetBtn, "click", () => {
          this.activeFilter = "all";
          this.activeHarnessFilter = "";
          this.searchQuery = "";
          if (this.searchInputEl) {
            this.searchInputEl.value = "";
          }
          this.rerenderInteractiveSections();
          this.announce("Reset all task filters.");
        });
      }
      return;
    }

    if (this.viewMode === "board") {
      this.renderKanbanBoard(this.taskContainerEl, filtered, component);
    } else {
      this.renderCompactList(this.taskContainerEl, filtered, component);
    }
  }

  private renderKanbanBoard(
    container: HTMLElement,
    tasks: readonly AgentTaskItem[],
    component: Component,
  ): void {
    const columnsToRender: readonly TaskStatusCategory[] =
      this.activeFilter === "all" ? KANBAN_COLUMNS : [this.activeFilter];

    const boardEl = container.createDiv({
      cls:
        columnsToRender.length === 1
          ? "vault-agent-hub__kanban is-single-column"
          : "vault-agent-hub__kanban",
    });

    for (const status of columnsToRender) {
      const columnTasks = tasks.filter((task) => task.status === status);
      const columnEl = boardEl.createEl("section", {
        cls: `vault-agent-hub__lane is-${status}`,
        attr: { "aria-label": `${getStatusLabel(status)} column` },
      });

      const laneHead = columnEl.createDiv({ cls: "vault-agent-hub__lane-head" });
      const laneTitleGroup = laneHead.createDiv({
        cls: "vault-agent-hub__lane-title-group",
      });
      laneTitleGroup.createSpan({
        cls: `vault-agent-hub__lane-dot is-${status}`,
        attr: { "aria-hidden": "true" },
      });
      laneTitleGroup.createEl("h3", {
        cls: "vault-agent-hub__lane-title",
        text: getStatusLabel(status),
      });
      laneHead.createSpan({
        cls: "vault-agent-hub__lane-count",
        text: String(columnTasks.length),
      });

      const laneBody = columnEl.createDiv({
        cls: "vault-agent-hub__lane-body",
        attr: { role: "list" },
      });

      if (columnTasks.length === 0) {
        laneBody.createEl("p", {
          cls: "vault-agent-hub__lane-empty",
          text: "No tasks",
        });
      } else {
        for (const task of columnTasks) {
          this.renderTaskCard(laneBody, task, component, false);
        }
      }
    }
  }

  private renderCompactList(
    container: HTMLElement,
    tasks: readonly AgentTaskItem[],
    component: Component,
  ): void {
    const listEl = container.createDiv({
      cls: "vault-agent-hub__compact-list",
      attr: { role: "list" },
    });
    for (const task of tasks) {
      this.renderTaskCard(listEl, task, component, true);
    }
  }

  private renderHarnessChip(
    parent: HTMLElement,
    harnessId: string,
    label: string,
  ): void {
    const harnessClass = getHarnessStyleClass(harnessId);
    const chip = parent.createSpan({
      cls: harnessClass
        ? `vault-agent-hub__agent-chip ${harnessClass}`
        : "vault-agent-hub__agent-chip",
    });
    if (harnessId) {
      const iconWrap = chip.createSpan({
        cls: "vault-agent-hub__harness-icon",
        attr: { "aria-hidden": "true" },
      });
      setIcon(iconWrap, getHarnessIconName(harnessId));
    }
    chip.createSpan({ text: label });
  }

  private renderTaskCard(
    listEl: HTMLElement,
    task: AgentTaskItem,
    component: Component,
    compact: boolean,
  ): void {
    const statusLabel = getStatusLabel(task.status);
    const priorityLabel = getPriorityLabel(task.priority);
    const harnessClass = getHarnessStyleClass(task.harness);

    const cardClasses = ["vault-agent-hub__task-card"];
    if (compact) {
      cardClasses.push("is-compact");
    }
    if (harnessClass) {
      cardClasses.push(harnessClass);
    }

    const card = listEl.createEl("article", {
      cls: cardClasses.join(" "),
      attr: { role: "listitem" },
    });

    const showStatusPill = compact || task.source === "checkbox";
    if (showStatusPill || priorityLabel || task.source === "checkbox") {
      const topRow = card.createDiv({ cls: "vault-agent-hub__task-card-top" });
      const badgeGroup = topRow.createDiv({
        cls: "vault-agent-hub__badge-group",
      });

      if (task.source === "checkbox") {
        const checkLabel = badgeGroup.createEl("label", {
          cls: "vault-agent-hub__checkbox-wrap",
          attr: {
            "aria-label": `Mark task "${task.title}" as ${task.checked ? "incomplete" : "complete"}`,
          },
        });
        const checkbox = checkLabel.createEl("input", {
          cls: "vault-agent-hub__checkbox",
          attr: { type: "checkbox" },
        });
        checkbox.checked = Boolean(task.checked);
        component.registerDomEvent(checkbox, "change", () => {
          void this.handleToggleCheckbox(task, checkbox.checked);
        });
        badgeGroup.createSpan({
          cls: "vault-agent-hub__source-pill",
          text: "Checkbox",
        });
      } else if (compact) {
        badgeGroup.createSpan({
          cls: `vault-agent-hub__status-pill is-${task.status}`,
          text: statusLabel,
        });
      }

      if (priorityLabel) {
        badgeGroup.createSpan({
          cls: `vault-agent-hub__priority-pill is-${task.priority}`,
          text: priorityLabel,
        });
      }
    }

    const titleBtn = card.createEl("button", {
      cls: "vault-agent-hub__task-title-btn",
      text: task.title,
      attr: {
        type: "button",
        "aria-label": `Open note ${task.title}`,
      },
    });
    component.registerDomEvent(titleBtn, "click", () => {
      void this.openVaultNote(task.path, task.line);
    });

    if (task.summary) {
      card.createEl("p", {
        cls: compact
          ? "vault-agent-hub__task-summary"
          : "vault-agent-hub__task-summary is-clamped",
        text: task.summary,
      });
    }

    const metaRow = card.createDiv({ cls: "vault-agent-hub__task-meta" });
    const displayOwner = task.harnessLabel || task.agent;
    if (displayOwner) {
      this.renderHarnessChip(metaRow, task.harness, displayOwner);
    }
    if (task.model) {
      metaRow.createSpan({
        cls: "vault-agent-hub__meta-pill",
        text: task.model,
      });
    }
    if (task.effort) {
      metaRow.createSpan({
        cls: "vault-agent-hub__meta-pill",
        text: getEffortLabel(task.effort),
      });
    }
    metaRow.createSpan({
      cls: "vault-agent-hub__time-label",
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

    const actionsRow = card.createDiv({
      cls: "vault-agent-hub__card-actions",
    });

    if (task.source === "frontmatter") {
      const select = actionsRow.createEl("select", {
        cls: "vault-agent-hub__status-select",
        attr: {
          "aria-label": `Change status for ${task.title}`,
        },
      });
      for (const statusOption of KANBAN_COLUMNS) {
        const optionEl = select.createEl("option", {
          text: getStatusLabel(statusOption),
          attr: { value: statusOption },
        });
        if (statusOption === task.status) {
          optionEl.selected = true;
        }
      }
      component.registerDomEvent(select, "change", () => {
        const nextStatus = select.value as TaskStatusCategory;
        void this.handleStatusChange(task, nextStatus);
      });
    }

    const dispatchBtn = actionsRow.createEl("button", {
      cls: "vault-agent-hub__button vault-agent-hub__button--compact",
      attr: {
        type: "button",
        "aria-label": `Dispatch task ${task.title}`,
        "data-tooltip-position": "bottom",
      },
    });
    const dispatchIcon = dispatchBtn.createSpan({
      cls: "vault-agent-hub__button-icon",
      attr: { "aria-hidden": "true" },
    });
    setIcon(dispatchIcon, "send");
    dispatchBtn.createSpan({ text: "Dispatch" });

    component.registerDomEvent(dispatchBtn, "click", () => {
      new DispatchTaskModal(
        this.app,
        task,
        this.host.getSettings().harnesses,
      ).open();
    });
  }

  private renderOutputsSection(
    snapshot: BoardSnapshot,
    component: Component,
  ): void {
    if (!this.outputListEl || !this.outputCountEl) {
      return;
    }

    const filteredOutputs = this.activeHarnessFilter
      ? snapshot.outputs.filter(
          (output) => output.harness === this.activeHarnessFilter,
        )
      : snapshot.outputs;

    this.outputCountEl.setText(String(filteredOutputs.length));
    this.outputListEl.empty();

    if (filteredOutputs.length === 0) {
      this.outputListEl.createEl("p", {
        cls: "vault-agent-hub__muted-note",
        text: "No recent output notes found in the configured output folders.",
      });
      return;
    }

    for (const output of filteredOutputs) {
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
    const displayOwner = output.harnessLabel || output.agent;
    if (displayOwner) {
      this.renderHarnessChip(meta, output.harness, displayOwner);
    }
    if (output.model) {
      meta.createSpan({
        cls: "vault-agent-hub__meta-pill",
        text: output.model,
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

  private async handleStatusChange(
    task: AgentTaskItem,
    nextStatus: TaskStatusCategory,
  ): Promise<void> {
    try {
      const updated = await updateTaskFrontmatterStatus(
        this.app,
        task.path,
        nextStatus,
      );
      if (updated) {
        new Notice(`Moved "${task.title}" to ${getStatusLabel(nextStatus)}.`);
      } else {
        new Notice("Could not locate task note in vault.");
      }
    } catch {
      new Notice("Unable to update task status.");
    }
    await this.refresh(false);
  }

  private async handleToggleCheckbox(
    task: AgentTaskItem,
    nextChecked: boolean,
  ): Promise<void> {
    if (task.line === undefined) {
      return;
    }
    try {
      const updated = await toggleCheckboxTaskInVault(
        this.app,
        task.path,
        task.line,
        nextChecked,
        task.checkboxText,
      );
      if (updated) {
        new Notice(
          nextChecked
            ? `Completed "${task.title}".`
            : `Reopened "${task.title}".`,
        );
      } else {
        new Notice(
          "Task line changed or could not be matched. Refreshing board.",
        );
      }
    } catch {
      new Notice("Unable to update checkbox task.");
    }
    await this.refresh(false);
  }

  private openAutoDetectModal(): void {
    const settings = this.host.getSettings();
    new AutoDetectFoldersModal(
      this.app,
      settings.taskFolders,
      async (folders) => {
        await this.host.updateTaskFolders(folders);
        await this.refresh(true);
      },
    ).open();
  }

  private openCreateTaskModal(): void {
    new CreateTaskModal(
      this.app,
      this.host.getSettings(),
      async (file, openAfter) => {
        await this.refresh(true);
        if (openAfter) {
          await this.openVaultNote(file.path);
        }
      },
    ).open();
  }

  private async openVaultNote(path: string, line?: number): Promise<void> {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) {
      const leaf = this.app.workspace.getLeaf(false);
      if (typeof line === "number") {
        await leaf.openFile(file, { eState: { line } });
      } else {
        await leaf.openFile(file);
      }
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
