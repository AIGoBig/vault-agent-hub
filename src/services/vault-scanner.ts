import { App, TFile, TFolder, normalizePath } from "obsidian";
import {
  computeBoardCounts,
  extractOutputFromMetadata,
  extractTaskFromMetadata,
  parseExternalAgentStatusJson,
} from "./frontmatter-parser";
import type {
  AgentOutputItem,
  AgentTaskItem,
  BoardSnapshot,
  ExternalAgentStatusSnapshot,
  VaultAgentHubSettings,
  VaultFileMeta,
} from "../types";

export interface SampleWorkspaceResult {
  createdFiles: string[];
  skippedFiles: string[];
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

async function readExternalAgentStatus(
  app: App,
  statusJsonPath: string,
): Promise<ExternalAgentStatusSnapshot> {
  const normalizedPath = statusJsonPath.trim()
    ? normalizePath(statusJsonPath.trim())
    : "";

  if (!normalizedPath) {
    return {
      sourcePath: "",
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
      exists: false,
      parseError: null,
      updatedAt: "",
      agents: [],
    };
  }

  try {
    const content = await app.vault.cachedRead(abstractFile);
    return parseExternalAgentStatusJson(content, normalizedPath);
  } catch {
    return {
      sourcePath: normalizedPath,
      exists: true,
      parseError: "Unable to read status file.",
      updatedAt: "",
      agents: [],
    };
  }
}

export async function scanVaultBoard(
  app: App,
  settings: VaultAgentHubSettings,
): Promise<BoardSnapshot> {
  const nowMs = Date.now();

  const taskScan = collectUniqueMarkdownFiles(app, settings.taskFolders);
  const tasks: AgentTaskItem[] = taskScan.files.map((file) =>
    extractTaskFromMetadata(
      toVaultFileMeta(file),
      getFrontmatterRecord(app, file),
      settings.statusMapping,
      getInlineTags(app, file),
    ),
  );

  const taskPathSet = new Set(tasks.map((task) => task.path));
  const outputScan = collectUniqueMarkdownFiles(app, settings.outputFolders);
  const allOutputs: AgentOutputItem[] = outputScan.files
    .filter((file) => !taskPathSet.has(file.path))
    .map((file) =>
      extractOutputFromMetadata(
        toVaultFileMeta(file),
        getFrontmatterRecord(app, file),
        getInlineTags(app, file),
      ),
    )
    .sort((a, b) => b.mtimeMs - a.mtimeMs);

  const externalStatus = await readExternalAgentStatus(
    app,
    settings.statusJsonPath,
  );

  const counts = computeBoardCounts(
    tasks,
    allOutputs,
    nowMs,
    settings.recentWindowDays,
  );

  return {
    tasks,
    outputs: allOutputs.slice(0, settings.recentOutputsLimit),
    externalStatus,
    counts,
    configuredTaskFoldersExist: taskScan.existingFolderCount > 0,
    configuredOutputFoldersExist: outputScan.existingFolderCount > 0,
    scannedAtMs: nowMs,
  };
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
        "agent: Research Agent",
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
        "agent: Docs Agent",
        "priority: medium",
        `updated: ${nowIso}`,
        "summary: Draft notes ready for human sign-off before tagging v0.1.0.",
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
        "agent: Triage Agent",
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
        "agent: Knowledge Agent",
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
      path: `${outputFolder}/${todayIso} Research digest brief.md`,
      content: [
        "---",
        "title: Weekly research digest brief",
        "agent: Research Agent",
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
        "agent: Knowledge Agent",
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
          updatedAt: nowIso,
          agents: [
            {
              name: "Research Agent",
              state: "running",
              task: "Audit weekly research digest",
              updatedAt: nowIso,
            },
            {
              name: "Docs Agent",
              state: "idle",
              task: "Draft release changelog",
              updatedAt: nowIso,
            },
            {
              name: "Triage Agent",
              state: "blocked",
              task: "Waiting for inbox folder sync",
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
