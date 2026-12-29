export interface CompanionCliOptions {
  vault: string;
  output: string;
  bot: string;
  limit: number;
  watchSeconds: number;
  includeCompleted: boolean;
  includeRemote: boolean;
  dryRun: boolean;
  help: boolean;
}

export interface CompanionBotInfo {
  name: string;
  agent: string;
  model: string;
  effort: string;
  paused: boolean;
  environment: string;
}

export interface CompanionParseOptions {
  botName?: string;
  defaultHarness?: string;
  defaultModel?: string;
  defaultEffort?: string;
}

export interface CompanionStatusEntry {
  name: string;
  harness: string;
  state: string;
  task: string;
  model?: string;
  effort?: string;
  updatedAt?: string;
  sessionUrl?: string;
}

export interface CompanionStatusPayload {
  schemaVersion: number;
  source: string;
  updatedAt: string;
  agents: CompanionStatusEntry[];
}

export interface CompanionWriteResult {
  written: boolean;
  reason: "initial" | "changed" | "unchanged" | "dry-run";
  count: number;
}

export function parseCliArgs(argv: readonly string[]): CompanionCliOptions;
export function extractBotDedupeKey(rawName: string): string;
export function parseOrcaBotsJson(
  rawJson: string,
  options?: { includeRemote?: boolean },
): CompanionBotInfo[];
export function parseOrcaWorkJson(
  rawJson: string,
  options?: CompanionParseOptions,
): CompanionStatusEntry[];
export function parseOrcaItemsJson(
  rawJson: string,
  options?: CompanionParseOptions,
): CompanionStatusEntry[];
export function buildStatusPayload(
  workEntries: readonly CompanionStatusEntry[],
  itemEntries: readonly CompanionStatusEntry[],
  nowIso?: string,
  options?: { limit?: number; maxEntries?: number },
): CompanionStatusPayload;
export function createComparableStatusSignature(
  payload: CompanionStatusPayload | Record<string, unknown>,
): string;
export function hasStatusPayloadChanged(
  previousJsonOrPayload: string | CompanionStatusPayload | null | undefined,
  nextPayload: CompanionStatusPayload,
): boolean;
export function writeStatusFileIfChanged(
  targetPath: string,
  payload: CompanionStatusPayload,
): CompanionWriteResult;
