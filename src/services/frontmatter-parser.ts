import { DEFAULT_HARNESSES, DEFAULT_STATUS_MAPPING } from "../settings/defaults";
import { sanitizeSafeUrl } from "./dispatch-kit";
import { normalizeEffort, resolveHarness } from "./harness-registry";
import {
  hasExcludedTag,
  hasNoteAgentSignal,
  isAgentTask,
} from "./task-filter";
import type {
  AgentOutputItem,
  AgentRunState,
  AgentTaskItem,
  BoardCounts,
  ExternalAgentStatusEntry,
  ExternalAgentStatusSnapshot,
  HarnessProfile,
  StatusFilter,
  StatusMappingConfig,
  TaskPriority,
  TaskScopeMode,
  TaskStatusCategory,
  VaultFileMeta,
} from "../types";

const STATUS_SORT_ORDER: Record<TaskStatusCategory, number> = {
  in_progress: 0,
  blocked: 1,
  review: 2,
  todo: 3,
  done: 4,
};

const PRIORITY_SORT_ORDER: Record<TaskPriority, number> = {
  high: 0,
  medium: 1,
  low: 2,
  none: 3,
};

const MS_PER_MINUTE = 60_000;
const MS_PER_HOUR = 3_600_000;
const MS_PER_DAY = 86_400_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeToken(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

function stripLeadingHash(tag: string): string {
  let index = 0;
  while (index < tag.length && tag.charAt(index) === "#") {
    index += 1;
  }
  return tag.slice(index).trim();
}

export function extractStringField(
  frontmatter: Record<string, unknown> | undefined,
  keys: readonly string[],
): string {
  if (!frontmatter) {
    return "";
  }
  for (const key of keys) {
    const value = frontmatter[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
    if (typeof value === "number" && Number.isFinite(value)) {
      return String(value);
    }
  }
  return "";
}

export function normalizeStatus(
  raw: unknown,
  mapping: StatusMappingConfig = DEFAULT_STATUS_MAPPING,
): TaskStatusCategory {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return "todo";
  }

  const normalized = normalizeToken(raw);
  const hyphenated = normalized.replace(/[\s_]+/g, "-");
  const spaced = normalized.replace(/[-_]+/g, " ");
  const candidates = [normalized, hyphenated, spaced];

  const categories: TaskStatusCategory[] = [
    "in_progress",
    "blocked",
    "review",
    "done",
    "todo",
  ];

  for (const category of categories) {
    const aliases = mapping[category];
    for (const alias of aliases) {
      const normalizedAlias = normalizeToken(alias);
      if (candidates.includes(normalizedAlias)) {
        return category;
      }
    }
  }

  return "todo";
}

export function statusCategoryToFrontmatterValue(
  status: TaskStatusCategory,
): string {
  switch (status) {
    case "todo":
      return "todo";
    case "in_progress":
      return "in-progress";
    case "review":
      return "needs-review";
    case "blocked":
      return "blocked";
    case "done":
      return "done";
  }
}

export function normalizePriority(raw: unknown): TaskPriority {
  if (typeof raw !== "string" && typeof raw !== "number") {
    return "none";
  }

  const token = normalizeToken(String(raw));
  if (
    token === "high" ||
    token === "urgent" ||
    token === "critical" ||
    token === "p0" ||
    token === "p1" ||
    token === "1"
  ) {
    return "high";
  }
  if (token === "medium" || token === "normal" || token === "p2" || token === "2") {
    return "medium";
  }
  if (token === "low" || token === "minor" || token === "p3" || token === "3") {
    return "low";
  }

  return "none";
}

export function parseTags(
  frontmatterTags: unknown,
  inlineTags: readonly string[] = [],
): string[] {
  const seen = new Set<string>();
  const tags: string[] = [];

  const addTag = (raw: string): void => {
    const cleaned = stripLeadingHash(raw);
    if (cleaned.length > 0) {
      const key = cleaned.toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        tags.push(cleaned);
      }
    }
  };

  if (Array.isArray(frontmatterTags)) {
    for (const entry of frontmatterTags) {
      if (typeof entry === "string") {
        addTag(entry);
      }
    }
  } else if (typeof frontmatterTags === "string") {
    for (const part of frontmatterTags.split(/[\s,]+/)) {
      addTag(part);
    }
  }

  for (const tag of inlineTags) {
    addTag(tag);
  }

  return tags;
}

export function parseTimestampMs(raw: unknown, fallbackMs: number): number {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw > 10_000_000_000 ? raw : raw * 1000;
  }
  if (raw instanceof Date && Number.isFinite(raw.getTime())) {
    return raw.getTime();
  }
  if (typeof raw === "string" && raw.trim().length > 0) {
    const parsed = Date.parse(raw.trim());
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return fallbackMs;
}

