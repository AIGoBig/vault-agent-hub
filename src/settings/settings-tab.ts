import {
  App,
  Notice,
  PluginSettingTab,
  Setting,
  SettingDefinitionItem,
} from "obsidian";
import { AutoDetectFoldersModal } from "../modals/auto-detect-modal";
import {
  cloneDefaultHarnesses,
  DEFAULT_EXCLUDED_FOLDER_PATTERNS,
  formatAliasList,
  formatFolderList,
  formatPatternList,
  formatTagList,
  parseAliasList,
  parseFolderList,
  parsePatternList,
  parseTagList,
  sanitizeHarnessId,
  sanitizeRelativeFolder,
} from "./defaults";
import type VaultAgentHubPlugin from "../main";
import type {
  BoardViewMode,
  CheckboxFilterMode,
  EffortLevel,
  HarnessProfile,
  TaskScopeMode,
  TaskStatusCategory,
} from "../types";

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
  private newHarnessName = "";
  private newHarnessModel = "";
  private newHarnessTemplate = "";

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
          {
            name: "Auto-detect workspace folders",
            desc: "Scan your vault metadata to find task folders and recent deliverable output folders.",
            aliases: ["detect", "scan", "discover"],
            render: (setting) => this.configureAutoDetectButton(setting),
          },
          {
            name: "Include checkbox tasks",
            desc: "Scan Markdown checklist lines inside configured task folders.",
            aliases: ["checkbox", "todo", "list items"],
            render: (setting) => this.configureIncludeCheckboxes(setting),
          },
        ],
      },
      {
        type: "group",
        heading: "Noise filtering",
        items: [
          {
            name: "Ignore daily and archive notes",
            desc: "Skip date-named notes and folders matching excluded patterns in tasks and recent outputs.",
            aliases: ["daily", "journal", "archive", "noise", "filter"],
            render: (setting) => this.configureIgnoreDailyAndArchive(setting),
          },
          {
            name: "Excluded folder patterns",
            desc: "Comma-separated folder keywords or paths skipped when noise filtering is enabled.",
            aliases: ["exclude", "ignore", "snapshot", "backup", "chat"],
            render: (setting) => this.configureExcludedFolderPatterns(setting),
          },
          {
            name: "Checkbox task filter",
            desc: "Choose whether checkbox scanning captures only agent-tagged items or all checklist items.",
            aliases: ["checkbox", "agent-only", "ai"],
            render: (setting) => this.configureCheckboxFilterMode(setting),
          },
          {
            name: "Default task scope",
            desc: "Choose whether the board opens with all non-noise tasks or only agent and AI tasks.",
            aliases: ["scope", "agent", "ai"],
            render: (setting) => this.configureTaskScopeMode(setting),
          },
          {
            name: "Excluded tags",
            desc: "Comma-separated tags to hide from the board (for example: personal, human).",
            aliases: ["tags", "blacklist", "hide"],
            render: (setting) => this.configureExcludedTags(setting),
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
            name: "Default view mode",
            desc: "Choose whether the task area opens as a kanban board or compact list.",
            aliases: ["kanban", "list", "layout"],
            render: (setting) => this.configureDefaultViewMode(setting),
          },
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
        heading: "Harness registry",
        items: [
          ...this.plugin.settings.harnesses.map((profile) => ({
            name: profile.name,
            desc: `ID: ${profile.id}. Configure enablement, default model, effort, and CLI template.`,
            aliases: [profile.id, ...profile.aliases, "harness", "model"],
            render: (setting: Setting) =>
              this.configureHarnessSummaryRow(setting, profile),
          })),
          {
            name: "Add custom harness",
            desc: "Register an additional CLI or agent harness profile.",
            aliases: ["custom", "new harness"],
            render: (setting) => this.configureAddHarnessRow(setting),
          },
          {
            name: "Reset default harnesses",
            desc: "Restore the 9 built-in harness profiles and default templates.",
            aliases: ["restore", "defaults"],
            render: (setting) => this.configureResetHarnessesRow(setting),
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
    this.configureAutoDetectButton(
      new Setting(containerEl)
        .setName("Auto-detect workspace folders")
        .setDesc(
          "Scan your vault metadata to find task folders and recent deliverable output folders.",
        ),
    );
    this.configureIncludeCheckboxes(
      new Setting(containerEl)
        .setName("Include checkbox tasks")
        .setDesc(
          "Scan Markdown checklist lines inside configured task folders.",
        ),
    );

    new Setting(containerEl).setName("Noise filtering").setHeading();
    this.configureIgnoreDailyAndArchive(
      new Setting(containerEl)
        .setName("Ignore daily and archive notes")
        .setDesc(
          "Skip date-named notes and folders matching excluded patterns in tasks and recent outputs.",
        ),
    );
    this.configureExcludedFolderPatterns(
      new Setting(containerEl)
        .setName("Excluded folder patterns")
        .setDesc(
          "Comma-separated folder keywords or paths skipped when noise filtering is enabled.",
        ),
    );
    this.configureCheckboxFilterMode(
      new Setting(containerEl)
        .setName("Checkbox task filter")
        .setDesc(
          "Choose whether checkbox scanning captures only agent-tagged items or all checklist items.",
        ),
    );
    this.configureTaskScopeMode(
      new Setting(containerEl)
        .setName("Default task scope")
        .setDesc(
          "Choose whether the board opens with all non-noise tasks or only agent and AI tasks.",
        ),
    );
    this.configureExcludedTags(
      new Setting(containerEl)
        .setName("Excluded tags")
        .setDesc(
          "Comma-separated tags to hide from the board (for example: personal, human).",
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
    this.configureDefaultViewMode(
      new Setting(containerEl)
        .setName("Default view mode")
        .setDesc(
          "Choose whether the task area opens as a kanban board or compact list.",
        ),
    );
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

    new Setting(containerEl).setName("Harness registry").setHeading();
    for (const profile of this.plugin.settings.harnesses) {
      this.configureHarnessSummaryRow(
        new Setting(containerEl)
          .setName(profile.name)
          .setDesc(
            `ID: ${profile.id}. Configure enablement, default model, effort, and CLI template.`,
          ),
        profile,
      );
    }
    this.configureAddHarnessRow(
      new Setting(containerEl)
        .setName("Add custom harness")
        .setDesc("Register an additional CLI or agent harness profile."),
    );
    this.configureResetHarnessesRow(
      new Setting(containerEl)
        .setName("Reset default harnesses")
        .setDesc(
          "Restore the 9 built-in harness profiles and default templates.",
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

  private refreshTab(): void {
    const maybeDeclarative = this as unknown as { update?: () => void };
    if (typeof maybeDeclarative.update === "function") {
      maybeDeclarative.update();
    } else {
      this.display();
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

  private configureAutoDetectButton(setting: Setting): void {
    setting.addButton((button) =>
      button.setButtonText("Auto-detect folders").onClick(() => {
        new AutoDetectFoldersModal(
          this.app,
          this.plugin.settings.taskFolders,
          this.plugin.settings.outputFolders,
          async ({ taskFolders, outputFolders }) => {
            await this.plugin.updateDetectedFolders(taskFolders, outputFolders);
            this.refreshTab();
          },
          this.plugin.settings.excludedFolderPatterns,
        ).open();
      }),
    );
  }

  private configureIncludeCheckboxes(setting: Setting): void {
    setting.addToggle((toggle) =>
      toggle
        .setValue(this.plugin.settings.includeCheckboxTasks)
        .onChange(async (value) => {
          this.plugin.settings.includeCheckboxTasks = value;
          await this.plugin.saveSettings();
        }),
    );
  }

  private configureIgnoreDailyAndArchive(setting: Setting): void {
    setting.addToggle((toggle) =>
      toggle
        .setValue(this.plugin.settings.ignoreDailyAndArchiveNotes)
        .onChange(async (value) => {
          this.plugin.settings.ignoreDailyAndArchiveNotes = value;
          await this.plugin.saveSettings();
        }),
    );
  }

  private configureExcludedFolderPatterns(setting: Setting): void {
    setting
      .addTextArea((textArea) =>
        textArea
          .setPlaceholder(formatPatternList(DEFAULT_EXCLUDED_FOLDER_PATTERNS))
          .setValue(
            formatPatternList(this.plugin.settings.excludedFolderPatterns),
          )
          .onChange(async (value) => {
            this.plugin.settings.excludedFolderPatterns =
              parsePatternList(value);
            await this.plugin.saveSettings();
          }),
      )
      .addExtraButton((button) =>
        button
          .setIcon("rotate-ccw")
          .setTooltip("Restore default excluded folder patterns")
          .onClick(async () => {
            this.plugin.settings.excludedFolderPatterns = [
              ...DEFAULT_EXCLUDED_FOLDER_PATTERNS,
            ];
            await this.plugin.saveSettings();
            new Notice("Restored default excluded folder patterns.");
            this.refreshTab();
          }),
      );
  }

  private configureCheckboxFilterMode(setting: Setting): void {
    setting.addDropdown((dropdown) =>
      dropdown
        .addOption("agent-only", "Agent and AI checkboxes only")
        .addOption("all", "All checkboxes")
        .setValue(this.plugin.settings.checkboxFilterMode)
        .onChange(async (value) => {
          this.plugin.settings.checkboxFilterMode = value as CheckboxFilterMode;
          await this.plugin.saveSettings();
        }),
    );
  }

  private configureTaskScopeMode(setting: Setting): void {
    setting.addDropdown((dropdown) =>
      dropdown
        .addOption("all", "All non-noise tasks")
        .addOption("agent-first", "Agent and AI tasks only")
        .setValue(this.plugin.settings.taskScopeMode)
        .onChange(async (value) => {
          this.plugin.settings.taskScopeMode = value as TaskScopeMode;
          await this.plugin.saveSettings();
        }),
    );
  }

  private configureExcludedTags(setting: Setting): void {
    setting.addText((text) =>
      text
        .setPlaceholder("Personal, human")
        .setValue(formatTagList(this.plugin.settings.excludedTags))
        .onChange(async (value) => {
          this.plugin.settings.excludedTags = parseTagList(value);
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
          this.plugin.settings.statusJsonPath = sanitizeRelativeFolder(value);
          await this.plugin.saveSettings();
        }),
    );
  }

  private configureDefaultViewMode(setting: Setting): void {
    setting.addDropdown((dropdown) =>
      dropdown
        .addOption("board", "Board (kanban)")
        .addOption("list", "List")
        .setValue(this.plugin.settings.defaultViewMode)
        .onChange(async (value) => {
          const mode = value as BoardViewMode;
          this.plugin.settings.defaultViewMode = mode;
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

  private configureHarnessSummaryRow(
    setting: Setting,
    profile: HarnessProfile,
  ): void {
    setting.settingEl.addClass("vault-agent-hub-setting-harness");

    setting
      .addToggle((toggle) =>
        toggle
          .setTooltip(`Enable or disable ${profile.name}`)
          .setValue(profile.enabled)
          .onChange(async (value) => {
            profile.enabled = value;
            await this.plugin.saveSettings();
          }),
      )
      .addText((text) =>
        text
          .setPlaceholder("Default model")
          .setValue(profile.defaultModel)
          .onChange(async (value) => {
            profile.defaultModel = value.trim();
            await this.plugin.saveSettings();
          }),
      )
      .addDropdown((dropdown) =>
        dropdown
          .addOption("low", "Low")
          .addOption("medium", "Medium")
          .addOption("high", "High")
          .setValue(profile.defaultEffort)
          .onChange(async (value) => {
            profile.defaultEffort = value as EffortLevel;
            await this.plugin.saveSettings();
          }),
      )
      .addText((text) =>
        text
          .setPlaceholder("CLI template")
          .setValue(profile.cliTemplate)
          .onChange(async (value) => {
            const trimmed = value.trim();
            if (trimmed.length > 0) {
              profile.cliTemplate = trimmed;
              await this.plugin.saveSettings();
            }
          }),
      );

    if (this.plugin.settings.harnesses.length > 1) {
      setting.addExtraButton((button) =>
        button
          .setIcon("trash-2")
          .setTooltip(`Remove ${profile.name}`)
          .onClick(async () => {
            this.plugin.settings.harnesses =
              this.plugin.settings.harnesses.filter(
                (item) => item.id !== profile.id,
              );
            await this.plugin.saveSettings();
            this.refreshTab();
          }),
      );
    }
  }

  private configureAddHarnessRow(setting: Setting): void {
    setting.settingEl.addClass("vault-agent-hub-setting-harness");

    setting
      .addText((text) =>
        text
          .setPlaceholder("Harness name")
          .setValue(this.newHarnessName)
          .onChange((value) => {
            this.newHarnessName = value;
          }),
      )
      .addText((text) =>
        text
          .setPlaceholder("Default model (optional)")
          .setValue(this.newHarnessModel)
          .onChange((value) => {
            this.newHarnessModel = value;
          }),
      )
      .addText((text) =>
        text
          .setPlaceholder("CLI template with {{prompt}}")
          .setValue(this.newHarnessTemplate)
          .onChange((value) => {
            this.newHarnessTemplate = value;
          }),
      )
      .addButton((button) =>
        button
          .setButtonText("Add harness")
          .setCta()
          .onClick(async () => {
            const name = this.newHarnessName.trim();
            const id = sanitizeHarnessId(name);
            if (!name || !id) {
              new Notice("Enter a valid harness name.");
              return;
            }
            if (
              this.plugin.settings.harnesses.some((item) => item.id === id)
            ) {
              new Notice(`Harness "${id}" already exists.`);
              return;
            }
            const cliTemplate =
              this.newHarnessTemplate.trim() ||
              `${id} --model {{model}} {{prompt}}`;
            this.plugin.settings.harnesses.push({
              id,
              name,
              enabled: true,
              defaultModel: this.newHarnessModel.trim(),
              defaultEffort: "medium",
              cliTemplate,
              aliases: [id, name.toLowerCase()],
            });
            this.newHarnessName = "";
            this.newHarnessModel = "";
            this.newHarnessTemplate = "";
            await this.plugin.saveSettings();
            new Notice(`Added harness "${name}".`);
            this.refreshTab();
          }),
      );
  }

  private configureResetHarnessesRow(setting: Setting): void {
    setting.addButton((button) =>
      button.setButtonText("Reset defaults").onClick(async () => {
        this.plugin.settings.harnesses = cloneDefaultHarnesses();
        await this.plugin.saveSettings();
        new Notice("Restored default harness profiles.");
        this.refreshTab();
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
