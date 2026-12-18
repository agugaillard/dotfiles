<p>
  <img src="web/public/logo-icon.svg" alt="App logo" width="56" height="56" />
</p>

# xj dashboard

Personal dashboard: a single place for the things I check every day
(Docker, Kubernetes, SQL queries, host status, etc.).

## Stack

- **Server**: Express + TypeScript (`tsx` in development)
- **Web**: Vite + React + TypeScript + React Router
- **Terminal**: `@xterm/xterm` + `node-pty` over WebSocket.
- Minimalist Notion-style interface with Inter and JetBrains Mono, light and dark themes, and a
  dark mode built on neutral grays. The sidebar is collapsible (icons only) with
  `Ctrl+B` (or `Cmd+B`), and the preference is saved in the browser.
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
│       ├── pages/   # Home, Terminal, Docker, Git, Jira, Kubernetes, AWS, SQL, Redis, HTTP, Services, Tasks, Settings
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

## Configuration

Manage dashboard profiles in **Settings → Profiles**. The first profile,
**Invenco**, uses the existing SQLite database and browser preferences. New
profiles start with default settings and their own SQLite database. Switching
profiles reloads the dashboard and applies the selected profile's settings,
accounts, connections, and saved data across the dashboard. Every profile has an
`isWork` boolean, selected as **Personal** or **Trabajo**, shown in the picker
and included in profile export/import. The profile colour can be a preset, a
custom hex value, or **Black & white**, which follows the theme (black on light,
white on dark).

- **Application**: terminal mode, AWS defaults (us-east-1 by default), default
  Kubernetes kubeconfig/context, and the OpenCode server port and model.
  The port field shows the `opencode service set port <port>` command needed to
  pin the OpenCode service; the model selector is filled from `opencode models`.
- **Git**: Basic/Guided/AI review prompts and GitHub accounts.
- **Integrations**: Jira accounts plus Kubernetes kubeconfigs. GitHub accounts
  live under Git.
- **SQL/Redis**: connection settings.

Terminal mode applies to new WebSocket connections. AWS, Kubernetes, GitHub,
and Jira settings are read per request.

The only bootstrap value is the SQLite location: `XJ_DB_PATH` can be set in the
shell to use another file (default `data/xj.sqlite`). It must be known before
the database can be opened, so it is not editable from Settings.

## Local configuration (SQLite)

Everything, including every profile, lives in one SQLite file: `data/xj.sqlite`
(git-ignored) with `node:sqlite`. Each row carries `profile_id`, so profiles
share the file and separate their data; the profile list itself is global.
When `XJ_DB_PATH` is set it supplies that file. It can also be placed in a
git-ignored `.env` at the repo root; when running a worktree, point it at the
main checkout's database to keep profiles and integration accounts. Files under
`data/xj.sqlite.profiles/` from the previous layout are imported on start and
renamed to `*.imported`.

Tables:

- `app_settings`: key/value pairs for general configuration.
- `settings_profiles`: the profile list, stored in the Invenco database.
- `db_connections`: SQL connections with `name`, `driver`
  (`postgres`/`mysql`/`sqlite`), host, port, database, user, password, SSL, and
  file path for SQLite.
- `scratchpad_folders`: nested folders for notes.
- `scratchpad_notes`: notes with title, Markdown content, folder, and autosave.
- `http_folders`: nested folders to organize requests.
- `http_requests`: saved HTTP requests (method, URL, JSON headers, body, and
  folder).
- `http_environments`: named HTTP environments with `{{variable}}` key/value pairs.
- `integration_accounts`: GitHub/Jira accounts and Kubernetes kubeconfigs, with their
  config stored as JSON. Credentials are plain text because this is a single-user local
  tool; they are shown in Settings and never sent anywhere else.
- `redis_connections`: Redis connection configs (host, port, DB index, ACL username, password, TLS).
- `service_catalog`: personal catalog of services/repos, URLs, local paths, tags, frequent commands, and runbook notes.
- `automations`: global scheduled prompts, commands, and HTTP requests.
- `automation_runs`: global run history with trigger, status, output/error,
  timings, and duration.
