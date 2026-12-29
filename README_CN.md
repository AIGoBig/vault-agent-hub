# Vault Agent Hub

[English](./README.md) | **简体中文**

在统一看板中追踪 Vault 内的 AI Agent 任务、多 Harness 运行状态与近期产出。

Vault Agent Hub 是一款轻量、本地优先、桌面与移动端全兼容（`isDesktopOnly: false`）的插件，专为在 Markdown 知识库中协同使用多种 AI Agent Harness（如 Orca、Codex、Antigravity、Cursor、Claude Code、Grok CLI、OpenCode、DeepSeek Harness、OpenClaw 或自定义执行器）的用户设计。

## v0.2.0 核心升级

- **多 Harness 注册表与顶部 Harness Fleet 概览**：内置 9 个常用 Harness 配置（`orca`、`codex`、`antigravity`、`cursor`、`claude-code`、`grok`、`opencode`、`dsh`、`openclaw`），支持启用/停用、自定义默认 `model`、`effort`（`low`/`medium`/`high`）、`cliTemplate` 及新增/删除自定义 Harness。点击顶部 **Harness fleet** 徽章即可筛选下方任务与产出。
- **Auto-Detect 2.0（任务目录 + 产出目录联合探测）**：通过 MetadataCache 极速扫描（零全库磁盘读取），同时探测 **Task folders**（按 Agent 元数据、状态 Frontmatter 与复选框加权排序并附带示例标题）与可选的 **Output folders**（识别近 30 天有活跃更新的非日记交付目录），同时自动将日记、归档、备份、快照、模板、对话记录降权折叠且默认不勾选。
- **智能防日记/归档噪声过滤 & Agent-only 筛选**：默认开启 `Ignore daily and archive notes`，自动跳过日期命名笔记（`YYYY-MM-DD`）与可配置的 `Excluded folder patterns` / `Excluded tags`；看板顶部支持 **Agent / AI only** 与 **All tasks** 一键切换，复选框默认仅收集 Agent/AI 相关项；顶部 **Folders** 条会自动把已过滤或缺失的遗留目录合并为单个 **Clean** 胶囊一键清理。
- **容器响应式 Kanban + 智能折叠空列**：基于 CSS Container Queries（`@container`）按看板自身容器宽度响应，在 Obsidian 左右分栏下自动适配列数、不挤压不截断；Board 模式默认将 0 任务空列（如 `Needs review`、`Blocked`）收折为顶部紧凑胶囊条并支持一键 **Show empty / Hide empty**；配合按列分页与精简单行卡片操作栏（状态切换、`→` 一键推进、`Dispatch`），大库同样流畅清晰。
- **可选普通笔记 `- [ ]` Checkbox 任务聚合**：新增 `Include checkbox tasks`（默认开启），自动识别配置目录中的复选框任务行与 `#harness/<id>`、`#agent/<name>` 内联标签或 Agent 标题段落，并支持在看板直接勾选通过 `Vault.process()` 原子回写 `[ ]` ↔ `[x]`。
- **Orca 风格一键 Dispatch Kit**：每张任务卡内置 **Dispatch** 弹窗，可临时确认或覆盖目标 Harness、Model、Effort，支持一键 **Copy prompt**（结构化回写指令）或 **Copy CLI command**（安全单引号转义后的终端启动命令）。
- **Schema v2 `agent-status.json` 与可选 Orca 伴侣脚本**：状态协议升级支持 `harness`、`model`、`effort` 与安全校验后的 `sessionUrl` 链接（完全向下兼容 v0.1.0 `agent:` 与 Schema v1）。仓库另附独立可选 Node.js 同步脚本（[`companion/sync-orca-status.mjs`](./companion/README.md)），不打入 `main.js`，保持插件零 Node 依赖。

## 数据流架构

```mermaid
flowchart LR
  A["任务目录<br/>(Frontmatter + Checkbox)"] --> S["Vault 扫描器<br/>(Vault + MetadataCache API)"]
  B["产出目录<br/>(近期交付笔记)"] --> S
  C["可选状态 JSON v1/v2<br/>(Agents/agent-status.json)"] --> S
  D["可选伴侣脚本<br/>(companion/sync-orca-status.mjs)"] -.-> C
  S --> V["Agent Hub 看板 (ItemView)"]
  V --> F["Harness Fleet 筛选条"]
  V --> K["KPI 总览条"]
  V --> T["Kanban / List 任务卡片<br/>(+ 改状态 + Dispatch Kit)"]
  V --> O["最近产出列表"]
```

## 快速上手

