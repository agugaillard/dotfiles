import { execFile } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '../..');

const RUN_TIMEOUT_MS = 20_000;
const MAX_OUTPUT = 1024 * 1024;

export type TaskRunResult = {
  ok: boolean;
  code: number | null;
  stdout: string;
  stderr: string;
  timedOut?: boolean;
};

function shellCommand(command: string): { file: string; args: string[] } {
  if (process.platform === 'win32') {
    return {
      file: process.env.COMSPEC || 'powershell.exe',
      args: ['-NoProfile', '-Command', command],
    };
  }
  return {
    file: process.env.SHELL || '/bin/bash',
    args: ['-lc', command],
  };
}

export async function runTaskSnippet(command: string): Promise<TaskRunResult> {
  const { file, args } = shellCommand(command);
  try {
    const { stdout, stderr } = await execFileAsync(file, args, {
      cwd: projectRoot,
      timeout: RUN_TIMEOUT_MS,
      maxBuffer: MAX_OUTPUT,
      env: process.env,
    });
    return {
      ok: true,
      code: 0,
      stdout,
      stderr,
    };
  } catch (error) {
    const failure = error as Error & {
      code?: number | string | null;
      killed?: boolean;
      signal?: string;
      stdout?: string | Buffer;
      stderr?: string | Buffer;
    };
    return {
      ok: false,
      code: typeof failure.code === 'number' ? failure.code : null,
      stdout: failure.stdout ? String(failure.stdout) : '',
      stderr:
        failure.stderr ? String(failure.stderr) : failure.message || 'Command failed',
      ...(failure.killed || failure.signal === 'SIGTERM'
        ? { timedOut: true }
        : {}),
    };
  }
}
