import { getEffortLabel } from "./harness-registry";
import type {
  AgentTaskItem,
  EffortLevel,
  HarnessProfile,
} from "../types";

export interface DispatchOptions {
  harness: HarnessProfile;
  model: string;
  effort: EffortLevel;
}

export function shellSingleQuote(value: string): string {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

export function sanitizeSafeUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return "";
  }
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith("https://") ||
    lower.startsWith("http://") ||
    lower.startsWith("obsidian://")
  ) {
    return trimmed;
  }
  return "";
}

export function buildDispatchPrompt(
  task: AgentTaskItem,
  options: DispatchOptions,
): string {
  const lines: string[] = [
    `Work on the vault task "${task.title}".`,
    `Note path: ${task.path}`,
    `Current status: ${task.statusRaw}`,
    `Target harness: ${options.harness.name} (${options.harness.id})`,
  ];

  if (options.model.trim()) {
    lines.push(`Preferred model: ${options.model.trim()}`);
  }
  lines.push(`Effort level: ${getEffortLabel(options.effort)}`);

  if (task.summary) {
    lines.push(`Summary: ${task.summary}`);
  }
  if (task.tags.length > 0) {
    lines.push(`Tags: ${task.tags.map((tag) => `#${tag}`).join(", ")}`);
  }

  if (task.source === "checkbox" && task.line !== undefined) {
    lines.push(
      `Completion instructions: Complete line ${task.line + 1} in ${task.path}, mark the checkbox [x], and append a concise result note.`,
    );
  } else {
    lines.push(
      `Completion instructions: Update frontmatter status (in-progress -> needs-review or done), set updated to the current ISO timestamp, and record a concise summary of changes and outputs in ${task.path}.`,
    );
  }

  return lines.join("\n");
}

export function buildDispatchCliCommand(
  profile: HarnessProfile,
  prompt: string,
  modelOverride: string,
  effortOverride: EffortLevel,
): string {
  const model = modelOverride.trim();
  const effort = effortOverride;
  let command = profile.cliTemplate.trim() || `${profile.id} {{prompt}}`;

  if (!model) {
    command = command.replace(/\s+(?:--model|-m)\s+\{\{model\}\}/g, "");
  }

  const singleLinePrompt = prompt.replace(/\r?\n+/g, " ");
  command = command
    .replace(/\{\{harness\}\}/g, shellSingleQuote(profile.id))
    .replace(/\{\{model\}\}/g, model ? shellSingleQuote(model) : "")
    .replace(/\{\{effort\}\}/g, shellSingleQuote(effort))
    .replace(/\{\{prompt\}\}/g, shellSingleQuote(singleLinePrompt));

  return command.replace(/\s{2,}/g, " ").trim();
}
