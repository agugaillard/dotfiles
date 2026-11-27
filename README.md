# xj dashboard

Personal dashboard: a single place for the things I check every day
(Docker, Kubernetes, SQL queries, host status, etc.).

## Stack

- **Server**: Express + TypeScript (`tsx` in development)
- **Web**: Vite + React + TypeScript + React Router
- **Terminal**: `@xterm/xterm` + `node-pty` over WebSocket.
- Minimalist Notion-style interface with Inter, light/dark/system themes, and a
  dark mode built on neutral grays. The sidebar is collapsible (icons only) and
  the preference is saved in the browser.
- **Configuration**: local SQLite (`data/xj.sqlite`) with `node:sqlite`. SQL
  connections live there; integration credentials stay in environment variables
  or local files.

## Structure

```
xj/
├── server/          # Express API
│   ├── src/index.ts # API and build static files
│   ├── src/db.ts    # SQLite: settings and connections
│   ├── src/sqlite.ts # read-only queries against local SQLite
│   ├── src/terminal.ts # PTY + WebSocket
│   └── ...
├── data/            # local SQLite file (git-ignored)
├── web/             # Vite SPA
│   └── src/
│       ├── pages/   # Overview, Terminal, Docker, GitHub, Jira, Kubernetes, AWS, SQL, Redis, HTTP, Services, Scratchpad, Settings
│       ├── lib/     # API client and helpers
│       └── components.tsx
└── package.json     # workspaces + root scripts
```

## Run

```bash
npm install
npm run dev
```

- Frontend: http://localhost:5173
- API: http://localhost:3001/api/health

Vite proxies `/api` to the backend, so there is no CORS configuration needed.

### Preview AWS, GitHub, or Jira without credentials

```bash
npm run demo:aws      # http://localhost:5175/aws
npm run demo:github   # http://localhost:5185/github
npm run demo:jira     # http://localhost:5195/jira
```

They start a local fake of each service on its own ports (by default AWS
`3998`/`3010`/`5175`, GitHub `3997`/`3020`/`5185`). If those are busy, they pick
the next free ones and the exact URL is printed to the console. The data is
fake; it is only meant to preview the UI without configuring credentials.

## Production

```bash
npm run build   # builds the server and generates web/dist
npm start       # Express serves the API and the frontend build
```

## Environment variables

The backend loads the root `.env` **before initializing its modules**. Variables
already exported in the shell take priority; if you change the file, restart the
backend.

You can start from `.env.example` (a local `.env` with placeholders is already
created):

| Variable          | Default                  | Purpose                                              |
| ----------------- | ------------------------ | ---------------------------------------------------- |
| `PORT`            | `3001`                   | backend port                                         |
| `DASHBOARD_NAME`  | `xj`                     | display name in the API                              |
| `K8S_CONFIG_PATH` | `KUBECONFIG` or `~/.kube/config` | alternate kubeconfig; several files separated by `:` |
| `K8S_CONTEXT`     | current context          | default context                                      |
| `DOCKER_BIN`      | `docker`                 | Docker CLI binary                                    |
| `AWS_PROFILE`     | `default` profile        | AWS profile to use                                   |
| `AWS_REGION`      | profile region           | default AWS region                                   |
| `GITHUB_TOKEN`    | —                        | GitHub PAT (read-only)                               |
| `GITHUB_REPOS`    | —                        | repos to query Actions for (`owner/repo,owner/repo`) |
| `JIRA_BASE_URL`   | —                        | your Jira Cloud or Server URL                        |
| `JIRA_EMAIL`      | —                        | email for Basic auth (Jira Cloud)                    |
| `JIRA_API_TOKEN`  | —                        | API token or PAT; used as Bearer when there is no email |
| `JIRA_API_VERSION` | `3`                     | `2` for Jira Server/Data Center                      |
| `JIRA_PROJECTS`   | —                        | `ABC,DEF` filter                                     |
| `JIRA_JQL_FILTER` | —                        | extra JQL clause                                     |
| `XJ_DB_PATH`      | `data/xj.sqlite`         | configuration SQLite file                            |
| integration accounts | — | multiple GitHub/Jira/K8s accounts stored in SQLite; `.env` values remain the fallback |
| `HOST`            | `127.0.0.1`              | backend interface                                    |
| `TERMINAL_ENABLED` | depends on `HOST`       | web shell (enabled automatically on loopback)        |
| `TERMINAL_MAX_SESSIONS` | `2`                | simultaneous terminal sessions                       |
| `TERMINAL_IDLE_MINUTES` | `0` (no limit)     | close after inactivity                               |
| `TERMINAL_ALLOWED_ORIGINS` | —               | extra origins allowed for the WebSocket              |

