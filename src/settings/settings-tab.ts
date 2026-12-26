import { App, PluginSettingTab, Setting, SettingDefinitionItem } from "obsidian";
import {
  formatAliasList,
  formatFolderList,
  parseAliasList,
  parseFolderList,
} from "./defaults";
import type VaultAgentHubPlugin from "../main";
import type { TaskStatusCategory } from "../types";

interface StatusMappingDescriptor {
  key: TaskStatusCategory;
  name: string;
  desc: string;
}

const STATUS_MAPPING_FIELDS: readonly StatusMappingDescriptor[] = [
  {
    key: "todo",
    name: "Todo aliases",
    desc: "Comma-separated frontmatter status values mapped to Todo.",
  },
  {
    key: "in_progress",
    name: "In progress aliases",
    desc: "Comma-separated frontmatter status values mapped to In progress.",
  },
  {
    key: "review",
    name: "Needs review aliases",
    desc: "Comma-separated frontmatter status values mapped to Needs review.",
  },
  {
    key: "blocked",
    name: "Blocked aliases",
    desc: "Comma-separated frontmatter status values mapped to Blocked.",
  },
  {
    key: "done",
    name: "Done aliases",
    desc: "Comma-separated frontmatter status values mapped to Done.",
  },
];

export class AgentHubSettingTab extends PluginSettingTab {
  private readonly plugin: VaultAgentHubPlugin;

  constructor(app: App, plugin: VaultAgentHubPlugin) {
    super(app, plugin);
    this.plugin = plugin;
  }

  getSettingDefinitions(): SettingDefinitionItem[] {
    return [
      {
        type: "group",
        heading: "Workspace folders",
        items: [
          {
            name: "Task folders",
            desc: "Comma-separated vault folders scanned for Markdown task notes.",
            aliases: ["tasks", "directories", "paths"],
            render: (setting) => this.configureTaskFolders(setting),
          },
          {
            name: "Output folders",
            desc: "Comma-separated vault folders scanned for recent agent output notes.",
            aliases: ["outputs", "deliverables", "artifacts"],
            render: (setting) => this.configureOutputFolders(setting),
          },
        ],
      },
      {
        type: "group",
        heading: "Runtime status",
        items: [
          {
            name: "Status file path",
            desc: "Optional vault-relative path to a read-only agent status JSON file. Leave blank to hide.",
            aliases: ["json", "status", "agent-status"],
            render: (setting) => this.configureStatusJsonPath(setting),
          },
        ],
      },
      {
        type: "group",
        heading: "Board behavior",
        items: [
          {
            name: "Auto-refresh board",
            desc: "Refresh open boards automatically when files inside configured folders change.",
            aliases: ["watch", "live update"],
            render: (setting) => this.configureAutoRefresh(setting),
          },
          {
            name: "Refresh debounce (ms)",
            desc: "Delay in milliseconds before refreshing after vault edits (100 to 5000).",
            aliases: ["throttle", "delay"],
            render: (setting) => this.configureRefreshDebounce(setting),
          },
          {
            name: "Recent outputs limit",
            desc: "Maximum number of notes shown in the recent outputs list (3 to 50).",
            aliases: ["max outputs", "limit"],
            render: (setting) => this.configureRecentOutputsLimit(setting),
          },
          {
            name: "Recent output window (days)",
            desc: "Number of days counted in the recent outputs metric (1 to 90).",
            aliases: ["window", "days", "kpi"],
            render: (setting) => this.configureRecentWindowDays(setting),
          },
        ],
      },
      {
        type: "group",
        heading: "Status mapping",
        items: STATUS_MAPPING_FIELDS.map((field) => ({
          name: field.name,
          desc: field.desc,
          aliases: ["frontmatter", "status", field.key],
          render: (setting: Setting) =>
            this.configureStatusAlias(setting, field.key),
        })),
      },
    ];
  }

