import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  DEFAULT_SETTINGS,
  normalizeSettings,
  parseAliasList,
  parseFolderList,
  sanitizeRelativeFolder,
} from "../src/settings/defaults";

void describe("settings defaults and normalization", async () => {
  await it("never mutates DEFAULT_SETTINGS when normalizing user data", () => {
    const originalFolders = [...DEFAULT_SETTINGS.taskFolders];
    const normalized = normalizeSettings({
      taskFolders: ["Custom/Tasks"],
      autoRefresh: false,
      refreshDebounceMs: 1200,
      statusMapping: {
        todo: ["queued-up"],
      },
    });

    assert.deepEqual(DEFAULT_SETTINGS.taskFolders, originalFolders);
    assert.deepEqual(normalized.taskFolders, ["Custom/Tasks"]);
    assert.equal(normalized.autoRefresh, false);
    assert.equal(normalized.refreshDebounceMs, 1200);
    assert.deepEqual(normalized.statusMapping.todo, ["queued-up"]);
    assert.deepEqual(
      normalized.statusMapping.done,
      DEFAULT_SETTINGS.statusMapping.done,
    );
  });

  await it("clamps numeric settings and falls back on malformed input", () => {
    const normalized = normalizeSettings({
      refreshDebounceMs: 10,
      recentOutputsLimit: 999,
      recentWindowDays: -5,
    });

    assert.equal(normalized.refreshDebounceMs, 100);
    assert.equal(normalized.recentOutputsLimit, 50);
    assert.equal(normalized.recentWindowDays, 1);

    const fromNull = normalizeSettings(null);
    assert.deepEqual(fromNull.taskFolders, DEFAULT_SETTINGS.taskFolders);
  });

  await it("sanitizes folder paths and deduplicates lists", () => {
    assert.equal(sanitizeRelativeFolder(" /Agents\\Tasks/ "), "Agents/Tasks");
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
