// Levanta el dashboard con un fake de AWS para previsualizar la sección /aws.
// Elige puertos libres para no chocar con `npm run dev` ni con otro demo.
import { spawn } from 'node:child_process';
import net from 'node:net';

async function isFree(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.unref();
    probe.once('error', () => resolve(false));
    probe.once('listening', () => probe.close(() => resolve(true)));
    probe.listen(port, '127.0.0.1');
  });
}

async function pickFree(preferred) {
  for (let port = preferred; port < preferred + 50; port += 1) {
    if (await isFree(port)) return port;
  }
  throw new Error(`No encontré un puerto libre a partir de ${preferred}`);
}

const awsPort = process.env.DEMO_AWS_PORT
  ? Number(process.env.DEMO_AWS_PORT)
  : await pickFree(3998);
const apiPort = process.env.DEMO_API_PORT ? Number(process.env.DEMO_API_PORT) : await pickFree(3010);
const webPort = process.env.DEMO_WEB_PORT ? Number(process.env.DEMO_WEB_PORT) : await pickFree(5175);

const env = {
  ...process.env,
  AWS_ACCESS_KEY_ID: 'demo',
  AWS_SECRET_ACCESS_KEY: 'demo',
  AWS_REGION: 'us-east-1',
  AWS_ENDPOINT_URL: `http://127.0.0.1:${awsPort}`,
  DEMO_AWS_PORT: String(awsPort),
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
  run(process.execPath, ['scripts/fake-aws.mjs']),
  run('npm', ['run', 'dev', '-w', 'server']),
  run('npm', ['run', 'dev', '-w', 'web', '--', '--port', String(webPort), '--strictPort']),
];

console.log(`\n[demo] Dashboard con datos falsos: http://localhost:${webPort}/aws`);
console.log('[demo] Ctrl+C para cortar.\n');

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
      console.error(`[demo] un proceso terminó con código ${code}`);
      stop(code);
    }
  });
}
