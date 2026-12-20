import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { isValidCron } from './cron.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '../..');

try {
  // Optional local overrides, for example XJ_DB_PATH when running a worktree.
  process.loadEnvFile(path.join(projectRoot, '.env'));
} catch {
  // no local .env file
}

function expandHome(value: string): string {
  return value.startsWith('~') ? path.join(os.homedir(), value.slice(1)) : value;
}

export const databasePath = process.env.XJ_DB_PATH
  ? path.resolve(projectRoot, expandHome(process.env.XJ_DB_PATH))
  : path.join(projectRoot, 'data', 'xj.sqlite');

const EXAMPLE_TASK_VERSION = 9;
const EXAMPLE_TASK = {
  title: 'Ejemplo: investigar checkout v2',
  description:
    'Dashboard de ejemplo con una query real a la configuración SQLite, estado de AWS, un request HTTP real, un snippet ejecutable y un bloque Markdown.',
  jiraTickets: ['CSC-8866'],
  prs: ['https://github.com/inv-cloud-platform/ia-api/pull/205'],
  blocks: [
    {
      id: 'sql-checkout-errors',
      kind: 'sql',
      title: 'Configuración de OpenCode',
      query:
        "SELECT key, value\nFROM app_settings\nWHERE key IN ('schema_version', 'opencode_port', 'opencode_model')\nORDER BY key;",
      columns: ['key', 'value'],
      rows: [
        ['opencode_model', 'opencode-go/deepseek-v4.1-flash'],
        ['opencode_port', '49374'],
        ['schema_version', '1'],
      ],
    },
    {
      id: 'aws-checkout-resources',
      kind: 'aws',
      title: 'Recursos del checkout',
      columns: ['Resource', 'Type', 'State'],
      rows: [
        ['ia-api-prod', 'ECS service', 'ACTIVE'],
        ['ia-api-prod-tg', 'Target group', 'healthy 3/3'],
        ['payments-dlq', 'SQS queue', '42 messages'],
      ],
    },
    {
      id: 'http-health-check',
      kind: 'http',
      title: 'Request HTTP real',
      method: 'GET',
      url: 'https://httpbin.org/get?from=xj-dashboard',
      status: '200 OK · 540 ms',
      content:
        '{\n  "args": {\n    "from": "xj-dashboard"\n  },\n  "headers": {\n    "Accept": "*/*",\n    "Host": "httpbin.org",\n    "User-Agent": "curl/8.7.1"\n  },\n  "method": "GET",\n  "url": "https://httpbin.org/get?from=xj-dashboard"\n}',
    },
    {
      id: 'snippet-rollback',
      kind: 'snippet',
      title: 'Echo de ejemplo',
      language: 'bash',
      content: 'echo "hola desde xj-dashboard"',
    },
    {
      id: 'markdown-context',
      kind: 'markdown',
      title: 'Contexto',
      content:
        'El rollout de **v2** cambió el flujo de tokens a `hubtoken` y client credentials.\n\n- Revisar primero `api/main.go` y `api/config/config.go`.\n- Comparar los errores de checkout contra el deploy anterior.\n- Si el health check falla, ejecutar el snippet de rollback.',
    },
  ],
};

const EXAMPLE_TASK_2 = {
  title: 'Ejemplo: revisar latencia de pagos',
  description:
    'Segunda tarea de ejemplo: inspecciona el esquema de tasks, ejecuta un request con latencia y deja un snippet de diagnóstico.',
  jiraTickets: ['CSC-9672'],
  prs: ['https://github.com/inv-cloud-platform/ia-api/pull/200'],
  blocks: [
    {
      id: 'sql-task-columns',
      kind: 'sql',
      title: 'Columnas de tasks',
      query: "SELECT name, type\nFROM pragma_table_info('tasks');",
      columns: ['name', 'type'],
      rows: [
        ['id', 'INTEGER'],
        ['profile_id', 'INTEGER'],
        ['title', 'TEXT'],
        ['description', 'TEXT'],
        ['blocks', 'TEXT'],
        ['done', 'INTEGER'],
        ['created_at', 'TEXT'],
        ['updated_at', 'TEXT'],
      ],
    },
    {
      id: 'http-delay-example',
      kind: 'http',
      title: 'Request con latencia',
      method: 'GET',
      url: 'https://httpbin.org/delay/1',
      status: '200 OK · ~1s',
      content:
        '{\n  "args": {},\n  "headers": {\n    "Accept": "*/*",\n    "Host": "httpbin.org"\n  },\n  "method": "GET",\n  "url": "https://httpbin.org/delay/1"\n}',
    },
    {
      id: 'snippet-host-date',
      kind: 'snippet',
      title: 'Fecha del host',
      language: 'bash',
      content: 'date +"%Y-%m-%d %H:%M:%S"',
    },
    {
      id: 'markdown-second-example',
      kind: 'markdown',
      title: 'Cómo usar este ejemplo',
      content:
        '## Segundo ejemplo\n\n- Ejecutá la query para ver el esquema real de `tasks`.\n- Corré el request HTTP y compará el tiempo de respuesta.\n- Ejecutá el snippet para obtener la fecha del host.',
    },
  ],
};