1. 安装并启用 **Vault Agent Hub**。
2. 点击左侧 Ribbon 图标，或在命令面板中执行 **Open board**。
3. **已有笔记的 Vault**：点击 **Auto-detect**，同时勾选推荐的 **Task folders** 与可选 **Output folders** 后应用，即刻展示现有任务与近期产出。
4. **空白 Vault / 试用体验**：点击 **Create sample workspace** 一键生成示例任务卡、复选框清单、产出笔记和 Schema v2 状态文件。
5. 在 **设置 -> Vault Agent Hub** 中可自由定制目录、9 大内置或自定义 Harness、默认型号与 Effort、CLI 模板和状态别名映射。

## 标准 Frontmatter 约定（v0.2.0，完全兼容 v0.1.0）

位于配置 **Task folders**（默认 `Agents/Tasks`、`Tasks`）中的 Markdown 笔记会被自动索引。旧版仅填写 `agent:` 的笔记会自动按别名匹配到对应 Harness，未命中时保留原名称展示。

```yaml
---
title: Audit weekly research digest
status: in-progress
harness: claude-code
model: claude-sonnet-4
effort: high
priority: high
updated: 2026-04-01T10:30:00Z
summary: Synthesizing 14 paper summaries into a concise reading brief.
tags:
  - research
  - digest
---
```

| 字段 | 支持别名 | 缺省回退 |
| --- | --- | --- |
| `title` | `title`、`name` | 文件名（不含扩展名） |
| `status` | `status`、`state` | `todo` |
| `harness` | `harness`，或按别名自动匹配的 `agent`/`owner`/`assignee`/`runner` | 不归属 |
| `model` | `model` | 不显示 |
| `effort` | `effort`（`low` / `medium` / `high`） | 不显示 |
| `priority` | `priority`（`high`/`p0`/`p1`/`urgent`、`medium`/`normal`/`p2`、`low`/`p3`） | 不显示 |
| `updated` | `updated`、`updated_at`、`modified` | 文件修改时间（`mtime`） |
| `summary` | `summary`、`description`、`next_step` | 不显示 |
| `tags` | `tags`、`tag` 及正文内联 `#tags` | 空 |

### 内联 Checkbox 任务写法

开启 **Include checkbox tasks** 后，配置任务目录中的复选框行会被自动聚合到看板：

```markdown
- [ ] Verify release artifacts #harness/codex #qa
- [x] Sync folder index #agent/claude-code #docs
```

## 可选 `agent-status.json` 状态协议（Schema v2）

任意外部工具或脚本向配置的 **Status file path**（默认 `Agents/agent-status.json`）写入 JSON 即可驱动顶部实时状态徽章；向下兼容 Schema v1，文件不存在时静默隐藏不报错。

```json
{
  "schemaVersion": 2,
  "updatedAt": "2026-04-01T12:00:00Z",
  "agents": [
    {
      "name": "Research Worker",
      "harness": "claude-code",
      "model": "claude-sonnet-4",
      "effort": "high",
      "state": "running",
      "task": "Audit weekly research digest",
      "updatedAt": "2026-04-01T11:58:00Z",
      "sessionUrl": "https://github.com/example/repo/pull/42"
    },
    {
      "name": "Release Builder",
      "harness": "codex",
      "model": "gpt-5.3-codex",
      "effort": "high",
      "state": "idle",
      "task": "Waiting for next review batch",
      "updatedAt": "2026-04-01T11:40:00Z"
    }
  ]
}
```

### 可选 Orca 状态同步伴侣脚本

如果你在本机使用 Orca，可参考 [`companion/README.md`](./companion/README.md) 定期把 `orca bot work list` 与 `orca bot item list` 同步为 Schema v2 JSON：

```bash
node companion/sync-orca-status.mjs --vault "/path/to/your/vault" --output "Agents/agent-status.json"
```

## 安装方式

### 社区插件市场（上架后推荐）

1. 打开 **设置 -> 第三方插件**。
2. 搜索 **Vault Agent Hub**。
3. 点击 **安装** 并 **启用**。

### 通过 BRAT 提前体验

1. 安装社区插件 **BRAT**。
2. 打开 BRAT 设置，点击 **Add Beta plugin**。
3. 输入 `AIGoBig/vault-agent-hub` 并安装。
4. 在第三方插件列表中启用 **Vault Agent Hub**。

### 手动安装

1. 前往 GitHub Releases 下载最新版本的 `main.js`、`manifest.json` 和 `styles.css`。
2. 放入 `<你的 Vault>/.obsidian/plugins/vault-agent-hub/` 目录。
3. 重新加载插件列表并启用 **Vault Agent Hub**。

## 本地开发

```bash
npm install
npm run dev      # 监听模式构建
npm run lint     # ESLint + eslint-plugin-obsidianmd + typescript-eslint 检查
npm test         # 运行单元测试
npm run build    # TypeScript 类型检查 + 生产构建 (main.js)
```

## 开源协议

MIT License — Copyright (c) 2026 AIGoBig，详见 [LICENSE](./LICENSE)。
