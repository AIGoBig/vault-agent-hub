import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildHeadingMapForLines,
  parseCheckboxTaskLine,
} from "../src/services/checkbox-tasks";
import {
  aggregateFolderCandidates,
  computeInitialAutoDetectSelection,
} from "../src/services/folder-detector";
import {
  extractTaskFromMetadata,
  filterAndSortTasks,
} from "../src/services/frontmatter-parser";
import {
  DEFAULT_DONE_COLUMN_LIMIT,
  DEFAULT_KANBAN_COLUMN_LIMIT,
  KANBAN_COLUMN_PAGE_STEP,
  cleanPlaceholderTaskFolders,
  getDefaultColumnLimit,
  getNextTaskStatus,
  isDateNamedNote,
  matchExcludedFolderPattern,
  paginateItems,
  removeFolderFromList,
  shouldIgnoreNotePath,
} from "../src/services/task-filter";
import {
  DEFAULT_EXCLUDED_FOLDER_PATTERNS,
  DEFAULT_SETTINGS,
  normalizeSettings,
  parsePatternList,
  parseTagList,
} from "../src/settings/defaults";
import type { AgentTaskItem, FolderCandidate } from "../src/types";

void describe("Auto-Detect 2.0 signal scoring, noise demotion, and sample previews", async () => {
  await it("ranks agent folders above status-only folders and demotes daily, chat, and snapshot noise", () => {
    const candidates = aggregateFolderCandidates(
      [
        {
          folder: "Documents/Dailynote",
          title: "2026-04-10",
          basename: "2026-04-10",
          hasAgentSignal: false,
          hasStatusFrontmatter: true,
          checkboxTaskCount: 12,
        },
        {
          folder: "Extras/plugins/copilot-conversations",
          title: "Chat session 1",
          basename: "Chat session 1",
          hasAgentSignal: true,
          hasStatusFrontmatter: true,
          checkboxTaskCount: 4,
        },
        {
          folder: "Projects/alpha/历史快照",
          title: "Old snapshot",
          basename: "Old snapshot",
          hasAgentSignal: false,
          hasStatusFrontmatter: true,
          checkboxTaskCount: 0,
        },
        {
          folder: "Work/Tasks",
          title: "Fix parser",
          basename: "Fix parser",
          hasAgentSignal: true,
          hasStatusFrontmatter: true,
          checkboxTaskCount: 1,
        },
        {
          folder: "Work/Tasks",
          title: "Build dashboard",
          basename: "Build dashboard",
          hasAgentSignal: true,
          hasStatusFrontmatter: true,
          checkboxTaskCount: 0,
        },
        {
          folder: "Work/Changelog",
          title: "Release notes",
          basename: "Release notes",
          hasAgentSignal: false,
          hasStatusFrontmatter: true,
          checkboxTaskCount: 0,
        },
      ],
      ["Documents/Dailynote"],
    );

    const byFolder = new Map(candidates.map((c) => [c.folder, c]));

    // Recommended folder ranks first with sample titles
    assert.equal(candidates[0]?.folder, "Work/Tasks");
    assert.equal(candidates[0]?.confidence, "recommended");
    assert.equal(candidates[0]?.agentNoteCount, 2);
    assert.deepEqual(candidates[0]?.sampleTitles, [
      "Fix parser",
      "Build dashboard",
    ]);

    // ASCII word boundary: "Changelog" must NOT false-positive match "log"
    assert.equal(byFolder.get("Work/Changelog")?.confidence, "possible");
    assert.equal(byFolder.get("Work/Changelog")?.noiseReason, "");

    // Noise folders are classified with reasons and sorted last
    assert.equal(byFolder.get("Documents/Dailynote")?.confidence, "noise");
    assert.equal(byFolder.get("Documents/Dailynote")?.noiseReason, "Daily notes");
    assert.equal(
      byFolder.get("Extras/plugins/copilot-conversations")?.confidence,
      "noise",
    );
    assert.equal(
      byFolder.get("Projects/alpha/历史快照")?.confidence,
      "noise",
    );
    assert.equal(
      byFolder.get("Projects/alpha/历史快照")?.noiseReason,
      "Archive or snapshot",
    );
  });

  await it("demotes folders where more than 50% of matched notes are date-named", () => {
    const candidates = aggregateFolderCandidates(
      [
        {
          folder: "Notes/Standup",
          title: "2026-04-08",
          basename: "2026-04-08",
          hasStatusFrontmatter: true,
          checkboxTaskCount: 2,
        },
        {
          folder: "Notes/Standup",
          title: "2026-04-09",
          basename: "2026-04-09",
          hasStatusFrontmatter: true,
          checkboxTaskCount: 1,
        },
        {
          folder: "Notes/Standup",
          title: "20260410",
          basename: "20260410",
          hasStatusFrontmatter: false,
          checkboxTaskCount: 3,
        },
        {
          folder: "Notes/Standup",
          title: "Overview",
          basename: "Overview",
          hasStatusFrontmatter: true,
          checkboxTaskCount: 0,
        },
      ],
      [],
    );

    assert.equal(candidates.length, 1);
    assert.equal(candidates[0]?.confidence, "noise");
    assert.equal(candidates[0]?.noiseReason, "Date-named notes");
    assert.equal(candidates[0]?.dateNamedNoteCount, 3);
  });

  await it("caps default pre-selection to top 3 recommended folders and never pre-selects noise", () => {
    const makeCandidate = (
      folder: string,
      confidence: FolderCandidate["confidence"],
      alreadySelected = false,
      existsInVault = true,
    ): FolderCandidate => ({
      folder,
      agentNoteCount: confidence === "recommended" ? 5 : 0,
      statusNoteCount: 5,
      checkboxTaskCount: 0,
      markdownCount: 5,
      dateNamedNoteCount: 0,
      score: confidence === "recommended" ? 80 : 2,
      confidence,
      noiseReason: confidence === "noise" ? "Daily notes" : "",
      sampleTitles: ["Sample"],
      alreadySelected,
      existsInVault,
    });

    // Fresh vault (only noise was previously selected): auto-picks top 3 recommended only
    const freshSelection = computeInitialAutoDetectSelection([
      makeCandidate("Rec/1", "recommended"),
      makeCandidate("Rec/2", "recommended"),
      makeCandidate("Rec/3", "recommended"),
      makeCandidate("Rec/4", "recommended"),
      makeCandidate("Other/1", "possible"),
      makeCandidate("Daily", "noise", true),
    ]);
    assert.deepEqual(Array.from(freshSelection), ["Rec/1", "Rec/2", "Rec/3"]);
    assert.equal(freshSelection.has("Daily"), false);

    // Existing valid folder preserved, previously selected noise dropped
    const existingSelection = computeInitialAutoDetectSelection([
      makeCandidate("Work/Tasks", "recommended", true, true),
      makeCandidate("Work/Queue", "recommended", false, true),
      makeCandidate("Daily", "noise", true, true),
      makeCandidate("Agents/Tasks", "possible", true, false),
    ]);
    assert.deepEqual(Array.from(existingSelection), ["Work/Tasks"]);
  });

  await it("strips non-existent default placeholders when real folders are applied", () => {
    const cleaned = cleanPlaceholderTaskFolders(
      ["Work/Tasks", "Agents/Tasks", "Tasks", "Work/Queue"],
      new Set(["Work/Tasks", "Work/Queue"]),
    );
    assert.deepEqual(cleaned, ["Work/Tasks", "Work/Queue"]);

    // If no selected folder exists yet, preserve list cleanly
    const fallback = cleanPlaceholderTaskFolders(
      ["Agents/Tasks", "Tasks"],
      new Set(),
    );
    assert.deepEqual(fallback, ["Agents/Tasks", "Tasks"]);
  });
});

