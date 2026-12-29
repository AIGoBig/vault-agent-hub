import {
  App,
  Component,
  Modal,
  Notice,
  Setting,
  TFile,
  TextComponent,
  setIcon,
} from "obsidian";
import { createAgentTaskNote } from "../services/vault-scanner";
import type {
  EffortLevel,
  HarnessProfile,
  TaskPriority,
  VaultAgentHubSettings,
} from "../types";

export class CreateTaskModal extends Modal {
  private readonly settings: VaultAgentHubSettings;
  private readonly onCreated: (file: TFile, openAfter: boolean) => Promise<void>;

  private titleValue = "";
  private folderValue: string;
  private harnessId: string;
  private modelValue = "";
  private effortValue: EffortLevel = "medium";
  private priorityValue: TaskPriority = "medium";
  private summaryValue = "";
  private tagsValue = "";
  private openAfterCreate = true;
  private isSubmitting = false;

  private modalComponent: Component | null = null;
  private titleInputEl: HTMLInputElement | null = null;
  private modelTextComponent: TextComponent | null = null;
  private effortSelectEl: HTMLSelectElement | null = null;
  private createBtnEl: HTMLButtonElement | null = null;

  constructor(
    app: App,
    settings: VaultAgentHubSettings,
    onCreated: (file: TFile, openAfter: boolean) => Promise<void>,
  ) {
    super(app);
    this.settings = settings;
    this.onCreated = onCreated;
    this.folderValue = settings.taskFolders[0] || "Agents/Tasks";

    const firstEnabled = this.getEnabledHarnesses()[0];
    this.harnessId = firstEnabled ? firstEnabled.id : "";
    this.modelValue = firstEnabled ? firstEnabled.defaultModel : "";
    this.effortValue = firstEnabled ? firstEnabled.defaultEffort : "medium";
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    this.modalEl.addClass("vault-agent-hub-modal");

    this.modalComponent = new Component();
    this.modalComponent.load();

    this.scope.register(["Mod"], "Enter", (evt) => {
      evt.preventDefault();
      void this.handleCreate();
      return false;
    });

    const modalHeader = contentEl.createDiv({
      cls: "vault-agent-hub-modal__header",
    });
    const headerIcon = modalHeader.createDiv({
      cls: "vault-agent-hub-modal__header-icon",
      attr: { "aria-hidden": "true" },
    });
    setIcon(headerIcon, "file-plus-2");
    const headerCopy = modalHeader.createDiv({
      cls: "vault-agent-hub-modal__header-copy",
    });
    headerCopy.createEl("h2", {
      cls: "vault-agent-hub-modal__title",
      text: "Create agent task",
    });
    headerCopy.createEl("p", {
      cls: "vault-agent-hub-modal__desc",
      text: "Create a standard Markdown task note with YAML frontmatter in your vault.",
    });

    new Setting(contentEl)
      .setName("Title")
      .setDesc("Short task title used for the note filename and card heading.")
      .addText((text) => {
        this.titleInputEl = text.inputEl;
        text
          .setPlaceholder("Audit release checklist")
          .setValue(this.titleValue)
          .onChange((value) => {
            this.titleValue = value;
          });
        this.modalComponent?.registerDomEvent(
          text.inputEl,
          "keydown",
          (evt: KeyboardEvent) => {
            if (evt.key === "Enter" && !evt.isComposing) {
              evt.preventDefault();
              void this.handleCreate();
            }
          },
        );
      });

    const folderOptions = this.buildFolderOptions();
    new Setting(contentEl)
      .setName("Target folder")
      .setDesc("Vault folder where the task note will be created.")
      .addDropdown((dropdown) => {
        for (const folder of folderOptions) {
          dropdown.addOption(folder, folder);
        }
        dropdown.setValue(this.folderValue).onChange((value) => {
          this.folderValue = value;
        });
      });

    const harnesses = this.getEnabledHarnesses();
    new Setting(contentEl)
      .setName("Harness")
      .setDesc("Selecting a harness pre-fills its default model and effort.")
      .addDropdown((dropdown) => {
        dropdown.addOption("", "None");
        for (const profile of harnesses) {
          dropdown.addOption(profile.id, profile.name);
        }
        dropdown.setValue(this.harnessId).onChange((value) => {
          this.harnessId = value;
          const selectedProfile = harnesses.find((item) => item.id === value);
          if (selectedProfile) {
            this.modelValue = selectedProfile.defaultModel;
            this.effortValue = selectedProfile.defaultEffort;
            this.modelTextComponent?.setValue(this.modelValue);
            if (this.effortSelectEl) {
              this.effortSelectEl.value = this.effortValue;
            }
          }
        });
      });

    new Setting(contentEl)
      .setName("Model")
      .setDesc("Optional model identifier saved to frontmatter.")
      .addText((text) => {
        this.modelTextComponent = text;
        text
          .setPlaceholder("Leave blank to use harness default")
          .setValue(this.modelValue)
          .onChange((value) => {
            this.modelValue = value;
          });
      });

    new Setting(contentEl)
      .setName("Effort")
      .setDesc("Reasoning effort level saved to frontmatter.")
      .addDropdown((dropdown) => {
        this.effortSelectEl = dropdown.selectEl;
        dropdown
          .addOption("low", "Low")
          .addOption("medium", "Medium")
          .addOption("high", "High")
          .setValue(this.effortValue)
          .onChange((value) => {
            this.effortValue = value as EffortLevel;
          });
      });

    new Setting(contentEl)
      .setName("Priority")
      .setDesc("Task priority badge on the board.")
      .addDropdown((dropdown) =>
        dropdown
          .addOption("none", "None")
          .addOption("high", "High")
          .addOption("medium", "Medium")
          .addOption("low", "Low")
          .setValue(this.priorityValue)
          .onChange((value) => {
            this.priorityValue = value as TaskPriority;
          }),
      );

    new Setting(contentEl)
      .setName("Summary")
      .setDesc("Optional brief goal or acceptance criteria.")
      .addTextArea((textArea) =>
        textArea
          .setPlaceholder("Describe the expected deliverable...")
          .setValue(this.summaryValue)
          .onChange((value) => {
            this.summaryValue = value;
          }),
      );

    new Setting(contentEl)
      .setName("Tags")
      .setDesc("Optional comma-separated tags without leading hash signs.")
      .addText((text) =>
        text
          .setPlaceholder("Research, release")
          .setValue(this.tagsValue)
          .onChange((value) => {
            this.tagsValue = value;
          }),
      );

    new Setting(contentEl)
      .setName("Open note after creation")
      .addToggle((toggle) =>
        toggle.setValue(this.openAfterCreate).onChange((value) => {
          this.openAfterCreate = value;
        }),
      );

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

    const createBtn = actions.createEl("button", {
      cls: "vault-agent-hub__button is-primary",
      text: "Create task",
      attr: { type: "button" },
    });
    this.createBtnEl = createBtn;
    this.modalComponent.registerDomEvent(createBtn, "click", () => {
      void this.handleCreate();
    });

    this.titleInputEl?.focus();
  }

