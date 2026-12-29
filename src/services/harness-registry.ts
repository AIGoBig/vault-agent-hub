import { DEFAULT_HARNESSES, sanitizeHarnessId } from "../settings/defaults";
import type {
  AgentOutputItem,
  AgentRunState,
  AgentTaskItem,
  EffortLevel,
  ExternalAgentStatusSnapshot,
  HarnessFleetItem,
  HarnessProfile,
} from "../types";

const MS_PER_DAY = 86_400_000;

const RUN_STATE_PRIORITY: Record<AgentRunState | "none", number> = {
  error: 0,
  blocked: 1,
  running: 2,
  idle: 3,
  unknown: 4,
  none: 5,
};

export interface ResolvedHarness {
  id: string;
  label: string;
  profile: HarnessProfile | null;
}

function normalizeLookupToken(value: string): string {
  return value.trim().toLowerCase().replace(/[\s_]+/g, "-");
}

export function normalizeEffort(raw: unknown): EffortLevel | "" {
  if (typeof raw !== "string" || raw.trim().length === 0) {
    return "";
  }
  const token = raw.trim().toLowerCase();
  if (token === "low" || token === "min" || token === "minimal" || token === "fast") {
    return "low";
  }
  if (token === "medium" || token === "med" || token === "normal" || token === "default") {
    return "medium";
  }
  if (token === "high" || token === "max" || token === "xhigh" || token === "deep") {
    return "high";
  }
  return "";
}

export function getEffortLabel(effort: EffortLevel | ""): string {
  switch (effort) {
    case "low":
      return "Low";
    case "medium":
      return "Medium";
    case "high":
      return "High";
    case "":
      return "";
  }
}

export function findHarnessProfile(
  rawIdentifier: string,
  harnesses: readonly HarnessProfile[] = DEFAULT_HARNESSES,
): HarnessProfile | null {
  const trimmed = rawIdentifier.trim();
  if (!trimmed) {
    return null;
  }

  const normalized = normalizeLookupToken(trimmed);
  const spaced = trimmed.trim().toLowerCase().replace(/[-_]+/g, " ");

  for (const profile of harnesses) {
    if (
      normalizeLookupToken(profile.id) === normalized ||
      normalizeLookupToken(profile.name) === normalized
    ) {
      return profile;
    }
    for (const alias of profile.aliases) {
      const normalizedAlias = normalizeLookupToken(alias);
      if (
        normalizedAlias === normalized ||
        alias.trim().toLowerCase() === spaced
      ) {
        return profile;
      }
    }
  }

  return null;
}

function stripTagPrefix(rawTag: string): string {
  let index = 0;
  while (index < rawTag.length && rawTag.charAt(index) === "#") {
    index += 1;
  }
  return rawTag.slice(index).trim();
}

export function resolveHarnessFromTags(
  tags: readonly string[],
  harnesses: readonly HarnessProfile[] = DEFAULT_HARNESSES,
): ResolvedHarness {
  for (const rawTag of tags) {
    const cleaned = stripTagPrefix(rawTag);
    if (!cleaned) {
      continue;
    }
    const directMatch = findHarnessProfile(cleaned, harnesses);
    if (directMatch) {
      return {
        id: directMatch.id,
        label: directMatch.name,
        profile: directMatch,
      };
    }

    const lowered = cleaned.toLowerCase();
    if (lowered.startsWith("harness/")) {
      const subToken = cleaned.slice("harness/".length).trim();
      const nestedMatch = findHarnessProfile(subToken, harnesses);
      if (nestedMatch) {
        return {
          id: nestedMatch.id,
          label: nestedMatch.name,
          profile: nestedMatch,
        };
      }
    } else if (lowered.startsWith("agent/")) {
      const subToken = cleaned.slice("agent/".length).trim();
      const nestedMatch = findHarnessProfile(subToken, harnesses);
      if (nestedMatch) {
        return {
          id: nestedMatch.id,
          label: nestedMatch.name,
          profile: nestedMatch,
        };
      }
    }
  }

  return { id: "", label: "", profile: null };
}

