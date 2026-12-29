import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_HARNESSES,
  DEFAULT_SETTINGS,
  normalizeSettings,
  parseAliasList,
  parseFolderList,
  sanitizeHarnessId,
  sanitizeRelativeFolder,
} from "../src/settings/defaults";

void describe("settings defaults and normalization", async () => {
  await it("ships 9 built-in harnesses and never mutates DEFAULT_SETTINGS", () => {
    assert.equal(DEFAULT_HARNESSES.length, 9);
    const ids = DEFAULT_HARNESSES.map((h) => h.id);
    assert.deepEqual(ids, [
      "orca",
      "codex",
      "antigravity",
      "cursor",
      "claude-code",
      "grok",
      "opencode",
      "dsh",
      "openclaw",
    ]);

    const originalFolders = [...DEFAULT_SETTINGS.taskFolders];
    const normalized = normalizeSettings({
      taskFolders: ["Custom/Tasks"],
      defaultViewMode: "list",
      includeCheckboxTasks: false,
      autoRefresh: false,
      refreshDebounceMs: 1200,
      statusMapping: {
        todo: ["queued-up"],
      },
    });

    assert.deepEqual(DEFAULT_SETTINGS.taskFolders, originalFolders);
    assert.deepEqual(normalized.taskFolders, ["Custom/Tasks"]);
    assert.equal(normalized.defaultViewMode, "list");
    assert.equal(normalized.includeCheckboxTasks, false);
    assert.equal(normalized.autoRefresh, false);
    assert.equal(normalized.refreshDebounceMs, 1200);
    assert.equal(normalized.harnesses.length, 9);
    assert.deepEqual(normalized.statusMapping.todo, ["queued-up"]);
    assert.deepEqual(
      normalized.statusMapping.done,
      DEFAULT_SETTINGS.statusMapping.done,
    );
  });

  await it("preserves custom harnesses and normalizes invalid fields", () => {
    const normalized = normalizeSettings({
      harnesses: [
        {
          id: "codex",
          name: "Codex",
          enabled: true,
          defaultModel: "gpt-5.3-codex",
          defaultEffort: "high",
          cliTemplate: "codex exec --model {{model}} {{prompt}}",
        },
        {
          name: "My Custom Runner",
          defaultModel: "local-70b",
          defaultEffort: "invalid",
        },
      ],
    });

    assert.equal(normalized.harnesses.length, 2);
    assert.equal(normalized.harnesses[0]?.defaultModel, "gpt-5.3-codex");
    assert.equal(normalized.harnesses[1]?.id, "my-custom-runner");
    assert.equal(normalized.harnesses[1]?.defaultEffort, "medium");
    assert.equal(
      normalized.harnesses[1]?.cliTemplate,
      "my-custom-runner {{prompt}}",
    );
  });

  await it("clamps numeric settings and falls back on malformed input", () => {
    const normalized = normalizeSettings({
      refreshDebounceMs: 10,
      recentOutputsLimit: 999,
      recentWindowDays: -5,
      defaultViewMode: "unknown",
    });

    assert.equal(normalized.refreshDebounceMs, 100);
    assert.equal(normalized.recentOutputsLimit, 50);
    assert.equal(normalized.recentWindowDays, 1);
    assert.equal(normalized.defaultViewMode, "board");

    const fromNull = normalizeSettings(null);
    assert.deepEqual(fromNull.taskFolders, DEFAULT_SETTINGS.taskFolders);
    assert.equal(fromNull.harnesses.length, 9);
    assert.equal(fromNull.runtimeCollapsed, false);

    const collapsed = normalizeSettings({ runtimeCollapsed: true });
    assert.equal(collapsed.runtimeCollapsed, true);
    const invalidCollapsed = normalizeSettings({ runtimeCollapsed: "yes" });
    assert.equal(invalidCollapsed.runtimeCollapsed, false);
  });

  await it("sanitizes folder paths, harness IDs, and deduplicates lists", () => {
    assert.equal(sanitizeRelativeFolder(" /Agents\\Tasks/ "), "Agents/Tasks");
    assert.equal(sanitizeHarnessId("  DeepSeek Harness! "), "deepseek-harness");
    assert.deepEqual(
      parseFolderList("Agents/Tasks, /Tasks/, Agents/Tasks\nNotes/AI"),
      ["Agents/Tasks", "Tasks", "Notes/AI"],
    );
    assert.deepEqual(parseAliasList("WIP, active, wip, Doing"), [
      "wip",
      "active",
      "doing",
    ]);
  });
});
