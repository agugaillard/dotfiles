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
