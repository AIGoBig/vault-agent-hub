# Vault Agent Hub

[English](./README.md) | **简体中文**

在统一看板中追踪 Vault 内的 AI Agent 任务、运行状态与近期产出。

Vault Agent Hub 是一款轻量、本地优先、桌面与移动端全兼容（`isDesktopOnly: false`）的插件，专为在 Markdown 知识库中与 AI 编程或研究型 Agent（如 Claude Code、Codex、OpenClaw 或自定义脚本）协作的用户设计。

## 核心特性

- **统一 Agent 看板视图**：通过左侧 Ribbon 图标或命令面板中的 `Open board` 一键打开。
- **顶部 KPI 总览条**：直观展示总任务数、进行中（In progress）、待处理与待审核（Todo & review）、已完成（Done）以及近 7 天（可配置）的 Agent 产出笔记数。
- **基于 Frontmatter 的任务卡片板**：自动扫描配置目录中的 Markdown 笔记，归一化常见状态与优先级字段，支持按状态标签页筛选（`All` / `In progress` / `Todo` / `Needs review` / `Blocked` / `Done`）与按标题、Agent、摘要、标签即时搜索，点击卡片直接打开原笔记。
- **可选只读运行状态协议（`agent-status.json`）**：支持配置一个 Vault 相对路径的 JSON 文件，实时展示各 Agent 的运行状态徽章（`Running` / `Idle` / `Blocked` / `Error`）、当前任务与更新时间；文件不存在时静默隐藏不报错。
- **最近产出列表（Recent outputs）**：自动按修改时间列出产出目录中的最新 Markdown 文档，显示所属 Agent、相对时间与摘要，支持一键打开。
- **10 秒上手体验**：当配置目录尚不存在或为空时，展示清晰的空状态引导卡片与一键 **Create sample workspace** 按钮，在不覆盖已有文件的前提下自动生成示例任务、产出笔记和状态 JSON。
- **桌面与移动端全兼容**：零 Node.js 依赖、零外部网络请求、完整键盘导航（`Tab` / `Enter` / `Space` 与标签页方向键）、无障碍 ARIA 标签，以及基于 Obsidian CSS 变量的亮色/暗色主题无缝适配。

## 数据流架构

```mermaid
flowchart LR
  A["任务目录<br/>(Markdown Frontmatter)"] --> S["Vault 扫描器<br/>(Vault + MetadataCache API)"]
  B["产出目录<br/>(近期交付笔记)"] --> S
  C["可选状态 JSON<br/>(Agents/agent-status.json)"] --> S
  S --> V["Agent Hub 看板 (ItemView)"]
  V --> K["KPI 总览条"]
  V --> R["Agent 运行状态徽章"]
  V --> T["可筛选任务卡片"]
  V --> O["最近产出列表"]
```

## 快速上手

1. 安装并启用 **Vault Agent Hub**。
2. 点击左侧 Ribbon 图标，或在命令面板中执行 **Open board**。
3. 若你的 Vault 尚未创建 `Agents/Tasks` 或 `Agents/Outputs` 目录，点击 **Create sample workspace** 即可生成示例工作区并立即体验完整看板。
4. 在 **设置 -> Vault Agent Hub** 中可自由调整扫描目录、自动刷新与去抖间隔、产出统计窗口以及自定义状态别名映射。

## 标准 Frontmatter 约定

位于配置 **Task folders**（默认 `Agents/Tasks`、`Tasks`）中的任意 Markdown 笔记都会被自动识别。未填写 Frontmatter 时会自动归入 `todo` 并使用文件修改时间。

```yaml
---
title: Audit weekly research digest
status: in-progress
agent: Research Agent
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
| `agent` | `agent`、`owner`、`assignee`、`runner` | 不显示 |
| `priority` | `priority`（`high`/`p0`/`p1`/`urgent`、`medium`/`normal`/`p2`、`low`/`p3`） | 不显示 |
| `updated` | `updated`、`updated_at`、`modified` | 文件修改时间（`mtime`） |
| `summary` | `summary`、`description`、`next_step` | 不显示 |
| `tags` | `tags`、`tag` 及正文内联 `#tags` | 空 |

默认状态分组（可在设置中自定义别名）：
- **Todo**：`todo`, `to-do`, `open`, `backlog`, `queued`, `pending`, `new`
- **In progress**：`in-progress`, `in_progress`, `in progress`, `doing`, `active`, `running`, `wip`, `working`
- **Needs review**：`review`, `needs-review`, `needs_review`, `needs review`, `waiting`, `qa`, `verify`, `approval`
- **Blocked**：`blocked`, `stuck`, `error`, `failed`, `on-hold`, `paused`
- **Done**：`done`, `completed`, `complete`, `closed`, `resolved`, `shipped`

## 可选 `agent-status.json` 状态协议

如需在看板顶部展示外部 Agent 的实时运行状态，只需让任意外部工具或脚本向配置的 **Status file path**（默认 `Agents/agent-status.json`）写入简洁 JSON。该文件为只读可选协议，不存在时看板会自动隐藏状态条且不会报错。

```json
{
  "updatedAt": "2026-04-01T12:00:00Z",
  "agents": [
    {
      "name": "Claude Code",
      "state": "running",
      "task": "Refactor markdown frontmatter parser",
      "updatedAt": "2026-04-01T11:58:00Z"
    },
    {
      "name": "Codex",
      "state": "idle",
      "task": "Waiting for next review batch",
      "updatedAt": "2026-04-01T11:40:00Z"
    },
    {
      "name": "OpenClaw",
      "state": "blocked",
      "task": "Needs human approval on draft brief",
      "updatedAt": "2026-04-01T11:25:00Z"
    }
  ]
}
```

支持的状态值：`running`（`active`/`working`/`busy`）、`idle`（`ready`/`standby`/`ok`）、`blocked`（`waiting`/`paused`/`needs-input`）、`error`（`failed`/`offline`/`crashed`）。同样兼容对象字典形式（`{ "agents": { "Codex": { ... } } }`）与顶层数组形式（`[ ... ]`）。

### 外部工具写入示例（Claude Code / Codex / OpenClaw / Shell 脚本）

```bash
# 在本地 Hook 或自动化脚本中将 VAULT_DIR 替换为你的 Vault 路径
cat <<EOF > "$VAULT_DIR/Agents/agent-status.json"
{
  "updatedAt": "$(date -u +"%Y-%m-%dT%H:%M:%SZ")",
  "agents": [
    {
      "name": "Claude Code",
      "state": "running",
      "task": "Drafting release checklist",
      "updatedAt": "$(date -u +"%Y-%m-%dT%H:%M:%SZ")"
    }
  ]
}
EOF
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
