import { DEFAULT_HARNESSES } from "../settings/defaults";
import {
  normalizeEffort,
  resolveHarness,
  resolveHarnessFromTags,
} from "./harness-registry";
import {
  hasInlineAgentCheckboxSignal,
  hasNoteAgentSignal,
  isAgentHeading,
} from "./task-filter";
import type {
  AgentTaskItem,
  CheckboxFilterMode,
  HarnessProfile,
  VaultFileMeta,
} from "../types";

const CHECKBOX_LINE_RE = /^(\s*(?:[-*+]|\d+\.)\s+\[)([ xX])(\]\s+)(.+)$/;
const INLINE_TAG_RE = /(?:^|\s)#([A-Za-z0-9_/-]+)/g;
const INLINE_HARNESS_FIELD_RE = /(?:^|\s)harness\s*:\s*([A-Za-z0-9_/-]+)/i;
const INLINE_AGENT_FIELD_RE = /(?:^|\s)agent\s*:\s*([A-Za-z0-9_/-]+)/i;
const ATX_HEADING_RE = /^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/;
const CODE_FENCE_RE = /^\s{0,3}(`{3,}|~{3,})/;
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

export function buildHeadingMapForLines(lines: readonly string[]): string[] {
  const headings: string[] = new Array<string>(lines.length).fill("");
  let currentHeading = "";
  let inFence = false;
  let fenceChar = "";

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const fenceMatch = CODE_FENCE_RE.exec(line);
    if (fenceMatch) {
      const markerChar = fenceMatch[1].charAt(0);
      if (!inFence) {
        inFence = true;
        fenceChar = markerChar;
      } else if (markerChar === fenceChar) {
        inFence = false;
        fenceChar = "";
      }
      headings[index] = currentHeading;
      continue;
    }

    if (!inFence) {
      const headingMatch = ATX_HEADING_RE.exec(line);
      if (headingMatch) {
        currentHeading = headingMatch[1].trim();
      }
    }
    headings[index] = currentHeading;
  }

  return headings;
}

export function shouldIncludeCheckboxTask(
  lineText: string,
  fileFrontmatter: Record<string, unknown> | undefined,
  fileTags: readonly string[],
  headingText: string,
  mode: CheckboxFilterMode,
  harnesses: readonly HarnessProfile[] = DEFAULT_HARNESSES,
): boolean {
  if (mode === "all") {
    return true;
  }
  if (hasInlineAgentCheckboxSignal(lineText)) {
    return true;
  }
  if (hasNoteAgentSignal(fileFrontmatter, fileTags)) {
    return true;
  }
  if (resolveHarnessFromTags(fileTags, harnesses).id.length > 0) {
    return true;
  }
  const inlineTags: string[] = [];
  INLINE_TAG_RE.lastIndex = 0;
  let tagMatch = INLINE_TAG_RE.exec(lineText);
  while (tagMatch !== null) {
    inlineTags.push(tagMatch[1]);
    tagMatch = INLINE_TAG_RE.exec(lineText);
  }
  if (
    inlineTags.length > 0 &&
    resolveHarnessFromTags(inlineTags, harnesses).id.length > 0
  ) {
    return true;
  }
  return isAgentHeading(headingText);
}

export function parseCheckboxTaskLine(
  lineText: string,
  lineIndex: number,
  file: VaultFileMeta,
  harnesses: readonly HarnessProfile[] = DEFAULT_HARNESSES,
  fileFrontmatter?: Record<string, unknown>,
  options?: {
    fileTags?: readonly string[];
    headingText?: string;
    filterMode?: CheckboxFilterMode;
  },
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

  const filterMode = options?.filterMode ?? "all";
  const fileTags = options?.fileTags ?? [];
  const headingText = options?.headingText ?? "";

  if (
    !shouldIncludeCheckboxTask(
      lineText,
      fileFrontmatter,
      fileTags,
      headingText,
      filterMode,
      harnesses,
    )
  ) {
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

  if (!rawHarnessTag) {
    const harnessFieldMatch = INLINE_HARNESS_FIELD_RE.exec(rawBody);
    if (harnessFieldMatch) {
      rawHarnessTag = harnessFieldMatch[1];
    }
  }
  if (!rawAgentTag) {
    const agentFieldMatch = INLINE_AGENT_FIELD_RE.exec(rawBody);
    if (agentFieldMatch) {
      rawAgentTag = agentFieldMatch[1];
    }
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
    [...tags, ...fileTags],
  );

  const hasAgentSignal =
    resolved.id.length > 0 ||
    rawHarnessTag.length > 0 ||
    rawAgentTag.length > 0 ||
    hasInlineAgentCheckboxSignal(lineText) ||
    hasNoteAgentSignal(fileFrontmatter, fileTags) ||
    isAgentHeading(headingText);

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
    hasAgentSignal,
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
