import { Notice, Plugin } from "obsidian";
import { createDefaultSettings, normalizeSettings } from "./settings/defaults";
import { AgentHubSettingTab } from "./settings/settings-tab";
import { createSampleWorkspace } from "./services/vault-scanner";
import { AgentHubView, VIEW_TYPE_AGENT_HUB } from "./views/board-view";
import type { VaultAgentHubSettings } from "./types";

export default class VaultAgentHubPlugin extends Plugin {
  settings: VaultAgentHubSettings = createDefaultSettings();

  async onload(): Promise<void> {
    await this.loadSettings();

    this.registerView(VIEW_TYPE_AGENT_HUB, (leaf) => {
      return new AgentHubView(leaf, {
        getSettings: () => this.settings,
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
    await this.refreshOpenBoards(false);
  }

  async activateBoardView(): Promise<void> {
    const existingLeaves =
      this.app.workspace.getLeavesOfType(VIEW_TYPE_AGENT_HUB);
    if (existingLeaves.length > 0) {
      await this.app.workspace.revealLeaf(existingLeaves[0]);
      return;
    }

    const leaf = this.app.workspace.getLeaf(false);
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
