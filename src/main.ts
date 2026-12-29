import { Notice, Plugin, TFile } from "obsidian";
import { AutoDetectFoldersModal } from "./modals/auto-detect-modal";
import { CreateTaskModal } from "./modals/create-task-modal";
import {
  createDefaultSettings,
  normalizeSettings,
  sanitizeRelativeFolder,
} from "./settings/defaults";
import { AgentHubSettingTab } from "./settings/settings-tab";
import { removeFolderFromList } from "./services/task-filter";
import { createSampleWorkspace } from "./services/vault-scanner";
import { AgentHubView, VIEW_TYPE_AGENT_HUB } from "./views/board-view";
import type {
  BoardViewMode,
  TaskScopeMode,
  VaultAgentHubSettings,
} from "./types";

export default class VaultAgentHubPlugin extends Plugin {
  settings: VaultAgentHubSettings = createDefaultSettings();

  async onload(): Promise<void> {
    await this.loadSettings();

    this.registerView(VIEW_TYPE_AGENT_HUB, (leaf) => {
      return new AgentHubView(leaf, {
        getSettings: () => this.settings,
        updateTaskFolders: (folders) => this.updateTaskFolders(folders),
        updateDetectedFolders: (taskFolders, outputFolders) =>
          this.updateDetectedFolders(taskFolders, outputFolders),
        setDefaultViewMode: (mode) => this.setDefaultViewMode(mode),
        setTaskScopeMode: (mode) => this.setTaskScopeMode(mode),
        setRuntimeCollapsed: (collapsed) =>
          this.setRuntimeCollapsed(collapsed),
      });
    });

    this.addRibbonIcon("layout-dashboard", "Open agent hub", () => {
      void this.activateBoardView();
    });

    this.addCommand({
      id: "open-board",
      name: "Open board",
      callback: () => {
        void this.activateBoardView();
      },
    });

    this.addCommand({
      id: "refresh-board",
      name: "Refresh board",
      callback: () => {
        void this.refreshOpenBoards(true);
      },
    });

    this.addCommand({
      id: "create-task",
      name: "Create agent task",
      callback: () => {
        this.openCreateTaskModal();
      },
    });

    this.addCommand({
      id: "auto-detect-folders",
      name: "Auto-detect workspace folders",
      callback: () => {
        this.openAutoDetectModal();
      },
    });

    this.addCommand({
      id: "create-sample-workspace",
      name: "Create sample workspace",
      callback: () => {
        void this.runCreateSampleWorkspace();
      },
    });

    this.addSettingTab(new AgentHubSettingTab(this.app, this));
  }

  async loadSettings(): Promise<void> {
    const raw: unknown = await this.loadData();
    this.settings = normalizeSettings(raw);
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    this.scheduleOpenBoardsRefresh();
  }

  async updateTaskFolders(folders: string[]): Promise<void> {
    this.settings.taskFolders = [...folders];
    await this.saveData(this.settings);
    await this.refreshOpenBoards(false);
  }

  async updateDetectedFolders(
    taskFolders: string[],
    outputFolders: string[],
  ): Promise<void> {
    this.settings.taskFolders = [...taskFolders];
    this.settings.outputFolders = [...outputFolders];
    await this.saveData(this.settings);
    await this.refreshOpenBoards(false);
  }

  async setDefaultViewMode(mode: BoardViewMode): Promise<void> {
    this.settings.defaultViewMode = mode;
    await this.saveData(this.settings);
  }

  async setTaskScopeMode(mode: TaskScopeMode): Promise<void> {
    this.settings.taskScopeMode = mode;
    await this.saveData(this.settings);
  }

  async setRuntimeCollapsed(collapsed: boolean): Promise<void> {
    this.settings.runtimeCollapsed = collapsed;
    await this.saveData(this.settings);
  }

  async excludeFolder(folder: string): Promise<void> {
    const cleaned = sanitizeRelativeFolder(folder);
    if (!cleaned) {
      return;
    }
    const nextTaskFolders = removeFolderFromList(
      this.settings.taskFolders,
      cleaned,
    );
    const removedDirectly =
      nextTaskFolders.length < this.settings.taskFolders.length;
    if (removedDirectly) {
      this.settings.taskFolders = nextTaskFolders;
    } else {
      const lowered = cleaned.toLowerCase();
      if (!this.settings.excludedFolderPatterns.includes(lowered)) {
        this.settings.excludedFolderPatterns = [
          ...this.settings.excludedFolderPatterns,
          lowered,
        ];
      }
      this.settings.ignoreDailyAndArchiveNotes = true;
    }
    await this.saveData(this.settings);
    await this.refreshOpenBoards(false);
  }

  async activateBoardView(): Promise<void> {
    const existingLeaves =
      this.app.workspace.getLeavesOfType(VIEW_TYPE_AGENT_HUB);
    if (existingLeaves.length > 0) {
      await this.app.workspace.revealLeaf(existingLeaves[0]);
      return;
    }

    const leaf = this.app.workspace.getLeaf("tab");
    await leaf.setViewState({
      type: VIEW_TYPE_AGENT_HUB,
      active: true,
    });
    await this.app.workspace.revealLeaf(leaf);
  }

  async refreshOpenBoards(announce: boolean): Promise<void> {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_AGENT_HUB);
    for (const leaf of leaves) {
      if (leaf.view instanceof AgentHubView) {
        await leaf.view.refresh(announce);
      }
    }
  }

  scheduleOpenBoardsRefresh(): void {
    const leaves = this.app.workspace.getLeavesOfType(VIEW_TYPE_AGENT_HUB);
    for (const leaf of leaves) {
      if (leaf.view instanceof AgentHubView) {
        leaf.view.requestDebouncedRefresh(250);
      }
    }
  }

  private openCreateTaskModal(): void {
    new CreateTaskModal(this.app, this.settings, async (file, openAfter) => {
      await this.refreshOpenBoards(true);
      if (openAfter) {
        await this.openFileInLeaf(file);
      }
    }).open();
  }

  private openAutoDetectModal(): void {
    new AutoDetectFoldersModal(
      this.app,
      this.settings.taskFolders,
      this.settings.outputFolders,
      async ({ taskFolders, outputFolders }) => {
        await this.updateDetectedFolders(taskFolders, outputFolders);
        await this.activateBoardView();
        await this.refreshOpenBoards(true);
      },
      this.settings.excludedFolderPatterns,
    ).open();
  }

  private async openFileInLeaf(file: TFile): Promise<void> {
    const leaf = this.app.workspace.getLeaf(false);
    await leaf.openFile(file);
  }

  private async runCreateSampleWorkspace(): Promise<void> {
    try {
      const result = await createSampleWorkspace(this.app, this.settings);
      if (result.createdFiles.length > 0) {
        new Notice(
          `Created ${result.createdFiles.length} sample files in your vault.`,
        );
      } else {
        new Notice("Sample workspace files already exist.");
      }
      await this.activateBoardView();
      await this.refreshOpenBoards(true);
    } catch {
      new Notice("Unable to create sample workspace files.");
    }
  }
}
