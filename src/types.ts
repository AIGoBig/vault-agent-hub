export type TaskStatusCategory =
  | "todo"
  | "in_progress"
  | "review"
  | "blocked"
  | "done";

export type StatusFilter = "all" | TaskStatusCategory;

export type TaskPriority = "high" | "medium" | "low" | "none";

export type EffortLevel = "low" | "medium" | "high";

export type BoardViewMode = "board" | "list";

export type TaskSourceKind = "frontmatter" | "checkbox";

export type CheckboxFilterMode = "agent-only" | "all";

export type TaskScopeMode = "agent-first" | "all";

export type FolderConfidence = "recommended" | "possible" | "noise";

export type AgentRunState =
  | "running"
  | "idle"
  | "blocked"
  | "error"
  | "unknown";

export interface HarnessProfile {
  id: string;
  name: string;
  enabled: boolean;
  defaultModel: string;
  defaultEffort: EffortLevel;
  cliTemplate: string;
  aliases: string[];
}

export interface StatusMappingConfig {
  todo: string[];
  in_progress: string[];
  review: string[];
  blocked: string[];
  done: string[];
}

export interface VaultAgentHubSettings {
  taskFolders: string[];
  outputFolders: string[];
  statusJsonPath: string;
  defaultViewMode: BoardViewMode;
  includeCheckboxTasks: boolean;
  checkboxFilterMode: CheckboxFilterMode;
  taskScopeMode: TaskScopeMode;
  runtimeCollapsed: boolean;
  ignoreDailyAndArchiveNotes: boolean;
  excludedFolderPatterns: string[];
  excludedTags: string[];
  autoRefresh: boolean;
  refreshDebounceMs: number;
  recentOutputsLimit: number;
  recentWindowDays: number;
  harnesses: HarnessProfile[];
  statusMapping: StatusMappingConfig;
}

export interface VaultFileMeta {
  path: string;
  basename: string;
  folder: string;
  mtimeMs: number;
  ctimeMs: number;
}

export interface AgentTaskItem {
  id: string;
  source: TaskSourceKind;
  line?: number;
  checked?: boolean;
  checkboxText?: string;
  path: string;
  title: string;
  folder: string;
  statusRaw: string;
  status: TaskStatusCategory;
  agent: string;
  harness: string;
  harnessLabel: string;
  model: string;
  effort: EffortLevel | "";
  priority: TaskPriority;
  updatedMs: number;
  summary: string;
  tags: string[];
  hasAgentSignal?: boolean;
}

export interface AgentOutputItem {
  path: string;
  title: string;
  folder: string;
  agent: string;
  harness: string;
  harnessLabel: string;
  model: string;
  mtimeMs: number;
  summary: string;
  tags: string[];
}

export interface ExternalAgentStatusEntry {
  name: string;
  state: AgentRunState;
  task: string;
  updatedAt: string;
  updatedMs: number | null;
  note: string;
  harness: string;
  model: string;
  effort: EffortLevel | "";
  sessionUrl: string;
}

export interface ExternalAgentStatusSnapshot {
  sourcePath: string;
  schemaVersion: number;
  exists: boolean;
  parseError: string | null;
  updatedAt: string;
  agents: ExternalAgentStatusEntry[];
}

export interface HarnessFleetItem {
  harnessId: string;
  name: string;
  enabled: boolean;
  defaultModel: string;
  defaultEffort: EffortLevel;
  runState: AgentRunState | "none";
  activeTaskCount: number;
  totalTaskCount: number;
  recentOutputCount: number;
  liveAgents: ExternalAgentStatusEntry[];
}

export interface FolderCandidate {
  folder: string;
  agentNoteCount: number;
  statusNoteCount: number;
  checkboxTaskCount: number;
  markdownCount: number;
  dateNamedNoteCount: number;
  score: number;
  confidence: FolderConfidence;
  noiseReason: string;
  sampleTitles: string[];
  alreadySelected: boolean;
  existsInVault: boolean;
}

export interface OutputFolderCandidate {
  folder: string;
  recentNoteCount: number;
  agentOutputCount: number;
  markdownCount: number;
  latestMtimeMs: number;
  score: number;
  confidence: FolderConfidence;
  noiseReason: string;
  sampleTitles: string[];
  alreadySelected: boolean;
  existsInVault: boolean;
}

export interface BoardCounts {
  total: number;
  inProgress: number;
  todo: number;
  review: number;
  blocked: number;
  todoAndReview: number;
  done: number;
  recentOutputs: number;
}

export interface BoardSnapshot {
  tasks: AgentTaskItem[];
  outputs: AgentOutputItem[];
  externalStatus: ExternalAgentStatusSnapshot;
  fleet: HarnessFleetItem[];
  counts: BoardCounts;
  configuredTaskFoldersExist: boolean;
  configuredOutputFoldersExist: boolean;
  scannedAtMs: number;
}
