# Vault Agent Hub

[English](./README.md) | **简体中文**

![Version](https://img.shields.io/badge/version-0.2.0-705dcf?style=flat-square)
![Obsidian](https://img.shields.io/badge/Obsidian-1.8.0%2B-7c3aed?style=flat-square)
![Zero Dependencies](https://img.shields.io/badge/dependencies-zero%20plugins-16a34a?style=flat-square)
![Cross-Platform](https://img.shields.io/badge/platform-desktop%20%26%20mobile-2563eb?style=flat-square)
![License](https://img.shields.io/badge/license-MIT-64748b?style=flat-square)

在统一看板中追踪 Obsidian Vault 内的 AI Agent 任务、多 Harness 实时运行状态与近期产出。

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/hero-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/assets/hero-light.png" />
    <img alt="Vault Agent Hub — 多 Harness 实时看板、运行态遥测与 KPI 总览" src="./docs/assets/hero-dark.png" width="100%" />
  </picture>
</p>

Vault Agent Hub 是一款轻量、本地优先、桌面与移动端全兼容（`isDesktopOnly: false`）的插件，专为在 Markdown 知识库中协同使用多种 AI Agent Harness（如 **Orca**、**Codex**、**Antigravity**、**Cursor**、**Claude Code**、**Grok CLI**、**OpenCode**、**DeepSeek Harness**、**OpenClaw** 或自定义执行器）的用户设计。

## 核心亮点与零依赖兼容

- **零第三方插件依赖**：100% 基于 Obsidian 原生 API（`Vault`、`MetadataCache`、`FileManager.processFrontMatter`、`ItemView`）构建，零 Node.js 运行时依赖，桌面端与移动端开箱即用。**完全不依赖 TaskNotes、Dataview 或 Tasks 等任何第三方插件**。
- **天然兼容标准 Markdown / Frontmatter 生态**：无论你的任务笔记来自 **TaskNotes**、**Obsidian Tasks**、**Dataview** 还是手写普通 Markdown，只要包含常见 YAML Frontmatter 或 `- [ ]` 复选框就能直接读取与写回，无任何私有格式锁定。
- **亮色 / 暗色主题无缝自适应**：全量使用 Obsidian 原生 CSS 变量与 `color-mix()`（零 `!important`、零硬编码色值），自动融入官方默认主题与任意社区主题。

## 一键 Dispatch Kit 派发弹窗

点击任意任务卡的 **Dispatch** 按钮，即可在弹窗中确认或临时覆盖目标 **Harness**、**Model** 与 **Effort**，一键复制结构化 **Prompt** 或完成安全转义的 **CLI 命令**。

<p align="center">
  <img alt="Vault Agent Hub — Dispatch Kit 派发弹窗（支持切换 Harness/Model/Effort 并实时预览 Prompt 与 CLI 命令）" src="./docs/assets/dispatch-kit.png" width="90%" />
</p>

## v0.2.0 核心升级

- **多 Harness 注册表与顶部 Harness Fleet 概览**：内置 9 个常用 Harness 配置（`orca`、`codex`、`antigravity`、`cursor`、`claude-code`、`grok`、`opencode`、`dsh`、`openclaw`），配备专属 Lucide 图标与柔和语义色标，支持自定义默认 `model`、`effort`（`low`/`medium`/`high`）、`cliTemplate` 及新增自定义 Harness。点击顶部 **Harness fleet** 胶囊即可联动筛选实时运行态、KPI、任务与近期产出。
- **Live Runtime 实时运行态卡片区**：读取可选 Schema v2 `agent-status.json`，以发光状态点、柔和渐变运行卡、Harness + Model 元数据链与新鲜度胶囊呈现各路 Agent 当前工作状态。
- **Bento KPI 卡片与多段状态分布条**：5 张等宽数字 KPI 卡片配合多段圆角进度条与完成率徽章，一眼掌握任务进展。
- **Auto-Detect 2.0（任务目录 + 产出目录联合探测）**：基于 `MetadataCache` 极速扫描（零全库磁盘读取），同时探测 **Task folders** 与可选的 **Output folders**（近 30 天活跃交付目录），同时自动将日记、归档、备份、快照、模板、对话记录降权折叠且默认不勾选。
- **智能防日记/归档噪声过滤 & Agent-only 筛选**：默认开启 `Ignore daily and archive notes`，自动跳过日期命名笔记（`YYYY-MM-DD`）与可配置的 `Excluded folder patterns` / `Excluded tags`；看板顶部支持 **Agent / AI only** 与 **All tasks** 一键切换，遗留过滤或缺失目录自动折叠为 **Clean** 胶囊一键清理。
- **容器响应式 Kanban + 智能折叠空列**：基于 CSS Container Queries（`@container`）自适应分栏宽度；Board 模式默认将 0 任务空列收折为顶部紧凑胶囊条并支持 **Show empty / Hide empty** 切换；每列配备语义图标、浮动左侧色条、按列分页、直接改状态、`→` 一键推进与 **Dispatch**。
- **可选普通笔记 `- [ ]` Checkbox 任务聚合**：开启 `Include checkbox tasks`（默认开启）即可聚合配置目录中的复选框任务行与 `#harness/<id>`、`#agent/<name>` 内联标签，并在看板直接勾选通过 `Vault.process()` 原子回写。
- **Schema v2 `agent-status.json` 与可选 Orca 伴侣脚本**：支持 `harness`、`model`、`effort` 与安全校验后的 `sessionUrl` 链接（向下兼容 v0.1.0 `agent:` 与 Schema v1）。仓库另附独立可选 Node.js 同步脚本（[`companion/sync-orca-status.mjs`](./companion/README.md)），支持智能去重、`--watch` 常驻同步与变化检测落盘，不打入 `main.js`。

## 数据流架构

```mermaid
flowchart LR
  A["任务目录<br/>(Frontmatter + Checkbox)"] --> S["Vault 扫描器<br/>(Vault + MetadataCache API)"]
  B["产出目录<br/>(近期交付笔记)"] --> S
  C["可选状态 JSON v1/v2<br/>(Agents/agent-status.json)"] --> S
  D["可选伴侣脚本<br/>(companion/sync-orca-status.mjs)"] -.-> C
  S --> V["Agent Hub 看板 (ItemView)"]
  V --> F["Harness Fleet 筛选条"]
  V --> R["Live Runtime 实时运行区"]
  V --> K["Bento KPIs + 状态分布条"]
  V --> T["Kanban / List 任务卡片<br/>(+ 改状态 + Dispatch Kit)"]
  V --> O["近期产出卡片网格"]
```

## 快速上手

1. 安装并启用 **Vault Agent Hub**。
2. 点击左侧 Ribbon 图标，或在命令面板中执行 **Open board**。
3. **已有笔记的 Vault**：点击 **Auto-detect**，同时勾选推荐的 **Task folders** 与可选 **Output folders** 后应用，即刻展示现有任务与近期产出。
4. **空白 Vault / 试用体验**：点击 **Create sample workspace** 一键生成示例任务卡、复选框清单、产出笔记和 Schema v2 状态文件。
5. 在 **设置 -> Vault Agent Hub** 中可自由定制目录、9 大内置或自定义 Harness、默认型号与 Effort、CLI 模板和状态别名映射。

## 标准 Frontmatter 约定（v0.2.0，完全兼容 v0.1.0）

位于配置 **Task folders**（默认 `Agents/Tasks`、`Tasks`）中的 Markdown 笔记会被自动索引。旧版 `agent:` 字段与精确 Harness 标签（如 `#codex`、`#harness/claude-code`）都会自动识别，无需安装任何其他插件。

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
| `harness` | `harness`、按别名匹配的 `agent`/`owner`/`assignee`/`runner` 或精确 `#harness` 标签 | 不归属 |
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

任意外部工具或脚本向配置的 **Status file path**（默认 `Agents/agent-status.json`）写入 JSON 即可驱动顶部实时运行态卡片区；向下兼容 Schema v1，文件不存在时静默隐藏不报错。

```json
{
  "schemaVersion": 2,
  "updatedAt": "2026-04-01T12:00:00Z",
  "agents": [
    {
      "name": "Paper-Synthesizer",
      "harness": "claude-code",
      "model": "claude-sonnet-4",
      "effort": "high",
      "state": "running",
      "task": "Synthesizing 14 arXiv agent-memory papers into structured literature notes",
      "updatedAt": "2026-04-01T11:58:00Z",
      "sessionUrl": "https://github.com/example/repo/pull/42"
    },
    {
      "name": "Release-Auditor",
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
node companion/sync-orca-status.mjs --vault "/path/to/your/vault" --output "Agents/agent-status.json" --watch 30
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
