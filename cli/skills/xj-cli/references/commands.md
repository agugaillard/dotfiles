# xj-cli Command Reference

Detailed flags, aliases, and JSON payload formats for every `xj-cli` command group.

## Table of Contents
1. [Global Flags & Environment Variables](#global-flags--environment-variables)
2. [config](#config)
3. [profiles](#profiles)
4. [settings](#settings)
5. [tasks](#tasks)
6. [automations](#automations)
7. [notifications](#notifications)
8. [jira](#jira)

---

## Global Flags & Environment Variables

| Flag | Env Var | Default | Description |
| --- | --- | --- | --- |
| `--config <path>` | `XJ_CONFIG` | `~/.config/xj/config.json` | Config file path (respects `$XDG_CONFIG_HOME`) |
| `--url <url>` | `XJ_URL` | `http://127.0.0.1:3001` | Base URL of the `xj` backend |
| `--profile <id\|name>` | `XJ_PROFILE` | *(server default: 1)* | Profile sent via `X-XJ-Profile` |
| `--timeout <duration>` | `XJ_TIMEOUT` | `30s` | HTTP timeout (Go duration, e.g. `15s`, `2m`) |
| `-o, --output <text\|json>` | `XJ_OUTPUT` | `text` | Output format |
| `--json` | — | `false` | Shorthand for `--output json` |

---

## `config`

- `xj-cli config init [--url URL] [--profile ID|NAME] [--timeout DUR] [--default-output text|json] [--no-check]`
  - Verifies `/api/health` and `/api/settings/profiles` before saving unless `--no-check` is passed.
- `xj-cli config show` — Effective values, config file path, existence, and source (`flag`, `env`, `file`, `default`).
- `xj-cli config get <url|profile|timeout|output>`
- `xj-cli config set <url|profile|timeout|output> <value>`
- `xj-cli config unset <url|profile|timeout|output>`
- `xj-cli config check` — Checks `/api/health` and resolves active profile against `/api/settings/profiles`.
- `xj-cli config path` / `xj-cli config reset`

---

## `profiles` (alias: `profile`)

- `xj-cli profiles list` (`ls`)
- `xj-cli profiles create <name> [--color #rrggbb|mono] [--work] [--use]`
- `xj-cli profiles update <id-or-name> [--name NAME] [--color #rrggbb|mono] [--clear-color] [--work | --personal]`
- `xj-cli profiles use <id-or-name>` — Verifies profile exists on server and persists it to local CLI config.
- `xj-cli profiles export <id-or-name> [-f/--file PATH]` — Writes `0600` file when `-f` is given.
- `xj-cli profiles import <file|-> [--use]`
- `xj-cli profiles delete <id-or-name>` (`rm`) — Profile `1` cannot be deleted.

---

## `settings` (alias: `setting`)

### General
- `xj-cli settings info` — Storage path and counts (`connections`, `redisConnections`, `services`, `httpEnvironments`).
- `xj-cli settings status [--refresh]` — Consolidated integration status (`/api/app/status`).

### App settings (`xj-cli settings app`)
- `xj-cli settings app get` (`show`) `[--prompts]`
- `xj-cli settings app update` (`set`):
  - `--terminal-enabled <auto|true|false>`
  - `--tasks-enabled=<true|false>`
  - `--aws-region <region>`
  - `--k8s-config-path <path>` / `--k8s-context <ctx>`
  - `--opencode-port <1..65535>` / `--opencode-model <provider/model>`
  - `--guide-prompt` / `--guide-prompt-file <path|->`
  - `--ai-prompt` / `--ai-prompt-file <path|->`
  - `--basic-prompt` / `--basic-prompt-file <path|->`
  - `--home-prompt` / `--home-prompt-file <path|->`
  - `--orca-project-filters <text>` / `--orca-show-tool-calls=<true|false>`
  - `-f, --file <path|->` (JSON patch)

### Integration accounts (`xj-cli settings accounts`, alias: `account`)
- `xj-cli settings accounts list` (`ls`) `[--kind github|jira|k8s]`
- `xj-cli settings accounts get <id-or-name>` (`show`) `[--kind github|jira|k8s]`
- `xj-cli settings accounts create [name]` (`add`) `--kind <github|jira|k8s>`:
  - GitHub: `--token <pat>`, `--repo <owner/name>` (repeatable or comma-separated)
  - Jira: `--base-url <url>`, `--api-token <token>`, `--email <email>`, `--api-version <2|3>`, `--auth-mode <basic|bearer>`, `--project <KEY>` (repeatable/CSV)
  - K8s: `--config-path <path>`, `--context <ctx>`, `--refresh-mode <aws-eks|custom|none>`, `--refresh-command <cmd>`
  - Raw JSON: `--config-json '{...}'`, `-f/--file <path|->`
- `xj-cli settings accounts update <id-or-name>` — Same flags; merges changed fields onto existing `config`.
- `xj-cli settings accounts delete <id-or-name>` (`rm`) `[--kind ...]`

### SQL connections (`xj-cli settings sql`, aliases: `connections`, `connection`, `db`)
- `xj-cli settings sql list` (`ls`) / `get <id-or-name>` (`show`) / `delete <id-or-name>` (`rm`)
- `xj-cli settings sql create [name]` (`add`) / `update <id-or-name>`:
  - `--driver <postgres|mysql|sqlite>`
  - `--host`, `--port`, `--database`, `--username`, `--password`, `--ssl=<true|false>`
  - `--sqlite-path <path>` (for `sqlite`)
  - `-f, --file <path|->`
  - On `update`, unchanged fields and existing password are preserved automatically.

### Redis connections (`xj-cli settings redis`)
- `xj-cli settings redis list` (`ls`) / `get <id-or-name>` (`show`) / `delete <id-or-name>` (`rm`)
- `xj-cli settings redis create [name]` (`add`) / `update <id-or-name>`:
  - `--host`, `--port` (default `6379`), `--db` (`0..128`), `--username`, `--password`, `--tls=<true|false>`, `--read-only=<true|false>`, `-f/--file <path|->`

---

## `tasks` (alias: `task`)

### Tasks
- `xj-cli tasks list` (`ls`) `[--service <id-or-name>]`
- `xj-cli tasks get <id-or-title>` (`show`)
- `xj-cli tasks create [title]`:
  - `--title`, `--service <id-or-name>` (required unless `serviceId` is in `-f`), `--description`, `--jira <KEY>` (repeatable), `--pr <ref>` (repeatable), `--dashboard <name>` (repeatable), `-f/--file <path|->`
- `xj-cli tasks update <id-or-title>`:
  - `--title`, `--description`, `--service`, `--jira` (replace) or `--add-jira`/`--remove-jira`, `--pr` (replace) or `--add-pr`/`--remove-pr`, `-f/--file <path|->`
- `xj-cli tasks delete <id-or-title>` (`rm`)

### Dashboards (`xj-cli tasks dashboard`, aliases: `dashboards`, `dash`)
- `xj-cli tasks dashboard list <task>` (`ls`)
- `xj-cli tasks dashboard add <task> <name>` (`create`) `[--id <custom-id>]`
- `xj-cli tasks dashboard update <task> <dashboard-id-or-name>` (`rename`) `--name <new-name>`
- `xj-cli tasks dashboard delete <task> <dashboard-id-or-name>` (`rm`)

### Cards (`xj-cli tasks card`, aliases: `cards`, `block`, `blocks`)
- `xj-cli tasks card list <task>` (`ls`) `[--dashboard <id-or-name>]`
- `xj-cli tasks card get <task> <card-id>` (`show`) `[--dashboard <id-or-name>]`
- `xj-cli tasks card add <task>` (`create`) / `update <task> <card-id>`:
  - `--dashboard <id-or-name>`, `--move-to <dashboard-id-or-name>` (`update` only)
  - `--id <id>` (`add` only), `--kind <sql|aws|http|snippet|markdown>`, `--title <title>`
  - SQL: `--query <sql>`, `--connection-id <int>`, `--clear-connection-id` (`update` only)
  - Markdown/Snippet: `--content <text>` or `--content-file <path|->`, `--language <lang>`
  - HTTP: `--method <verb>`, `--url <url>`, `--request-body <text>` or `--request-body-file <path|->`, `--status <text>`
  - Table/AWS: `--columns <json-array|csv>`, `--rows <json-2d-array>`
  - Layout: `--col <1-12>`, `--row <1-10000>`, `--width <1-12>`, `--rows-span <1-40>`, `--height <120-1200>`
  - `-f, --file <path|->`
- `xj-cli tasks card run <task> <card-id>` — Executes `sql`, `http`, or `snippet` card.
- `xj-cli tasks card delete <task> <card-id>` (`rm`) `[--dashboard <id-or-name>]`

Full task JSON example for `xj-cli tasks create -f -`:
```json
{
  "title": "Investigate checkout v2",
  "serviceId": 1,
  "jiraTickets": ["PAY-123"],
  "prs": ["https://github.com/org/repo/pull/42"],
  "dashboards": [
    {
      "id": "dashboard-1",
      "name": "Overview",
      "blocks": [
        {
          "id": "notes",
          "kind": "markdown",
          "title": "Context",
          "content": "Initial findings...",
          "col": 1,
          "row": 1,
          "width": 12,
          "rowsSpan": 3
        }
      ]
    }
  ]
}
```

---

## `automations` (aliases: `automation`, `auto`)

- `xj-cli automations list` (`ls`) `[--kind prompt|command|http] [--enabled | --disabled]`
- `xj-cli automations get <id-or-name>` (`show`)
- `xj-cli automations create [name]` (`add`) / `update <id-or-name>`:
  - `--name`, `--description`, `--kind <prompt|command|http>`
  - `--target <text>` or `--target-file <path|->`
  - Schedule: `--preset <daily|weekdays|weekly|monthly|custom>`, `--time <HH:MM>`, `--weekday <mon..sun>`, `--day <1..31>`, `--cron <5-field-expr>` (passing `--cron` without `--preset` sets `custom`)
  - `--enabled` / `--disabled`, `-f/--file <path|->`
- `xj-cli automations enable <id-or-name>` / `disable <id-or-name>` / `delete <id-or-name>` (`rm`)
- `xj-cli automations run <id-or-name> [--metadata '<json>' | --metadata-file <path|->]`
- `xj-cli automations runs <id-or-name> [--limit N]`
- `xj-cli automations cron "<natural-language schedule>"`
- `xj-cli automations metadata get <id-or-name>` (`show`) `[--run <run-id>]`
- `xj-cli automations metadata set <id-or-name> [json] [-f/--file <path|->] [--merge] [--run <run-id>]`

---

## `notifications` (aliases: `notification`, `notif`)

- `xj-cli notifications list` (`ls`) `[--unread] [--scope profile|global] [--tone info|ok|warn|danger]`
- `xj-cli notifications add [title]` (`create`):
  - `--title` / `--title-en` / `--title-es`
  - `--body` / `--body-en` / `--body-es`
  - `--source` / `--source-en` / `--source-es` (default: `Agent`/`Agente`)
  - `--tone <info|ok|warn|danger>` (default: `info`)
  - `--scope <profile|global>` (default: `profile`)
  - `--icon <name>` (default: `bell`, e.g. `bell`, `git`, `jira`, `kubernetes`, `aws`, `docker`, `catalog`, `check`, `refresh`, `terminal`, `orca`)
  - `--href <path>` (default: `/`; must start with `/`)
  - `--read`
  - `-f, --file <path|->` (JSON; `title`, `body`, `source` accept either plain string or `{"en":"...","es":"..."}`)
- `xj-cli notifications read <id>` / `unread <id>` / `read-all`
- `xj-cli notifications dismiss <id>` (`delete`, `rm`)
- `xj-cli notifications reset`

---

## `jira`

Persistent flag on all subcommands: `--account <id-or-name>`.

- `xj-cli jira status`
- `xj-cli jira overview` (`list`, `ls`) `[--assigned | --reported] [--include-closed] [--project KEY] [--search text]`
- `xj-cli jira issue <key>` (`get`, `show`) `[--comments]`
- `xj-cli jira update <key>`:
  - `--assignee <id|name|email>` / `--unassign`
  - `--sprint <id|name>` / `--clear-sprint`
  - `--estimate <number|duration>` / `--clear-estimate`
  - `--description <markdown>` / `--description-file <path|->`
  - `-f, --file <path|->`
- `xj-cli jira comment <key> [body]` (`--body` / `--body-file <path|->`)
- `xj-cli jira transitions <key>`
- `xj-cli jira move <key> <transition-id-or-name-or-target-status>` (`transition`) `[--fields '<json>' | --fields-file <path|->]`