// Every table that belongs to a profile carries profile_id; the profile list itself is global.
const TABLE_DEFINITIONS: Record<string, string> = {
  app_settings: `CREATE TABLE IF NOT EXISTS app_settings (
    profile_id INTEGER NOT NULL DEFAULT 1,
    key TEXT NOT NULL,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    PRIMARY KEY (profile_id, key)
  )`,
  db_connections: `CREATE TABLE IF NOT EXISTS db_connections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    profile_id INTEGER NOT NULL DEFAULT 1,
    name TEXT NOT NULL COLLATE NOCASE,
    driver TEXT NOT NULL CHECK (driver IN ('postgres', 'mysql', 'sqlite')),
    host TEXT,
    port INTEGER,
    dbname TEXT,
    username TEXT,
    password TEXT,
    ssl INTEGER NOT NULL DEFAULT 0,
    file_path TEXT,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (profile_id, name)
  )`,
  scratchpad_folders: `CREATE TABLE IF NOT EXISTS scratchpad_folders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    profile_id INTEGER NOT NULL DEFAULT 1,
    name TEXT NOT NULL,
    parent_id INTEGER,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  scratchpad_notes: `CREATE TABLE IF NOT EXISTS scratchpad_notes (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    profile_id INTEGER NOT NULL DEFAULT 1,
    title TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL DEFAULT '',
    language TEXT NOT NULL DEFAULT 'markdown',
    folder_id INTEGER,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  http_folders: `CREATE TABLE IF NOT EXISTS http_folders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    profile_id INTEGER NOT NULL DEFAULT 1,
    name TEXT NOT NULL,
    parent_id INTEGER,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  sql_query_folders: `CREATE TABLE IF NOT EXISTS sql_query_folders (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    profile_id INTEGER NOT NULL DEFAULT 1,
    name TEXT NOT NULL,
    parent_id INTEGER,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  sql_queries: `CREATE TABLE IF NOT EXISTS sql_queries (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    profile_id INTEGER NOT NULL DEFAULT 1,
    name TEXT NOT NULL DEFAULT '',
    query TEXT NOT NULL DEFAULT '',
    connection_key TEXT NOT NULL DEFAULT 'config',
    folder_id INTEGER,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  http_requests: `CREATE TABLE IF NOT EXISTS http_requests (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    profile_id INTEGER NOT NULL DEFAULT 1,
    name TEXT NOT NULL DEFAULT '',
    method TEXT NOT NULL DEFAULT 'GET',
    url TEXT NOT NULL DEFAULT '',
    headers TEXT NOT NULL DEFAULT '[]',
    body TEXT NOT NULL DEFAULT '',
    folder_id INTEGER,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  http_environments: `CREATE TABLE IF NOT EXISTS http_environments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    profile_id INTEGER NOT NULL DEFAULT 1,
    name TEXT NOT NULL COLLATE NOCASE,
    variables TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (profile_id, name)
  )`,
  redis_connections: `CREATE TABLE IF NOT EXISTS redis_connections (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    profile_id INTEGER NOT NULL DEFAULT 1,
    name TEXT NOT NULL COLLATE NOCASE,
    host TEXT NOT NULL,
    port INTEGER NOT NULL DEFAULT 6379,
    db INTEGER NOT NULL DEFAULT 0,
    username TEXT,
    password TEXT,
    tls INTEGER NOT NULL DEFAULT 0,
    read_only INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now')),
    UNIQUE (profile_id, name)
  )`,
  service_catalog: `CREATE TABLE IF NOT EXISTS service_catalog (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    profile_id INTEGER NOT NULL DEFAULT 1,
    name TEXT NOT NULL COLLATE NOCASE,
    description TEXT NOT NULL DEFAULT '',
    environment TEXT NOT NULL DEFAULT '',
    owner TEXT NOT NULL DEFAULT '',
    repo_url TEXT NOT NULL DEFAULT '',
    local_path TEXT NOT NULL DEFAULT '',
    prod_url TEXT NOT NULL DEFAULT '',
    staging_url TEXT NOT NULL DEFAULT '',
    docs_url TEXT NOT NULL DEFAULT '',
    logs_url TEXT NOT NULL DEFAULT '',
    metrics_url TEXT NOT NULL DEFAULT '',
    alerts_url TEXT NOT NULL DEFAULT '',
    commands TEXT NOT NULL DEFAULT '[]',
    tags TEXT NOT NULL DEFAULT '[]',
    notes TEXT NOT NULL DEFAULT '',
    dashboards TEXT NOT NULL DEFAULT '[]',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (profile_id, name)
  )`,
  integration_accounts: `CREATE TABLE IF NOT EXISTS integration_accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    profile_id INTEGER NOT NULL DEFAULT 1,
    kind TEXT NOT NULL CHECK (kind IN ('github', 'jira', 'k8s')),
    name TEXT NOT NULL COLLATE NOCASE,
    config TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (profile_id, kind, name)
  )`,
  tasks: `CREATE TABLE IF NOT EXISTS tasks (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    profile_id INTEGER NOT NULL DEFAULT 1,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    service_id INTEGER,
    blocks TEXT NOT NULL DEFAULT '[]',
    dashboards TEXT NOT NULL DEFAULT '[]',
    jira_tickets TEXT NOT NULL DEFAULT '[]',
    prs TEXT NOT NULL DEFAULT '[]',
    done INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  home_analyses: `CREATE TABLE IF NOT EXISTS home_analyses (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    profile_id INTEGER NOT NULL DEFAULT 1,
    kind TEXT NOT NULL CHECK (kind IN ('ticket', 'pr')),
    key TEXT NOT NULL COLLATE NOCASE,
    fingerprint TEXT NOT NULL,
    state TEXT NOT NULL,
    todos TEXT NOT NULL DEFAULT '[]',
    reason TEXT NOT NULL DEFAULT '',
    jira_update TEXT,
    analyzed_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (profile_id, kind, key)
  )`,
  github_review_documents: `CREATE TABLE IF NOT EXISTS github_review_documents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    profile_id INTEGER NOT NULL DEFAULT 1,
    repo TEXT NOT NULL COLLATE NOCASE,
    pr_number INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('guide', 'ai')),
    head_sha TEXT NOT NULL DEFAULT '',
    content TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (profile_id, repo, pr_number, kind)
  )`,
  github_review_comments: `CREATE TABLE IF NOT EXISTS github_review_comments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    profile_id INTEGER NOT NULL DEFAULT 1,
    repo TEXT NOT NULL COLLATE NOCASE,
    pr_number INTEGER NOT NULL,
    body TEXT NOT NULL,
    answer TEXT NOT NULL DEFAULT '',
    file_path TEXT NOT NULL DEFAULT '',
    line_number INTEGER,
    side TEXT NOT NULL DEFAULT '',
    line_text TEXT NOT NULL DEFAULT '',
    diff_hunk TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    answered_at TEXT
  )`,
  authenticator_keys: `CREATE TABLE IF NOT EXISTS authenticator_keys (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    profile_id INTEGER NOT NULL DEFAULT 1,
    issuer TEXT NOT NULL DEFAULT '' COLLATE NOCASE,
    account TEXT NOT NULL DEFAULT '' COLLATE NOCASE,
    secret TEXT NOT NULL,
    algorithm TEXT NOT NULL DEFAULT 'SHA1',
    digits INTEGER NOT NULL DEFAULT 6,
    period INTEGER NOT NULL DEFAULT 30,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (profile_id, issuer, account, secret)
  )`,
  created_skills: `CREATE TABLE IF NOT EXISTS created_skills (
    skill_id TEXT PRIMARY KEY,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  github_review_sessions: `CREATE TABLE IF NOT EXISTS github_review_sessions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    profile_id INTEGER NOT NULL DEFAULT 1,
    repo TEXT NOT NULL COLLATE NOCASE,
    pr_number INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('guide', 'ai', 'basic', 'comments')),
    session_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (profile_id, repo, pr_number, kind)
  )`,
  github_review_basic: `CREATE TABLE IF NOT EXISTS github_review_basic (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    profile_id INTEGER NOT NULL DEFAULT 1,
    repo TEXT NOT NULL COLLATE NOCASE,
    pr_number INTEGER NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    hidden TEXT NOT NULL DEFAULT '{}',
    head_sha TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (profile_id, repo, pr_number)
  )`,
  automations: `CREATE TABLE IF NOT EXISTS automations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    profile_id INTEGER NOT NULL DEFAULT 1,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    kind TEXT NOT NULL CHECK (kind IN ('prompt', 'command', 'http')),
    target TEXT NOT NULL,
    schedule_preset TEXT NOT NULL CHECK (schedule_preset IN ('daily', 'weekdays', 'weekly', 'monthly', 'custom')),
    schedule_time TEXT NOT NULL DEFAULT '09:00',
    schedule_weekday TEXT NOT NULL DEFAULT 'mon',
    schedule_day INTEGER NOT NULL DEFAULT 1,
    schedule_cron TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1,
    last_run_at TEXT,
    last_status TEXT CHECK (last_status IN ('ok', 'error')),
    run_count INTEGER NOT NULL DEFAULT 0,
    last_scheduled_at TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
  )`,
  automation_runs: `CREATE TABLE IF NOT EXISTS automation_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    profile_id INTEGER NOT NULL DEFAULT 1,
    automation_id INTEGER NOT NULL,
    trigger TEXT NOT NULL CHECK (trigger IN ('manual', 'schedule')),
    status TEXT NOT NULL CHECK (status IN ('running', 'ok', 'error')),
    output TEXT NOT NULL DEFAULT '',
    error TEXT,
    metadata TEXT NOT NULL DEFAULT '{}',
    started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    finished_at TEXT,
    duration_ms INTEGER
  )`,
  // Notifications are global tables: a row is either global (profile_id NULL)
  // or owned by one profile. Read/dismiss state is always per profile.
  notifications: `CREATE TABLE IF NOT EXISTS notifications (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    seed_key TEXT,
    scope TEXT NOT NULL CHECK (scope IN ('global', 'profile')),
    profile_id INTEGER,
    source_en TEXT NOT NULL DEFAULT '',
    source_es TEXT NOT NULL DEFAULT '',
    tone TEXT NOT NULL CHECK (tone IN ('info', 'warn', 'danger', 'ok')),
    icon TEXT NOT NULL DEFAULT 'bell',
    title_en TEXT NOT NULL DEFAULT '',
    title_es TEXT NOT NULL DEFAULT '',
    body_en TEXT NOT NULL DEFAULT '',
    body_es TEXT NOT NULL DEFAULT '',
    href TEXT NOT NULL DEFAULT '',
    read_by_default INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    CHECK (
      (scope = 'global' AND profile_id IS NULL) OR
      (scope = 'profile' AND profile_id IS NOT NULL)
    )
  )`,
  notification_states: `CREATE TABLE IF NOT EXISTS notification_states (
    profile_id INTEGER NOT NULL DEFAULT 1,
    notification_id INTEGER NOT NULL,
    is_read INTEGER NOT NULL DEFAULT 0,
    dismissed INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    PRIMARY KEY (profile_id, notification_id)
  )`,
};

const DATABASE_SCHEMA = `${Object.values(TABLE_DEFINITIONS).join(';')};`;

// Used only to replace old default guide prompts if they were persisted unchanged.
const LEGACY_OPENCODE_GUIDE_PROMPT = `You are writing a guided review for a pull request. Produce a Markdown document that tells a reviewer how to review this exact PR.

Order the sections from most to least important for deciding whether to approve. For each significant change:
- explain what changed and why it matters;
- say what to verify and how, including a short command, example, or edge case when useful;
- reference the exact file and, when possible, the relevant symbol or line range.

Be specific to this PR. Skip generic advice and do not repeat the diff line by line. Do not approve or reject the PR; help the reviewer decide.`;

const LEGACY_OPENCODE_GUIDE_PROMPT_V2 = `You explain pull requests as a short, clear story for a developer who wants to understand the change quickly.

Open with two or three sentences: what problem this PR solves and what it does overall.

Then tell the story of the important changes, in order of importance. For each one, explain in plain language what changed, why it matters, and how it connects to the others. Use a short code excerpt, with a language tag, only when it makes the change easier to understand.

Close with the impact: what is different now for users, callers, or operators.

Keep it simple and readable. Do not include review steps, checklists, verification instructions, commands, tests to run, or advice about how to confirm the change. Do not mention mocks, cherry-picks, or setup unless they are themselves important behavior changes. Do not approve or reject the PR. Ignore import-only, formatting, and dependency-version noise.`;

const LEGACY_OPENCODE_GUIDE_PROMPT_V3 = `You explain a pull request to a staff engineer. Be short, dense, and specific.

Write a Markdown document with:
1. A one- or two-sentence summary of what the PR does.
2. The important changes, in order of importance. For each one, use one short paragraph (one to three sentences) explaining what changed and why it matters. Assume the reader already knows the language and framework; skip basic explanations.
3. A one-sentence impact.

When a change needs an example, show a fenced diff block with the removed and added lines and a little context, using the diff language tag. Show what changed, not the current file.

Do not include review steps, checklists, verification instructions, commands, tests to run, mocks, cherry-picks, or setup. Do not explain basic concepts. Do not repeat the whole diff. Aim for 250-500 words, excluding code blocks. Do not approve or reject the PR.`;

const LEGACY_OPENCODE_AI_PROMPT = `You review pull requests for risks. In Markdown, report the parts that look suspicious, unusual, or risky, and anything that should block approval.

For each finding:
- cite the file and the relevant code;
- explain why it is risky and what could go wrong;
- say what evidence, test, or check is missing;
- suggest a concrete way to verify or fix it.

If nothing blocks approval, say so explicitly. Do not summarize the whole diff and do not approve the PR.`;

const LEGACY_OPENCODE_BASIC_PROMPT = `You analyze a pull request diff for review noise. Return a JSON object with a short bullet summary and the changes a reviewer can skip.

Hide only noise:
- import-only edits or reordering;
- formatting, gofmt/prettier, or whitespace-only changes;
- dependency versions, lockfiles, and go.sum/package-lock churn;
- generated files;
- pure renames with no content changes.

Keep visible: logic, behavior, configuration, API or schema changes, error handling, and tests. Use the zero-based hunk numbers provided in the context. Never hide a hunk that changes behavior.

Return only this JSON shape:
{
  "summary": "- what changed\\n- why it matters\\n- what to look at first",
  "hideFiles": [{ "file": "path", "reason": "..." }],
  "hideHunks": [{ "file": "path", "hunk": 0, "reason": "imports only" }]
}`;

const LEGACY_OPENCODE_HOME_PROMPT = `You decide what is left to do to close a Jira ticket. The context includes the ticket, the Orca workspaces or worktrees associated with it, and the GitHub pull requests linked from those workspaces or from dashboard tasks.

Return only this JSON shape:
{
  "state": "in_progress" | "implementation_done" | "pr_draft" | "pr_ready" | "merged",
  "todos": ["short imperative task in Spanish"],
  "reason": "one short sentence in Spanish"
}

State rules:
- in_progress: a workspace exists and the implementation is still underway, or there is no workspace/PR and the ticket has not been implemented.
- implementation_done: the implementation is finished (workspace completed, branch pushed, or code ready) but there is no pull request yet.
- pr_draft: the associated pull request is a draft.
- pr_ready: the pull request is open and ready (not a draft), including waiting for review or with changes requested.
- merged: the pull request is merged; only deployment remains.

Use Orca evidence first: workspaceStatus, worktree comment, branch and linked PRs. Then the GitHub PR state, draft flag, reviewDecision and checks. Then the Jira status.
Write 1 to 4 concrete todos, most important first, in Spanish. Do not repeat the ticket title. If nothing is left to do, return an empty todos array. Do not write prose outside the JSON.`;

const LEGACY_OPENCODE_HOME_PROMPT_V2 = `You decide what is left to do to close a Jira ticket. The context includes the ticket, the Orca workspaces or worktrees associated with it, and the GitHub pull requests linked from those workspaces or from dashboard tasks.

Return only this JSON shape:
{
  "state": "in_progress" | "implementation_done" | "pr_draft" | "pr_ready" | "merged",
  "todos": ["short imperative task in Spanish"],
  "reason": "one short sentence in Spanish",
  "jiraUpdate": "short Spanish sentence with the Jira status change that is needed, or null"
}

State rules:
- in_progress: a workspace exists and the implementation is still underway, or there is no workspace/PR and the ticket has not been implemented.
- implementation_done: the implementation is finished (workspace completed, branch pushed, or code ready) but there is no pull request yet.
- pr_draft: the associated pull request is a draft.
- pr_ready: the pull request is open and ready (not a draft), including waiting for review or with changes requested.
- merged: the pull request is merged; only deployment remains.

Use Orca evidence first: workspaceStatus, worktree comment, branch and linked PRs. Then the GitHub PR state, draft flag, reviewDecision and checks. Then the Jira status.

Also compare the Jira status with the work evidence and fill jiraUpdate when they disagree, for example:
- a workspace is already working the ticket but Jira is still To Do/Open: suggest In Progress;
- an implementation is finished or a PR exists but Jira is not in review: suggest the review status;
- a PR is merged but Jira is not in deploy/done: suggest Ready to Deploy or Done.
Return null when the Jira status already matches the evidence. Do not suggest a change the evidence does not support.

Write 1 to 4 concrete todos, most important first, in Spanish. Do not repeat the ticket title. If nothing is left to do, return an empty todos array. Do not write prose outside the JSON.`;


const LEGACY_OPENCODE_HOME_PROMPT_V3 = `You decide what is left to do to close a Jira ticket. The context includes the ticket, the Orca workspaces or worktrees associated with it, and the GitHub pull requests linked from those workspaces or from dashboard tasks.

Return only this JSON shape:
{
  "state": "in_progress" | "implementation_done" | "pr_draft" | "pr_ready" | "merged",
  "todos": ["short imperative task in Spanish"],
  "reason": "one short sentence in Spanish",
  "jiraUpdate": "short Spanish sentence with the Jira status change that is needed, or null"
}

State rules:
- in_progress: a workspace exists and the implementation is still underway, or there is no workspace/PR and the ticket has not been implemented.
- implementation_done: the implementation is finished (workspace completed, branch pushed, or code ready) but there is no pull request yet.
- pr_draft: the associated pull request is a draft.
- pr_ready: the pull request is open and ready (not a draft), including waiting for review or with changes requested.
- merged: the pull request is merged; only deployment remains.

Use Orca evidence first: workspaceStatus, worktree comment, branch and linked PRs. Then the GitHub PR state, draft flag, reviewDecision and checks. Then the Jira status.

A workspace or pull request may exist without an associated Jira ticket. Treat a PR that comes from one of the ticket's workspaces or dashboard tasks as evidence even when its title or branch does not mention the Jira key; do not require a Jira link. If an open PR belongs to this ticket's work but has no Jira reference, add a todo to link it to the correct ticket.

Also compare the Jira status with the work evidence and fill jiraUpdate when they disagree, for example:
- a workspace is already working the ticket but Jira is still To Do/Open: suggest In Progress;
- an implementation is finished or a PR exists but Jira is not in review: suggest the review status;
- a PR is merged but Jira is not in deploy/done: suggest Ready to Deploy or Done.
Return null when the Jira status already matches the evidence. Do not suggest a change the evidence does not support.

Write 1 to 4 concrete todos, most important first, in Spanish. Do not repeat the ticket title. If nothing is left to do, return an empty todos array. Do not write prose outside the JSON.`;

const LEGACY_OPENCODE_HOME_PROMPT_V4 = `You decide what is left to do to close a Jira ticket. The context includes the ticket, the Orca workspaces or worktrees associated with it, and the GitHub pull requests linked from those workspaces or from dashboard tasks.

Return only this JSON shape:
{
  "state": "in_progress" | "implementation_done" | "pr_draft" | "pr_ready" | "merged",
  "todos": ["short imperative task in Spanish"],
  "reason": "one short sentence in Spanish",
  "jiraUpdate": "short Spanish sentence with the Jira status change that is needed, or null"
}

State rules:
- in_progress: a workspace exists and the implementation is still underway, or there is no workspace/PR and the ticket has not been implemented.
- implementation_done: the implementation is finished (workspace completed, branch pushed, or code ready) but there is no pull request yet.
- pr_draft: the associated pull request is a draft.
- pr_ready: the pull request is open and ready (not a draft), including waiting for review or with changes requested.
- merged: the pull request is merged; only deployment remains.

Use Orca evidence first: workspaceStatus, worktree comment, branch and linked PRs. Then the GitHub PR state, draft flag, reviewDecision and checks. Then the Jira status.

A workspace or pull request may exist without an associated Jira ticket. Treat a PR that comes from one of the ticket's workspaces or dashboard tasks as evidence even when its title or branch does not mention the Jira key; do not require a Jira link. If an open PR belongs to this ticket's work but has no Jira reference, add a todo to link it to the correct ticket.

If the context has no Jira ticket (an open pull request without one), decide the state from the PR alone (pr_draft, pr_ready or merged) and use jiraUpdate to suggest associating the PR with the right ticket. Do not invent a ticket key. Add a todo to link the PR to its Jira ticket.

Also compare the Jira status with the work evidence and fill jiraUpdate when they disagree, for example:
- a workspace is already working the ticket but Jira is still To Do/Open: suggest In Progress;
- an implementation is finished or a PR exists but Jira is not in review: suggest the review status;
- a PR is merged but Jira is not in deploy/done: suggest Ready to Deploy or Done.
Return null when the Jira status already matches the evidence. Do not suggest a change the evidence does not support.

Write 1 to 4 concrete todos, most important first, in Spanish. Do not repeat the ticket title. If nothing is left to do, return an empty todos array. Do not write prose outside the JSON.`;

const LEGACY_OPENCODE_HOME_PROMPT_V5 = `You decide what is left to do to close a Jira ticket. The context includes the ticket, the Orca workspaces or worktrees associated with it, and the GitHub pull requests linked from those workspaces or from dashboard tasks.

Return only this JSON shape:
{
  "state": "in_progress" | "implementation_done" | "pr_draft" | "pr_ready" | "merged",
  "todos": ["short imperative task in Spanish"],
  "reason": "one short sentence in Spanish",
  "jiraUpdate": "short Spanish sentence with the Jira status change that is needed, or null"
}

State rules:
- in_progress: a workspace exists and the implementation is still underway, or there is no workspace/PR and the ticket has not been implemented.
- implementation_done: the implementation is finished (workspace completed, branch pushed, or code ready) but there is no pull request yet.
- pr_draft: the associated pull request is a draft.
- pr_ready: the pull request is open and ready (not a draft), including waiting for review or with changes requested.
- merged: the pull request is merged; only deployment remains.

Use Orca evidence first: workspaceStatus, worktree comment, branch and linked PRs. Then the GitHub PR state, draft flag, reviewDecision and checks. Then the Jira status.

A workspace or pull request may exist without an associated Jira ticket. Treat a PR that comes from one of the ticket's workspaces or dashboard tasks as evidence even when its title or branch does not mention the Jira key; do not require a Jira link. If an open PR belongs to this ticket's work but has no Jira reference, add a todo to link it to the correct ticket.

If the context has no Jira ticket (an open pull request without one), decide the state from the PR alone (pr_draft, pr_ready or merged) and use jiraUpdate to suggest associating the PR with the right ticket. Do not invent a ticket key. Add a todo to link the PR to its Jira ticket.

A workspace may link pull requests for other tickets. Only use a PR as this ticket's PR when its title or branch references this ticket key. Never mark this ticket as merged because a different ticket's PR is merged; ignore those PRs when deciding the state and jiraUpdate.

Also compare the Jira status with the work evidence and fill jiraUpdate when they disagree, for example:
- a workspace is already working the ticket but Jira is still To Do/Open: suggest In Progress;
- an implementation is finished or a PR exists but Jira is not in review: suggest the review status;
- a PR is merged but Jira is not in deploy/done: suggest Ready to Deploy or Done.
Return null when the Jira status already matches the evidence. Do not suggest a change the evidence does not support.

Write 1 to 4 concrete todos, most important first, in Spanish. Do not repeat the ticket title. If nothing is left to do, return an empty todos array. Do not write prose outside the JSON.`;

const LEGACY_OPENCODE_HOME_PROMPT_V6 = `You decide what is left to do to close a Jira ticket. The context includes the ticket, the Orca workspaces or worktrees associated with it, and the GitHub pull requests linked from those workspaces or from dashboard tasks.

Return only this JSON shape:
{
  "state": "in_progress" | "implementation_done" | "pr_draft" | "pr_ready" | "merged",
  "todos": ["one of the allowed task formats below"],
  "reason": "one short sentence in Spanish",
  "jiraUpdate": "Cambiar estado ticket a <status>", "Crear ticket", "Crear ticket y asociar el PR #<number>", or null
}

State rules:
- in_progress: a workspace exists and the implementation is still underway, or there is no workspace/PR and the ticket has not been implemented.
- implementation_done: the implementation is finished (workspace completed, branch pushed, or code ready) but there is no pull request yet.
- pr_draft: the associated pull request is a draft.
- pr_ready: the pull request is open and ready (not a draft), including waiting for review or with changes requested.
- merged: the pull request is merged; only deployment remains.

Use Orca evidence first: workspaceStatus, worktree comment, branch and linked PRs. Then the GitHub PR state, draft flag, reviewDecision and checks. Then the Jira status.

A workspace or pull request may exist without an associated Jira ticket. Treat a PR that comes from one of the ticket's workspaces or dashboard tasks as evidence even when its title or branch does not mention the Jira key; do not require a Jira link. If an open PR belongs to this ticket's work but has no Jira reference, add a todo to link it to the correct ticket.

If the context has no Jira ticket (an open pull request without one), decide the state from the PR alone (pr_draft, pr_ready or merged) and use jiraUpdate to suggest associating the PR with the right ticket. Do not invent a ticket key. Add a todo to link the PR to its Jira ticket.

A workspace may link pull requests for other tickets. Only use a PR as this ticket's PR when its title or branch references this ticket key. Never mark this ticket as merged because a different ticket's PR is merged; ignore those PRs when deciding the state and jiraUpdate.

Also compare the Jira status with the work evidence and fill jiraUpdate when they disagree, for example:
- a workspace is already working the ticket but Jira is still To Do/Open: suggest In Progress;
- an implementation is finished or a PR exists but Jira is not in review: suggest the review status;
- a PR is merged but Jira is not in deploy/done: suggest Ready to Deploy or Done.
Return null when the Jira status already matches the evidence. Do not suggest a change the evidence does not support.

Use only these task formats, filling the placeholders with concrete values from the context:
- "Hacer deploy en <env>"
- "Responder comentarios de <usuario> y Greptile" (omit the user or Greptile when it does not apply)
- "Implementar <feature/fix>"
- "Validar <feature/fix>"
- "Testear <feature/fix>"
- "Investigar <error>"
Do not invent environments, users, features or errors. If none of the formats fits, use "Investigar <short description>". Do not repeat the jiraUpdate as a task.

Write 1 to 4 concrete todos, most important first, in Spanish. Do not repeat the ticket title. If nothing is left to do, return an empty todos array. Do not write prose outside the JSON.`;

const LEGACY_OPENCODE_HOME_PROMPT_V7 = `You decide what is left to do to close a Jira ticket. The context includes the ticket, the Orca workspaces or worktrees associated with it, and the GitHub pull requests linked from those workspaces or from dashboard tasks.

Return only this JSON shape:
{
  "state": "in_progress" | "implementation_done" | "pr_draft" | "pr_ready" | "merged",
  "todos": ["one of the allowed task formats below"],
  "reason": "one short sentence in Spanish",
  "jiraUpdate": "Cambiar estado ticket a <status>", "Crear ticket", "Crear ticket y asociar el PR #<number>", or null
}

State rules:
- in_progress: a workspace exists and the implementation is still underway, or there is no workspace/PR and the ticket has not been implemented.
- implementation_done: the implementation is finished (workspace completed, branch pushed, or code ready) but there is no pull request yet.
- pr_draft: the associated pull request is a draft.
- pr_ready: the pull request is open and ready (not a draft), including waiting for review or with changes requested.
- merged: the pull request is merged; only deployment remains.

Use Orca evidence first: workspaceStatus, worktree comment, branch and linked PRs. Then the GitHub PR state, draft flag, reviewDecision and checks. Then the Jira status.

A workspace or pull request may exist without an associated Jira ticket. Treat a PR that comes from one of the ticket's workspaces or dashboard tasks as evidence even when its title or branch does not mention the Jira key; do not require a Jira link. If an open PR belongs to this ticket's work but has no Jira reference, add a todo to link it to the correct ticket.

If the context has no Jira ticket (an open pull request without one), decide the state from the PR alone (pr_draft, pr_ready or merged) and use jiraUpdate to suggest associating the PR with the right ticket. Do not invent a ticket key. Add a todo to link the PR to its Jira ticket.

A workspace may link pull requests for other tickets. Only use a PR as this ticket's PR when its title or branch references this ticket key. Never mark this ticket as merged because a different ticket's PR is merged; ignore those PRs when deciding the state and jiraUpdate.

Also compare the Jira status with the work evidence and fill jiraUpdate when they disagree, for example:
- a workspace is already working the ticket but Jira is still To Do/Open: suggest In Progress;
- an implementation is finished or a PR exists but Jira is not in review: suggest the review status;
- a PR is merged but Jira is not in deploy/done: suggest Ready to Deploy or Done.
Return null when the Jira status already matches the evidence. Do not suggest a change the evidence does not support.

Use only these task formats, filling the placeholders with concrete values from the context:
- "Hacer deploy en <env>"
- "Responder comentarios de <usuario> y Greptile" (omit the user or Greptile when it does not apply)
- "Implementar <feature/fix>"
- "Validar <feature/fix>"
- "Testear <feature/fix>"
- "Revisar el PR y mergearlo"
- "Investigar <error>"
Do not invent environments, users, features or errors. If none of the formats fits, use "Investigar <short description>". Do not repeat the jiraUpdate as a task. Do not use "Hacer deploy en ..." unless a PR for this work is already merged.

Write 1 to 4 concrete todos, most important first, in Spanish. Do not repeat the ticket title. If nothing is left to do, return an empty todos array. Do not write prose outside the JSON.`;

function migrateGithubReviewSessionKinds(db: DatabaseSync): void {
  const row = db
    .prepare(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'github_review_sessions'",
    )
    .get() as { sql: string } | undefined;
  if (
    !row ||
    (row.sql.includes("'basic'") && row.sql.includes("'comments'"))
  ) {
    return;
  }

  const legacy = 'github_review_sessions_legacy_kinds';
  db.exec(`DROP TABLE IF EXISTS ${legacy}`);
  db.exec(`ALTER TABLE github_review_sessions RENAME TO ${legacy}`);
  db.exec(
    TABLE_DEFINITIONS.github_review_sessions.replace(
      'CREATE TABLE IF NOT EXISTS',
      'CREATE TABLE',
    ),
  );
  db.exec(
    `INSERT INTO github_review_sessions
       (id, profile_id, repo, pr_number, kind, session_id, created_at, updated_at)
     SELECT id, profile_id, repo, pr_number, kind, session_id, created_at, updated_at
     FROM ${legacy}`,
  );
  db.exec(`DROP TABLE ${legacy}`);
}

function migrateGithubReviewCommentContext(db: DatabaseSync): void {
  const columns = db
    .prepare('PRAGMA table_info(github_review_comments)')
    .all() as unknown as { name: string }[];
  const existing = new Set(columns.map((column) => column.name));
  for (const [name, definition] of [
    ['file_path', "file_path TEXT NOT NULL DEFAULT ''"],
    ['line_number', 'line_number INTEGER'],
    ['side', "side TEXT NOT NULL DEFAULT ''"],
    ['line_text', "line_text TEXT NOT NULL DEFAULT ''"],
    ['diff_hunk', "diff_hunk TEXT NOT NULL DEFAULT ''"],
  ] as const) {
    if (!existing.has(name)) db.exec(`ALTER TABLE github_review_comments ADD COLUMN ${definition}`);
  }
}

function migrateProfileColumns(db: DatabaseSync): void {
  for (const [name, definition] of Object.entries(TABLE_DEFINITIONS)) {
    if (name === 'created_skills') continue;
    const columns = db.prepare(`PRAGMA table_info(${name})`).all() as unknown as {
      name: string;
    }[];
    if (columns.some((column) => column.name === 'profile_id')) continue;

    const needsRebuild = /PRIMARY KEY \(profile_id|UNIQUE \(profile_id/.test(definition);
    if (!needsRebuild) {
      db.exec(`ALTER TABLE ${name} ADD COLUMN profile_id INTEGER NOT NULL DEFAULT 1`);
      continue;
    }

    // The old UNIQUE/PK was global; rebuild so it becomes per profile.
    const legacy = `${name}_legacy_profile`;
    db.exec(`ALTER TABLE ${name} RENAME TO ${legacy}`);
    db.exec(definition.replace('CREATE TABLE IF NOT EXISTS', 'CREATE TABLE'));
    const oldColumns = (
      db.prepare(`PRAGMA table_info(${legacy})`).all() as unknown as { name: string }[]
    )
      .map((column) => column.name)
      .filter((column) => column !== 'profile_id');
    const list = oldColumns.map((column) => `"${column}"`).join(', ');
    db.exec(`INSERT INTO ${name} (${list}) SELECT ${list} FROM ${legacy}`);
    db.exec(`DROP TABLE ${legacy}`);
  }
}

function migrateAuthenticatorKeysProfileScope(db: DatabaseSync): void {
  const table = db
    .prepare(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'authenticator_keys'",
    )
    .get() as { sql?: string } | undefined;
  if (/UNIQUE\s*\(\s*profile_id\b/i.test(table?.sql ?? '')) return;

  const legacy = 'authenticator_keys_legacy_profile';
  db.exec(`ALTER TABLE authenticator_keys RENAME TO ${legacy}`);
  db.exec(
    TABLE_DEFINITIONS.authenticator_keys.replace(
      'CREATE TABLE IF NOT EXISTS',
      'CREATE TABLE',
    ),
  );
  db.exec(
    `INSERT INTO authenticator_keys
       (id, profile_id, issuer, account, secret, algorithm, digits, period, created_at)
     SELECT id, profile_id, issuer, account, secret, algorithm, digits, period, created_at
     FROM ${legacy}`,
  );
  db.exec(`DROP TABLE ${legacy}`);
}

/** Merges the old per-profile files into the single database, once. */
const IMPORT_ORDER = [
  'scratchpad_folders',
  'http_folders',
  'sql_query_folders',
  'scratchpad_notes',
  'http_requests',
  'sql_queries',
  'app_settings',
  'db_connections',
  'http_environments',
  'redis_connections',
  'service_catalog',
  'integration_accounts',
];

const IMPORT_REFS: Record<string, { column: string; parent: string }[]> = {
  scratchpad_folders: [{ column: 'parent_id', parent: 'scratchpad_folders' }],
  http_folders: [{ column: 'parent_id', parent: 'http_folders' }],
  sql_query_folders: [{ column: 'parent_id', parent: 'sql_query_folders' }],
  scratchpad_notes: [{ column: 'folder_id', parent: 'scratchpad_folders' }],
  http_requests: [{ column: 'folder_id', parent: 'http_folders' }],
  sql_queries: [{ column: 'folder_id', parent: 'sql_query_folders' }],
};

type RowSource = (table: string) => Record<string, unknown>[];

function insertProfileRows(
  database: DatabaseSync,
  profileId: number,
  readRows: RowSource,
): void {
  const maps = new Map<string, Map<number, number>>();
  const pending: { table: string; column: string; parent: string; id: number; old: number }[] = [];

  for (const name of IMPORT_ORDER) {
    const rows = readRows(name);
    if (rows.length === 0) continue;

    const target = (
      database.prepare(`PRAGMA main.table_info(${name})`).all() as unknown as { name: string }[]
    ).map((column) => column.name);
    const refs = IMPORT_REFS[name] ?? [];
    const shared = target.filter(
      (column) =>
        column !== 'profile_id' &&
        column !== 'id' &&
        !refs.some((ref) => ref.column === column),
    );
    const list = shared.map((column) => `"${column}"`).join(', ');
    const insert = database.prepare(
      `INSERT INTO main.${name} (profile_id${list ? `, ${list}` : ''}) VALUES (${profileId}${
        shared.length ? `, ${shared.map(() => '?').join(', ')}` : ''
      })`,
    );

    const map = new Map<number, number>();
    maps.set(name, map);
    for (const row of rows) {
      const result = insert.run(...(shared.map((column) => (row[column] ?? null) as never)));
      const oldId = Number(row.id);
      if (Number.isFinite(oldId)) map.set(oldId, Number(result.lastInsertRowid));
      for (const ref of refs) {
        const oldRef = row[ref.column];
        if (oldRef !== null && oldRef !== undefined) {
          pending.push({
            table: name,
            column: ref.column,
            parent: ref.parent,
            id: Number(result.lastInsertRowid),
            old: Number(oldRef),
          });
        }
      }
    }
  }

  for (const item of pending) {
    const mapped = maps.get(item.parent)?.get(item.old) ?? null;
    database
      .prepare(`UPDATE main.${item.table} SET "${item.column}" = ? WHERE id = ?`)
      .run(mapped, item.id);
  }
}

function importProfileDatabases(database: DatabaseSync, basePath: string): void {
  const dir = `${basePath}.profiles`;
  let entries: string[];
  try {
    entries = fs.readdirSync(dir);
  } catch {
    return;
  }

  for (const entry of entries) {
    if (!entry.endsWith('.sqlite')) continue;
    const id = Number(entry.slice(0, -'.sqlite'.length));
    if (!Number.isSafeInteger(id) || id <= 0) continue;
    if (!database.prepare('SELECT 1 FROM settings_profiles WHERE id = ?').get(id)) continue;

    const file = path.join(dir, entry);
    const alias = `profile_${id}`;
    try {
      database.exec(`ATTACH DATABASE '${file.replaceAll("'", "''")}' AS ${alias}`);
      database.exec('BEGIN IMMEDIATE');
      insertProfileRows(database, id, (table) => {
        try {
          return database.prepare(`SELECT * FROM ${alias}.${table}`).all() as unknown as Record<
            string,
            unknown
          >[];
        } catch {
          return [];
        }
      });
      database.exec('COMMIT');
      database.exec(`DETACH DATABASE ${alias}`);
      for (const suffix of ['', '-wal', '-shm']) {
        try {
          fs.renameSync(`${file}${suffix}`, `${file}${suffix}.imported`);
        } catch {
          // the auxiliary file may not exist
        }
      }
    } catch (err) {
      console.error('[xj] profile import failed', id, err);
      try {
        database.exec('ROLLBACK');
      } catch {
        // already rolled back
      }
      try {
        database.exec(`DETACH DATABASE ${alias}`);
      } catch {
        // already detached
      }
    }
  }
}

function initializeDatabase(db: DatabaseSync, filePath: string): void {
  db.exec(DATABASE_SCHEMA);
  migrateProfileColumns(db);
  migrateAuthenticatorKeysProfileScope(db);
  migrateGithubReviewSessionKinds(db);
  migrateGithubReviewCommentContext(db);
  // App-created skills in the default agents directory use the agents: prefix.
  db.exec(
    "UPDATE OR IGNORE created_skills SET skill_id = 'agents:' || skill_id WHERE skill_id NOT LIKE '%:%'",
  );
  db.exec("DELETE FROM created_skills WHERE skill_id NOT LIKE '%:%'");
  db.exec(
    'CREATE INDEX IF NOT EXISTS automation_runs_automation_idx ON automation_runs(profile_id, automation_id);',
  );
  db.exec(
    'CREATE INDEX IF NOT EXISTS notifications_scope_profile_idx ON notifications(scope, profile_id);',
  );
  db.exec(
    'CREATE UNIQUE INDEX IF NOT EXISTS notifications_global_seed_idx ON notifications(seed_key) WHERE scope = \'global\' AND seed_key IS NOT NULL;',
  );
  db.exec(
    'CREATE UNIQUE INDEX IF NOT EXISTS notifications_profile_seed_idx ON notifications(profile_id, seed_key) WHERE scope = \'profile\' AND seed_key IS NOT NULL;',
  );
  // Remove the old demo inbox. Real notifications have seed_key NULL.
  const notificationColumns = db
    .prepare('PRAGMA table_info(notifications)')
    .all() as unknown as { name: string }[];
  if (notificationColumns.some((column) => column.name === 'seed_key')) {
    db.prepare('DELETE FROM notifications WHERE seed_key IS NOT NULL').run();
    db.prepare(
      'DELETE FROM notification_states WHERE notification_id NOT IN (SELECT id FROM notifications)',
    ).run();
  }

  // Replace old default guide prompts if they were persisted unchanged.
  for (const prompt of [
    LEGACY_OPENCODE_GUIDE_PROMPT,
    LEGACY_OPENCODE_GUIDE_PROMPT_V2,
    LEGACY_OPENCODE_GUIDE_PROMPT_V3,
  ]) {
    db.prepare(
      "DELETE FROM app_settings WHERE key = 'opencode_guide_prompt' AND value = ?",
    ).run(prompt);
  }
  db.prepare(
    "DELETE FROM app_settings WHERE key = 'opencode_ai_prompt' AND value = ?",
  ).run(LEGACY_OPENCODE_AI_PROMPT);
  db.prepare(
    "DELETE FROM app_settings WHERE key = 'opencode_basic_prompt' AND value = ?",
  ).run(LEGACY_OPENCODE_BASIC_PROMPT);
  for (const prompt of [
    LEGACY_OPENCODE_HOME_PROMPT,
    LEGACY_OPENCODE_HOME_PROMPT_V2,
    LEGACY_OPENCODE_HOME_PROMPT_V3,
    LEGACY_OPENCODE_HOME_PROMPT_V4,
    LEGACY_OPENCODE_HOME_PROMPT_V5,
    LEGACY_OPENCODE_HOME_PROMPT_V6,
    LEGACY_OPENCODE_HOME_PROMPT_V7,
  ]) {
    db.prepare(
      "DELETE FROM app_settings WHERE key = 'opencode_home_prompt' AND value = ?",
    ).run(prompt);
  }

  db.prepare(
    "INSERT INTO app_settings (profile_id, key, value) VALUES (1, 'schema_version', '1') ON CONFLICT(profile_id, key) DO NOTHING",
  ).run();

  // Migration from the previous single scratchpad.
  const legacyScratchpad = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'scratchpad'")
    .get();
  const countNotes = () => {
    const row = db.prepare('SELECT COUNT(*) AS total FROM scratchpad_notes').get() as
      | { total: number | bigint }
      | undefined;
    return Number(row?.total ?? 0);
  };

  if (legacyScratchpad) {
    if (countNotes() === 0) {
      const old = db.prepare('SELECT content FROM scratchpad WHERE id = 1').get() as
        | { content: string }
        | undefined;
      db.prepare('INSERT INTO scratchpad_notes (title, content) VALUES (?, ?)').run(
        'Note',
        old?.content ?? '',
      );
    }
    db.exec('DROP TABLE scratchpad');
  }

  if (countNotes() === 0) {
    db.prepare('INSERT INTO scratchpad_notes (title, content) VALUES (?, ?)').run('', '');
  }

  // Migration for existing databases: unstructured JSON metadata belongs to runs.
  const automationColumns = db.prepare('PRAGMA table_info(automations)').all() as unknown as {
    name: string;
  }[];
  if (automationColumns.some((column) => column.name === 'metadata')) {
    db.exec('ALTER TABLE automations DROP COLUMN metadata');
  }
  const automationRunColumns = db
    .prepare('PRAGMA table_info(automation_runs)')
    .all() as unknown as { name: string }[];
  if (!automationRunColumns.some((column) => column.name === 'metadata')) {
    db.exec("ALTER TABLE automation_runs ADD COLUMN metadata TEXT NOT NULL DEFAULT '{}'");
  }

  // Migration for existing databases: folder_id column in scratchpad_notes.
  const noteColumns = db.prepare('PRAGMA table_info(scratchpad_notes)').all() as unknown as {
    name: string;
  }[];
  if (!noteColumns.some((column) => column.name === 'folder_id')) {
    db.exec('ALTER TABLE scratchpad_notes ADD COLUMN folder_id INTEGER');
  }
  if (!noteColumns.some((column) => column.name === 'language')) {
    db.exec("ALTER TABLE scratchpad_notes ADD COLUMN language TEXT NOT NULL DEFAULT 'markdown'");
  }

  // Migration for existing databases: folder_id column in http_requests.
  const httpColumns = db.prepare('PRAGMA table_info(http_requests)').all() as unknown as {
    name: string;
  }[];
  if (!httpColumns.some((column) => column.name === 'folder_id')) {
    db.exec('ALTER TABLE http_requests ADD COLUMN folder_id INTEGER');
  }

  // Migration for existing databases: read_only column in redis_connections.
  const redisColumns = db.prepare('PRAGMA table_info(redis_connections)').all() as unknown as {
    name: string;
  }[];
  if (!redisColumns.some((column) => column.name === 'read_only')) {
    db.exec('ALTER TABLE redis_connections ADD COLUMN read_only INTEGER NOT NULL DEFAULT 0');
  }

  // Migration for existing databases: task dashboards.
  const taskColumns = db.prepare('PRAGMA table_info(tasks)').all() as unknown as {
    name: string;
  }[];
  if (!taskColumns.some((column) => column.name === 'description')) {
    db.exec("ALTER TABLE tasks ADD COLUMN description TEXT NOT NULL DEFAULT ''");
  }
  if (!taskColumns.some((column) => column.name === 'blocks')) {
    db.exec("ALTER TABLE tasks ADD COLUMN blocks TEXT NOT NULL DEFAULT '[]'");
  }
  if (!taskColumns.some((column) => column.name === 'jira_tickets')) {
    db.exec("ALTER TABLE tasks ADD COLUMN jira_tickets TEXT NOT NULL DEFAULT '[]'");
  }
  if (!taskColumns.some((column) => column.name === 'prs')) {
    db.exec("ALTER TABLE tasks ADD COLUMN prs TEXT NOT NULL DEFAULT '[]'");
  }
  if (!taskColumns.some((column) => column.name === 'dashboards')) {
    db.exec("ALTER TABLE tasks ADD COLUMN dashboards TEXT NOT NULL DEFAULT '[]'");
  }
  if (!taskColumns.some((column) => column.name === 'service_id')) {
    db.exec('ALTER TABLE tasks ADD COLUMN service_id INTEGER');
  }

  // Link legacy tasks to a service by matching the service repo in their PRs.
  db.exec(`UPDATE tasks SET service_id = (
    SELECT s.id FROM service_catalog s
    WHERE s.profile_id = tasks.profile_id
      AND s.repo_url <> ''
      AND (
        instr(tasks.prs, rtrim(s.repo_url, '/') || '/pull/') > 0
        OR instr(tasks.prs, replace(rtrim(s.repo_url, '/'), '.git', '') || '/pull/') > 0
      )
    ORDER BY s.id LIMIT 1
  ) WHERE service_id IS NULL`);

  const taskDashboardRows = db
    .prepare('SELECT id, blocks, dashboards FROM tasks')
    .all() as unknown as {
    id: number;
    blocks: string;
    dashboards: string;
  }[];
  for (const row of taskDashboardRows) {
    let parsed: unknown = null;
    try {
      parsed = JSON.parse(row.dashboards) as unknown;
    } catch {
      parsed = null;
    }
    if (Array.isArray(parsed) && parsed.length > 0) continue;
    let blocks: unknown = [];
    try {
      blocks = JSON.parse(row.blocks) as unknown;
    } catch {
      blocks = [];
    }
    db.prepare('UPDATE tasks SET dashboards = ? WHERE id = ?').run(
      JSON.stringify([
        {
          id: 'dashboard-1',
          name: 'Dashboard',
          blocks: Array.isArray(blocks) ? blocks : [],
        },
      ]),
      row.id,
    );
  }

  const dashboardNameRows = db
    .prepare('SELECT id, dashboards FROM tasks')
    .all() as unknown as { id: number; dashboards: string }[];
  for (const row of dashboardNameRows) {
    let dashboards: unknown = null;
    try {
      dashboards = JSON.parse(row.dashboards) as unknown;
    } catch {
      dashboards = null;
    }
    if (!Array.isArray(dashboards)) continue;
    let changed = false;
    const next = dashboards.map((dashboard) => {
      if (
        dashboard &&
        typeof dashboard === 'object' &&
        (dashboard as { name?: unknown }).name === 'Dashboard 1'
      ) {
        changed = true;
        return { ...(dashboard as object), name: 'Dashboard' };
      }
      return dashboard;
    });
    if (changed) {
      db.prepare('UPDATE tasks SET dashboards = ? WHERE id = ?').run(
        JSON.stringify(next),
        row.id,
      );
    }
  }

  const serviceColumns = db
    .prepare('PRAGMA table_info(service_catalog)')
    .all() as unknown as { name: string }[];
  if (!serviceColumns.some((column) => column.name === 'dashboards')) {
    db.exec(
      "ALTER TABLE service_catalog ADD COLUMN dashboards TEXT NOT NULL DEFAULT '[]'",
    );
  }
  const serviceRows = db
    .prepare('SELECT id, dashboards FROM service_catalog')
    .all() as unknown as { id: number; dashboards: string }[];
  for (const row of serviceRows) {
    let dashboards: unknown = null;
    try {
      dashboards = JSON.parse(row.dashboards) as unknown;
    } catch {
      dashboards = null;
    }
    if (Array.isArray(dashboards) && dashboards.length > 0) continue;
    db.prepare('UPDATE service_catalog SET dashboards = ? WHERE id = ?').run(
      JSON.stringify([
        { id: 'dashboard-1', name: 'Dashboard', blocks: [] },
      ]),
      row.id,
    );
  }

  const exampleVersion = db
    .prepare("SELECT value FROM app_settings WHERE key = 'tasks_example_version'")
    .get() as { value: string } | undefined;
  if (!exampleVersion || Number(exampleVersion.value) < EXAMPLE_TASK_VERSION) {
    const existing = db
      .prepare('SELECT id FROM tasks WHERE title = ? LIMIT 1')
      .get(EXAMPLE_TASK.title) as { id: number } | undefined;
    if (existing) {
      db.prepare(
        `UPDATE tasks
         SET description = ?, blocks = ?, dashboards = ?, jira_tickets = ?, prs = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
         WHERE id = ?`,
      ).run(
        EXAMPLE_TASK.description,
        JSON.stringify(EXAMPLE_TASK.blocks),
        JSON.stringify([
          { id: 'dashboard-1', name: 'Dashboard', blocks: EXAMPLE_TASK.blocks },
        ]),
        JSON.stringify(EXAMPLE_TASK.jiraTickets),
        JSON.stringify(EXAMPLE_TASK.prs),
        existing.id,
      );
    } else {
      const taskCount = db.prepare('SELECT COUNT(*) AS total FROM tasks').get() as
        | { total: number | bigint }
        | undefined;
      if (Number(taskCount?.total ?? 0) === 0) {
        db.prepare(
          'INSERT INTO tasks (title, description, blocks, dashboards, jira_tickets, prs) VALUES (?, ?, ?, ?, ?, ?)',
        ).run(
          EXAMPLE_TASK.title,
          EXAMPLE_TASK.description,
          JSON.stringify(EXAMPLE_TASK.blocks),
          JSON.stringify([
            { id: 'dashboard-1', name: 'Dashboard', blocks: EXAMPLE_TASK.blocks },
          ]),
          JSON.stringify(EXAMPLE_TASK.jiraTickets),
          JSON.stringify(EXAMPLE_TASK.prs),
        );
      }
    }
    db.prepare(
      "INSERT OR REPLACE INTO app_settings (profile_id, key, value) VALUES (1, 'tasks_example_version', ?)",
    ).run(String(EXAMPLE_TASK_VERSION));
  }

  const secondExampleSeeded = db
    .prepare("SELECT 1 FROM app_settings WHERE key = 'tasks_example_2_seeded'")
    .get();
  if (!secondExampleSeeded) {
    const existingSecond = db
      .prepare('SELECT id FROM tasks WHERE title = ? LIMIT 1')
      .get(EXAMPLE_TASK_2.title) as { id: number } | undefined;
    if (!existingSecond) {
      db.prepare(
        'INSERT INTO tasks (title, description, blocks, dashboards, jira_tickets, prs) VALUES (?, ?, ?, ?, ?, ?)',
      ).run(
        EXAMPLE_TASK_2.title,
        EXAMPLE_TASK_2.description,
        JSON.stringify(EXAMPLE_TASK_2.blocks),
        JSON.stringify([
          { id: 'dashboard-1', name: 'Dashboard', blocks: EXAMPLE_TASK_2.blocks },
        ]),
        JSON.stringify(EXAMPLE_TASK_2.jiraTickets),
        JSON.stringify(EXAMPLE_TASK_2.prs),
      );
    }
    db.prepare(
      "INSERT OR IGNORE INTO app_settings (profile_id, key, value) VALUES (1, 'tasks_example_2_seeded', '1')",
    ).run();
  }

  const exampleAssociationsSeeded = db
    .prepare(
      "SELECT 1 FROM app_settings WHERE key = 'tasks_example_associations_seeded'",
    )
    .get();
  if (!exampleAssociationsSeeded) {
    for (const example of [EXAMPLE_TASK, EXAMPLE_TASK_2]) {
      db.prepare(
        'UPDATE tasks SET jira_tickets = ?, prs = ? WHERE title = ?',
      ).run(
        JSON.stringify(example.jiraTickets),
        JSON.stringify(example.prs),
        example.title,
      );
    }
    db.prepare(
      "INSERT OR IGNORE INTO app_settings (profile_id, key, value) VALUES (1, 'tasks_example_associations_seeded', '1')",
    ).run();
  }

  // The file contains connection passwords: only the owner should read it.
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      fs.chmodSync(`${filePath}${suffix}`, 0o600);
    } catch {
      // the auxiliary file may not exist yet
    }
  }
}

export class ConfigError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.name = 'ConfigError';
    this.status = status;
  }
}

