import { App, TFile, TFolder, normalizePath } from "obsidian";
import { DEFAULT_EXCLUDED_FOLDER_PATTERNS } from "../settings/defaults";
import {
  buildHeadingMapForLines,
  parseCheckboxTaskLine,
  toggleCheckboxLineSafe,
} from "./checkbox-tasks";
import {
  aggregateFolderCandidates,
  aggregateOutputFolderCandidates,
  type FolderFileObservation,
} from "./folder-detector";
import {
  computeBoardCounts,
  extractOutputFromMetadata,
  extractStringField,
  extractTaskFromMetadata,
  parseExternalAgentStatusJson,
  parseTags,
  statusCategoryToFrontmatterValue,
} from "./frontmatter-parser";
import {
  computeHarnessFleet,
  resolveHarnessFromTags,
} from "./harness-registry";
import {
  sanitizeSafeVaultFolder,
  sanitizeTaskFileName,
  yamlScalar,
} from "./note-sanitizer";
import {
  hasExcludedTag,
  hasNoteAgentSignal,
  isDateNamedNote,
  matchExcludedFolderPattern,
} from "./task-filter";
import type {
  AgentOutputItem,
  AgentTaskItem,
  BoardSnapshot,
  CheckboxFilterMode,
  EffortLevel,
  ExternalAgentStatusSnapshot,
  FolderCandidate,
  HarnessProfile,
  OutputFolderCandidate,
  TaskPriority,
  TaskStatusCategory,
  VaultAgentHubSettings,
  VaultFileMeta,
} from "../types";

export interface SampleWorkspaceResult {
  createdFiles: string[];
  skippedFiles: string[];
}

export interface CreateTaskNoteInput {
  title: string;
  folder: string;
  harness: string;
  model: string;
  effort: EffortLevel;
  priority: TaskPriority;
  summary: string;
  tags: string[];
}

const MAX_SCAN_FILES_PER_SECTION = 2500;
const CHECKBOX_READ_BATCH_SIZE = 16;
const MAX_CHECKBOX_TASKS_PER_FILE = 150;
const MAX_TOTAL_CHECKBOX_TASKS = 1000;
const MAX_CHECKBOX_CACHE_ENTRIES = 2000;

interface CheckboxCacheEntry {
  mtime: number;
  size: number;
  harnessKey: string;
  frontmatterKey: string;
  filterMode: CheckboxFilterMode;
  fileTagsKey: string;
  rawCheckboxCount: number;
  tasks: AgentTaskItem[];
}

interface FolderNoiseFilterOptions {
  ignoreDailyAndArchiveNotes: boolean;
  excludedFolderPatterns: readonly string[];
}

const checkboxCacheByApp = new WeakMap<App, Map<string, CheckboxCacheEntry>>();

function getCheckboxCache(app: App): Map<string, CheckboxCacheEntry> {
  let cache = checkboxCacheByApp.get(app);
  if (!cache) {
    cache = new Map<string, CheckboxCacheEntry>();
    checkboxCacheByApp.set(app, cache);
  }
  return cache;
}

function buildHarnessCacheKey(harnesses: readonly HarnessProfile[]): string {
  return harnesses
    .map(
      (h) =>
        `${h.id}:${h.name}:${h.defaultModel}:${h.defaultEffort}:${h.aliases.join(",")}`,
    )
    .join("|");
}

function buildFrontmatterFallbackKey(
  frontmatter: Record<string, unknown> | undefined,
): string {
  if (!frontmatter) {
    return "";
  }
  const fields = [
    frontmatter.harness,
    frontmatter.agent,
    frontmatter.owner,
    frontmatter.assignee,
    frontmatter.model,
    frontmatter.effort,
  ];
  return fields.map((v) => (typeof v === "string" ? v : "")).join("|");
}

function hasHiddenPathSegment(folderPath: string): boolean {
  const segments = folderPath.split("/");
  for (const segment of segments) {
    if (segment.startsWith(".") || segment === "node_modules") {
      return true;
    }
  }
  return false;
}

