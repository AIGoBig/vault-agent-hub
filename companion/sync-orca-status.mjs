#!/usr/bin/env node
/**
 * Optional standalone companion script for Vault Agent Hub.
 * Reads local Orca bot work/item status via `orca` CLI and writes
 * a Schema v2 `agent-status.json` file into your vault.
 *
 * This script is never imported by `src/` or bundled into `main.js`.
 */

import { execFileSync } from "node:child_process";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";

const DEFAULT_OUTPUT_REL = "Agents/agent-status.json";

export function parseCliArgs(argv) {
  const options = {
    vault: "",
    output: DEFAULT_OUTPUT_REL,
    bot: "",
    dryRun: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (arg === "--dry-run") {
      options.dryRun = true;
    } else if (arg === "--vault" && i + 1 < argv.length) {
      options.vault = argv[i + 1];
      i += 1;
    } else if (arg === "--output" && i + 1 < argv.length) {
      options.output = argv[i + 1];
      i += 1;
    } else if (arg === "--bot" && i + 1 < argv.length) {
      options.bot = argv[i + 1];
      i += 1;
    }
  }

  return options;
}

function asArray(parsed) {
  if (Array.isArray(parsed)) {
    return parsed;
  }
  if (parsed && typeof parsed === "object") {
    for (const key of ["items", "work", "workers", "rows", "data", "results"]) {
      if (Array.isArray(parsed[key])) {
        return parsed[key];
      }
    }
  }
  return [];
}

function readFirstString(obj, keys) {
  if (!obj || typeof obj !== "object") {
    return "";
  }
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
  }
  return "";
}

function mapOrcaState(rawState) {
  const token = String(rawState || "")
    .trim()
    .toLowerCase()
    .replace(/[\s_]+/g, "-");
  if (
    token === "running" ||
    token === "working" ||
    token === "in-progress" ||
    token === "active"
  ) {
    return "running";
  }
  if (
    token === "blocked" ||
    token === "waiting" ||
    token === "needs-you" ||
    token === "paused"
  ) {
    return "blocked";
  }
  if (token === "failed" || token === "error" || token === "crashed") {
    return "error";
  }
  if (
    token === "idle" ||
    token === "done" ||
    token === "completed" ||
    token === "succeeded" ||
    token === "planned"
  ) {
    return "idle";
  }
  return "unknown";
}

function sanitizeUrl(rawUrl) {
  const trimmed = String(rawUrl || "").trim();
  const lower = trimmed.toLowerCase();
  if (
    lower.startsWith("https://") ||
    lower.startsWith("http://") ||
    lower.startsWith("obsidian://")
  ) {
    return trimmed;
  }
  return "";
}

export function parseOrcaWorkJson(rawJson) {
  if (!rawJson || !rawJson.trim()) {
    return [];
  }
  let parsed;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return [];
  }

  return asArray(parsed)
    .filter((row) => row && typeof row === "object")
    .map((row, index) => {
      const name =
        readFirstString(row, ["worker", "name", "agent", "title", "id"]) ||
        `Orca Worker ${index + 1}`;
      const harness =
        readFirstString(row, ["harness", "agentType", "agent", "runner"]) ||
        "orca";
      const model = readFirstString(row, ["model"]);
      const effort = readFirstString(row, ["effort", "reasoningEffort"]);
      const state = mapOrcaState(
        readFirstString(row, ["state", "status", "lifecycle"]),
      );
      const task = readFirstString(row, [
        "task",
        "subject",
        "title",
        "source",
        "summary",
      ]);
      const updatedAt = readFirstString(row, [
        "updatedAt",
        "updated_at",
        "lastUpdated",
      ]);
      const sessionUrl = sanitizeUrl(
        readFirstString(row, ["sessionUrl", "prUrl", "pr_url", "url", "link"]),
      );

      const entry = {
        name,
        harness,
        state,
        task,
      };
      if (model) {
        entry.model = model;
      }
      if (effort) {
        entry.effort = effort;
      }
      if (updatedAt) {
        entry.updatedAt = updatedAt;
      }
      if (sessionUrl) {
        entry.sessionUrl = sessionUrl;
      }
      return entry;
    });
}

