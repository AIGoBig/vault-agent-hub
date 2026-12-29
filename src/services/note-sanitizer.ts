const WINDOWS_RESERVED_NAME_RE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;
const YAML_LITERAL_KEYWORD_RE =
  /^(?:true|false|null|yes|no|on|off|~|[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)$/i;

export function sanitizeTaskFileName(rawTitle: string): string {
  const withoutControls = Array.from(rawTitle)
    .filter((ch) => {
      const code = ch.charCodeAt(0);
      return code >= 32 && code !== 127;
    })
    .join("");

  const cleaned = withoutControls
    .trim()
    .replace(/[\\/:*?"<>|#^[\]]/g, "-")
    .replace(/-{2,}/g, "-")
    .replace(/\s+/g, " ")
    .replace(/^[.\-\s]+|[.\-\s]+$/g, "")
    .slice(0, 80)
    .replace(/[.\-\s]+$/g, "")
    .trim();

  if (!cleaned || WINDOWS_RESERVED_NAME_RE.test(cleaned)) {
    return "Agent task";
  }
  return cleaned;
}

export function sanitizeSafeVaultFolder(rawFolder: string): string {
  const segments = rawFolder
    .trim()
    .replace(/\\/g, "/")
    .split("/")
    .map((segment) => segment.trim())
    .filter(
      (segment) =>
        segment.length > 0 &&
        segment !== "." &&
        segment !== ".." &&
        !segment.startsWith("."),
    );
  return segments.length > 0 ? segments.join("/") : "Agents/Tasks";
}

export function yamlScalar(value: string): string {
  if (
    value.length === 0 ||
    /[\r\n]/.test(value) ||
    /[:#[\]{},&*!|>'"%@`]/.test(value) ||
    /^[-?]/.test(value) ||
    value.trim() !== value ||
    YAML_LITERAL_KEYWORD_RE.test(value)
  ) {
    return JSON.stringify(value);
  }
  return value;
}