function collectMarkdownFilesInFolder(
  folder: TFolder,
  out: TFile[],
  limit: number,
  noiseFilter: FolderNoiseFilterOptions,
): void {
  for (const child of folder.children) {
    if (out.length >= limit) {
      return;
    }
    if (child instanceof TFile) {
      if (child.extension.toLowerCase() !== "md") {
        continue;
      }
      if (
        noiseFilter.ignoreDailyAndArchiveNotes &&
        isDateNamedNote(child.basename)
      ) {
        continue;
      }
      out.push(child);
    } else if (child instanceof TFolder) {
      if (child.name.startsWith(".") || child.name === "node_modules") {
        continue;
      }
      if (
        noiseFilter.ignoreDailyAndArchiveNotes &&
        matchExcludedFolderPattern(
          child.path,
          noiseFilter.excludedFolderPatterns,
        ) !== null
      ) {
        continue;
      }
      collectMarkdownFilesInFolder(child, out, limit, noiseFilter);
    }
  }
}

function collectUniqueMarkdownFiles(
  app: App,
  folderPaths: readonly string[],
  noiseFilter: FolderNoiseFilterOptions,
): { files: TFile[]; existingFolderCount: number } {
  const seenPaths = new Set<string>();
  const files: TFile[] = [];
  let existingFolderCount = 0;

  for (const rawFolder of folderPaths) {
    const normalized = normalizePath(rawFolder);
    if (!normalized) {
      continue;
    }
    const abstractFile = app.vault.getAbstractFileByPath(normalized);
    if (!(abstractFile instanceof TFolder)) {
      continue;
    }
    existingFolderCount += 1;

    if (
      noiseFilter.ignoreDailyAndArchiveNotes &&
      matchExcludedFolderPattern(
        normalized,
        noiseFilter.excludedFolderPatterns,
      ) !== null
    ) {
      continue;
    }

    const remaining = MAX_SCAN_FILES_PER_SECTION - files.length;
    if (remaining <= 0) {
      continue;
    }

    const folderFiles: TFile[] = [];
    collectMarkdownFilesInFolder(abstractFile, folderFiles, remaining, noiseFilter);
    for (const file of folderFiles) {
      if (!seenPaths.has(file.path)) {
        seenPaths.add(file.path);
        files.push(file);
        if (files.length >= MAX_SCAN_FILES_PER_SECTION) {
          break;
        }
      }
    }
  }

  return { files, existingFolderCount };
}

function toVaultFileMeta(file: TFile): VaultFileMeta {
  return {
    path: file.path,
    basename: file.basename,
    folder: file.parent ? file.parent.path : "",
    mtimeMs: file.stat.mtime,
    ctimeMs: file.stat.ctime,
  };
}

function getInlineTags(app: App, file: TFile): string[] {
  const cache = app.metadataCache.getFileCache(file);
  if (!cache?.tags) {
    return [];
  }
  return cache.tags.map((entry) => entry.tag);
}

function getFrontmatterRecord(
  app: App,
  file: TFile,
): Record<string, unknown> | undefined {
  const cache = app.metadataCache.getFileCache(file);
  if (!cache?.frontmatter) {
    return undefined;
  }
  return cache.frontmatter;
}

function hasFrontmatterStatus(
  frontmatter: Record<string, unknown> | undefined,
): boolean {
  if (!frontmatter) {
    return false;
  }
  return (
    (typeof frontmatter.status === "string" &&
      frontmatter.status.trim().length > 0) ||
    (typeof frontmatter.state === "string" &&
      frontmatter.state.trim().length > 0)
  );
}

async function readExternalAgentStatus(
  app: App,
  settings: VaultAgentHubSettings,
): Promise<ExternalAgentStatusSnapshot> {
  const normalizedPath = settings.statusJsonPath.trim()
    ? normalizePath(settings.statusJsonPath.trim())
    : "";

  if (!normalizedPath) {
    return {
      sourcePath: "",
      schemaVersion: 2,
      exists: false,
      parseError: null,
      updatedAt: "",
      agents: [],
    };
  }

  const abstractFile = app.vault.getAbstractFileByPath(normalizedPath);
  if (!(abstractFile instanceof TFile)) {
    return {
      sourcePath: normalizedPath,
      schemaVersion: 2,
      exists: false,
      parseError: null,
      updatedAt: "",
      agents: [],
    };
  }

  try {
    const content = await app.vault.cachedRead(abstractFile);
    return parseExternalAgentStatusJson(
      content,
      normalizedPath,
      settings.harnesses,
    );
  } catch {
    return {
      sourcePath: normalizedPath,
      schemaVersion: 2,
      exists: true,
      parseError: "Unable to read status file.",
      updatedAt: "",
      agents: [],
    };
  }
}