void describe("noise path filtering and date-named note detection", async () => {
  await it("detects date-named notes without false positives on dated titles", () => {
    assert.equal(isDateNamedNote("2026-04-10"), true);
    assert.equal(isDateNamedNote("2026-04-10.md"), true);
    assert.equal(isDateNamedNote("2026_04_10"), true);
    assert.equal(isDateNamedNote("20260410"), true);
    assert.equal(isDateNamedNote("Daily/2026-04-10.md"), true);
    assert.equal(isDateNamedNote("2026-04-10 Research digest brief"), false);
    assert.equal(isDateNamedNote("Fix parser"), false);
  });

  await it("matches noise folder patterns cleanly across tokens and CJK names", () => {
    assert.equal(matchExcludedFolderPattern("Documents/Dailynote"), "dailynote");
    assert.equal(
      matchExcludedFolderPattern("Extras/plugins/copilot-conversations"),
      "conversations",
    );
    assert.equal(
      matchExcludedFolderPattern("Projects/beta/历史快照"),
      "快照",
    );
    assert.equal(matchExcludedFolderPattern("Notes/Catalog"), null);
    assert.equal(matchExcludedFolderPattern("Notes/Blog"), null);
    assert.equal(matchExcludedFolderPattern("Notes/Dialog"), null);
    assert.equal(
      shouldIgnoreNotePath(
        "Work/Tasks",
        "2026-04-10",
        true,
        DEFAULT_EXCLUDED_FOLDER_PATTERNS,
      ),
      true,
    );
    assert.equal(
      shouldIgnoreNotePath(
        "Work/Tasks",
        "2026-04-10",
        false,
        DEFAULT_EXCLUDED_FOLDER_PATTERNS,
      ),
      false,
    );
  });
});

