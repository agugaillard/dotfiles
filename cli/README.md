# xj CLI

Go CLI for agents and humans to interact with the `xj` dashboard webapp.

## Build & Install

```bash
cd cli
make build      # builds cli/bin/xj
make test       # runs unit & CLI tests
make install    # installs `xj` into $GOPATH/bin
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
xj config init --url http://127.0.0.1:3001 --profile Invenco

# Save without checking connectivity
xj config init --url http://127.0.0.1:3001 --no-check

# Inspect effective configuration and value sources
xj config show
xj config show --json

# Read / update / clear individual keys
xj config get url
xj config set profile Invenco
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

# Create a new profile (optionally with a #rrggbb color and --use to switch to it)
xj profiles create "Personal" --color "#4f9d69" --use

# Update name and/or color (by ID or name)
xj profiles update "Personal" --name "Side Projects" --color "#3b82f6"
xj profiles update "Side Projects" --clear-color

# Switch the active CLI profile (verifies it exists on the server)
xj profiles use "Invenco"

# Export / import a profile
xj profiles export "Invenco" --file invenco.json
xj profiles import invenco.json --use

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