async function extractCheckboxTasksFromFile(
  app: App,
  file: TFile,
  settings: VaultAgentHubSettings,
  frontmatter: Record<string, unknown> | undefined,
  fileTags: readonly string[],
  harnessKey: string,
): Promise<{ tasks: AgentTaskItem[]; rawCheckboxCount: number }> {
  const cache = app.metadataCache.getFileCache(file);
  const listItems = cache?.listItems;
  if (!listItems || listItems.length === 0) {
    return { tasks: [], rawCheckboxCount: 0 };
  }

  const taskLineNumbers: number[] = [];
  for (const item of listItems) {
    if (typeof item.task === "string") {
      taskLineNumbers.push(item.position.start.line);
      if (taskLineNumbers.length >= MAX_CHECKBOX_TASKS_PER_FILE) {
        break;
      }
    }
  }
  if (taskLineNumbers.length === 0) {
    return { tasks: [], rawCheckboxCount: 0 };
  }

  const frontmatterKey = buildFrontmatterFallbackKey(frontmatter);
  const fileTagsKey = fileTags.join(",");
  const fileCache = getCheckboxCache(app);
  const cached = fileCache.get(file.path);
  if (
    cached &&
    cached.mtime === file.stat.mtime &&
    cached.size === file.stat.size &&
    cached.harnessKey === harnessKey &&
    cached.frontmatterKey === frontmatterKey &&
    cached.filterMode === settings.checkboxFilterMode &&
    cached.fileTagsKey === fileTagsKey
  ) {
    return {
      tasks: cached.tasks,
      rawCheckboxCount: cached.rawCheckboxCount,
    };
  }

  const content = await app.vault.cachedRead(file);
  const lines = content.split(/\r?\n/);
  const headingMap =
    settings.checkboxFilterMode === "agent-only"
      ? buildHeadingMapForLines(lines)
      : [];
  const fileMeta = toVaultFileMeta(file);
  const tasks: AgentTaskItem[] = [];

  for (const lineNumber of taskLineNumbers) {
    const lineText = lines[lineNumber];
    if (typeof lineText !== "string") {
      continue;
    }
    const parsed = parseCheckboxTaskLine(
      lineText,
      lineNumber,
      fileMeta,
      settings.harnesses,
      frontmatter,
      {
        fileTags,
        headingText: headingMap[lineNumber] ?? "",
        filterMode: settings.checkboxFilterMode,
      },
    );
    if (parsed) {
      tasks.push(parsed);
    }
  }

  if (fileCache.size >= MAX_CHECKBOX_CACHE_ENTRIES) {
    fileCache.clear();
  }
  fileCache.set(file.path, {
    mtime: file.stat.mtime,
    size: file.stat.size,
    harnessKey,
    frontmatterKey,
    filterMode: settings.checkboxFilterMode,
    fileTagsKey,
    rawCheckboxCount: taskLineNumbers.length,
    tasks,
  });

  return { tasks, rawCheckboxCount: taskLineNumbers.length };
}