export function extractTaskFromMetadata(
  file: VaultFileMeta,
  frontmatter: Record<string, unknown> | undefined,
  mapping: StatusMappingConfig = DEFAULT_STATUS_MAPPING,
  inlineTags: readonly string[] = [],
  harnesses: readonly HarnessProfile[] = DEFAULT_HARNESSES,
): AgentTaskItem {
  const title = extractStringField(frontmatter, ["title", "name"]) || file.basename;
  const statusRaw = extractStringField(frontmatter, ["status", "state"]);
  const status = normalizeStatus(statusRaw, mapping);
  const rawHarness = extractStringField(frontmatter, ["harness"]);
  const agent = extractStringField(frontmatter, [
    "agent",
    "owner",
    "assignee",
    "runner",
  ]);
  const tags = parseTags(frontmatter?.tags ?? frontmatter?.tag, inlineTags);
  const resolvedHarness = resolveHarness(rawHarness, agent, harnesses, tags);
  const model = extractStringField(frontmatter, ["model"]);
  const effort = normalizeEffort(frontmatter?.effort);
  const priority = normalizePriority(frontmatter?.priority);
  const updatedMs = parseTimestampMs(
    frontmatter?.updated ??
      frontmatter?.updated_at ??
      frontmatter?.modified ??
      frontmatter?.dateModified,
    file.mtimeMs,
  );
  const summary = extractStringField(frontmatter, [
    "summary",
    "description",
    "next_step",
  ]);
  const hasAgentSignal =
    hasNoteAgentSignal(frontmatter, tags) ||
    resolvedHarness.id.length > 0 ||
    agent.length > 0 ||
    model.length > 0 ||
    effort.length > 0;

  return {
    id: file.path,
    source: "frontmatter",
    path: file.path,
    title,
    folder: file.folder,
    statusRaw: statusRaw || status,
    status,
    agent,
    harness: resolvedHarness.id,
    harnessLabel: resolvedHarness.label,
    model,
    effort,
    priority,
    updatedMs,
    summary,
    tags,
    hasAgentSignal,
  };
}

export function extractOutputFromMetadata(
  file: VaultFileMeta,
  frontmatter: Record<string, unknown> | undefined,
  inlineTags: readonly string[] = [],
  harnesses: readonly HarnessProfile[] = DEFAULT_HARNESSES,
): AgentOutputItem {
  const title = extractStringField(frontmatter, ["title", "name"]) || file.basename;
  const rawHarness = extractStringField(frontmatter, ["harness"]);
  const agent = extractStringField(frontmatter, [
    "agent",
    "author",
    "source_agent",
    "owner",
  ]);
  const tags = parseTags(frontmatter?.tags ?? frontmatter?.tag, inlineTags);
  const resolvedHarness = resolveHarness(rawHarness, agent, harnesses, tags);
  const model = extractStringField(frontmatter, ["model"]);
  const summary = extractStringField(frontmatter, ["summary", "description"]);

  return {
    path: file.path,
    title,
    folder: file.folder,
    agent,
    harness: resolvedHarness.id,
    harnessLabel: resolvedHarness.label,
    model,
    mtimeMs: file.mtimeMs,
    summary,
    tags,
  };
}

export function normalizeAgentRunState(raw: unknown): AgentRunState {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return "unknown";
  }
  const token = normalizeToken(raw).replace(/[\s_]+/g, "-");
  if (
    token === "running" ||
    token === "active" ||
    token === "working" ||
    token === "busy" ||
    token === "in-progress"
  ) {
    return "running";
  }
  if (
    token === "idle" ||
    token === "ready" ||
    token === "standby" ||
    token === "ok" ||
    token === "done"
  ) {
    return "idle";
  }
  if (
    token === "blocked" ||
    token === "waiting" ||
    token === "paused" ||
    token === "needs-input" ||
    token === "needs-you"
  ) {
    return "blocked";
  }
  if (
    token === "error" ||
    token === "failed" ||
    token === "offline" ||
    token === "crashed"
  ) {
    return "error";
  }
  return "unknown";
}