## Local configuration (SQLite)

App configuration is stored in `data/xj.sqlite` (git-ignored) with
`node:sqlite`, without native dependencies. It can be changed with `XJ_DB_PATH`.

Tables:

- `app_settings`: key/value pairs for general configuration.
- `db_connections`: SQL connections with `name`, `driver`
  (`postgres`/`mysql`/`sqlite`), host, port, database, user, password, SSL, and
  file path for SQLite.
- `scratchpad_folders`: nested folders for notes.
- `scratchpad_notes`: notes with title, Markdown content, folder, and autosave.
- `http_folders`: nested folders to organize requests.
- `http_requests`: saved HTTP requests (method, URL, JSON headers, body, and
  folder).
- `http_environments`: named HTTP environments with `{{variable}}` key/value pairs.
- `integration_accounts`: GitHub, Jira, and Kubernetes accounts, with their config
  stored as JSON. Credentials are plain text because this is a single-user local
  tool; they are shown in Settings and never sent anywhere else.
- `redis_connections`: Redis connection configs (host, port, DB index, ACL username, password, TLS).
- `service_catalog`: personal catalog of services/repos, URLs, local paths, tags, frequent commands, and runbook notes.

Endpoints:

```
GET    /api/settings
GET    /api/settings/connections
POST   /api/settings/connections
PATCH  /api/settings/connections/:id
DELETE /api/settings/connections/:id
GET/POST            /api/scratchpad/folders
PUT/DELETE          /api/scratchpad/folders/:id
GET/POST            /api/scratchpad/notes
GET/PUT/DELETE      /api/scratchpad/notes/:id
GET/POST            /api/http/folders
PUT/DELETE          /api/http/folders/:id
POST                /api/http/folders/:id/duplicate
GET/POST            /api/http/requests
GET/PUT/DELETE      /api/http/requests/:id
POST                /api/http/requests/:id/duplicate
POST                /api/http/send
```

Passwords are stored in plain text inside the file, which is created with `600`
permissions; they are not returned by the API (only `hasPassword`). Do not commit
the file to the repository.

`node:sqlite` still emits an `ExperimentalWarning` on startup in Node 24. It is
only a warning; the driver is official and does not require compiling native
dependencies.

## Multiple clusters

The dashboard works with **contexts**: each context points to a cluster and a
user. All contexts in the kubeconfig appear in the Kubernetes page selector, and
you can switch between them without restarting.

```bash
# A single file with several contexts
K8S_CONFIG_PATH=~/.kube/config npm run dev

# Several files, like kubectl
K8S_CONFIG_PATH=~/.kube/config:~/.kube/work.yaml npm run dev

# Standard alternative, also multi-file
KUBECONFIG=~/.kube/config:~/.kube/work.yaml npm run dev
```

Files are merged the same way as with `kubectl`: the first one defines the
current context and the following ones add clusters, users, and contexts. If
names are repeated, the first one wins. `K8S_CONTEXT` chooses the initial
context.

Each request carries the selected context, so there is no global state: two tabs
can look at different clusters at the same time.

## Kubernetes

