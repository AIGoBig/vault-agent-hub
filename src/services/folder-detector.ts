import {
  DEFAULT_EXCLUDED_FOLDER_PATTERNS,
  sanitizeRelativeFolder,
} from "../settings/defaults";
import {
  classifyNoisePatternReason,
  hasOutputFolderNameSignal,
  hasTaskOrAgentFolderNameSignal,
  isDateNamedNote,
  matchExcludedFolderPattern,
} from "./task-filter";
import type {
  FolderCandidate,
  FolderConfidence,
  OutputFolderCandidate,
} from "../types";

const MAX_SAMPLE_TITLES = 3;
export const MAX_AUTO_SELECT_RECOMMENDED = 3;
export const MAX_AUTO_SELECT_OUTPUT_FOLDERS = 2;
export const DEFAULT_OUTPUT_RECENCY_DAYS = 30;
const MS_PER_DAY = 24 * 60 * 60 * 1000;

const CONFIDENCE_SORT_ORDER: Record<FolderConfidence, number> = {
  recommended: 0,
  possible: 1,
  noise: 2,
};

export interface FolderFileObservation {
  folder: string;
  title?: string;
  basename?: string;
  mtimeMs?: number;
  hasAgentSignal?: boolean;
  hasStatusFrontmatter: boolean;
  checkboxTaskCount: number;
  agentCheckboxCount?: number;
}

interface FolderBucket {
  agentNoteCount: number;
  statusNoteCount: number;
  checkboxTaskCount: number;
  agentCheckboxCount: number;
  markdownCount: number;
  dateNamedNoteCount: number;
  matchedNoteCount: number;
  dateNamedMatchedCount: number;
  agentSamples: string[];
  statusSamples: string[];
  checkboxSamples: string[];
}

function pushUniqueSample(target: string[], rawTitle: string): void {
  const title = rawTitle.trim();
  if (!title || target.length >= MAX_SAMPLE_TITLES) {
    return;
  }
  const key = title.toLowerCase();
  if (!target.some((existing) => existing.toLowerCase() === key)) {
    target.push(title);
  }
}

function collectSampleTitles(bucket: FolderBucket): string[] {
  const result: string[] = [];
  for (const group of [
    bucket.agentSamples,
    bucket.statusSamples,
    bucket.checkboxSamples,
  ]) {
    for (const title of group) {
      pushUniqueSample(result, title);
      if (result.length >= MAX_SAMPLE_TITLES) {
        return result;
      }
    }
  }
  return result;
}

