import type {
  BoardViewMode,
  CheckboxFilterMode,
  EffortLevel,
  HarnessProfile,
  StatusMappingConfig,
  TaskScopeMode,
  TaskStatusCategory,
  VaultAgentHubSettings,
} from "../types";

export const DEFAULT_EXCLUDED_FOLDER_PATTERNS: readonly string[] = [
  "daily",
  "dailynote",
  "dailynotes",
  "journal",
  "diary",
  "archive",
  "archived",
  "backup",
  "backups",
  "snapshot",
  "snapshots",
  "template",
  "templates",
  "conversation",
  "conversations",
  "chat",
  "chats",
  "log",
  "logs",
  "inbox",
  "trash",
  "clippings",
  "extras",
  "日记",
  "日志",
  "归档",
  "备份",
  "快照",
  "历史快照",
  "模板",
  "对话",
  "聊天",
];

export const DEFAULT_EXCLUDED_TAGS: readonly string[] = [];

export const DEFAULT_PLACEHOLDER_TASK_FOLDERS: readonly string[] = [
  "Agents/Tasks",
  "Tasks",
];

export const DEFAULT_PLACEHOLDER_OUTPUT_FOLDERS: readonly string[] = [
  "Agents/Outputs",
  "Agents",
];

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

export const DEFAULT_HARNESSES: readonly HarnessProfile[] = [
  {
    id: "orca",
    name: "Orca",
    enabled: true,
    defaultModel: "",
    defaultEffort: "high",
    cliTemplate:
      "orca orchestration worker-start --agent {{harness}} --spec {{prompt}}",
    aliases: ["orca", "orca-worker", "orca-bot"],
  },
  {
    id: "codex",
    name: "Codex",
    enabled: true,
    defaultModel: "gpt-5.3-codex",
    defaultEffort: "high",
    cliTemplate: "codex exec --model {{model}} {{prompt}}",
    aliases: ["codex", "codex-cli", "openai-codex"],
  },
  {
    id: "antigravity",
    name: "Antigravity",
    enabled: true,
    defaultModel: "",
    defaultEffort: "high",
    cliTemplate: "agy --model {{model}} {{prompt}}",
    aliases: ["antigravity", "agy", "gemini"],
  },
  {
    id: "cursor",
    name: "Cursor",
    enabled: true,
    defaultModel: "",
    defaultEffort: "medium",
    cliTemplate: "cursor-agent --model {{model}} {{prompt}}",
    aliases: ["cursor", "cursor-agent"],
  },
  {
    id: "claude-code",
    name: "Claude Code",
    enabled: true,
    defaultModel: "claude-sonnet-4",
    defaultEffort: "high",
    cliTemplate: "claude -p {{prompt}} --model {{model}}",
    aliases: ["claude-code", "claude", "claude code"],
  },
  {
    id: "grok",
    name: "Grok CLI",
    enabled: true,
    defaultModel: "",
    defaultEffort: "medium",
    cliTemplate: "grok --model {{model}} {{prompt}}",
    aliases: ["grok", "grok-cli", "grok cli"],
  },
  {
    id: "opencode",
    name: "OpenCode",
    enabled: true,
    defaultModel: "",
    defaultEffort: "medium",
    cliTemplate: "opencode run --model {{model}} {{prompt}}",
    aliases: ["opencode", "open-code"],
  },
  {
    id: "dsh",
    name: "DeepSeek Harness",
    enabled: true,
    defaultModel: "",
    defaultEffort: "medium",
    cliTemplate:
      "dsh run --model {{model}} --effort {{effort}} {{prompt}}",
    aliases: ["dsh", "deepseek", "deepseek-harness", "deepseek harness"],
  },
  {
    id: "openclaw",
    name: "OpenClaw",
    enabled: true,
    defaultModel: "",
    defaultEffort: "medium",
    cliTemplate: "openclaw run --model {{model}} {{prompt}}",
    aliases: ["openclaw", "open-claw"],
  },
];

export function cloneDefaultHarnesses(): HarnessProfile[] {
  return DEFAULT_HARNESSES.map((item) => ({
    id: item.id,
    name: item.name,
    enabled: item.enabled,
    defaultModel: item.defaultModel,
    defaultEffort: item.defaultEffort,
    cliTemplate: item.cliTemplate,
    aliases: [...item.aliases],
  }));
}