The integration uses `@kubernetes/client-node`: you do not need `kubectl`
installed. Cluster browsing is read-only; it also exposes local tunnels and log
recording:

- `GET /api/k8s/status` — contexts, cluster, version, and connection status.
- `GET /api/k8s/namespaces?context=`
- `GET /api/k8s/pods?context=&namespace=`
- `GET /api/k8s/deployments?context=&namespace=`
- `GET /api/k8s/events?context=&namespace=`
- `GET /api/k8s/pods/:namespace/:name/logs?context=&container=&tailLines=`
- `GET/POST /api/k8s/tunnels`, `DELETE /api/k8s/tunnels/:id`
- `GET/POST /api/k8s/recordings`, `DELETE /api/k8s/recordings/:id`

In the UI: account, context, and namespace selectors, search,
pods/deployments/events tabs, and a logs drawer with a container selector,
refresh, copy, and **Record to file**. Data refreshes every 15 seconds. Each
configured Kubernetes account can point to a different kubeconfig and optional
default context.

**Tunnels** forward a local port to a pod, service, or deployment. They bind to
`127.0.0.1`; local port `0` picks a free port. The Tunnels tab lists active
forwards and lets you stop them.

**Log recordings** stream a pod/container's logs to a local file. The default
path is `data/logs/k8s/<context>/<namespace>/<pod>_<container>_<timestamp>.log`
(git-ignored); a custom path can be given. Files include timestamps and can be
stopped from the logs drawer or the recordings table.

If the cluster is unreachable, the page shows the kubeconfig or connection error
instead of failing silently.

## Docker

`/docker` uses the Docker CLI, so there is no extra SDK or daemon library. It
shows every container (running or stopped) with:

- State, health, image, command, ports, uptime, and Compose project/service.
- Live CPU, memory, network, block I/O, and PID stats.
- Actions: start, stop, restart, delete, a logs drawer with tail selection, and a
  **Shell** button that opens an interactive bash session inside a running
  container using xterm over the terminal WebSocket.
- Multi-select: check several containers, images, or volumes (or select all
  visible) and delete them together. There are also bulk prunes for stopped
  containers, unused images, and unused volumes.
- An images tab with repository, tag, ID, size, usage count, and delete.
- A volumes tab with name, driver, scope, mountpoint, usage count, labels, and
  delete.
- A details tab with environment variables, labels, mounts, networks, ports, and
  Compose metadata. Nothing is masked.

Compose projects are detected from container labels plus `docker compose ls`:

- Project and service state, container counts, working directory, and config files.
- Actions for the whole project (`up`, `restart`, `stop`, `down`) and per service
  (`start`, `restart`, `stop`).

Endpoints:

```
GET  /api/docker/status
GET  /api/docker/overview
GET  /api/docker/containers/:id/logs?tail=200
POST   /api/docker/containers/:id/action     { "action": "start|stop|restart" }
DELETE /api/docker/containers/:id?force=true
DELETE /api/docker/images/:id?force=true
DELETE /api/docker/volumes/:name?force=true
POST   /api/docker/bulk                     { "action": "pruneContainers|pruneImages|pruneVolumes" }
POST   /api/docker/compose/:project/action  { "action": "up|start|stop|restart|down", "service": "api" }
```

Containers, images, and volumes can be deleted from the UI with confirmation;
`force` removes running containers or resources still used by containers. The backend runs
fixed CLI arguments with timeouts; container IDs, image IDs, project names,
services, and actions are validated. Set `DOCKER_BIN` if `docker` is not
on `PATH`. No authentication is included: keep `HOST=127.0.0.1` or expose it
only through a trusted network.

## AWS

Also **read-only**, using the official SDK. It uses the same credentials as the
AWS CLI (`~/.aws/config`, `~/.aws/credentials`, an active SSO session, or `AWS_*`
variables). There is no need to export keys in the repo.

- `GET /api/aws/status?profile=&region=` — identity (account/ARN), profiles, and regions.
- `GET /api/aws/resources?profile=&region=` — EC2, S3, Lambda, and alarms.

