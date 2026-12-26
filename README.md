# Vault Agent Hub

**English** | [简体中文](./README_CN.md)

Track AI agent tasks, runs, and recent outputs across your vault in one unified board.

Vault Agent Hub is a lightweight, local-first, cross-platform (`isDesktopOnly: false`) plugin designed for people who collaborate with AI coding or research agents (such as Claude Code, Codex, OpenClaw, or custom automation scripts) inside their Markdown vault.

## Features

- **Unified Agent Hub board**: Open from the left ribbon icon or the `Open board` command.
- **At-a-glance KPI strip**: Total tasks, In progress, Todo & review, Done, and recent outputs produced in the last 7 days (configurable).
- **Frontmatter task cards**: Scans your configured vault folders, normalizes common status and priority aliases, supports status tabs (`All`, `In progress`, `Todo`, `Needs review`, `Blocked`, `Done`) and instant keyword search across titles, agents, summaries, and tags.
- **Optional runtime status strip (`agent-status.json`)**: Reads a vault-relative JSON status file when present to display live agent states (`Running`, `Idle`, `Blocked`, `Error`), current tasks, and timestamps. Silently hidden when the file does not exist.
- **Recent outputs feed**: Automatically lists recently modified Markdown deliverables in your output folders with agent tags, relative timestamps, and one-click note opening.
- **10-second starter workspace**: Empty vaults show a guided onboarding card with a one-click **Create sample workspace** button that generates starter tasks, outputs, and a sample `agent-status.json` without overwriting existing files.
- **Desktop + mobile ready**: Zero Node.js modules, zero network requests, full keyboard navigation (`Tab`, `Enter`, `Space`, arrow keys on tabs), ARIA labels, and native theme styling via Obsidian CSS variables.

## Architecture

```mermaid
flowchart LR
  A["Task folders<br/>(Markdown frontmatter)"] --> S["Vault Scanner<br/>(Vault + MetadataCache API)"]
  B["Output folders<br/>(Recent deliverables)"] --> S
  C["Optional status JSON<br/>(Agents/agent-status.json)"] --> S
  S --> V["Agent Hub Board (ItemView)"]
  V --> K["KPI Summary Strip"]
  V --> R["Runtime Status Badges"]
  V --> T["Filterable Task Cards"]
  V --> O["Recent Outputs List"]
```

## Quick start

1. Install and enable **Vault Agent Hub**.
2. Click the **Agent hub** ribbon icon or run the **Open board** command from the command palette.
3. If your vault does not yet have `Agents/Tasks` or `Agents/Outputs`, click **Create sample workspace** to generate starter notes and explore the board immediately.
4. Customize folders, debounce delay, output window, and status aliases under **Settings -> Vault Agent Hub**.

## Frontmatter schema

Any Markdown note inside your configured **Task folders** (defaults: `Agents/Tasks`, `Tasks`) is indexed automatically. Missing frontmatter falls back cleanly to `todo` status and the note's modified time.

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

| Field | Accepted aliases | Default fallback |
| --- | --- | --- |
| `title` | `title`, `name` | File basename |
| `status` | `status`, `state` | `todo` |
| `agent` | `agent`, `owner`, `assignee`, `runner` | Hidden |
| `priority` | `priority` (`high`/`p0`/`p1`/`urgent`, `medium`/`normal`/`p2`, `low`/`p3`) | Hidden |
| `updated` | `updated`, `updated_at`, `modified` | File modified time (`mtime`) |
| `summary` | `summary`, `description`, `next_step` | Hidden |
| `tags` | `tags`, `tag`, plus inline `#tags` | Empty |

Default status buckets (customizable in settings):
- **Todo**: `todo`, `to-do`, `open`, `backlog`, `queued`, `pending`, `new`
- **In progress**: `in-progress`, `in_progress`, `in progress`, `doing`, `active`, `running`, `wip`, `working`
- **Needs review**: `review`, `needs-review`, `needs_review`, `needs review`, `waiting`, `qa`, `verify`, `approval`
- **Blocked**: `blocked`, `stuck`, `error`, `failed`, `on-hold`, `paused`
- **Done**: `done`, `completed`, `complete`, `closed`, `resolved`, `shipped`

## Optional `agent-status.json` protocol

To display live agent run badges at the top of the board, let any external tool write a small JSON file at your configured **Status file path** (default: `Agents/agent-status.json`). If the file does not exist, the status strip stays hidden with no errors.

### JSON format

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

Supported `state` values: `running` (`active`, `working`, `busy`), `idle` (`ready`, `standby`, `ok`), `blocked` (`waiting`, `paused`, `needs-input`), `error` (`failed`, `offline`, `crashed`). Keyed maps (`{ "agents": { "Codex": { ... } } }`) and top-level arrays (`[ ... ]`) are also accepted.

### Example writer script (shell / Claude Code / Codex / OpenClaw hook)

```bash
# Replace VAULT_DIR with your vault path in your local hook or automation script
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