  onClose(): void {
    if (this.modalComponent) {
      this.modalComponent.unload();
      this.modalComponent = null;
    }
    this.contentEl.empty();
  }

  private getEnabledHarnesses(): HarnessProfile[] {
    const enabled = this.settings.harnesses.filter((item) => item.enabled);
    return enabled.length > 0 ? enabled : this.settings.harnesses;
  }

  private buildFolderOptions(): string[] {
    const options = this.settings.taskFolders.filter((f) => f.trim().length > 0);
    return options.length > 0 ? options : ["Agents/Tasks"];
  }

  private async handleCreate(): Promise<void> {
    if (this.isSubmitting) {
      return;
    }
    const trimmedTitle = this.titleValue.trim();
    if (!trimmedTitle) {
      new Notice("Enter a task title before creating.");
      this.titleInputEl?.focus();
      return;
    }

    const tags = this.tagsValue
      .split(/[\s,]+/)
      .map((tag) => tag.replace(/^#+/, "").trim())
      .filter((tag) => tag.length > 0);

    this.isSubmitting = true;
    if (this.createBtnEl) {
      this.createBtnEl.disabled = true;
    }

    try {
      const created = await createAgentTaskNote(this.app, {
        title: trimmedTitle,
        folder: this.folderValue,
        harness: this.harnessId,
        model: this.modelValue.trim(),
        effort: this.effortValue,
        priority: this.priorityValue,
        summary: this.summaryValue.trim(),
        tags,
      });
      await this.onCreated(created, this.openAfterCreate);
      new Notice(`Created task "${trimmedTitle}".`);
      this.close();
    } catch {
      new Notice("Unable to create task note.");
      this.isSubmitting = false;
      if (this.createBtnEl) {
        this.createBtnEl.disabled = false;
      }
    }
  }
}
