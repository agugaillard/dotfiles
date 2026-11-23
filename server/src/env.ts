import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '../..');
const envFile = process.env.ENV_FILE
  ? path.resolve(projectRoot, process.env.ENV_FILE)
  : path.join(projectRoot, '.env');

try {
  const parsed = parseEnv(fs.readFileSync(envFile, 'utf8'));
  for (const [key, value] of Object.entries(parsed)) {
    // Variables already defined in the environment take priority (useful for demos).
    if (process.env[key] === undefined) process.env[key] = value;
  }
} catch {
  // No .env: environment variables or defaults are used.
}