export function aggregateFolderCandidates(
  observations: readonly FolderFileObservation[],
  selectedFolders: readonly string[],
  excludedPatterns: readonly string[] = DEFAULT_EXCLUDED_FOLDER_PATTERNS,
): FolderCandidate[] {
  const selectedSet = new Set(
    selectedFolders
      .map((folder) => sanitizeRelativeFolder(folder))
      .filter((folder) => folder.length > 0),
  );
  const buckets = new Map<string, FolderBucket>();

  for (const obs of observations) {
    const folder = sanitizeRelativeFolder(obs.folder);
    if (!folder) {
      continue;
    }
    let bucket = buckets.get(folder);
    if (!bucket) {
      bucket = {
        agentNoteCount: 0,
        statusNoteCount: 0,
        checkboxTaskCount: 0,
        agentCheckboxCount: 0,
        markdownCount: 0,
        dateNamedNoteCount: 0,
        matchedNoteCount: 0,
        dateNamedMatchedCount: 0,
        agentSamples: [],
        statusSamples: [],
        checkboxSamples: [],
      };
      buckets.set(folder, bucket);
    }

    bucket.markdownCount += 1;
    const basename = obs.basename ?? obs.title ?? "";
    const displayTitle = (obs.title ?? obs.basename ?? "").trim();
    const isDated = basename ? isDateNamedNote(basename) : false;
    if (isDated) {
      bucket.dateNamedNoteCount += 1;
    }

    const agentCheckboxes = obs.agentCheckboxCount ?? 0;
    const isAgentNote = Boolean(obs.hasAgentSignal) || agentCheckboxes > 0;
    const hasTaskSignal =
      isAgentNote || obs.hasStatusFrontmatter || obs.checkboxTaskCount > 0;

    if (isAgentNote) {
      bucket.agentNoteCount += 1;
      if (displayTitle) {
        pushUniqueSample(bucket.agentSamples, displayTitle);
      }
    }
    if (obs.hasStatusFrontmatter) {
      bucket.statusNoteCount += 1;
      if (displayTitle) {
        pushUniqueSample(bucket.statusSamples, displayTitle);
      }
    }
    if (obs.checkboxTaskCount > 0) {
      bucket.checkboxTaskCount += obs.checkboxTaskCount;
      if (displayTitle) {
        pushUniqueSample(bucket.checkboxSamples, displayTitle);
      }
    }
    if (agentCheckboxes > 0) {
      bucket.agentCheckboxCount += agentCheckboxes;
    }
    if (hasTaskSignal) {
      bucket.matchedNoteCount += 1;
      if (isDated) {
        bucket.dateNamedMatchedCount += 1;
      }
    }
  }

  const candidates: FolderCandidate[] = [];

  for (const [folder, stats] of buckets.entries()) {
    const alreadySelected = selectedSet.has(folder);
    const hasAnySignal =
      stats.agentNoteCount > 0 ||
      stats.statusNoteCount > 0 ||
      stats.checkboxTaskCount > 0;
    if (!hasAnySignal && !alreadySelected) {
      continue;
    }

    const matchedNoisePattern = matchExcludedFolderPattern(
      folder,
      excludedPatterns,
    );
    const matchedDateRatio =
      stats.matchedNoteCount > 0
        ? stats.dateNamedMatchedCount / stats.matchedNoteCount
        : stats.markdownCount > 0
          ? stats.dateNamedNoteCount / stats.markdownCount
          : 0;
    const isDateHeavy =
      matchedDateRatio > 0.5 &&
      (stats.dateNamedMatchedCount >= 1 || stats.dateNamedNoteCount >= 2);

    let noiseReason = "";
    if (matchedNoisePattern) {
      noiseReason = classifyNoisePatternReason(matchedNoisePattern);
    } else if (isDateHeavy) {
      noiseReason = "Date-named notes";
    }

    const hasFolderSignal = hasTaskOrAgentFolderNameSignal(folder);
    let confidence: FolderConfidence;
    let score: number;

    if (noiseReason) {
      confidence = "noise";
      score = hasAnySignal
        ? Math.min(
            5,
            Math.max(
              1,
              Math.round((stats.agentNoteCount * 2 + stats.statusNoteCount) / 10),
            ),
          )
        : 0;
    } else if (
      stats.agentNoteCount > 0 ||
      (hasFolderSignal &&
        (stats.statusNoteCount > 0 || stats.checkboxTaskCount > 0)) ||
      stats.statusNoteCount >= 2
    ) {
      confidence = "recommended";
      score =
        stats.agentNoteCount * 12 +
        stats.statusNoteCount * 4 +
        stats.agentCheckboxCount * 3 +
        Math.min(stats.checkboxTaskCount, 20) +
        (hasFolderSignal ? 10 : 0);
    } else {
      confidence = "possible";
      score = stats.statusNoteCount * 3 + Math.min(stats.checkboxTaskCount, 15);
    }

    candidates.push({
      folder,
      agentNoteCount: stats.agentNoteCount,
      statusNoteCount: stats.statusNoteCount,
      checkboxTaskCount: stats.checkboxTaskCount,
      markdownCount: stats.markdownCount,
      dateNamedNoteCount: stats.dateNamedNoteCount,
      score,
      confidence,
      noiseReason,
      sampleTitles: collectSampleTitles(stats),
      alreadySelected,
      existsInVault: true,
    });
  }

  return candidates.sort((a, b) => {
    const confDiff =
      CONFIDENCE_SORT_ORDER[a.confidence] - CONFIDENCE_SORT_ORDER[b.confidence];
    if (confDiff !== 0) {
      return confDiff;
    }
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    if (b.agentNoteCount !== a.agentNoteCount) {
      return b.agentNoteCount - a.agentNoteCount;
    }
    if (b.statusNoteCount !== a.statusNoteCount) {
      return b.statusNoteCount - a.statusNoteCount;
    }
    return a.folder.localeCompare(b.folder);
  });
}

