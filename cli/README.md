# xj CLI

Go CLI for agents and humans to interact with the `xj` dashboard webapp.

## Build & Install

```bash
cd cli
make build          # builds cli/bin/xj
make test           # runs unit & CLI tests
make install        # installs `xj` into $GOPATH/bin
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
xj config init --url http://127.0.0.1:3001 --profile Default

# Save without checking connectivity
xj config init --url http://127.0.0.1:3001 --no-check

# Inspect effective configuration and value sources
xj config show
xj config show --json

# Read / update / clear individual keys
xj config get url
xj config set profile Default
xj config set output json
xj config unset profile

# Check connectivity and list available dashboard profiles
xj config check --json

# Show config file path or delete config file
xj config path
xj config reset
```

## Profiles

Manage dashboard profiles on the `xj` webapp (`GET/POST /api/settings/profiles`, `PUT/DELETE /api/settings/profiles/:id`, export/import):

```bash
# List profiles (* marks active)
xj profiles list
xj profiles list --json

# Create a new profile (color: #rrggbb or 'mono'; --work marks a work profile; --use switches to it)
xj profiles create "Work" --color "mono" --work --use

# Update name, color, or work/personal type (by ID or name)
xj profiles update "Work" --name "Side Projects" --color "#3b82f6" --personal
xj profiles update "Side Projects" --clear-color

# Switch the active CLI profile (verifies it exists on the server)
xj profiles use "Default"

# Export / import a profile
xj profiles export "Default" --file profile-backup.json
xj profiles import profile-backup.json --use

# Delete a profile (main profile cannot be deleted)
xj profiles delete "Side Projects"
```

## Tasks, Dashboards & Cards

Create and update tasks, their dashboards, and cards (`sql`, `aws`, `http`, `snippet`, `markdown`):

```bash
# List & inspect tasks
xj tasks list [--service <id-or-name>] --json
xj tasks get <id-or-title> --json

# Create a task (service ID or name is required; supports full JSON via -f/--file)
xj tasks create "Investigate checkout latency" \
  --service checkout-api \
  --description "p99 spike after deploy" \
  --jira PAY-123 \
  --pr https://github.com/org/repo/pull/42 \
  --dashboard "Overview"

# Update task metadata / Jira tickets / PRs / JSON patch
xj tasks update 1 --title "Checkout v2 latency" --add-jira PAY-124 --remove-jira PAY-123
xj tasks delete 1

# Manage dashboards inside a task
xj tasks dashboard list 1
xj tasks dashboard add 1 "Metrics" [--id metrics]
xj tasks dashboard update 1 "Metrics" --name "Deep Dive"
xj tasks dashboard delete 1 "Deep Dive"

# Manage cards (blocks) inside task dashboards
xj tasks card list 1 [--dashboard "Overview"]
xj tasks card get 1 block-1
xj tasks card add 1 --dashboard "Overview" --kind sql --title "Errors" \
  --query "SELECT * FROM app_settings" --col 1 --row 1 --width 6 --rows-span 5
xj tasks card add 1 --kind markdown --title "Notes" --content-file notes.md
xj tasks card update 1 block-1 --width 12 --move-to "Metrics"
xj tasks card run 1 block-1
xj tasks card delete 1 block-1
```

## Automations

Manage scheduled automations (`prompt`, `command`, `http`), run history, natural-language cron generation, and per-run JSON metadata:

```bash
# List & inspect automations
xj automations list [--kind prompt|command|http] [--enabled | --disabled] --json
xj automations get <id-or-name> --json

# Create an automation (presets: daily, weekdays, weekly, monthly, custom)
xj automations create "Morning check" \
  --kind prompt \
  --target "Summarize open PRs and failing CI runs" \
  --preset weekdays --time 09:00

# Or using a custom 5-field cron (automatically sets --preset custom)
xj automations create "Health ping" \
  --kind http --target https://api.example.com/health \
  --cron "*/15 * * * *"

# Update, toggle, run, inspect runs, generate cron, and manage metadata
xj automations update "Morning check" --time 09:30
xj automations disable "Morning check"
xj automations enable "Morning check"
xj automations run "Morning check" --metadata '{"tickets":["PROJ-123"]}' --json
xj automations runs "Morning check" --limit 5 --json
xj automations cron "every weekday at 9am" --json
xj automations metadata get "Morning check" [--run <run-id>]
xj automations metadata set "Morning check" '{"lastCursor":42}' --merge [--run <run-id>]
xj automations delete "Morning check"
```

