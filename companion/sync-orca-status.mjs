#!/usr/bin/env node
/**
 * Optional standalone companion script for Vault Agent Hub.
 * Reads local Orca bot work/item status via `orca` CLI and writes
 * a Schema v2 `agent-status.json` file into your vault.
 *
 * This script is never imported by `src/` or bundled into `main.js`.
 */

import { execFile } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, isAbsolute, resolve } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const DEFAULT_OUTPUT_REL = "Agents/agent-status.json";
const DEFAULT_MAX_BOTS = 25;
const DEFAULT_CONCURRENCY = 6;
const DEFAULT_LIMIT = 12;
const MAX_ALLOWED_LIMIT = 200;
const DEFAULT_WATCH_SECONDS = 30;
const FALLBACK_RECENT_IDLE_LIMIT = 5;

const STATE_PRIORITY = {
  error: 0,
  blocked: 1,
  running: 2,
  idle: 3,
  unknown: 4,
};

const ACTIVE_STATES = new Set(["running", "blocked", "error"]);

function parsePositiveInt(rawValue, fallback, min = 1, max = Number.MAX_SAFE_INTEGER) {
  const parsed = Number.parseInt(String(rawValue ?? "").trim(), 10);
  if (!Number.isFinite(parsed) || parsed < min) {
    return fallback;
  }
  return Math.min(max, parsed);
}