In the UI: profile and region selectors, summary cards, EC2, S3, Lambda, and
CloudWatch alarms in `ALARM` state tabs, search, and refresh every 30 seconds.

Minimum IAM permissions currently used:

```json
{
  "Effect": "Allow",
  "Action": [
    "sts:GetCallerIdentity",
    "ec2:DescribeInstances",
    "s3:ListAllMyBuckets",
    "lambda:ListFunctions",
    "cloudwatch:DescribeAlarms"
  ],
  "Resource": "*"
}
```

If you use SSO, renew the session with `aws sso login --profile <profile>`. The
page detects an expired token and shows that command.

To point the SDK at an alternate endpoint (LocalStack, tests):

```bash
AWS_ENDPOINT_URL=http://localhost:4566 npm run dev
```

## GitHub

It does not use the `gh` CLI: it talks to the REST and GraphQL APIs using a
read-only token in `GITHUB_TOKEN` (or `GH_TOKEN`). The token stays in the backend
and never reaches the browser.

- `GET /api/github/status` — user, scopes, configured repos, and rate limit.
- `GET /api/github/overview` — open PRs and Actions runs.

The page has an account selector when multiple GitHub accounts are configured.
PRs it shows:

- Where you were asked to review (`review-requested:@me`).
- Opened by you (`author:@me`).
- With check status, review, draft, and source (`review` / `mine`).

Actions:

- `GITHUB_REPOS` is required for Actions: list the repos you care about with
  `GITHUB_REPOS=owner/repo,...` and it queries exactly those, with no hidden cap.
- PRs keep working without `GITHUB_REPOS`; the list only controls Actions.
- Filters for all / failing / in progress, by repo, and search.

Fine-grained token permissions: Metadata, Contents, Issues, Pull requests,
Actions, and Checks (read). For GitHub Enterprise, `GITHUB_API_URL` and
`GITHUB_GRAPHQL_URL` let you point at another API.

Data refreshes every 60 s. To avoid wasting quota, the overview uses a single
GraphQL query for PRs and queries Actions only for the repos in `GITHUB_REPOS`.

## Terminal

`/terminal` is a real embedded shell: `xterm.js` in the browser, `node-pty` in
the backend, and a WebSocket at `/api/terminal`.

- Runs as **your user** and starts at the project root.
- Takes up the available window height.
- The session is **persistent**: it survives changing sections or reloading the
  page, and reattaches with its history when you come back. The identifier lives
  in `sessionStorage`.
- It does not close on inactivity by default (`TERMINAL_IDLE_MINUTES=0`). If you
  set a value, it closes after that many minutes without input.
- Maximum `TERMINAL_MAX_SESSIONS` persistent sessions; if exceeded, the
  disconnected session used longest ago is released.
- `Ctrl+L` clears the terminal (local and server buffer).
- The terminal theme follows the app's light/dark mode.
- `GET /api/terminal/status` reports whether it is enabled, the shell, and how
  many active sessions there are.
- Docker shells use the same WebSocket with `container` and `shell` query
  parameters (`/api/terminal?session=...&container=<name>&shell=bash`); the
  container name is validated and only `bash`/`sh` are accepted.

Security:

- The backend now listens on `127.0.0.1` by default (`HOST`).
- The terminal is enabled automatically only if `HOST` is loopback. If you use
  `HOST=0.0.0.0`, it stays disabled unless `TERMINAL_ENABLED=true` is explicit.
- The WebSocket validates `Origin` against localhost (or
  `TERMINAL_ALLOWED_ORIGINS`).
- Do not expose it through a reverse proxy or on the LAN: it is equivalent to
  giving a shell as your user.

`node-pty` is a native dependency; the rest of the project was not.

## Command palette

`Ctrl+Shift+P` (or `Cmd+Shift+P`) and `Ctrl+K` (or `Cmd+K` outside the terminal) open a global command palette to navigate, switch themes, and jump directly to saved items:

