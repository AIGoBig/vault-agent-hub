import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  parseCheckboxTaskLine,
  toggleCheckboxLineInContent,
} from "../src/services/checkbox-tasks";
import {
  buildDispatchCliCommand,
  buildDispatchPrompt,
  sanitizeSafeUrl,
  shellSingleQuote,
} from "../src/services/dispatch-kit";
import { aggregateFolderCandidates } from "../src/services/folder-detector";
import {
  computeHarnessFleet,
  normalizeEffort,
  resolveHarness,
} from "../src/services/harness-registry";
import { DEFAULT_HARNESSES } from "../src/settings/defaults";
import {
  buildStatusPayload,
  parseCliArgs,
  parseOrcaItemsJson,
  parseOrcaWorkJson,
} from "../companion/sync-orca-status.mjs";
import type {
  AgentOutputItem,
  AgentTaskItem,
  ExternalAgentStatusSnapshot,
} from "../src/types";

void describe("harness registry and fleet computation", async () => {
  await it("resolves harness IDs, names, and aliases", () => {
    assert.equal(resolveHarness("codex", "").id, "codex");
    assert.equal(resolveHarness("", "Claude Code").id, "claude-code");
    assert.equal(resolveHarness("", "agy").id, "antigravity");
    assert.equal(resolveHarness("", "deepseek").id, "dsh");
    assert.equal(normalizeEffort("HIGH"), "high");
    assert.equal(normalizeEffort("fast"), "low");
    assert.equal(normalizeEffort("unknown"), "");
  });

  await it("aggregates harness fleet counts and live states", () => {
    const nowMs = Date.parse("2026-04-10T12:00:00Z");
    const tasks: AgentTaskItem[] = [
      {
        id: "t1",
        source: "frontmatter",
        path: "Tasks/t1.md",
        title: "Build",
        folder: "Tasks",
        statusRaw: "in-progress",
        status: "in_progress",
        agent: "",
        harness: "codex",
        harnessLabel: "Codex",
        model: "gpt-5.3-codex",
        effort: "high",
        priority: "high",
        updatedMs: nowMs,
        summary: "",
        tags: [],
      },
      {
        id: "t2",
        source: "frontmatter",
        path: "Tasks/t2.md",
        title: "Done",
        folder: "Tasks",
        statusRaw: "done",
        status: "done",
        agent: "",
        harness: "codex",
        harnessLabel: "Codex",
        model: "",
        effort: "",
        priority: "none",
        updatedMs: nowMs,
        summary: "",
        tags: [],
      },
    ];
    const outputs: AgentOutputItem[] = [
      {
        path: "Outputs/o1.md",
        title: "Brief",
        folder: "Outputs",
        agent: "",
        harness: "codex",
        harnessLabel: "Codex",
        model: "",
        mtimeMs: nowMs - 86_400_000,
        summary: "",
        tags: [],
      },
    ];
    const status: ExternalAgentStatusSnapshot = {
      sourcePath: "Agents/agent-status.json",
      schemaVersion: 2,
      exists: true,
      parseError: null,
      updatedAt: "2026-04-10T11:55:00Z",
      agents: [
        {
          name: "Codex Worker",
          harness: "codex",
          model: "gpt-5.3-codex",
          effort: "high",
          state: "running",
          task: "Build",
          updatedAt: "2026-04-10T11:55:00Z",
          updatedMs: nowMs - 300_000,
          note: "",
          sessionUrl: "",
        },
      ],
    };

    const fleet = computeHarnessFleet(
      DEFAULT_HARNESSES,
      tasks,
      outputs,
      status,
      nowMs,
      7,
    );
    const codex = fleet.find((item) => item.harnessId === "codex");
    assert.ok(codex);
    assert.equal(codex.runState, "running");
    assert.equal(codex.activeTaskCount, 1);
    assert.equal(codex.totalTaskCount, 2);
    assert.equal(codex.recentOutputCount, 1);
    assert.equal(fleet[0]?.harnessId, "codex");
  });
});

void describe("checkbox task parsing and line toggling", async () => {
  const fileMeta = {
    path: "Tasks/Weekly.md",
    basename: "Weekly",
    folder: "Tasks",
    mtimeMs: 1_700_000_000_000,
    ctimeMs: 1_700_000_000_000,
  };

  await it("parses unchecked and checked checkbox lines with #harness and #agent tags", () => {
    const todo = parseCheckboxTaskLine(
      "  - [ ] Verify release artifacts #harness/codex #qa",
      4,
      fileMeta,
    );
    assert.ok(todo);
    assert.equal(todo.id, "Tasks/Weekly.md#L4");
    assert.equal(todo.source, "checkbox");
    assert.equal(todo.checked, false);
    assert.equal(todo.status, "todo");
    assert.equal(todo.harness, "codex");
    assert.equal(todo.harnessLabel, "Codex");
    assert.equal(todo.title, "Verify release artifacts #qa");
    assert.deepEqual(todo.tags, ["qa"]);

    const done = parseCheckboxTaskLine(
      "* [X] Sync docs #agent/claude-code",
      7,
      fileMeta,
    );
    assert.ok(done);
    assert.equal(done.checked, true);
    assert.equal(done.status, "done");
    assert.equal(done.harness, "claude-code");
  });

  await it("atomically toggles exact checkbox line preserving LF and CRLF", () => {
    const lfContent = "# List\n- [ ] First task\n- [x] Second task\n";
    const toggledLf = toggleCheckboxLineInContent(lfContent, 1, true);
    assert.equal(
      toggledLf,
      "# List\n- [x] First task\n- [x] Second task\n",
    );

    const crlfContent = "# List\r\n  - [x] Done item\r\n";
    const toggledCrlf = toggleCheckboxLineInContent(crlfContent, 1, false);
    assert.equal(toggledCrlf, "# List\r\n  - [ ] Done item\r\n");
  });
});

