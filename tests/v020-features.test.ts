import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  parseCheckboxTaskLine,
  toggleCheckboxLineInContent,
  toggleCheckboxLineSafe,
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
import {
  sanitizeSafeVaultFolder,
  sanitizeTaskFileName,
  yamlScalar,
} from "../src/services/note-sanitizer";
import { DEFAULT_HARNESSES } from "../src/settings/defaults";
import {
  buildStatusPayload,
  parseCliArgs,
  parseOrcaBotsJson,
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
    assert.equal(todo.checkboxText, "Verify release artifacts #harness/codex #qa");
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

  await it("safely relocates drifted checkbox lines and refuses to modify unrelated lines", () => {
    const driftedDoc = [
      "# Heading",
      "Added intro line",
      "- [ ] Different task at old line",
      "- [ ] Target task #harness/codex",
    ].join("\n");

    // Target task drifted from line 2 to line 3
    const recovered = toggleCheckboxLineSafe(
      driftedDoc,
      2,
      true,
      "Target task #harness/codex",
    );
    assert.equal(recovered.changed, true);
    assert.equal(recovered.matchedLine, 3);
    assert.ok(recovered.content.includes("- [ ] Different task at old line"));
    assert.ok(recovered.content.includes("- [x] Target task #harness/codex"));

    // Missing expected text refuses to touch unrelated checkbox at line 2
    const refused = toggleCheckboxLineSafe(
      driftedDoc,
      2,
      true,
      "Deleted task that no longer exists",
    );
    assert.equal(refused.changed, false);
    assert.equal(refused.matchedLine, null);
    assert.equal(refused.content, driftedDoc);

    // Equidistant duplicate matches are refused rather than guessing
    const ambiguousDoc = [
      "- [ ] Same task",
      "Some text",
      "- [ ] Same task",
    ].join("\n");
    const ambiguous = toggleCheckboxLineSafe(ambiguousDoc, 1, true, "Same task");
    assert.equal(ambiguous.changed, false);
    assert.equal(ambiguous.content, ambiguousDoc);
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
    assert.equal(candidates[0]?.confidence, "recommended");
    assert.ok((candidates[0]?.score ?? 0) > (candidates[1]?.score ?? 0));
    assert.equal(candidates[1]?.folder, "Notes/Daily");
    assert.equal(candidates[1]?.confidence, "noise");
    assert.equal(candidates[1]?.noiseReason, "Daily notes");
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

  await it("safely handles multi-line summaries, backticks, $(), and JS replace tokens like $& and $'", () => {
    const claudeProfile = DEFAULT_HARNESSES.find((h) => h.id === "claude-code");
    assert.ok(claudeProfile);

    const trickyPrompt =
      "Line 1 with `rm -rf /` and $(whoami)\nLine 2 with $& and $' and $$ and 'single'\0";
    const cli = buildDispatchCliCommand(
      claudeProfile,
      trickyPrompt,
      "claude-sonnet-4",
      "high",
    );

    assert.ok(!cli.includes("\n"));
    assert.ok(!cli.includes("\0"));
    // $& must NOT expand to {{prompt}} and $' must NOT duplicate --model
    assert.ok(!cli.includes("{{prompt}}"));
    assert.equal(cli.split("--model").length, 2);
    assert.ok(cli.includes("`rm -rf /`"));
    assert.ok(cli.includes("$(whoami)"));
    assert.ok(cli.includes("$& and $'\\'' and $$"));
  });
});

void describe("note sanitizer for file names, folders, and YAML scalars", async () => {
  await it("sanitizes unsafe filenames, hidden dots, link chars, and Windows reserved names", () => {
    assert.equal(sanitizeTaskFileName("  Fix [bug] #12 / foo:bar?  "), "Fix -bug- -12 - foo-bar");
    assert.equal(sanitizeTaskFileName("...hidden..."), "hidden");
    assert.equal(sanitizeTaskFileName("///"), "Agent task");
    assert.equal(sanitizeTaskFileName("CON"), "Agent task");
    assert.equal(sanitizeTaskFileName("NUL"), "Agent task");
  });

  await it("rejects path traversal and hidden folder segments", () => {
    assert.equal(sanitizeSafeVaultFolder("../.hidden/Agents/Tasks"), "Agents/Tasks");
    assert.equal(sanitizeSafeVaultFolder(".."), "Agents/Tasks");
    assert.equal(sanitizeSafeVaultFolder("Projects\\Alpha/Tasks/"), "Projects/Alpha/Tasks");
  });

  await it("quotes multi-line, keyword, and special YAML scalars safely", () => {
    assert.equal(yamlScalar("Simple title"), "Simple title");
    assert.equal(yamlScalar("Line 1\nLine 2"), '"Line 1\\nLine 2"');
    assert.equal(yamlScalar("true"), '"true"');
    assert.equal(yamlScalar("123"), '"123"');
    assert.equal(yamlScalar("- leading dash"), '"- leading dash"');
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
      "--include-completed",
      "--dry-run",
    ]);
    assert.equal(args.vault, "/tmp/demo-vault");
    assert.equal(args.output, "Agents/status.json");
    assert.equal(args.bot, "DevBot");
    assert.equal(args.includeCompleted, true);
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
    // Blocked sorts ahead of running
    assert.equal(payload.agents[0]?.state, "blocked");
    assert.equal(payload.agents[1]?.state, "running");
  });

  await it("unwraps real Orca CLI RPC envelopes, bot discovery, nested owners, and epoch timestamps", () => {
    const bots = parseOrcaBotsJson(
      JSON.stringify({
        ok: true,
        result: {
          bots: [
            { id: "b1", name: "LocalBot", agent: "antigravity", paused: false },
            {
              id: "b2",
              name: "RemoteBot",
              agent: "codex",
              paused: false,
              server: { name: "mac-mini", on: "mac-mini" },
            },
          ],
        },
      }),
    );
    assert.equal(bots.length, 1);
    assert.equal(bots[0]?.name, "LocalBot");
    assert.equal(bots[0]?.agent, "antigravity");

    const work = parseOrcaWorkJson(
      JSON.stringify({
        ok: true,
        result: {
          botName: "LocalBot",
          items: [
            {
              id: "w1",
              title: "Review PR #42",
              agent: "antigravity",
              state: "working",
              workspace: "vault-agent-hub",
              startedAt: 1798523483000,
              pr: { url: "https://github.com/example/repo/pull/42" },
            },
          ],
        },
      }),
    );
    assert.equal(work.length, 1);
    assert.equal(work[0]?.name, "LocalBot (vault-agent-hub)");
    assert.equal(work[0]?.harness, "antigravity");
    assert.equal(work[0]?.state, "running");
    assert.equal(work[0]?.updatedAt, new Date(1798523483000).toISOString());
    assert.equal(work[0]?.sessionUrl, "https://github.com/example/repo/pull/42");

    const items = parseOrcaItemsJson(
      JSON.stringify({
        ok: true,
        result: {
          botName: "LocalBot",
          items: [
            {
              uid: "i1",
              title: "Ship v0.2.0",
              status: "in_progress",
              owner: { botId: "b1", name: "LocalBot" },
              assignee: { kind: "bot", botId: "b1", name: "LocalBot" },
              updatedAt: 1798523501276,
              links: [
                { kind: "dispatch", state: "working", agent: "codex" },
              ],
            },
          ],
        },
      }),
    );
    assert.equal(items.length, 1);
    assert.equal(items[0]?.name, "LocalBot");
    assert.equal(items[0]?.harness, "codex");
    assert.equal(items[0]?.state, "running");
    assert.equal(items[0]?.updatedAt, new Date(1798523501276).toISOString());

    const failedEnvelope = parseOrcaWorkJson(
      JSON.stringify({
        ok: false,
        error: { code: "invalid_argument", message: "Name the bot with --bot" },
      }),
    );
    assert.deepEqual(failedEnvelope, []);
  });
});