- `notifications`: notification center items. `scope = 'global'` rows have
  `profile_id NULL` and are visible in every profile; `scope = 'profile'` rows
  belong to one profile.
- `notification_states`: per-profile read and dismissed flags, keyed by
  `(profile_id, notification_id)`. Global notifications keep independent state
  in each profile.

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

Use **Settings → Integrations** to add one Kubernetes kubeconfig per file or
cluster. Each entry stores its own `kubeconfig path` and optional default
context, and the Kubernetes page has a kubeconfig selector.

You can also set a default kubeconfig in **Settings → Application** if you do
not want to create an account. Kubeconfig files merge like `kubectl`: the first
one defines the current context and the following ones add clusters, users, and
contexts. If names are repeated, the first one wins.

Each request carries the selected account and context, so there is no global
state: two tabs can look at different clusters at the same time.

## Home

`/` is a proof-of-concept "path to zero". It lists the open issues assigned to
the profile, grouped by ticket. For each ticket the server gathers the Jira
issue, the Orca workspaces/worktrees that match its key (`orca worktree list
--json`), the GitHub PRs linked from those workspaces or from dashboard tasks,
and the related dashboard tasks. It then runs the configurable **Home analysis
prompt** (Settings → Application) with `opencode run` and expects JSON with
`state`, `todos` and `reason`. Open PRs may not have a Jira link; they are still
used as evidence when they come from the ticket's workspaces or tasks, and open
PRs with no Jira association are listed in the same Home list, analyzed with the
same prompt and a to-do to link them to the right ticket. PRs that reference a
different Jira ticket are ignored when deciding this ticket's state.

States: `in_progress`, `implementation_done`, `pr_draft`, `pr_ready` (ready and
waiting for review) and `merged` (ready to deploy). Home is a master-detail view:
a compact list of tickets and unlinked PRs on the left, and the selected item's
state and remaining to-dos on the right. The right column also shows a month
calendar; Jira due dates are outlined, and an **Upcoming events** list shows the
next due dates. The heuristic next step is used as a
fallback when the analysis fails. Clicking the ticket key in the detail panel opens the same right-side
Jira panel as the Jira page instead of leaving Home; status changes from that
panel re-run the analysis for that ticket. The prompt also returns `jiraUpdate`
when the ticket status does not match the evidence, and Home shows it as the
first checklist item. Items are constrained to a small catalog: **Hacer deploy en
&lt;env&gt;**, **Responder comentarios de &lt;usuario&gt; y Greptile**,
**Implementar/Validar/Testear &lt;feature/fix&gt;**, **Investigar &lt;error&gt;**,
**Pedir review y mergear el PR**, and **Crear/Cambiar estado ticket**.
Results are persisted per evidence fingerprint (Jira ticket, Orca workspaces,
PRs, prompt and model), so the same inputs always reuse the same stored analysis
and it is recomputed only when the evidence changes. The page keeps the last
snapshot in localStorage and does not auto-refresh; **Actualizar** refreshes the
evidence. Orca is optional, so the prompt still works from Jira and GitHub data
when the CLI is unavailable.

## Orca

`/orca` is the Orca section, under **Delivery**. It lists the agents Orca knows
about on this machine and every paired Orca runtime. The server runs
`orca host list --json`, `orca environment list --json`, and then
`orca agent list --json` for each environment through `GET /api/agents`. Each
agent carries its type, state, workspace/repository, host name, environment,
last assistant message, session ID, and last activity. The page is a split chat
view: chats are grouped by project and workspace on the left, one collapsible
section per project/workspace pair, and the whole chat list can be hidden; the
selected conversation is shown inline on the right. It supports text search,
refreshes the list every 15 seconds, and polls the open conversation every 4
seconds. Each chat row uses a dot in the profile accent
colour, with lighter/greyer variants for older chats. Harnesses (Claude, Codex,
Copilot, OpenCode, Antigravity, Hermes) render as their icon, with the name only
in the tooltip. `/agents` redirects to `/orca`.