export const DEFAULT_SETTINGS: VaultAgentHubSettings = {
  taskFolders: ["Agents/Tasks", "Tasks"],
  outputFolders: ["Agents/Outputs", "Agents"],
  statusJsonPath: "Agents/agent-status.json",
  defaultViewMode: "board",
  includeCheckboxTasks: true,
  checkboxFilterMode: "agent-only",
  taskScopeMode: "all",
  runtimeCollapsed: false,
  ignoreDailyAndArchiveNotes: true,
  excludedFolderPatterns: [...DEFAULT_EXCLUDED_FOLDER_PATTERNS],
  excludedTags: [...DEFAULT_EXCLUDED_TAGS],
  autoRefresh: true,
  refreshDebounceMs: 400,
  recentOutputsLimit: 12,
  recentWindowDays: 7,
  harnesses: cloneDefaultHarnesses(),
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

export function sanitizeHarnessId(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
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

export function parsePatternList(input: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of input.split(/[\n,]+/)) {
    const cleaned = sanitizeRelativeFolder(part).toLowerCase();
    if (cleaned.length > 0 && !seen.has(cleaned)) {
      seen.add(cleaned);
      result.push(cleaned);
    }
  }
  return result;
}

export function formatPatternList(patterns: readonly string[]): string {
  return patterns.join(", ");
}

export function parseTagList(input: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of input.split(/[\n,]+/)) {
    const cleaned = part.trim().replace(/^#+/, "").trim().toLowerCase();
    if (cleaned.length > 0 && !seen.has(cleaned)) {
      seen.add(cleaned);
      result.push(cleaned);
    }
  }
  return result;
}

export function formatTagList(tags: readonly string[]): string {
  return tags.join(", ");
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

function readEffortLevel(value: unknown, fallback: EffortLevel): EffortLevel {
  if (typeof value === "string") {
    const normalized = value.trim().toLowerCase();
    if (normalized === "low" || normalized === "medium" || normalized === "high") {
      return normalized;
    }
  }
  return fallback;
}

function readViewMode(value: unknown, fallback: BoardViewMode): BoardViewMode {
  if (value === "board" || value === "list") {
    return value;
  }
  return fallback;
}

function readCheckboxFilterMode(
  value: unknown,
  fallback: CheckboxFilterMode,
): CheckboxFilterMode {
  if (value === "agent-only" || value === "all") {
    return value;
  }
  return fallback;
}

function readTaskScopeMode(
  value: unknown,
  fallback: TaskScopeMode,
): TaskScopeMode {
  if (value === "agent-first" || value === "all") {
    return value;
  }
  return fallback;
}

function readPatternArray(
  value: unknown,
  fallback: readonly string[],
): string[] {
  if (!Array.isArray(value)) {
    return [...fallback];
  }
  const items: string[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (typeof entry === "string") {
      const cleaned = sanitizeRelativeFolder(entry).toLowerCase();
      if (cleaned.length > 0 && !seen.has(cleaned)) {
        seen.add(cleaned);
        items.push(cleaned);
      }
    }
  }
  return items;
}

function readTagArray(value: unknown, fallback: readonly string[]): string[] {
  if (!Array.isArray(value)) {
    return [...fallback];
  }
  const items: string[] = [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (typeof entry === "string") {
      const cleaned = entry.trim().replace(/^#+/, "").trim().toLowerCase();
      if (cleaned.length > 0 && !seen.has(cleaned)) {
        seen.add(cleaned);
        items.push(cleaned);
      }
    }
  }
  return items;
}

function readHarnessArray(value: unknown): HarnessProfile[] {
  if (!Array.isArray(value)) {
    return cloneDefaultHarnesses();
  }

  const defaultsById = new Map<string, HarnessProfile>();
  for (const profile of DEFAULT_HARNESSES) {
    defaultsById.set(profile.id, profile);
  }

  const seen = new Set<string>();
  const result: HarnessProfile[] = [];

  for (const entry of value) {
    if (!isRecord(entry)) {
      continue;
    }
    const rawId =
      typeof entry.id === "string"
        ? entry.id
        : typeof entry.name === "string"
          ? entry.name
          : "";
    const id = sanitizeHarnessId(rawId);
    if (!id || seen.has(id)) {
      continue;
    }
    seen.add(id);

    const base = defaultsById.get(id);
    const name =
      typeof entry.name === "string" && entry.name.trim().length > 0
        ? entry.name.trim()
        : base?.name ?? id;
    const enabled =
      typeof entry.enabled === "boolean"
        ? entry.enabled
        : base?.enabled ?? true;
    const defaultModel =
      typeof entry.defaultModel === "string"
        ? entry.defaultModel.trim()
        : base?.defaultModel ?? "";
    const defaultEffort = readEffortLevel(
      entry.defaultEffort,
      base?.defaultEffort ?? "medium",
    );
    const cliTemplate =
      typeof entry.cliTemplate === "string" && entry.cliTemplate.trim().length > 0
        ? entry.cliTemplate.trim()
        : base?.cliTemplate ?? `${id} {{prompt}}`;
    const aliases = readAliasArray(
      entry.aliases,
      base?.aliases ?? [id, name.toLowerCase()],
    );

    result.push({
      id,
      name,
      enabled,
      defaultModel,
      defaultEffort,
      cliTemplate,
      aliases,
    });
  }

  return result.length > 0 ? result : cloneDefaultHarnesses();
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
    defaultViewMode: DEFAULT_SETTINGS.defaultViewMode,
    includeCheckboxTasks: DEFAULT_SETTINGS.includeCheckboxTasks,
    checkboxFilterMode: DEFAULT_SETTINGS.checkboxFilterMode,
    taskScopeMode: DEFAULT_SETTINGS.taskScopeMode,
    runtimeCollapsed: DEFAULT_SETTINGS.runtimeCollapsed,
    ignoreDailyAndArchiveNotes: DEFAULT_SETTINGS.ignoreDailyAndArchiveNotes,
    excludedFolderPatterns: [...DEFAULT_EXCLUDED_FOLDER_PATTERNS],
    excludedTags: [...DEFAULT_EXCLUDED_TAGS],
    autoRefresh: DEFAULT_SETTINGS.autoRefresh,
    refreshDebounceMs: DEFAULT_SETTINGS.refreshDebounceMs,
    recentOutputsLimit: DEFAULT_SETTINGS.recentOutputsLimit,
    recentWindowDays: DEFAULT_SETTINGS.recentWindowDays,
    harnesses: cloneDefaultHarnesses(),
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
    defaultViewMode: readViewMode(raw.defaultViewMode, defaults.defaultViewMode),
    includeCheckboxTasks:
      typeof raw.includeCheckboxTasks === "boolean"
        ? raw.includeCheckboxTasks
        : defaults.includeCheckboxTasks,
    checkboxFilterMode: readCheckboxFilterMode(
      raw.checkboxFilterMode,
      defaults.checkboxFilterMode,
    ),
    taskScopeMode: readTaskScopeMode(
      raw.taskScopeMode,
      defaults.taskScopeMode,
    ),
    runtimeCollapsed:
      typeof raw.runtimeCollapsed === "boolean"
        ? raw.runtimeCollapsed
        : defaults.runtimeCollapsed,
    ignoreDailyAndArchiveNotes:
      typeof raw.ignoreDailyAndArchiveNotes === "boolean"
        ? raw.ignoreDailyAndArchiveNotes
        : defaults.ignoreDailyAndArchiveNotes,
    excludedFolderPatterns:
      raw.excludedFolderPatterns !== undefined
        ? readPatternArray(
            raw.excludedFolderPatterns,
            defaults.excludedFolderPatterns,
          )
        : defaults.excludedFolderPatterns,
    excludedTags:
      raw.excludedTags !== undefined
        ? readTagArray(raw.excludedTags, defaults.excludedTags)
        : defaults.excludedTags,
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
    harnesses:
      raw.harnesses !== undefined
        ? readHarnessArray(raw.harnesses)
        : defaults.harnesses,
    statusMapping,
  });
}