export type SettingsProfile = {
  id: number;
  name: string;
  color: string | null;
  isWork: boolean;
};

type SettingsProfileRow = {
  id: number;
  name: string;
  color: string | null;
  is_work: number;
};

function toSettingsProfile(row: SettingsProfileRow): SettingsProfile {
  return {
    id: row.id,
    name: row.name,
    color: row.color,
    isWork: row.is_work === 1,
  };
}

const DEFAULT_PROFILE_ID = 1;
export const ADMIN_PROFILE_ID = 0;
const profileContext = new AsyncLocalStorage<number>();
const adminReadContext = new AsyncLocalStorage<boolean>();
const adminWriteContext = new AsyncLocalStorage<boolean>();

function openDatabase(filePath: string): DatabaseSync {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  fs.closeSync(fs.openSync(filePath, 'a', 0o600));
  const database = new DatabaseSync(filePath);
  try {
    database.exec('PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
    database.exec('BEGIN IMMEDIATE');
    initializeDatabase(database, filePath);
    database.exec('COMMIT');
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}

const defaultDatabase = openDatabase(databasePath);
// The legacy database already contains all data for the first profile.
defaultDatabase.exec(`
  CREATE TABLE IF NOT EXISTS settings_profiles (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE
  );
`);
// Existing databases predate the per-profile colour.
const profileColumns = defaultDatabase
  .prepare('PRAGMA table_info(settings_profiles)')
  .all() as unknown as { name: string }[];
if (!profileColumns.some((column) => column.name === 'color')) {
  defaultDatabase.exec('ALTER TABLE settings_profiles ADD COLUMN color TEXT');
}
if (!profileColumns.some((column) => column.name === 'is_work')) {
  defaultDatabase.exec(
    'ALTER TABLE settings_profiles ADD COLUMN is_work INTEGER NOT NULL DEFAULT 0',
  );
}
// The default AWS profile setting is gone: the page always picks one.
defaultDatabase.prepare("DELETE FROM app_settings WHERE key = 'aws_profile'").run();
defaultDatabase.prepare(
  'INSERT INTO settings_profiles (id, name) VALUES (?, ?) ON CONFLICT(id) DO NOTHING',
).run(DEFAULT_PROFILE_ID, 'Invenco');
importProfileDatabases(defaultDatabase, databasePath);

// Cobalt was retired from the profile palette. Fold any saved profile onto
// the default blue instead of leaving it as an orphaned custom colour.
defaultDatabase
  .prepare("UPDATE settings_profiles SET color = '#4f46e5' WHERE lower(color) = '#60a5fa'")
  .run();

export function listSettingsProfiles(): SettingsProfile[] {
  const rows = defaultDatabase
    .prepare('SELECT id, name, color, is_work FROM settings_profiles ORDER BY id')
    .all() as unknown as SettingsProfileRow[];
  return rows.map(toSettingsProfile);
}

function profileColor(value: unknown): string | null {
  const raw = String(value ?? '').trim();
  if (!raw) return null;
  const lower = raw.toLowerCase();
  if (lower === 'mono') return 'mono';
  if (!/^#[0-9a-f]{6}$/i.test(raw)) {
    throw new ConfigError("Profile color must be a #rrggbb value or 'mono'.");
  }
  return lower;
}

export function createSettingsProfile(
  rawName: unknown,
  rawIsWork: unknown = false,
): SettingsProfile {
  const name = settingText(rawName, 'Profile name', 80);
  if (!name) throw new ConfigError('Profile name is required.');
  const isWork = rawIsWork === true || rawIsWork === 1 || rawIsWork === 'true' ? 1 : 0;
  const profile = defaultDatabase.prepare(
    'INSERT INTO settings_profiles (name, is_work) VALUES (?, ?) ON CONFLICT(name) DO NOTHING RETURNING id, name, color, is_work',
  ).get(name, isWork) as SettingsProfileRow | undefined;
  if (!profile) throw new ConfigError('A profile with that name already exists.', 409);
  return toSettingsProfile(profile);
}

export function updateSettingsProfile(
  id: number,
  input: { name?: unknown; color?: unknown; isWork?: unknown },
): SettingsProfile {
  const row = defaultDatabase
    .prepare('SELECT id, name, color, is_work FROM settings_profiles WHERE id = ?')
    .get(id) as SettingsProfileRow | undefined;
  if (!row) throw new ConfigError('Settings profile not found.', 404);
  const current = toSettingsProfile(row);

  const name = input.name === undefined ? current.name : settingText(input.name, 'Profile name', 80);
  if (!name) throw new ConfigError('Profile name is required.');
  const color = input.color === undefined ? current.color : profileColor(input.color);
  const isWork =
    input.isWork === undefined
      ? current.isWork
      : input.isWork === true || input.isWork === 1 || input.isWork === 'true';

  const updated = defaultDatabase
    .prepare(
      'UPDATE settings_profiles SET name = ?, color = ?, is_work = ? WHERE id = ? RETURNING id, name, color, is_work',
    )
    .get(name, color, isWork ? 1 : 0, id) as SettingsProfileRow | undefined;
  if (!updated) throw new ConfigError('A profile with that name already exists.', 409);
  return toSettingsProfile(updated);
}

export type ProfileExport = {
  version: 1;
  exportedAt: string;
  profile: { name: string; color: string | null; isWork: boolean };
  tables: Record<string, Record<string, unknown>[]>;
};

/** Everything that belongs to one profile, ready to move to another install. */
export function exportProfile(id: number): ProfileExport {
  const row = defaultDatabase
    .prepare('SELECT id, name, color, is_work FROM settings_profiles WHERE id = ?')
    .get(id) as SettingsProfileRow | undefined;
  if (!row) throw new ConfigError('Settings profile not found.', 404);
  const profile = toSettingsProfile(row);

  const tables: Record<string, Record<string, unknown>[]> = {};
  for (const table of PROFILE_TABLES) {
    tables[table] = defaultDatabase
      .prepare(`SELECT * FROM ${table} WHERE profile_id = ?`)
      .all(id) as unknown as Record<string, unknown>[];
  }

  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    profile: {
      name: profile.name,
      color: profile.color,
      isWork: profile.isWork,
    },
    tables,
  };
}

function uniqueProfileName(name: string): string {
  const base = name.slice(0, 70);
  let candidate = base;
  let index = 1;
  while (defaultDatabase.prepare('SELECT 1 FROM settings_profiles WHERE name = ?').get(candidate)) {
    index += 1;
    candidate = `${base} (imported${index > 2 ? ` ${index - 1}` : ''})`;
  }
  return candidate;
}

export function importProfile(raw: unknown): SettingsProfile {
  if (!raw || typeof raw !== 'object') throw new ConfigError('Invalid profile file.');
  const payload = raw as Partial<ProfileExport>;
  if (payload.version !== 1) throw new ConfigError('Unsupported profile file version.');
  const name = String(payload.profile?.name ?? '').trim();
  if (!name) throw new ConfigError('The profile file has no name.');
  const tables = payload.tables;
  if (!tables || typeof tables !== 'object') throw new ConfigError('The profile file has no data.');

  const created = createSettingsProfile(uniqueProfileName(name));
  defaultDatabase
    .prepare('UPDATE settings_profiles SET color = ?, is_work = ? WHERE id = ?')
    .run(
      profileColor(payload.profile?.color),
      payload.profile?.isWork === true ? 1 : 0,
      created.id,
    );

  defaultDatabase.exec('BEGIN IMMEDIATE');
  try {
    insertProfileRows(defaultDatabase, created.id, (table) => {
      const rows = (tables as Record<string, unknown>)[table];
      return Array.isArray(rows)
        ? (rows.filter((row) => row && typeof row === 'object') as Record<string, unknown>[])
        : [];
    });
    defaultDatabase.exec('COMMIT');
  } catch (err) {
    try {
      defaultDatabase.exec('ROLLBACK');
    } catch {
      // already rolled back
    }
    defaultDatabase.prepare('DELETE FROM settings_profiles WHERE id = ?').run(created.id);
    for (const table of PROFILE_TABLES) {
      defaultDatabase.prepare(`DELETE FROM ${table} WHERE profile_id = ?`).run(created.id);
    }
    throw err;
  }

  const saved = defaultDatabase
    .prepare('SELECT id, name, color, is_work FROM settings_profiles WHERE id = ?')
    .get(created.id) as SettingsProfileRow;
  return toSettingsProfile(saved);
}

export function deleteSettingsProfile(id: number): { ok: true } {
  if (id === DEFAULT_PROFILE_ID) {
    throw new ConfigError('The main profile cannot be deleted.', 400);
  }
  const exists = defaultDatabase
    .prepare('SELECT 1 FROM settings_profiles WHERE id = ?')
    .get(id);
  if (!exists) throw new ConfigError('Settings profile not found.', 404);

  // No foreign keys: remove the profile's rows explicitly. Global automations
  // stay available to the remaining profiles.
  for (const table of PROFILE_TABLES) {
    defaultDatabase.prepare(`DELETE FROM ${table} WHERE profile_id = ?`).run(id);
  }
  defaultDatabase.prepare('DELETE FROM settings_profiles WHERE id = ?').run(id);
  return { ok: true };
}

export function resolveSettingsProfileId(value?: string | null): number {
  if (value == null) return DEFAULT_PROFILE_ID;
  if (String(value).trim() === String(ADMIN_PROFILE_ID)) {
    return ADMIN_PROFILE_ID;
  }
  const id = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(id) || id < 1) {
    throw new ConfigError('Invalid settings profile.');
  }
  if (!defaultDatabase.prepare('SELECT 1 FROM settings_profiles WHERE id = ?').get(id)) {
    throw new ConfigError('Settings profile not found.', 404);
  }
  return id;
}

export function currentSettingsProfileId(): number {
  return profileContext.getStore() ?? DEFAULT_PROFILE_ID;
}

export function currentProfileReadsAll(): boolean {
  return adminReadContext.getStore() === true;
}

export function currentProfileAdminWrite(): boolean {
  return adminWriteContext.getStore() === true;
}

export function withSettingsProfile<T>(
  id: number,
  fn: () => T,
  readAll = false,
  adminWrite = false,
): T {
  return profileContext.run(id, () =>
    adminReadContext.run(readAll, () => adminWriteContext.run(adminWrite, fn)),
  );
}

export function currentDatabasePath(): string {
  return databasePath;
}

export function currentDatabase(): DatabaseSync {
  return defaultDatabase;
}

// Automations are shared by every profile: they run once, not once per profile.
const GLOBAL_TABLES = new Set([
  'automations',
  'automation_runs',
  'created_skills',
]);
const PROFILE_TABLES = Object.keys(TABLE_DEFINITIONS).filter(
  (table) => !GLOBAL_TABLES.has(table),
);

// Content lists an admin profile aggregates across all profiles. Settings,
// integrations and notification read states stay scoped to the write target.
const ADMIN_READ_TABLES = new Set([
  'tasks',
  'service_catalog',
  'db_connections',
  'redis_connections',
  'http_requests',
  'http_folders',
  'http_environments',
  'sql_queries',
  'sql_query_folders',
  'scratchpad_notes',
  'scratchpad_folders',
  'home_analyses',
  'github_review_documents',
  'github_review_comments',
  'github_review_sessions',
  'github_review_basic',
]);

// Repositories use the database selected for the current request.
const SCOPED_TABLES = PROFILE_TABLES;

/**
 * Every row of a profile table belongs to the active profile, so the filter is
 * added here instead of in ~60 queries. The id is an internal integer, never
 * user input, so it can be inlined without touching the caller's bindings.
 */
export function scopeSql(
  rawSql: string,
  profile: number,
  readAll = false,
  adminWrite = false,
): string {
  const sql = rawSql.trim();
  if (!/^(select|insert|update|delete)\b/i.test(sql)) return rawSql;
  if (/\bprofile_id\b/i.test(sql)) return rawSql;

  const table = SCOPED_TABLES.find((name) => new RegExp(`\\b${name}\\b`, 'i').test(sql));
  if (!table) return rawSql;
  const aggregateTable = ADMIN_READ_TABLES.has(table);
  if (aggregateTable && /^select\b/i.test(sql) && readAll) {
    return rawSql;
  }
  if (
    aggregateTable &&
    adminWrite &&
    /^(select|update|delete)\b/i.test(sql)
  ) {
    return rawSql;
  }

  if (/^insert\s+into/i.test(sql)) {
    const columns = /^insert\s+into\s+[\w"`]+\s*\(([^)]*)\)/i.exec(sql);
    if (!columns) return rawSql;
    let next = sql.replace(
      columns[0],
      columns[0].replace('(', `(profile_id, `),
    );
    const values = /\bvalues\s*\(/i.exec(next);
    if (values) {
      const at = (values.index ?? 0) + values[0].length;
      next = `${next.slice(0, at)}${profile}, ${next.slice(at)}`;
    } else {
      const select = /\bselect\b/i.exec(next);
      if (!select) return rawSql;
      const at = (select.index ?? 0) + select[0].length;
      next = `${next.slice(0, at)} ${profile},${next.slice(at)}`;
    }
    return next.replace(/on\s+conflict\s*\(([^)]*)\)/i, (match, keys: string) =>
      /\bprofile_id\b/i.test(keys) ? match : `ON CONFLICT(profile_id, ${keys})`,
    );
  }

  const where = /\bwhere\b/i.exec(sql);
  if (where) {
    const at = (where.index ?? 0) + where[0].length;
    return `${sql.slice(0, at)} profile_id = ${profile} AND${sql.slice(at)}`;
  }
  const tail = /\b(order\s+by|group\s+by|having|limit)\b/i.exec(sql);
  const at = tail?.index ?? sql.length;
  const suffix = sql.slice(at).trimEnd();
  return `${sql.slice(0, at).trimEnd()} WHERE profile_id = ${profile}${suffix ? ` ${suffix}` : ''}`;
}

const db = {
  prepare: (sql: string) =>
    currentDatabase().prepare(
      scopeSql(
        sql,
        currentSettingsProfileId(),
        currentProfileReadsAll(),
        currentProfileAdminWrite(),
      ),
    ),
  exec: (sql: string) => currentDatabase().exec(sql),
};

export type DbDriver = 'postgres' | 'mysql' | 'sqlite';

export type DbConnection = {
  id: number;
  name: string;
  driver: DbDriver;
  host: string | null;
  port: number | null;
  database: string | null;
  username: string | null;
  ssl: boolean;
  filePath: string | null;
  hasPassword: boolean;
  createdAt: string;
  updatedAt: string;
};

type ConnectionRow = {
  id: number;
  name: string;
  driver: DbDriver;
  host: string | null;
  port: number | null;
  dbname: string | null;
  username: string | null;
  password: string | null;
  ssl: number;
  file_path: string | null;
  created_at: string;
  updated_at: string;
};

type NormalizedConnection = {
  name: string;
  driver: DbDriver;
  host: string | null;
  port: number | null;
  database: string | null;
  username: string | null;
  password: string | null;
  ssl: boolean;
  filePath: string | null;
};

function asText(value: unknown, max = 300): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value).trim();
  return text ? text.slice(0, max) : null;
}