export function resolveHarness(
  rawHarness: string,
  rawAgent: string,
  harnesses: readonly HarnessProfile[] = DEFAULT_HARNESSES,
  tags: readonly string[] = [],
): ResolvedHarness {
  const trimmedHarness = rawHarness.trim();
  const trimmedAgent = rawAgent.trim();

  if (trimmedHarness) {
    const matched = findHarnessProfile(trimmedHarness, harnesses);
    if (matched) {
      return { id: matched.id, label: matched.name, profile: matched };
    }
    const slug = sanitizeHarnessId(trimmedHarness);
    return {
      id: slug,
      label: trimmedHarness,
      profile: null,
    };
  }

  if (trimmedAgent) {
    const matched = findHarnessProfile(trimmedAgent, harnesses);
    if (matched) {
      return { id: matched.id, label: matched.name, profile: matched };
    }
    return {
      id: "",
      label: trimmedAgent,
      profile: null,
    };
  }

  if (tags.length > 0) {
    return resolveHarnessFromTags(tags, harnesses);
  }

  return { id: "", label: "", profile: null };
}

function pickHigherPriorityState(
  current: AgentRunState | "none",
  next: AgentRunState,
): AgentRunState | "none" {
  return RUN_STATE_PRIORITY[next] < RUN_STATE_PRIORITY[current]
    ? next
    : current;
}

export function computeHarnessFleet(
  harnesses: readonly HarnessProfile[],
  tasks: readonly AgentTaskItem[],
  outputs: readonly AgentOutputItem[],
  externalStatus: ExternalAgentStatusSnapshot,
  nowMs: number,
  recentWindowDays: number,
): HarnessFleetItem[] {
  const cutoffMs = nowMs - Math.max(1, recentWindowDays) * MS_PER_DAY;
  const map = new Map<string, HarnessFleetItem>();

  for (const profile of harnesses) {
    map.set(profile.id, {
      harnessId: profile.id,
      name: profile.name,
      enabled: profile.enabled,
      defaultModel: profile.defaultModel,
      defaultEffort: profile.defaultEffort,
      runState: "none",
      activeTaskCount: 0,
      totalTaskCount: 0,
      recentOutputCount: 0,
      liveAgents: [],
    });
  }

  const ensureEntry = (harnessId: string, label: string): HarnessFleetItem => {
    const existing = map.get(harnessId);
    if (existing) {
      return existing;
    }
    const created: HarnessFleetItem = {
      harnessId,
      name: label || harnessId,
      enabled: true,
      defaultModel: "",
      defaultEffort: "medium",
      runState: "none",
      activeTaskCount: 0,
      totalTaskCount: 0,
      recentOutputCount: 0,
      liveAgents: [],
    };
    map.set(harnessId, created);
    return created;
  };

  for (const task of tasks) {
    if (!task.harness) {
      continue;
    }
    const item = ensureEntry(task.harness, task.harnessLabel);
    item.totalTaskCount += 1;
    if (task.status !== "done") {
      item.activeTaskCount += 1;
    }
  }

  for (const output of outputs) {
    if (!output.harness || output.mtimeMs < cutoffMs) {
      continue;
    }
    const item = ensureEntry(output.harness, output.harnessLabel);
    item.recentOutputCount += 1;
  }

  if (externalStatus.exists && !externalStatus.parseError) {
    for (const agent of externalStatus.agents) {
      const resolved = resolveHarness(agent.harness, agent.name, harnesses);
      if (!resolved.id) {
        continue;
      }
      const item = ensureEntry(resolved.id, resolved.label);
      item.liveAgents.push(agent);
      item.runState = pickHigherPriorityState(item.runState, agent.state);
    }
  }

  return Array.from(map.values())
    .filter(
      (item) =>
        item.enabled ||
        item.totalTaskCount > 0 ||
        item.recentOutputCount > 0 ||
        item.liveAgents.length > 0,
    )
    .sort((a, b) => {
      const stateDiff =
        RUN_STATE_PRIORITY[a.runState] - RUN_STATE_PRIORITY[b.runState];
      if (stateDiff !== 0) {
        return stateDiff;
      }
      if (b.activeTaskCount !== a.activeTaskCount) {
        return b.activeTaskCount - a.activeTaskCount;
      }
      if (b.recentOutputCount !== a.recentOutputCount) {
        return b.recentOutputCount - a.recentOutputCount;
      }
      return a.name.localeCompare(b.name);
    });
}
