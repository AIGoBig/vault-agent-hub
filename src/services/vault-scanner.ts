import { App, TFile, TFolder, normalizePath } from "obsidian";
import {
  parseCheckboxTaskLine,
  toggleCheckboxLineInContent,
} from "./checkbox-tasks";
import {
  aggregateFolderCandidates,
  type FolderFileObservation,
} from "./folder-detector";
import {
  computeBoardCounts,
  extractOutputFromMetadata,
  extractTaskFromMetadata,
  parseExternalAgentStatusJson,
  statusCategoryToFrontmatterValue,
} from "./frontmatter-parser";
import { computeHarnessFleet } from "./harness-registry";
import type {
  AgentOutputItem,
  AgentTaskItem,
  BoardSnapshot,
  EffortLevel,
  ExternalAgentStatusSnapshot,
  FolderCandidate,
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

function collectMarkdownFilesInFolder(folder: TFolder, out: TFile[]): void {
  for (const child of folder.children) {
    if (child instanceof TFile) {
      if (child.extension.toLowerCase() === "md") {
        out.push(child);
      }
    } else if (child instanceof TFolder) {
      collectMarkdownFilesInFolder(child, out);
    }
  }
}

function collectUniqueMarkdownFiles(
  app: App,
  folderPaths: readonly string[],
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

    const folderFiles: TFile[] = [];
    collectMarkdownFilesInFolder(abstractFile, folderFiles);
    for (const file of folderFiles) {
      if (!seenPaths.has(file.path)) {
        seenPaths.add(file.path);
        files.push(file);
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
): Promise<AgentTaskItem[]> {
  const cache = app.metadataCache.getFileCache(file);
  const listItems = cache?.listItems;
  if (!listItems || listItems.length === 0) {
    return [];
  }

  const taskLineNumbers: number[] = [];
  for (const item of listItems) {
    if (typeof item.task === "string") {
      taskLineNumbers.push(item.position.start.line);
    }
  }
  if (taskLineNumbers.length === 0) {
    return [];
  }

  const content = await app.vault.cachedRead(file);
  const lines = content.split(/\r?\n/);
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
    );
    if (parsed) {
      tasks.push(parsed);
    }
  }

  return tasks;
}

export async function scanVaultBoard(
  app: App,
  settings: VaultAgentHubSettings,
): Promise<BoardSnapshot> {
  const nowMs = Date.now();

  const taskScan = collectUniqueMarkdownFiles(app, settings.taskFolders);
  const tasks: AgentTaskItem[] = [];
  const taskPathSet = new Set<string>();

  for (const file of taskScan.files) {
    const frontmatter = getFrontmatterRecord(app, file);
    const hasStatus = hasFrontmatterStatus(frontmatter);

    let checkboxTasks: AgentTaskItem[] = [];
    if (settings.includeCheckboxTasks) {
      checkboxTasks = await extractCheckboxTasksFromFile(
        app,
        file,
        settings,
        frontmatter,
      );
    }

    if (hasStatus || checkboxTasks.length === 0) {
      tasks.push(
        extractTaskFromMetadata(
          toVaultFileMeta(file),
          frontmatter,
          settings.statusMapping,
          getInlineTags(app, file),
          settings.harnesses,
        ),
      );
      taskPathSet.add(file.path);
    }

    if (checkboxTasks.length > 0) {
      tasks.push(...checkboxTasks);
      taskPathSet.add(file.path);
    }
  }

  const outputScan = collectUniqueMarkdownFiles(app, settings.outputFolders);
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

export function detectVaultFolderCandidates(
  app: App,
  selectedFolders: readonly string[],
): FolderCandidate[] {
  const markdownFiles = app.vault.getMarkdownFiles();
  const observations: FolderFileObservation[] = [];

  for (const file of markdownFiles) {
    const folder = file.parent ? file.parent.path : "";
    if (!folder) {
      continue;
    }
    const cache = app.metadataCache.getFileCache(file);
    const hasStatus = hasFrontmatterStatus(cache?.frontmatter);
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
      hasStatusFrontmatter: hasStatus,
      checkboxTaskCount: checkboxCount,
    });
  }

  return aggregateFolderCandidates(observations, selectedFolders);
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
): Promise<boolean> {
  const abstractFile = app.vault.getAbstractFileByPath(normalizePath(filePath));
  if (!(abstractFile instanceof TFile)) {
    return false;
  }

  await app.vault.process(abstractFile, (content) =>
    toggleCheckboxLineInContent(content, lineIndex, nextChecked),
  );
  return true;
}

function sanitizeFileName(rawTitle: string): string {
  const cleaned = rawTitle
    .trim()
    .replace(/[\\/:*?"<>|]/g, "-")
    .replace(/\s+/g, " ")
    .slice(0, 80)
    .trim();
  return cleaned || "Agent task";
}

function yamlScalar(value: string): string {
  if (/[:#[\]{},&*!|>'"%@`]/.test(value) || value.trim() !== value) {
    return JSON.stringify(value);
  }
  return value;
}

export async function createAgentTaskNote(
  app: App,
  input: CreateTaskNoteInput,
): Promise<TFile> {
  const folder = normalizePath(input.folder.trim() || "Agents/Tasks");
  await ensureFolderExists(app, folder);

  const baseName = sanitizeFileName(input.title);
  let targetPath = normalizePath(`${folder}/${baseName}.md`);
  let suffix = 2;
  while (app.vault.getAbstractFileByPath(targetPath)) {
    targetPath = normalizePath(`${folder}/${baseName} ${suffix}.md`);
    suffix += 1;
  }

  const nowIso = new Date().toISOString();
  const frontmatterLines: string[] = [
    "---",
    `title: ${yamlScalar(input.title.trim())}`,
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

  const bodyLines = [`# ${input.title.trim()}`, ""];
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
