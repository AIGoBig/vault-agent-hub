import {
  DEFAULT_EXCLUDED_FOLDER_PATTERNS,
  DEFAULT_PLACEHOLDER_OUTPUT_FOLDERS,
  DEFAULT_PLACEHOLDER_TASK_FOLDERS,
  sanitizeRelativeFolder,
} from "../settings/defaults";
import type {
  AgentTaskItem,
  TaskStatusCategory,
} from "../types";

const DATE_NAMED_NOTE_RE = /^\d{4}[-_]?\d{2}[-_]?\d{2}(?:\.md)?$/i;
const ASCII_ONLY_RE = /^[\x20-\x7e]+$/;
const INLINE_AGENT_TOKEN_RE = /(?:^|\s)(?:harness|agent)\s*:\s*[A-Za-z0-9_/-]+/i;
const AGENT_HEADING_RE =
  /\b(?:ai|agent|agents|harness|harnesses|automation|llm|bot|bots)\b/i;

const GENERIC_AGENT_EXACT_TAGS = new Set([
  "agent",
  "agents",
  "ai",
  "bot",
  "bots",
  "llm",
  "automation",
  "router-task",
  "agent-task",
  "ai-task",
  "harness",
]);

const GENERIC_AGENT_TAG_PREFIXES = [
  "agent/",
  "agents/",
  "ai/",
  "harness/",
  "bot/",
  "llm/",
  "automation/",
];

const TASK_FOLDER_SIGNAL_TOKENS = new Set([
  "agent",
  "agents",
  "agentdashboard",
  "task",
  "tasks",
  "tasknotes",
  "queue",
  "queues",
  "workflow",
  "workflows",
  "todo",
  "todos",
  "ai",
  "kanban",
  "backlog",
  "sprint",
]);

const OUTPUT_FOLDER_SIGNAL_TOKENS = new Set([
  "output",
  "outputs",
  "report",
  "reports",
  "summary",
  "summaries",
  "deliverable",
  "deliverables",
  "artifact",
  "artifacts",
  "digest",
  "digests",
  "brief",
  "briefs",
  "dashboard",
  "dashboards",
  "agent",
  "agents",
  "agentdashboard",
  "result",
  "results",
  "review",
  "reviews",
  "research",
  "analysis",
  "产出",
  "报告",
  "总结",
  "交付",
  "看板",
]);

const DAILY_NOISE_PATTERNS = new Set([
  "daily",
  "dailynote",
  "dailynotes",
  "journal",
  "diary",
  "日记",
]);

const ARCHIVE_NOISE_PATTERNS = new Set([
  "archive",
  "archived",
  "backup",
  "backups",
  "snapshot",
  "snapshots",
  "归档",
  "备份",
  "快照",
  "历史快照",
]);

const CHAT_NOISE_PATTERNS = new Set([
  "conversation",
  "conversations",
  "chat",
  "chats",
  "对话",
  "聊天",
]);

const TEMPLATE_NOISE_PATTERNS = new Set(["template", "templates", "模板"]);

const LOG_NOISE_PATTERNS = new Set(["log", "logs", "日志"]);

const UTILITY_NOISE_PATTERNS = new Set([
  "inbox",
  "trash",
  "clippings",
  "extras",
]);

export const DEFAULT_KANBAN_COLUMN_LIMIT = 12;
export const DEFAULT_DONE_COLUMN_LIMIT = 6;
export const KANBAN_COLUMN_PAGE_STEP = 12;

export interface PaginatedSlice<T> {
  visible: T[];
  total: number;
  remaining: number;
  nextIncrement: number;
}

function stripLeadingHash(tag: string): string {
  let index = 0;
  while (index < tag.length && tag.charAt(index) === "#") {
    index += 1;
  }
  return tag.slice(index).trim().toLowerCase();
}

function splitPathTokens(segment: string): string[] {
  return segment
    .toLowerCase()
    .split(/[-_\s.]+/)
    .filter((token) => token.length > 0);
}

export function isDateNamedNote(basenameOrPath: string): boolean {
  const cleaned = basenameOrPath.trim().replace(/\\/g, "/");
  if (!cleaned) {
    return false;
  }
  const slashIndex = cleaned.lastIndexOf("/");
  const leaf = slashIndex >= 0 ? cleaned.slice(slashIndex + 1) : cleaned;
  return DATE_NAMED_NOTE_RE.test(leaf);
}