export function parseCliArgs(argv) {
  const options = {
    vault: "",
    output: DEFAULT_OUTPUT_REL,
    bot: "",
    limit: DEFAULT_LIMIT,
    watchSeconds: 0,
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
    } else if (arg === "--limit" && i + 1 < argv.length) {
      options.limit = parsePositiveInt(
        argv[i + 1],
        DEFAULT_LIMIT,
        1,
        MAX_ALLOWED_LIMIT,
      );
      i += 1;
    } else if (arg === "--watch") {
      const next = argv[i + 1];
      if (next && !next.startsWith("-")) {
        options.watchSeconds = parsePositiveInt(next, DEFAULT_WATCH_SECONDS, 1, 86_400);
        i += 1;
      } else {
        options.watchSeconds = DEFAULT_WATCH_SECONDS;
      }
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

function readNestedString(obj, nestedContainers, keys) {
  const direct = readFirstString(obj, keys);
  if (direct) {
    return direct;
  }
  if (!obj || typeof obj !== "object") {
    return "";
  }
  for (const containerKey of nestedContainers) {
    const nested = obj[containerKey];
    if (nested && typeof nested === "object" && !Array.isArray(nested)) {
      const value = readFirstString(nested, keys);
      if (value) {
        return value;
      }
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

function inferFieldFromItemLinks(links, keys) {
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
      const value = readFirstString(link, keys);
      if (value) {
        return value;
      }
    }
  }
  for (const link of links) {
    if (!link || typeof link !== "object") {
      continue;
    }
    const value = readFirstString(link, keys);
    if (value) {
      return value;
    }
  }
  return "";
}

export function extractBotDedupeKey(rawName) {
  const trimmed = String(rawName || "").trim();
  if (!trimmed) {
    return "";
  }
  const stripped = trimmed.replace(/\s*\([^()]+\)\s*$/, "").trim();
  return (stripped || trimmed).toLowerCase();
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
      const agent =
        readNestedString(row, ["config", "defaults", "runtime"], [
          "harness",
          "agent",
          "defaultAgent",
          "default_agent",
        ]) || "orca";
      const model = readNestedString(row, ["config", "defaults", "runtime"], [
        "model",
        "defaultModel",
        "default_model",
        "modelId",
        "model_id",
      ]);
      const effort = readNestedString(row, ["config", "defaults", "runtime"], [
        "effort",
        "reasoningEffort",
        "reasoning_effort",
        "defaultEffort",
        "default_effort",
      ]);
      const environment =
        row.server && typeof row.server === "object"
          ? readFirstString(row.server, ["on", "name"])
          : "";
      return {
        name,
        agent,
        model,
        effort,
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
  const defaultModel = options.defaultModel || "";
  const defaultEffort = options.defaultEffort || "";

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
        readNestedString(row, ["config", "meta", "runtime"], [
          "harness",
          "agentType",
          "agent",
          "runner",
        ]) ||
        defaultHarness ||
        "orca";
      const model =
        readNestedString(row, ["config", "meta", "runtime"], [
          "model",
          "modelId",
          "model_id",
        ]) || defaultModel;
      const effort =
        readNestedString(row, ["config", "meta", "runtime"], [
          "effort",
          "reasoningEffort",
          "reasoning_effort",
        ]) || defaultEffort;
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
  const defaultModel = options.defaultModel || "";
  const defaultEffort = options.defaultEffort || "";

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
        inferFieldFromItemLinks(row.links, ["agent", "harness"]) ||
        defaultHarness ||
        "orca";
      const model =
        readNestedString(row, ["config", "meta"], [
          "model",
          "modelId",
          "model_id",
        ]) ||
        inferFieldFromItemLinks(row.links, ["model", "modelId", "model_id"]) ||
        defaultModel;
      const effort =
        readNestedString(row, ["config", "meta"], [
          "effort",
          "reasoningEffort",
          "reasoning_effort",
        ]) ||
        inferFieldFromItemLinks(row.links, [
          "effort",
          "reasoningEffort",
          "reasoning_effort",
        ]) ||
        defaultEffort;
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

function compareStatusEntries(a, b) {
  const pA = STATE_PRIORITY[a.state] ?? 4;
  const pB = STATE_PRIORITY[b.state] ?? 4;
  if (pA !== pB) {
    return pA - pB;
  }
  const tA = Date.parse(a.updatedAt || "") || 0;
  const tB = Date.parse(b.updatedAt || "") || 0;
  if (tB !== tA) {
    return tB - tA;
  }
  return String(a.name || "").localeCompare(String(b.name || ""));
}

function mergeDuplicateEntry(existing, incoming) {
  const preferIncoming = compareStatusEntries(incoming, existing) < 0;
  const primary = preferIncoming ? incoming : existing;
  const secondary = preferIncoming ? existing : incoming;
  const merged = { ...primary };

  if (!merged.model && secondary.model) {
    merged.model = secondary.model;
  }
  if (!merged.effort && secondary.effort) {
    merged.effort = secondary.effort;
  }
  if (!merged.updatedAt && secondary.updatedAt) {
    merged.updatedAt = secondary.updatedAt;
  }
  if (!merged.sessionUrl && secondary.sessionUrl) {
    merged.sessionUrl = secondary.sessionUrl;
  }
  return merged;
}

export function buildStatusPayload(
  workEntries,
  itemEntries,
  nowIso,
  options = {},
) {
  const timestamp = nowIso || new Date().toISOString();
  const rawLimit =
    typeof options.limit === "number" && options.limit > 0
      ? options.limit
      : typeof options.maxEntries === "number" && options.maxEntries > 0
        ? options.maxEntries
        : DEFAULT_LIMIT;
  const maxEntries = Math.min(MAX_ALLOWED_LIMIT, Math.max(1, Math.round(rawLimit)));

  const exactMap = new Map();
  for (const entry of [...workEntries, ...itemEntries]) {
    if (!entry || typeof entry !== "object") {
      continue;
    }
    const key = `${entry.name}::${entry.harness}::${entry.task}`;
    const existing = exactMap.get(key);
    exactMap.set(key, existing ? mergeDuplicateEntry(existing, entry) : { ...entry });
  }

  const activeEntries = [];
  const passiveEntries = [];
  for (const entry of exactMap.values()) {
    if (ACTIVE_STATES.has(entry.state)) {
      activeEntries.push(entry);
    } else {
      passiveEntries.push(entry);
    }
  }

  activeEntries.sort(compareStatusEntries);
  passiveEntries.sort(compareStatusEntries);

  // Deduplicate historical idle/unknown entries so each Bot keeps at most its latest 1 summary
  const seenPassiveBots = new Set();
  const dedupedPassive = [];
  for (const entry of passiveEntries) {
    const botKey = extractBotDedupeKey(entry.name);
    if (botKey && seenPassiveBots.has(botKey)) {
      continue;
    }
    if (botKey) {
      seenPassiveBots.add(botKey);
    }
    dedupedPassive.push(entry);
  }

  const combined = [...activeEntries, ...dedupedPassive].slice(0, maxEntries);

  return {
    schemaVersion: 2,
    source: "orca-cli",
    updatedAt: timestamp,
    agents: combined,
  };
}

function normalizeEntryForComparison(entry) {
  return {
    name: String(entry?.name ?? ""),
    harness: String(entry?.harness ?? ""),
    state: String(entry?.state ?? ""),
    task: String(entry?.task ?? ""),
    model: String(entry?.model ?? ""),
    effort: String(entry?.effort ?? ""),
    updatedAt: String(entry?.updatedAt ?? ""),
    sessionUrl: String(entry?.sessionUrl ?? ""),
  };
}

export function createComparableStatusSignature(payload) {
  if (!payload || typeof payload !== "object") {
    return "";
  }
  const agents = Array.isArray(payload.agents)
    ? payload.agents.map(normalizeEntryForComparison)
    : [];
  return JSON.stringify({
    schemaVersion: payload.schemaVersion ?? 2,
    source: payload.source ?? "",
    agents,
  });
}

export function hasStatusPayloadChanged(previousJsonOrPayload, nextPayload) {
  if (!previousJsonOrPayload) {
    return true;
  }
  let previousPayload = previousJsonOrPayload;
  if (typeof previousJsonOrPayload === "string") {
    if (!previousJsonOrPayload.trim()) {
      return true;
    }
    try {
      previousPayload = JSON.parse(previousJsonOrPayload);
    } catch {
      return true;
    }
  }
  return (
    createComparableStatusSignature(previousPayload) !==
    createComparableStatusSignature(nextPayload)
  );
}

export function writeStatusFileIfChanged(targetPath, payload) {
  const existed = existsSync(targetPath);
  if (existed) {
    try {
      const existingRaw = readFileSync(targetPath, "utf8");
      if (!hasStatusPayloadChanged(existingRaw, payload)) {
        return {
          written: false,
          reason: "unchanged",
          count: payload.agents.length,
        };
      }
    } catch {
      // Fall through to rewrite unreadable file
    }
  }

  const serialized = `${JSON.stringify(payload, null, 2)}\n`;
  mkdirSync(dirname(targetPath), { recursive: true });
  const tempPath = `${targetPath}.tmp`;
  writeFileSync(tempPath, serialized, "utf8");
  renameSync(tempPath, targetPath);

  return {
    written: true,
    reason: existed ? "changed" : "initial",
    count: payload.agents.length,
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
  const active = workEntries.filter((entry) => ACTIVE_STATES.has(entry.state));
  if (active.length > 0) {
    return active;
  }
  return workEntries
    .slice()
    .sort(compareStatusEntries)
    .slice(0, FALLBACK_RECENT_IDLE_LIMIT);
}

function printUsage() {
  console.log(`Usage:
  node companion/sync-orca-status.mjs --vault <path-to-vault> [--output Agents/agent-status.json] [--bot <name>] [--limit ${DEFAULT_LIMIT}] [--watch <seconds>] [--include-completed] [--include-remote] [--dry-run]

Options:
  --vault <path>       Absolute or relative path to your Obsidian vault (required)
  --output <rel-path>  Vault-relative JSON output path (default: ${DEFAULT_OUTPUT_REL})
  --bot <name>         Optional Orca bot name filter (discovers all local bots when omitted)
  --limit <number>     Maximum total entries to write (default: ${DEFAULT_LIMIT})
  --watch <seconds>    Stay in the foreground and poll every N seconds; only writes on change
  --include-completed  Include historical completed worker entries (deduplicated to latest 1 per bot)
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
        model: "",
        effort: "",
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
        runOrcaCommand([
          "bot",
          "work",
          "list",
          "--bot",
          bot.name,
          ...envArgs,
          "--json",
        ]),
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
      const parseOpts = {
        botName: bot.name,
        defaultHarness: bot.agent,
        defaultModel: bot.model,
        defaultEffort: bot.effort,
      };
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

async function runSingleSync(options, targetPath) {
  const { workEntries, itemEntries } = await collectOrcaEntries(options);
  const payload = buildStatusPayload(workEntries, itemEntries, undefined, {
    limit: options.limit,
  });

  if (options.dryRun) {
    process.stdout.write(`${JSON.stringify(payload, null, 2)}\n`);
    return { written: false, reason: "dry-run", count: payload.agents.length };
  }

  return writeStatusFileIfChanged(targetPath, payload);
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

  const vaultRoot = resolve(options.vault);
  const targetPath = isAbsolute(options.output)
    ? options.output
    : resolve(vaultRoot, options.output);

  if (options.watchSeconds <= 0 || options.dryRun) {
    const result = await runSingleSync(options, targetPath);
    if (!options.dryRun) {
      if (result.written) {
        console.log(
          `Synced ${result.count} Orca status entries to ${targetPath}`,
        );
      } else {
        console.log(
          `No status changes detected (${result.count} entries); skipped disk write.`,
        );
      }
    }
    return;
  }

  let stopping = false;
  let timer = null;

  const stop = (signal) => {
    if (stopping) {
      return;
    }
    stopping = true;
    if (timer !== null) {
      clearTimeout(timer);
      timer = null;
    }
    console.log(`Received ${signal}; stopping Orca status watcher.`);
  };

  process.on("SIGINT", () => stop("SIGINT"));
  process.on("SIGTERM", () => stop("SIGTERM"));

  console.log(
    `Watching Orca status every ${options.watchSeconds}s -> ${targetPath} (limit: ${options.limit})`,
  );

  const scheduleNext = () => {
    if (stopping) {
      return;
    }
    timer = setTimeout(() => {
      timer = null;
      void tick();
    }, options.watchSeconds * 1000);
  };

  const tick = async () => {
    if (stopping) {
      return;
    }
    try {
      const result = await runSingleSync(options, targetPath);
      if (result.written) {
        console.log(
          `[${new Date().toISOString()}] Synced ${result.count} Orca status entries (${result.reason}).`,
        );
      }
    } catch (error) {
      console.error(
        `[${new Date().toISOString()}] Sync tick failed:`,
        error instanceof Error ? error.message : String(error),
      );
    }
    scheduleNext();
  };

  await tick();
}

function isDirectCliExecution(argv1, moduleUrl) {
  if (!argv1 || !moduleUrl) {
    return false;
  }
  const resolvedPath = resolve(argv1);
  return (
    basename(resolvedPath) === "sync-orca-status.mjs" &&
    moduleUrl === pathToFileURL(resolvedPath).href
  );
}

if (isDirectCliExecution(process.argv[1], import.meta.url)) {
  void main();
}