export function computeInitialAutoDetectSelection(
  candidates: readonly FolderCandidate[],
  maxAutoSelect: number = MAX_AUTO_SELECT_RECOMMENDED,
): Set<string> {
  const selected = new Set<string>();

  // Keep existing valid non-noise folders that exist in the vault.
  for (const candidate of candidates) {
    if (
      candidate.alreadySelected &&
      candidate.existsInVault &&
      candidate.confidence !== "noise"
    ) {
      selected.add(candidate.folder);
    }
  }

  if (selected.size > 0) {
    return selected;
  }

  // Otherwise pre-select only top high-confidence recommended folders (never noise).
  const recommended = candidates.filter(
    (candidate) =>
      candidate.confidence === "recommended" && candidate.existsInVault,
  );
  for (const candidate of recommended.slice(0, Math.max(0, maxAutoSelect))) {
    selected.add(candidate.folder);
  }

  return selected;
}

interface OutputFolderBucket {
  recentNoteCount: number;
  agentOutputCount: number;
  markdownCount: number;
  dateNamedNoteCount: number;
  latestMtimeMs: number;
  recentAgentEntries: Array<{ title: string; mtimeMs: number }>;
  recentPlainEntries: Array<{ title: string; mtimeMs: number }>;
}

function collectOutputSampleTitles(bucket: OutputFolderBucket): string[] {
  const result: string[] = [];
  const sortedAgent = [...bucket.recentAgentEntries].sort(
    (a, b) => b.mtimeMs - a.mtimeMs,
  );
  const sortedPlain = [...bucket.recentPlainEntries].sort(
    (a, b) => b.mtimeMs - a.mtimeMs,
  );

  for (const entry of [...sortedAgent, ...sortedPlain]) {
    pushUniqueSample(result, entry.title);
    if (result.length >= MAX_SAMPLE_TITLES) {
      return result;
    }
  }
  return result;
}

