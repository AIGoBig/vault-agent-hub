# Orca Status Sync Companion Script

`sync-orca-status.mjs` is an optional, standalone Node.js ESM script that bridges local Orca bot work and items into the read-only `agent-status.json` (Schema v2) file displayed by **Vault Agent Hub**.

This script is completely decoupled from the plugin bundle (`main.js` has zero Node.js dependencies and remains 100% mobile compatible).

## Requirements

- Node.js 20+
- `orca` CLI available in your `PATH`

## Usage

```bash
node companion/sync-orca-status.mjs \
  --vault "/path/to/your/vault" \
  --output "Agents/agent-status.json"
```

Optional flags:

- `--bot <name>`: Filter `orca bot work list` and `orca bot item list` to a specific Orca bot. When omitted, the script discovers all local bots via `orca bot list --json` automatically.
- `--include-completed`: Include historical completed worker entries in addition to active workers and open items.
- `--include-remote`: Also query bots hosted on paired remote Orca servers.
- `--dry-run`: Print the generated Schema v2 JSON to stdout without writing any file.
- `--help`: Print usage details.

## Scheduling (optional)

You can run this script periodically with your preferred scheduler (such as `cron`, `launchd`, or an Orca Automation):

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
