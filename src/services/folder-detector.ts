import { sanitizeRelativeFolder } from "../settings/defaults";
import type { FolderCandidate } from "../types";

export interface FolderFileObservation {
  folder: string;
  hasStatusFrontmatter: boolean;
  checkboxTaskCount: number;
}

export function aggregateFolderCandidates(
  observations: readonly FolderFileObservation[],
  selectedFolders: readonly string[],
): FolderCandidate[] {
  const selectedSet = new Set(
    selectedFolders.map((folder) => sanitizeRelativeFolder(folder)),
  );
  const buckets = new Map<
    string,
    { statusNoteCount: number; checkboxTaskCount: number; markdownCount: number }
  >();

  for (const obs of observations) {
    const folder = sanitizeRelativeFolder(obs.folder);
    if (!folder) {
      continue;
    }
    let bucket = buckets.get(folder);
    if (!bucket) {
      bucket = {
        statusNoteCount: 0,
        checkboxTaskCount: 0,
        markdownCount: 0,
      };
      buckets.set(folder, bucket);
    }
    bucket.markdownCount += 1;
    if (obs.hasStatusFrontmatter) {
      bucket.statusNoteCount += 1;
    }
    if (obs.checkboxTaskCount > 0) {
      bucket.checkboxTaskCount += obs.checkboxTaskCount;
    }
  }

  const candidates: FolderCandidate[] = [];
  for (const [folder, stats] of buckets.entries()) {
    const score = stats.statusNoteCount * 3 + stats.checkboxTaskCount;
    if (score === 0 && !selectedSet.has(folder)) {
      continue;
    }
    candidates.push({
      folder,
      statusNoteCount: stats.statusNoteCount,
      checkboxTaskCount: stats.checkboxTaskCount,
      markdownCount: stats.markdownCount,
      score,
      alreadySelected: selectedSet.has(folder),
    });
  }

  return candidates.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    if (b.statusNoteCount !== a.statusNoteCount) {
      return b.statusNoteCount - a.statusNoteCount;
    }
    if (b.checkboxTaskCount !== a.checkboxTaskCount) {
      return b.checkboxTaskCount - a.checkboxTaskCount;
    }
    return a.folder.localeCompare(b.folder);
  });
}
