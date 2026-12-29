export interface CompanionCliOptions {
  vault: string;
  output: string;
  bot: string;
  dryRun: boolean;
  help: boolean;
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
export function parseOrcaWorkJson(rawJson: string): CompanionStatusEntry[];
export function parseOrcaItemsJson(rawJson: string): CompanionStatusEntry[];
export function buildStatusPayload(
  workEntries: readonly CompanionStatusEntry[],
  itemEntries: readonly CompanionStatusEntry[],
  nowIso?: string,
): CompanionStatusPayload;