Agent sessions and side chats also open as **floating chats** from the right
**Agents & chats** sidebar, so you can keep navigating the dashboard. A floating
window is draggable by its header, resizable from the bottom-right handle, and
can be minimized to the bottom-right dock, restored, maximized, or closed. The
hover action on an agent row opens the full `/orca?id=...` view instead; the
chat header has a floating-window button that pops the selected session out and
returns to the previous page. Floating windows persist per profile in
`xj-floating-chats-v1`, while side-chat conversations stay in
`xj-opencode-chat-conversations`. Side chats are rendered with the same panel
used before (`web/src/SideChatsPanel.tsx`), now hosted by
`web/src/FloatingChats.tsx`.

Settings → **Orca** controls which hosts and projects appear:

- One `host:path` pattern per line, for example
  `local:~/Dev/Invenco/Hub/*` or `Linux:/home/me/work/*`.
- `*` and `?` are wildcards; `~` matches the home folder on the row's path.
- The host matches the displayed host name, its id, or the environment id.
  Excluded hosts are not queried, so an offline paired runtime does not add a
  banner error when the filters only ask for `local:*`.
- Empty means every host and project. The Orca page shows a link back to
  Settings when the filters hide everything.
- **Show tool calls** hides or shows the tool-call groups inside agent chats. It is off by default, so new profiles show only messages.

The **Workspaces** view manages projects and workspaces from the same page:

- **New project** creates a folder with `git init` and an initial commit, then
  registers it with `orca repo add`.
- **From location** imports an existing folder. Git checkouts are registered as
  Git projects and other folders as folder projects.
- **New workspace** asks for a name and starts from a branch or from the branch
  of an existing worktree (`orca worktree create --no-parent`).
- **Delete** removes a non-main workspace with `orca worktree rm --force`.
- **Launch new agent chat** chooses the agent and, when the agent supports it,
  the model. Models come from `GET /api/orca/agents/models` and the selected id
  is passed to `orca agent launch --model`.

`GET /api/orca/projects` combines `orca project setups --json` with
`orca worktree list --json` for this machine and each paired environment. A
worktree without a project setup (for example on an SSH target) becomes a
synthetic project so it still appears in the explorer. Each project and
workspace carries its `hostId`, `hostName`, and `environment`. `GET
/api/orca/refs` reads branches through `orca repo search-refs`. Writes go
through `POST /api/orca/projects`, `POST /api/orca/workspaces`, and
`POST /api/orca/workspaces/delete`; workspace operations pass
`--environment` when the row belongs to a paired runtime.

`GET /api/agents/:id/messages` runs `orca agent read --limit 100 --json`; the
UI shows the newest 100 entries and their tool calls unless the setting is off.
`POST /api/agents/:id/messages` sends through `orca agent send`. Both accept the
row's environment. Terminal agents cannot receive messages. The page does not
start or stop agents. When Orca or a paired runtime is unavailable the page
shows the CLI error for that host and keeps the rows from the others.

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
configured Kubernetes kubeconfig can point to a different file and optional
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
services, and actions are validated. The Docker CLI is read from `PATH` as
`docker`. No authentication is included: keep the service bound to
`127.0.0.1` or expose it only through a trusted network.

## AWS

Also **read-only**, using the official SDK. It uses the same credentials as the
AWS CLI (`~/.aws/config`, `~/.aws/credentials`, an active SSO session, or `AWS_*`
variables). There is no need to export keys in the repo. The default region is
**us-east-1** (Settings → Application); the page selector can override it per
request.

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

For LocalStack or tests, the AWS SDK still honors `AWS_ENDPOINT_URL` from the
process environment. Multiple profiles come from `~/.aws/config` and are
available in the AWS page profile selector.

## Git

It does not use the `gh` CLI: it talks to the REST and GraphQL APIs using a
read-only token from the selected GitHub account. The token stays in the backend
and never reaches the browser.

- `GET /api/github/status` — user, scopes, configured repos, and rate limit.
- `GET /api/github/overview` — open PRs and Actions runs.

Accounts belong to the active settings profile, so the page uses the profile's
GitHub account. It shows:

- Where you were asked to review (`review-requested:@me`).
- Opened by you (`author:@me`).
- With check status, review, draft, and source (`review` / `mine`).
- The Review column shows the review decision and who approved the PR.

