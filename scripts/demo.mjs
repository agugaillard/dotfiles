// Starts the dashboard with a local fake to preview AWS, GitHub, or Jira.
// Usage: node scripts/demo.mjs aws | github | jira
import { spawn } from 'node:child_process';
import net from 'node:net';

const modeName = process.argv[2] ?? 'aws';

const modes = {
  aws: {
    label: 'AWS',
    fake: 'scripts/fake-aws.mjs',
    path: '/aws',
    preferred: { fake: 3998, api: 3010, web: 5175 },
    env: (fakePort) => ({
      AWS_ACCESS_KEY_ID: 'demo',
      AWS_SECRET_ACCESS_KEY: 'demo',
      AWS_REGION: 'us-east-1',
      AWS_ENDPOINT_URL: `http://127.0.0.1:${fakePort}`,
    }),
  },
  github: {
    label: 'GitHub',
    fake: 'scripts/fake-github.mjs',
    path: '/github',
    preferred: { fake: 3997, api: 3020, web: 5185 },
    env: (fakePort) => ({
      GITHUB_TOKEN: 'demo',
      GITHUB_REPOS: 'acme/api,acme/web,acme/infra',
      GITHUB_API_URL: `http://127.0.0.1:${fakePort}`,
    }),
  },
  jira: {
    label: 'Jira',
    fake: 'scripts/fake-jira.mjs',
    path: '/jira',
    preferred: { fake: 3996, api: 3030, web: 5195 },
    env: (fakePort) => ({
      JIRA_BASE_URL: `http://127.0.0.1:${fakePort}`,
      JIRA_EMAIL: 'demo@example.com',
      JIRA_API_TOKEN: 'demo',
    }),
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

const env = {
  ...process.env,
  ...mode.env(fakePort),
  DEMO_FAKE_PORT: String(fakePort),
  PORT: String(apiPort),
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
