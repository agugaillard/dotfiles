---
name: xj-cli
description: >-
  Operate the `xj` personal dashboard webapp through the `xj` Go CLI: configure the CLI connection
  and active dashboard profile, manage profiles (`work`/`personal`, colors, import/export), inspect
  and update webapp settings and integration accounts (`github`, `jira`, `k8s`, SQL, Redis), create
  and edit tasks with dashboards and cards (`sql`, `aws`, `http`, `snippet`, `markdown`), manage
  scheduled automations and per-run JSON metadata, send or triage inbox notifications, and inspect,
  update, comment on, or transition Jira issues. Use this skill whenever the user mentions `xj`,
  the `xj` CLI, the dashboard webapp, xj tasks/dashboards/cards, xj automations or run metadata,
  xj notifications, xj profiles/settings, or asks an agent to interact with Jira or dashboard state
  via `xj` instead of ad hoc `curl` or raw SQLite commands.
---

# xj CLI

Use the `xj` CLI to read and modify state in the local `xj` dashboard webapp cleanly and deterministically.

## 1. Resolve the executable

Resolve the binary once per session and reuse it:

1. If `xj` is on `PATH` (`command -v xj`), run `xj`.
2. Otherwise, use `./cli/bin/xj` from the `xj` repository checkout (or `go run ./cmd/xj` inside `cli/`).
3. If the binary does not exist yet, build it with `make -C <xj-repo>/cli build` (or install globally with `make -C <xj-repo>/cli install`).

If the command fails to connect, verify the backend and profile with:

```bash
xj config check --json
```

## 2. Core operating conventions

- **Always pass `--json`** (or `-o json`) when reading data or chaining commands. Errors on stderr also format as `{"error":"..."}` with exit code `1`.
- **Global flags** work on every subcommand: `--url`, `--profile <id-or-name>`, `--timeout <dur>`, `--config <path>`, `-o/--output text|json`, `--json`.
- **Precedence**: CLI flags > env vars (`XJ_URL`, `XJ_PROFILE`, `XJ_TIMEOUT`, `XJ_OUTPUT`, `XJ_CONFIG`) > `~/.config/xj/config.json` > defaults (`http://127.0.0.1:3001`, `30s`, `text`).
- **Prefer file/stdin flags for multi-line text or JSON**: use `--content-file`, `--target-file`, `--description-file`, `--body-file`, `--metadata-file`, or `-f -` (stdin) instead of complex shell quoting.
- **Discover exact flags with `--help`**: run `xj <group> <subcommand> --help` rather than guessing flag names. For full flag lists and JSON payload examples, read `references/commands.md`.

## 3. Command quick reference

### Connection & CLI config (`xj config`)
```bash
xj config init --url http://127.0.0.1:3001 --profile Default --json
xj config show --json
xj config get url
xj config set profile Default
xj config check --json
```

### Dashboard profiles (`xj profiles`)
```bash
xj profiles list --json
xj profiles create "Work" --color "mono" --work --use --json
xj profiles update "Work" --name "Client A" --color "#3b82f6" --personal --json
xj profiles use "Default" --json
xj profiles export "Default" --file profile-backup.json
xj profiles import profile-backup.json --use --json
```
Note: Profile ID `1` (main profile) cannot be deleted. Valid colors are `#rrggbb` or `mono`.

### Webapp settings, accounts & connections (`xj settings`)
```bash
xj settings info --json
xj settings status [--refresh]
xj settings app get --json
xj settings app update --aws-region us-east-1 --tasks-enabled=true --json

# Integration accounts (github, jira, k8s) — update merges onto existing config
xj settings accounts list [--kind github|jira|k8s] --json
xj settings accounts create "Work Jira" --kind jira --base-url https://acme.atlassian.net --email me@acme.com --api-token "$TOKEN" --json
xj settings accounts update "Work GitHub" --repo org/api,org/web --json

# SQL & Redis connections — partial update preserves unchanged fields & password
xj settings sql list --json
xj settings sql create prod-pg --driver postgres --host db.internal --database app --username ro --password "$PASS" --ssl --json
xj settings sql update prod-pg --port 5433 --json
xj settings redis list --json
xj settings redis create cache --host 127.0.0.1 --port 6379 --db 0 --read-only --json
```