void describe("smart folder auto-detector", async () => {
  await it("ranks folders by status notes and checkbox counts descending", () => {
    const candidates = aggregateFolderCandidates(
      [
        {
          folder: "Notes/Daily",
          hasStatusFrontmatter: false,
          checkboxTaskCount: 2,
        },
        {
          folder: "Projects/Agents",
          hasStatusFrontmatter: true,
          checkboxTaskCount: 1,
        },
        {
          folder: "Projects/Agents",
          hasStatusFrontmatter: true,
          checkboxTaskCount: 0,
        },
        {
          folder: "Archive/Plain",
          hasStatusFrontmatter: false,
          checkboxTaskCount: 0,
        },
      ],
      ["Notes/Daily"],
    );

    assert.equal(candidates.length, 2);
    assert.equal(candidates[0]?.folder, "Projects/Agents");
    assert.equal(candidates[0]?.statusNoteCount, 2);
    assert.equal(candidates[0]?.score, 7);
    assert.equal(candidates[1]?.folder, "Notes/Daily");
    assert.equal(candidates[1]?.alreadySelected, true);
  });
});

void describe("dispatch kit prompt and CLI escaping", async () => {
  await it("escapes single quotes safely and strips unused --model flag when model is blank", () => {
    assert.equal(shellSingleQuote("it's ready"), "'it'\\''s ready'");
    assert.equal(sanitizeSafeUrl("https://example.com/run"), "https://example.com/run");
    assert.equal(sanitizeSafeUrl("obsidian://open?vault=demo"), "obsidian://open?vault=demo");
    assert.equal(sanitizeSafeUrl("javascript:alert(1)"), "");

    const task: AgentTaskItem = {
      id: "Tasks/Fix.md",
      source: "frontmatter",
      path: "Tasks/Fix.md",
      title: "Fix user's prompt",
      folder: "Tasks",
      statusRaw: "todo",
      status: "todo",
      agent: "",
      harness: "codex",
      harnessLabel: "Codex",
      model: "",
      effort: "high",
      priority: "high",
      updatedMs: 1_700_000_000_000,
      summary: "Handle quotes cleanly.",
      tags: ["cli"],
    };

    const codexProfile = DEFAULT_HARNESSES.find((h) => h.id === "codex");
    assert.ok(codexProfile);

    const prompt = buildDispatchPrompt(task, {
      harness: codexProfile,
      model: "gpt-5.3-codex",
      effort: "high",
    });
    assert.ok(prompt.includes("Tasks/Fix.md"));
    assert.ok(prompt.includes("gpt-5.3-codex"));

    const cliWithModel = buildDispatchCliCommand(
      codexProfile,
      prompt,
      "gpt-5.3-codex",
      "high",
    );
    assert.ok(cliWithModel.includes("--model 'gpt-5.3-codex'"));
    assert.ok(cliWithModel.includes("user'\\''s prompt"));

    const cliWithoutModel = buildDispatchCliCommand(
      codexProfile,
      "Simple task",
      "",
      "medium",
    );
    assert.equal(cliWithoutModel, "codex exec 'Simple task'");
  });
});

void describe("companion sync-orca-status parser", async () => {
  await it("parses CLI args, Orca work/item JSON, and builds Schema v2 payload", () => {
    const args = parseCliArgs([
      "--vault",
      "/tmp/demo-vault",
      "--output",
      "Agents/status.json",
      "--bot",
      "DevBot",
      "--dry-run",
    ]);
    assert.equal(args.vault, "/tmp/demo-vault");
    assert.equal(args.output, "Agents/status.json");
    assert.equal(args.bot, "DevBot");
    assert.equal(args.dryRun, true);

    const workEntries = parseOrcaWorkJson(
      JSON.stringify([
        {
          worker: "worker-1",
          agent: "codex",
          model: "gpt-5.3-codex",
          effort: "high",
          state: "working",
          title: "Implement v0.2.0",
          prUrl: "https://github.com/example/repo/pull/9",
        },
      ]),
    );
    assert.equal(workEntries.length, 1);
    assert.equal(workEntries[0]?.state, "running");
    assert.equal(workEntries[0]?.harness, "codex");

    const itemEntries = parseOrcaItemsJson(
      JSON.stringify({
        items: [
          {
            bot: "ReleaseBot",
            status: "Needs you",
            title: "Approve release tag",
            url: "javascript:void(0)",
          },
        ],
      }),
    );
    assert.equal(itemEntries.length, 1);
    assert.equal(itemEntries[0]?.state, "blocked");
    assert.equal(itemEntries[0]?.sessionUrl, undefined);

    const payload = buildStatusPayload(
      workEntries,
      itemEntries,
      "2026-04-10T00:00:00Z",
    );
    assert.equal(payload.schemaVersion, 2);
    assert.equal(payload.agents.length, 2);
  });
});
