import {
  App,
  Component,
  Modal,
  Notice,
  Setting,
  TextComponent,
} from "obsidian";
import {
  buildDispatchCliCommand,
  buildDispatchPrompt,
} from "../services/dispatch-kit";
import { cloneDefaultHarnesses } from "../settings/defaults";
import type {
  AgentTaskItem,
  EffortLevel,
  HarnessProfile,
} from "../types";

export class DispatchTaskModal extends Modal {
  private readonly task: AgentTaskItem;
  private readonly harnesses: HarnessProfile[];

  private selectedHarness: HarnessProfile;
  private modelValue: string;
  private effortValue: EffortLevel;

  private modalComponent: Component | null = null;
  private modelTextComponent: TextComponent | null = null;
  private effortSelectEl: HTMLSelectElement | null = null;
  private promptPreviewEl: HTMLPreElement | null = null;
  private cliPreviewEl: HTMLPreElement | null = null;

  constructor(
    app: App,
    task: AgentTaskItem,
    harnesses: readonly HarnessProfile[],
  ) {
    super(app);
    this.task = task;
    const enabled = harnesses.filter((item) => item.enabled);
    this.harnesses =
      enabled.length > 0
        ? enabled
        : harnesses.length > 0
          ? [...harnesses]
          : cloneDefaultHarnesses();

    const matched = this.harnesses.find((item) => item.id === task.harness);
    this.selectedHarness = matched ?? this.harnesses[0];
    this.modelValue = task.model || this.selectedHarness.defaultModel;
    this.effortValue = task.effort || this.selectedHarness.defaultEffort;
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.empty();
    this.modalEl.addClass("vault-agent-hub-modal");

    this.modalComponent = new Component();
    this.modalComponent.load();

    this.scope.register(["Mod"], "Enter", (evt) => {
      evt.preventDefault();
      void this.copyText(
        this.getCliCommand(),
        "CLI command copied to clipboard.",
      );
      return false;
    });

    contentEl.createEl("h2", { text: "Dispatch task" });
    contentEl.createEl("p", {
      cls: "vault-agent-hub-modal__desc",
      text: `${this.task.title} (${this.task.path})`,
    });

    new Setting(contentEl)
      .setName("Harness")
      .setDesc("Select the target agent harness for prompt and CLI generation.")
      .addDropdown((dropdown) => {
        for (const profile of this.harnesses) {
          dropdown.addOption(profile.id, profile.name);
        }
        dropdown.setValue(this.selectedHarness.id).onChange((value) => {
          const next = this.harnesses.find((item) => item.id === value);
          if (next) {
            this.selectedHarness = next;
            this.modelValue = next.defaultModel;
            this.effortValue = next.defaultEffort;
            this.modelTextComponent?.setValue(this.modelValue);
            if (this.effortSelectEl) {
              this.effortSelectEl.value = this.effortValue;
            }
            this.refreshPreviews();
          }
        });
      });

    new Setting(contentEl)
      .setName("Model")
      .setDesc("Override the model for this dispatch.")
      .addText((text) => {
        this.modelTextComponent = text;
        text
          .setPlaceholder("Use harness default")
          .setValue(this.modelValue)
          .onChange((value) => {
            this.modelValue = value;
            this.refreshPreviews();
          });
      });

    new Setting(contentEl)
      .setName("Effort")
      .setDesc("Override the reasoning effort for this dispatch.")
      .addDropdown((dropdown) => {
        this.effortSelectEl = dropdown.selectEl;
        dropdown
          .addOption("low", "Low")
          .addOption("medium", "Medium")
          .addOption("high", "High")
          .setValue(this.effortValue)
          .onChange((value) => {
            this.effortValue = value as EffortLevel;
            this.refreshPreviews();
          });
      });

    const promptSection = contentEl.createDiv({
      cls: "vault-agent-hub-modal__preview-block",
    });
    promptSection.createEl("h3", {
      cls: "vault-agent-hub-modal__preview-title",
      text: "Prompt preview",
    });
    this.promptPreviewEl = promptSection.createEl("pre", {
      cls: "vault-agent-hub-modal__code",
      attr: {
        tabindex: "0",
        "aria-label": "Generated task prompt preview",
      },
    });

    const cliSection = contentEl.createDiv({
      cls: "vault-agent-hub-modal__preview-block",
    });
    cliSection.createEl("h3", {
      cls: "vault-agent-hub-modal__preview-title",
      text: "CLI command preview",
    });
    this.cliPreviewEl = cliSection.createEl("pre", {
      cls: "vault-agent-hub-modal__code",
      attr: {
        tabindex: "0",
        "aria-label": "Generated CLI command preview",
      },
    });

    this.refreshPreviews();

    const actions = contentEl.createDiv({
      cls: "vault-agent-hub-modal__actions",
    });

    const closeBtn = actions.createEl("button", {
      cls: "vault-agent-hub__button",
      text: "Close",
      attr: { type: "button" },
    });
    this.modalComponent.registerDomEvent(closeBtn, "click", () => {
      this.close();
    });

    const copyPromptBtn = actions.createEl("button", {
      cls: "vault-agent-hub__button",
      text: "Copy prompt",
      attr: { type: "button" },
    });
    this.modalComponent.registerDomEvent(copyPromptBtn, "click", () => {
      void this.copyText(this.getPrompt(), "Task prompt copied to clipboard.");
    });

    const copyCliBtn = actions.createEl("button", {
      cls: "vault-agent-hub__button is-primary",
      text: "Copy CLI command",
      attr: { type: "button" },
    });
    this.modalComponent.registerDomEvent(copyCliBtn, "click", () => {
      void this.copyText(
        this.getCliCommand(),
        "CLI command copied to clipboard.",
      );
    });

    copyCliBtn.focus();
  }

  onClose(): void {
    if (this.modalComponent) {
      this.modalComponent.unload();
      this.modalComponent = null;
    }
    this.contentEl.empty();
  }

  private getPrompt(): string {
    return buildDispatchPrompt(this.task, {
      harness: this.selectedHarness,
      model: this.modelValue,
      effort: this.effortValue,
    });
  }

  private getCliCommand(): string {
    return buildDispatchCliCommand(
      this.selectedHarness,
      this.getPrompt(),
      this.modelValue,
      this.effortValue,
    );
  }

  private refreshPreviews(): void {
    if (this.promptPreviewEl) {
      this.promptPreviewEl.setText(this.getPrompt());
    }
    if (this.cliPreviewEl) {
      this.cliPreviewEl.setText(this.getCliCommand());
    }
  }

  private async copyText(text: string, successNotice: string): Promise<void> {
    try {
      await activeWindow.navigator.clipboard.writeText(text);
      new Notice(successNotice);
    } catch {
      new Notice("Unable to copy to clipboard.");
    }
  }
}