  display(): void {
    const { containerEl } = this;
    containerEl.empty();

    new Setting(containerEl).setName("Workspace folders").setHeading();
    this.configureTaskFolders(
      new Setting(containerEl)
        .setName("Task folders")
        .setDesc(
          "Comma-separated vault folders scanned for Markdown task notes.",
        ),
    );
    this.configureOutputFolders(
      new Setting(containerEl)
        .setName("Output folders")
        .setDesc(
          "Comma-separated vault folders scanned for recent agent output notes.",
        ),
    );

    new Setting(containerEl).setName("Runtime status").setHeading();
    this.configureStatusJsonPath(
      new Setting(containerEl)
        .setName("Status file path")
        .setDesc(
          "Optional vault-relative path to a read-only agent status JSON file. Leave blank to hide.",
        ),
    );

    new Setting(containerEl).setName("Board behavior").setHeading();
    this.configureAutoRefresh(
      new Setting(containerEl)
        .setName("Auto-refresh board")
        .setDesc(
          "Refresh open boards automatically when files inside configured folders change.",
        ),
    );
    this.configureRefreshDebounce(
      new Setting(containerEl)
        .setName("Refresh debounce (ms)")
        .setDesc(
          "Delay in milliseconds before refreshing after vault edits (100 to 5000).",
        ),
    );
    this.configureRecentOutputsLimit(
      new Setting(containerEl)
        .setName("Recent outputs limit")
        .setDesc(
          "Maximum number of notes shown in the recent outputs list (3 to 50).",
        ),
    );
    this.configureRecentWindowDays(
      new Setting(containerEl)
        .setName("Recent output window (days)")
        .setDesc(
          "Number of days counted in the recent outputs metric (1 to 90).",
        ),
    );

    new Setting(containerEl).setName("Status mapping").setHeading();
    for (const field of STATUS_MAPPING_FIELDS) {
      this.configureStatusAlias(
        new Setting(containerEl).setName(field.name).setDesc(field.desc),
        field.key,
      );
    }
  }

  private configureTaskFolders(setting: Setting): void {
    setting.addText((text) =>
      text
        .setPlaceholder("Agents/tasks, tasks")
        .setValue(formatFolderList(this.plugin.settings.taskFolders))
        .onChange(async (value) => {
          this.plugin.settings.taskFolders = parseFolderList(value);
          await this.plugin.saveSettings();
        }),
    );
  }

  private configureOutputFolders(setting: Setting): void {
    setting.addText((text) =>
      text
        .setPlaceholder("Agents/outputs, agents")
        .setValue(formatFolderList(this.plugin.settings.outputFolders))
        .onChange(async (value) => {
          this.plugin.settings.outputFolders = parseFolderList(value);
          await this.plugin.saveSettings();
        }),
    );
  }

  private configureStatusJsonPath(setting: Setting): void {
    setting.addText((text) =>
      text
        .setPlaceholder("Agents/agent-status.json")
        .setValue(this.plugin.settings.statusJsonPath)
        .onChange(async (value) => {
          this.plugin.settings.statusJsonPath = value.trim();
          await this.plugin.saveSettings();
        }),
    );
  }

  private configureAutoRefresh(setting: Setting): void {
    setting.addToggle((toggle) =>
      toggle
        .setValue(this.plugin.settings.autoRefresh)
        .onChange(async (value) => {
          this.plugin.settings.autoRefresh = value;
          await this.plugin.saveSettings();
        }),
    );
  }

  private configureRefreshDebounce(setting: Setting): void {
    setting.addText((text) =>
      text
        .setPlaceholder("400")
        .setValue(String(this.plugin.settings.refreshDebounceMs))
        .onChange(async (value) => {
          const parsed = Number.parseInt(value.trim(), 10);
          if (Number.isFinite(parsed) && parsed >= 100 && parsed <= 5000) {
            this.plugin.settings.refreshDebounceMs = parsed;
            await this.plugin.saveSettings();
          }
        }),
    );
  }

  private configureRecentOutputsLimit(setting: Setting): void {
    setting.addText((text) =>
      text
        .setPlaceholder("12")
        .setValue(String(this.plugin.settings.recentOutputsLimit))
        .onChange(async (value) => {
          const parsed = Number.parseInt(value.trim(), 10);
          if (Number.isFinite(parsed) && parsed >= 3 && parsed <= 50) {
            this.plugin.settings.recentOutputsLimit = parsed;
            await this.plugin.saveSettings();
          }
        }),
    );
  }

  private configureRecentWindowDays(setting: Setting): void {
    setting.addText((text) =>
      text
        .setPlaceholder("7")
        .setValue(String(this.plugin.settings.recentWindowDays))
        .onChange(async (value) => {
          const parsed = Number.parseInt(value.trim(), 10);
          if (Number.isFinite(parsed) && parsed >= 1 && parsed <= 90) {
            this.plugin.settings.recentWindowDays = parsed;
            await this.plugin.saveSettings();
          }
        }),
    );
  }

  private configureStatusAlias(
    setting: Setting,
    key: TaskStatusCategory,
  ): void {
    setting.addText((text) =>
      text
        .setValue(formatAliasList(this.plugin.settings.statusMapping[key]))
        .onChange(async (value) => {
          const parsed = parseAliasList(value);
          if (parsed.length > 0) {
            this.plugin.settings.statusMapping[key] = parsed;
            await this.plugin.saveSettings();
          }
        }),
    );
  }
}