- Search across sections, Service Catalog entries, Scratchpad notes, saved HTTP requests, saved SQL queries, SQL connections, and Redis connections.
- `↑`/`↓` to move, `Enter` to run, `Esc` to close.
- `Ctrl+`` (or `Cmd+``) goes straight to the Terminal.

## SQL

`/sql` has a **connection selector** above the editor:

- **Local configuration**: the app's `data/xj.sqlite`.
- Connections saved in Settings: PostgreSQL, MySQL, or SQLite.

Selecting a connection reads its schema and lists the tables. All queries are
**read-only**:

- Only `SELECT`, `WITH`, `EXPLAIN`, `SHOW`, and `DESCRIBE`; one statement at a
  time.
- PostgreSQL and MySQL run inside a `READ ONLY` transaction.
- SQLite opens with `readOnly: true` and `PRAGMA query_only = ON`.
- Configurable row limit (up to 1000) and a 15 s timeout.
- In the configuration SQLite, sensitive columns are returned as `[hidden]`.

Endpoints:

```
GET  /api/sql/config
POST /api/sql/config/query
GET  /api/sql/connections/:id/schema
POST /api/sql/connections/:id/query   { "sql": "...", "limit": 200 }
GET/POST            /api/sql/folders
PUT/DELETE          /api/sql/folders/:id
POST                /api/sql/folders/:id/duplicate
GET/POST            /api/sql/queries
GET/PUT/DELETE      /api/sql/queries/:id
POST                /api/sql/queries/:id/duplicate
```

Connections are managed in Settings. Postgres is verified against a real server;
MySQL is implemented but has not been tested against a real server yet.

## HTTP

`/http` is a simple Postman-style HTTP client:

- Method, URL, headers, and body.
- **Import cURL** from a pasted command, with support for `-X`, `-H`, `-d`,
  `--json`, `-u`, `-b`, `--url`, `-I`, `-G`, and line continuations.
- **Copy cURL** to export the current request.
- Body editor with JSON highlighting and a **Format JSON** button.
- Sending happens from the backend (avoiding CORS) with a 30 s timeout and
  responses up to 2 MB.
- Response with status, time, size, headers, and body; it tries to format JSON.
- Save, edit, and delete requests in SQLite to reuse them.
- The current draft and the last response survive changing sections or reloading
  (`sessionStorage`).
- Nested folders: create, rename, delete (with their contents), duplicate, and
  assign each request to a folder.
- Duplicate a request or a whole folder with all its contents.
- Side tree with folders and requests; the "+ Request" button uses the selected
  folder.
- Only `http`/`https` URLs are allowed; the cloud metadata host is blocked.

Save and send endpoints:

```
GET/POST            /api/http/requests
GET/PUT/DELETE      /api/http/requests/:id
POST                /api/http/send
```

## Scratchpad

`/scratchpad` is a list of notes stored in SQLite:

- Create, open, and delete notes from the side list.
- Nested folders: create, rename, delete (with their notes), and assign each note
  to a folder.
- Collapsible notes panel.
- Editable title and free-form content.
- Per-note language selector: Markdown, text, JavaScript, TypeScript, Python,
  SQL, JSON, HTML, CSS, YAML, or Bash, with CodeMirror highlighting.
- Autosave with a 700 ms debounce; it also saves on blur or when switching notes.
- "Saving… / Saved HH:MM" indicator.
- Word and character counters.
- 1 MB limit per note.
- `GET/POST /api/scratchpad/notes` and
  `GET/PUT/DELETE /api/scratchpad/notes/:id` endpoints.

The previous `scratchpad` table is migrated automatically to `scratchpad_notes`.

## Jira

`/jira` shows your open **assigned** and **reported** issues. Use the account
selector to switch between Jira instances:

- Jira account, site, and connection status.
- Counters for assigned, reported, high priority, and overdue.
- Tables with key, summary, type, status, priority, project, assignee, and a
  direct link to Jira.
