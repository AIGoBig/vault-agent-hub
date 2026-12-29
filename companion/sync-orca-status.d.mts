export interface CompanionCliOptions {
  vault: string;
  output: string;
  bot: string;
  includeCompleted: boolean;
  includeRemote: boolean;
  dryRun: boolean;
  help: boolean;
}

export interface CompanionBotInfo {
  name: string;
  agent: string;
  paused: boolean;
  environment: string;
}

export interface CompanionParseOptions {
  botName?: string;
  defaultHarness?: string;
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

export function parseCliArgs(argv: readonly string[]): CompanionCliOptions;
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
  options?: { maxEntries?: number },
): CompanionStatusPayload;
