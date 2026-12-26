export type TaskStatusCategory =
  | "todo"
  | "in_progress"
  | "review"
  | "blocked"
  | "done";

export type StatusFilter = "all" | TaskStatusCategory;

export type TaskPriority = "high" | "medium" | "low" | "none";

export type AgentRunState =
  | "running"
  | "idle"
  | "blocked"
  | "error"
  | "unknown";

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
  autoRefresh: boolean;
  refreshDebounceMs: number;
  recentOutputsLimit: number;
  recentWindowDays: number;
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
  path: string;
  title: string;
  folder: string;
  statusRaw: string;
  status: TaskStatusCategory;
  agent: string;
  priority: TaskPriority;
  updatedMs: number;
  summary: string;
  tags: string[];
}

export interface AgentOutputItem {
  path: string;
  title: string;
  folder: string;
  agent: string;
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
}

export interface ExternalAgentStatusSnapshot {
  sourcePath: string;
  exists: boolean;
  parseError: string | null;
  updatedAt: string;
  agents: ExternalAgentStatusEntry[];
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
  counts: BoardCounts;
  configuredTaskFoldersExist: boolean;
  configuredOutputFoldersExist: boolean;
  scannedAtMs: number;
}