void describe("checkbox filter modes and heading context", async () => {
  const fileMeta = {
    path: "Work/Sprint.md",
    basename: "Sprint",
    folder: "Work",
    mtimeMs: 1_700_000_000_000,
    ctimeMs: 1_700_000_000_000,
  };

  await it("collects only agent/AI checkboxes in agent-only mode and all checkboxes in all mode", () => {
    const lines = [
      "# Sprint Notes",
      "- [ ] Buy groceries",
      "- [ ] Audit API schema #ai",
      "- [ ] Run benchmark harness:codex",
      "```md",
      "## AI",
      "```",
      "- [ ] Still personal after code fence",
      "## Agent Queue",
      "- [ ] Summarize weekly PRs",
    ];
    const headingMap = buildHeadingMapForLines(lines);

    assert.equal(headingMap[1], "Sprint Notes");
    assert.equal(headingMap[7], "Sprint Notes");
    assert.equal(headingMap[9], "Agent Queue");

    const agentOnlyResults = lines
      .map((line, idx) =>
        parseCheckboxTaskLine(line, idx, fileMeta, undefined, undefined, {
          headingText: headingMap[idx],
          filterMode: "agent-only",
        }),
      )
      .filter((item): item is AgentTaskItem => item !== null);

    assert.deepEqual(
      agentOnlyResults.map((item) => item.line),
      [2, 3, 9],
    );
    assert.equal(agentOnlyResults[1]?.harness, "codex");

    const allResults = lines
      .map((line, idx) =>
        parseCheckboxTaskLine(line, idx, fileMeta, undefined, undefined, {
          headingText: headingMap[idx],
          filterMode: "all",
        }),
      )
      .filter((item): item is AgentTaskItem => item !== null);

    assert.deepEqual(
      allResults.map((item) => item.line),
      [1, 2, 3, 7, 9],
    );
  });

  await it("includes checkboxes in agent-only mode when containing note has agent frontmatter or tag", () => {
    const fromFrontmatter = parseCheckboxTaskLine(
      "- [ ] Check output formatting",
      3,
      fileMeta,
      undefined,
      { harness: "claude-code" },
      { filterMode: "agent-only" },
    );
    assert.ok(fromFrontmatter);
    assert.equal(fromFrontmatter.harness, "claude-code");

    const fromNoteTag = parseCheckboxTaskLine(
      "- [ ] Verify dataset integrity",
      4,
      fileMeta,
      undefined,
      undefined,
      { fileTags: ["agent"], filterMode: "agent-only" },
    );
    assert.ok(fromNoteTag);
    assert.equal(fromNoteTag.hasAgentSignal, true);
  });
});

