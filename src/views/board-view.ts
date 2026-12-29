import {
  Component,
  ItemView,
  Notice,
  TFile,
  TFolder,
  WorkspaceLeaf,
  normalizePath,
  setIcon,
} from "obsidian";
import { AutoDetectFoldersModal } from "../modals/auto-detect-modal";
import { CreateTaskModal } from "../modals/create-task-modal";
import { DispatchTaskModal } from "../modals/dispatch-modal";
import {
  computeBoardCounts,
  computeStatusDistribution,
  filterAndSortTasks,
  formatRelativeTime,
  getAgentStateLabel,
  getPriorityLabel,
  getStatusLabel,
} from "../services/frontmatter-parser";
import { getEffortLabel } from "../services/harness-registry";
import {
  DEFAULT_DONE_COLUMN_LIMIT,
  DEFAULT_KANBAN_COLUMN_LIMIT,
  KANBAN_COLUMN_PAGE_STEP,
  computeBalancedColumns,
  getNextTaskStatus,
  isAgentTask,
  paginateItems,
  partitionConfiguredFolders,
  partitionKanbanColumns,
  removeFolderFromList,
  removeFoldersFromList,
} from "../services/task-filter";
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
  TaskScopeMode,
  TaskStatusCategory,
  VaultAgentHubSettings,
} from "../types";

export const VIEW_TYPE_AGENT_HUB = "vault-agent-hub-board";