export async function scanVaultBoard(
  app: App,
  settings: VaultAgentHubSettings,
): Promise<BoardSnapshot> {
  const nowMs = Date.now();
  const harnessKey = buildHarnessCacheKey(settings.harnesses);
  const noiseFilter: FolderNoiseFilterOptions = {
    ignoreDailyAndArchiveNotes: settings.ignoreDailyAndArchiveNotes,
    excludedFolderPatterns: settings.excludedFolderPatterns,
  };

  const taskScan = collectUniqueMarkdownFiles(
    app,
    settings.taskFolders,
    noiseFilter,
  );
  const tasks: AgentTaskItem[] = [];
  const taskPathSet = new Set<string>();
  let totalCheckboxTasks = 0;

  for (
    let offset = 0;
    offset < taskScan.files.length;
    offset += CHECKBOX_READ_BATCH_SIZE
  ) {
    const batch = taskScan.files.slice(
      offset,
      offset + CHECKBOX_READ_BATCH_SIZE,
    );

    const batchResults = await Promise.all(
      batch.map(async (file) => {
        const frontmatter = getFrontmatterRecord(app, file);
        const inlineTags = getInlineTags(app, file);
        const noteTags = parseTags(
          frontmatter?.tags ?? frontmatter?.tag,
          inlineTags,
        );
        const hasStatus = hasFrontmatterStatus(frontmatter);
        const noteHasAgent =
          hasNoteAgentSignal(frontmatter, noteTags) ||
          resolveHarnessFromTags(noteTags, settings.harnesses).id.length > 0;
        let checkboxTasks: AgentTaskItem[] = [];
        let rawCheckboxCount = 0;
        if (
          settings.includeCheckboxTasks &&
          totalCheckboxTasks < MAX_TOTAL_CHECKBOX_TASKS
        ) {
          const extracted = await extractCheckboxTasksFromFile(
            app,
            file,
            settings,
            frontmatter,
            noteTags,
            harnessKey,
          );
          checkboxTasks = extracted.tasks;
          rawCheckboxCount = extracted.rawCheckboxCount;
        }
        return {
          file,
          frontmatter,
          inlineTags,
          noteTags,
          hasStatus,
          noteHasAgent,
          checkboxTasks,
          rawCheckboxCount,
        };
      }),
    );

    for (const item of batchResults) {
      if (
        settings.excludedTags.length > 0 &&
        hasExcludedTag(item.noteTags, settings.excludedTags)
      ) {
        continue;
      }

      const remainingCheckboxBudget = Math.max(
        0,
        MAX_TOTAL_CHECKBOX_TASKS - totalCheckboxTasks,
      );
      const visibleCheckboxes = item.checkboxTasks.filter(
        (task) =>
          settings.excludedTags.length === 0 ||
          !hasExcludedTag(task.tags, settings.excludedTags),
      );
      const cappedCheckboxes =
        visibleCheckboxes.length > remainingCheckboxBudget
          ? visibleCheckboxes.slice(0, remainingCheckboxBudget)
          : visibleCheckboxes;

      const shouldIncludeAsNoteTask =
        item.hasStatus ||
        (item.rawCheckboxCount === 0 && item.noteHasAgent);

      if (shouldIncludeAsNoteTask) {
        tasks.push(
          extractTaskFromMetadata(
            toVaultFileMeta(item.file),
            item.frontmatter,
            settings.statusMapping,
            item.inlineTags,
            settings.harnesses,
          ),
        );
        taskPathSet.add(item.file.path);
      }

      if (cappedCheckboxes.length > 0) {
        tasks.push(...cappedCheckboxes);
        totalCheckboxTasks += cappedCheckboxes.length;
        taskPathSet.add(item.file.path);
      }
    }
  }

  const outputScan = collectUniqueMarkdownFiles(
    app,
    settings.outputFolders,
    noiseFilter,
  );
  const allOutputs: AgentOutputItem[] = outputScan.files
    .filter((file) => !taskPathSet.has(file.path))
    .map((file) =>
      extractOutputFromMetadata(
        toVaultFileMeta(file),
        getFrontmatterRecord(app, file),
        getInlineTags(app, file),
        settings.harnesses,
      ),
    )
    .filter(
      (output) =>
        settings.excludedTags.length === 0 ||
        !hasExcludedTag(output.tags, settings.excludedTags),
    )
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  const externalStatus = await readExternalAgentStatus(app, settings);
  const counts = computeBoardCounts(
    tasks,
    allOutputs,
    nowMs,
    settings.recentWindowDays,
  );
  const fleet = computeHarnessFleet(
    settings.harnesses,
    tasks,
    allOutputs,
    externalStatus,
    nowMs,
    settings.recentWindowDays,
  );

  return {
    tasks,
    outputs: allOutputs.slice(0, settings.recentOutputsLimit),
    externalStatus,
    fleet,
    counts,
    configuredTaskFoldersExist: taskScan.existingFolderCount > 0,
    configuredOutputFoldersExist: outputScan.existingFolderCount > 0,
    scannedAtMs: nowMs,
  };
}

export interface VaultFolderDiscovery {
  taskCandidates: FolderCandidate[];
  outputCandidates: OutputFolderCandidate[];
}