export function parseOrcaItemsJson(rawJson) {
  if (!rawJson || !rawJson.trim()) {
    return [];
  }
  let parsed;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return [];
  }

  return asArray(parsed)
    .filter((row) => row && typeof row === "object")
    .map((row, index) => {
      const title =
        readFirstString(row, ["title", "subject", "summary", "id"]) ||
        `Orca Item ${index + 1}`;
      const botName =
        readFirstString(row, ["bot", "owner", "assignee"]) || "Orca Bot";
      const state = mapOrcaState(readFirstString(row, ["status", "state"]));
      const updatedAt = readFirstString(row, [
        "updatedAt",
        "updated_at",
        "modifiedAt",
      ]);
      const sessionUrl = sanitizeUrl(
        readFirstString(row, ["url", "prUrl", "link"]),
      );

      const entry = {
        name: botName,
        harness: "orca",
        state,
        task: title,
      };
      if (updatedAt) {
        entry.updatedAt = updatedAt;
      }
      if (sessionUrl) {
        entry.sessionUrl = sessionUrl;
      }
      return entry;
    });
}

export function buildStatusPayload(workEntries, itemEntries, nowIso) {
  const timestamp = nowIso || new Date().toISOString();
  const seen = new Set();
  const agents = [];

  for (const entry of [...workEntries, ...itemEntries]) {
    const key = `${entry.name}::${entry.task}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    agents.push({
      ...entry,
      updatedAt: entry.updatedAt || timestamp,
    });
  }

  return {
    schemaVersion: 2,
    source: "orca-cli",
    updatedAt: timestamp,
    agents,
  };
}

function runOrcaCommand(args) {
  try {
    return execFileSync("orca", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      timeout: 15_000,
    });
  } catch {
    return "";
  }
}

function printUsage() {
  console.log(`Usage:
  node companion/sync-orca-status.mjs --vault <path-to-vault> [--output Agents/agent-status.json] [--bot <name>] [--dry-run]

Options:
  --vault <path>       Absolute or relative path to your Obsidian vault (required)
  --output <rel-path>  Vault-relative JSON output path (default: ${DEFAULT_OUTPUT_REL})
  --bot <name>         Optional Orca bot name filter
  --dry-run            Print Schema v2 JSON to stdout instead of writing to disk
  --help               Show this help message`);
}

function main() {
  const options = parseCliArgs(process.argv.slice(2));
  if (options.help) {
    printUsage();
    process.exit(0);
  }
  if (!options.vault) {
    console.error("Error: --vault <path> is required.");
    printUsage();
    process.exit(1);
  }

  const botArgs = options.bot ? ["--bot", options.bot] : [];
  const workRaw = runOrcaCommand(["bot", "work", "list", ...botArgs, "--json"]);
  const itemRaw = runOrcaCommand(["bot", "item", "list", ...botArgs, "--json"]);

  const payload = buildStatusPayload(
    parseOrcaWorkJson(workRaw),
    parseOrcaItemsJson(itemRaw),
  );
  const serialized = `${JSON.stringify(payload, null, 2)}\n`;

  if (options.dryRun) {
    process.stdout.write(serialized);
    return;
  }

  const vaultRoot = resolve(options.vault);
  const targetPath = isAbsolute(options.output)
    ? options.output
    : resolve(vaultRoot, options.output);

  mkdirSync(dirname(targetPath), { recursive: true });
  const tempPath = `${targetPath}.tmp`;
  writeFileSync(tempPath, serialized, "utf8");
  renameSync(tempPath, targetPath);
  console.log(
    `Synced ${payload.agents.length} Orca status entries to ${targetPath}`,
  );
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  main();
}
