#!/usr/bin/env node
/**
 * Optional standalone companion script for Vault Agent Hub.
 * Reads local Orca bot work/item status via `orca` CLI and writes
 * a Schema v2 `agent-status.json` file into your vault.
 *
 * This script is never imported by `src/` or bundled into `main.js`.
 */

import { execFile } from "node:child_process";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const DEFAULT_OUTPUT_REL = "Agents/agent-status.json";
const DEFAULT_MAX_BOTS = 25;
const DEFAULT_CONCURRENCY = 6;
const DEFAULT_MAX_ENTRIES = 40;
const FALLBACK_RECENT_IDLE_LIMIT = 5;

const STATE_PRIORITY = {
  error: 0,
  blocked: 1,
  running: 2,
  idle: 3,
  unknown: 4,
};

export function parseCliArgs(argv) {
  const options = {
    vault: "",
    output: DEFAULT_OUTPUT_REL,
    bot: "",
    includeCompleted: false,
    includeRemote: false,
    dryRun: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else if (arg === "--dry-run") {
      options.dryRun = true;
    } else if (arg === "--include-completed") {
      options.includeCompleted = true;
    } else if (arg === "--include-remote") {
      options.includeRemote = true;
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

function unwrapRpcEnvelope(parsed) {
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { ok: true, payload: parsed, botName: "" };
  }
  if (parsed.ok === false) {
    return { ok: false, payload: null, botName: "" };
  }
  if (
    parsed.result &&
    typeof parsed.result === "object" &&
    !Array.isArray(parsed.result)
  ) {
    const botName =
      typeof parsed.result.botName === "string"
        ? parsed.result.botName.trim()
        : "";
    return { ok: true, payload: parsed.result, botName };
  }
  const botName =
    typeof parsed.botName === "string" ? parsed.botName.trim() : "";
  return { ok: true, payload: parsed, botName };
}

function asArray(payload, preferredKeys = []) {
  if (Array.isArray(payload)) {
    return payload;
  }
  if (payload && typeof payload === "object") {
    const keys = [
      ...preferredKeys,
      "items",
      "work",
      "workers",
      "bots",
      "rows",
      "data",
      "results",
    ];
    for (const key of keys) {
      if (Array.isArray(payload[key])) {
        return payload[key];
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

function readNestedName(value) {
  if (typeof value === "string" && value.trim().length > 0) {
    return value.trim();
  }
  if (value && typeof value === "object") {
    return readFirstString(value, ["name", "title", "id"]);
  }
  return "";
}

function readTimestampIso(obj, keys) {
  if (!obj || typeof obj !== "object") {
    return "";
  }
  for (const key of keys) {
    const value = obj[key];
    if (typeof value === "string" && value.trim().length > 0) {
      return value.trim();
    }
    if (typeof value === "number" && Number.isFinite(value) && value > 0) {
      const ms = value > 10_000_000_000 ? value : value * 1000;
      const date = new Date(ms);
      if (Number.isFinite(date.getTime())) {
        return date.toISOString();
      }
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
    token === "active" ||
    token === "busy"
  ) {
    return "running";
  }
  if (
    token === "blocked" ||
    token === "waiting" ||
    token === "needs-you" ||
    token === "needs-input" ||
    token === "paused"
  ) {
    return "blocked";
  }
  if (
    token === "failed" ||
    token === "error" ||
    token === "crashed" ||
    token === "abandoned"
  ) {
    return "error";
  }
  if (
    token === "idle" ||
    token === "done" ||
    token === "completed" ||
    token === "succeeded" ||
    token === "planned" ||
    token === "canceled" ||
    token === "cancelled"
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

function extractPrOrLinkUrl(row) {
  const direct = sanitizeUrl(
    readFirstString(row, ["sessionUrl", "prUrl", "pr_url", "url", "link"]),
  );
  if (direct) {
    return direct;
  }
  if (typeof row.pr === "string") {
    const prUrl = sanitizeUrl(row.pr);
    if (prUrl) {
      return prUrl;
    }
  } else if (row.pr && typeof row.pr === "object") {
    const prUrl = sanitizeUrl(readFirstString(row.pr, ["url", "html_url"]));
    if (prUrl) {
      return prUrl;
    }
  }
  if (Array.isArray(row.links)) {
    for (const link of row.links) {
      if (!link || typeof link !== "object") {
        continue;
      }
      const candidate =
        sanitizeUrl(readFirstString(link, ["url", "href"])) ||
        (link.pr && typeof link.pr === "object"
          ? sanitizeUrl(readFirstString(link.pr, ["url", "html_url"]))
          : "");
      if (candidate) {
        return candidate;
      }
    }
  }
  return "";
}

function inferHarnessFromItemLinks(links) {
  if (!Array.isArray(links)) {
    return "";
  }
  for (const link of links) {
    if (!link || typeof link !== "object") {
      continue;
    }
    if (
      link.kind === "dispatch" &&
      (link.state === "working" || link.state === "running")
    ) {
      const agent = readFirstString(link, ["agent", "harness"]);
      if (agent) {
        return agent;
      }
    }
  }
  for (const link of links) {
    if (!link || typeof link !== "object") {
      continue;
    }
    const agent = readFirstString(link, ["agent", "harness"]);
    if (agent) {
      return agent;
    }
  }
  return "";
}

export function parseOrcaBotsJson(rawJson, options = {}) {
  if (!rawJson || !rawJson.trim()) {
    return [];
  }
  let parsed;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return [];
  }
  const envelope = unwrapRpcEnvelope(parsed);
  if (!envelope.ok) {
    return [];
  }

  const includeRemote = Boolean(options.includeRemote);
  return asArray(envelope.payload, ["bots"])
    .filter((row) => row && typeof row === "object")
    .filter((row) => {
      if (includeRemote) {
        return true;
      }
      return !row.server;
    })
    .map((row) => {
      const name = readFirstString(row, ["name", "id"]);
      const agent = readFirstString(row, ["agent", "harness"]) || "orca";
      const environment =
        row.server && typeof row.server === "object"
          ? readFirstString(row.server, ["on", "name"])
          : "";
      return {
        name,
        agent,
        paused: Boolean(row.paused),
        environment,
      };
    })
    .filter((bot) => bot.name.length > 0);
}

export function parseOrcaWorkJson(rawJson, options = {}) {
  if (!rawJson || !rawJson.trim()) {
    return [];
  }
  let parsed;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return [];
  }

  const envelope = unwrapRpcEnvelope(parsed);
  if (!envelope.ok) {
    return [];
  }

  const botName = options.botName || envelope.botName || "";
  const defaultHarness = options.defaultHarness || "";

  return asArray(envelope.payload, ["items", "work", "workers"])
    .filter((row) => row && typeof row === "object")
    .map((row, index) => {
      const workspace = readFirstString(row, ["workspace"]);
      const explicitName = readFirstString(row, ["worker", "name"]);
      let name = explicitName;
      if (!name) {
        if (botName && workspace) {
          name = `${botName} (${workspace})`;
        } else if (botName) {
          name = botName;
        } else {
          name =
            workspace ||
            readFirstString(row, ["agent", "title", "id"]) ||
            `Orca Worker ${index + 1}`;
        }
      }

      const harness =
        readFirstString(row, ["harness", "agentType", "agent", "runner"]) ||
        defaultHarness ||
        "orca";
      const model = readFirstString(row, ["model"]);
      const effort = readFirstString(row, ["effort", "reasoningEffort"]);
      const state = mapOrcaState(
        readFirstString(row, ["state", "status", "lifecycle"]),
      );
      const task =
        readFirstString(row, ["task", "subject", "title", "summary"]) ||
        readNestedName(row.source);
      const updatedAt = readTimestampIso(row, [
        "updatedAt",
        "updated_at",
        "lastUpdated",
        "settledAt",
        "startedAt",
      ]);
      const sessionUrl = extractPrOrLinkUrl(row);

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

export function parseOrcaItemsJson(rawJson, options = {}) {
  if (!rawJson || !rawJson.trim()) {
    return [];
  }
  let parsed;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return [];
  }

  const envelope = unwrapRpcEnvelope(parsed);
  if (!envelope.ok) {
    return [];
  }

  const envelopeBotName = options.botName || envelope.botName || "";
  const defaultHarness = options.defaultHarness || "";

  return asArray(envelope.payload, ["items"])
    .filter((row) => row && typeof row === "object")
    .map((row, index) => {
      const title =
        readFirstString(row, ["title", "subject", "summary", "id"]) ||
        `Orca Item ${index + 1}`;
      const botName =
        readFirstString(row, ["bot"]) ||
        readNestedName(row.assignee) ||
        readNestedName(row.owner) ||
        envelopeBotName ||
        "Orca Bot";
      const harness =
        readFirstString(row, ["harness", "agent"]) ||
        inferHarnessFromItemLinks(row.links) ||
        defaultHarness ||
        "orca";
      const state = mapOrcaState(readFirstString(row, ["status", "state"]));
      const updatedAt = readTimestampIso(row, [
        "updatedAt",
        "lastActivityAt",
        "updated_at",
        "modifiedAt",
        "createdAt",
      ]);
      const sessionUrl = extractPrOrLinkUrl(row);

      const entry = {
        name: botName,
        harness,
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

export function buildStatusPayload(workEntries, itemEntries, nowIso, options = {}) {
  const timestamp = nowIso || new Date().toISOString();
  const maxEntries =
    typeof options.maxEntries === "number" && options.maxEntries > 0
      ? options.maxEntries
      : DEFAULT_MAX_ENTRIES;
  const seen = new Set();
  const merged = [];

  for (const entry of [...workEntries, ...itemEntries]) {
    const key = `${entry.name}::${entry.harness}::${entry.task}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    merged.push({
      ...entry,
      updatedAt: entry.updatedAt || timestamp,
    });
  }

  merged.sort((a, b) => {
    const pA = STATE_PRIORITY[a.state] ?? 4;
    const pB = STATE_PRIORITY[b.state] ?? 4;
    if (pA !== pB) {
      return pA - pB;
    }
    const tA = Date.parse(a.updatedAt || "") || 0;
    const tB = Date.parse(b.updatedAt || "") || 0;
    return tB - tA;
  });

  return {
    schemaVersion: 2,
    source: "orca-cli",
    updatedAt: timestamp,
    agents: merged.slice(0, maxEntries),
  };
}

async function runOrcaCommand(args) {
  try {
    const { stdout } = await execFileAsync("orca", args, {
      encoding: "utf8",
      timeout: 15_000,
      maxBuffer: 4 * 1024 * 1024,
    });
    return stdout || "";
  } catch {
    return "";
  }
}

async function mapWithConcurrency(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;

  async function runNext() {
    while (cursor < items.length) {
      const current = cursor;
      cursor += 1;
      results[current] = await worker(items[current], current);
    }
  }

  const count = Math.min(limit, items.length);
  await Promise.all(Array.from({ length: count }, () => runNext()));
  return results;
}

function filterWorkEntriesForLiveView(workEntries, includeCompleted) {
  if (includeCompleted) {
    return workEntries;
  }
  const active = workEntries.filter(
    (entry) =>
      entry.state === "running" ||
      entry.state === "blocked" ||
      entry.state === "error",
  );
  if (active.length > 0) {
    return active;
  }
  return workEntries
    .slice()
    .sort((a, b) => {
      const tA = Date.parse(a.updatedAt || "") || 0;
      const tB = Date.parse(b.updatedAt || "") || 0;
      return tB - tA;
    })
    .slice(0, FALLBACK_RECENT_IDLE_LIMIT);
}

function printUsage() {
  console.log(`Usage:
  node companion/sync-orca-status.mjs --vault <path-to-vault> [--output Agents/agent-status.json] [--bot <name>] [--include-completed] [--include-remote] [--dry-run]

Options:
  --vault <path>       Absolute or relative path to your Obsidian vault (required)
  --output <rel-path>  Vault-relative JSON output path (default: ${DEFAULT_OUTPUT_REL})
  --bot <name>         Optional Orca bot name filter (discovers all local bots when omitted)
  --include-completed  Include historical completed worker entries
  --include-remote     Also query bots hosted on paired remote Orca servers
  --dry-run            Print Schema v2 JSON to stdout instead of writing to disk
  --help               Show this help message`);
}

async function collectOrcaEntries(options) {
  const bots = [];

  if (options.bot) {
    const botsRaw = await runOrcaCommand(["bot", "list", "--json"]);
    const discovered = parseOrcaBotsJson(botsRaw, { includeRemote: true });
    const matched = discovered.find((bot) => bot.name === options.bot);
    bots.push(
      matched || {
        name: options.bot,
        agent: "orca",
        paused: false,
        environment: "",
      },
    );
  } else {
    const botsRaw = await runOrcaCommand(["bot", "list", "--json"]);
    const discovered = parseOrcaBotsJson(botsRaw, {
      includeRemote: options.includeRemote,
    });
    bots.push(...discovered.slice(0, DEFAULT_MAX_BOTS));
  }

  if (bots.length === 0) {
    // Fallback for invocations running directly inside an Orca bot chat context
    const [workRaw, itemRaw] = await Promise.all([
      runOrcaCommand(["bot", "work", "list", "--json"]),
      runOrcaCommand(["bot", "item", "list", "--limit", "15", "--json"]),
    ]);
    return {
      workEntries: filterWorkEntriesForLiveView(
        parseOrcaWorkJson(workRaw),
        options.includeCompleted,
      ),
      itemEntries: parseOrcaItemsJson(itemRaw),
    };
  }

  const perBotResults = await mapWithConcurrency(
    bots,
    DEFAULT_CONCURRENCY,
    async (bot) => {
      const envArgs = bot.environment
        ? ["--environment", bot.environment]
        : [];
      const [workRaw, itemRaw] = await Promise.all([
        runOrcaCommand(["bot", "work", "list", "--bot", bot.name, ...envArgs, "--json"]),
        runOrcaCommand([
          "bot",
          "item",
          "list",
          "--bot",
          bot.name,
          ...envArgs,
          "--limit",
          "10",
          "--json",
        ]),
      ]);
      const parseOpts = { botName: bot.name, defaultHarness: bot.agent };
      return {
        work: parseOrcaWorkJson(workRaw, parseOpts),
        items: parseOrcaItemsJson(itemRaw, parseOpts),
      };
    },
  );

  const allWork = [];
  const allItems = [];
  for (const res of perBotResults) {
    allWork.push(...res.work);
    allItems.push(...res.items);
  }

  return {
    workEntries: filterWorkEntriesForLiveView(allWork, options.includeCompleted),
    itemEntries: allItems,
  };
}

async function main() {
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

  const { workEntries, itemEntries } = await collectOrcaEntries(options);
  const payload = buildStatusPayload(workEntries, itemEntries);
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
  void main();
}