function collectVaultFolderObservations(app: App): FolderFileObservation[] {
  const markdownFiles = app.vault.getMarkdownFiles();
  const observations: FolderFileObservation[] = [];

  for (const file of markdownFiles) {
    const folder = file.parent ? file.parent.path : "";
    if (!folder || folder === "/" || hasHiddenPathSegment(folder)) {
      continue;
    }
    const cache = app.metadataCache.getFileCache(file);
    const frontmatter = cache?.frontmatter;
    const inlineTags = cache?.tags ? cache.tags.map((entry) => entry.tag) : [];
    const tags = parseTags(frontmatter?.tags ?? frontmatter?.tag, inlineTags);
    const hasStatus = hasFrontmatterStatus(frontmatter);
    const hasAgentSignal =
      hasNoteAgentSignal(frontmatter, tags) ||
      resolveHarnessFromTags(tags).id.length > 0;
    const title =
      extractStringField(frontmatter, ["title", "name"]) || file.basename;
    let checkboxCount = 0;
    if (cache?.listItems) {
      for (const item of cache.listItems) {
        if (typeof item.task === "string") {
          checkboxCount += 1;
        }
      }
    }
    observations.push({
      folder,
      title,
      basename: file.basename,
      mtimeMs: file.stat.mtime,
      hasAgentSignal,
      hasStatusFrontmatter: hasStatus,
      checkboxTaskCount: checkboxCount,
    });
  }

  return observations;
}

export function detectVaultFolderCandidates(
  app: App,
  selectedFolders: readonly string[],
  excludedPatterns: readonly string[] = DEFAULT_EXCLUDED_FOLDER_PATTERNS,
): FolderCandidate[] {
  return aggregateFolderCandidates(
    collectVaultFolderObservations(app),
    selectedFolders,
    excludedPatterns,
  );
}

export function detectVaultFolderDiscovery(
  app: App,
  selectedTaskFolders: readonly string[],
  selectedOutputFolders: readonly string[],
  excludedPatterns: readonly string[] = DEFAULT_EXCLUDED_FOLDER_PATTERNS,
): VaultFolderDiscovery {
  const observations = collectVaultFolderObservations(app);
  const taskCandidates = aggregateFolderCandidates(
    observations,
    selectedTaskFolders,
    excludedPatterns,
  );
  const outputCandidates = aggregateOutputFolderCandidates(
    observations,
    selectedOutputFolders,
    selectedTaskFolders,
    excludedPatterns,
  );
  return { taskCandidates, outputCandidates };
}

export async function updateTaskFrontmatterStatus(
  app: App,
  filePath: string,
  nextStatus: TaskStatusCategory,
): Promise<boolean> {
  const abstractFile = app.vault.getAbstractFileByPath(normalizePath(filePath));
  if (!(abstractFile instanceof TFile)) {
    return false;
  }

  await app.fileManager.processFrontMatter(
    abstractFile,
    (frontmatter: Record<string, unknown>) => {
      frontmatter.status = statusCategoryToFrontmatterValue(nextStatus);
      frontmatter.updated = new Date().toISOString();
    },
  );
  return true;
}

export async function toggleCheckboxTaskInVault(
  app: App,
  filePath: string,
  lineIndex: number,
  nextChecked: boolean,
  expectedText?: string,
): Promise<boolean> {
  const normalized = normalizePath(filePath);
  const abstractFile = app.vault.getAbstractFileByPath(normalized);
  if (!(abstractFile instanceof TFile)) {
    return false;
  }

  let changed = false;
  await app.vault.process(abstractFile, (content) => {
    const result = toggleCheckboxLineSafe(
      content,
      lineIndex,
      nextChecked,
      expectedText,
    );
    changed = result.changed;
    return result.content;
  });

  if (changed) {
    getCheckboxCache(app).delete(abstractFile.path);
  }
  return changed;
}

