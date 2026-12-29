# Vault Agent Hub

**English** | [简体中文](./README_CN.md)

![Version](https://img.shields.io/badge/version-0.2.0-705dcf?style=flat-square)
![Obsidian](https://img.shields.io/badge/Obsidian-1.8.0%2B-7c3aed?style=flat-square)
![Zero Dependencies](https://img.shields.io/badge/dependencies-zero%20plugins-16a34a?style=flat-square)
![Cross-Platform](https://img.shields.io/badge/platform-desktop%20%26%20mobile-2563eb?style=flat-square)
![License](https://img.shields.io/badge/license-MIT-64748b?style=flat-square)

Track AI agent tasks, live multi-harness runs, and recent outputs across your Obsidian vault in one unified, local-first board.

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/hero-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/assets/hero-light.png" />
    <img alt="Vault Agent Hub — Multi-harness Kanban board, live runtime strip, and KPI dashboard in Obsidian" src="./docs/assets/hero-dark.png" width="100%" />
  </picture>
</p>

Vault Agent Hub is a lightweight, local-first, cross-platform (`isDesktopOnly: false`) plugin designed for people who collaborate with multiple AI coding or research harnesses (such as **Orca**, **Codex**, **Antigravity**, **Cursor**, **Claude Code**, **Grok CLI**, **OpenCode**, **DeepSeek Harness**, **OpenClaw**, or custom runners) inside their Markdown vault.

## Highlights & compatibility

- **Zero third-party plugin dependencies**: Built 100% on native Obsidian APIs (`Vault`, `MetadataCache`, `FileManager.processFrontMatter`, `ItemView`) with zero Node.js runtime imports and full desktop + mobile support. **No TaskNotes, Dataview, or Tasks plugin required** — install and run standalone out of the box.
- **Native standard Markdown / Frontmatter compatibility**: Works seamlessly alongside **TaskNotes**, **Obsidian Tasks**, **Dataview**, or plain hand-written Markdown notes. Your tasks stay ordinary YAML frontmatter and `- [ ]` checkboxes with zero vendor lock-in.
- **Adaptive Light & Dark Obsidian themes**: Styled 100% with Obsidian CSS variables and `color-mix()` (zero `!important`, zero hardcoded colors), automatically matching default and community themes.

## One-click Dispatch Kit

Select any task card to open the **Dispatch** modal, confirm or override the target **Harness**, **Model**, and **Effort**, and copy either a structured **Prompt** or a shell-escaped **CLI command** in one click.

<p align="center">
  <img alt="Vault Agent Hub — Dispatch Kit modal with live Harness, Model, Effort selection and Prompt/CLI preview" src="./docs/assets/dispatch-kit.png" width="90%" />
</p>

## What's new in v0.2.0

- **Multi-Harness Registry & Harness Fleet**: Ships with 9 built-in harness profiles (`orca`, `codex`, `antigravity`, `cursor`, `claude-code`, `grok`, `opencode`, `dsh`, `openclaw`) with distinct Lucide icons, configurable enablement, default `model`, `effort` (`low`/`medium`/`high`), `cliTemplate`, plus custom harness creation. Click any harness capsule in the top **Harness fleet** bar to cross-filter live runtime, KPIs, tasks, and outputs.
- **Live Runtime Telemetry Strip**: Displays real-time agent runs from optional Schema v2 `agent-status.json` with soft glowing status indicators, harness + model metadata chains, relative timestamps, and freshness pills.
- **Bento KPI Cards & Status Distribution Bar**: Five tabular-numeral KPI cards paired with a proportional multi-segment status distribution bar and completion percentage badge.
- **Auto-Detect 2.0 (Task + Output Folders)**: One-click **Auto-detect** scans your vault's `MetadataCache` (zero disk reads) to rank **Task folders** and optional **Output folders** (recently updated deliverables from the last 30 days), while automatically demoting daily, archive, backup, snapshot, template, and chat folders into collapsed low-confidence groups.
- **Smart Noise Filtering & Agent-Only Scope**: Built-in `Ignore daily and archive notes` skips date-named notes (`YYYY-MM-DD`) and configurable `Excluded folder patterns` plus `Excluded tags`. Switch between **Agent / AI only** and **All tasks** directly in the board header, and clean filtered/missing legacy folders in one click from the **Folders** bar.
- **Container-Responsive Kanban + Smart Empty-Column Collapse**: Built on CSS Container Queries (`@container`) so split panes adapt gracefully. In **Board** mode, 0-task columns collapse into a compact top capsule bar with a **Show empty / Hide empty** toggle. Per-column pagination keeps large vaults snappy, and every card features semantic lane icons, inset accent indicators, direct status updates, one-click `→` advancement, and **Dispatch**.
- **Optional Markdown Checkbox Tasks**: Toggle `Include checkbox tasks` (enabled by default) to aggregate `- [ ]` / `- [x]` checklist lines inside configured task folders, detect `#harness/<id>`, `#agent/<name>`, or agent section headings, and toggle checkboxes atomically via `Vault.process()`.
- **Schema v2 `agent-status.json` & Optional Orca Companion Script**: Supports `harness`, `model`, `effort`, and safe `sessionUrl` links alongside full backward compatibility with v0.1.0 `agent:` frontmatter and Schema v1 JSON. Includes an optional standalone Node.js script ([`companion/sync-orca-status.mjs`](./companion/README.md)) with smart deduplication, `--watch` polling, and change-detected writes without adding any Node dependency to the plugin bundle.

## Architecture

```mermaid
flowchart LR
  A["Task folders<br/>(Frontmatter + Checkboxes)"] --> S["Vault Scanner<br/>(Vault + MetadataCache API)"]
  B["Output folders<br/>(Recent deliverables)"] --> S
  C["Optional status JSON v1/v2<br/>(Agents/agent-status.json)"] --> S
  D["Optional companion script<br/>(companion/sync-orca-status.mjs)"] -.-> C
  S --> V["Agent Hub Board (ItemView)"]
  V --> F["Harness Fleet Filter Bar"]
  V --> R["Live Runtime Telemetry Strip"]
  V --> K["Bento KPIs + Distribution Bar"]
  V --> T["Kanban / List Task Cards<br/>(+ Status Update + Dispatch Kit)"]
  V --> O["Recent Outputs Card Grid"]
```

## Quick start

1. Install and enable **Vault Agent Hub**.
2. Click the **Agent hub** ribbon icon or run the **Open board** command from the command palette.
3. For an **existing vault**, click **Auto-detect** to discover both **Task folders** and optional **Output folders** (daily/archive/chat folders are automatically demoted and left unchecked) and apply them immediately.
4. For a **fresh vault**, click **Create sample workspace** to generate starter frontmatter tasks, checkbox tasks, outputs, and a Schema v2 `agent-status.json`.
5. Customize folders, harnesses, models, effort levels, CLI templates, and status aliases under **Settings -> Vault Agent Hub**.

## Frontmatter schema (v0.2.0, backward compatible with v0.1.0)

Any Markdown note inside your configured **Task folders** (defaults: `Agents/Tasks`, `Tasks`) is indexed automatically. Legacy `agent:` values and exact harness tags (such as `#codex` or `#harness/claude-code`) are matched automatically without requiring any third-party plugin.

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

| Field | Accepted aliases | Default fallback |
| --- | --- | --- |
| `title` | `title`, `name` | File basename |
| `status` | `status`, `state` | `todo` |
| `harness` | `harness`, alias-matched `agent` / `owner` / `assignee` / `runner`, or exact `#harness` tag | Unassigned |
| `model` | `model` | Hidden |
| `effort` | `effort` (`low`, `medium`, `high`) | Hidden |
| `priority` | `priority` (`high`/`p0`/`p1`/`urgent`, `medium`/`normal`/`p2`, `low`/`p3`) | Hidden |
| `updated` | `updated`, `updated_at`, `modified` | File modified time (`mtime`) |
| `summary` | `summary`, `description`, `next_step` | Hidden |
| `tags` | `tags`, `tag`, plus inline `#tags` | Empty |

### Inline checkbox tasks

Inside configured task folders, checklist items are also indexed when **Include checkbox tasks** is enabled:

```markdown
- [ ] Verify release artifacts #harness/codex #qa
- [x] Sync folder index #agent/claude-code #docs
```

## Optional `agent-status.json` protocol (Schema v2)

Let any external tool or script write a small read-only JSON file at your configured **Status file path** (default: `Agents/agent-status.json`). Schema v1 files continue to work unchanged; if the file does not exist, the live runtime strip stays hidden with zero errors.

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

Supported `state` values: `running` (`active`, `working`, `busy`, `in-progress`), `idle` (`ready`, `standby`, `ok`, `done`), `blocked` (`waiting`, `paused`, `needs-input`, `needs-you`), `error` (`failed`, `offline`, `crashed`). `sessionUrl` accepts `https://`, `http://`, or `obsidian://` links only.

### Optional Orca companion script

If you run Orca locally, see [`companion/README.md`](./companion/README.md) to periodically sync `orca bot work list` and `orca bot item list` into `Agents/agent-status.json`:

```bash
node companion/sync-orca-status.mjs --vault "/path/to/your/vault" --output "Agents/agent-status.json" --watch 30
```

## Installation

### From Community Plugins (recommended once listed)

1. Open **Settings -> Community plugins**.
2. Search for **Vault Agent Hub**.
3. Click **Install**, then **Enable**.

### With BRAT (beta / pre-listing)

1. Install the **BRAT** community plugin.
2. Open BRAT settings and click **Add Beta plugin**.
3. Enter `AIGoBig/vault-agent-hub` and install.
4. Enable **Vault Agent Hub** in **Settings -> Community plugins**.

### Manual installation

1. Download `main.js`, `manifest.json`, and `styles.css` from the latest GitHub Release.
2. Copy them into `<your-vault>/.obsidian/plugins/vault-agent-hub/`.
3. Reload plugins and enable **Vault Agent Hub**.

## Local development

```bash
npm install
npm run dev      # watch build
npm run lint     # ESLint + eslint-plugin-obsidianmd + typescript-eslint
npm test         # unit test suite
npm run build    # TypeScript check + production bundle (main.js)
```

## License

MIT License — Copyright (c) 2026 AIGoBig. See [LICENSE](./LICENSE).
