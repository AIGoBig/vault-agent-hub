import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { parseCheckboxTaskLine } from "../src/services/checkbox-tasks";
import {
  computeStatusDistribution,
  extractOutputFromMetadata,
  extractTaskFromMetadata,
} from "../src/services/frontmatter-parser";
import {
  resolveHarness,
  resolveHarnessFromTags,
} from "../src/services/harness-registry";
import { DEFAULT_HARNESSES } from "../src/settings/defaults";
import {
  buildStatusPayload,
  extractBotDedupeKey,
  hasStatusPayloadChanged,
  parseCliArgs,
  parseOrcaBotsJson,
  parseOrcaItemsJson,
  parseOrcaWorkJson,
  writeStatusFileIfChanged,
} from "../companion/sync-orca-status.mjs";

void describe("Round 4: Orca sync deduplication, model extraction, --limit, --watch, and change detection", async () => {
  await it("parses --limit and --watch CLI options with safe defaults", () => {
    const defaults = parseCliArgs(["--vault", "/tmp/vault"]);
    assert.equal(defaults.limit, 12);
    assert.equal(defaults.watchSeconds, 0);

    const custom = parseCliArgs([
      "--vault",
      "/tmp/vault",
      "--limit",
      "8",
      "--watch",
      "45",
    ]);
    assert.equal(custom.limit, 8);
    assert.equal(custom.watchSeconds, 45);

    const watchBare = parseCliArgs(["--vault", "/tmp/vault", "--watch"]);
    assert.equal(watchBare.watchSeconds, 30);
  });

  await it("deduplicates repeated idle entries per bot while preserving all active entries and honoring --limit", () => {
    assert.equal(
      extractBotDedupeKey("ReleaseBot (repo-a)"),
      "releasebot",
    );

    const workEntries = [
      {
        name: "DevBot (repo-a)",
        harness: "antigravity",
        state: "running",
        task: "Active task 1",
        updatedAt: "2026-05-01T10:00:00Z",
      },
      {
        name: "DevBot (repo-b)",
        harness: "codex",
        state: "error",
        task: "Failed build",
        updatedAt: "2026-05-01T09:00:00Z",
      },
      {
        name: "DevBot (repo-a)",
        harness: "antigravity",
        state: "idle",
        task: "Old completed run 1",
        updatedAt: "2026-05-01T07:00:00Z",
      },
      {
        name: "DevBot (repo-a)",
        harness: "antigravity",
        state: "idle",
        task: "Newest completed run",
        updatedAt: "2026-05-01T08:30:00Z",
      },
      {
        name: "DevBot (repo-b)",
        harness: "antigravity",
        state: "idle",
        task: "Old completed run 2",
        updatedAt: "2026-05-01T06:00:00Z",
      },
      {
        name: "DocsBot",
        harness: "claude-code",
        state: "idle",
        task: "Older docs sync",
        updatedAt: "2026-05-01T05:00:00Z",
      },
      {
        name: "DocsBot",
        harness: "claude-code",
        state: "idle",
        task: "Latest docs sync",
        updatedAt: "2026-05-01T08:45:00Z",
      },
    ];

    const itemEntries = [
      {
        name: "ReviewBot",
        harness: "cursor",
        state: "blocked",
        task: "Waiting on approval",
        updatedAt: "2026-05-01T09:30:00Z",
      },
    ];

    const payload = buildStatusPayload(
      workEntries,
      itemEntries,
      "2026-05-01T10:05:00Z",
      { limit: 12 },
    );

    // 3 active (error, blocked, running) + 2 deduped idle (1 for DevBot, 1 for DocsBot)
    assert.equal(payload.agents.length, 5);
    assert.deepEqual(
      payload.agents.map((a) => `${a.state}:${a.task}`),
      [
        "error:Failed build",
        "blocked:Waiting on approval",
        "running:Active task 1",
        "idle:Latest docs sync",
        "idle:Newest completed run",
      ],
    );

    // Respects explicit --limit cap while keeping active entries prioritized
    const capped = buildStatusPayload(
      workEntries,
      itemEntries,
      "2026-05-01T10:05:00Z",
      { limit: 4 },
    );
    assert.equal(capped.agents.length, 4);
    assert.equal(capped.agents[3]?.task, "Latest docs sync");
  });

  await it("extracts harness, model, and effort from bots, work, and item links", () => {
    const bots = parseOrcaBotsJson(
      JSON.stringify({
        ok: true,
        result: {
          bots: [
            {
              name: "BuildBot",
              agent: "codex",
              defaultModel: "gpt-5.3-codex",
              reasoningEffort: "high",
            },
          ],
        },
      }),
    );
    assert.equal(bots[0]?.agent, "codex");
    assert.equal(bots[0]?.model, "gpt-5.3-codex");
    assert.equal(bots[0]?.effort, "high");

    const work = parseOrcaWorkJson(
      JSON.stringify({
        ok: true,
        result: {
          items: [
            {
              title: "Compile release",
              state: "working",
              workspace: "app",
            },
          ],
        },
      }),
      {
        botName: "BuildBot",
        defaultHarness: bots[0]?.agent,
        defaultModel: bots[0]?.model,
        defaultEffort: bots[0]?.effort,
      },
    );
    assert.equal(work[0]?.harness, "codex");
    assert.equal(work[0]?.model, "gpt-5.3-codex");
    assert.equal(work[0]?.effort, "high");

    const items = parseOrcaItemsJson(
      JSON.stringify({
        ok: true,
        result: {
          items: [
            {
              title: "Audit security",
              status: "in_progress",
              links: [
                {
                  kind: "dispatch",
                  state: "working",
                  agent: "claude-code",
                  model: "claude-sonnet-4",
                  effort: "medium",
                },
              ],
            },
          ],
        },
      }),
      { botName: "SecBot", defaultHarness: "orca" },
    );
    assert.equal(items[0]?.harness, "claude-code");
    assert.equal(items[0]?.model, "claude-sonnet-4");
    assert.equal(items[0]?.effort, "medium");
  });

  await it("skips disk writes when only top-level updatedAt changes and writes on real diffs", () => {
    const baseEntries = [
      {
        name: "DevBot",
        harness: "codex",
        state: "running",
        task: "Run suite",
        updatedAt: "2026-05-01T10:00:00Z",
      },
    ];
    const p1 = buildStatusPayload(baseEntries, [], "2026-05-01T10:01:00Z");
    const p2 = buildStatusPayload(baseEntries, [], "2026-05-01T10:02:00Z");
    const p3 = buildStatusPayload(
      [{ ...baseEntries[0], state: "idle" }],
      [],
      "2026-05-01T10:03:00Z",
    );

    assert.equal(hasStatusPayloadChanged(JSON.stringify(p1), p2), false);
    assert.equal(hasStatusPayloadChanged(JSON.stringify(p1), p3), true);

    const tempDir = mkdtempSync(join(tmpdir(), "vah-sync-test-"));
    try {
      const target = join(tempDir, "status", "agent-status.json");
      const first = writeStatusFileIfChanged(target, p1);
      assert.equal(first.written, true);
      assert.equal(first.reason, "initial");
      const firstMtime = statSync(target).mtimeMs;

      const second = writeStatusFileIfChanged(target, p2);
      assert.equal(second.written, false);
      assert.equal(second.reason, "unchanged");
      assert.equal(statSync(target).mtimeMs, firstMtime);
      const persistedAfterSkip = JSON.parse(
        readFileSync(target, "utf8"),
      ) as { updatedAt: string };
      assert.equal(persistedAfterSkip.updatedAt, p1.updatedAt);

      const third = writeStatusFileIfChanged(target, p3);
      assert.equal(third.written, true);
      assert.equal(third.reason, "changed");
      const persistedAfterChange = JSON.parse(
        readFileSync(target, "utf8"),
      ) as { agents: Array<{ state: string }> };
      assert.equal(persistedAfterChange.agents[0]?.state, "idle");
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });
});

void describe("Round 4: generic exact tag-based harness inference", async () => {
  const fileMeta = {
    path: "Tasks/Demo.md",
    basename: "Demo",
    folder: "Tasks",
    mtimeMs: 1_700_000_000_000,
    ctimeMs: 1_700_000_000_000,
  };

  await it("matches registered harness IDs and aliases from tags without substring false positives", () => {
    assert.equal(resolveHarnessFromTags(["#codex"], DEFAULT_HARNESSES).id, "codex");
    assert.equal(resolveHarnessFromTags(["antigravity"], DEFAULT_HARNESSES).id, "antigravity");
    assert.equal(resolveHarnessFromTags(["#claude"], DEFAULT_HARNESSES).id, "claude-code");
    assert.equal(resolveHarnessFromTags(["#cursor"], DEFAULT_HARNESSES).id, "cursor");
    assert.equal(resolveHarnessFromTags(["#orca"], DEFAULT_HARNESSES).id, "orca");
    assert.equal(resolveHarnessFromTags(["#dsh"], DEFAULT_HARNESSES).id, "dsh");
    assert.equal(resolveHarnessFromTags(["#opencode"], DEFAULT_HARNESSES).id, "opencode");
    assert.equal(resolveHarnessFromTags(["#grok"], DEFAULT_HARNESSES).id, "grok");
    assert.equal(resolveHarnessFromTags(["#openclaw"], DEFAULT_HARNESSES).id, "openclaw");
    assert.equal(resolveHarnessFromTags(["harness/codex"], DEFAULT_HARNESSES).id, "codex");

    // Must never false-positive on partial substrings or generic tags
    assert.equal(resolveHarnessFromTags(["#discord", "#forecast", "#ai", "#task"], DEFAULT_HARNESSES).id, "");
  });

  await it("infers harness from tags in task notes, output notes, and checkboxes without overriding explicit harness/agent", () => {
    const inferredTask = extractTaskFromMetadata(
      fileMeta,
      { status: "in-progress", tags: ["task", "codex"] },
    );
    assert.equal(inferredTask.harness, "codex");
    assert.equal(inferredTask.harnessLabel, "Codex");
    assert.equal(inferredTask.hasAgentSignal, true);

    const explicitAgentTask = extractTaskFromMetadata(
      fileMeta,
      { status: "todo", agent: "CustomBot", tags: ["codex"] },
    );
    assert.equal(explicitAgentTask.harness, "");
    assert.equal(explicitAgentTask.harnessLabel, "CustomBot");

    const inferredOutput = extractOutputFromMetadata(
      fileMeta,
      { title: "Weekly report", tags: ["#antigravity"] },
    );
    assert.equal(inferredOutput.harness, "antigravity");
    assert.equal(inferredOutput.harnessLabel, "Antigravity");

    const checkboxTask = parseCheckboxTaskLine(
      "- [ ] Draft release notes #claude",
      2,
      fileMeta,
      DEFAULT_HARNESSES,
      undefined,
      { filterMode: "agent-only" },
    );
    assert.ok(checkboxTask);
    assert.equal(checkboxTask.harness, "claude-code");
    assert.equal(checkboxTask.hasAgentSignal, true);
  });

  await it("respects resolveHarness fallback order: explicit harness > explicit agent > tags", () => {
    assert.equal(resolveHarness("cursor", "codex", DEFAULT_HARNESSES, ["claude"]).id, "cursor");
    assert.equal(resolveHarness("", "codex", DEFAULT_HARNESSES, ["claude"]).id, "codex");
    assert.equal(resolveHarness("", "", DEFAULT_HARNESSES, ["claude"]).id, "claude-code");
  });
});

void describe("Round 4: status distribution ratio computation", async () => {
  await it("computes proportional non-empty segments and done percentage accurately", () => {
    const dist = computeStatusDistribution({
      done: 10,
      inProgress: 5,
      review: 0,
      todo: 4,
      blocked: 1,
    });
    assert.equal(dist.total, 20);
    assert.equal(dist.donePercent, 50);
    assert.deepEqual(
      dist.segments.map((s) => ({ status: s.status, count: s.count, percent: s.percent })),
      [
        { status: "done", count: 10, percent: 50 },
        { status: "in_progress", count: 5, percent: 25 },
        { status: "todo", count: 4, percent: 20 },
        { status: "blocked", count: 1, percent: 5 },
      ],
    );

    const empty = computeStatusDistribution({
      done: 0,
      inProgress: 0,
      review: 0,
      todo: 0,
      blocked: 0,
    });
    assert.equal(empty.total, 0);
    assert.equal(empty.donePercent, 0);
    assert.deepEqual(empty.segments, []);
  });
});