Configure repositories per account in **Settings → Git**. The list
scopes both PRs and Actions. With an empty list, PRs are searched across the
account and Actions requires configured repositories.

Actions:

- Filters for all / failing / in progress, by repo, and search.

Fine-grained token permissions: Metadata, Contents, Issues, Pull requests,
Actions, and Checks (read). The integration uses the public GitHub API.

### PR review

Clicking a PR name opens a three-tab review view. The full review (metadata plus
every file patch) comes from GitHub; the server caches it for 60 seconds and the
page keeps a 5-minute in-memory copy. Returning to a review paints that copy
immediately and refreshes in the background, so **Loading pull request** only
blocks on the first load or after the caches expire. Pressing `Ctrl+`` (or `Cmd+``)
inside the review opens a bottom terminal attached to the tmux session `xj`; it
creates or reuses a window named after the PR branch or worktree and starts it in
the resolved service checkout. The active **Basic/Guided/AI** tab is remembered
per PR in localStorage, with the last used tab as fallback. The open review is
remembered in
`sessionStorage`, so leaving GitHub and coming back restores it; **Back to PRs**
clears it and returns to the list. Closed and merged PRs stay in
the list only while the database still has Basic, Guided or AI data for them;
they render dimmed and disabled, with an **×** at the end that deletes all saved
review data for that PR. The header shows the matching
**service catalog** entry for the PR repository (linked to its catalog page) when
one matches, or `Service: not in catalog` otherwise. Matching uses the service
`repoUrl`, then its `localPath`, then its name.

When the service has a `localPath`, OpenCode sessions know that checkout and may
read it (read-only) to answer questions with more context. The backend resolves
the PR content against the local `HEAD` and `git worktree` list, so it works when
the PR branch lives in another worktree; otherwise it can read the exact commit
with `git show <headSha>:<path>`. If there is no matching service or it has no
`localPath`, the review shows a warning and AI answers use only the PR diff.

**Analyze PR** in the review header starts or refreshes all three tabs at once
(Basic, Guided and AI). It is the only generate action; there are no per-tab
Regenerate buttons.

- **Basic**: a file explorer with the changed files next to unified diffs with
  line numbers; clicking a file jumps to its diff. Tests, generated files and
  Markdown files can be hidden with persistent toggles; Markdown is hidden by
  default. An **AI review** card generates a short
  Markdown bullet summary (bold labels and inline code) and hides noise
  (imports, formatting, dependency churn) at
  file, hunk, or line level, including import/formatting lines inside mixed
  hunks; **Show hidden** reveals it.
- **Guided**: a compact explanation for a staff engineer: what the PR does, the
  important changes with before/after diff blocks, and the impact. Each diff
  names its file in a short heading. It avoids basic explanations, review steps,
  commands, and verification instructions.
  Fenced diffs and code blocks are syntax-highlighted. It is saved per PR;
  **Analyze PR** continues the same OpenCode session. Comments and questions are
  stored per PR; **Ask AI to answer** uses an independent Comments session, not
  the Basic/Guided/AI analysis sessions, and receives the active tab notes.
- **AI**: a regression-only risk report with its own OpenCode session per PR. It
  ignores behavior that predates the PR and the PR's intended change, and ends
  with a 1–5 verdict; 4 or 5 means approved.

Regenerating Basic, Guided or AI includes the stored comments, questions and
answers, so the new analysis can address them. When the repository has a local
checkout, analysis sessions may also read it read-only (resolved branch or
worktree) for full context.

Guided and AI documents live in `github_review_documents`, comments in
`github_review_comments`, and one OpenCode session per PR and mode in
`github_review_sessions` (`basic`, `guide`, `ai`, and `comments`). Generation
runs in the background; the page polls
until the document is ready. The prompts (Settings → Git) get the PR metadata
and diff appended automatically. Markdown code blocks in Guided and AI are
rendered with `highlight.js`. If the PR head changed after Basic, Guided, or
AI content was generated, the tab shows a warning with the old and current short
SHAs and asks you to regenerate.