void describe("taskScopeMode, excludedTags, pagination, and folder chip helpers", async () => {
  const fileMeta = {
    path: "Work/Tasks/Item.md",
    basename: "Item",
    folder: "Work/Tasks",
    mtimeMs: 1_700_000_000_000,
    ctimeMs: 1_700_000_000_000,
  };

  await it("filters by agent-first scope and excludedTags cleanly", () => {
    const agentTask = extractTaskFromMetadata(
      { ...fileMeta, path: "Work/Tasks/A.md", basename: "A" },
      { status: "todo", harness: "codex", tags: ["backend"] },
    );
    const taggedAiTask = extractTaskFromMetadata(
      { ...fileMeta, path: "Work/Tasks/B.md", basename: "B" },
      { status: "in-progress", tags: ["ai", "router-task"] },
    );
    const plainTask = extractTaskFromMetadata(
      { ...fileMeta, path: "Work/Tasks/C.md", basename: "C" },
      { status: "todo", tags: ["errands"] },
    );
    const excludedTask = extractTaskFromMetadata(
      { ...fileMeta, path: "Work/Tasks/D.md", basename: "D" },
      { status: "todo", harness: "orca", tags: ["personal/home"] },
    );

    const allTasks = [agentTask, taggedAiTask, plainTask, excludedTask];

    const agentOnly = filterAndSortTasks(allTasks, "all", "", "", "agent-first", [
      "personal",
    ]);
    assert.deepEqual(
      agentOnly.map((t) => t.title),
      ["B", "A"],
    );

    const allVisible = filterAndSortTasks(allTasks, "all", "", "", "all", [
      "personal",
    ]);
    assert.deepEqual(
      allVisible.map((t) => t.title),
      ["B", "A", "C"],
    );
  });

  await it("paginates kanban columns (12 active, 6 done) and supports advancing status & folder removal", () => {
    assert.equal(getDefaultColumnLimit("todo"), DEFAULT_KANBAN_COLUMN_LIMIT);
    assert.equal(getDefaultColumnLimit("done"), DEFAULT_DONE_COLUMN_LIMIT);

    const items = Array.from({ length: 20 }, (_, i) => `item-${i + 1}`);
    const page1 = paginateItems(items, 12, KANBAN_COLUMN_PAGE_STEP);
    assert.equal(page1.visible.length, 12);
    assert.equal(page1.remaining, 8);
    assert.equal(page1.nextIncrement, 8);

    const donePage1 = paginateItems(items, 6, KANBAN_COLUMN_PAGE_STEP);
    assert.equal(donePage1.visible.length, 6);
    assert.equal(donePage1.remaining, 14);
    assert.equal(donePage1.nextIncrement, 12);

    assert.equal(getNextTaskStatus("todo"), "in_progress");
    assert.equal(getNextTaskStatus("in_progress"), "review");
    assert.equal(getNextTaskStatus("review"), "done");
    assert.equal(getNextTaskStatus("blocked"), "in_progress");
    assert.equal(getNextTaskStatus("done"), null);

    assert.deepEqual(
      removeFolderFromList(
        ["Work/Tasks", "Documents/Dailynote", "Queue"],
        "/Documents/Dailynote/",
      ),
      ["Work/Tasks", "Queue"],
    );
  });

  await it("normalizes new filtering settings with safe defaults", () => {
    assert.equal(DEFAULT_SETTINGS.ignoreDailyAndArchiveNotes, true);
    assert.equal(DEFAULT_SETTINGS.checkboxFilterMode, "agent-only");
    assert.equal(DEFAULT_SETTINGS.taskScopeMode, "all");
    assert.deepEqual(DEFAULT_SETTINGS.excludedTags, []);

    const normalized = normalizeSettings({
      ignoreDailyAndArchiveNotes: false,
      excludedFolderPatterns: [],
      checkboxFilterMode: "all",
      taskScopeMode: "agent-first",
      excludedTags: ["#Human", "personal", "human"],
    });
    assert.equal(normalized.ignoreDailyAndArchiveNotes, false);
    assert.deepEqual(normalized.excludedFolderPatterns, []);
    assert.equal(normalized.checkboxFilterMode, "all");
    assert.equal(normalized.taskScopeMode, "agent-first");
    assert.deepEqual(normalized.excludedTags, ["human", "personal"]);

    assert.deepEqual(parsePatternList("Daily, /Archive/, daily"), [
      "daily",
      "archive",
    ]);
    assert.deepEqual(parseTagList("#Personal, human, #personal"), [
      "personal",
      "human",
    ]);
  });
});