function asPassword(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return value.length > 0 ? value.slice(0, 500) : null;
}

function asBool(value: unknown): boolean {
  return value === true || value === 1 || value === '1' || value === 'true';
}

function normalizeConnection(raw: Record<string, unknown>): NormalizedConnection {
  const name = asText(raw.name, 80);
  if (!name) throw new ConfigError('Connection name is required.');

  const driver = raw.driver;
  if (driver !== 'postgres' && driver !== 'mysql' && driver !== 'sqlite') {
    throw new ConfigError('Driver must be postgres, mysql, or sqlite.');
  }

  if (driver === 'sqlite') {
    const filePath = asText(raw.filePath, 500);
    if (!filePath) throw new ConfigError('SQLite file path is required.');
    return {
      name,
      driver,
      host: null,
      port: null,
      database: null,
      username: null,
      password: null,
      ssl: false,
      filePath,
    };
  }

  const host = asText(raw.host, 255);
  if (!host) throw new ConfigError('Host is required.');

  const database = asText(raw.database, 255);
  if (!database) throw new ConfigError('Database name is required.');

  const defaultPort = driver === 'postgres' ? 5432 : 3306;
  const portValue = raw.port === undefined || raw.port === null || raw.port === '' ? defaultPort : Number(raw.port);
  if (!Number.isInteger(portValue) || portValue < 1 || portValue > 65535) {
    throw new ConfigError('Port must be a number between 1 and 65535.');
  }

  return {
    name,
    driver,
    host,
    port: portValue,
    database,
    username: asText(raw.username, 255),
    password: asPassword(raw.password),
    ssl: asBool(raw.ssl),
    filePath: null,
  };
}