Data refreshes every 60 s. To avoid wasting quota, the overview uses a single
GraphQL query for PRs and queries Actions only for the account's repositories.
Each account's last status and overview are cached in `sessionStorage`;
returning to the page shows them immediately and revalidates in the background.
**Refresh** bypasses the cache.

## Terminal

`/terminal` is a real embedded shell: `xterm.js` in the browser, `node-pty` in
the backend, and a WebSocket at `/api/terminal`.

- Runs as **your user** and starts at the project root.
- The local shell always runs inside the **tmux** session `xj`: it attaches if
  the session exists and creates it otherwise (`tmux new-session -A -s xj`).
  Closing the browser detaches that client but keeps the session alive.
- Takes up the available window height.
- The session is **persistent**: it survives changing sections or reloading the
  page, and reattaches with its history when you come back. The identifier lives
  in `sessionStorage`.
- It does not close on inactivity.
- The maximum number of persistent sessions is 10; if exceeded, the disconnected
  session used longest ago is released.
- `Ctrl+L` clears the terminal (local and server buffer).
- The terminal theme follows the app's light/dark mode.
- `GET /api/terminal/status` reports whether it is enabled, the shell, and how
  many active sessions there are.
- Docker shells use the same WebSocket with `container` and `shell` query
  parameters (`/api/terminal?session=...&container=<name>&shell=bash`); the
  container name is validated and only `bash`/`sh` are accepted.

Security:

- The backend listens on `127.0.0.1` by default; host and port are in
  **Settings → Application**.
- Terminal mode is **Auto** by default: enabled only on a loopback host. Set it
  to Enabled explicitly if you bind to another interface.
- The WebSocket validates `Origin` against localhost (or the extra allowed
  origins configured in Settings).
- Do not expose it through a reverse proxy or on the LAN: it is equivalent to
  giving a shell as your user.

`node-pty` is a native dependency; the rest of the project was not.

## Command palette

`Ctrl+K` (or `Cmd+K` outside the terminal) opens a global command palette to navigate, switch themes, and jump directly to saved items:

- Search across sections, Orca agents, Service Catalog entries, saved HTTP requests, saved SQL queries, SQL connections, and Redis connections.
- `↑`/`↓` to move, `Enter` to run, `Esc` to close.
- `Ctrl+B` (or `Cmd+B`) collapses or expands the sidebar.

## OpenCode chat

A right **OpenCode** sidebar (toggle tab on the right edge) opens a chat panel
on every page. Messages go through `POST /api/opencode/chat`, which runs
`opencode run` with the default model and reuses the selected OpenCode session.
The sidebar keeps multiple conversations created from the panel, stored in
`localStorage` per profile; only those local conversations are listed. Each one
keeps its own OpenCode session id and messages. The conversation bar switches
between them, **+** creates a new one, **×** deletes the active one (and its
OpenCode session through `DELETE /api/opencode/sessions/:id`), and the maximize
button opens the chat in a large centered panel. The old single conversation is
migrated automatically.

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
- The **AI** button next to **Format** opens a prompt box that generates a
  read-only query from the current connection schema using the configured
  OpenCode model and inserts it into the editor.

Endpoints:

```
GET  /api/sql/config
POST /api/sql/config/query
POST /api/sql/generate                { "connection": "config" | <id>, "prompt": "..." }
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

## Tasks

`/tasks` is a task dashboard index with no page title. The **+** button opens a
modal that requires a **title** and a **service** from the catalog; clicking a
task opens its dashboard and **Eliminar** removes it. Each list row shows its
associated PRs with their GitHub state (clicking one opens the review). Every
task belongs to a
service (`tasks.service_id`); the dashboard shows it as the first chip below the
title. **Editar tarea** opens a modal for the title, service, Jira tickets and
pull requests. ``Ctrl+` `` opens an embedded tmux terminal in the
service checkout, or in the git worktree that matches one of the task's PRs when
`GET /api/tasks/:id/terminal` can resolve it, falling back to the service local
path. Tickets and PRs show as chips right below the title (with the service
catalog, Jira and git icons instead of text labels), each with its current state: Jira tickets load their
workflow status (green for done, amber for in progress), and PRs load their
GitHub state (`Open`, `Merged`, `Closed`, `Draft`, `Approved`,
`Changes requested`, `Review required`, or failing checks) through
`GET /api/github/pulls/:owner/:repo/:number/status`. Clicking a Jira ticket
opens the same right-side issue panel as the Jira page, including workflow
status changes; the badge updates in place. Clicking a PR stores it
as the active GitHub review target and navigates to the Git section, opening
the review view. PRs accept a full URL or
`owner/repo#123`. They live in the `jira_tickets` and `prs` JSON columns. The open task is remembered in
`sessionStorage`, so
leaving and returning to Tasks restores it; the **Tasks / <task>** breadcrumb
goes back to the list and clears it. The card grid is a **dashboard**: a task can have several dashboards
(tabs above the grid). The first one is called **Dashboard**; **+**
creates an empty one, **Duplicar** copies the current one into a
new tab with fresh card ids, and **×** deletes the current dashboard (the last
one cannot be removed). A dashboard can contain typed blocks:

- `sql`: executable query against the local config SQLite or a saved connection,
  plus the returned result table. **Run** sits in the card header and the query
  is syntax-highlighted.
- `aws`: resource table.
- `http`: executable request with **Run** in the card header; methods are
  selectable, the request body is highlighted and can be formatted as JSON, and
  the card shows final URL, status, timing, size and highlighted response body.
- `snippet`: executable shell command with **Run** in the card header,
  syntax-highlighted code and captured output.
- `markdown`: Markdown document with links and inline formatting. Markdown blocks
  render without card chrome, but still support drag, resize and delete.

Use **+ Card** to add a block. Each block header has edit, duplicate and delete
actions; the editor exposes the title plus the fields for its type (SQL query,
HTTP method/URL/body, snippet language/command, Markdown content, or AWS
columns/rows). Duplicating places the copy in the next free cell.

The database seeds two example tasks: **Ejemplo: investigar checkout v2**
(`tasks_example_version`) with a real query against the local SQLite config
(`app_settings`) and a real `https://httpbin.org/get` request, and
**Ejemplo: revisar latencia de pagos** (`tasks_example_2_seeded`) with the
`tasks` schema query, a delayed HTTP request, a date snippet and a Markdown
guide. Tasks store `blocks` and `dashboards` as
JSON in the `tasks` table, isolated by profile. Blocks live on a **12-column grid
with fixed 44 px rows**. Each block stores `col`, `row`, `width` and `rowsSpan`.
Drag the block header to any cell; a ghost placeholder shows the target and
overlaps are avoided by moving to the nearest free cell. Resize from the
bottom-right handle in whole cells. Layout is saved automatically.

- `GET/POST /api/tasks`
- `PATCH/DELETE /api/tasks/:id`
- `GET /api/tasks/:id/terminal`

## Automations

`/automations` schedules prompts, shell commands, and HTTP requests. Automations
are global: every profile sees and edits the same rows. Each row is stored in
SQLite (`automations`) with a name, optional description, action kind, target,
schedule, enabled flag, last run, and last status. Runs are recorded in
`automation_runs` with trigger (`manual` or `schedule`), status,
output/error, timestamps, and duration. The scheduler runs each automation once,
in the default profile context, instead of once per profile.

Schedules support daily, weekdays, weekly, monthly, or a custom five-field cron
expression. Cron supports `*`, lists, ranges, steps, month names (`JAN`–`DEC`),
weekday names (`SUN`–`SAT`), and aliases such as `@daily`, `@hourly`, and
`@weekly`. The server checks every 30 seconds in the host's local time and
claims each scheduled minute once, so a restart does not duplicate a run.

- **Prompt** runs through OpenCode with the profile's default model.
- **Command** runs through the server shell with a 20-second timeout.
- **HTTP request** sends a `GET` and treats non-2xx/3xx responses as failures.

The UI can trigger a run immediately and edits are persisted through the API.
There are no seeded automations: the list starts empty.

The editor can also generate a cron from a natural-language description. The UI
sends it to `POST /api/automations/cron`, which runs OpenCode once with a
strict JSON contract and deletes that internal OpenCode session afterwards so it
does not appear in the assistant history.

