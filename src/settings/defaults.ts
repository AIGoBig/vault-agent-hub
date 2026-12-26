import type {
  StatusMappingConfig,
  TaskStatusCategory,
  VaultAgentHubSettings,
} from "../types";

export const DEFAULT_STATUS_MAPPING: StatusMappingConfig = {
  todo: ["todo", "to-do", "open", "backlog", "queued", "pending", "new"],
  in_progress: [
    "in-progress",
    "in_progress",
    "in progress",
    "doing",
    "active",
    "running",
    "wip",
    "working",
  ],
  review: [
    "review",
    "needs-review",
    "needs_review",
    "needs review",
    "waiting",
    "qa",
    "verify",
    "approval",
  ],
  blocked: ["blocked", "stuck", "error", "failed", "on-hold", "paused"],
  done: ["done", "completed", "complete", "closed", "resolved", "shipped"],
};

export const DEFAULT_SETTINGS: VaultAgentHubSettings = {
  taskFolders: ["Agents/Tasks", "Tasks"],
  outputFolders: ["Agents/Outputs", "Agents"],
  statusJsonPath: "Agents/agent-status.json",
  autoRefresh: true,
  refreshDebounceMs: 400,
  recentOutputsLimit: 12,
  recentWindowDays: 7,
  statusMapping: {
    todo: [...DEFAULT_STATUS_MAPPING.todo],
    in_progress: [...DEFAULT_STATUS_MAPPING.in_progress],
    review: [...DEFAULT_STATUS_MAPPING.review],
    blocked: [...DEFAULT_STATUS_MAPPING.blocked],
    done: [...DEFAULT_STATUS_MAPPING.done],
  },
};

export function sanitizeRelativeFolder(raw: string): string {
  const trimmed = raw.trim().replace(/\\/g, "/");
  let start = 0;
  let end = trimmed.length;
  while (start < end && trimmed.charAt(start) === "/") {
    start += 1;
  }
  while (end > start && trimmed.charAt(end - 1) === "/") {
    end -= 1;
  }
  return trimmed.slice(start, end);
}

export function parseFolderList(input: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of input.split(/[\n,]+/)) {
    const cleaned = sanitizeRelativeFolder(part);
    if (cleaned.length > 0 && !seen.has(cleaned)) {
      seen.add(cleaned);
      result.push(cleaned);
    }
  }
  return result;
}

export function formatFolderList(folders: readonly string[]): string {
  return folders.join(", ");
}

export function parseAliasList(input: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of input.split(/[\n,]+/)) {
    const cleaned = part.trim().toLowerCase();
    if (cleaned.length > 0 && !seen.has(cleaned)) {
      seen.add(cleaned);
      result.push(cleaned);
    }
  }
  return result;
}

export function formatAliasList(aliases: readonly string[]): string {
  return aliases.join(", ");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readStringArray(value: unknown, fallback: readonly string[]): string[] {
  if (!Array.isArray(value)) {
    return [...fallback];
  }
  const items: string[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (typeof entry === "string") {
      const cleaned = sanitizeRelativeFolder(entry);
      if (cleaned.length > 0 && !seen.has(cleaned)) {
        seen.add(cleaned);
        items.push(cleaned);
      }
    }
  }
  return items;
}

function readAliasArray(value: unknown, fallback: readonly string[]): string[] {
  if (!Array.isArray(value)) {
    return [...fallback];
  }
  const items: string[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (typeof entry === "string") {
      const cleaned = entry.trim().toLowerCase();
      if (cleaned.length > 0 && !seen.has(cleaned)) {
        seen.add(cleaned);
        items.push(cleaned);
      }
    }
  }
  return items.length > 0 ? items : [...fallback];
}

function clampNumber(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return fallback;
  }
  return Math.min(max, Math.max(min, Math.round(value)));
}

export function createDefaultSettings(): VaultAgentHubSettings {
  return {
    taskFolders: [...DEFAULT_SETTINGS.taskFolders],
    outputFolders: [...DEFAULT_SETTINGS.outputFolders],
    statusJsonPath: DEFAULT_SETTINGS.statusJsonPath,
    autoRefresh: DEFAULT_SETTINGS.autoRefresh,
    refreshDebounceMs: DEFAULT_SETTINGS.refreshDebounceMs,
    recentOutputsLimit: DEFAULT_SETTINGS.recentOutputsLimit,
    recentWindowDays: DEFAULT_SETTINGS.recentWindowDays,
    statusMapping: {
      todo: [...DEFAULT_STATUS_MAPPING.todo],
      in_progress: [...DEFAULT_STATUS_MAPPING.in_progress],
      review: [...DEFAULT_STATUS_MAPPING.review],
      blocked: [...DEFAULT_STATUS_MAPPING.blocked],
      done: [...DEFAULT_STATUS_MAPPING.done],
    },
  };
}

export function normalizeSettings(raw: unknown): VaultAgentHubSettings {
  const defaults = createDefaultSettings();
  if (!isRecord(raw)) {
    return defaults;
  }

  const rawMapping = isRecord(raw.statusMapping) ? raw.statusMapping : {};
  const statusKeys: TaskStatusCategory[] = [
    "todo",
    "in_progress",
    "review",
    "blocked",
    "done",
  ];
  const statusMapping: StatusMappingConfig = {
    todo: [...defaults.statusMapping.todo],
    in_progress: [...defaults.statusMapping.in_progress],
    review: [...defaults.statusMapping.review],
    blocked: [...defaults.statusMapping.blocked],
    done: [...defaults.statusMapping.done],
  };

  for (const key of statusKeys) {
    statusMapping[key] = readAliasArray(rawMapping[key], defaults.statusMapping[key]);
  }

  return Object.assign({}, defaults, {
    taskFolders:
      raw.taskFolders !== undefined
        ? readStringArray(raw.taskFolders, defaults.taskFolders)
        : defaults.taskFolders,
    outputFolders:
      raw.outputFolders !== undefined
        ? readStringArray(raw.outputFolders, defaults.outputFolders)
        : defaults.outputFolders,
    statusJsonPath:
      typeof raw.statusJsonPath === "string"
        ? sanitizeRelativeFolder(raw.statusJsonPath)
        : defaults.statusJsonPath,
    autoRefresh:
      typeof raw.autoRefresh === "boolean" ? raw.autoRefresh : defaults.autoRefresh,
    refreshDebounceMs: clampNumber(
      raw.refreshDebounceMs,
      defaults.refreshDebounceMs,
      100,
      5000,
    ),
    recentOutputsLimit: clampNumber(
      raw.recentOutputsLimit,
      defaults.recentOutputsLimit,
      3,
      50,
    ),
    recentWindowDays: clampNumber(
      raw.recentWindowDays,
      defaults.recentWindowDays,
      1,
      90,
    ),
    statusMapping,
  });
}
