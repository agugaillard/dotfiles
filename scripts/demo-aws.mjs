// Levanta el dashboard con un fake de AWS para previsualizar la sección /aws.
// Usa puertos propios (3010 backend, 5175 web) para no chocar con `npm run dev`.
import { spawn } from 'node:child_process';

const API_PORT = process.env.DEMO_API_PORT ?? '3010';
const WEB_PORT = process.env.DEMO_WEB_PORT ?? '5175';

const env = {
  ...process.env,
  AWS_ACCESS_KEY_ID: 'demo',
  AWS_SECRET_ACCESS_KEY: 'demo',
  AWS_REGION: 'us-east-1',
  AWS_ENDPOINT_URL: 'http://127.0.0.1:3998',
  PORT: API_PORT,
  VITE_API_TARGET: `http://127.0.0.1:${API_PORT}`,
};

function run(command, args, options = {}) {
  return spawn(command, args, { stdio: 'inherit', env, ...options });
}

const fake = run(process.execPath, ['scripts/fake-aws.mjs']);
const server = run('npm', ['run', 'dev', '-w', 'server']);
const web = run('npm', ['run', 'dev', '-w', 'web', '--', '--port', WEB_PORT, '--strictPort']);

console.log(`\n[demo] Dashboard con datos falsos: http://localhost:${WEB_PORT}/aws`);
console.log('[demo] Ctrl+C para cortar.\n');

let stopping = false;
function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of [fake, server, web]) child.kill();
  setTimeout(() => process.exit(code), 150);
}

process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

for (const child of [fake, server, web]) {
  child.on('exit', (code) => {
    if (code && !stopping) {
      console.error(`[demo] un proceso terminó con código ${code}`);
      stop(code);
    }
  });
}
