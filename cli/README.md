# xj CLI

Go CLI for agents and humans to interact with the `xj` dashboard webapp.

## Build & Install

```bash
cd cli
make build          # builds cli/bin/xj-cli
make test           # runs unit & CLI tests
make install        # installs `xj-cli` into $GOPATH/bin
make install-skill  # symlinks cli/skills/xj-cli into local agent skill dirs
```

## Configuration

Configuration is stored in `~/.config/xj/config.json` (permissions `0600`) and can be overridden with environment variables or flags.

Precedence: **CLI flags > environment variables > config file > defaults**.

| Key       | Default                 | Env Var      | Flag          | Description |
| --------- | ----------------------- | ------------ | ------------- | ----------- |
| `url`     | `http://127.0.0.1:3001` | `XJ_URL`     | `--url`       | Base URL of the `xj` webapp API |
| `profile` | *(server default)*      | `XJ_PROFILE` | `--profile`   | Dashboard profile ID or name (`X-XJ-Profile`) |
| `timeout` | `30s`                   | `XJ_TIMEOUT` | `--timeout`   | HTTP request timeout (Go duration) |
| `output`  | `text`                  | `XJ_OUTPUT`  | `-o/--output` | Default output format (`text` or `json`) |

Use `--config <path>` or `XJ_CONFIG` to point to a custom config file, and `--json` on any command for machine-readable JSON output (including structured JSON errors on stderr).

### Commands

```bash
# Initialize config and verify connectivity against /api/health & /api/settings/profiles
xj-cli config init --url http://127.0.0.1:3001 --profile Default

# Save without checking connectivity
xj-cli config init --url http://127.0.0.1:3001 --no-check

# Inspect effective configuration and value sources
xj-cli config show
xj-cli config show --json

# Read / update / clear individual keys
xj-cli config get url
xj-cli config set profile Default
xj-cli config set output json
xj-cli config unset profile

# Check connectivity and list available dashboard profiles
xj-cli config check --json

# Show config file path or delete config file
xj-cli config path
xj-cli config reset
```

## Profiles

Manage dashboard profiles on the `xj` webapp (`GET/POST /api/settings/profiles`, `PUT/DELETE /api/settings/profiles/:id`, export/import):

```bash
# List profiles (* marks active)
xj-cli profiles list
xj-cli profiles list --json

# Create a new profile (color: #rrggbb or 'mono'; --work marks a work profile; --use switches to it)
xj-cli profiles create "Work" --color "mono" --work --use

# Update name, color, or work/personal type (by ID or name)
xj-cli profiles update "Work" --name "Side Projects" --color "#3b82f6" --personal
xj-cli profiles update "Side Projects" --clear-color

# Switch the active CLI profile (verifies it exists on the server)
xj-cli profiles use "Default"

# Export / import a profile
xj-cli profiles export "Default" --file profile-backup.json
xj-cli profiles import profile-backup.json --use

# Delete a profile (main profile cannot be deleted)
xj-cli profiles delete "Side Projects"
```

## Tasks, Dashboards & Cards

Create and update tasks, their dashboards, and cards (`sql`, `aws`, `http`, `snippet`, `markdown`):

```bash
# List & inspect tasks
xj-cli tasks list [--service <id-or-name>] --json
xj-cli tasks get <id-or-title> --json

# Create a task (service ID or name is required; supports full JSON via -f/--file)
xj-cli tasks create "Investigate checkout latency" \
  --service checkout-api \
  --description "p99 spike after deploy" \
  --jira PAY-123 \
  --pr https://github.com/org/repo/pull/42 \
  --dashboard "Overview"

# Update task metadata / Jira tickets / PRs / JSON patch
xj-cli tasks update 1 --title "Checkout v2 latency" --add-jira PAY-124 --remove-jira PAY-123
xj-cli tasks delete 1

# Manage dashboards inside a task
xj-cli tasks dashboard list 1
xj-cli tasks dashboard add 1 "Metrics" [--id metrics]
xj-cli tasks dashboard update 1 "Metrics" --name "Deep Dive"
xj-cli tasks dashboard delete 1 "Deep Dive"

# Manage cards (blocks) inside task dashboards
xj-cli tasks card list 1 [--dashboard "Overview"]
xj-cli tasks card get 1 block-1
xj-cli tasks card add 1 --dashboard "Overview" --kind sql --title "Errors" \
  --query "SELECT * FROM app_settings" --col 1 --row 1 --width 6 --rows-span 5
xj-cli tasks card add 1 --kind markdown --title "Notes" --content-file notes.md
xj-cli tasks card update 1 block-1 --width 12 --move-to "Metrics"
xj-cli tasks card run 1 block-1
xj-cli tasks card delete 1 block-1
```

## Automations

Manage scheduled automations (`prompt`, `command`, `http`), run history, natural-language cron generation, and per-run JSON metadata:

```bash
# List & inspect automations
xj-cli automations list [--kind prompt|command|http] [--enabled | --disabled] --json
xj-cli automations get <id-or-name> --json

# Create an automation (presets: daily, weekdays, weekly, monthly, custom)
xj-cli automations create "Morning check" \
  --kind prompt \
  --target "Summarize open PRs and failing CI runs" \
  --preset weekdays --time 09:00

# Or using a custom 5-field cron (automatically sets --preset custom)
xj-cli automations create "Health ping" \
  --kind http --target https://api.example.com/health \
  --cron "*/15 * * * *"

# Update, toggle, run, inspect runs, generate cron, and manage metadata
xj-cli automations update "Morning check" --time 09:30
xj-cli automations disable "Morning check"
xj-cli automations enable "Morning check"
xj-cli automations run "Morning check" --metadata '{"tickets":["PROJ-123"]}' --json
xj-cli automations runs "Morning check" --limit 5 --json
xj-cli automations cron "every weekday at 9am" --json
xj-cli automations metadata get "Morning check" [--run <run-id>]
xj-cli automations metadata set "Morning check" '{"lastCursor":42}' --merge [--run <run-id>]
xj-cli automations delete "Morning check"
```

## Notifications

Push and manage notifications in the `xj` inbox (`GET/POST /api/notifications`, `PATCH/DELETE /api/notifications/:id`, `read-all`, `reset`):

```bash
# Add a notification (defaults: tone=info, scope=profile, source=Agent/Agente, icon=bell, href=/)
xj-cli notifications add "Deploy finished" \
  --body "payments-api v1.4 is live" \
  --tone ok \
  --source CI \
  --icon check \
  --href /services

# Add a bilingual or global notification (or load from JSON via -f/--file)
xj-cli notifications add \
  --title-en "PR ready" --title-es "PR listo" \
  --body-en "All checks passed" --body-es "Todos los checks pasaron" \
  --scope global --icon git --href /github --json

# List and manage notifications
xj-cli notifications list [--unread] [--scope profile|global] [--tone info|ok|warn|danger] --json
xj-cli notifications read 1
xj-cli notifications unread 1
xj-cli notifications read-all
xj-cli notifications dismiss 1
xj-cli notifications reset
```

## Jira

Inspect and update Jira issues, comments, and workflow transitions (`--account <id-or-name>` selects a specific Jira account):

```bash
# Connection status & issue overview
xj-cli jira status [--account "Work Jira"] --json
xj-cli jira overview [--assigned | --reported] [--include-closed] [--project PAY] [--search retry] --json

# Inspect full issue details (including description, sprint, estimate, PRs, and comments)
xj-cli jira issue PAY-123 [--comments] --json

# Update assignee (by ID, name, or email), sprint (ID or name), estimate, or Markdown description
xj-cli jira update PAY-123 --assignee "Alice Smith" --sprint "Sprint 42" --estimate 5
xj-cli jira update PAY-123 --description-file spec.md
xj-cli jira update PAY-123 --unassign --clear-sprint --clear-estimate

# Post a comment (inline or from file/stdin)
xj-cli jira comment PAY-123 "Deployed to staging and verified."
xj-cli jira comment PAY-123 --body-file comment.md

# List available workflow transitions & move an issue (by transition ID, name, or target status)
xj-cli jira transitions PAY-123 --json
xj-cli jira move PAY-123 "QA"
xj-cli jira move PAY-123 "Done" --fields '{"resolution":{"name":"Done"}}'
```

## Settings

Inspect and manage webapp settings, integration accounts, SQL connections, and Redis connections:

```bash
# Storage info & consolidated integration status
xj-cli settings info --json
xj-cli settings status [--refresh]

# Application settings (/api/settings/app)
xj-cli settings app get [--prompts] --json
xj-cli settings app update --aws-region us-east-1 --tasks-enabled=true --opencode-model anthropic/claude-sonnet

# Integration accounts: github, jira, k8s (/api/settings/accounts)
xj-cli settings accounts list [--kind github|jira|k8s] --json
xj-cli settings accounts create "Work GitHub" --kind github --token "$GH_TOKEN" --repo org/api --repo org/web
xj-cli settings accounts create "Work Jira" --kind jira --base-url https://acme.atlassian.net --email me@acme.com --api-token "$JIRA_TOKEN"
xj-cli settings accounts create "Prod EKS" --kind k8s --config-path ~/.kube/prod --context prod-cluster
xj-cli settings accounts update "Work GitHub" --repo org/api,org/web,org/infra
xj-cli settings accounts delete "Work GitHub"

# SQL connections (/api/settings/connections)
xj-cli settings sql list --json
xj-cli settings sql create prod-pg --driver postgres --host db.internal --port 5432 --database app --username readonly --password "$DB_PASS" --ssl
xj-cli settings sql update prod-pg --port 5433
xj-cli settings sql delete prod-pg

# Redis connections (/api/settings/redis)
xj-cli settings redis list --json
xj-cli settings redis create cache --host 127.0.0.1 --port 6379 --db 0 --read-only
xj-cli settings redis update cache --db 1 --tls=true
xj-cli settings redis delete cache
```