export function matchExcludedFolderPattern(
  folderPath: string,
  patterns: readonly string[] = DEFAULT_EXCLUDED_FOLDER_PATTERNS,
): string | null {
  const normalizedFolder = sanitizeRelativeFolder(folderPath).toLowerCase();
  if (!normalizedFolder || patterns.length === 0) {
    return null;
  }

  const segments = normalizedFolder.split("/").filter((s) => s.length > 0);
  const segmentTokenSets = segments.map((segment) => ({
    segment,
    tokens: new Set(splitPathTokens(segment)),
  }));

  for (const rawPattern of patterns) {
    const pattern = sanitizeRelativeFolder(rawPattern).toLowerCase();
    if (!pattern) {
      continue;
    }

    if (pattern.includes("/")) {
      if (
        normalizedFolder === pattern ||
        normalizedFolder.startsWith(`${pattern}/`) ||
        normalizedFolder.endsWith(`/${pattern}`) ||
        normalizedFolder.includes(`/${pattern}/`)
      ) {
        return pattern;
      }
      continue;
    }

    const isAscii = ASCII_ONLY_RE.test(pattern);
    for (const entry of segmentTokenSets) {
      if (entry.segment === pattern || entry.tokens.has(pattern)) {
        return pattern;
      }
      if (!isAscii && entry.segment.includes(pattern)) {
        return pattern;
      }
    }
  }

  return null;
}

export function classifyNoisePatternReason(matchedPattern: string): string {
  const token = matchedPattern.trim().toLowerCase();
  if (!token) {
    return "";
  }
  if (DAILY_NOISE_PATTERNS.has(token)) {
    return "Daily notes";
  }
  if (ARCHIVE_NOISE_PATTERNS.has(token)) {
    return "Archive or snapshot";
  }
  if (CHAT_NOISE_PATTERNS.has(token)) {
    return "Chat logs";
  }
  if (TEMPLATE_NOISE_PATTERNS.has(token)) {
    return "Templates";
  }
  if (LOG_NOISE_PATTERNS.has(token)) {
    return "Logs";
  }
  if (UTILITY_NOISE_PATTERNS.has(token)) {
    return "Inbox or utility";
  }
  return "Excluded folder";
}

export function hasTaskOrAgentFolderNameSignal(folderPath: string): boolean {
  const normalized = sanitizeRelativeFolder(folderPath).toLowerCase();
  if (!normalized) {
    return false;
  }
  for (const segment of normalized.split("/")) {
    if (TASK_FOLDER_SIGNAL_TOKENS.has(segment)) {
      return true;
    }
    for (const token of splitPathTokens(segment)) {
      if (TASK_FOLDER_SIGNAL_TOKENS.has(token)) {
        return true;
      }
    }
  }
  return false;
}

export function hasOutputFolderNameSignal(folderPath: string): boolean {
  const normalized = sanitizeRelativeFolder(folderPath).toLowerCase();
  if (!normalized) {
    return false;
  }
  for (const segment of normalized.split("/")) {
    if (OUTPUT_FOLDER_SIGNAL_TOKENS.has(segment)) {
      return true;
    }
    for (const token of splitPathTokens(segment)) {
      if (OUTPUT_FOLDER_SIGNAL_TOKENS.has(token)) {
        return true;
      }
    }
    for (const signal of OUTPUT_FOLDER_SIGNAL_TOKENS) {
      if (!ASCII_ONLY_RE.test(signal) && segment.includes(signal)) {
        return true;
      }
    }
  }
  return false;
}

export function isAgentTag(rawTag: string): boolean {
  const normalized = stripLeadingHash(rawTag);
  if (!normalized) {
    return false;
  }
  if (GENERIC_AGENT_EXACT_TAGS.has(normalized)) {
    return true;
  }
  for (const prefix of GENERIC_AGENT_TAG_PREFIXES) {
    if (normalized.startsWith(prefix)) {
      return true;
    }
  }
  return false;
}

export function hasAnyAgentTag(tags: readonly string[]): boolean {
  for (const tag of tags) {
    if (isAgentTag(tag)) {
      return true;
    }
  }
  return false;
}

export function hasAgentFrontmatterSignal(
  frontmatter: Record<string, unknown> | undefined,
): boolean {
  if (!frontmatter) {
    return false;
  }
  const fields = [
    frontmatter.harness,
    frontmatter.agent,
    frontmatter.model,
    frontmatter.effort,
  ];
  for (const value of fields) {
    if (typeof value === "string" && value.trim().length > 0) {
      return true;
    }
  }
  return false;
}

