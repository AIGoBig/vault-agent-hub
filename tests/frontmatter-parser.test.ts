import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  computeBoardCounts,
  extractOutputFromMetadata,
  extractTaskFromMetadata,
  filterAndSortTasks,
  formatRelativeTime,
  normalizePriority,
  normalizeStatus,
  parseExternalAgentStatusJson,
  parseTags,
} from "../src/services/frontmatter-parser";
import { DEFAULT_STATUS_MAPPING } from "../src/settings/defaults";
import type { AgentOutputItem, AgentTaskItem } from "../src/types";

void describe("normalizeStatus", async () => {
  await it("normalizes common status aliases across separators and case", () => {
    assert.equal(normalizeStatus("In-Progress"), "in_progress");
    assert.equal(normalizeStatus("in_progress"), "in_progress");
    assert.equal(normalizeStatus("WIP"), "in_progress");
    assert.equal(normalizeStatus("Needs Review"), "review");
    assert.equal(normalizeStatus("waiting"), "review");
    assert.equal(normalizeStatus("BLOCKED"), "blocked");
    assert.equal(normalizeStatus("completed"), "done");
    assert.equal(normalizeStatus("backlog"), "todo");
  });

  await it("falls back to todo when status is missing or unrecognized", () => {
    assert.equal(normalizeStatus(undefined), "todo");
    assert.equal(normalizeStatus(""), "todo");
    assert.equal(normalizeStatus("unmapped-status"), "todo");
  });

  await it("supports custom user status alias mappings", () => {
    const customMapping = {
      ...DEFAULT_STATUS_MAPPING,
      review: ["ship-check", "human-gate"],
    };
    assert.equal(normalizeStatus("human-gate", customMapping), "review");
  });
});

void describe("normalizePriority and parseTags", async () => {
  await it("normalizes priority aliases", () => {
    assert.equal(normalizePriority("P0"), "high");
    assert.equal(normalizePriority("urgent"), "high");
    assert.equal(normalizePriority("normal"), "medium");
    assert.equal(normalizePriority("p3"), "low");
    assert.equal(normalizePriority(undefined), "none");
  });

  await it("merges and deduplicates frontmatter and inline tags without leading hashes", () => {
    const tags = parseTags(["#Research", "digest"], ["#research", "#v1"]);
    assert.deepEqual(tags, ["Research", "digest", "v1"]);

    const fromString = parseTags("alpha, #beta gamma");
    assert.deepEqual(fromString, ["alpha", "beta", "gamma"]);
  });
});

void describe("extractTaskFromMetadata and extractOutputFromMetadata", async () => {
  await it("extracts task metadata with sensible defaults", () => {
    const task = extractTaskFromMetadata(
      {
        path: "Agents/Tasks/Sync docs.md",
        basename: "Sync docs",
        folder: "Agents/Tasks",
        mtimeMs: 1_700_000_000_000,
        ctimeMs: 1_699_999_000_000,
      },
      {
        status: "in-progress",
        agent: "Docs Agent",
        priority: "high",
        updated: "2026-04-01T10:00:00Z",
        summary: "Updating quickstart guide.",
        tags: ["docs", "#release"],
      },
    );

    assert.equal(task.title, "Sync docs");
    assert.equal(task.status, "in_progress");
    assert.equal(task.agent, "Docs Agent");
    assert.equal(task.priority, "high");
    assert.equal(task.summary, "Updating quickstart guide.");
    assert.deepEqual(task.tags, ["docs", "release"]);
    assert.equal(task.updatedMs, Date.parse("2026-04-01T10:00:00Z"));
  });

  await it("handles missing frontmatter cleanly", () => {
    const task = extractTaskFromMetadata(
      {
        path: "Tasks/Plain note.md",
        basename: "Plain note",
        folder: "Tasks",
        mtimeMs: 1_700_000_000_000,
        ctimeMs: 1_700_000_000_000,
      },
      undefined,
    );

    assert.equal(task.title, "Plain note");
    assert.equal(task.status, "todo");
    assert.equal(task.priority, "none");
    assert.equal(task.updatedMs, 1_700_000_000_000);
  });

  await it("extracts output note metadata", () => {
    const output = extractOutputFromMetadata(
      {
        path: "Agents/Outputs/Weekly brief.md",
        basename: "Weekly brief",
        folder: "Agents/Outputs",
        mtimeMs: 1_700_000_500_000,
        ctimeMs: 1_700_000_000_000,
      },
      {
        title: "Weekly Research Brief",
        agent: "Research Agent",
        summary: "Five key findings.",
      },
    );

    assert.equal(output.title, "Weekly Research Brief");
    assert.equal(output.agent, "Research Agent");
    assert.equal(output.summary, "Five key findings.");
  });
});