- `GET/POST /api/automations`
- `PATCH/DELETE /api/automations/:id`
- `POST /api/automations/:id/run`
- `GET /api/automations/:id/runs`
- `POST /api/automations/cron`

Commands run on the server with the same local trust as the terminal page. Do
not store untrusted user input in a command automation.

## Jira

`/jira` shows your open **assigned** and **reported** issues. Accounts belong to
the active settings profile, so the page uses the profile's Jira account:

- Jira account, site, and connection status.
- Tables with key, summary, type, status, priority, project, assignee, and a
  direct link to Jira.
- Project filter and search.
- Refresh every 60 s. The last status and overview are cached per account in
  `sessionStorage`; returning to the page shows them immediately and revalidates
  in the background. **Refresh** bypasses the cache.
- Click a status badge to move the issue through the transitions allowed by its
  Jira workflow. Required fields (for example resolution) are requested inline.
- Click **Open** to see the description and comments, and edit the assignee,
  sprint, and estimate. Story points and sprint fields are detected
  automatically; Jira time tracking is used as an estimate fallback.

Configuration is per account in **Settings → Integrations**: base URL,
email, API token, and API version.
With an email it uses Basic auth (Jira Cloud). Without an email it uses
`Authorization: Bearer` (Jira Server/Data Center, with API version `2`).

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

- **Profiles**: create a profile and switch the active dashboard profile. Each
  profile can use a preset accent, a custom colour, or **Black & white**, which
  renders as black in light mode and white in dark mode.
- **Appearance**: light or dark theme, and the interface language
  (English or Spanish). The browser remembers both for each profile and applies
  the theme before the first render. Profiles that used the old System option
  start from the operating system appearance.
- **SQL connections**: create, edit, and delete connections saved in SQLite.
  The password is not returned; when editing, leaving it empty keeps the current
  one.
- **Application**: terminal mode, AWS defaults (us-east-1 by default), default
  Kubernetes kubeconfig/context, and the OpenCode server port and model.
  The port field shows the `opencode service set port <port>` command needed to
  pin the OpenCode service; the model selector is filled from `opencode models`.
- **Experimental**: feature flags for unfinished features. **Enable Tasks** and
  **Enable Table** control the Tasks and Table sections; when disabled, they
  disappear from the sidebar, the command palette, and their routes.
- **Git**: Basic/Guided/AI review prompts and GitHub accounts.
- **Integrations**: add, edit, and delete Jira accounts and Kubernetes
  kubeconfigs. GitHub accounts live under Git. Credentials are stored as plain
  text in the local SQLite file.
- **Storage**: shows the SQLite file path and how many connections it contains.

Endpoints:

```
GET/POST            /api/settings/profiles
GET/PATCH           /api/settings/app
GET/POST            /api/settings/accounts
GET/PATCH/DELETE    /api/settings/accounts/:id
```

API clients can send the profile ID in `X-XJ-Profile`. Requests without that
header use Invenco. Terminal WebSocket clients pass the ID as `profile` in the
URL.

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
- **Dashboard** opens the same dashboard board used by Tasks: multiple tabs,
  create/duplicate dashboards, draggable/resizable cards, and executable SQL,
  HTTP and snippet cards. Service dashboards live in `service_catalog.dashboards`.

## Notifications

The notification drawer (bell in the sidebar and the status bar) is backed by
SQLite instead of the browser. Items live in `notifications` and their
read/dismiss state lives in `notification_states` per profile.

- **Global** notifications have `scope = 'global'` and `profile_id NULL`; every
  profile sees them, but each profile marks them read or dismisses them
  independently.
- **Profile** notifications have `scope = 'profile'` and belong to one profile.
- `GET /api/notifications` returns the visible items for the active profile.
- `PATCH /api/notifications/:id` updates `read`;
  `DELETE /api/notifications/:id` dismisses one item.
- `POST /api/notifications/read-all` marks every visible item as read for the
  active profile. `POST /api/notifications/reset` clears the profile's
  read/dismiss state.
- `POST /api/notifications` creates a real notification. The CLI exposes it as
  `xj notifications add`.
- The old demo inbox is removed: notifications only exist when created through
  the API or the CLI.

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