## Notifications

Push and manage notifications in the `xj` inbox (`GET/POST /api/notifications`, `PATCH/DELETE /api/notifications/:id`, `read-all`, `reset`):

```bash
# Add a notification (defaults: tone=info, scope=profile, source=Agent/Agente, icon=bell, href=/)
xj notifications add "Deploy finished" \
  --body "payments-api v1.4 is live" \
  --tone ok \
  --source CI \
  --icon check \
  --href /services

# Add a bilingual or global notification (or load from JSON via -f/--file)
xj notifications add \
  --title-en "PR ready" --title-es "PR listo" \
  --body-en "All checks passed" --body-es "Todos los checks pasaron" \
  --scope global --icon git --href /github --json

# List and manage notifications
xj notifications list [--unread] [--scope profile|global] [--tone info|ok|warn|danger] --json
xj notifications read 1
xj notifications unread 1
xj notifications read-all
xj notifications dismiss 1
xj notifications reset
```

## Jira

Inspect and update Jira issues, comments, and workflow transitions (`--account <id-or-name>` selects a specific Jira account):

```bash
# Connection status & issue overview
xj jira status [--account "Work Jira"] --json
xj jira overview [--assigned | --reported] [--include-closed] [--project PAY] [--search retry] --json

# Inspect full issue details (including description, sprint, estimate, PRs, and comments)
xj jira issue PAY-123 [--comments] --json

# Update assignee (by ID, name, or email), sprint (ID or name), estimate, or Markdown description
xj jira update PAY-123 --assignee "Alice Smith" --sprint "Sprint 42" --estimate 5
xj jira update PAY-123 --description-file spec.md
xj jira update PAY-123 --unassign --clear-sprint --clear-estimate

# Post a comment (inline or from file/stdin)
xj jira comment PAY-123 "Deployed to staging and verified."
xj jira comment PAY-123 --body-file comment.md

# List available workflow transitions & move an issue (by transition ID, name, or target status)
xj jira transitions PAY-123 --json
xj jira move PAY-123 "QA"
xj jira move PAY-123 "Done" --fields '{"resolution":{"name":"Done"}}'
```

## Settings

Inspect and manage webapp settings, integration accounts, SQL connections, and Redis connections:

```bash
# Storage info & consolidated integration status
xj settings info --json
xj settings status [--refresh]

# Application settings (/api/settings/app)
xj settings app get [--prompts] --json
xj settings app update --aws-region us-east-1 --tasks-enabled=true --opencode-model anthropic/claude-sonnet

# Integration accounts: github, jira, k8s (/api/settings/accounts)
xj settings accounts list [--kind github|jira|k8s] --json
xj settings accounts create "Work GitHub" --kind github --token "$GH_TOKEN" --repo org/api --repo org/web
xj settings accounts create "Work Jira" --kind jira --base-url https://acme.atlassian.net --email me@acme.com --api-token "$JIRA_TOKEN"
xj settings accounts create "Prod EKS" --kind k8s --config-path ~/.kube/prod --context prod-cluster
xj settings accounts update "Work GitHub" --repo org/api,org/web,org/infra
xj settings accounts delete "Work GitHub"

# SQL connections (/api/settings/connections)
xj settings sql list --json
xj settings sql create prod-pg --driver postgres --host db.internal --port 5432 --database app --username readonly --password "$DB_PASS" --ssl
xj settings sql update prod-pg --port 5433
xj settings sql delete prod-pg

# Redis connections (/api/settings/redis)
xj settings redis list --json
xj settings redis create cache --host 127.0.0.1 --port 6379 --db 0 --read-only
xj settings redis update cache --db 1 --tls=true
xj settings redis delete cache
```