export interface AgentHubViewHost {
  getSettings(): VaultAgentHubSettings;
  updateTaskFolders(folders: string[]): Promise<void>;
  updateDetectedFolders(
    taskFolders: string[],
    outputFolders: string[],
  ): Promise<void>;
  setDefaultViewMode(mode: BoardViewMode): Promise<void>;
  setTaskScopeMode(mode: TaskScopeMode): Promise<void>;
  setRuntimeCollapsed(collapsed: boolean): Promise<void>;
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

const DEFAULT_LIST_LIMIT = 30;
const LIST_PAGE_STEP = 30;
const MAX_COLLAPSED_FOLDER_CHIPS = 5;
/** Max runtime card columns per container breakpoint (index = tier 1..6). */
const RUNTIME_COLUMN_TIERS: readonly number[] = [1, 2, 3, 4, 5, 6];
const RUNTIME_MIN_COLUMNS = 3;

const PRIORITY_BAR_LEVEL: Record<string, number> = {
  high: 3,
  medium: 2,
  low: 1,
};

const BUILTIN_HARNESS_ICONS: Record<string, string> = {
  orca: "orbit",
  codex: "square-terminal",
  antigravity: "sparkles",
  cursor: "code-2",
  "claude-code": "bot",
  grok: "zap",
  opencode: "braces",
  dsh: "cpu",
  openclaw: "wrench",
};

const STATUS_ICONS: Record<TaskStatusCategory, string> = {
  todo: "circle-dashed",
  in_progress: "loader",
  review: "eye",
  blocked: "alert-octagon",
  done: "check-circle-2",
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

function getStatusIconName(status: TaskStatusCategory): string {
  return STATUS_ICONS[status];
}

function getHarnessStyleClass(harnessId: string): string {
  if (!harnessId) {
    return "";
  }
  return KNOWN_HARNESS_STYLE_IDS.has(harnessId)
    ? `is-harness-${harnessId}`
    : "is-harness-custom";
}

function createDefaultColumnLimits(): Record<TaskStatusCategory, number> {
  return {
    todo: DEFAULT_KANBAN_COLUMN_LIMIT,
    in_progress: DEFAULT_KANBAN_COLUMN_LIMIT,
    review: DEFAULT_KANBAN_COLUMN_LIMIT,
    blocked: DEFAULT_KANBAN_COLUMN_LIMIT,
    done: DEFAULT_DONE_COLUMN_LIMIT,
  };
}

function getShortFolderLabel(folder: string): string {
  const segments = folder.split("/").filter((s) => s.length > 0);
  if (segments.length <= 2) {
    return folder;
  }
  return `…/${segments.slice(-2).join("/")}`;
}

export class AgentHubView extends ItemView {
  private readonly host: AgentHubViewHost;
  private activeFilter: StatusFilter = "all";
  private activeHarnessFilter = "";
  private viewMode: BoardViewMode = "board";
  private taskScopeMode: TaskScopeMode = "all";
  private searchQuery = "";
  private fleetExpanded = false;
  private runtimeCollapsed = false;
  private folderChipsExpanded = false;
  private hideEmptyColumns = true;
  private columnLimits: Record<TaskStatusCategory, number> =
    createDefaultColumnLimits();
  private listVisibleLimit = DEFAULT_LIST_LIMIT;

  private snapshot: BoardSnapshot | null = null;
  private debounceTimer: number | null = null;
  private renderComponent: Component | null = null;
  private runtimeComponent: Component | null = null;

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
  private telemetryEl: HTMLElement | null = null;
  private laneBarContainerEl: HTMLElement | null = null;
  private mainGridEl: HTMLElement | null = null;
  private tabsContainerEl: HTMLElement | null = null;
  private scopeSwitchContainerEl: HTMLElement | null = null;
  private viewSwitchContainerEl: HTMLElement | null = null;
  private folderChipsContainerEl: HTMLElement | null = null;
  private harnessFilterChipEl: HTMLElement | null = null;
  private taskCountEl: HTMLElement | null = null;
  private taskContainerEl: HTMLElement | null = null;
  private outputCountEl: HTMLElement | null = null;
  private outputListEl: HTMLElement | null = null;
  private searchInputEl: HTMLInputElement | null = null;

  constructor(leaf: WorkspaceLeaf, host: AgentHubViewHost) {
    super(leaf);
    this.host = host;
    const settings = host.getSettings();
    this.viewMode = settings.defaultViewMode;
    this.taskScopeMode = settings.taskScopeMode;
    this.runtimeCollapsed = settings.runtimeCollapsed;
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
    const settings = this.host.getSettings();
    this.viewMode = settings.defaultViewMode;
    this.taskScopeMode = settings.taskScopeMode;
    this.runtimeCollapsed = settings.runtimeCollapsed;
    this.resetPagination();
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
    if (this.runtimeComponent) {
      this.removeChild(this.runtimeComponent);
      this.runtimeComponent = null;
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
        this.taskScopeMode = settings.taskScopeMode;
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

  private resetPagination(): void {
    this.columnLimits = createDefaultColumnLimits();
    this.listVisibleLimit = DEFAULT_LIST_LIMIT;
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
    const brandBadge = headingGroup.createDiv({
      cls: "vault-agent-hub__brand-badge",
      attr: { "aria-hidden": "true" },
    });
    setIcon(brandBadge, "orbit");

    const brandCopy = headingGroup.createDiv({
      cls: "vault-agent-hub__brand-copy",
    });
    const titleRow = brandCopy.createDiv({
      cls: "vault-agent-hub__title-row",
    });
    titleRow.createEl("h1", {
      cls: "vault-agent-hub__title",
      text: "Agent hub",
    });
    titleRow.createSpan({
      cls: "vault-agent-hub__eyebrow",
      text: "Multi-harness",
    });
    brandCopy.createEl("p", {
      cls: "vault-agent-hub__subtitle",
      text: "Local-first board for AI tasks, live runs, and recent outputs",
    });

    const headerActions = header.createDiv({
      cls: "vault-agent-hub__header-actions",
    });

    const refreshBtn = headerActions.createEl("button", {
      cls: "vault-agent-hub__button is-ghost is-icon-only",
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
    this.registerDomEvent(refreshBtn, "click", () => {
      void this.refresh(true);
    });

    const detectBtn = headerActions.createEl("button", {
      cls: "vault-agent-hub__button",
      attr: {
        type: "button",
        "aria-label": "Auto-detect task and output folders",
        "data-tooltip-position": "bottom",
      },
    });
    const detectIcon = detectBtn.createSpan({
      cls: "vault-agent-hub__button-icon",
      attr: { "aria-hidden": "true" },
    });
    setIcon(detectIcon, "folder-search");
    detectBtn.createSpan({ text: "Auto-detect" });
    this.registerDomEvent(detectBtn, "click", () => {
      this.openAutoDetectModal();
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

    // Unified telemetry strip: KPI totals + distribution + collapsible runtime.
    const telemetry = root.createEl("section", {
      cls: "vault-agent-hub__telemetry",
      attr: { "aria-label": "Board telemetry" },
    });
    this.telemetryEl = telemetry;
    this.kpiContainerEl = telemetry.createDiv({
      cls: "vault-agent-hub__telemetry-metrics",
    });
    this.statusStripContainerEl = telemetry.createDiv({
      cls: "vault-agent-hub__telemetry-runtime",
    });
    this.emptyContainerEl = root.createDiv();

    const mainGrid = root.createDiv({ cls: "vault-agent-hub__main-grid" });
    this.mainGridEl = mainGrid;

    const tasksPanel = mainGrid.createEl("section", {
      cls: "vault-agent-hub__panel vault-agent-hub__tasks-panel",
      attr: { "aria-label": "Agent tasks" },
    });

    // Compact filter bar: title, status tabs, search, scope and view switches.
    const filterBar = tasksPanel.createDiv({
      cls: "vault-agent-hub__filterbar",
    });
    const filterMain = filterBar.createDiv({
      cls: "vault-agent-hub__filterbar-main",
    });
    const tasksTitleGroup = filterMain.createDiv({
      cls: "vault-agent-hub__panel-title-group",
    });
    tasksTitleGroup.createEl("h2", {
      cls: "vault-agent-hub__panel-title",
      text: "Tasks",
    });
    this.taskCountEl = tasksTitleGroup.createSpan({
      cls: "vault-agent-hub__panel-count",
    });

    this.tabsContainerEl = filterMain.createDiv({
      cls: "vault-agent-hub__tabs",
      attr: {
        role: "tablist",
        "aria-label": "Filter tasks by status",
      },
    });

    const filterControls = filterMain.createDiv({
      cls: "vault-agent-hub__panel-controls",
    });

    const searchRow = filterControls.createDiv({
      cls: "vault-agent-hub__search-row",
    });
    const searchIcon = searchRow.createSpan({
      cls: "vault-agent-hub__search-icon",
      attr: { "aria-hidden": "true" },
    });
    setIcon(searchIcon, "search");
    const searchInput = searchRow.createEl("input", {
      cls: "vault-agent-hub__search-input",
      attr: {
        type: "search",
        placeholder: "Search title, harness, model, or tag...",
        "aria-label": "Search tasks",
      },
    });
    this.searchInputEl = searchInput;

    const clearBtn = searchRow.createEl("button", {
      cls: "vault-agent-hub__search-clear",
      attr: {
        type: "button",
        "aria-label": "Clear search query",
        "data-tooltip-position": "bottom",
      },
    });
    setIcon(clearBtn, "x");
    clearBtn.hidden = true;

    this.registerDomEvent(searchInput, "input", () => {
      this.searchQuery = searchInput.value;
      clearBtn.hidden = this.searchQuery.trim().length === 0;
      this.resetPagination();
      this.rerenderInteractiveSections();
    });

    this.registerDomEvent(searchInput, "keydown", (evt: KeyboardEvent) => {
      if (evt.key === "Escape" && this.searchQuery.length > 0) {
        evt.preventDefault();
        this.searchQuery = "";
        searchInput.value = "";
        clearBtn.hidden = true;
        this.resetPagination();
        this.rerenderInteractiveSections();
      }
    });

    this.registerDomEvent(clearBtn, "click", () => {
      this.searchQuery = "";
      searchInput.value = "";
      clearBtn.hidden = true;
      this.resetPagination();
      this.rerenderInteractiveSections();
      searchInput.focus();
    });

    this.scopeSwitchContainerEl = filterControls.createDiv({
      cls: "vault-agent-hub__segmented",
      attr: {
        role: "group",
        "aria-label": "Task scope",
      },
    });
    this.viewSwitchContainerEl = filterControls.createDiv({
      cls: "vault-agent-hub__segmented",
      attr: {
        role: "group",
        "aria-label": "View mode",
      },
    });

    // Chip rail: harness filters, folder scope, and hidden empty lanes on one line.
    const chipRail = filterBar.createDiv({
      cls: "vault-agent-hub__chip-rail",
    });
    this.fleetContainerEl = chipRail.createDiv({
      cls: "vault-agent-hub__rail-group is-fleet",
    });
    this.harnessFilterChipEl = chipRail.createDiv({
      cls: "vault-agent-hub__rail-group vault-agent-hub__active-filter-row",
    });
    this.folderChipsContainerEl = chipRail.createDiv({
      cls: "vault-agent-hub__rail-group vault-agent-hub__folder-bar",
    });
    this.laneBarContainerEl = chipRail.createDiv({
      cls: "vault-agent-hub__rail-group vault-agent-hub__kanban-bar",
    });

    this.taskContainerEl = tasksPanel.createDiv({
      cls: "vault-agent-hub__task-container",
    });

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
    const outputsIcon = outputsTitleGroup.createSpan({
      cls: "vault-agent-hub__section-icon",
      attr: { "aria-hidden": "true" },
    });
    setIcon(outputsIcon, "file-stack");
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

  private getScopeFilteredTasks(snapshot: BoardSnapshot): AgentTaskItem[] {
    if (this.taskScopeMode !== "agent-first") {
      return snapshot.tasks;
    }
    return snapshot.tasks.filter((task) => isAgentTask(task));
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
    this.renderScopeSwitch(component);
    this.renderViewSwitch(component);
    this.renderTabs(this.snapshot, component);
    this.renderActiveHarnessChip(component);
    this.renderActiveFolderChips(component);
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
    this.renderExternalStatus(this.snapshot.externalStatus);
    this.renderKpis(this.snapshot);
    this.renderEmptyState(this.snapshot, component);
    this.renderScopeSwitch(component);
    this.renderViewSwitch(component);
    this.renderTabs(this.snapshot, component);
    this.renderActiveHarnessChip(component);
    this.renderActiveFolderChips(component);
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
      container.hidden = true;
      return;
    }
    container.hidden = false;

    const activeFleet = fleet.filter(
      (item) =>
        item.runState !== "none" ||
        item.activeTaskCount > 0 ||
        item.recentOutputCount > 0 ||
        item.harnessId === this.activeHarnessFilter,
    );
    const inactiveCount = fleet.length - activeFleet.length;

    container.createSpan({
      cls: "vault-agent-hub__rail-label",
      text: "Harness",
    });

    const list = container.createDiv({
      cls: "vault-agent-hub__fleet-list",
      attr: { role: "group", "aria-label": "Harness fleet" },
    });

    const visibleFleet = this.fleetExpanded ? fleet : activeFleet;
    if (visibleFleet.length === 0) {
      list.createSpan({
        cls: "vault-agent-hub__rail-empty",
        text: "No active harnesses",
      });
    }

    for (const item of visibleFleet) {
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

      const stateText =
        item.runState !== "none"
          ? `, ${getAgentStateLabel(item.runState).toLowerCase()}`
          : "";
      const pill = list.createEl("button", {
        cls: classes.join(" "),
        attr: {
          type: "button",
          "aria-pressed": isSelected ? "true" : "false",
          "aria-label": `Filter by ${item.name}${stateText}: ${item.activeTaskCount} active tasks, ${item.recentOutputCount} recent outputs`,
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

      pill.createSpan({
        cls: "vault-agent-hub__fleet-counts",
        text: String(item.activeTaskCount),
        attr: { "aria-hidden": "true" },
      });

      if (item.runState !== "none") {
        pill.createSpan({
          cls:
            item.runState === "running"
              ? "vault-agent-hub__agent-dot is-pulse"
              : "vault-agent-hub__agent-dot",
          attr: { "aria-hidden": "true" },
        });
      }

      component.registerDomEvent(pill, "click", () => {
        this.activeHarnessFilter =
          this.activeHarnessFilter === item.harnessId ? "" : item.harnessId;
        this.resetPagination();
        this.rerenderInteractiveSections();
        this.announce(
          this.activeHarnessFilter
            ? `Filtered tasks by harness ${item.name}.`
            : "Cleared harness filter.",
        );
      });
    }

    if (inactiveCount > 0) {
      const toggleBtn = list.createEl("button", {
        cls: "vault-agent-hub__rail-toggle vault-agent-hub__fleet-toggle",
        text: this.fleetExpanded ? "Less" : `+${inactiveCount}`,
        attr: {
          type: "button",
          "aria-expanded": this.fleetExpanded ? "true" : "false",
          "aria-label": this.fleetExpanded
            ? "Hide inactive harnesses"
            : `Show all ${fleet.length} harnesses`,
          "data-tooltip-position": "bottom",
        },
      });
      component.registerDomEvent(toggleBtn, "click", () => {
        this.fleetExpanded = !this.fleetExpanded;
        this.rerenderInteractiveSections();
      });
    }
  }

  private getHarnessDisplayLabel(harnessId: string): string {
    if (!harnessId) {
      return "";
    }
    const matched = this.snapshot?.fleet.find(
      (item) => item.harnessId === harnessId,
    );
    return matched ? matched.name : harnessId;
  }

  private renderExternalStatus(status: ExternalAgentStatusSnapshot): void {
    const container = this.statusStripContainerEl;
    if (!container) {
      return;
    }
    container.empty();
    if (this.runtimeComponent) {
      this.removeChild(this.runtimeComponent);
    }
    const runtimeComponent = new Component();
    this.addChild(runtimeComponent);
    this.runtimeComponent = runtimeComponent;
    if (!status.exists || (!status.parseError && status.agents.length === 0)) {
      container.hidden = true;
      this.syncTelemetryClasses();
      return;
    }
    container.hidden = false;

    const collapsed = this.runtimeCollapsed && !status.parseError;
    const stripClasses = ["vault-agent-hub__runtime"];
    if (status.parseError) {
      stripClasses.push("is-error");
    }
    if (collapsed) {
      stripClasses.push("is-collapsed");
    }

    const strip = container.createEl("section", {
      cls: stripClasses.join(" "),
      attr: { "aria-label": "Live runtime" },
    });

    const head = strip.createDiv({ cls: "vault-agent-hub__runtime-head" });
    const titleGroup = head.createDiv({
      cls: "vault-agent-hub__panel-title-group",
    });
    const titleIcon = titleGroup.createSpan({
      cls: "vault-agent-hub__section-icon",
      attr: { "aria-hidden": "true" },
    });
    setIcon(titleIcon, "activity");
    titleGroup.createEl("h2", {
      cls: "vault-agent-hub__status-strip-title",
      text: "Live runtime",
    });

    const visibleAgents = this.activeHarnessFilter
      ? status.agents.filter(
          (agent) => agent.harness === this.activeHarnessFilter,
        )
      : status.agents;

    const runningCount = visibleAgents.filter(
      (agent) => agent.state === "running",
    ).length;

    if (!status.parseError) {
      const countText = this.activeHarnessFilter
        ? `${visibleAgents.length} of ${status.agents.length}`
        : runningCount > 0
          ? `${runningCount} running · ${visibleAgents.length} total`
          : `${visibleAgents.length} active`;
      titleGroup.createSpan({
        cls: "vault-agent-hub__status-strip-meta",
        text: countText,
      });
    }

    if (collapsed && visibleAgents.length > 0) {
      const summary = head.createDiv({
        cls: "vault-agent-hub__runtime-summary",
      });
      const stateOrder = ["running", "blocked", "error", "idle", "unknown"] as const;
      for (const state of stateOrder) {
        const stateCount = visibleAgents.filter(
          (agent) => agent.state === state,
        ).length;
        if (stateCount === 0) {
          continue;
        }
        const item = summary.createSpan({
          cls: `vault-agent-hub__runtime-summary-item is-${state}`,
        });
        item.createSpan({
          cls: `vault-agent-hub__runtime-dot is-${state}`,
          attr: { "aria-hidden": "true" },
        });
        item.createSpan({
          text: `${stateCount} ${getAgentStateLabel(state).toLowerCase()}`,
        });
      }
    }

    const headRight = head.createDiv({
      cls: "vault-agent-hub__runtime-head-right",
    });
    let freshnessText = "Synced";
    if (status.updatedAt) {
      const parsed = Date.parse(status.updatedAt);
      if (Number.isFinite(parsed)) {
        freshnessText = `Synced ${formatRelativeTime(parsed)}`;
      }
    }
    headRight.createSpan({
      cls: "vault-agent-hub__freshness-pill",
      text: freshnessText,
      attr: {
        title: `${status.sourcePath} (Schema v${status.schemaVersion})`,
      },
    });

    if (!status.parseError) {
      const collapseBtn = headRight.createEl("button", {
        cls: "vault-agent-hub__runtime-toggle",
        attr: {
          type: "button",
          "aria-expanded": collapsed ? "false" : "true",
          "aria-label": collapsed
            ? "Expand live runtime cards"
            : "Collapse live runtime cards",
          "data-tooltip-position": "bottom",
        },
      });
      const collapseIcon = collapseBtn.createSpan({
        cls: "vault-agent-hub__button-icon",
        attr: { "aria-hidden": "true" },
      });
      setIcon(collapseIcon, collapsed ? "chevron-down" : "chevron-up");
      collapseBtn.createSpan({ text: collapsed ? "Expand" : "Collapse" });
      runtimeComponent.registerDomEvent(collapseBtn, "click", () => {
        this.runtimeCollapsed = !this.runtimeCollapsed;
        void this.host.setRuntimeCollapsed(this.runtimeCollapsed);
        if (this.snapshot) {
          this.renderExternalStatus(this.snapshot.externalStatus);
        }
        this.announce(
          this.runtimeCollapsed
            ? "Collapsed live runtime cards."
            : "Expanded live runtime cards.",
        );
        const nextToggle = this.statusStripContainerEl?.querySelector(
          ".vault-agent-hub__runtime-toggle",
        );
        if (nextToggle instanceof HTMLElement) {
          nextToggle.focus();
        }
      });
    }

    this.syncTelemetryClasses();

    if (status.parseError) {
      strip.createEl("p", {
        cls: "vault-agent-hub__muted-note",
        text: status.parseError,
      });
      return;
    }

    if (collapsed) {
      return;
    }

    if (visibleAgents.length === 0) {
      const harnessName = this.getHarnessDisplayLabel(this.activeHarnessFilter);
      strip.createEl("p", {
        cls: "vault-agent-hub__muted-note",
        text: `No live runtime entries for ${harnessName}.`,
      });
      return;
    }

    const grid = strip.createDiv({
      cls: "vault-agent-hub__runtime-grid",
      attr: { role: "list" },
    });
    const columnProps: Record<string, string> = {};
    for (const tier of RUNTIME_COLUMN_TIERS) {
      columnProps[`--vah-rt-cols-${tier}`] = String(
        computeBalancedColumns(
          visibleAgents.length,
          tier,
          Math.min(tier, RUNTIME_MIN_COLUMNS),
        ),
      );
    }
    grid.setCssProps(columnProps);

    for (const agent of visibleAgents) {
      const harnessClass = getHarnessStyleClass(agent.harness);
      const cardClasses = [
        "vault-agent-hub__runtime-card",
        `is-${agent.state}`,
      ];
      if (harnessClass) {
        cardClasses.push(harnessClass);
      }

      const card = grid.createEl("article", {
        cls: cardClasses.join(" "),
        attr: { role: "listitem" },
      });

      const topRow = card.createDiv({
        cls: "vault-agent-hub__runtime-card-top",
      });
      const identity = topRow.createDiv({
        cls: "vault-agent-hub__runtime-identity",
      });
      identity.createSpan({
        cls:
          agent.state === "running"
            ? `vault-agent-hub__runtime-dot is-${agent.state} is-pulse`
            : `vault-agent-hub__runtime-dot is-${agent.state}`,
        attr: { "aria-hidden": "true" },
      });
      identity.createSpan({
        cls: "vault-agent-hub__runtime-name",
        text: agent.name,
        attr: { title: agent.name },
      });

      const statePill = topRow.createSpan({
        cls: `vault-agent-hub__runtime-state is-${agent.state}`,
      });
      statePill.createSpan({ text: getAgentStateLabel(agent.state) });

      card.createEl("p", {
        cls: agent.task
          ? "vault-agent-hub__runtime-task"
          : "vault-agent-hub__runtime-task is-empty",
        text: agent.task || "No task reported",
        attr: { title: agent.task || "" },
      });

      const footer = card.createDiv({
        cls: "vault-agent-hub__runtime-card-footer",
      });
      const metaLeft = footer.createDiv({
        cls: "vault-agent-hub__runtime-meta-left",
      });
      if (agent.harness) {
        this.renderHarnessChip(
          metaLeft,
          agent.harness,
          this.getHarnessDisplayLabel(agent.harness),
        );
      }
      if (agent.model) {
        metaLeft.createSpan({
          cls: "vault-agent-hub__meta-pill is-model",
          text: agent.model,
          attr: { title: agent.model },
        });
      }
      if (agent.effort) {
        metaLeft.createSpan({
          cls: "vault-agent-hub__meta-pill is-effort",
          text: `${getEffortLabel(agent.effort)} effort`,
        });
      }

      const metaRight = footer.createDiv({
        cls: "vault-agent-hub__runtime-meta-right",
      });
      if (agent.sessionUrl) {
        const link = metaRight.createEl("a", {
          cls: "vault-agent-hub__session-link",
          attr: {
            href: agent.sessionUrl,
            rel: "noopener noreferrer",
            target: "_blank",
            "aria-label": `Open session for ${agent.name}`,
            "data-tooltip-position": "bottom",
          },
        });
        setIcon(link, "external-link");
      }
      if (agent.updatedMs !== null) {
        metaRight.createSpan({
          cls: "vault-agent-hub__time-label",
          text: formatRelativeTime(agent.updatedMs),
        });
      }
    }
  }

  private syncTelemetryClasses(): void {
    if (!this.telemetryEl || !this.statusStripContainerEl) {
      return;
    }
    this.telemetryEl.toggleClass(
      "has-runtime",
      !this.statusStripContainerEl.hidden,
    );
  }

  private renderKpis(snapshot: BoardSnapshot): void {
    const container = this.kpiContainerEl;
    if (!container) {
      return;
    }
    container.empty();

    const settings = this.host.getSettings();
    const scopeTasks = this.getScopeFilteredTasks(snapshot);
    const activeTasks = this.activeHarnessFilter
      ? scopeTasks.filter((task) => task.harness === this.activeHarnessFilter)
      : scopeTasks;
    const activeOutputs = this.activeHarnessFilter
      ? snapshot.outputs.filter(
          (output) => output.harness === this.activeHarnessFilter,
        )
      : snapshot.outputs;

    const counts =
      this.taskScopeMode === "agent-first" || this.activeHarnessFilter.length > 0
        ? computeBoardCounts(
            activeTasks,
            activeOutputs,
            snapshot.scannedAtMs,
            settings.recentWindowDays,
          )
        : snapshot.counts;

    const metricsSection = container.createEl("section", {
      cls: "vault-agent-hub__metrics",
      attr: { "aria-label": "Board metrics" },
    });

    const kpiGrid = metricsSection.createDiv({
      cls: "vault-agent-hub__kpis",
    });

    const items: Array<{
      label: string;
      value: number;
      sub: string;
      icon: string;
      extraClass: string;
    }> = [
      {
        label: this.taskScopeMode === "agent-first" ? "Agent tasks" : "Total tasks",
        value: counts.total,
        sub:
          this.activeHarnessFilter.length > 0
            ? this.getHarnessDisplayLabel(this.activeHarnessFilter)
            : this.taskScopeMode === "agent-first"
              ? `of ${snapshot.counts.total} in folders`
              : "non-noise",
        icon: this.taskScopeMode === "agent-first" ? "bot" : "layers",
        extraClass: "is-total",
      },
      {
        label: "In progress",
        value: counts.inProgress,
        sub: counts.blocked > 0 ? `${counts.blocked} blocked` : "active now",
        icon: "play-circle",
        extraClass: "is-active",
      },
      {
        label: "Todo & review",
        value: counts.todoAndReview,
        sub: `${counts.todo} todo · ${counts.review} review`,
        icon: "clock",
        extraClass: "is-pending",
      },
      {
        label: "Done",
        value: counts.done,
        sub: "completed",
        icon: "check-circle-2",
        extraClass: "is-done",
      },
      {
        label: `Outputs · ${settings.recentWindowDays}d`,
        value:
          this.activeHarnessFilter.length > 0
            ? counts.recentOutputs
            : snapshot.counts.recentOutputs,
        sub: `${activeOutputs.length} shown`,
        icon: "file-text",
        extraClass: "is-outputs",
      },
    ];

    for (const item of items) {
      const card = kpiGrid.createDiv({
        cls: `vault-agent-hub__kpi-card ${item.extraClass}`,
      });
      const cardHead = card.createDiv({ cls: "vault-agent-hub__kpi-head" });
      const iconBadge = cardHead.createSpan({
        cls: "vault-agent-hub__kpi-icon",
        attr: { "aria-hidden": "true" },
      });
      setIcon(iconBadge, item.icon);
      cardHead.createSpan({
        cls: "vault-agent-hub__kpi-label",
        text: item.label,
      });
      const valueRow = card.createDiv({ cls: "vault-agent-hub__kpi-value-row" });
      valueRow.createEl("strong", {
        cls: "vault-agent-hub__kpi-value",
        text: String(item.value),
      });
      valueRow.createSpan({ cls: "vault-agent-hub__kpi-sub", text: item.sub });
    }

    const distribution = computeStatusDistribution(counts);
    if (distribution.total > 0) {
      const distWrap = metricsSection.createDiv({
        cls: "vault-agent-hub__distribution",
        attr: {
          role: "img",
          "aria-label": `Task status distribution: ${distribution.segments
            .map((seg) => `${seg.label} ${seg.count}`)
            .join(", ")}`,
        },
      });

      const track = distWrap.createDiv({
        cls: "vault-agent-hub__dist-track",
      });
      for (const segment of distribution.segments) {
        const segEl = track.createDiv({
          cls: `vault-agent-hub__dist-segment is-${segment.status}`,
          attr: {
            title: `${segment.label}: ${segment.count} (${segment.percent}%)`,
          },
        });
        segEl.setCssProps({
          "--vah-seg-weight": String(segment.count),
        });
      }

      const legend = distWrap.createDiv({
        cls: "vault-agent-hub__dist-legend",
      });
      for (const segment of distribution.segments) {
        const itemEl = legend.createSpan({
          cls: "vault-agent-hub__dist-legend-item",
        });
        itemEl.createSpan({
          cls: `vault-agent-hub__lane-dot is-${segment.status}`,
          attr: { "aria-hidden": "true" },
        });
        itemEl.createSpan({ text: segment.label });
        itemEl.createSpan({
          cls: "vault-agent-hub__dist-legend-count",
          text: String(segment.count),
        });
      }

      legend.createSpan({
        cls: "vault-agent-hub__dist-pct",
        text: `${distribution.donePercent}% done`,
      });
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
        : "Your configured folders do not contain matching task notes yet",
    });

    card.createEl("p", {
      cls: "vault-agent-hub__empty-desc",
      text: "Auto-detect folders in your vault that contain agent metadata or status notes, or generate a sample workspace to explore the board.",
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

  private renderScopeSwitch(component: Component): void {
    const container = this.scopeSwitchContainerEl;
    if (!container) {
      return;
    }
    container.empty();

    const options: Array<{ id: TaskScopeMode; label: string; icon: string }> = [
      { id: "agent-first", label: "Agent / AI only", icon: "bot" },
      { id: "all", label: "All tasks", icon: "layers" },
    ];

    for (const option of options) {
      const isActive = this.taskScopeMode === option.id;
      const btn = container.createEl("button", {
        cls: isActive
          ? "vault-agent-hub__seg-btn is-active"
          : "vault-agent-hub__seg-btn",
        attr: {
          type: "button",
          "aria-pressed": isActive ? "true" : "false",
          "aria-label": `Show ${option.label.toLowerCase()}`,
          "data-tooltip-position": "bottom",
        },
      });
      const iconSpan = btn.createSpan({
        cls: "vault-agent-hub__button-icon",
        attr: { "aria-hidden": "true" },
      });
      setIcon(iconSpan, option.icon);
      btn.createSpan({ text: option.label });

      component.registerDomEvent(btn, "click", () => {
        if (this.taskScopeMode === option.id) {
          return;
        }
        this.taskScopeMode = option.id;
        this.resetPagination();
        void this.host.setTaskScopeMode(option.id);
        this.rerenderInteractiveSections();
        this.announce(`Task scope switched to ${option.label.toLowerCase()}.`);
      });
    }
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
          ? "vault-agent-hub__seg-btn is-active"
          : "vault-agent-hub__seg-btn",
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

    const clearBtn = container.createEl("button", {
      cls: "vault-agent-hub__rail-clear",
      attr: {
        type: "button",
        "aria-label": `Clear harness filter (${label})`,
        "data-tooltip-position": "bottom",
      },
    });
    clearBtn.createSpan({ text: `Only ${label}` });
    const clearIcon = clearBtn.createSpan({
      cls: "vault-agent-hub__micro-icon",
      attr: { "aria-hidden": "true" },
    });
    setIcon(clearIcon, "x");
    component.registerDomEvent(clearBtn, "click", () => {
      this.activeHarnessFilter = "";
      this.resetPagination();
      this.rerenderInteractiveSections();
      this.announce("Cleared harness filter.");
    });
  }

  private renderActiveFolderChips(component: Component): void {
    const container = this.folderChipsContainerEl;
    if (!container) {
      return;
    }
    container.empty();

    const settings = this.host.getSettings();
    const folders = settings.taskFolders;
    if (folders.length === 0) {
      container.hidden = true;
      return;
    }

    container.hidden = false;
    container.createSpan({
      cls: "vault-agent-hub__rail-label vault-agent-hub__folder-bar-label",
      text: "Folders",
    });

    const partitioned = partitionConfiguredFolders(
      folders,
      (folder) =>
        this.app.vault.getAbstractFileByPath(normalizePath(folder)) instanceof
        TFolder,
      settings.ignoreDailyAndArchiveNotes,
      settings.excludedFolderPatterns,
    );

    const { activeFolders, inactiveFolders } = partitioned;
    const shouldTruncate =
      !this.folderChipsExpanded &&
      activeFolders.length > MAX_COLLAPSED_FOLDER_CHIPS;
    const visibleActive = shouldTruncate
      ? activeFolders.slice(0, MAX_COLLAPSED_FOLDER_CHIPS)
      : activeFolders;

    for (const folder of visibleActive) {
      const chip = container.createDiv({
        cls: "vault-agent-hub__folder-chip",
        attr: { title: folder },
      });
      const folderIcon = chip.createSpan({
        cls: "vault-agent-hub__folder-chip-icon",
        attr: { "aria-hidden": "true" },
      });
      setIcon(folderIcon, "folder");

      chip.createSpan({
        cls: "vault-agent-hub__folder-chip-text",
        text: getShortFolderLabel(folder),
      });

      const removeBtn = chip.createEl("button", {
        cls: "vault-agent-hub__folder-chip-remove",
        attr: {
          type: "button",
          "aria-label": `Remove folder ${folder}`,
          "data-tooltip-position": "bottom",
        },
      });
      setIcon(removeBtn, "x");
      component.registerDomEvent(removeBtn, "click", () => {
        void this.handleRemoveFolderChip(folder);
      });
    }

    if (activeFolders.length > MAX_COLLAPSED_FOLDER_CHIPS) {
      const hiddenCount = activeFolders.length - MAX_COLLAPSED_FOLDER_CHIPS;
      const expandBtn = container.createEl("button", {
        cls: "vault-agent-hub__folder-chip-toggle",
        text: this.folderChipsExpanded ? "Show fewer" : `+${hiddenCount} more`,
        attr: { type: "button" },
      });
      component.registerDomEvent(expandBtn, "click", () => {
        this.folderChipsExpanded = !this.folderChipsExpanded;
        this.rerenderInteractiveSections();
      });
    }

    if (inactiveFolders.length > 0) {
      const hasFiltered = inactiveFolders.some(
        (entry) => entry.reason === "filtered",
      );
      const pillLabel = hasFiltered
        ? `${inactiveFolders.length} filtered · Clean`
        : `${inactiveFolders.length} missing · Clean`;
      const tooltipLines = inactiveFolders.map(
        (entry) => `• ${entry.folder} (${entry.reason})`,
      );
      const tooltip = `Click to remove ${inactiveFolders.length} filtered or missing ${inactiveFolders.length === 1 ? "folder" : "folders"}:\n${tooltipLines.join("\n")}`;

      const cleanBtn = container.createEl("button", {
        cls: "vault-agent-hub__folder-clean-btn",
        attr: {
          type: "button",
          title: tooltip,
          "aria-label": `Clean ${inactiveFolders.length} filtered or missing folders`,
          "data-tooltip-position": "bottom",
        },
      });
      const cleanIcon = cleanBtn.createSpan({
        cls: "vault-agent-hub__folder-chip-icon",
        attr: { "aria-hidden": "true" },
      });
      setIcon(cleanIcon, "eye-off");
      cleanBtn.createSpan({ text: pillLabel });

      component.registerDomEvent(cleanBtn, "click", () => {
        void this.handleCleanInactiveFolders(
          inactiveFolders.map((entry) => entry.folder),
        );
      });
    }
  }

  private renderTabs(snapshot: BoardSnapshot, component: Component): void {
    const container = this.tabsContainerEl;
    if (!container) {
      return;
    }
    container.empty();

    const scopeTasks = this.getScopeFilteredTasks(snapshot);
    const scopedTasks = this.activeHarnessFilter
      ? scopeTasks.filter((task) => task.harness === this.activeHarnessFilter)
      : scopeTasks;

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
    this.resetPagination();
    this.rerenderInteractiveSections();
    this.announce(`Filtered tasks by ${getFilterLabel(filter)}.`);
  }

  private renderTasksSection(component: Component): void {
    if (!this.snapshot || !this.taskContainerEl || !this.taskCountEl) {
      return;
    }

    const settings = this.host.getSettings();
    const filtered = filterAndSortTasks(
      this.snapshot.tasks,
      this.activeFilter,
      this.searchQuery,
      this.activeHarnessFilter,
      this.taskScopeMode,
      settings.excludedTags,
    );

    this.taskCountEl.setText(
      `${filtered.length} of ${this.snapshot.tasks.length}`,
    );
    this.taskContainerEl.empty();
    if (this.laneBarContainerEl) {
      this.laneBarContainerEl.empty();
      this.laneBarContainerEl.hidden = true;
    }

    if (filtered.length === 0) {
      const emptyBox = this.taskContainerEl.createDiv({
        cls: "vault-agent-hub__empty-filter",
      });
      emptyBox.createEl("p", {
        cls: "vault-agent-hub__muted-note",
        text:
          this.snapshot.tasks.length === 0
            ? "No matching task notes found in the configured folders."
            : this.taskScopeMode === "agent-first"
              ? "No agent or AI-tagged tasks match the current filters. Switch to All tasks to see general status notes."
              : "No tasks match the current filter or search query.",
      });

      const emptyActions = emptyBox.createDiv({
        cls: "vault-agent-hub__empty-filter-actions",
      });
      if (this.taskScopeMode === "agent-first") {
        const allBtn = emptyActions.createEl("button", {
          cls: "vault-agent-hub__button vault-agent-hub__button--compact",
          text: "Show all tasks",
          attr: { type: "button" },
        });
        component.registerDomEvent(allBtn, "click", () => {
          this.taskScopeMode = "all";
          this.resetPagination();
          void this.host.setTaskScopeMode("all");
          this.rerenderInteractiveSections();
        });
      }
      if (
        this.activeFilter !== "all" ||
        this.activeHarnessFilter.length > 0 ||
        this.searchQuery.trim().length > 0
      ) {
        const resetBtn = emptyActions.createEl("button", {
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
          this.resetPagination();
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

    const partition = partitionKanbanColumns(
      columnsToRender,
      tasks,
      this.hideEmptyColumns,
    );

    const barEl = this.laneBarContainerEl;
    if (barEl) {
      barEl.empty();
      barEl.hidden = true;
    }
    if (
      barEl &&
      this.activeFilter === "all" &&
      partition.emptyColumns.length > 0
    ) {
      barEl.hidden = false;
      const pillsEl = barEl.createDiv({
        cls: "vault-agent-hub__kanban-bar-pills",
      });

      if (partition.hiddenEmptyColumns.length > 0) {
        pillsEl.createSpan({
          cls: "vault-agent-hub__rail-label vault-agent-hub__kanban-bar-label",
          text: "Empty",
        });
        for (const emptyStatus of partition.hiddenEmptyColumns) {
          const pillBtn = pillsEl.createEl("button", {
            cls: `vault-agent-hub__empty-lane-pill is-${emptyStatus}`,
            attr: {
              type: "button",
              "aria-label": `Show empty ${getStatusLabel(emptyStatus).toLowerCase()} column`,
            },
          });
          pillBtn.createSpan({
            cls: `vault-agent-hub__lane-dot is-${emptyStatus}`,
            attr: { "aria-hidden": "true" },
          });
          pillBtn.createSpan({ text: getStatusLabel(emptyStatus) });
          pillBtn.createSpan({
            cls: "vault-agent-hub__empty-lane-count",
            text: "0",
          });
          component.registerDomEvent(pillBtn, "click", () => {
            this.hideEmptyColumns = false;
            this.rerenderInteractiveSections();
            this.announce("Expanded empty kanban columns.");
          });
        }
      } else {
        pillsEl.createSpan({
          cls: "vault-agent-hub__rail-label vault-agent-hub__kanban-bar-label",
          text: `All ${columnsToRender.length} columns`,
        });
      }

      const toggleBtn = barEl.createEl("button", {
        cls: "vault-agent-hub__kanban-toggle",
        attr: {
          type: "button",
          "aria-pressed": this.hideEmptyColumns ? "false" : "true",
          "aria-label": this.hideEmptyColumns
            ? `Show ${partition.emptyColumns.length} empty columns`
            : "Hide empty columns",
        },
      });
      const toggleIcon = toggleBtn.createSpan({
        cls: "vault-agent-hub__button-icon",
        attr: { "aria-hidden": "true" },
      });
      setIcon(toggleIcon, this.hideEmptyColumns ? "eye" : "eye-off");
      toggleBtn.createSpan({
        text: this.hideEmptyColumns ? "Show" : "Hide empty",
      });
      component.registerDomEvent(toggleBtn, "click", () => {
        this.hideEmptyColumns = !this.hideEmptyColumns;
        this.rerenderInteractiveSections();
        this.announce(
          this.hideEmptyColumns
            ? "Collapsed empty kanban columns."
            : "Showing all kanban columns.",
        );
      });
    }

    const visibleCount = partition.visibleColumns.length;
    const boardClasses = ["vault-agent-hub__kanban", `is-cols-${visibleCount}`];
    if (visibleCount === 1) {
      boardClasses.push("is-single-column");
    }

    const boardEl = container.createDiv({
      cls: boardClasses.join(" "),
    });

    for (const status of partition.visibleColumns) {
      const columnTasks = tasks.filter((task) => task.status === status);
      const page = paginateItems(
        columnTasks,
        this.columnLimits[status],
        KANBAN_COLUMN_PAGE_STEP,
      );

      const laneClasses = ["vault-agent-hub__lane", `is-${status}`];
      if (columnTasks.length === 0) {
        laneClasses.push("is-empty");
      }

      const columnEl = boardEl.createEl("section", {
        cls: laneClasses.join(" "),
        attr: { "aria-label": `${getStatusLabel(status)} column` },
      });

      const laneHead = columnEl.createDiv({ cls: "vault-agent-hub__lane-head" });
      const laneTitleGroup = laneHead.createDiv({
        cls: "vault-agent-hub__lane-title-group",
      });
      const laneIcon = laneTitleGroup.createSpan({
        cls: `vault-agent-hub__lane-icon is-${status}`,
        attr: { "aria-hidden": "true" },
      });
      setIcon(laneIcon, getStatusIconName(status));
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

      if (page.visible.length === 0) {
        laneBody.createEl("p", {
          cls: "vault-agent-hub__lane-empty",
          text: "No tasks",
        });
      } else {
        for (const task of page.visible) {
          this.renderTaskCard(laneBody, task, component, false);
        }

        if (page.remaining > 0) {
          const moreBtn = columnEl.createEl("button", {
            cls: "vault-agent-hub__lane-more-btn",
            text: `Show ${page.nextIncrement} more (${page.remaining} remaining)`,
            attr: {
              type: "button",
              "aria-label": `Show ${page.nextIncrement} more ${getStatusLabel(status).toLowerCase()} tasks`,
            },
          });
          component.registerDomEvent(moreBtn, "click", () => {
            this.columnLimits[status] += KANBAN_COLUMN_PAGE_STEP;
            this.rerenderInteractiveSections();
          });
        }
      }
    }
  }

  private renderCompactList(
    container: HTMLElement,
    tasks: readonly AgentTaskItem[],
    component: Component,
  ): void {
    if (this.laneBarContainerEl) {
      this.laneBarContainerEl.empty();
      this.laneBarContainerEl.hidden = true;
    }
    const page = paginateItems(tasks, this.listVisibleLimit, LIST_PAGE_STEP);
    const listEl = container.createDiv({
      cls: "vault-agent-hub__compact-list",
      attr: { role: "list" },
    });
    for (const task of page.visible) {
      this.renderTaskCard(listEl, task, component, true);
    }
    if (page.remaining > 0) {
      const moreBtn = container.createEl("button", {
        cls: "vault-agent-hub__lane-more-btn",
        text: `Show ${page.nextIncrement} more (${page.remaining} remaining)`,
        attr: { type: "button" },
      });
      component.registerDomEvent(moreBtn, "click", () => {
        this.listVisibleLimit += LIST_PAGE_STEP;
        this.rerenderInteractiveSections();
      });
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
    const displayOwner = task.harnessLabel || task.agent;

    const cardClasses = ["vault-agent-hub__task-card"];
    if (compact) {
      cardClasses.push("is-compact");
    }
    if (harnessClass) {
      cardClasses.push("has-harness", harnessClass);
    }
    if (task.priority !== "none") {
      cardClasses.push(`is-priority-${task.priority}`);
    }

    const card = listEl.createEl("article", {
      cls: cardClasses.join(" "),
      attr: { role: "listitem" },
    });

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
    } else if (compact) {
      const statusPill = badgeGroup.createSpan({
        cls: `vault-agent-hub__status-pill is-${task.status}`,
      });
      const statusIcon = statusPill.createSpan({
        cls: "vault-agent-hub__micro-icon",
        attr: { "aria-hidden": "true" },
      });
      setIcon(statusIcon, getStatusIconName(task.status));
      statusPill.createSpan({ text: statusLabel });
    }

    if (displayOwner) {
      this.renderHarnessChip(badgeGroup, task.harness, displayOwner);
    }

    if (priorityLabel) {
      const priorityBadge = badgeGroup.createSpan({
        cls: `vault-agent-hub__priority-dot-wrap is-${task.priority}`,
        attr: {
          title: `${priorityLabel} priority`,
          "aria-label": `${priorityLabel} priority`,
        },
      });
      const bars = priorityBadge.createSpan({
        cls: "vault-agent-hub__priority-bars",
        attr: { "aria-hidden": "true" },
      });
      const level = PRIORITY_BAR_LEVEL[task.priority] ?? 0;
      for (let index = 1; index <= 3; index += 1) {
        bars.createSpan({
          cls:
            index <= level
              ? "vault-agent-hub__priority-bar is-filled"
              : "vault-agent-hub__priority-bar",
        });
      }
      priorityBadge.createSpan({
        cls: "vault-agent-hub__priority-label",
        text: priorityLabel,
      });
    }

    topRow.createSpan({
      cls: "vault-agent-hub__time-label",
      text: formatRelativeTime(task.updatedMs),
    });

    const titleBtn = card.createEl("button", {
      cls: compact
        ? "vault-agent-hub__task-title-btn"
        : "vault-agent-hub__task-title-btn is-clamped",
      text: task.title,
      attr: {
        type: "button",
        title: task.title,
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

    const footRow = card.createDiv({ cls: "vault-agent-hub__task-foot" });

    if (task.model || task.effort || task.tags.length > 0) {
      const metaRow = footRow.createDiv({ cls: "vault-agent-hub__task-meta" });
      if (task.model) {
        metaRow.createSpan({
          cls: "vault-agent-hub__meta-pill is-model",
          text: task.model,
          attr: { title: task.model },
        });
      }
      if (task.effort) {
        metaRow.createSpan({
          cls: "vault-agent-hub__meta-pill is-effort",
          text: `${getEffortLabel(task.effort)} effort`,
        });
      }
      const visibleTags = task.tags.slice(0, 3);
      for (const tag of visibleTags) {
        metaRow.createSpan({
          cls: "vault-agent-hub__tag",
          text: `#${tag}`,
        });
      }
      if (task.tags.length > 3) {
        metaRow.createSpan({
          cls: "vault-agent-hub__tag-overflow",
          text: `+${task.tags.length - 3}`,
          attr: {
            title: task.tags
              .slice(3)
              .map((tag) => `#${tag}`)
              .join(" "),
          },
        });
      }
    }

    const actionsRow = footRow.createDiv({
      cls: "vault-agent-hub__card-actions",
    });

    const leftActions = actionsRow.createDiv({
      cls: "vault-agent-hub__card-actions-group",
    });

    if (task.source === "frontmatter") {
      const select = leftActions.createEl("select", {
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

      const nextStatus = getNextTaskStatus(task.status);
      if (nextStatus) {
        const advanceBtn = leftActions.createEl("button", {
          cls: "vault-agent-hub__icon-btn",
          attr: {
            type: "button",
            "aria-label": `Advance to ${getStatusLabel(nextStatus)}`,
            "data-tooltip-position": "bottom",
          },
        });
        setIcon(advanceBtn, "arrow-right");
        component.registerDomEvent(advanceBtn, "click", () => {
          void this.handleStatusChange(task, nextStatus);
        });
      }
    }

    const rightActions = actionsRow.createDiv({
      cls: "vault-agent-hub__card-actions-group",
    });

    const dispatchBtn = rightActions.createEl("button", {
      cls: "vault-agent-hub__card-btn",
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
    dispatchBtn.createSpan({
      cls: "vault-agent-hub__card-btn-label",
      text: "Dispatch",
    });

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
    const harnessClass = getHarnessStyleClass(output.harness);
    const row = itemWrapper.createEl("button", {
      cls: harnessClass
        ? `vault-agent-hub__output-row has-harness ${harnessClass}`
        : "vault-agent-hub__output-row",
      attr: {
        type: "button",
        "aria-label": `Open output note ${output.title}`,
      },
    });

    const topRow = row.createDiv({ cls: "vault-agent-hub__output-top" });
    const docIcon = topRow.createSpan({
      cls: "vault-agent-hub__output-doc-icon",
      attr: { "aria-hidden": "true" },
    });
    setIcon(docIcon, "file-text");
    topRow.createSpan({
      cls: "vault-agent-hub__output-time-pill",
      text: formatRelativeTime(output.mtimeMs),
    });

    row.createSpan({
      cls: "vault-agent-hub__output-title",
      text: output.title,
      attr: { title: output.title },
    });

    if (output.summary) {
      row.createSpan({
        cls: "vault-agent-hub__output-summary",
        text: output.summary,
        attr: { title: output.summary },
      });
    }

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
    if (output.folder) {
      const folderPill = meta.createSpan({
        cls: "vault-agent-hub__output-folder-pill",
        attr: { title: output.folder },
      });
      const folderIcon = folderPill.createSpan({
        cls: "vault-agent-hub__folder-chip-icon",
        attr: { "aria-hidden": "true" },
      });
      setIcon(folderIcon, "folder");
      folderPill.createSpan({ text: getShortFolderLabel(output.folder) });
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

  private async handleRemoveFolderChip(folder: string): Promise<void> {
    const settings = this.host.getSettings();
    const nextFolders = removeFolderFromList(settings.taskFolders, folder);
    await this.host.updateTaskFolders(nextFolders);
    new Notice(`Removed "${folder}" from task folders.`);
    this.announce(`Removed folder ${folder} from board.`);
  }

  private async handleCleanInactiveFolders(
    foldersToRemove: readonly string[],
  ): Promise<void> {
    const settings = this.host.getSettings();
    const nextFolders = removeFoldersFromList(
      settings.taskFolders,
      foldersToRemove,
    );
    const removedCount = settings.taskFolders.length - nextFolders.length;
    if (removedCount <= 0) {
      return;
    }
    await this.host.updateTaskFolders(nextFolders);
    new Notice(
      `Cleaned ${removedCount} filtered or missing ${removedCount === 1 ? "folder" : "folders"}.`,
    );
    this.announce(`Cleaned ${removedCount} filtered or missing folders.`);
  }

  private openAutoDetectModal(): void {
    const settings = this.host.getSettings();
    new AutoDetectFoldersModal(
      this.app,
      settings.taskFolders,
      settings.outputFolders,
      async ({ taskFolders, outputFolders }) => {
        await this.host.updateDetectedFolders(taskFolders, outputFolders);
        await this.refresh(true);
      },
      settings.excludedFolderPatterns,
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