export function aggregateOutputFolderCandidates(
  observations: readonly FolderFileObservation[],
  selectedOutputFolders: readonly string[],
  taskFolders: readonly string[] = [],
  excludedPatterns: readonly string[] = DEFAULT_EXCLUDED_FOLDER_PATTERNS,
  nowMs: number = Date.now(),
  recentWindowDays: number = DEFAULT_OUTPUT_RECENCY_DAYS,
): OutputFolderCandidate[] {
  const selectedSet = new Set(
    selectedOutputFolders
      .map((folder) => sanitizeRelativeFolder(folder))
      .filter((folder) => folder.length > 0),
  );
  const taskFolderSet = new Set(
    taskFolders
      .map((folder) => sanitizeRelativeFolder(folder))
      .filter((folder) => folder.length > 0),
  );
  const cutoffMs = nowMs - Math.max(1, recentWindowDays) * MS_PER_DAY;
  const buckets = new Map<string, OutputFolderBucket>();

  for (const obs of observations) {
    const folder = sanitizeRelativeFolder(obs.folder);
    if (!folder) {
      continue;
    }

    let bucket = buckets.get(folder);
    if (!bucket) {
      bucket = {
        recentNoteCount: 0,
        agentOutputCount: 0,
        markdownCount: 0,
        dateNamedNoteCount: 0,
        latestMtimeMs: 0,
        recentAgentEntries: [],
        recentPlainEntries: [],
      };
      buckets.set(folder, bucket);
    }

    bucket.markdownCount += 1;
    const basename = obs.basename ?? obs.title ?? "";
    const displayTitle = (obs.title ?? obs.basename ?? "").trim();
    const isDated = basename ? isDateNamedNote(basename) : false;
    if (isDated) {
      bucket.dateNamedNoteCount += 1;
      continue;
    }

    const mtimeMs =
      typeof obs.mtimeMs === "number" && Number.isFinite(obs.mtimeMs)
        ? obs.mtimeMs
        : 0;
    if (mtimeMs < cutoffMs) {
      continue;
    }

    // Notes with status frontmatter are tracked as tasks rather than deliverables.
    if (obs.hasStatusFrontmatter) {
      continue;
    }

    bucket.recentNoteCount += 1;
    if (mtimeMs > bucket.latestMtimeMs) {
      bucket.latestMtimeMs = mtimeMs;
    }

    if (obs.hasAgentSignal) {
      bucket.agentOutputCount += 1;
      if (displayTitle) {
        bucket.recentAgentEntries.push({ title: displayTitle, mtimeMs });
      }
    } else if (displayTitle) {
      bucket.recentPlainEntries.push({ title: displayTitle, mtimeMs });
    }
  }

  const candidates: OutputFolderCandidate[] = [];

  for (const [folder, stats] of buckets.entries()) {
    const alreadySelected = selectedSet.has(folder);
    if (stats.recentNoteCount === 0 && !alreadySelected) {
      continue;
    }

    // Skip folders that are purely task folders unless explicitly configured as output folders.
    if (
      taskFolderSet.has(folder) &&
      stats.recentNoteCount === 0 &&
      !alreadySelected
    ) {
      continue;
    }

    const matchedNoisePattern = matchExcludedFolderPattern(
      folder,
      excludedPatterns,
    );
    const dateRatio =
      stats.markdownCount > 0
        ? stats.dateNamedNoteCount / stats.markdownCount
        : 0;
    const isDateHeavy = dateRatio > 0.5 && stats.dateNamedNoteCount >= 2;

    let noiseReason = "";
    if (matchedNoisePattern) {
      noiseReason = classifyNoisePatternReason(matchedNoisePattern);
    } else if (isDateHeavy) {
      noiseReason = "Date-named notes";
    }

    const hasOutputSignal = hasOutputFolderNameSignal(folder);
    let confidence: FolderConfidence;
    let score: number;

    if (noiseReason) {
      confidence = "noise";
      score = 0;
    } else if (
      stats.agentOutputCount > 0 ||
      (hasOutputSignal && stats.recentNoteCount > 0)
    ) {
      confidence = "recommended";
      score =
        stats.agentOutputCount * 15 +
        Math.min(stats.recentNoteCount, 25) * 3 +
        (hasOutputSignal ? 14 : 0);
    } else {
      confidence = "possible";
      score = Math.min(stats.recentNoteCount, 20) * 2;
    }

    candidates.push({
      folder,
      recentNoteCount: stats.recentNoteCount,
      agentOutputCount: stats.agentOutputCount,
      markdownCount: stats.markdownCount,
      latestMtimeMs: stats.latestMtimeMs,
      score,
      confidence,
      noiseReason,
      sampleTitles: collectOutputSampleTitles(stats),
      alreadySelected,
      existsInVault: true,
    });
  }

  return candidates.sort((a, b) => {
    const confDiff =
      CONFIDENCE_SORT_ORDER[a.confidence] - CONFIDENCE_SORT_ORDER[b.confidence];
    if (confDiff !== 0) {
      return confDiff;
    }
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    if (b.agentOutputCount !== a.agentOutputCount) {
      return b.agentOutputCount - a.agentOutputCount;
    }
    if (b.recentNoteCount !== a.recentNoteCount) {
      return b.recentNoteCount - a.recentNoteCount;
    }
    if (b.latestMtimeMs !== a.latestMtimeMs) {
      return b.latestMtimeMs - a.latestMtimeMs;
    }
    return a.folder.localeCompare(b.folder);
  });
}

export function computeInitialOutputFolderSelection(
  candidates: readonly OutputFolderCandidate[],
  maxAutoSelect: number = MAX_AUTO_SELECT_OUTPUT_FOLDERS,
): Set<string> {
  const selected = new Set<string>();

  for (const candidate of candidates) {
    if (
      candidate.alreadySelected &&
      candidate.existsInVault &&
      candidate.confidence !== "noise"
    ) {
      selected.add(candidate.folder);
    }
  }

  if (selected.size > 0) {
    return selected;
  }

  const recommended = candidates.filter(
    (candidate) =>
      candidate.confidence === "recommended" && candidate.existsInVault,
  );
  for (const candidate of recommended.slice(0, Math.max(0, maxAutoSelect))) {
    selected.add(candidate.folder);
  }

  return selected;
}