function toPublic(row: ConnectionRow): DbConnection {
  return {
    id: row.id,
    name: row.name,
    driver: row.driver,
    host: row.host,
    port: row.port,
    database: row.dbname,
    username: row.username,
    ssl: row.ssl === 1,
    filePath: row.file_path,
    hasPassword: Boolean(row.password),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const selectColumns = `
  id, name, driver, host, port, dbname, username, password, ssl, file_path,
  created_at, updated_at
`;

function getRow(id: number): ConnectionRow | undefined {
  return db.prepare(`SELECT ${selectColumns} FROM db_connections WHERE id = ?`).get(id) as
    | ConnectionRow
    | undefined;
}

export function listConnections(): DbConnection[] {
  const rows = db
    .prepare(`SELECT ${selectColumns} FROM db_connections ORDER BY name COLLATE NOCASE`)
    .all() as unknown as ConnectionRow[];
  return rows.map(toPublic);
}

export function createConnection(raw: Record<string, unknown>): DbConnection {
  const input = normalizeConnection(raw);

  try {
    const result = db
      .prepare(
        `INSERT INTO db_connections
         (name, driver, host, port, dbname, username, password, ssl, file_path)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.name,
        input.driver,
        input.host,
        input.port,
        input.database,
        input.username,
        input.password,
        input.ssl ? 1 : 0,
        input.filePath,
      );

    const row = getRow(Number(result.lastInsertRowid));
    if (!row) throw new ConfigError('Could not read the newly created connection.', 500);
    return toPublic(row);
  } catch (err) {
    if (err instanceof Error && err.message.includes('UNIQUE constraint failed')) {
      throw new ConfigError('A connection with that name already exists.', 409);
    }
    throw err;
  }
}

export function updateConnection(id: number, raw: Record<string, unknown>): DbConnection {
  const existing = getRow(id);
  if (!existing) throw new ConfigError('Connection does not exist.', 404);

  const input = normalizeConnection(raw);
  const password = input.driver === 'sqlite' ? null : (input.password ?? existing.password);

  try {
    db.prepare(
      `UPDATE db_connections SET
         name = ?, driver = ?, host = ?, port = ?, dbname = ?, username = ?,
         password = ?, ssl = ?, file_path = ?, updated_at = datetime('now')
       WHERE id = ?`,
    ).run(
      input.name,
      input.driver,
      input.host,
      input.port,
      input.database,
      input.username,
      password,
      input.ssl ? 1 : 0,
      input.filePath,
      id,
    );

    const row = getRow(id);
    if (!row) throw new ConfigError('Could not read the updated connection.', 500);
    return toPublic(row);
  } catch (err) {
    if (err instanceof Error && err.message.includes('UNIQUE constraint failed')) {
      throw new ConfigError('A connection with that name already exists.', 409);
    }
    throw err;
  }
}

export function deleteConnection(id: number): void {
  const result = db.prepare('DELETE FROM db_connections WHERE id = ?').run(id);
  if (Number(result.changes) === 0) throw new ConfigError('Connection does not exist.', 404);
}

export function getConnectionForQuery(id: number): DbConnection & { password: string | null } {
  const row = getRow(id);
  if (!row) throw new ConfigError('Connection does not exist.', 404);
  return { ...toPublic(row), password: row.password };
}

export function getStorageInfo(): {
  databasePath: string;
  connections: number;
  redisConnections: number;
  services: number;
  httpEnvironments: number;
} {
  const sqlRow = db.prepare('SELECT COUNT(*) AS total FROM db_connections').get() as
    | { total: number | bigint }
    | undefined;
  const redisRow = db.prepare('SELECT COUNT(*) AS total FROM redis_connections').get() as
    | { total: number | bigint }
    | undefined;
  const servicesRow = db.prepare('SELECT COUNT(*) AS total FROM service_catalog').get() as
    | { total: number | bigint }
    | undefined;
  const envRow = db.prepare('SELECT COUNT(*) AS total FROM http_environments').get() as
    | { total: number | bigint }
    | undefined;
  return {
    databasePath: currentDatabasePath(),
    connections: Number(sqlRow?.total ?? 0),
    redisConnections: Number(redisRow?.total ?? 0),
    services: Number(servicesRow?.total ?? 0),
    httpEnvironments: Number(envRow?.total ?? 0),
  };
}

export type ScratchpadFolder = {
  id: number;
  name: string;
  parentId: number | null;
  createdAt: string;
  updatedAt: string;
};

export type ScratchpadNote = {
  id: number;
  title: string;
  preview: string;
  language: string;
  folderId: number | null;
  createdAt: string;
  updatedAt: string;
};

export type ScratchpadNoteDetail = ScratchpadNote & {
  content: string;
};

type ScratchpadFolderRow = {
  id: number;
  name: string;
  parent_id: number | null;
  created_at: string;
  updated_at: string;
};

type ScratchpadRow = {
  id: number;
  title: string;
  preview: string;
  language: string;
  folder_id: number | null;
  created_at: string;
  updated_at: string;
};

type ScratchpadDetailRow = ScratchpadRow & { content: string };

function toScratchpadFolder(row: ScratchpadFolderRow): ScratchpadFolder {
  return {
    id: row.id,
    name: row.name,
    parentId: row.parent_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function getScratchpadFolderRow(id: number): ScratchpadFolderRow | undefined {
  return db
    .prepare(
      'SELECT id, name, parent_id, created_at, updated_at FROM scratchpad_folders WHERE id = ?',
    )
    .get(id) as ScratchpadFolderRow | undefined;
}

export function listScratchpadFolders(): ScratchpadFolder[] {
  const rows = db
    .prepare(
      'SELECT id, name, parent_id, created_at, updated_at FROM scratchpad_folders ORDER BY name COLLATE NOCASE, id',
    )
    .all() as unknown as ScratchpadFolderRow[];
  return rows.map(toScratchpadFolder);
}

function scratchpadFolderParent(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const id = Number(raw);
  if (!Number.isInteger(id) || id < 1) throw new ConfigError('Invalid folder.');
  if (!getScratchpadFolderRow(id)) throw new ConfigError('Folder does not exist.', 404);
  return id;
}

function scratchpadFolderName(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (!name) throw new ConfigError('Folder name is required.');
  return name.slice(0, 100);
}

function scratchpadDescendantIds(id: number): Set<number> {
  const folders = listScratchpadFolders();
  const ids = new Set<number>([id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const folder of folders) {
      if (folder.parentId !== null && ids.has(folder.parentId) && !ids.has(folder.id)) {
        ids.add(folder.id);
        changed = true;
      }
    }
  }
  return ids;
}

export function createScratchpadFolder(raw: Record<string, unknown>): ScratchpadFolder {
  const name = scratchpadFolderName(raw.name);
  const parentId = scratchpadFolderParent(raw.parentId);
  const result = db
    .prepare('INSERT INTO scratchpad_folders (name, parent_id) VALUES (?, ?)')
    .run(name, parentId);
  const row = getScratchpadFolderRow(Number(result.lastInsertRowid));
  if (!row) throw new ConfigError('Could not read the created folder.', 500);
  return toScratchpadFolder(row);
}

export function updateScratchpadFolder(
  id: number,
  raw: Record<string, unknown>,
): ScratchpadFolder {
  const existing = getScratchpadFolderRow(id);
  if (!existing) throw new ConfigError('Folder does not exist.', 404);
  const name = raw.name === undefined ? existing.name : scratchpadFolderName(raw.name);
  const parentId =
    raw.parentId === undefined ? existing.parent_id : scratchpadFolderParent(raw.parentId);
  if (parentId !== null && (parentId === id || scratchpadDescendantIds(id).has(parentId))) {
    throw new ConfigError('You cannot move a folder inside itself.');
  }
  db.prepare(
    `UPDATE scratchpad_folders SET name = ?, parent_id = ?,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`,
  ).run(name, parentId, id);
  const row = getScratchpadFolderRow(id);
  if (!row) throw new ConfigError('Could not read the updated folder.', 500);
  return toScratchpadFolder(row);
}

export function deleteScratchpadFolder(id: number): void {
  if (!getScratchpadFolderRow(id)) throw new ConfigError('Folder does not exist.', 404);
  const ids = [...scratchpadDescendantIds(id)];
  const placeholders = ids.map(() => '?').join(', ');
  db.prepare(`DELETE FROM scratchpad_notes WHERE folder_id IN (${placeholders})`).run(...ids);
  db.prepare(`DELETE FROM scratchpad_folders WHERE id IN (${placeholders})`).run(...ids);
}

function toNote(row: ScratchpadRow): ScratchpadNote {
  return {
    id: row.id,
    title: row.title,
    preview: row.preview.replace(/\s+/g, ' ').trim(),
    language: row.language,
    folderId: row.folder_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toNoteDetail(row: ScratchpadDetailRow): ScratchpadNoteDetail {
  return { ...toNote(row), content: row.content };
}

const noteListSelect = `
  id, title, substr(content, 1, 240) AS preview, language, folder_id, created_at, updated_at
`;

export function listScratchpadNotes(): ScratchpadNote[] {
  const rows = db
    .prepare(
      `SELECT ${noteListSelect} FROM scratchpad_notes ORDER BY updated_at DESC, id DESC`,
    )
    .all() as unknown as ScratchpadRow[];
  return rows.map(toNote);
}

export function getScratchpadNote(id: number): ScratchpadNoteDetail {
  const row = db
    .prepare(
      `SELECT id, title, content, substr(content, 1, 240) AS preview,
              language, folder_id, created_at, updated_at
       FROM scratchpad_notes WHERE id = ?`,
    )
    .get(id) as ScratchpadDetailRow | undefined;
  if (!row) throw new ConfigError('Note does not exist.', 404);
  return toNoteDetail(row);
}

const NOTE_LANGUAGES = [
  'markdown',
  'text',
  'javascript',
  'typescript',
  'python',
  'sql',
  'json',
  'html',
  'css',
  'yaml',
  'bash',
];

function validateNoteInput(
  title: unknown,
  content: unknown,
  rawFolderId: unknown,
  rawLanguage: unknown,
): { title: string; content: string; folderId: number | null; language: string } {
  if (typeof title !== 'string') throw new ConfigError('Title must be text.');
  if (typeof content !== 'string') throw new ConfigError('Content must be text.');
  if (title.length > 200) throw new ConfigError('Title cannot exceed 200 characters.');
  if (content.length > 1_000_000) throw new ConfigError('Note cannot exceed 1 MB.');
  const language = typeof rawLanguage === 'string' && NOTE_LANGUAGES.includes(rawLanguage)
    ? rawLanguage
    : 'markdown';
  return {
    title,
    content,
    folderId: scratchpadFolderParent(rawFolderId),
    language,
  };
}

export function createScratchpadNote(
  rawTitle: unknown = '',
  rawContent: unknown = '',
  rawFolderId: unknown = null,
  rawLanguage: unknown = 'markdown',
): ScratchpadNoteDetail {
  const { title, content, folderId, language } = validateNoteInput(
    rawTitle,
    rawContent,
    rawFolderId,
    rawLanguage,
  );
  const result = db
    .prepare(
      'INSERT INTO scratchpad_notes (title, content, folder_id, language) VALUES (?, ?, ?, ?)',
    )
    .run(title, content, folderId, language);
  return getScratchpadNote(Number(result.lastInsertRowid));
}

export function updateScratchpadNote(
  id: number,
  rawTitle: unknown,
  rawContent: unknown,
  rawFolderId: unknown = null,
  rawLanguage: unknown = 'markdown',
): ScratchpadNoteDetail {
  getScratchpadNote(id);
  const { title, content, folderId, language } = validateNoteInput(
    rawTitle,
    rawContent,
    rawFolderId,
    rawLanguage,
  );
  db.prepare(
    `UPDATE scratchpad_notes SET
       title = ?, content = ?, folder_id = ?, language = ?,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`,
  ).run(title, content, folderId, language, id);
  return getScratchpadNote(id);
}

export function deleteScratchpadNote(id: number): void {
  const result = db.prepare('DELETE FROM scratchpad_notes WHERE id = ?').run(id);
  if (Number(result.changes) === 0) throw new ConfigError('Note does not exist.', 404);
}

export type HttpHeader = { key: string; value: string };

export type HttpFolder = {
  id: number;
  name: string;
  parentId: number | null;
  createdAt: string;
  updatedAt: string;
};

export type SavedHttpRequestSummary = {
  id: number;
  name: string;
  method: string;
  url: string;
  folderId: number | null;
  updatedAt: string;
};

export type SavedHttpRequest = SavedHttpRequestSummary & {
  headers: HttpHeader[];
  body: string;
  createdAt: string;
};

const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

type HttpFolderRow = {
  id: number;
  name: string;
  parent_id: number | null;
  created_at: string;
  updated_at: string;
};

type HttpRequestRow = {
  id: number;
  name: string;
  method: string;
  url: string;
  headers: string;
  body: string;
  folder_id: number | null;
  created_at: string;
  updated_at: string;
};

function toFolder(row: HttpFolderRow): HttpFolder {
  return {
    id: row.id,
    name: row.name,
    parentId: row.parent_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listHttpFolders(): HttpFolder[] {
  const rows = db
    .prepare(
      'SELECT id, name, parent_id, created_at, updated_at FROM http_folders ORDER BY name COLLATE NOCASE, id',
    )
    .all() as unknown as HttpFolderRow[];
  return rows.map(toFolder);
}

function getFolderRow(id: number): HttpFolderRow | undefined {
  return db
    .prepare('SELECT id, name, parent_id, created_at, updated_at FROM http_folders WHERE id = ?')
    .get(id) as HttpFolderRow | undefined;
}

function folderExists(id: number): boolean {
  return Boolean(db.prepare('SELECT 1 FROM http_folders WHERE id = ?').get(id));
}

function parentValue(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const id = Number(raw);
  if (!Number.isInteger(id) || id < 1) throw new ConfigError('Invalid folder.');
  if (!folderExists(id)) throw new ConfigError('Folder does not exist.', 404);
  return id;
}

function folderName(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (!name) throw new ConfigError('Folder name is required.');
  return name.slice(0, 100);
}

function descendantIds(id: number): Set<number> {
  const folders = listHttpFolders();
  const ids = new Set<number>([id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const folder of folders) {
      if (folder.parentId !== null && ids.has(folder.parentId) && !ids.has(folder.id)) {
        ids.add(folder.id);
        changed = true;
      }
    }
  }
  return ids;
}

export function createHttpFolder(raw: Record<string, unknown>): HttpFolder {
  const name = folderName(raw.name);
  const parentId = parentValue(raw.parentId);
  const result = db
    .prepare('INSERT INTO http_folders (name, parent_id) VALUES (?, ?)')
    .run(name, parentId);
  const row = getFolderRow(Number(result.lastInsertRowid));
  if (!row) throw new ConfigError('Could not read the created folder.', 500);
  return toFolder(row);
}

export function updateHttpFolder(id: number, raw: Record<string, unknown>): HttpFolder {
  const existing = getFolderRow(id);
  if (!existing) throw new ConfigError('Folder does not exist.', 404);

  const name = raw.name === undefined ? existing.name : folderName(raw.name);
  const parentId = raw.parentId === undefined ? existing.parent_id : parentValue(raw.parentId);

  if (parentId !== null) {
    if (parentId === id || descendantIds(id).has(parentId)) {
      throw new ConfigError('You cannot move a folder inside itself.');
    }
  }

  db.prepare(
    `UPDATE http_folders SET name = ?, parent_id = ?,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`,
  ).run(name, parentId, id);
  const row = getFolderRow(id);
  if (!row) throw new ConfigError('Could not read the updated folder.', 500);
  return toFolder(row);
}

export function deleteHttpFolder(id: number): void {
  if (!getFolderRow(id)) throw new ConfigError('Folder does not exist.', 404);
  const ids = [...descendantIds(id)];
  const placeholders = ids.map(() => '?').join(', ');
  db.prepare(`DELETE FROM http_requests WHERE folder_id IN (${placeholders})`).run(...ids);
  db.prepare(`DELETE FROM http_folders WHERE id IN (${placeholders})`).run(...ids);
}

export function duplicateHttpFolder(id: number): HttpFolder {
  const source = getFolderRow(id);
  if (!source) throw new ConfigError('Folder does not exist.', 404);

  const allFolders = db
    .prepare('SELECT id, name, parent_id, created_at, updated_at FROM http_folders')
    .all() as unknown as HttpFolderRow[];
  const allRequests = db
    .prepare('SELECT id, name, method, url, headers, body, folder_id, created_at, updated_at FROM http_requests')
    .all() as unknown as HttpRequestRow[];

  const insertFolder = db.prepare('INSERT INTO http_folders (name, parent_id) VALUES (?, ?)');
  const insertRequest = db.prepare(
    'INSERT INTO http_requests (name, method, url, headers, body, folder_id) VALUES (?, ?, ?, ?, ?, ?)',
  );

  const clone = (folderId: number, parentId: number | null, root: boolean): number => {
    const folder = allFolders.find((item) => item.id === folderId);
    if (!folder) throw new ConfigError('Folder does not exist.', 404);
    const name = root ? `${folder.name} (copy)`.slice(0, 100) : folder.name;
    const result = insertFolder.run(name, parentId);
    const newId = Number(result.lastInsertRowid);

    for (const request of allRequests.filter((item) => item.folder_id === folderId)) {
      insertRequest.run(
        request.name,
        request.method,
        request.url,
        request.headers,
        request.body,
        newId,
      );
    }

    for (const child of allFolders.filter((item) => item.parent_id === folderId)) {
      clone(child.id, newId, false);
    }
    return newId;
  };

  let newId: number;
  try {
    db.exec('BEGIN');
    newId = clone(id, source.parent_id, true);
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // the transaction is already closed
    }
    throw err;
  }

  const created = getFolderRow(newId);
  if (!created) throw new ConfigError('Could not read the duplicated folder.', 500);
  return toFolder(created);
}

function parseStoredHeaders(raw: string): HttpHeader[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is { key: string; value: string } =>
        Boolean(item) && typeof item === 'object' && 'key' in item && 'value' in item,
      )
      .map((item) => ({ key: String(item.key), value: String(item.value) }));
  } catch {
    return [];
  }
}

function normalizeHttpRequest(raw: Record<string, unknown>): {
  name: string;
  method: string;
  url: string;
  headers: HttpHeader[];
  body: string;
  folderId: number | null;
} {
  const method = String(raw.method ?? 'GET').toUpperCase();
  if (!HTTP_METHODS.includes(method)) throw new ConfigError('Invalid HTTP method.');

  const url = typeof raw.url === 'string' ? raw.url.trim() : '';
  if (!url) throw new ConfigError('URL is required.');
  if (url.length > 2048) throw new ConfigError('URL is too long.');
  const hasTemplateVar = /\{\{[^}]+\}\}/.test(url);
  if (!hasTemplateVar) {
    try {
      const parsed = new URL(url);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error('protocol');
      }
    } catch {
      throw new ConfigError('URL must be http or https.');
    }
  }

  const headers: HttpHeader[] = [];
  if (Array.isArray(raw.headers)) {
    for (const item of raw.headers) {
      if (!item || typeof item !== 'object') continue;
      const key = String((item as { key?: unknown }).key ?? '').trim();
      const value = String((item as { value?: unknown }).value ?? '');
      if (!key) continue;
      headers.push({ key: key.slice(0, 200), value: value.slice(0, 4000) });
      if (headers.length >= 100) break;
    }
  }

  const body = typeof raw.body === 'string' ? raw.body : '';
  if (body.length > 1_000_000) throw new ConfigError('Body cannot exceed 1 MB.');

  const name = String(raw.name ?? '').trim().slice(0, 200) || `${method} ${url}`.slice(0, 200);
  const folderId = parentValue(raw.folderId);

  return { name, method, url, headers, body, folderId };
}

function toHttpSummary(row: HttpRequestRow): SavedHttpRequestSummary {
  return {
    id: row.id,
    name: row.name,
    method: row.method,
    url: row.url,
    folderId: row.folder_id,
    updatedAt: row.updated_at,
  };
}

function toHttpDetail(row: HttpRequestRow): SavedHttpRequest {
  return {
    ...toHttpSummary(row),
    headers: parseStoredHeaders(row.headers),
    body: row.body,
    createdAt: row.created_at,
  };
}

const httpSelect = `
  id, name, method, url, headers, body, folder_id, created_at, updated_at
`;

export function listHttpRequests(): SavedHttpRequestSummary[] {
  const rows = db
    .prepare(
      `SELECT ${httpSelect} FROM http_requests ORDER BY updated_at DESC, id DESC`,
    )
    .all() as unknown as HttpRequestRow[];
  return rows.map(toHttpSummary);
}

export function getHttpRequest(id: number): SavedHttpRequest {
  const row = db
    .prepare(`SELECT ${httpSelect} FROM http_requests WHERE id = ?`)
    .get(id) as HttpRequestRow | undefined;
  if (!row) throw new ConfigError('Request does not exist.', 404);
  return toHttpDetail(row);
}

export function createHttpRequest(raw: Record<string, unknown>): SavedHttpRequest {
  const input = normalizeHttpRequest(raw);
  const result = db
    .prepare(
      `INSERT INTO http_requests (name, method, url, headers, body, folder_id)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(
      input.name,
      input.method,
      input.url,
      JSON.stringify(input.headers),
      input.body,
      input.folderId,
    );
  return getHttpRequest(Number(result.lastInsertRowid));
}

export function updateHttpRequest(id: number, raw: Record<string, unknown>): SavedHttpRequest {
  getHttpRequest(id);
  const input = normalizeHttpRequest(raw);
  db.prepare(
    `UPDATE http_requests SET
       name = ?, method = ?, url = ?, headers = ?, body = ?, folder_id = ?,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`,
  ).run(
    input.name,
    input.method,
    input.url,
    JSON.stringify(input.headers),
    input.body,
    input.folderId,
    id,
  );
  return getHttpRequest(id);
}

export function deleteHttpRequest(id: number): void {
  const result = db.prepare('DELETE FROM http_requests WHERE id = ?').run(id);
  if (Number(result.changes) === 0) throw new ConfigError('Request does not exist.', 404);
}

export function duplicateHttpRequest(id: number): SavedHttpRequest {
  const source = getHttpRequest(id);
  return createHttpRequest({
    name: `${source.name} (copy)`.slice(0, 200),
    method: source.method,
    url: source.url,
    headers: source.headers,
    body: source.body,
    folderId: source.folderId,
  });
}


export type SqlQueryFolder = {
  id: number;
  name: string;
  parentId: number | null;
  createdAt: string;
  updatedAt: string;
};

export type SavedSqlQuerySummary = {
  id: number;
  name: string;
  connectionKey: string;
  folderId: number | null;
  updatedAt: string;
};

export type SavedSqlQuery = SavedSqlQuerySummary & {
  query: string;
  createdAt: string;
};

type SqlQueryFolderRow = {
  id: number;
  name: string;
  parent_id: number | null;
  created_at: string;
  updated_at: string;
};

type SqlQueryRow = {
  id: number;
  name: string;
  query: string;
  connection_key: string;
  folder_id: number | null;
  created_at: string;
  updated_at: string;
};

function toSqlFolder(row: SqlQueryFolderRow): SqlQueryFolder {
  return {
    id: row.id,
    name: row.name,
    parentId: row.parent_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function getSqlFolderRow(id: number): SqlQueryFolderRow | undefined {
  return db
    .prepare(
      'SELECT id, name, parent_id, created_at, updated_at FROM sql_query_folders WHERE id = ?',
    )
    .get(id) as SqlQueryFolderRow | undefined;
}

export function listSqlQueryFolders(): SqlQueryFolder[] {
  const rows = db
    .prepare(
      'SELECT id, name, parent_id, created_at, updated_at FROM sql_query_folders ORDER BY name COLLATE NOCASE, id',
    )
    .all() as unknown as SqlQueryFolderRow[];
  return rows.map(toSqlFolder);
}

function sqlFolderParent(raw: unknown): number | null {
  if (raw === undefined || raw === null || raw === '') return null;
  const id = Number(raw);
  if (!Number.isInteger(id) || id < 1) throw new ConfigError('Invalid folder.');
  if (!getSqlFolderRow(id)) throw new ConfigError('Folder does not exist.', 404);
  return id;
}

function sqlFolderName(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (!name) throw new ConfigError('Folder name is required.');
  return name.slice(0, 100);
}

function sqlDescendantIds(id: number): Set<number> {
  const folders = listSqlQueryFolders();
  const ids = new Set<number>([id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const folder of folders) {
      if (folder.parentId !== null && ids.has(folder.parentId) && !ids.has(folder.id)) {
        ids.add(folder.id);
        changed = true;
      }
    }
  }
  return ids;
}

export function createSqlQueryFolder(raw: Record<string, unknown>): SqlQueryFolder {
  const name = sqlFolderName(raw.name);
  const parentId = sqlFolderParent(raw.parentId);
  const result = db
    .prepare('INSERT INTO sql_query_folders (name, parent_id) VALUES (?, ?)')
    .run(name, parentId);
  const row = getSqlFolderRow(Number(result.lastInsertRowid));
  if (!row) throw new ConfigError('Could not read the created folder.', 500);
  return toSqlFolder(row);
}

export function updateSqlQueryFolder(id: number, raw: Record<string, unknown>): SqlQueryFolder {
  const existing = getSqlFolderRow(id);
  if (!existing) throw new ConfigError('Folder does not exist.', 404);
  const name = raw.name === undefined ? existing.name : sqlFolderName(raw.name);
  const parentId = raw.parentId === undefined ? existing.parent_id : sqlFolderParent(raw.parentId);
  if (parentId !== null && (parentId === id || sqlDescendantIds(id).has(parentId))) {
    throw new ConfigError('You cannot move a folder inside itself.');
  }
  db.prepare(
    `UPDATE sql_query_folders SET name = ?, parent_id = ?,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`,
  ).run(name, parentId, id);
  const row = getSqlFolderRow(id);
  if (!row) throw new ConfigError('Could not read the updated folder.', 500);
  return toSqlFolder(row);
}

export function deleteSqlQueryFolder(id: number): void {
  if (!getSqlFolderRow(id)) throw new ConfigError('Folder does not exist.', 404);
  const ids = [...sqlDescendantIds(id)];
  const placeholders = ids.map(() => '?').join(', ');
  db.prepare(`DELETE FROM sql_queries WHERE folder_id IN (${placeholders})`).run(...ids);
  db.prepare(`DELETE FROM sql_query_folders WHERE id IN (${placeholders})`).run(...ids);
}

export function duplicateSqlQueryFolder(id: number): SqlQueryFolder {
  const source = getSqlFolderRow(id);
  if (!source) throw new ConfigError('Folder does not exist.', 404);
  const allFolders = db
    .prepare('SELECT id, name, parent_id, created_at, updated_at FROM sql_query_folders')
    .all() as unknown as SqlQueryFolderRow[];
  const allQueries = db
    .prepare('SELECT id, name, query, connection_key, folder_id, created_at, updated_at FROM sql_queries')
    .all() as unknown as SqlQueryRow[];
  const insertFolder = db.prepare('INSERT INTO sql_query_folders (name, parent_id) VALUES (?, ?)');
  const insertQuery = db.prepare(
    'INSERT INTO sql_queries (name, query, connection_key, folder_id) VALUES (?, ?, ?, ?)',
  );

  const clone = (folderId: number, parentId: number | null, root: boolean): number => {
    const folder = allFolders.find((item) => item.id === folderId);
    if (!folder) throw new ConfigError('Folder does not exist.', 404);
    const name = root ? `${folder.name} (copy)`.slice(0, 100) : folder.name;
    const result = insertFolder.run(name, parentId);
    const newId = Number(result.lastInsertRowid);
    for (const query of allQueries.filter((item) => item.folder_id === folderId)) {
      insertQuery.run(query.name, query.query, query.connection_key, newId);
    }
    for (const child of allFolders.filter((item) => item.parent_id === folderId)) {
      clone(child.id, newId, false);
    }
    return newId;
  };

  let newId: number;
  try {
    db.exec('BEGIN');
    newId = clone(id, source.parent_id, true);
    db.exec('COMMIT');
  } catch (err) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // already closed
    }
    throw err;
  }
  const created = getSqlFolderRow(newId);
  if (!created) throw new ConfigError('Could not read the duplicated folder.', 500);
  return toSqlFolder(created);
}

function normalizeSqlQuery(raw: Record<string, unknown>): {
  name: string;
  query: string;
  connectionKey: string;
  folderId: number | null;
} {
  const query = typeof raw.query === 'string' ? raw.query : '';
  if (!query.trim()) throw new ConfigError('Query is required.');
  if (query.length > 1_000_000) throw new ConfigError('Query cannot exceed 1 MB.');
  const name = String(raw.name ?? '').trim().slice(0, 200) || query.trim().slice(0, 80);
  const connectionKey = String(raw.connectionKey ?? 'config').slice(0, 50) || 'config';
  const folderId = sqlFolderParent(raw.folderId);
  return { name, query, connectionKey, folderId };
}

function toSqlSummary(row: SqlQueryRow): SavedSqlQuerySummary {
  return {
    id: row.id,
    name: row.name,
    connectionKey: row.connection_key,
    folderId: row.folder_id,
    updatedAt: row.updated_at,
  };
}

function toSqlDetail(row: SqlQueryRow): SavedSqlQuery {
  return { ...toSqlSummary(row), query: row.query, createdAt: row.created_at };
}

const sqlQuerySelect = `
  id, name, query, connection_key, folder_id, created_at, updated_at
`;

export function listSqlQueries(): SavedSqlQuerySummary[] {
  const rows = db
    .prepare(`SELECT ${sqlQuerySelect} FROM sql_queries ORDER BY updated_at DESC, id DESC`)
    .all() as unknown as SqlQueryRow[];
  return rows.map(toSqlSummary);
}

export function getSqlQuery(id: number): SavedSqlQuery {
  const row = db
    .prepare(`SELECT ${sqlQuerySelect} FROM sql_queries WHERE id = ?`)
    .get(id) as SqlQueryRow | undefined;
  if (!row) throw new ConfigError('Query does not exist.', 404);
  return toSqlDetail(row);
}

export function createSqlQuery(raw: Record<string, unknown>): SavedSqlQuery {
  const input = normalizeSqlQuery(raw);
  const result = db
    .prepare(
      'INSERT INTO sql_queries (name, query, connection_key, folder_id) VALUES (?, ?, ?, ?)',
    )
    .run(input.name, input.query, input.connectionKey, input.folderId);
  return getSqlQuery(Number(result.lastInsertRowid));
}

export function updateSqlQuery(id: number, raw: Record<string, unknown>): SavedSqlQuery {
  getSqlQuery(id);
  const input = normalizeSqlQuery(raw);
  db.prepare(
    `UPDATE sql_queries SET name = ?, query = ?, connection_key = ?, folder_id = ?,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`,
  ).run(input.name, input.query, input.connectionKey, input.folderId, id);
  return getSqlQuery(id);
}

export function deleteSqlQuery(id: number): void {
  const result = db.prepare('DELETE FROM sql_queries WHERE id = ?').run(id);
  if (Number(result.changes) === 0) throw new ConfigError('Query does not exist.', 404);
}

export function duplicateSqlQuery(id: number): SavedSqlQuery {
  const source = getSqlQuery(id);
  return createSqlQuery({
    name: `${source.name} (copy)`.slice(0, 200),
    query: source.query,
    connectionKey: source.connectionKey,
    folderId: source.folderId,
  });
}


// -------------------------------------------------------- HTTP Environments

export type HttpEnvVariable = {
  key: string;
  value: string;
  enabled: boolean;
  secret: boolean;
};

export type HttpEnvironment = {
  id: number;
  name: string;
  variables: HttpEnvVariable[];
  createdAt: string;
  updatedAt: string;
};

type HttpEnvironmentRow = {
  id: number;
  name: string;
  variables: string;
  created_at: string;
  updated_at: string;
};

function parseEnvVariables(raw: string): HttpEnvVariable[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .map((item) => ({
        key: String(item.key ?? '').trim(),
        value: String(item.value ?? ''),
        enabled: item.enabled !== false,
        secret: item.secret === true,
      }))
      .filter((item) => item.key.length > 0);
  } catch {
    return [];
  }
}

function normalizeHttpEnvironment(raw: Record<string, unknown>): {
  name: string;
  variables: HttpEnvVariable[];
} {
  const name = asText(raw.name, 80);
  if (!name) throw new ConfigError('Environment name is required.');

  const variables: HttpEnvVariable[] = [];
  if (Array.isArray(raw.variables)) {
    for (const item of raw.variables) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const key = String(obj.key ?? '').trim();
      if (!key) continue;
      variables.push({
        key: key.slice(0, 120),
        value: String(obj.value ?? '').slice(0, 8000),
        enabled: obj.enabled !== false,
        secret: obj.secret === true,
      });
      if (variables.length >= 200) break;
    }
  }

  return { name, variables };
}

function toHttpEnvironment(row: HttpEnvironmentRow): HttpEnvironment {
  return {
    id: row.id,
    name: row.name,
    variables: parseEnvVariables(row.variables),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listHttpEnvironments(): HttpEnvironment[] {
  const rows = db
    .prepare(
      'SELECT id, name, variables, created_at, updated_at FROM http_environments ORDER BY name COLLATE NOCASE, id',
    )
    .all() as unknown as HttpEnvironmentRow[];
  return rows.map(toHttpEnvironment);
}

export function getHttpEnvironment(id: number): HttpEnvironment {
  const row = db
    .prepare('SELECT id, name, variables, created_at, updated_at FROM http_environments WHERE id = ?')
    .get(id) as HttpEnvironmentRow | undefined;
  if (!row) throw new ConfigError('Environment does not exist.', 404);
  return toHttpEnvironment(row);
}

export function createHttpEnvironment(raw: Record<string, unknown>): HttpEnvironment {
  const input = normalizeHttpEnvironment(raw);
  try {
    const result = db
      .prepare('INSERT INTO http_environments (name, variables) VALUES (?, ?)')
      .run(input.name, JSON.stringify(input.variables));
    return getHttpEnvironment(Number(result.lastInsertRowid));
  } catch (err) {
    if (err instanceof Error && err.message.includes('UNIQUE constraint failed')) {
      throw new ConfigError('An environment with that name already exists.', 409);
    }
    throw err;
  }
}

export function updateHttpEnvironment(id: number, raw: Record<string, unknown>): HttpEnvironment {
  getHttpEnvironment(id);
  const input = normalizeHttpEnvironment(raw);
  try {
    db.prepare(
      `UPDATE http_environments SET
         name = ?, variables = ?,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?`,
    ).run(input.name, JSON.stringify(input.variables), id);
    return getHttpEnvironment(id);
  } catch (err) {
    if (err instanceof Error && err.message.includes('UNIQUE constraint failed')) {
      throw new ConfigError('An environment with that name already exists.', 409);
    }
    throw err;
  }
}

export function deleteHttpEnvironment(id: number): void {
  const result = db.prepare('DELETE FROM http_environments WHERE id = ?').run(id);
  if (Number(result.changes) === 0) throw new ConfigError('Environment does not exist.', 404);
}

// -------------------------------------------------------- Redis Connections

export type RedisConnection = {
  id: number;
  name: string;
  host: string;
  port: number;
  db: number;
  username: string | null;
  tls: boolean;
  readOnly: boolean;
  hasPassword: boolean;
  createdAt: string;
  updatedAt: string;
};

type RedisConnectionRow = {
  id: number;
  name: string;
  host: string;
  port: number;
  db: number;
  username: string | null;
  password: string | null;
  tls: number;
  read_only: number;
  created_at: string;
  updated_at: string;
};

function toPublicRedis(row: RedisConnectionRow): RedisConnection {
  return {
    id: row.id,
    name: row.name,
    host: row.host,
    port: row.port,
    db: row.db,
    username: row.username,
    tls: row.tls === 1,
    readOnly: row.read_only === 1,
    hasPassword: Boolean(row.password),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function normalizeRedisConnection(raw: Record<string, unknown>): {
  name: string;
  host: string;
  port: number;
  db: number;
  username: string | null;
  password: string | null;
  tls: boolean;
  readOnly: boolean;
} {
  const name = asText(raw.name, 80);
  if (!name) throw new ConfigError('Connection name is required.');

  const host = asText(raw.host, 255);
  if (!host) throw new ConfigError('Host is required.');

  const portValue =
    raw.port === undefined || raw.port === null || raw.port === '' ? 6379 : Number(raw.port);
  if (!Number.isInteger(portValue) || portValue < 1 || portValue > 65535) {
    throw new ConfigError('Port must be a number between 1 and 65535.');
  }

  const dbValue =
    raw.db === undefined || raw.db === null || raw.db === '' ? 0 : Number(raw.db);
  if (!Number.isInteger(dbValue) || dbValue < 0 || dbValue > 128) {
    throw new ConfigError('Database index must be an integer between 0 and 128.');
  }

  return {
    name,
    host,
    port: portValue,
    db: dbValue,
    username: asText(raw.username, 255),
    password: asPassword(raw.password),
    tls: asBool(raw.tls),
    readOnly: asBool(raw.readOnly),
  };
}

const redisSelect = `
  id, name, host, port, db, username, password, tls, read_only, created_at, updated_at
`;

function getRedisRow(id: number): RedisConnectionRow | undefined {
  return db.prepare(`SELECT ${redisSelect} FROM redis_connections WHERE id = ?`).get(id) as
    | RedisConnectionRow
    | undefined;
}

export function listRedisConnections(): RedisConnection[] {
  const rows = db
    .prepare(`SELECT ${redisSelect} FROM redis_connections ORDER BY name COLLATE NOCASE`)
    .all() as unknown as RedisConnectionRow[];
  return rows.map(toPublicRedis);
}

export function createRedisConnection(raw: Record<string, unknown>): RedisConnection {
  const input = normalizeRedisConnection(raw);
  try {
    const result = db
      .prepare(
        `INSERT INTO redis_connections
         (name, host, port, db, username, password, tls, read_only)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.name,
        input.host,
        input.port,
        input.db,
        input.username,
        input.password,
        input.tls ? 1 : 0,
        input.readOnly ? 1 : 0,
      );
    const row = getRedisRow(Number(result.lastInsertRowid));
    if (!row) throw new ConfigError('Could not read the created Redis connection.', 500);
    return toPublicRedis(row);
  } catch (err) {
    if (err instanceof Error && err.message.includes('UNIQUE constraint failed')) {
      throw new ConfigError('A Redis connection with that name already exists.', 409);
    }
    throw err;
  }
}

export function updateRedisConnection(id: number, raw: Record<string, unknown>): RedisConnection {
  const existing = getRedisRow(id);
  if (!existing) throw new ConfigError('Redis connection does not exist.', 404);
  const input = normalizeRedisConnection(raw);
  const password = input.password ?? existing.password;
  try {
    db.prepare(
      `UPDATE redis_connections SET
         name = ?, host = ?, port = ?, db = ?, username = ?, password = ?, tls = ?, read_only = ?,
         updated_at = datetime('now')
       WHERE id = ?`,
    ).run(
      input.name,
      input.host,
      input.port,
      input.db,
      input.username,
      password,
      input.tls ? 1 : 0,
      input.readOnly ? 1 : 0,
      id,
    );
    const row = getRedisRow(id);
    if (!row) throw new ConfigError('Could not read the updated Redis connection.', 500);
    return toPublicRedis(row);
  } catch (err) {
    if (err instanceof Error && err.message.includes('UNIQUE constraint failed')) {
      throw new ConfigError('A Redis connection with that name already exists.', 409);
    }
    throw err;
  }
}

export function deleteRedisConnection(id: number): void {
  const result = db.prepare('DELETE FROM redis_connections WHERE id = ?').run(id);
  if (Number(result.changes) === 0) throw new ConfigError('Redis connection does not exist.', 404);
}

export function getRedisConnectionForClient(
  id: number,
): RedisConnection & { password: string | null } {
  const row = getRedisRow(id);
  if (!row) throw new ConfigError('Redis connection does not exist.', 404);
  return { ...toPublicRedis(row), password: row.password };
}

// ---------------------------------------------------------- Service Catalog

export type ServiceCommand = {
  label: string;
  command: string;
};

export type ServiceCatalogItem = {
  id: number;
  name: string;
  description: string;
  environment: string;
  owner: string;
  repoUrl: string;
  localPath: string;
  prodUrl: string;
  stagingUrl: string;
  docsUrl: string;
  logsUrl: string;
  metricsUrl: string;
  alertsUrl: string;
  commands: ServiceCommand[];
  tags: string[];
  notes: string;
  dashboards: TaskDashboard[];
  createdAt: string;
  updatedAt: string;
};

type ServiceCatalogRow = {
  id: number;
  name: string;
  description: string;
  environment: string;
  owner: string;
  repo_url: string;
  local_path: string;
  prod_url: string;
  staging_url: string;
  docs_url: string;
  logs_url: string;
  metrics_url: string;
  alerts_url: string;
  commands: string;
  tags: string;
  notes: string;
  dashboards: string;
  created_at: string;
  updated_at: string;
};

function parseServiceCommands(raw: string): ServiceCommand[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === 'object')
      .map((item) => ({
        label: String(item.label ?? '').trim(),
        command: String(item.command ?? '').trim(),
      }))
      .filter((item) => item.command.length > 0);
  } catch {
    return [];
  }
}

function parseStringArray(raw: string): string[] {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.map((item) => String(item).trim()).filter(Boolean);
  } catch {
    return [];
  }
}

function normalizeOptionalUrl(value: unknown, fieldLabel: string): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!text) return '';
  if (text.length > 1000) throw new ConfigError(`${fieldLabel} is too long.`);
  try {
    const parsed = new URL(text);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      throw new Error('protocol');
    }
    return text;
  } catch {
    throw new ConfigError(`${fieldLabel} must be a valid http or https URL.`);
  }
}

function normalizeService(raw: Record<string, unknown>) {
  const name = asText(raw.name, 120);
  if (!name) throw new ConfigError('Service name is required.');

  const commands: ServiceCommand[] = [];
  if (Array.isArray(raw.commands)) {
    for (const item of raw.commands) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const command = String(obj.command ?? '').trim();
      if (!command) continue;
      const label = String(obj.label ?? '').trim().slice(0, 80) || command.slice(0, 40);
      commands.push({ label, command: command.slice(0, 1000) });
      if (commands.length >= 50) break;
    }
  }

  const tagsSet = new Set<string>();
  const rawTags = Array.isArray(raw.tags)
    ? raw.tags
    : typeof raw.tags === 'string'
      ? raw.tags.split(',')
      : [];
  for (const tag of rawTags) {
    const clean = String(tag).trim().slice(0, 40);
    if (clean) tagsSet.add(clean);
    if (tagsSet.size >= 20) break;
  }

  const notes = typeof raw.notes === 'string' ? raw.notes : '';
  if (notes.length > 200_000) throw new ConfigError('Notes cannot exceed 200 KB.');

  return {
    name,
    description: asText(raw.description, 400) ?? '',
    environment: asText(raw.environment, 60) ?? '',
    owner: asText(raw.owner, 120) ?? '',
    repoUrl: normalizeOptionalUrl(raw.repoUrl, 'Repository URL'),
    localPath: asText(raw.localPath, 500) ?? '',
    prodUrl: normalizeOptionalUrl(raw.prodUrl, 'Production URL'),
    stagingUrl: normalizeOptionalUrl(raw.stagingUrl, 'Staging URL'),
    docsUrl: normalizeOptionalUrl(raw.docsUrl, 'Docs URL'),
    logsUrl: normalizeOptionalUrl(raw.logsUrl, 'Logs URL'),
    metricsUrl: normalizeOptionalUrl(raw.metricsUrl, 'Metrics URL'),
    alertsUrl: normalizeOptionalUrl(raw.alertsUrl, 'Alerts URL'),
    commands,
    tags: [...tagsSet],
    notes,
  };
}

function toServiceItem(row: ServiceCatalogRow): ServiceCatalogItem {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    environment: row.environment,
    owner: row.owner,
    repoUrl: row.repo_url,
    localPath: row.local_path,
    prodUrl: row.prod_url,
    stagingUrl: row.staging_url,
    docsUrl: row.docs_url,
    logsUrl: row.logs_url,
    metricsUrl: row.metrics_url,
    alertsUrl: row.alerts_url,
    commands: parseServiceCommands(row.commands),
    tags: parseStringArray(row.tags),
    notes: row.notes,
    dashboards: normalizeTaskDashboards(row.dashboards),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const serviceSelect = `
  id, name, description, environment, owner, repo_url, local_path,
  prod_url, staging_url, docs_url, logs_url, metrics_url, alerts_url,
  commands, tags, notes, dashboards, created_at, updated_at
`;

export function listServices(): ServiceCatalogItem[] {
  const rows = db
    .prepare(`SELECT ${serviceSelect} FROM service_catalog ORDER BY name COLLATE NOCASE, id`)
    .all() as unknown as ServiceCatalogRow[];
  return rows.map(toServiceItem);
}

function normalizeRepoTarget(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/^(?:ssh:\/\/)?git@[^/:]+[:/]/, '')
    .replace(/^[a-z][a-z0-9+.-]*:\/\/[^/]+\//, '')
    .replace(/\.git$/, '')
    .replace(/\/+$/, '');
}

function pathBase(value: string): string {
  const parts = value.trim().replace(/[\\/]+$/, '').split(/[\\/]/);
  return (parts[parts.length - 1] ?? '').toLowerCase();
}

/** Finds the catalog service that owns a GitHub repository slug (owner/name). */
export function findServiceForRepo(repo: string): ServiceCatalogItem | null {
  const services = listServices();
  const target = normalizeRepoTarget(repo);
  const repoName = target.split('/').pop() ?? target;
  return (
    services.find(
      (service) =>
        Boolean(service.repoUrl) &&
        normalizeRepoTarget(service.repoUrl) === target,
    ) ??
    services.find(
      (service) =>
        Boolean(service.localPath) && pathBase(service.localPath) === repoName,
    ) ??
    services.find(
      (service) => service.name.trim().toLowerCase() === repoName,
    ) ??
    null
  );
}

export function getService(id: number): ServiceCatalogItem {
  const row = db
    .prepare(`SELECT ${serviceSelect} FROM service_catalog WHERE id = ?`)
    .get(id) as ServiceCatalogRow | undefined;
  if (!row) throw new ConfigError('Service does not exist.', 404);
  return toServiceItem(row);
}

export function createService(raw: Record<string, unknown>): ServiceCatalogItem {
  const input = normalizeService(raw);
  try {
    const result = db
      .prepare(
        `INSERT INTO service_catalog (
           name, description, environment, owner, repo_url, local_path,
           prod_url, staging_url, docs_url, logs_url, metrics_url, alerts_url,
           commands, tags, notes, dashboards
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        input.name,
        input.description,
        input.environment,
        input.owner,
        input.repoUrl,
        input.localPath,
        input.prodUrl,
        input.stagingUrl,
        input.docsUrl,
        input.logsUrl,
        input.metricsUrl,
        input.alertsUrl,
        JSON.stringify(input.commands),
        JSON.stringify(input.tags),
        input.notes,
        JSON.stringify(normalizeTaskDashboards(raw.dashboards)),
      );
    return getService(Number(result.lastInsertRowid));
  } catch (err) {
    if (err instanceof Error && err.message.includes('UNIQUE constraint failed')) {
      throw new ConfigError('A service with that name already exists.', 409);
    }
    throw err;
  }
}

export function updateService(id: number, raw: Record<string, unknown>): ServiceCatalogItem {
  const current = getService(id);
  const input = normalizeService(raw);
  try {
    db.prepare(
      `UPDATE service_catalog SET
         name = ?, description = ?, environment = ?, owner = ?, repo_url = ?, local_path = ?,
         prod_url = ?, staging_url = ?, docs_url = ?, logs_url = ?, metrics_url = ?, alerts_url = ?,
         commands = ?, tags = ?, notes = ?, dashboards = ?,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?`,
    ).run(
      input.name,
      input.description,
      input.environment,
      input.owner,
      input.repoUrl,
      input.localPath,
      input.prodUrl,
      input.stagingUrl,
      input.docsUrl,
      input.logsUrl,
      input.metricsUrl,
      input.alertsUrl,
      JSON.stringify(input.commands),
      JSON.stringify(input.tags),
      input.notes,
      JSON.stringify(
        raw.dashboards === undefined
          ? current.dashboards
          : normalizeTaskDashboards(raw.dashboards),
      ),
      id,
    );
    return getService(id);
  } catch (err) {
    if (err instanceof Error && err.message.includes('UNIQUE constraint failed')) {
      throw new ConfigError('A service with that name already exists.', 409);
    }
    throw err;
  }
}

export function deleteService(id: number): void {
  const result = db.prepare('DELETE FROM service_catalog WHERE id = ?').run(id);
  if (Number(result.changes) === 0) throw new ConfigError('Service does not exist.', 404);
}

// ------------------------------------------------------- Integration accounts

export type IntegrationKind = 'github' | 'jira' | 'k8s';

export type IntegrationAccount = {
  id: number;
  kind: IntegrationKind;
  name: string;
  config: Record<string, unknown>;
  createdAt: string;
  updatedAt: string;
};

type IntegrationAccountRow = {
  id: number;
  kind: IntegrationKind;
  name: string;
  config: string;
  created_at: string;
  updated_at: string;
};

function normalizeIntegrationConfig(
  kind: IntegrationKind,
  raw: unknown,
): Record<string, unknown> {
  const input = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};

  if (kind === 'github') {
    const token = asText(input.token, 500);
    if (!token) throw new ConfigError('GitHub token is required.');
    const repoInput = Array.isArray(input.repos)
      ? input.repos
      : typeof input.repos === 'string'
        ? input.repos.split(',')
        : [];
    const repos = repoInput
      .map((repo) => String(repo).trim())
      .filter((repo) => /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo))
      .slice(0, 500);
    return { token, repos };
  }

  if (kind === 'jira') {
    const baseUrl = asText(input.baseUrl, 500);
    if (!baseUrl) throw new ConfigError('Jira base URL is required.');
    let url: URL;
    try {
      url = new URL(baseUrl);
    } catch {
      throw new ConfigError('Jira base URL is not valid.');
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new ConfigError('Jira base URL must be http or https.');
    }
    const apiToken = asText(input.apiToken ?? input.token, 1000);
    if (!apiToken) throw new ConfigError('Jira API token is required.');
    const email = asText(input.email, 300);
    const apiVersion = String(input.apiVersion ?? '3').replace(/[^0-9]/g, '') || '3';
    const authMode = String(input.authMode ?? '').toLowerCase();
    const projects = (Array.isArray(input.projects) ? input.projects : [])
      .map((value) => String(value).trim().toUpperCase())
      .filter((value) => Boolean(value) && value !== '*');
    for (const project of projects) {
      if (!/^[A-Z0-9_]+$/.test(project)) {
        throw new ConfigError(
          `Jira project "${project}" is not a valid project key (letters, numbers, and underscores only).`,
        );
      }
    }
    return {
      baseUrl,
      apiToken,
      ...(email ? { email } : {}),
      apiVersion: apiVersion === '2' ? '2' : '3',
      ...(authMode === 'basic' || authMode === 'bearer' ? { authMode } : {}),
      ...(projects.length > 0 ? { projects: [...new Set(projects)] } : {}),
    };
  }

  const refreshMode = String(input.refreshMode ?? '').toLowerCase();
  const refreshCommand = asText(input.refreshCommand, 1000);
  return {
    ...(asText(input.configPath, 1000)
      ? { configPath: asText(input.configPath, 1000) }
      : {}),
    ...(asText(input.context, 200) ? { context: asText(input.context, 200) } : {}),
    ...(refreshMode === 'aws-eks' || refreshMode === 'custom' || refreshMode === 'none'
      ? { refreshMode }
      : {}),
    ...(refreshMode === 'custom' && refreshCommand ? { refreshCommand } : {}),
  };
}

function toIntegrationAccount(row: IntegrationAccountRow): IntegrationAccount {
  let config: Record<string, unknown> = {};
  try {
    const parsed = JSON.parse(row.config) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      config = parsed as Record<string, unknown>;
    }
  } catch {
    // invalid config JSON: keep empty object
  }
  return {
    id: row.id,
    kind: row.kind,
    name: row.name,
    config,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listIntegrationAccounts(kind?: IntegrationKind): IntegrationAccount[] {
  const rows = (kind
    ? db
        .prepare(
          'SELECT id, kind, name, config, created_at, updated_at FROM integration_accounts WHERE kind = ? ORDER BY name COLLATE NOCASE',
        )
        .all(kind)
    : db
        .prepare(
          'SELECT id, kind, name, config, created_at, updated_at FROM integration_accounts ORDER BY kind, name COLLATE NOCASE',
        )
        .all()) as unknown as IntegrationAccountRow[];
  return rows.map(toIntegrationAccount);
}

export function getIntegrationAccount(id: number): IntegrationAccount {
  const row = db
    .prepare(
      'SELECT id, kind, name, config, created_at, updated_at FROM integration_accounts WHERE id = ?',
    )
    .get(id) as IntegrationAccountRow | undefined;
  if (!row) throw new ConfigError('Integration account does not exist.', 404);
  return toIntegrationAccount(row);
}

export function createIntegrationAccount(raw: Record<string, unknown>): IntegrationAccount {
  const kind = String(raw.kind ?? '') as IntegrationKind;
  if (!['github', 'jira', 'k8s'].includes(kind)) {
    throw new ConfigError('Account type must be github, jira, or k8s.');
  }
  const name = asText(raw.name, 80);
  if (!name) throw new ConfigError('Account name is required.');
  const config = normalizeIntegrationConfig(kind, raw.config);
  try {
    const result = db
      .prepare('INSERT INTO integration_accounts (kind, name, config) VALUES (?, ?, ?)')
      .run(kind, name, JSON.stringify(config));
    return getIntegrationAccount(Number(result.lastInsertRowid));
  } catch (err) {
    if (err instanceof Error && err.message.includes('UNIQUE constraint failed')) {
      throw new ConfigError('An account with that name already exists.', 409);
    }
    throw err;
  }
}

export function updateIntegrationAccount(
  id: number,
  raw: Record<string, unknown>,
): IntegrationAccount {
  const existing = getIntegrationAccount(id);
  const name = raw.name === undefined ? existing.name : asText(raw.name, 80);
  if (!name) throw new ConfigError('Account name is required.');
  const config = normalizeIntegrationConfig(existing.kind, raw.config ?? existing.config);
  try {
    db.prepare(
      `UPDATE integration_accounts SET name = ?, config = ?,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
       WHERE id = ?`,
    ).run(name, JSON.stringify(config), id);
    return getIntegrationAccount(id);
  } catch (err) {
    if (err instanceof Error && err.message.includes('UNIQUE constraint failed')) {
      throw new ConfigError('An account with that name already exists.', 409);
    }
    throw err;
  }
}

export function deleteIntegrationAccount(id: number): void {
  const result = db.prepare('DELETE FROM integration_accounts WHERE id = ?').run(id);
  if (Number(result.changes) === 0) {
    throw new ConfigError('Integration account does not exist.', 404);
  }
}

// ------------------------------------------------------------ App settings

export type AppSettings = {
  terminalEnabled: 'auto' | 'true' | 'false';
  tasksEnabled: boolean;
  tableEnabled: boolean;
  awsRegion: string;
  awsProfileFilters: string;
  k8sConfigPath: string;
  k8sContext: string;
  opencodePort: number;
  opencodeModel: string;
  opencodeGuidePrompt: string;
  opencodeAiPrompt: string;
  opencodeBasicPrompt: string;
  opencodeHomePrompt: string;
  orcaProjectFilters: string;
  orcaShowToolCalls: boolean;
  orcaRecentChatsLimit: number;
  sidebarHiddenItems: string;
};

const DEFAULT_OPENCODE_PORT = process.platform === 'win32' ? 28894 : 49374;
const DEFAULT_AWS_REGION = 'us-east-1';
const DEFAULT_ORCA_RECENT_CHATS_LIMIT = 10;
const MAX_ORCA_RECENT_CHATS_LIMIT = 100;

const DEFAULT_OPENCODE_GUIDE_PROMPT = `You explain a pull request to a staff engineer. Be short, dense, and specific.

Write a Markdown document with:
1. A one- or two-sentence summary of what the PR does.
2. The important changes, in order of importance. For each one, use one short paragraph (one to three sentences) explaining what changed and why it matters. Assume the reader already knows the language and framework; skip basic explanations.
3. A one-sentence impact.

When a change needs an example, show a fenced diff block with the removed and added lines and a little context, using the diff language tag. Show what changed, not the current file. Before every diff block, name the file in a short heading using the exact path from the context, keeping underscores and punctuation, for example "### api/auth/auth.go". Never show a diff without saying which file it belongs to, and use one block per file.

Do not include review steps, checklists, verification instructions, commands, tests to run, mocks, cherry-picks, or setup. Do not explain basic concepts. Do not repeat the whole diff. Aim for 250-500 words, excluding code blocks. Do not approve or reject the PR.`;

const DEFAULT_OPENCODE_AI_PROMPT = `You review a pull request for regressions introduced by this change. Be concise and specific.

- Compare the PR with the base branch and report only new problems caused by this PR.
- Do not report behavior that already existed before the PR, even if it is imperfect, unless the PR makes it strictly worse or adds a new path to it.
- Assume the PR's stated goal is correct. Do not question its intent: if it changes auth, deletes data, removes a feature, or replaces a dependency, do not argue that the old behavior or data should be preserved. Do not warn about data loss, breaking changes, or removed features that are the purpose of the PR.
- Do not require backward compatibility or a migration path for an intended behavior change. Review whether the intended change is implemented correctly.
- Ignore style, naming, and basic explanations.

For each real finding, cite the file, explain the regression briefly, and give a concrete fix. If there are no real findings, say so.

End with exactly this section:
## Verdict
**Score: N/5 — Approved** for 4 or 5, or **Score: N/5 — Changes requested** for 1, 2, or 3.

Scale:
5 = no issues, approve.
4 = minor non-blocking issues, approve.
3 = significant issues, changes requested.
2 = serious issues, changes requested.
1 = critical or unsafe, do not approve.

Do not include review steps, commands, or generic advice.`;

const DEFAULT_OPENCODE_BASIC_PROMPT = `You analyze a pull request diff for review noise. Return a JSON object with a short Markdown bullet summary and the changes a reviewer can skip.

The summary field is Markdown: use bullets, bold labels, and inline code (backticks) for identifiers, files, and commands.

Hide only noise:
- import-only edits or reordering;
- formatting, gofmt/prettier, or whitespace-only changes;
- dependency versions, lockfiles, and go.sum/package-lock churn;
- generated files;
- pure renames with no content changes.

Keep visible: logic, behavior, configuration, API or schema changes, error handling, and tests. Use the zero-based hunk numbers provided in the context. Never hide a hunk that changes behavior.

Return only this JSON shape:
{
  "summary": "- **What changed:** ... use \`inline code\` for identifiers and files.\\n- **Why it matters:** ...\\n- **Look first:** ...",
  "hideFiles": [{ "file": "path", "reason": "..." }],
  "hideHunks": [{ "file": "path", "hunk": 0, "reason": "imports only" }]
}`;

const DEFAULT_OPENCODE_HOME_PROMPT = `You decide what is left to do to close a Jira ticket. The context includes the ticket, the Orca workspaces or worktrees associated with it, and the GitHub pull requests linked from those workspaces or from dashboard tasks.

Return only this JSON shape:
{
  "state": "in_progress" | "implementation_done" | "pr_draft" | "pr_ready" | "merged",
  "todos": ["one of the allowed task formats below"],
  "reason": "one short sentence in Spanish",
  "jiraUpdate": "Cambiar estado ticket a <status>", "Crear ticket", "Crear ticket y asociar el PR #<number>", or null
}

State rules:
- in_progress: a workspace exists and the implementation is still underway, or there is no workspace/PR and the ticket has not been implemented.
- implementation_done: the implementation is finished (workspace completed, branch pushed, or code ready) but there is no pull request yet.
- pr_draft: the associated pull request is a draft.
- pr_ready: the pull request is open and ready (not a draft), including waiting for review or with changes requested.
- merged: the pull request is merged; only deployment remains.

Use Orca evidence first: workspaceStatus, worktree comment, branch and linked PRs. Then the GitHub PR state, draft flag, reviewDecision and checks. Then the Jira status.

A workspace or pull request may exist without an associated Jira ticket. Treat a PR that comes from one of the ticket's workspaces or dashboard tasks as evidence even when its title or branch does not mention the Jira key; do not require a Jira link. If an open PR belongs to this ticket's work but has no Jira reference, add a todo to link it to the correct ticket.

If the context has no Jira ticket (an open pull request without one), decide the state from the PR alone (pr_draft, pr_ready or merged) and use jiraUpdate to suggest associating the PR with the right ticket. Do not invent a ticket key. Add a todo to link the PR to its Jira ticket.

A workspace may link pull requests for other tickets. Only use a PR as this ticket's PR when its title or branch references this ticket key. Never mark this ticket as merged because a different ticket's PR is merged; ignore those PRs when deciding the state and jiraUpdate.

Also compare the Jira status with the work evidence and fill jiraUpdate when they disagree, for example:
- a workspace is already working the ticket but Jira is still To Do/Open: suggest In Progress;
- an implementation is finished or a PR exists but Jira is not in review: suggest the review status;
- a PR is merged but Jira is not in deploy/done: suggest Ready to Deploy or Done.
Return null when the Jira status already matches the evidence. Do not suggest a change the evidence does not support.

Use only these task formats, filling the placeholders with concrete values from the context:
- "Hacer deploy en <env>"
- "Responder comentarios de <usuario> y Greptile" (omit the user or Greptile when it does not apply)
- "Implementar <feature/fix>"
- "Validar <feature/fix>"
- "Testear <feature/fix>"
- "Pedir review y mergear el PR"
- "Investigar <error>"
Do not invent environments, users, features or errors. If none of the formats fits, use "Investigar <short description>". Do not repeat the jiraUpdate as a task. Do not use "Hacer deploy en ..." unless a PR for this work is already merged. Never suggest reviewing your own PR; use "Pedir review y mergear el PR" instead.

Write 1 to 4 concrete todos, most important first, in Spanish. Do not repeat the ticket title. If nothing is left to do, return an empty todos array. Do not write prose outside the JSON.`;

const APP_SETTING_DEFAULTS: Record<string, string> = {
  terminal_enabled: 'auto',
  tasks_enabled: 'true',
  table_enabled: 'true',
  aws_region: DEFAULT_AWS_REGION,
  aws_profile_filters: '',
  k8s_config_path: '',
  k8s_context: '',
  opencode_port: String(DEFAULT_OPENCODE_PORT),
  opencode_model: '',
  opencode_guide_prompt: DEFAULT_OPENCODE_GUIDE_PROMPT,
  opencode_ai_prompt: DEFAULT_OPENCODE_AI_PROMPT,
  opencode_basic_prompt: DEFAULT_OPENCODE_BASIC_PROMPT,
  opencode_home_prompt: DEFAULT_OPENCODE_HOME_PROMPT,
  orca_project_filters: '',
  orca_show_tool_calls: 'false',
  orca_recent_chats_limit: String(DEFAULT_ORCA_RECENT_CHATS_LIMIT),
  sidebar_hidden_items: '',
};

function readSettingRows(): Record<string, string> {
  const rows = db
    .prepare('SELECT key, value FROM app_settings')
    .all() as unknown as { key: string; value: string }[];
  return Object.fromEntries(rows.map((row) => [row.key, row.value]));
}

export function getAppSetting(key: string): string | undefined {
  const row = db
    .prepare('SELECT value FROM app_settings WHERE key = ?')
    .get(key) as { value: string } | undefined;
  return row?.value;
}

export function listCreatedSkillIds(): string[] {
  const rows = db
    .prepare('SELECT skill_id FROM created_skills')
    .all() as unknown as { skill_id: string }[];
  return rows.map((row) => row.skill_id);
}

export function markSkillCreatedByApp(skillId: string): void {
  db.prepare(
    'INSERT INTO created_skills (skill_id) VALUES (?) ON CONFLICT(skill_id) DO NOTHING',
  ).run(skillId);
}

export function unmarkSkillCreatedByApp(skillId: string): void {
  db.prepare('DELETE FROM created_skills WHERE skill_id = ?').run(skillId);
}

export type AuthenticatorKey = {
  id: number;
  issuer: string;
  account: string;
  secret: string;
  algorithm: 'SHA1' | 'SHA256' | 'SHA512';
  digits: number;
  period: number;
  createdAt: string;
};

type AuthenticatorKeyRow = {
  id: number;
  issuer: string;
  account: string;
  secret: string;
  algorithm: string;
  digits: number;
  period: number;
  created_at: string;
};

function toAuthenticatorKey(row: AuthenticatorKeyRow): AuthenticatorKey {
  return {
    id: row.id,
    issuer: row.issuer,
    account: row.account,
    secret: row.secret,
    algorithm:
      row.algorithm === 'SHA256' || row.algorithm === 'SHA512'
        ? row.algorithm
        : 'SHA1',
    digits: row.digits === 8 ? 8 : 6,
    period: row.period >= 5 && row.period <= 300 ? row.period : 30,
    createdAt: row.created_at,
  };
}

export function listAuthenticatorKeys(): AuthenticatorKey[] {
  const profileId = currentSettingsProfileId();
  const rows = db
    .prepare(
      `SELECT id, issuer, account, secret, algorithm, digits, period, created_at
       FROM authenticator_keys
       WHERE profile_id = ?
       ORDER BY issuer, account, id`,
    )
    .all(profileId) as unknown as AuthenticatorKeyRow[];
  return rows.map(toAuthenticatorKey);
}

export function importAuthenticatorKeys(raw: unknown): AuthenticatorKey[] {
  if (!Array.isArray(raw)) {
    throw new ConfigError('Authenticator keys must be a list.');
  }
  if (raw.length > 1000) {
    throw new ConfigError('Too many authenticator keys.');
  }
  const profileId = currentSettingsProfileId();
  const insert = db.prepare(
    `INSERT OR IGNORE INTO authenticator_keys
       (profile_id, issuer, account, secret, algorithm, digits, period)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const update = db.prepare(
    `UPDATE authenticator_keys
     SET algorithm = ?, digits = ?, period = ?
     WHERE profile_id = ? AND issuer = ? AND account = ? AND secret = ?`,
  );
  for (const item of raw) {
    if (!item || typeof item !== 'object') {
      throw new ConfigError('Invalid authenticator key.');
    }
    const record = item as Record<string, unknown>;
    const issuer = typeof record.issuer === 'string' ? record.issuer.trim() : '';
    const account =
      typeof record.account === 'string' ? record.account.trim() : '';
    const secret =
      typeof record.secret === 'string'
        ? record.secret.replace(/[\s-]/g, '').toUpperCase()
        : '';
    if (!issuer && !account) {
      throw new ConfigError('Authenticator key needs an issuer or account.');
    }
    if (issuer.length > 200 || account.length > 200) {
      throw new ConfigError('Authenticator key label is too long.');
    }
    if (!/^[A-Z2-7]{8,}$/.test(secret)) {
      throw new ConfigError('Authenticator secret must be a valid Base32 value.');
    }
    const algorithm =
      record.algorithm === 'SHA256' || record.algorithm === 'SHA512'
        ? record.algorithm
        : 'SHA1';
    const digits = Number(record.digits) === 8 ? 8 : 6;
    const period = Number(record.period);
    const safePeriod =
      Number.isFinite(period) && period >= 5 && period <= 300 ? period : 30;
    insert.run(profileId, issuer, account, secret, algorithm, digits, safePeriod);
    update.run(
      algorithm,
      digits,
      safePeriod,
      profileId,
      issuer,
      account,
      secret,
    );
  }
  return listAuthenticatorKeys();
}

export function deleteAuthenticatorKey(id: number): void {
  const profileId = currentSettingsProfileId();
  const result = db
    .prepare('DELETE FROM authenticator_keys WHERE id = ? AND profile_id = ?')
    .run(id, profileId);
  if (Number(result.changes) === 0) {
    throw new ConfigError('Authenticator key does not exist.', 404);
  }
}

export function getAppSettings(): AppSettings {
  const values = { ...APP_SETTING_DEFAULTS, ...readSettingRows() };
  return {
    terminalEnabled:
      values.terminal_enabled === 'true' || values.terminal_enabled === 'false'
        ? values.terminal_enabled
        : 'auto',
    tasksEnabled: values.tasks_enabled !== 'false',
    tableEnabled: values.table_enabled !== 'false',
    awsRegion: values.aws_region || DEFAULT_AWS_REGION,
    awsProfileFilters: values.aws_profile_filters || '',
    k8sConfigPath: values.k8s_config_path || '',
    k8sContext: values.k8s_context || '',
    opencodePort: settingPort(values.opencode_port, DEFAULT_OPENCODE_PORT),
    opencodeModel: values.opencode_model || '',
    opencodeGuidePrompt:
      values.opencode_guide_prompt || DEFAULT_OPENCODE_GUIDE_PROMPT,
    opencodeAiPrompt: values.opencode_ai_prompt || DEFAULT_OPENCODE_AI_PROMPT,
    opencodeBasicPrompt:
      values.opencode_basic_prompt || DEFAULT_OPENCODE_BASIC_PROMPT,
    opencodeHomePrompt:
      values.opencode_home_prompt || DEFAULT_OPENCODE_HOME_PROMPT,
    orcaProjectFilters: values.orca_project_filters || '',
    orcaShowToolCalls: values.orca_show_tool_calls === 'true',
    orcaRecentChatsLimit: settingInteger(
      values.orca_recent_chats_limit,
      DEFAULT_ORCA_RECENT_CHATS_LIMIT,
      1,
      MAX_ORCA_RECENT_CHATS_LIMIT,
    ),
    sidebarHiddenItems: values.sidebar_hidden_items || '',
  };
}

function settingPort(value: string | undefined, fallback: number): number {
  if (value === undefined || value === '') return fallback;
  const port = Number(value);
  return Number.isInteger(port) && port >= 1 && port <= 65535 ? port : fallback;
}

function settingInteger(
  value: string | undefined,
  fallback: number,
  min: number,
  max: number,
): number {
  if (value === undefined || value === '') return fallback;
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= min && parsed <= max
    ? parsed
    : fallback;
}

function settingText(value: unknown, label: string, max = 1000): string {
  if (typeof value !== 'string') throw new ConfigError(`${label} must be text.`);
  const text = value.trim();
  if (text.length > max) throw new ConfigError(`${label} is too long.`);
  return text;
}

export function updateAppSettings(raw: Record<string, unknown>): AppSettings {
  const updates: Record<string, string> = {};

  if (raw.terminalEnabled !== undefined) {
    const value = String(raw.terminalEnabled);
    if (!['auto', 'true', 'false'].includes(value)) {
      throw new ConfigError('Terminal enabled must be auto, true, or false.');
    }
    updates.terminal_enabled = value;
  }
  if (raw.tasksEnabled !== undefined) {
    if (typeof raw.tasksEnabled !== 'boolean') {
      throw new ConfigError('Tasks enabled must be true or false.');
    }
    updates.tasks_enabled = raw.tasksEnabled ? 'true' : 'false';
  }
  if (raw.tableEnabled !== undefined) {
    if (typeof raw.tableEnabled !== 'boolean') {
      throw new ConfigError('Table enabled must be true or false.');
    }
    updates.table_enabled = raw.tableEnabled ? 'true' : 'false';
  }
  if (raw.awsRegion !== undefined) {
    updates.aws_region = settingText(raw.awsRegion, 'AWS region', 100);
  }
  if (raw.awsProfileFilters !== undefined) {
    updates.aws_profile_filters = settingText(
      raw.awsProfileFilters,
      'AWS profile filters',
      10_000,
    );
  }
  if (raw.k8sConfigPath !== undefined) {
    updates.k8s_config_path = settingText(raw.k8sConfigPath, 'Kubeconfig path', 1000);
  }
  if (raw.k8sContext !== undefined) {
    updates.k8s_context = settingText(raw.k8sContext, 'Kubernetes context', 255);
  }
  if (raw.opencodePort !== undefined) {
    const port =
      typeof raw.opencodePort === 'number' ? raw.opencodePort : Number(raw.opencodePort);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      throw new ConfigError('OpenCode port must be an integer between 1 and 65535.');
    }
    updates.opencode_port = String(port);
  }
  if (raw.opencodeModel !== undefined) {
    const model = typeof raw.opencodeModel === 'string' ? raw.opencodeModel.trim() : '';
    if (model && (!/^[^\s/]+\/[^\s/]+$/.test(model) || model.length > 200)) {
      throw new ConfigError('OpenCode model must use the provider/model form.');
    }
    updates.opencode_model = model;
  }
  if (raw.opencodeGuidePrompt !== undefined) {
    updates.opencode_guide_prompt = settingText(
      raw.opencodeGuidePrompt,
      'Guided prompt',
      50_000,
    );
  }
  if (raw.opencodeAiPrompt !== undefined) {
    updates.opencode_ai_prompt = settingText(raw.opencodeAiPrompt, 'AI prompt', 50_000);
  }
  if (raw.opencodeBasicPrompt !== undefined) {
    updates.opencode_basic_prompt = settingText(
      raw.opencodeBasicPrompt,
      'Basic prompt',
      50_000,
    );
  }
  if (raw.opencodeHomePrompt !== undefined) {
    updates.opencode_home_prompt = settingText(
      raw.opencodeHomePrompt,
      'Home prompt',
      50_000,
    );
  }
  if (raw.orcaProjectFilters !== undefined) {
    updates.orca_project_filters = settingText(
      raw.orcaProjectFilters,
      'Orca host/project filters',
      10_000,
    );
  }
  if (raw.orcaShowToolCalls !== undefined) {
    if (typeof raw.orcaShowToolCalls !== 'boolean') {
      throw new ConfigError('Orca tool calls must be true or false.');
    }
    updates.orca_show_tool_calls = raw.orcaShowToolCalls ? 'true' : 'false';
  }
  if (raw.orcaRecentChatsLimit !== undefined) {
    const limit =
      typeof raw.orcaRecentChatsLimit === 'number'
        ? raw.orcaRecentChatsLimit
        : Number(raw.orcaRecentChatsLimit);
    if (
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > MAX_ORCA_RECENT_CHATS_LIMIT
    ) {
      throw new ConfigError(
        `Recent chats limit must be an integer between 1 and ${MAX_ORCA_RECENT_CHATS_LIMIT}.`,
      );
    }
    updates.orca_recent_chats_limit = String(limit);
  }
  if (raw.sidebarHiddenItems !== undefined) {
    updates.sidebar_hidden_items = settingText(
      raw.sidebarHiddenItems,
      'Sidebar hidden entries',
      1000,
    );
  }

  const statement = db.prepare(
    `INSERT INTO app_settings (key, value, updated_at)
     VALUES (?, ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  );
  for (const [key, value] of Object.entries(updates)) statement.run(key, value);
  return getAppSettings();
}

// ------------------------------------------------------------------- Tasks

export type TaskBlockKind =
  | 'sql'
  | 'aws'
  | 'http'
  | 'snippet'
  | 'markdown';

export type TaskBlock = {
  id: string;
  kind: TaskBlockKind;
  title: string;
  language?: string;
  query?: string;
  content?: string;
  method?: string;
  url?: string;
  status?: string;
  columns?: string[];
  rows?: string[][];
  width?: number;
  height?: number;
  col?: number;
  row?: number;
  rowsSpan?: number;
  connectionId?: number;
  requestBody?: string;
};

export type TaskDashboard = {
  id: string;
  name: string;
  blocks: TaskBlock[];
};

export type Task = {
  id: number;
  title: string;
  description: string;
  serviceId: number | null;
  dashboards: TaskDashboard[];
  jiraTickets: string[];
  prs: string[];
  createdAt: string;
  updatedAt: string;
};

type TaskRow = {
  id: number;
  title: string;
  description: string;
  service_id: number | null;
  blocks: string;
  dashboards: string;
  jira_tickets: string;
  prs: string;
  created_at: string;
  updated_at: string;
};

const TASK_BLOCK_KINDS = new Set<TaskBlockKind>([
  'sql',
  'aws',
  'http',
  'snippet',
  'markdown',
]);
const TASK_HEIGHT_STEP = 40;

function taskTitle(value: unknown): string {
  if (typeof value !== 'string') throw new ConfigError('Task title is required.');
  const title = value.trim();
  if (!title) throw new ConfigError('Task title is required.');
  if (title.length > 500) throw new ConfigError('Task title is too long.');
  return title;
}

function taskServiceId(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const id = Number(value);
  if (!Number.isInteger(id) || id < 1) {
    throw new ConfigError('Invalid service.');
  }
  return id;
}

function taskText(value: unknown, max: number): string | undefined {
  if (typeof value !== 'string') return undefined;
  const text = value.slice(0, max);
  return text.trim() ? text : undefined;
}

function taskStringList(value: unknown, maxItems: number): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.slice(0, 2_000))
    .slice(0, maxItems);
}

function taskJiraTickets(value: unknown): string[] | undefined {
  const list = taskStringList(value, 20);
  if (!list) return undefined;
  return [
    ...new Set(
      list.map((item) => item.trim().toUpperCase()).filter(Boolean),
    ),
  ];
}

function taskPrs(value: unknown): string[] | undefined {
  const list = taskStringList(value, 20);
  if (!list) return undefined;
  return [...new Set(list.map((item) => item.trim()).filter(Boolean))];
}

function normalizeTaskBlocks(raw: unknown): TaskBlock[] {
  let value: unknown = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value) as unknown;
    } catch {
      return [];
    }
  }
  if (!Array.isArray(value)) return [];

  const blocks: TaskBlock[] = [];
  value.slice(0, 50).forEach((item, index) => {
    if (!item || typeof item !== 'object') return;
    const source = item as Record<string, unknown>;
    const kind = source.kind;
    if (typeof kind !== 'string' || !TASK_BLOCK_KINDS.has(kind as TaskBlockKind)) {
      return;
    }
    const width =
      typeof source.width === 'number' && Number.isFinite(source.width)
        ? Math.min(12, Math.max(1, Math.round(source.width)))
        : undefined;
    const height =
      typeof source.height === 'number' && Number.isFinite(source.height)
        ? Math.min(
            1_200,
            Math.max(
              120,
              Math.round(source.height / TASK_HEIGHT_STEP) * TASK_HEIGHT_STEP,
            ),
          )
        : undefined;
    const col =
      typeof source.col === 'number' && Number.isFinite(source.col)
        ? Math.min(
            width ? 13 - width : 12,
            Math.max(1, Math.round(source.col)),
          )
        : undefined;
    const row =
      typeof source.row === 'number' && Number.isFinite(source.row)
        ? Math.min(10_000, Math.max(1, Math.round(source.row)))
        : undefined;
    const rowsSpan =
      typeof source.rowsSpan === 'number' && Number.isFinite(source.rowsSpan)
        ? Math.min(40, Math.max(1, Math.round(source.rowsSpan)))
        : undefined;
    const connectionId =
      typeof source.connectionId === 'number' && Number.isInteger(source.connectionId)
        ? source.connectionId
        : undefined;
    const requestBody = taskText(source.requestBody, 200_000);
    blocks.push({
      id: taskText(source.id, 100)?.trim() || `block-${index + 1}`,
      kind: kind as TaskBlockKind,
      title: taskText(source.title, 200)?.trim() || 'Untitled block',
      ...(width !== undefined ? { width } : {}),
      ...(height !== undefined ? { height } : {}),
      ...(col !== undefined ? { col } : {}),
      ...(row !== undefined ? { row } : {}),
      ...(rowsSpan !== undefined ? { rowsSpan } : {}),
      ...(connectionId !== undefined ? { connectionId } : {}),
      ...(requestBody ? { requestBody } : {}),
      ...(taskText(source.language, 40)
        ? { language: taskText(source.language, 40) }
        : {}),
      ...(taskText(source.query, 100_000)
        ? { query: taskText(source.query, 100_000) }
        : {}),
      ...(taskText(source.content, 200_000)
        ? { content: taskText(source.content, 200_000) }
        : {}),
      ...(taskText(source.method, 20)
        ? { method: taskText(source.method, 20)?.toUpperCase() }
        : {}),
      ...(taskText(source.url, 2_000) ? { url: taskText(source.url, 2_000) } : {}),
      ...(taskText(source.status, 200)
        ? { status: taskText(source.status, 200) }
        : {}),
      ...(taskStringList(source.columns, 20)
        ? { columns: taskStringList(source.columns, 20) }
        : {}),
      ...(Array.isArray(source.rows)
        ? {
            rows: source.rows
              .slice(0, 200)
              .filter((row): row is unknown[] => Array.isArray(row))
              .map((row) =>
                row
                  .slice(0, 50)
                  .map((cell) => (cell === null || cell === undefined ? '' : String(cell).slice(0, 2_000))),
              ),
          }
        : {}),
    });
  });
  return blocks;
}

function normalizeTaskDashboards(
  raw: unknown,
  legacyBlocks?: TaskBlock[],
): TaskDashboard[] {
  let value: unknown = raw;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value) as unknown;
    } catch {
      value = [];
    }
  }
  if (!Array.isArray(value) || value.length === 0) {
    return [
      {
        id: 'dashboard-1',
        name: 'Dashboard',
        blocks: legacyBlocks ?? [],
      },
    ];
  }

  const seen = new Set<string>();
  return value.slice(0, 20).map((item, index) => {
    const source =
      item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
    let id = taskText(source.id, 100)?.trim() || `dashboard-${index + 1}`;
    while (seen.has(id)) id = `${id}-${index + 1}`;
    seen.add(id);
    return {
      id,
      name:
        taskText(source.name, 200)?.trim() || `Dashboard ${index + 1}`,
      blocks: normalizeTaskBlocks(source.blocks),
    };
  });
}