void describe("parseExternalAgentStatusJson", async () => {
  await it("parses object with agents array", () => {
    const raw = JSON.stringify({
      updatedAt: "2026-04-01T12:00:00Z",
      agents: [
        {
          name: "Coder",
          state: "running",
          task: "Refactor parser",
          updatedAt: "2026-04-01T11:59:00Z",
        },
        {
          name: "Reviewer",
          status: "waiting",
          current_task: "Check test suite",
        },
      ],
    });

    const snapshot = parseExternalAgentStatusJson(raw, "Agents/agent-status.json");
    assert.equal(snapshot.exists, true);
    assert.equal(snapshot.parseError, null);
    assert.equal(snapshot.agents.length, 2);
    assert.equal(snapshot.agents[0]?.state, "running");
    assert.equal(snapshot.agents[1]?.state, "blocked");
    assert.equal(snapshot.agents[1]?.task, "Check test suite");
  });

  await it("parses object with keyed agents map", () => {
    const raw = JSON.stringify({
      agents: {
        "Research Bot": { state: "idle", task: "Standing by" },
      },
    });
    const snapshot = parseExternalAgentStatusJson(raw, "Agents/agent-status.json");
    assert.equal(snapshot.parseError, null);
    assert.equal(snapshot.agents[0]?.name, "Research Bot");
    assert.equal(snapshot.agents[0]?.state, "idle");
  });

  await it("returns parseError instead of throwing on invalid JSON", () => {
    const snapshot = parseExternalAgentStatusJson(
      "{ broken json",
      "Agents/agent-status.json",
    );
    assert.equal(snapshot.exists, true);
    assert.ok(snapshot.parseError);
    assert.equal(snapshot.agents.length, 0);
  });

  await it("handles empty arrays and computes zeroed counts for empty vaults", () => {
    const emptySnapshot = parseExternalAgentStatusJson(
      "[]",
      "Agents/agent-status.json",
    );
    assert.equal(emptySnapshot.exists, true);
    assert.equal(emptySnapshot.parseError, null);
    assert.equal(emptySnapshot.agents.length, 0);

    const zeroCounts = computeBoardCounts([], [], Date.now(), 7);
    assert.deepEqual(zeroCounts, {
      total: 0,
      inProgress: 0,
      todo: 0,
      review: 0,
      blocked: 0,
      todoAndReview: 0,
      done: 0,
      recentOutputs: 0,
    });
  });
});

void describe("filterAndSortTasks, computeBoardCounts, and formatRelativeTime", async () => {
  const sampleTasks: AgentTaskItem[] = [
    {
      path: "Tasks/done.md",
      title: "Done task",
      folder: "Tasks",
      statusRaw: "done",
      status: "done",
      agent: "Alpha",
      priority: "high",
      updatedMs: 3000,
      summary: "Finished",
      tags: ["ship"],
    },
    {
      path: "Tasks/active-low.md",
      title: "Active low",
      folder: "Tasks",
      statusRaw: "in-progress",
      status: "in_progress",
      agent: "Beta",
      priority: "low",
      updatedMs: 4000,
      summary: "Working",
      tags: ["backend"],
    },
    {
      path: "Tasks/active-high.md",
      title: "Active high",
      folder: "Tasks",
      statusRaw: "in-progress",
      status: "in_progress",
      agent: "Alpha",
      priority: "high",
      updatedMs: 2000,
      summary: "Priority build",
      tags: ["frontend"],
    },
    {
      path: "Tasks/review.md",
      title: "Needs review",
      folder: "Tasks",
      statusRaw: "needs-review",
      status: "review",
      agent: "Gamma",
      priority: "medium",
      updatedMs: 5000,
      summary: "Check copy",
      tags: ["docs"],
    },
  ];

  await it("sorts by status order, priority, then recency", () => {
    const sorted = filterAndSortTasks(sampleTasks, "all", "");
    assert.deepEqual(
      sorted.map((item) => item.title),
      ["Active high", "Active low", "Needs review", "Done task"],
    );
  });

  await it("filters by status and keyword across agent, title, summary, and tags", () => {
    const byStatus = filterAndSortTasks(sampleTasks, "in_progress", "");
    assert.equal(byStatus.length, 2);

    const byAgent = filterAndSortTasks(sampleTasks, "all", "alpha");
    assert.deepEqual(
      byAgent.map((item) => item.title),
      ["Active high", "Done task"],
    );

    const byTag = filterAndSortTasks(sampleTasks, "all", "docs");
    assert.deepEqual(
      byTag.map((item) => item.title),
      ["Needs review"],
    );
  });

  await it("computes accurate KPI counts including 7-day recent output window", () => {
    const nowMs = Date.parse("2026-04-10T12:00:00Z");
    const outputs: AgentOutputItem[] = [
      {
        path: "Agents/Outputs/recent.md",
        title: "Recent",
        folder: "Agents/Outputs",
        agent: "Alpha",
        mtimeMs: nowMs - 2 * 86_400_000,
        summary: "",
        tags: [],
      },
      {
        path: "Agents/Outputs/old.md",
        title: "Old",
        folder: "Agents/Outputs",
        agent: "Alpha",
        mtimeMs: nowMs - 15 * 86_400_000,
        summary: "",
        tags: [],
      },
    ];

    const counts = computeBoardCounts(sampleTasks, outputs, nowMs, 7);
    assert.equal(counts.total, 4);
    assert.equal(counts.inProgress, 2);
    assert.equal(counts.review, 1);
    assert.equal(counts.todo, 0);
    assert.equal(counts.todoAndReview, 1);
    assert.equal(counts.done, 1);
    assert.equal(counts.recentOutputs, 1);
  });

  await it("formats relative timestamps cleanly", () => {
    const nowMs = Date.parse("2026-04-10T12:00:00Z");
    assert.equal(formatRelativeTime(nowMs - 20_000, nowMs), "Just now");
    assert.equal(formatRelativeTime(nowMs - 5 * 60_000, nowMs), "5m ago");
    assert.equal(formatRelativeTime(nowMs - 3 * 3_600_000, nowMs), "3h ago");
    assert.equal(formatRelativeTime(nowMs - 4 * 86_400_000, nowMs), "4d ago");
    assert.equal(
      formatRelativeTime(Date.parse("2026-01-15T00:00:00Z"), nowMs),
      "2026-01-15",
    );
  });
});
