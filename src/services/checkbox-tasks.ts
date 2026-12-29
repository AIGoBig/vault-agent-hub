import { DEFAULT_HARNESSES } from "../settings/defaults";
import { normalizeEffort, resolveHarness } from "./harness-registry";
import type {
  AgentTaskItem,
  HarnessProfile,
  VaultFileMeta,
} from "../types";

const CHECKBOX_LINE_RE = /^(\s*(?:[-*+]|\d+\.)\s+\[)([ xX])(\]\s+)(.+)$/;
const INLINE_TAG_RE = /(?:^|\s)#([A-Za-z0-9_/-]+)/g;
const MAX_LINE_DRIFT_RADIUS = 25;

export interface CheckboxToggleResult {
  content: string;
  changed: boolean;
  matchedLine: number | null;
}

function extractString(
  record: Record<string, unknown> | undefined,
  keys: readonly string[],
): string {
  if (!record) {
    return "";
  }
  for (const key of keys) {
    const value = record[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return "";
}

function normalizeCheckboxText(text: string): string {
  return text.trim().replace(/\s+/g, " ");
}

function stripHarnessAndAgentTags(rawBody: string): string {
  return rawBody
    .replace(/(?:^|\s)#(?:harness|agent)\/[A-Za-z0-9_/-]+/gi, "")
    .replace(/\s+/g, " ")
    .trim();
}

function matchesExpectedCheckboxBody(
  actualRawBody: string,
  expectedText: string,
): boolean {
  const normalizedExpected = normalizeCheckboxText(expectedText);
  if (!normalizedExpected) {
    return true;
  }
  if (normalizeCheckboxText(actualRawBody) === normalizedExpected) {
    return true;
  }
  return (
    normalizeCheckboxText(stripHarnessAndAgentTags(actualRawBody)) ===
    normalizeCheckboxText(stripHarnessAndAgentTags(normalizedExpected))
  );
}

export function parseCheckboxTaskLine(
  lineText: string,
  lineIndex: number,
  file: VaultFileMeta,
  harnesses: readonly HarnessProfile[] = DEFAULT_HARNESSES,
  fileFrontmatter?: Record<string, unknown>,
): AgentTaskItem | null {
  const match = CHECKBOX_LINE_RE.exec(lineText);
  if (!match) {
    return null;
  }

  const marker = match[2];
  const rawBody = match[4].trim();
  if (!rawBody) {
    return null;
  }

  const checked = marker.toLowerCase() === "x";
  let rawHarnessTag = "";
  let rawAgentTag = "";
  const tags: string[] = [];
  const seenTags = new Set<string>();

  INLINE_TAG_RE.lastIndex = 0;
  let tagMatch = INLINE_TAG_RE.exec(rawBody);
  while (tagMatch !== null) {
    const tagToken = tagMatch[1];
    const lowerToken = tagToken.toLowerCase();
    if (lowerToken.startsWith("harness/")) {
      rawHarnessTag = tagToken.slice("harness/".length);
    } else if (lowerToken.startsWith("agent/")) {
      rawAgentTag = tagToken.slice("agent/".length);
    } else if (!seenTags.has(lowerToken)) {
      seenTags.add(lowerToken);
      tags.push(tagToken);
    }
    tagMatch = INLINE_TAG_RE.exec(rawBody);
  }

  const cleanedTitle = stripHarnessAndAgentTags(rawBody);

  const fallbackHarness = extractString(fileFrontmatter, ["harness"]);
  const fallbackAgent = extractString(fileFrontmatter, [
    "agent",
    "owner",
    "assignee",
  ]);
  const fallbackModel = extractString(fileFrontmatter, ["model"]);
  const fallbackEffort = normalizeEffort(fileFrontmatter?.effort);

  const resolved = resolveHarness(
    rawHarnessTag || fallbackHarness,
    rawAgentTag || fallbackAgent,
    harnesses,
  );

  return {
    id: `${file.path}#L${lineIndex}`,
    source: "checkbox",
    line: lineIndex,
    checked,
    checkboxText: rawBody,
    path: file.path,
    title: cleanedTitle || rawBody,
    folder: file.folder,
    statusRaw: checked ? "done" : "todo",
    status: checked ? "done" : "todo",
    agent: rawAgentTag || fallbackAgent || resolved.label,
    harness: resolved.id,
    harnessLabel: resolved.label,
    model: fallbackModel || resolved.profile?.defaultModel || "",
    effort: fallbackEffort || resolved.profile?.defaultEffort || "",
    priority: "none",
    updatedMs: file.mtimeMs,
    summary: `From ${file.basename} (line ${lineIndex + 1})`,
    tags,
  };
}

function findMatchingCheckboxLine(
  lines: readonly string[],
  lineIndex: number,
  expectedText?: string,
): { index: number; match: RegExpExecArray } | null {
  if (lineIndex >= 0 && lineIndex < lines.length) {
    const exactMatch = CHECKBOX_LINE_RE.exec(lines[lineIndex]);
    if (
      exactMatch &&
      (!expectedText ||
        matchesExpectedCheckboxBody(exactMatch[4], expectedText))
    ) {
      return { index: lineIndex, match: exactMatch };
    }
  }

  // Without expected text, never guess a different line.
  if (!expectedText || !expectedText.trim()) {
    return null;
  }

  // Safe bounded drift recovery: expand outward from expected line index.
  const maxRadius = Math.min(MAX_LINE_DRIFT_RADIUS, lines.length);
  for (let delta = 1; delta <= maxRadius; delta += 1) {
    const above = lineIndex - delta;
    const below = lineIndex + delta;
    const candidates: Array<{ index: number; match: RegExpExecArray }> = [];

    if (above >= 0 && above < lines.length) {
      const m = CHECKBOX_LINE_RE.exec(lines[above]);
      if (m && matchesExpectedCheckboxBody(m[4], expectedText)) {
        candidates.push({ index: above, match: m });
      }
    }
    if (below >= 0 && below < lines.length) {
      const m = CHECKBOX_LINE_RE.exec(lines[below]);
      if (m && matchesExpectedCheckboxBody(m[4], expectedText)) {
        candidates.push({ index: below, match: m });
      }
    }

    if (candidates.length === 1) {
      return candidates[0];
    }
    if (candidates.length > 1) {
      // Ambiguous equidistant match — refuse to guess.
      return null;
    }
  }

  return null;
}

export function toggleCheckboxLineSafe(
  content: string,
  lineIndex: number,
  targetChecked: boolean,
  expectedText?: string,
): CheckboxToggleResult {
  const usesCrlf = content.includes("\r\n");
  const lines = usesCrlf ? content.split("\r\n") : content.split("\n");
  const found = findMatchingCheckboxLine(lines, lineIndex, expectedText);

  if (!found) {
    return {
      content,
      changed: false,
      matchedLine: null,
    };
  }

  const nextMarker = targetChecked ? "x" : " ";
  lines[found.index] =
    `${found.match[1]}${nextMarker}${found.match[3]}${found.match[4]}`;
  return {
    content: lines.join(usesCrlf ? "\r\n" : "\n"),
    changed: true,
    matchedLine: found.index,
  };
}

export function toggleCheckboxLineInContent(
  content: string,
  lineIndex: number,
  targetChecked: boolean,
  expectedText?: string,
): string {
  return toggleCheckboxLineSafe(content, lineIndex, targetChecked, expectedText)
    .content;
}