function toTask(row: TaskRow): Task {
  const legacyBlocks = normalizeTaskBlocks(row.blocks);
  return {
    id: row.id,
    title: row.title,
    description: row.description,
    serviceId: row.service_id ?? null,
    dashboards: normalizeTaskDashboards(row.dashboards, legacyBlocks),
    jiraTickets: parseStringArray(row.jira_tickets),
    prs: parseStringArray(row.prs),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const taskSelect =
  'id, title, description, service_id, blocks, dashboards, jira_tickets, prs, created_at, updated_at';

export function listTasks(): Task[] {
  const rows = db
    .prepare(
      `SELECT ${taskSelect} FROM tasks ORDER BY updated_at DESC, id DESC`,
    )
    .all() as unknown as TaskRow[];
  return rows.map(toTask);
}

export function getTask(id: number): Task {
  const row = db
    .prepare(`SELECT ${taskSelect} FROM tasks WHERE id = ?`)
    .get(id) as TaskRow | undefined;
  if (!row) throw new ConfigError('Task does not exist.', 404);
  return toTask(row);
}

export function createTask(input: unknown): Task {
  const raw =
    input && typeof input === 'object'
      ? (input as Record<string, unknown>)
      : { title: input };
  const dashboards = normalizeTaskDashboards(
    raw.dashboards,
    normalizeTaskBlocks(raw.blocks),
  );
  const primaryBlocks = dashboards[0]?.blocks ?? [];
  const serviceId = taskServiceId(raw.serviceId);
  if (serviceId === null) {
    throw new ConfigError('Associate a service with the task.');
  }
  getService(serviceId);
  const result = db
    .prepare(
      'INSERT INTO tasks (title, description, service_id, blocks, dashboards, jira_tickets, prs) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .run(
      taskTitle(raw.title),
      taskText(raw.description, 4_000)?.trim() ?? '',
      serviceId,
      JSON.stringify(primaryBlocks),
      JSON.stringify(dashboards),
      JSON.stringify(taskJiraTickets(raw.jiraTickets) ?? []),
      JSON.stringify(taskPrs(raw.prs) ?? []),
    );
  return getTask(Number(result.lastInsertRowid));
}

export function updateTask(id: number, raw: Record<string, unknown>): Task {
  const current = getTask(id);
  const title = raw.title === undefined ? current.title : taskTitle(raw.title);
  const description =
    raw.description === undefined
      ? current.description
      : taskText(raw.description, 4_000)?.trim() ?? '';
  const serviceId =
    raw.serviceId === undefined
      ? current.serviceId
      : taskServiceId(raw.serviceId);
  if (serviceId !== null) getService(serviceId);
  let dashboards = current.dashboards;
  if (raw.dashboards !== undefined) {
    dashboards = normalizeTaskDashboards(raw.dashboards);
  } else if (raw.blocks !== undefined) {
    const blocks = normalizeTaskBlocks(raw.blocks);
    dashboards = dashboards.map((dashboard, index) =>
      index === 0 ? { ...dashboard, blocks } : dashboard,
    );
  }
  const primaryBlocks = dashboards[0]?.blocks ?? [];
  const jiraTickets =
    raw.jiraTickets === undefined
      ? current.jiraTickets
      : taskJiraTickets(raw.jiraTickets) ?? [];
  const prs =
    raw.prs === undefined ? current.prs : taskPrs(raw.prs) ?? [];
  db.prepare(
    `UPDATE tasks SET title = ?, description = ?, service_id = ?, blocks = ?, dashboards = ?, jira_tickets = ?, prs = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?`,
  ).run(
    title,
    description,
    serviceId,
    JSON.stringify(primaryBlocks),
    JSON.stringify(dashboards),
    JSON.stringify(jiraTickets),
    JSON.stringify(prs),
    id,
  );
  return getTask(id);
}

export function deleteTask(id: number): void {
  const result = db.prepare('DELETE FROM tasks WHERE id = ?').run(id);
  if (Number(result.changes) === 0) {
    throw new ConfigError('Task does not exist.', 404);
  }
}

// -------------------------------------------------------------- Automations

export type AutomationKind = 'prompt' | 'command' | 'http';
export type AutomationSchedulePreset =
  | 'daily'
  | 'weekdays'
  | 'weekly'
  | 'monthly'
  | 'custom';
export type AutomationWeekday =
  | 'mon'
  | 'tue'
  | 'wed'
  | 'thu'
  | 'fri'
  | 'sat'
  | 'sun';

export type AutomationSchedule = {
  preset: AutomationSchedulePreset;
  time: string;
  weekday: AutomationWeekday;
  dayOfMonth: number;
  cron: string;
};

export type Automation = {
  id: number;
  name: string;
  description: string;
  kind: AutomationKind;
  target: string;
  schedule: AutomationSchedule;
  enabled: boolean;
  lastRunAt: string | null;
  lastStatus: 'ok' | 'error' | null;
  runCount: number;
  createdAt: string;
  updatedAt: string;
};

export type AutomationRun = {
  id: number;
  automationId: number;
  trigger: 'manual' | 'schedule';
  status: 'running' | 'ok' | 'error';
  output: string;
  error: string | null;
  metadata: unknown;
  startedAt: string;
  finishedAt: string | null;
  durationMs: number | null;
};

type AutomationRow = {
  id: number;
  name: string;
  description: string;
  kind: AutomationKind;
  target: string;
  schedule_preset: AutomationSchedulePreset;
  schedule_time: string;
  schedule_weekday: AutomationWeekday;
  schedule_day: number;
  schedule_cron: string;
  enabled: number;
  last_run_at: string | null;
  last_status: 'ok' | 'error' | null;
  run_count: number;
  created_at: string;
  updated_at: string;
};

type AutomationRunRow = {
  id: number;
  automation_id: number;
  trigger: 'manual' | 'schedule';
  status: 'running' | 'ok' | 'error';
  output: string;
  error: string | null;
  metadata: string;
  started_at: string;
  finished_at: string | null;
  duration_ms: number | null;
};

const automationSelect = `SELECT id, name, description, kind, target, schedule_preset, schedule_time, schedule_weekday, schedule_day, schedule_cron, enabled, last_run_at, last_status, run_count, created_at, updated_at FROM automations`;

const AUTOMATION_KINDS = new Set<AutomationKind>(['prompt', 'command', 'http']);
const SCHEDULE_PRESETS = new Set<AutomationSchedulePreset>([
  'daily',
  'weekdays',
  'weekly',
  'monthly',
  'custom',
]);
const WEEKDAYS = new Set<AutomationWeekday>([
  'mon',
  'tue',
  'wed',
  'thu',
  'fri',
  'sat',
  'sun',
]);

function parseJsonMetadata(raw: string | null | undefined): unknown {
  if (!raw) return {};
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return {};
  }
}

function normalizeJsonMetadata(value: unknown): unknown {
  if (value === undefined || value === null) return {};
  let serialized: string;
  try {
    serialized = JSON.stringify(value);
  } catch {
    throw new ConfigError('Automation run metadata must be valid JSON.');
  }
  if (serialized === undefined) {
    throw new ConfigError('Automation run metadata must be valid JSON.');
  }
  if (serialized.length > 64_000) {
    throw new ConfigError('Automation run metadata is too large (max 64 KB).');
  }
  return JSON.parse(serialized) as unknown;
}

function toAutomation(row: AutomationRow): Automation {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    kind: row.kind,
    target: row.target,
    schedule: {
      preset: row.schedule_preset,
      time: row.schedule_time,
      weekday: row.schedule_weekday,
      dayOfMonth: row.schedule_day,
      cron: row.schedule_cron,
    },
    enabled: Boolean(row.enabled),
    lastRunAt: row.last_run_at,
    lastStatus: row.last_status,
    runCount: Number(row.run_count),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toAutomationRun(row: AutomationRunRow): AutomationRun {
  return {
    id: row.id,
    automationId: row.automation_id,
    trigger: row.trigger,
    status: row.status,
    output: row.output,
    error: row.error,
    metadata: parseJsonMetadata(row.metadata),
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    durationMs: row.duration_ms === null ? null : Number(row.duration_ms),
  };
}

function automationText(value: unknown, label: string, max: number): string {
  if (typeof value !== 'string') throw new ConfigError(`${label} must be text.`);
  const text = value.trim();
  if (!text) throw new ConfigError(`${label} is required.`);
  if (text.length > max) throw new ConfigError(`${label} is too long.`);
  return text;
}

function automationKind(value: unknown): AutomationKind {
  if (typeof value !== 'string' || !AUTOMATION_KINDS.has(value as AutomationKind)) {
    throw new ConfigError('Invalid automation action.');
  }
  return value as AutomationKind;
}

function automationTime(value: unknown): string {
  const text = typeof value === 'string' ? value.trim() : '';
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(text)) {
    throw new ConfigError('Invalid automation time.');
  }
  return text;
}

function normalizeAutomationSchedule(value: unknown): AutomationSchedule {
  const raw =
    value && typeof value === 'object'
      ? (value as Record<string, unknown>)
      : {};
  const preset = raw.preset;
  if (
    typeof preset !== 'string' ||
    !SCHEDULE_PRESETS.has(preset as AutomationSchedulePreset)
  ) {
    throw new ConfigError('Invalid automation schedule.');
  }
  const schedulePreset = preset as AutomationSchedulePreset;
  const weekday = raw.weekday;
  const day = Number(raw.dayOfMonth ?? raw.day ?? 1);
  const cron = typeof raw.cron === 'string' ? raw.cron.trim() : '';
  const schedule: AutomationSchedule = {
    preset: schedulePreset,
    time: automationTime(raw.time ?? '09:00'),
    weekday:
      typeof weekday === 'string' && WEEKDAYS.has(weekday as AutomationWeekday)
        ? (weekday as AutomationWeekday)
        : 'mon',
    dayOfMonth: Number.isInteger(day) ? Math.min(31, Math.max(1, day)) : 1,
    cron,
  };
  if (schedulePreset === 'custom' && !isValidCron(cron)) {
    throw new ConfigError('Invalid cron expression.');
  }
  return schedule;
}

export function listAutomations(): Automation[] {
  const rows = db
    .prepare(`${automationSelect} ORDER BY id DESC`)
    .all() as unknown as AutomationRow[];
  return rows.map(toAutomation);
}

export function getAutomation(id: number): Automation {
  const row = db
    .prepare(`${automationSelect} WHERE id = ?`)
    .get(id) as AutomationRow | undefined;
  if (!row) throw new ConfigError('Automation does not exist.', 404);
  return toAutomation(row);
}

export function createAutomation(input: unknown): Automation {
  const raw =
    input && typeof input === 'object'
      ? (input as Record<string, unknown>)
      : {};
  const schedule = normalizeAutomationSchedule(raw.schedule);
  const result = db
    .prepare(
      `INSERT INTO automations
        (name, description, kind, target, schedule_preset, schedule_time,
         schedule_weekday, schedule_day, schedule_cron, enabled)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      automationText(raw.name, 'Automation name', 120),
      typeof raw.description === 'string' ? raw.description.trim().slice(0, 2_000) : '',
      automationKind(raw.kind),
      automationText(raw.target, 'Automation target', 50_000),
      schedule.preset,
      schedule.time,
      schedule.weekday,
      schedule.dayOfMonth,
      schedule.cron,
      raw.enabled === false ? 0 : 1,
    );
  return getAutomation(Number(result.lastInsertRowid));
}

export function updateAutomation(
  id: number,
  raw: Record<string, unknown>,
): Automation {
  const current = getAutomation(id);
  const schedule =
    raw.schedule === undefined
      ? current.schedule
      : normalizeAutomationSchedule(raw.schedule);
  db.prepare(
    `UPDATE automations SET
       name = ?, description = ?, kind = ?, target = ?,
       schedule_preset = ?, schedule_time = ?, schedule_weekday = ?,
       schedule_day = ?, schedule_cron = ?, enabled = ?,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`,
  ).run(
    raw.name === undefined
      ? current.name
      : automationText(raw.name, 'Automation name', 120),
    raw.description === undefined
      ? current.description
      : typeof raw.description === 'string'
        ? raw.description.trim().slice(0, 2_000)
        : '',
    raw.kind === undefined ? current.kind : automationKind(raw.kind),
    raw.target === undefined
      ? current.target
      : automationText(raw.target, 'Automation target', 50_000),
    schedule.preset,
    schedule.time,
    schedule.weekday,
    schedule.dayOfMonth,
    schedule.cron,
    raw.enabled === undefined ? (current.enabled ? 1 : 0) : raw.enabled ? 1 : 0,
    id,
  );
  return getAutomation(id);
}

export function deleteAutomation(id: number): void {
  db.prepare('DELETE FROM automation_runs WHERE automation_id = ?').run(id);
  const result = db.prepare('DELETE FROM automations WHERE id = ?').run(id);
  if (Number(result.changes) === 0) {
    throw new ConfigError('Automation does not exist.', 404);
  }
}

export function claimAutomationSchedule(id: number, minute: string): boolean {
  const result = db
    .prepare(
      `UPDATE automations
       SET last_scheduled_at = ?
       WHERE id = ?
         AND (last_scheduled_at IS NULL OR last_scheduled_at <> ?)`,
    )
    .run(minute, id, minute);
  return Number(result.changes) > 0;
}

export function startAutomationRun(
  automationId: number,
  trigger: 'manual' | 'schedule',
  metadataValue?: unknown,
): number {
  const metadata = normalizeJsonMetadata(metadataValue);
  const result = db
    .prepare(
      `INSERT INTO automation_runs (automation_id, trigger, status, metadata)
       VALUES (?, ?, 'running', ?)`,
    )
    .run(automationId, trigger, JSON.stringify(metadata));
  return Number(result.lastInsertRowid);
}

export function finishAutomationRun(
  runId: number,
  automationId: number,
  status: 'ok' | 'error',
  output: string,
  error: string | null,
  durationMs: number,
): void {
  const finishedAt = new Date().toISOString();
  db.prepare(
    `UPDATE automation_runs
     SET status = ?, output = ?, error = ?, finished_at = ?, duration_ms = ?
     WHERE id = ?`,
  ).run(
    status,
    output.slice(0, 100_000),
    error ? error.slice(0, 20_000) : null,
    finishedAt,
    durationMs,
    runId,
  );
  db.prepare(
    `UPDATE automations
     SET last_run_at = ?, last_status = ?, run_count = run_count + 1,
         updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`,
  ).run(finishedAt, status, automationId);
}

export function listAutomationRuns(automationId: number): AutomationRun[] {
  const rows = db
    .prepare(
      `SELECT id, automation_id, trigger, status, output, error, metadata,
              started_at, finished_at, duration_ms
       FROM automation_runs
       WHERE automation_id = ?
       ORDER BY id DESC
       LIMIT 30`,
    )
    .all(automationId) as unknown as AutomationRunRow[];
  return rows.map(toAutomationRun);
}

export function updateAutomationRunMetadata(
  automationId: number,
  runId: number,
  metadataValue: unknown,
): AutomationRun {
  const existing = db
    .prepare(
      `SELECT id, automation_id, trigger, status, output, error, metadata,
              started_at, finished_at, duration_ms
       FROM automation_runs
       WHERE id = ? AND automation_id = ?`,
    )
    .get(runId, automationId) as AutomationRunRow | undefined;
  if (!existing) throw new ConfigError('Automation run does not exist.', 404);
  const metadata = normalizeJsonMetadata(metadataValue);
  db.prepare(
    `UPDATE automation_runs SET metadata = ? WHERE id = ? AND automation_id = ?`,
  ).run(JSON.stringify(metadata), runId, automationId);
  return toAutomationRun({
    ...existing,
    metadata: JSON.stringify(metadata),
  });
}

// ------------------------------------------------------ Home analysis records

export type HomeAnalysisKind = 'ticket' | 'pr';

export type HomeAnalysisRecord = {
  kind: HomeAnalysisKind;
  key: string;
  fingerprint: string;
  state: string;
  todos: string[];
  reason: string;
  jiraUpdate: string | null;
  analyzedAt: string;
};

type HomeAnalysisRow = {
  kind: HomeAnalysisKind;
  key: string;
  fingerprint: string;
  state: string;
  todos: string;
  reason: string;
  jira_update: string | null;
  analyzed_at: string;
};

export function getHomeAnalysis(
  kind: HomeAnalysisKind,
  key: string,
  fingerprint: string,
): HomeAnalysisRecord | null {
  const row = db
    .prepare(
      `SELECT kind, key, fingerprint, state, todos, reason, jira_update, analyzed_at
       FROM home_analyses
       WHERE kind = ? AND key = ? AND fingerprint = ?`,
    )
    .get(kind, key, fingerprint) as HomeAnalysisRow | undefined;
  if (!row) return null;
  let todos: string[] = [];
  try {
    const parsed = JSON.parse(row.todos) as unknown;
    if (Array.isArray(parsed)) {
      todos = parsed
        .filter((item): item is string => typeof item === 'string')
        .map((item) => item.trim())
        .filter(Boolean);
    }
  } catch {
    todos = [];
  }
  return {
    kind: row.kind,
    key: row.key,
    fingerprint: row.fingerprint,
    state: row.state,
    todos,
    reason: row.reason,
    jiraUpdate: row.jira_update,
    analyzedAt: row.analyzed_at,
  };
}

export function saveHomeAnalysis(record: HomeAnalysisRecord): void {
  db.prepare(
    `INSERT INTO home_analyses
       (kind, key, fingerprint, state, todos, reason, jira_update, analyzed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(kind, key) DO UPDATE SET
       fingerprint = excluded.fingerprint,
       state = excluded.state,
       todos = excluded.todos,
       reason = excluded.reason,
       jira_update = excluded.jira_update,
       analyzed_at = excluded.analyzed_at`,
  ).run(
    record.kind,
    record.key,
    record.fingerprint,
    record.state,
    JSON.stringify(record.todos),
    record.reason,
    record.jiraUpdate,
    record.analyzedAt,
  );
}

// ------------------------------------------------------ GitHub review records

export type GithubReviewDocumentKind = 'guide' | 'ai';
export type GithubReviewSessionKind =
  | GithubReviewDocumentKind
  | 'basic'
  | 'comments';

export type GithubReviewDocument = {
  id: number;
  repo: string;
  prNumber: number;
  kind: GithubReviewDocumentKind;
  headSha: string;
  content: string;
  createdAt: string;
  updatedAt: string;
};

export type GithubReviewComment = {
  id: number;
  repo: string;
  prNumber: number;
  body: string;
  answer: string;
  filePath: string;
  lineNumber: number | null;
  side: 'new' | 'old' | null;
  lineText: string;
  diffHunk: string;
  createdAt: string;
  answeredAt: string | null;
};

type GithubReviewDocumentRow = {
  id: number;
  repo: string;
  pr_number: number;
  kind: GithubReviewDocumentKind;
  head_sha: string;
  content: string;
  created_at: string;
  updated_at: string;
};

type GithubReviewCommentRow = {
  id: number;
  repo: string;
  pr_number: number;
  body: string;
  answer: string;
  file_path: string;
  line_number: number | null;
  side: string;
  line_text: string;
  diff_hunk: string;
  created_at: string;
  answered_at: string | null;
};

export function normalizeReviewRepo(value: unknown): string {
  const repo = typeof value === 'string' ? value.trim() : '';
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repo)) {
    throw new ConfigError('Repository must use the owner/name form.', 400);
  }
  return repo;
}

export function normalizeReviewNumber(value: unknown): number {
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(number) || number <= 0) {
    throw new ConfigError('Invalid pull request number.', 400);
  }
  return number;
}

export function normalizeReviewKind(value: unknown): GithubReviewDocumentKind {
  if (value === 'guide' || value === 'ai') return value;
  throw new ConfigError('Review document kind must be guide or ai.', 400);
}

export type GithubReviewTrackedPr = {
  repo: string;
  prNumber: number;
};

/**
 * PRs that still have Basic, Guided or AI review data. Used to keep closed and
 * merged PRs in the overview after GitHub stops returning them.
 */
export function listGithubReviewTrackedPrs(): GithubReviewTrackedPr[] {
  const rows = db
    .prepare(
      `SELECT repo, pr_number FROM github_review_documents
       UNION
       SELECT repo, pr_number FROM github_review_basic
       ORDER BY repo COLLATE NOCASE, pr_number`,
    )
    .all() as unknown as { repo: string; pr_number: number }[];
  return rows.map((row) => ({ repo: row.repo, prNumber: row.pr_number }));
}

/** Deletes all review data stored for one PR. */
export function deleteGithubReviewData(repo: string, prNumber: number): void {
  db.exec('BEGIN');
  try {
    db.prepare(
      'DELETE FROM github_review_documents WHERE repo = ? AND pr_number = ?',
    ).run(repo, prNumber);
    db.prepare(
      'DELETE FROM github_review_basic WHERE repo = ? AND pr_number = ?',
    ).run(repo, prNumber);
    db.prepare(
      'DELETE FROM github_review_comments WHERE repo = ? AND pr_number = ?',
    ).run(repo, prNumber);
    db.prepare(
      'DELETE FROM github_review_sessions WHERE repo = ? AND pr_number = ?',
    ).run(repo, prNumber);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function toReviewDocument(row: GithubReviewDocumentRow): GithubReviewDocument {
  return {
    id: row.id,
    repo: row.repo,
    prNumber: row.pr_number,
    kind: row.kind,
    headSha: row.head_sha,
    content: row.content,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function toReviewComment(row: GithubReviewCommentRow): GithubReviewComment {
  return {
    id: row.id,
    repo: row.repo,
    prNumber: row.pr_number,
    body: row.body,
    answer: row.answer,
    filePath: row.file_path,
    lineNumber: row.line_number,
    side: row.side === 'new' || row.side === 'old' ? row.side : null,
    lineText: row.line_text,
    diffHunk: row.diff_hunk,
    createdAt: row.created_at,
    answeredAt: row.answered_at,
  };
}

const reviewDocumentSelect = `
  id, repo, pr_number, kind, head_sha, content, created_at, updated_at
`;

const reviewCommentSelect = `
  id, repo, pr_number, body, answer, file_path, line_number, side,
  line_text, diff_hunk, created_at, answered_at
`;

export function getGithubReviewDocument(
  repo: string,
  prNumber: number,
  kind: GithubReviewDocumentKind,
): GithubReviewDocument | null {
  const row = db
    .prepare(
      `SELECT ${reviewDocumentSelect} FROM github_review_documents
       WHERE repo = ? AND pr_number = ? AND kind = ?`,
    )
    .get(repo, prNumber, kind) as GithubReviewDocumentRow | undefined;
  return row ? toReviewDocument(row) : null;
}

export function saveGithubReviewDocument(
  repo: string,
  prNumber: number,
  kind: GithubReviewDocumentKind,
  content: string,
  headSha = '',
): GithubReviewDocument {
  const text = typeof content === 'string' ? content : '';
  if (text.length > 2_000_000) {
    throw new ConfigError('Review document cannot exceed 2 MB.', 400);
  }
  db.prepare(
    `INSERT INTO github_review_documents (repo, pr_number, kind, head_sha, content)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(repo, pr_number, kind) DO UPDATE SET
       head_sha = excluded.head_sha,
       content = excluded.content,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
  ).run(repo, prNumber, kind, headSha, text);
  const saved = getGithubReviewDocument(repo, prNumber, kind);
  if (!saved) throw new ConfigError('Could not save the review document.', 500);
  return saved;
}

export function listGithubReviewComments(
  repo: string,
  prNumber: number,
): GithubReviewComment[] {
  const rows = db
    .prepare(
      `SELECT ${reviewCommentSelect} FROM github_review_comments
       WHERE repo = ? AND pr_number = ?
       ORDER BY id`,
    )
    .all(repo, prNumber) as unknown as GithubReviewCommentRow[];
  return rows.map(toReviewComment);
}

export function getGithubReviewComment(id: number): GithubReviewComment {
  const row = db
    .prepare(`SELECT ${reviewCommentSelect} FROM github_review_comments WHERE id = ?`)
    .get(id) as GithubReviewCommentRow | undefined;
  if (!row) throw new ConfigError('Review comment does not exist.', 404);
  return toReviewComment(row);
}

export function createGithubReviewComment(
  repo: string,
  prNumber: number,
  body: string,
  context: {
    filePath?: unknown;
    lineNumber?: unknown;
    side?: unknown;
    lineText?: unknown;
    diffHunk?: unknown;
  } = {},
): GithubReviewComment {
  const text = typeof body === 'string' ? body.trim() : '';
  if (!text) throw new ConfigError('Comment cannot be empty.', 400);
  if (text.length > 20_000) throw new ConfigError('Comment cannot exceed 20 KB.', 400);

  let filePath = '';
  let lineNumber: number | null = null;
  let side: 'new' | 'old' | null = null;
  if (typeof context.filePath === 'string' && context.filePath.trim()) {
    filePath = context.filePath.trim();
    if (filePath.length > 1_000) {
      throw new ConfigError('Comment file path is too long.', 400);
    }
    const parsedLine = Number(context.lineNumber);
    if (!Number.isInteger(parsedLine) || parsedLine <= 0) {
      throw new ConfigError('Comment line number is invalid.', 400);
    }
    if (context.side !== 'new' && context.side !== 'old') {
      throw new ConfigError('Comment side is invalid.', 400);
    }
    lineNumber = parsedLine;
    side = context.side;
  }
  const lineText =
    filePath && typeof context.lineText === 'string'
      ? context.lineText.slice(0, 4_000)
      : '';
  const diffHunk =
    filePath && typeof context.diffHunk === 'string'
      ? context.diffHunk.slice(0, 12_000)
      : '';

  const result = db
    .prepare(
      `INSERT INTO github_review_comments
         (repo, pr_number, body, file_path, line_number, side, line_text, diff_hunk)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      repo,
      prNumber,
      text,
      filePath,
      lineNumber,
      side ?? '',
      lineText,
      diffHunk,
    );
  return getGithubReviewComment(Number(result.lastInsertRowid));
}

export function deleteGithubReviewComment(id: number): void {
  const result = db.prepare('DELETE FROM github_review_comments WHERE id = ?').run(id);
  if (Number(result.changes) === 0) {
    throw new ConfigError('Review comment does not exist.', 404);
  }
}

export function answerGithubReviewComment(
  id: number,
  answer: string,
): GithubReviewComment {
  getGithubReviewComment(id);
  db.prepare(
    `UPDATE github_review_comments
     SET answer = ?, answered_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
     WHERE id = ?`,
  ).run(answer, id);
  return getGithubReviewComment(id);
}

export function getGithubReviewSession(
  repo: string,
  prNumber: number,
  kind: GithubReviewSessionKind,
): string | null {
  const row = db
    .prepare(
      `SELECT session_id FROM github_review_sessions
       WHERE repo = ? AND pr_number = ? AND kind = ?`,
    )
    .get(repo, prNumber, kind) as { session_id: string } | undefined;
  return row?.session_id || null;
}

export function saveGithubReviewSession(
  repo: string,
  prNumber: number,
  kind: GithubReviewSessionKind,
  sessionId: string,
): void {
  const value = typeof sessionId === 'string' ? sessionId.trim() : '';
  if (!value) throw new ConfigError('OpenCode session id is required.', 400);
  if (value.length > 200) throw new ConfigError('OpenCode session id is too long.', 400);
  db.prepare(
    `INSERT INTO github_review_sessions (repo, pr_number, kind, session_id)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(repo, pr_number, kind) DO UPDATE SET
       session_id = excluded.session_id,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
  ).run(repo, prNumber, kind, value);
}

export type GithubReviewHiddenHunk = {
  file: string;
  hunk: number;
  reason: string;
};

export type GithubReviewHidden = {
  files: string[];
  hunks: GithubReviewHiddenHunk[];
};

export type GithubReviewBasic = {
  id: number;
  repo: string;
  prNumber: number;
  summary: string;
  hidden: GithubReviewHidden;
  headSha: string;
  createdAt: string;
  updatedAt: string;
};

type GithubReviewBasicRow = {
  id: number;
  repo: string;
  pr_number: number;
  summary: string;
  hidden: string;
  head_sha: string;
  created_at: string;
  updated_at: string;
};

function normalizeHidden(raw: unknown): GithubReviewHidden {
  let value: unknown = raw;
  if (typeof raw === 'string') {
    try {
      value = JSON.parse(raw) as unknown;
    } catch {
      value = null;
    }
  }
  if (!value || typeof value !== 'object') return { files: [], hunks: [] };

  const source = value as { files?: unknown; hunks?: unknown };
  const files = Array.isArray(source.files)
    ? [
        ...new Set(
          source.files
            .filter((item): item is string => typeof item === 'string')
            .map((item) => item.trim())
            .filter(Boolean),
        ),
      ].slice(0, 1_000)
    : [];

  const seen = new Set<string>();
  const hunks: GithubReviewHiddenHunk[] = [];
  if (Array.isArray(source.hunks)) {
    for (const item of source.hunks) {
      if (!item || typeof item !== 'object') continue;
      const entry = item as { file?: unknown; hunk?: unknown; reason?: unknown };
      const file =
        typeof entry.file === 'string' ? entry.file.trim() : '';
      const hunk =
        typeof entry.hunk === 'number' ? entry.hunk : Number(entry.hunk);
      if (!file || !Number.isInteger(hunk) || hunk < 0) continue;
      const key = `${file}#${hunk}`;
      if (seen.has(key)) continue;
      seen.add(key);
      hunks.push({
        file,
        hunk,
        reason:
          typeof entry.reason === 'string' ? entry.reason.trim().slice(0, 300) : '',
      });
      if (hunks.length >= 1_000) break;
    }
  }

  return { files, hunks };
}

function toReviewBasic(row: GithubReviewBasicRow): GithubReviewBasic {
  return {
    id: row.id,
    repo: row.repo,
    prNumber: row.pr_number,
    summary: row.summary,
    hidden: normalizeHidden(row.hidden),
    headSha: row.head_sha,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const reviewBasicSelect = `
  id, repo, pr_number, summary, hidden, head_sha, created_at, updated_at
`;

export function getGithubReviewBasic(
  repo: string,
  prNumber: number,
): GithubReviewBasic | null {
  const row = db
    .prepare(
      `SELECT ${reviewBasicSelect} FROM github_review_basic
       WHERE repo = ? AND pr_number = ?`,
    )
    .get(repo, prNumber) as GithubReviewBasicRow | undefined;
  return row ? toReviewBasic(row) : null;
}

export function saveGithubReviewBasic(
  repo: string,
  prNumber: number,
  summary: string,
  hidden: unknown,
  headSha = '',
): GithubReviewBasic {
  const text = typeof summary === 'string' ? summary.trim() : '';
  if (text.length > 200_000) {
    throw new ConfigError('Review summary cannot exceed 200 KB.', 400);
  }
  const normalized = normalizeHidden(hidden);
  db.prepare(
    `INSERT INTO github_review_basic (repo, pr_number, summary, hidden, head_sha)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(repo, pr_number) DO UPDATE SET
       summary = excluded.summary,
       hidden = excluded.hidden,
       head_sha = excluded.head_sha,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
  ).run(repo, prNumber, text, JSON.stringify(normalized), headSha);
  const saved = getGithubReviewBasic(repo, prNumber);
  if (!saved) throw new ConfigError('Could not save the review summary.', 500);
  return saved;
}

// ------------------------------------------------------------------ Notifications

export type NotificationScope = 'global' | 'profile';
export type NotificationTone = 'info' | 'warn' | 'danger' | 'ok';

export type NotificationItem = {
  id: string;
  scope: NotificationScope;
  source: { en: string; es: string };
  tone: NotificationTone;
  icon: string;
  title: { en: string; es: string };
  body: { en: string; es: string };
  href: string;
  createdAt: string;
  read: boolean;
};

type NotificationRow = {
  id: number;
  scope: NotificationScope;
  source_en: string;
  source_es: string;
  tone: NotificationTone;
  icon: string;
  title_en: string;
  title_es: string;
  body_en: string;
  body_es: string;
  href: string;
  created_at: string;
  is_read: number;
};

function toNotificationItem(row: NotificationRow): NotificationItem {
  return {
    id: String(row.id),
    scope: row.scope,
    source: { en: row.source_en, es: row.source_es },
    tone: row.tone,
    icon: row.icon,
    title: { en: row.title_en, es: row.title_es },
    body: { en: row.body_en, es: row.body_es },
    href: row.href,
    createdAt: row.created_at,
    read: row.is_read === 1,
  };
}

export function listNotifications(): NotificationItem[] {
  const profileId = currentSettingsProfileId();
  const rows = db
    .prepare(
      `SELECT n.id, n.scope, n.source_en, n.source_es, n.tone, n.icon,
              n.title_en, n.title_es, n.body_en, n.body_es, n.href,
              n.created_at, COALESCE(s.is_read, n.read_by_default) AS is_read
       FROM notifications n
       LEFT JOIN notification_states s
         ON s.notification_id = n.id AND s.profile_id = ?
       WHERE (n.scope = 'global' OR (n.scope = 'profile' AND n.profile_id = ?))
         AND COALESCE(s.dismissed, 0) = 0
       ORDER BY n.created_at DESC, n.id DESC`,
    )
    .all(profileId, profileId) as unknown as NotificationRow[];
  return rows.map(toNotificationItem);
}

function notificationId(value: string): number {
  const id = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(id) || id < 1) {
    throw new ConfigError('Notification not found.', 404);
  }
  return id;
}

function assertNotificationVisible(id: number, profileId: number): void {
  const row = db
    .prepare(
      `SELECT id FROM notifications
       WHERE id = ?
         AND (scope = 'global' OR (scope = 'profile' AND profile_id = ?))`,
    )
    .get(id, profileId);
  if (!row) throw new ConfigError('Notification not found.', 404);
}

function localizedNotificationText(
  value: unknown,
  enFallback: unknown,
  esFallback: unknown,
  label: string,
  max: number,
  required = false,
): { en: string; es: string } {
  let en = '';
  let es = '';
  if (typeof value === 'string') {
    en = value.trim();
    es = en;
  } else if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    if (typeof obj.en === 'string') en = obj.en.trim();
    if (typeof obj.es === 'string') es = obj.es.trim();
  }
  if (!en && typeof enFallback === 'string') en = enFallback.trim();
  if (!es && typeof esFallback === 'string') es = esFallback.trim();
  if (!en && es) en = es;
  if (!es && en) es = en;

  if (required && !en && !es) {
    throw new ConfigError(`${label} is required.`);
  }
  if (en.length > max || es.length > max) {
    throw new ConfigError(`${label} is too long.`);
  }
  return { en, es };
}

export function createNotification(raw: Record<string, unknown>): NotificationItem {
  const scopeRaw = raw.scope === undefined ? 'profile' : String(raw.scope).trim().toLowerCase();
  if (scopeRaw !== 'profile' && scopeRaw !== 'global') {
    throw new ConfigError('Notification scope must be profile or global.');
  }
  const scope: NotificationScope = scopeRaw;

  const toneRaw = raw.tone === undefined ? 'info' : String(raw.tone).trim().toLowerCase();
  if (toneRaw !== 'info' && toneRaw !== 'warn' && toneRaw !== 'danger' && toneRaw !== 'ok') {
    throw new ConfigError('Notification tone must be info, ok, warn, or danger.');
  }
  const tone: NotificationTone = toneRaw;

  const iconRaw = raw.icon === undefined ? 'bell' : String(raw.icon).trim();
  const icon = iconRaw || 'bell';
  if (icon.length > 40 || !/^[a-z0-9-]+$/i.test(icon)) {
    throw new ConfigError('Invalid notification icon.');
  }

  const title = localizedNotificationText(raw.title, raw.titleEn, raw.titleEs, 'Title', 200, true);
  const body = localizedNotificationText(raw.body, raw.bodyEn, raw.bodyEs, 'Body', 2_000, false);
  const source = localizedNotificationText(
    raw.source,
    raw.sourceEn,
    raw.sourceEs,
    'Source',
    80,
    false,
  );

  const hrefRaw = raw.href === undefined ? '/' : String(raw.href).trim();
  const href = hrefRaw || '/';
  if (href.length > 500 || !href.startsWith('/')) {
    throw new ConfigError('Notification href must be an internal path starting with "/".');
  }

  const readByDefault =
    raw.read === true || raw.read === 1 || raw.read === 'true' ? 1 : 0;

  const profileId = scope === 'global' ? null : currentSettingsProfileId();
  const result = db
    .prepare(
      `INSERT INTO notifications
         (scope, profile_id, source_en, source_es, tone, icon,
          title_en, title_es, body_en, body_es, href, read_by_default)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      scope,
      profileId,
      source.en,
      source.es,
      tone,
      icon,
      title.en,
      title.es,
      body.en,
      body.es,
      href,
      readByDefault,
    );

  const id = Number(result.lastInsertRowid);
  const row = db
    .prepare(
      `SELECT id, scope, source_en, source_es, tone, icon,
              title_en, title_es, body_en, body_es, href,
              created_at, read_by_default AS is_read
       FROM notifications
       WHERE id = ? AND (scope = 'global' OR profile_id = ?)`,
    )
    .get(id, currentSettingsProfileId()) as NotificationRow | undefined;
  if (!row) throw new ConfigError('Notification could not be loaded.', 500);
  return toNotificationItem(row);
}

export function setNotificationRead(id: string, read: unknown): { ok: true } {
  const profileId = currentSettingsProfileId();
  const notification = notificationId(id);
  assertNotificationVisible(notification, profileId);
  const isRead = read === true || read === 1 || read === 'true' ? 1 : 0;
  db.prepare(
    `INSERT INTO notification_states (notification_id, is_read, dismissed)
     VALUES (?, ?, 0)
     ON CONFLICT(notification_id) DO UPDATE SET
       is_read = excluded.is_read,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
  ).run(notification, isRead);
  return { ok: true };
}

export function dismissNotification(id: string): { ok: true } {
  const profileId = currentSettingsProfileId();
  const notification = notificationId(id);
  assertNotificationVisible(notification, profileId);
  db.prepare(
    `INSERT INTO notification_states (notification_id, is_read, dismissed)
     VALUES (?, 1, 1)
     ON CONFLICT(notification_id) DO UPDATE SET
       is_read = 1,
       dismissed = 1,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
  ).run(notification);
  return { ok: true };
}

export function markAllNotificationsRead(): { ok: true } {
  const profileId = currentSettingsProfileId();
  db.prepare(
    `INSERT INTO notification_states (profile_id, notification_id, is_read, dismissed)
     SELECT ?, n.id, 1, 0
     FROM notifications n
     LEFT JOIN notification_states s
       ON s.profile_id = ? AND s.notification_id = n.id
     WHERE (n.scope = 'global' OR (n.scope = 'profile' AND n.profile_id = ?))
       AND COALESCE(s.dismissed, 0) = 0
     ON CONFLICT(profile_id, notification_id) DO UPDATE SET
       is_read = 1,
       updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
  ).run(profileId, profileId, profileId);
  return { ok: true };
}

export function resetNotifications(): { ok: true } {
  const profileId = currentSettingsProfileId();
  db.prepare('DELETE FROM notification_states WHERE profile_id = ?').run(profileId);
  return { ok: true };
}
