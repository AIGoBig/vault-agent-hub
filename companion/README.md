# Orca Status Sync Companion Script

`sync-orca-status.mjs` is an optional, standalone Node.js ESM script that bridges local Orca bot work and items into the read-only `agent-status.json` (Schema v2) file displayed by **Vault Agent Hub**.

This script is completely decoupled from the plugin bundle (`main.js` has zero Node.js dependencies and remains 100% mobile compatible).

## Requirements

- Node.js 20+
- `orca` CLI available in your `PATH`

## Usage

One-shot sync:

```bash
node companion/sync-orca-status.mjs \
  --vault "/path/to/your/vault" \
  --output "Agents/agent-status.json"
```

Foreground watch mode (polls every 30 seconds and only writes atomically when `agents` content changes, preventing unnecessary Obsidian file-watcher churn):

```bash
node companion/sync-orca-status.mjs \
  --vault "/path/to/your/vault" \
  --output "Agents/agent-status.json" \
  --watch 30
```

Optional flags:

- `--bot <name>`: Filter `orca bot work list` and `orca bot item list` to a specific Orca bot. When omitted, the script discovers all local bots via `orca bot list --json` automatically.
- `--limit <number>`: Maximum total entries written to `agents[]` (default: `12`). Active entries (`running`, `blocked`, `error`) are always prioritized ahead of `idle` entries.
- `--watch <seconds>`: Stay in the foreground and poll every N seconds. Skips disk writes when `agents` content has not changed since the last write; handles `SIGINT`/`SIGTERM` gracefully.
- `--include-completed`: Include historical completed worker entries in addition to active workers and open items. Historical `idle` entries are automatically deduplicated to at most 1 latest summary per bot.
- `--include-remote`: Also query bots hosted on paired remote Orca servers.
- `--dry-run`: Print the generated Schema v2 JSON to stdout without writing any file.
- `--help`: Print usage details.

## Smart Deduplication & Change Detection

- **High-signal sorting**: Active states (`error`, `blocked`, `running`) are retained first, followed by deduplicated `idle` summaries sorted by most recent activity.
- **Per-bot `idle` deduplication**: Even when `--include-completed` is enabled, each bot contributes at most 1 latest `idle` entry so historical runs never flood the live runtime strip.
- **Zero-churn atomic writes**: Writes go to a sibling `.tmp` file before atomic rename, and disk writes are skipped when `agents` content (excluding top-level `updatedAt`) is unchanged.

## Scheduling (optional)

Instead of `--watch`, you can also run one-shot syncs on a schedule with your preferred scheduler (such as `cron`, `launchd`, or an Orca Automation):

```bash
*/2 * * * * node /path/to/vault-agent-hub/companion/sync-orca-status.mjs --vault "/path/to/your/vault"
```

## Output format (Schema v2)

```json
{
  "schemaVersion": 2,
  "source": "orca-cli",
  "updatedAt": "2026-04-01T12:00:00Z",
  "agents": [
    {
      "name": "worker-docs",
      "harness": "codex",
      "model": "gpt-5.3-codex",
      "effort": "high",
      "state": "running",
      "task": "Draft release notes",
      "updatedAt": "2026-04-01T11:58:00Z",
      "sessionUrl": "https://github.com/example/repo/pull/42"
    }
  ]
}
```