export async function createAgentTaskNote(
  app: App,
  input: CreateTaskNoteInput,
): Promise<TFile> {
  const folder = normalizePath(
    sanitizeSafeVaultFolder(input.folder || "Agents/Tasks"),
  );
  await ensureFolderExists(app, folder);

  const baseName = sanitizeTaskFileName(input.title);
  let targetPath = normalizePath(`${folder}/${baseName}.md`);
  let suffix = 2;
  while (app.vault.getAbstractFileByPath(targetPath)) {
    targetPath = normalizePath(`${folder}/${baseName} ${suffix}.md`);
    suffix += 1;
  }

  const nowIso = new Date().toISOString();
  const safeTitle = input.title.trim().replace(/[\r\n]+/g, " ");
  const frontmatterLines: string[] = [
    "---",
    `title: ${yamlScalar(safeTitle)}`,
    "status: todo",
  ];
  if (input.harness.trim()) {
    frontmatterLines.push(`harness: ${yamlScalar(input.harness.trim())}`);
  }
  if (input.model.trim()) {
    frontmatterLines.push(`model: ${yamlScalar(input.model.trim())}`);
  }
  frontmatterLines.push(`effort: ${input.effort}`);
  if (input.priority !== "none") {
    frontmatterLines.push(`priority: ${input.priority}`);
  }
  frontmatterLines.push(`updated: ${nowIso}`);
  if (input.summary.trim()) {
    frontmatterLines.push(`summary: ${yamlScalar(input.summary.trim())}`);
  }
  if (input.tags.length > 0) {
    frontmatterLines.push("tags:");
    for (const tag of input.tags) {
      frontmatterLines.push(`  - ${yamlScalar(tag)}`);
    }
  }
  frontmatterLines.push("---", "");

  const bodyLines = [`# ${safeTitle}`, ""];
  if (input.summary.trim()) {
    bodyLines.push(input.summary.trim(), "");
  }
  bodyLines.push("## Notes", "", "- ", "");

  return app.vault.create(
    targetPath,
    `${frontmatterLines.join("\n")}\n${bodyLines.join("\n")}`,
  );
}

export function isPathRelevantToSettings(
  filePath: string,
  settings: VaultAgentHubSettings,
): boolean {
  const normalizedFile = normalizePath(filePath);
  if (settings.statusJsonPath.trim()) {
    const normalizedStatus = normalizePath(settings.statusJsonPath.trim());
    if (normalizedFile === normalizedStatus) {
      return true;
    }
  }

  const allFolders = [...settings.taskFolders, ...settings.outputFolders];
  for (const folder of allFolders) {
    const normalizedFolder = normalizePath(folder);
    if (!normalizedFolder) {
      continue;
    }
    if (
      normalizedFile === normalizedFolder ||
      normalizedFile.startsWith(`${normalizedFolder}/`)
    ) {
      return true;
    }
  }

  return false;
}

async function ensureFolderExists(app: App, folderPath: string): Promise<void> {
  const normalized = normalizePath(folderPath);
  if (!normalized) {
    return;
  }
  const segments = normalized.split("/");
  let current = "";
  for (const segment of segments) {
    current = current ? `${current}/${segment}` : segment;
    const existing = app.vault.getAbstractFileByPath(current);
    if (!existing) {
      await app.vault.createFolder(current);
    }
  }
}