- Project filter and search.
- Refresh every 60 s.
- Click a status badge to move the issue through the transitions allowed by its
  Jira workflow. Required fields (for example resolution) are requested inline.
- Click **Open** to see the description and comments, and edit the assignee,
  sprint, and estimate. Story points are detected automatically; Jira time
  tracking is used as a fallback. Field IDs can be overridden with
  `JIRA_ESTIMATE_FIELD` and `JIRA_SPRINT_FIELD`.

Configuration:

```env
JIRA_BASE_URL=https://yourcompany.atlassian.net
JIRA_EMAIL=you@yourcompany.com
JIRA_API_TOKEN=...
```

With `JIRA_EMAIL` it uses Basic auth (Jira Cloud). Without an email it uses
`Authorization: Bearer` (Jira Server/Data Center, with `JIRA_API_VERSION=2`).
`JIRA_PROJECTS` and `JIRA_JQL_FILTER` narrow down the searches.

Endpoints:

```
GET   /api/jira/issues/:key
PATCH /api/jira/issues/:key              { "estimate": 5, "sprintId": "12", "assigneeId": "..." }
GET   /api/jira/issues/:key/transitions
POST  /api/jira/issues/:key/transitions  { "transitionId": "31", "fields": { ... } }
```

The overview queries open issues with `assignee = currentUser()` and
`reporter = currentUser()`, excluding Done ones.

## Settings

`/settings` brings the preferences together:

- **Appearance**: system, light, or dark theme. It is saved in `localStorage`
  (`xj-theme`) and applied before the first render with an inline script.
- **SQL connections**: create, edit, and delete connections saved in SQLite.
  The password is not returned; when editing, leaving it empty keeps the current
  one.
- **Integration accounts**: add, edit, and delete multiple GitHub, Jira, and
  Kubernetes accounts. The `.env` values are used when "Environment (.env)" is
  selected. Credentials are stored as plain text in the local SQLite file.
- **Storage**: shows the SQLite file path and how many connections it contains.

Endpoints:

```
GET/POST            /api/settings/accounts
GET/PATCH/DELETE    /api/settings/accounts/:id
```

Dark mode uses neutral grays; it has no blue tones.

## Redis

`/redis` is a Redis browser, value inspector, and command console:

- Manage connections in Settings (host, port, DB index, optional ACL username/password, TLS, and optional **Read-only** lock).
- Server summary cards (`DBSIZE`, memory, version/uptime, connected clients, latency).
- Non-blocking `SCAN` key browser with `MATCH` pattern and pagination.
- Value inspector for `string` (with JSON formatting), `hash`, `list`, `set`, `zset`, and `stream`.
- Command console (`SET`, `GET`, `DEL`, `HSET`, `EXPIRE`, etc.) with quoted argument parsing, `↑`/`↓` history, destructive command confirmation (`FLUSHDB`, `FLUSHALL`, `CONFIG`, `ACL`), and auto-refresh on mutations.

## Service Catalog

`/services` stores your repositories and services in SQLite:

- Links for Prod, Staging, Repo, Docs/Swagger, Logs/Sentry, Metrics/Grafana, and Alerts.
- Local path with 1-click **Open in VS Code** (`vscode://file/...`) and path copy.
- Frequent commands with 1-click copy, tags filter, search, and runbook notes.

## Next steps

- **Kubernetes**: write actions (restart, scale), CPU/memory metrics, and more
  filters.
- **AWS**: ECS, RDS, ECR, costs, and composite alarms.
- **GitHub**: notifications, assigned issues, job details per run, and write
  actions (comment/approve).
- **Jira**: create issues, add comments, and a board/sprint view.
- **Docker**: image/volume/network browsers, follow logs, exec, and Compose build/pull.
- **SQL**: query history, CSV/JSON export, and optional write mode.
- **HTTP**: request history and cookies.
