// Starts the dashboard with a local fake to preview AWS, GitHub, or Jira.
// Usage: node scripts/demo.mjs aws | github | jira
import { spawn } from 'node:child_process';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { DatabaseSync } from 'node:sqlite';

const modeName = process.argv[2] ?? 'aws';

const modes = {
  aws: {
    label: 'AWS',
    fake: 'scripts/fake-aws.mjs',
    path: '/aws',
    preferred: { fake: 3998, api: 3010, web: 5175 },
    settings: (fakePort) => ({
      aws_region: 'us-east-1',
      aws_endpoint: `http://127.0.0.1:${fakePort}`,
    }),
    env: () => ({
      AWS_ACCESS_KEY_ID: 'demo',
      AWS_SECRET_ACCESS_KEY: 'demo',
    }),
  },
  github: {
    label: 'GitHub',
    fake: 'scripts/fake-github.mjs',
    path: '/github',
    preferred: { fake: 3997, api: 3020, web: 5185 },
    settings: () => ({}),
    account: (fakePort) => ({
      kind: 'github',
      name: 'Demo GitHub',
      config: {
        token: 'demo',
        repos: ['acme/api', 'acme/web', 'acme/infra'],
        apiUrl: `http://127.0.0.1:${fakePort}`,
        graphqlUrl: `http://127.0.0.1:${fakePort}/graphql`,
      },
    }),
    env: () => ({}),
  },
  jira: {
    label: 'Jira',
    fake: 'scripts/fake-jira.mjs',
    path: '/jira',
    preferred: { fake: 3996, api: 3030, web: 5195 },
    settings: () => ({}),
    account: (fakePort) => ({
      kind: 'jira',
      name: 'Demo Jira',
      config: {
        baseUrl: `http://127.0.0.1:${fakePort}`,
        email: 'demo@example.com',
        apiToken: 'demo',
        apiVersion: '3',
        projects: ['ABC', 'OPS'],
      },
    }),
    env: () => ({}),
  },
};

const mode = modes[modeName];
if (!mode) {
  console.error(`[demo] unknown mode: ${modeName}. Use "aws", "github", or "jira".`);
  process.exit(1);
}

async function isFree(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.unref();
    probe.once('error', () => resolve(false));
    probe.once('listening', () => probe.close(() => resolve(true)));
    probe.listen(port, '127.0.0.1');
  });
}

async function pickFree(preferred, envName) {
  const explicit = process.env[envName];
  if (explicit) {
    const port = Number(explicit);
    if (!(await isFree(port))) throw new Error(`Port ${port} for ${envName} is busy`);
    return port;
  }
  for (let port = preferred; port < preferred + 50; port += 1) {
    if (await isFree(port)) return port;
  }
  throw new Error(`Could not find a free port starting at ${preferred}`);
}

const fakePort = await pickFree(mode.preferred.fake, 'DEMO_FAKE_PORT');
const apiPort = await pickFree(mode.preferred.api, 'DEMO_API_PORT');
const webPort = await pickFree(mode.preferred.web, 'DEMO_WEB_PORT');
const dbPath = path.join(os.tmpdir(), `xj-demo-${modeName}-${process.pid}.sqlite`);

// Seed a disposable SQLite database so the demo never depends on .env.
const db = new DatabaseSync(dbPath);
db.exec(`
  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE TABLE IF NOT EXISTS integration_accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL,
    name TEXT NOT NULL COLLATE NOCASE,
    config TEXT NOT NULL DEFAULT '{}',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
    UNIQUE (kind, name)
  );
`);
const upsertSetting = db.prepare(
  `INSERT INTO app_settings (key, value) VALUES (?, ?)
   ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
);
upsertSetting.run('port', String(apiPort));
upsertSetting.run('host', '127.0.0.1');
upsertSetting.run('dashboard_name', 'xj demo');
for (const [key, value] of Object.entries(mode.settings(fakePort))) {
  upsertSetting.run(key, String(value));
}
if (mode.account) {
  const account = mode.account(fakePort);
  db.prepare('INSERT INTO integration_accounts (kind, name, config) VALUES (?, ?, ?)').run(
    account.kind,
    account.name,
    JSON.stringify(account.config),
  );
}
db.close();

const env = {
  ...process.env,
  ...mode.env(fakePort),
  XJ_DB_PATH: dbPath,
  DEMO_FAKE_PORT: String(fakePort),
  VITE_API_TARGET: `http://127.0.0.1:${apiPort}`,
};

function run(command, args) {
  return spawn(command, args, {
    stdio: 'inherit',
    env,
    detached: process.platform !== 'win32',
  });
}

const children = [
  run(process.execPath, [mode.fake]),
  run('npm', ['run', 'dev', '-w', 'server']),
  run('npm', ['run', 'dev', '-w', 'web', '--', '--port', String(webPort), '--strictPort']),
];

console.log(`\n[demo] ${mode.label} with fake data: http://localhost:${webPort}${mode.path}`);
console.log('[demo] Press Ctrl+C to stop.\n');

let stopping = false;
function killTree(child) {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    child.kill();
    return;
  }
  try {
    process.kill(-child.pid, 'SIGTERM');
  } catch {
    child.kill();
  }
}

function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) killTree(child);
  for (const suffix of ['', '-wal', '-shm']) {
    try {
      fs.unlinkSync(`${dbPath}${suffix}`);
    } catch {
      // file may not exist
    }
  }
  setTimeout(() => process.exit(code), 200);
}

process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

for (const child of children) {
  child.on('exit', (code) => {
    if (code && !stopping) {
      console.error(`[demo] a process exited with code ${code}`);
      stop(code);
    }
  });
}