function parseSingleAgentEntry(
  rawEntry: unknown,
  fallbackName: string,
  harnesses: readonly HarnessProfile[],
): ExternalAgentStatusEntry | null {
  if (!isRecord(rawEntry)) {
    return null;
  }

  const name =
    extractStringField(rawEntry, ["name", "id", "agent"]) || fallbackName;
  if (!name) {
    return null;
  }

  const state = normalizeAgentRunState(rawEntry.state ?? rawEntry.status);
  const task = extractStringField(rawEntry, ["task", "currentTask", "current_task"]);
  const updatedAt = extractStringField(rawEntry, ["updatedAt", "updated_at", "updated"]);
  const parsedMs = updatedAt ? Date.parse(updatedAt) : Number.NaN;
  const updatedMs = Number.isFinite(parsedMs) ? parsedMs : null;
  const note = extractStringField(rawEntry, ["note", "message", "summary"]);
  const rawHarness = extractStringField(rawEntry, ["harness"]);
  const resolvedHarness = resolveHarness(rawHarness, name, harnesses);
  const model = extractStringField(rawEntry, ["model"]);
  const effort = normalizeEffort(rawEntry.effort);
  const rawUrl = extractStringField(rawEntry, ["sessionUrl", "session_url", "url"]);
  const sessionUrl = sanitizeSafeUrl(rawUrl);

  return {
    name,
    state,
    task,
    updatedAt,
    updatedMs,
    note,
    harness: resolvedHarness.id,
    model,
    effort,
    sessionUrl,
  };
}

export function parseExternalAgentStatusJson(
  rawText: string,
  sourcePath: string,
  harnesses: readonly HarnessProfile[] = DEFAULT_HARNESSES,
): ExternalAgentStatusSnapshot {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText) as unknown;
  } catch {
    return {
      sourcePath,
      schemaVersion: 1,
      exists: true,
      parseError: "Invalid JSON syntax in status file.",
      updatedAt: "",
      agents: [],
    };
  }

  const agents: ExternalAgentStatusEntry[] = [];
  let updatedAt = "";
  let schemaVersion = 1;

  if (Array.isArray(parsed)) {
    for (let i = 0; i < parsed.length; i += 1) {
      const entry = parseSingleAgentEntry(parsed[i], `Agent ${i + 1}`, harnesses);
      if (entry) {
        agents.push(entry);
      }
    }
  } else if (isRecord(parsed)) {
    updatedAt = extractStringField(parsed, ["updatedAt", "updated_at", "updated"]);
    if (typeof parsed.schemaVersion === "number" && parsed.schemaVersion >= 2) {
      schemaVersion = parsed.schemaVersion;
    } else if (typeof parsed.version === "number" && parsed.version >= 2) {
      schemaVersion = parsed.version;
    }
    const rawAgents = parsed.agents;
    if (Array.isArray(rawAgents)) {
      for (let i = 0; i < rawAgents.length; i += 1) {
        const entry = parseSingleAgentEntry(
          rawAgents[i],
          `Agent ${i + 1}`,
          harnesses,
        );
        if (entry) {
          agents.push(entry);
        }
      }
    } else if (isRecord(rawAgents)) {
      for (const [key, value] of Object.entries(rawAgents)) {
        const entry = parseSingleAgentEntry(value, key, harnesses);
        if (entry) {
          agents.push(entry);
        }
      }
    } else {
      return {
        sourcePath,
        schemaVersion,
        exists: true,
        parseError: "Expected an agents array or map in status file.",
        updatedAt,
        agents: [],
      };
    }
  } else {
    return {
      sourcePath,
      schemaVersion: 1,
      exists: true,
      parseError: "Expected a JSON object or array in status file.",
      updatedAt: "",
      agents: [],
    };
  }

  if (
    schemaVersion === 1 &&
    agents.some((entry) => entry.harness || entry.model || entry.effort || entry.sessionUrl)
  ) {
    schemaVersion = 2;
  }

  return {
    sourcePath,
    schemaVersion,
    exists: true,
    parseError: null,
    updatedAt,
    agents,
  };
}