export function hasNoteAgentSignal(
  frontmatter: Record<string, unknown> | undefined,
  tags: readonly string[],
): boolean {
  return hasAgentFrontmatterSignal(frontmatter) || hasAnyAgentTag(tags);
}

export function isAgentHeading(headingText: string): boolean {
  const trimmed = headingText.trim();
  if (!trimmed) {
    return false;
  }
  return AGENT_HEADING_RE.test(trimmed);
}

export function hasInlineAgentCheckboxSignal(lineText: string): boolean {
  if (INLINE_AGENT_TOKEN_RE.test(lineText)) {
    return true;
  }
  const tagRe = /(?:^|\s)#([A-Za-z0-9_/-]+)/g;
  let match = tagRe.exec(lineText);
  while (match !== null) {
    if (isAgentTag(match[1])) {
      return true;
    }
    match = tagRe.exec(lineText);
  }
  return false;
}

export function isAgentTask(task: AgentTaskItem): boolean {
  if (task.hasAgentSignal === true) {
    return true;
  }
  if (
    task.harness.trim().length > 0 ||
    task.agent.trim().length > 0 ||
    task.model.trim().length > 0 ||
    task.effort.trim().length > 0
  ) {
    return true;
  }
  return hasAnyAgentTag(task.tags);
}

export function hasExcludedTag(
  tags: readonly string[],
  excludedTags: readonly string[],
): boolean {
  if (tags.length === 0 || excludedTags.length === 0) {
    return false;
  }
  const normalizedExcluded = excludedTags
    .map((entry) => stripLeadingHash(entry))
    .filter((entry) => entry.length > 0);
  if (normalizedExcluded.length === 0) {
    return false;
  }

  for (const rawTag of tags) {
    const tag = stripLeadingHash(rawTag);
    if (!tag) {
      continue;
    }
    for (const blocked of normalizedExcluded) {
      if (tag === blocked || tag.startsWith(`${blocked}/`)) {
        return true;
      }
    }
  }
  return false;
}

export function shouldIgnoreNotePath(
  folderPath: string,
  basename: string,
  ignoreDailyAndArchiveNotes: boolean,
  excludedFolderPatterns: readonly string[],
): boolean {
  if (!ignoreDailyAndArchiveNotes) {
    return false;
  }
  if (isDateNamedNote(basename)) {
    return true;
  }
  return matchExcludedFolderPattern(folderPath, excludedFolderPatterns) !== null;
}

function cleanPlaceholderFolders(
  selectedFolders: readonly string[],
  existingFoldersSet: ReadonlySet<string>,
  placeholders: readonly string[],
): string[] {
  const placeholderSet = new Set(
    placeholders.map((folder) => sanitizeRelativeFolder(folder)),
  );
  const cleaned: string[] = [];
  const seen = new Set<string>();

  for (const raw of selectedFolders) {
    const folder = sanitizeRelativeFolder(raw);
    if (!folder || seen.has(folder)) {
      continue;
    }
    seen.add(folder);
    cleaned.push(folder);
  }

  const hasExistingRealFolder = cleaned.some((folder) =>
    existingFoldersSet.has(folder),
  );
  if (!hasExistingRealFolder) {
    return cleaned;
  }

  return cleaned.filter(
    (folder) => existingFoldersSet.has(folder) || !placeholderSet.has(folder),
  );
}

export function cleanPlaceholderTaskFolders(
  selectedFolders: readonly string[],
  existingFoldersSet: ReadonlySet<string>,
): string[] {
  return cleanPlaceholderFolders(
    selectedFolders,
    existingFoldersSet,
    DEFAULT_PLACEHOLDER_TASK_FOLDERS,
  );
}

export function cleanPlaceholderOutputFolders(
  selectedFolders: readonly string[],
  existingFoldersSet: ReadonlySet<string>,
): string[] {
  return cleanPlaceholderFolders(
    selectedFolders,
    existingFoldersSet,
    DEFAULT_PLACEHOLDER_OUTPUT_FOLDERS,
  );
}

export interface KanbanColumnPartition {
  visibleColumns: TaskStatusCategory[];
  hiddenEmptyColumns: TaskStatusCategory[];
  emptyColumns: TaskStatusCategory[];
  countsByStatus: Record<TaskStatusCategory, number>;
}