export async function createSampleWorkspace(
  app: App,
  settings: VaultAgentHubSettings,
): Promise<SampleWorkspaceResult> {
  const taskFolder = normalizePath(settings.taskFolders[0] || "Agents/Tasks");
  const outputFolder = normalizePath(
    settings.outputFolders[0] || "Agents/Outputs",
  );
  const statusJsonPath = normalizePath(
    settings.statusJsonPath.trim() || "Agents/agent-status.json",
  );

  await ensureFolderExists(app, taskFolder);
  await ensureFolderExists(app, outputFolder);

  const statusDirIndex = statusJsonPath.lastIndexOf("/");
  if (statusDirIndex > 0) {
    await ensureFolderExists(app, statusJsonPath.slice(0, statusDirIndex));
  }

  const todayIso = new Date().toISOString().slice(0, 10);
  const nowIso = new Date().toISOString();

  const starterFiles: Array<{ path: string; content: string }> = [
    {
      path: `${taskFolder}/Audit weekly research digest.md`,
      content: [
        "---",
        "title: Audit weekly research digest",
        "status: in-progress",
        "harness: claude-code",
        "model: claude-sonnet-4",
        "effort: high",
        "priority: high",
        `updated: ${nowIso}`,
        "summary: Synthesizing 14 paper summaries into a concise reading brief.",
        "tags:",
        "  - research",
        "  - digest",
        "---",
        "",
        "# Audit weekly research digest",
        "",
        "Collecting key takeaways from recent literature notes and flagging open questions for review.",
        "",
      ].join("\n"),
    },
    {
      path: `${taskFolder}/Draft release changelog.md`,
      content: [
        "---",
        "title: Draft release changelog",
        "status: needs-review",
        "harness: codex",
        "model: gpt-5.3-codex",
        "effort: high",
        "priority: medium",
        `updated: ${nowIso}`,
        "summary: Draft notes ready for human sign-off before tagging a release.",
        "tags:",
        "  - docs",
        "  - release",
        "---",
        "",
        "# Draft release changelog",
        "",
        "Review the highlights section and verify installation examples.",
        "",
      ].join("\n"),
    },
    {
      path: `${taskFolder}/Triage incoming reading inbox.md`,
      content: [
        "---",
        "title: Triage incoming reading inbox",
        "status: todo",
        "harness: orca",
        "effort: medium",
        "priority: low",
        `updated: ${todayIso}`,
        "summary: Tag clipped articles by topic and archive duplicates.",
        "tags:",
        "  - inbox",
        "  - cleanup",
        "---",
        "",
        "# Triage incoming reading inbox",
        "",
        "Queued for the next scheduled run.",
        "",
      ].join("\n"),
    },
    {
      path: `${taskFolder}/Index architecture notes.md`,
      content: [
        "---",
        "title: Index architecture notes",
        "status: done",
        "harness: antigravity",
        "effort: high",
        "priority: medium",
        `updated: ${todayIso}`,
        "summary: Linked 9 architecture decision records into the master index.",
        "tags:",
        "  - architecture",
        "  - knowledge",
        "---",
        "",
        "# Index architecture notes",
        "",
        "Completed without broken links.",
        "",
      ].join("\n"),
    },
    {
      path: `${taskFolder}/Weekly agent checklist.md`,
      content: [
        "# Weekly agent checklist",
        "",
        "- [ ] Verify nightly summary outputs #harness/codex #qa",
        "- [ ] Review open research questions #harness/claude-code #research",
        "- [x] Sync vault folder index #harness/orca #maintenance",
        "",
      ].join("\n"),
    },
    {
      path: `${outputFolder}/${todayIso} Research digest brief.md`,
      content: [
        "---",
        "title: Weekly research digest brief",
        "harness: claude-code",
        "model: claude-sonnet-4",
        "summary: Top 5 insights distilled from this week's saved papers.",
        "tags:",
        "  - output",
        "  - research",
        "---",
        "",
        "# Weekly research digest brief",
        "",
        "- Summarized recurring themes across agent evaluation benchmarks.",
        "- Highlighted three open questions to follow up next week.",
        "",
      ].join("\n"),
    },
    {
      path: `${outputFolder}/${todayIso} Knowledge graph audit.md`,
      content: [
        "---",
        "title: Knowledge graph audit",
        "harness: codex",
        "model: gpt-5.3-codex",
        "summary: Checked 42 notes for missing frontmatter fields and orphan links.",
        "tags:",
        "  - output",
        "  - audit",
        "---",
        "",
        "# Knowledge graph audit",
        "",
        "All checked notes now include normalized status and tag metadata.",
        "",
      ].join("\n"),
    },
    {
      path: statusJsonPath,
      content: `${JSON.stringify(
        {
          schemaVersion: 2,
          updatedAt: nowIso,
          agents: [
            {
              name: "Research Worker",
              harness: "claude-code",
              model: "claude-sonnet-4",
              effort: "high",
              state: "running",
              task: "Audit weekly research digest",
              updatedAt: nowIso,
            },
            {
              name: "Release Builder",
              harness: "codex",
              model: "gpt-5.3-codex",
              effort: "high",
              state: "idle",
              task: "Draft release changelog",
              updatedAt: nowIso,
            },
            {
              name: "Coordinator",
              harness: "orca",
              effort: "medium",
              state: "blocked",
              task: "Waiting for inbox folder approval",
              updatedAt: nowIso,
            },
          ],
        },
        null,
        2,
      )}\n`,
    },
  ];

  const createdFiles: string[] = [];
  const skippedFiles: string[] = [];

  for (const fileSpec of starterFiles) {
    const normalized = normalizePath(fileSpec.path);
    const existing = app.vault.getAbstractFileByPath(normalized);
    if (existing) {
      skippedFiles.push(normalized);
      continue;
    }
    await app.vault.create(normalized, fileSpec.content);
    createdFiles.push(normalized);
  }

  return { createdFiles, skippedFiles };
}