export function filterAndSortTasks(
  tasks: readonly AgentTaskItem[],
  filter: StatusFilter,
  query: string,
  harnessFilter = "",
  scopeMode: TaskScopeMode = "all",
  excludedTags: readonly string[] = [],
): AgentTaskItem[] {
  const normalizedQuery = query.trim().toLowerCase();
  const normalizedHarness = harnessFilter.trim().toLowerCase();

  return tasks
    .filter((task) => {
      if (excludedTags.length > 0 && hasExcludedTag(task.tags, excludedTags)) {
        return false;
      }
      if (scopeMode === "agent-first" && !isAgentTask(task)) {
        return false;
      }
      if (filter !== "all" && task.status !== filter) {
        return false;
      }
      if (
        normalizedHarness.length > 0 &&
        task.harness.toLowerCase() !== normalizedHarness
      ) {
        return false;
      }
      if (normalizedQuery.length === 0) {
        return true;
      }
      const haystack = [
        task.title,
        task.agent,
        task.harness,
        task.harnessLabel,
        task.model,
        task.effort,
        task.summary,
        task.statusRaw,
        task.folder,
        task.tags.join(" "),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(normalizedQuery);
    })
    .sort((a, b) => {
      const statusDiff = STATUS_SORT_ORDER[a.status] - STATUS_SORT_ORDER[b.status];
      if (statusDiff !== 0) {
        return statusDiff;
      }
      const priorityDiff =
        PRIORITY_SORT_ORDER[a.priority] - PRIORITY_SORT_ORDER[b.priority];
      if (priorityDiff !== 0) {
        return priorityDiff;
      }
      return b.updatedMs - a.updatedMs;
    });
}

export function computeBoardCounts(
  tasks: readonly AgentTaskItem[],
  outputs: readonly AgentOutputItem[],
  nowMs: number,
  recentWindowDays: number,
): BoardCounts {
  let inProgress = 0;
  let todo = 0;
  let review = 0;
  let blocked = 0;
  let done = 0;

  for (const task of tasks) {
    switch (task.status) {
      case "in_progress":
        inProgress += 1;
        break;
      case "todo":
        todo += 1;
        break;
      case "review":
        review += 1;
        break;
      case "blocked":
        blocked += 1;
        break;
      case "done":
        done += 1;
        break;
    }
  }

  const cutoffMs = nowMs - Math.max(1, recentWindowDays) * MS_PER_DAY;
  let recentOutputs = 0;
  for (const output of outputs) {
    if (output.mtimeMs >= cutoffMs) {
      recentOutputs += 1;
    }
  }

  return {
    total: tasks.length,
    inProgress,
    todo,
    review,
    blocked,
    todoAndReview: todo + review,
    done,
    recentOutputs,
  };
}

export interface StatusDistributionSegment {
  status: TaskStatusCategory;
  label: string;
  count: number;
  percent: number;
}

export interface StatusDistributionSummary {
  total: number;
  donePercent: number;
  segments: StatusDistributionSegment[];
}

export function computeStatusDistribution(
  counts: Pick<BoardCounts, "done" | "inProgress" | "review" | "todo" | "blocked">,
): StatusDistributionSummary {
  const ordered: Array<{ status: TaskStatusCategory; count: number }> = [
    { status: "done", count: Math.max(0, counts.done) },
    { status: "in_progress", count: Math.max(0, counts.inProgress) },
    { status: "review", count: Math.max(0, counts.review) },
    { status: "todo", count: Math.max(0, counts.todo) },
    { status: "blocked", count: Math.max(0, counts.blocked) },
  ];

  const total = ordered.reduce((sum, item) => sum + item.count, 0);
  const segments: StatusDistributionSegment[] = ordered
    .filter((item) => item.count > 0)
    .map((item) => ({
      status: item.status,
      label: getStatusLabel(item.status),
      count: item.count,
      percent: total > 0 ? Math.round((item.count / total) * 100) : 0,
    }));

  const doneCount = Math.max(0, counts.done);
  return {
    total,
    donePercent: total > 0 ? Math.round((doneCount / total) * 100) : 0,
    segments,
  };
}

export function formatRelativeTime(
  timestampMs: number,
  nowMs: number = Date.now(),
): string {
  const diffMs = Math.max(0, nowMs - timestampMs);
  if (diffMs < MS_PER_MINUTE) {
    return "Just now";
  }
  if (diffMs < MS_PER_HOUR) {
    const minutes = Math.floor(diffMs / MS_PER_MINUTE);
    return `${minutes}m ago`;
  }
  if (diffMs < MS_PER_DAY) {
    const hours = Math.floor(diffMs / MS_PER_HOUR);
    return `${hours}h ago`;
  }
  const days = Math.floor(diffMs / MS_PER_DAY);
  if (days < 14) {
    return `${days}d ago`;
  }
  const date = new Date(timestampMs);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function getStatusLabel(status: TaskStatusCategory): string {
  switch (status) {
    case "todo":
      return "Todo";
    case "in_progress":
      return "In progress";
    case "review":
      return "Needs review";
    case "blocked":
      return "Blocked";
    case "done":
      return "Done";
  }
}

export function getPriorityLabel(priority: TaskPriority): string {
  switch (priority) {
    case "high":
      return "High";
    case "medium":
      return "Medium";
    case "low":
      return "Low";
    case "none":
      return "";
  }
}

export function getAgentStateLabel(state: AgentRunState): string {
  switch (state) {
    case "running":
      return "Running";
    case "idle":
      return "Idle";
    case "blocked":
      return "Blocked";
    case "error":
      return "Error";
    case "unknown":
      return "Unknown";
  }
}