### Tasks, dashboards & cards (`xj tasks`)
Creating a task requires a service (`--service <id-or-name>` or `serviceId` in `-f`). Cards live inside dashboards on a 12-column grid (`--col 1..12`, `--row >=1`, `--width 1..12`, `--rows-span 1..40`).
```bash
xj tasks list [--service <id-or-name>] --json
xj tasks get <id-or-title> --json
xj tasks create "Investigate latency" --service checkout-api --jira PAY-123 --dashboard "Overview" --json
xj tasks update 1 --add-jira PAY-124 --add-pr https://github.com/org/repo/pull/42 --json

# Dashboards inside a task
xj tasks dashboard list 1 --json
xj tasks dashboard add 1 "Metrics" --json
xj tasks dashboard update 1 "Metrics" --name "Deep Dive" --json
xj tasks dashboard delete 1 "Deep Dive" --json   # fails if it is the last remaining dashboard

# Cards (kinds: sql, aws, http, snippet, markdown)
xj tasks card list 1 [--dashboard "Overview"] --json
xj tasks card add 1 --dashboard "Overview" --kind sql --title "Errors" --query "SELECT * FROM app_settings" --col 1 --row 1 --width 6 --rows-span 5 --json
xj tasks card add 1 --kind markdown --title "Notes" --content-file notes.md --json
xj tasks card update 1 block-1 --width 12 --move-to "Deep Dive" --json
xj tasks card run 1 block-1                     # runs sql, http, or snippet cards
```

### Automations, runs & per-run JSON metadata (`xj automations`)
Metadata is stored **per run** (`automation_runs.metadata`), not on the automation definition. When `--run` is omitted, `metadata get` and `metadata set` automatically target the **latest run** — useful both while an automation is running and right after it finishes.
```bash
xj automations list [--kind prompt|command|http] [--enabled | --disabled] --json
xj automations get <id-or-name> --json
xj automations create "CI Watch" --kind prompt --target-file prompt.txt --cron "*/15 * * * *" --json
xj automations update "CI Watch" --preset weekdays --time 09:00 --json
xj automations enable "CI Watch" --json
xj automations disable "CI Watch" --json

# Runs & run metadata
xj automations run "CI Watch" --metadata '{"cursor":100}' --json
xj automations runs "CI Watch" --limit 5 --json
xj automations metadata get "CI Watch" [--run <run-id>]
xj automations metadata set "CI Watch" '{"lastTicket":"PROJ-123"}' --merge [--run <run-id>] --json
xj automations cron "every weekday at 9am" --json
```

### Inbox notifications (`xj notifications`)
Use notifications to surface progress, findings, or alerts to the user in the `xj` UI.
```bash
xj notifications add "Deploy finished" \
  --body "payments-api v1.4 is live" \
  --tone ok \
  --source CI \
  --icon check \
  --href /services --json

# Bilingual or global notification (visible across all profiles)
xj notifications add \
  --title-en "PR ready" --title-es "PR listo" \
  --body-en "All checks green" --body-es "Todos los checks en verde" \
  --scope global --icon git --href /github --json

xj notifications list [--unread] [--scope profile|global] [--tone info|ok|warn|danger] --json
xj notifications read <id> --json
xj notifications unread <id> --json
xj notifications read-all --json
xj notifications dismiss <id> --json
```
Defaults on `add`: `tone=info`, `scope=profile`, `source=Agent/Agente`, `icon=bell`, `href=/`. `href` must be an internal path starting with `/`.

### Jira (`xj jira`)
Use `--account <id-or-name>` if multiple Jira accounts are configured.
```bash
xj jira status [--account "Work Jira"] --json
xj jira overview [--assigned | --reported] [--include-closed] [--project PROJ] [--search term] --json
xj jira issue PROJ-123 --json
xj jira update PROJ-123 --assignee "Alice Smith" --sprint "Sprint 42" --estimate 5 --json
xj jira update PROJ-123 --description-file spec.md --json
xj jira comment PROJ-123 "Verified in staging." --json
xj jira transitions PROJ-123 --json
xj jira move PROJ-123 "QA" [--fields '{"resolution":{"name":"Done"}}'] --json
```
`update` resolves `--assignee` by ID, display name, or email and `--sprint` by ID or name; `move` resolves transitions by ID, transition name, or target status name.

## 4. Safety & best practices

- Never guess destructive IDs: list or inspect with `--json` first before running `delete` commands.
- Confirm with the user before deleting profiles, tasks, automations, accounts, or database connections unless explicitly asked to delete them.
- Avoid exposing secrets (`--token`, `--api-token`, `--password`) in logs or summaries returned to the user.
- For complete flag references and JSON schemas, load `references/commands.md`.