export function partitionKanbanColumns(
  columns: readonly TaskStatusCategory[],
  tasks: readonly Pick<AgentTaskItem, "status">[],
  hideEmpty: boolean,
): KanbanColumnPartition {
  const countsByStatus: Record<TaskStatusCategory, number> = {
    todo: 0,
    in_progress: 0,
    review: 0,
    blocked: 0,
    done: 0,
  };

  for (const task of tasks) {
    countsByStatus[task.status] += 1;
  }

  if (columns.length <= 1) {
    return {
      visibleColumns: [...columns],
      hiddenEmptyColumns: [],
      emptyColumns: columns.filter((status) => countsByStatus[status] === 0),
      countsByStatus,
    };
  }

  const nonEmptyColumns = columns.filter(
    (status) => countsByStatus[status] > 0,
  );
  const emptyColumns = columns.filter((status) => countsByStatus[status] === 0);

  if (hideEmpty && nonEmptyColumns.length > 0 && emptyColumns.length > 0) {
    return {
      visibleColumns: nonEmptyColumns,
      hiddenEmptyColumns: emptyColumns,
      emptyColumns,
      countsByStatus,
    };
  }

  return {
    visibleColumns: [...columns],
    hiddenEmptyColumns: [],
    emptyColumns,
    countsByStatus,
  };
}

export interface InactiveFolderChipEntry {
  folder: string;
  reason: "filtered" | "missing";
}

export interface PartitionedFolderChips {
  activeFolders: string[];
  inactiveFolders: InactiveFolderChipEntry[];
}

export function partitionConfiguredFolders(
  folders: readonly string[],
  folderExists: (folder: string) => boolean,
  ignoreDailyAndArchiveNotes: boolean,
  excludedFolderPatterns: readonly string[],
): PartitionedFolderChips {
  const activeFolders: string[] = [];
  const inactiveFolders: InactiveFolderChipEntry[] = [];

  for (const folder of folders) {
    const isNoiseFiltered =
      ignoreDailyAndArchiveNotes &&
      matchExcludedFolderPattern(folder, excludedFolderPatterns) !== null;
    if (isNoiseFiltered) {
      inactiveFolders.push({ folder, reason: "filtered" });
      continue;
    }
    if (!folderExists(folder)) {
      inactiveFolders.push({ folder, reason: "missing" });
      continue;
    }
    activeFolders.push(folder);
  }

  return { activeFolders, inactiveFolders };
}

export function removeFoldersFromList(
  folders: readonly string[],
  foldersToRemove: readonly string[],
): string[] {
  const removalSet = new Set(
    foldersToRemove
      .map((folder) => sanitizeRelativeFolder(folder))
      .filter((folder) => folder.length > 0),
  );
  if (removalSet.size === 0) {
    return [...folders];
  }
  return folders.filter(
    (folder) => !removalSet.has(sanitizeRelativeFolder(folder)),
  );
}

export function getNextTaskStatus(
  status: TaskStatusCategory,
): TaskStatusCategory | null {
  switch (status) {
    case "todo":
      return "in_progress";
    case "in_progress":
      return "review";
    case "review":
      return "done";
    case "blocked":
      return "in_progress";
    case "done":
      return null;
  }
}

export function getDefaultColumnLimit(status: TaskStatusCategory): number {
  return status === "done"
    ? DEFAULT_DONE_COLUMN_LIMIT
    : DEFAULT_KANBAN_COLUMN_LIMIT;
}

export function paginateItems<T>(
  items: readonly T[],
  limit: number,
  step: number = KANBAN_COLUMN_PAGE_STEP,
): PaginatedSlice<T> {
  const safeLimit = Math.max(1, limit);
  const total = items.length;
  const visible = items.slice(0, safeLimit);
  const remaining = Math.max(0, total - visible.length);
  return {
    visible,
    total,
    remaining,
    nextIncrement: Math.min(step, remaining),
  };
}

export function removeFolderFromList(
  folders: readonly string[],
  folderToRemove: string,
): string[] {
  const target = sanitizeRelativeFolder(folderToRemove);
  return folders.filter((folder) => sanitizeRelativeFolder(folder) !== target);
}

/**
 * Pick a column count that fills rows as evenly as possible so the last row of
 * a card grid never leaves a large empty gap (e.g. 6 cards at max 4 columns
 * renders as 3 + 3 instead of 4 + 2).
 */
export function computeBalancedColumns(
  count: number,
  maxColumns: number,
  minColumns = 1,
): number {
  const max = Math.max(1, Math.floor(maxColumns));
  const min = Math.min(max, Math.max(1, Math.floor(minColumns)));
  if (!Number.isFinite(count) || count <= 0) {
    return min;
  }
  const rows = Math.ceil(count / max);
  const balanced = Math.ceil(count / rows);
  return Math.min(max, Math.max(min, balanced));
}
