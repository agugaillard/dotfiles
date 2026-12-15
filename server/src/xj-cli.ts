import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ConfigError } from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '../..');
const cliDirectory = path.join(projectRoot, 'cli');
const BINARY_NAME = 'xj-cli';

export type XjCliStatus = {
  installed: boolean;
  path: string;
  directory: string;
  inPath: boolean;
  sourceAvailable: boolean;
};

function expandHome(value: string): string {
  return value.startsWith('~') ? path.join(os.homedir(), value.slice(1)) : value;
}

function pathEntries(): string[] {
  const entries = (process.env.PATH ?? '').split(path.delimiter).filter(Boolean);
  const seen = new Set<string>();
  const result: string[] = [];
  for (const entry of entries) {
    const resolved = path.resolve(expandHome(entry));
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    result.push(resolved);
  }
  return result;
}

function directoryInPath(directory: string): boolean {
  const target = path.resolve(directory);
  let realTarget = target;
  try {
    realTarget = fs.realpathSync(target);
  } catch {
    // Directory may not exist yet.
  }
  return pathEntries().some((entry) => {
    if (entry === target) return true;
    try {
      return fs.realpathSync(entry) === target || fs.realpathSync(entry) === realTarget;
    } catch {
      return false;
    }
  });
}

function isWritableDirectory(directory: string): boolean {
  try {
    if (!fs.statSync(directory).isDirectory()) return false;
    fs.accessSync(directory, fs.constants.W_OK);
    return true;
  } catch {
    try {
      const parent = path.dirname(directory);
      if (!fs.statSync(parent).isDirectory()) return false;
      fs.accessSync(parent, fs.constants.W_OK);
      return true;
    } catch {
      return false;
    }
  }
}

function installDirectory(): string {
  const home = os.homedir();
  const preferred = path.join(home, '.local', 'bin');
  if (directoryInPath(preferred)) return preferred;
  const candidates = [path.join(home, 'bin'), ...pathEntries()];
  for (const candidate of candidates) {
    if (!directoryInPath(candidate)) continue;
    if (isWritableDirectory(candidate)) return candidate;
  }
  return preferred;
}

function sourceAvailable(): boolean {
  return fs.existsSync(path.join(cliDirectory, 'cmd', 'xj-cli', 'main.go'));
}

export function getXjCliStatus(): XjCliStatus {
  const directory = installDirectory();
  const binaryPath = path.join(directory, BINARY_NAME);
  let installed = false;
  try {
    fs.accessSync(binaryPath, fs.constants.X_OK);
    installed = fs.statSync(binaryPath).isFile();
  } catch {
    installed = false;
  }
  return {
    installed,
    path: binaryPath,
    directory,
    inPath: directoryInPath(directory),
    sourceAvailable: sourceAvailable(),
  };
}

function findExecutable(name: string): string | null {
  if (name.includes(path.sep)) {
    try {
      fs.accessSync(name, fs.constants.X_OK);
      return name;
    } catch {
      return null;
    }
  }
  for (const directory of pathEntries()) {
    const candidate = path.join(directory, name);
    try {
      if (fs.statSync(candidate).isFile()) {
        fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      }
    } catch {
      // keep looking
    }
  }
  return null;
}

function findGoBinary(): string | null {
  const configured = process.env.GO_BINARY?.trim();
  if (configured) {
    const found = findExecutable(configured);
    if (found) return found;
  }
  for (const candidate of [
    'go',
    '/opt/homebrew/bin/go',
    '/usr/local/bin/go',
    '/usr/bin/go',
    path.join(os.homedir(), '.asdf', 'shims', 'go'),
    path.join(os.homedir(), '.local', 'share', 'mise', 'shims', 'go'),
  ]) {
    const found = findExecutable(candidate);
    if (found) return found;
  }
  return null;
}

function runCommand(
  binary: string,
  args: string[],
  cwd: string,
  timeoutMs: number,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const child = spawn(binary, args, {
      cwd,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    const append = (chunk: Buffer) => {
      output += chunk.toString();
      if (output.length > 20_000) output = output.slice(-20_000);
    };
    child.stdout?.on('data', append);
    child.stderr?.on('data', append);
    const timer = setTimeout(() => {
      child.kill('SIGTERM');
      setTimeout(() => child.kill('SIGKILL'), 2_000).unref();
    }, timeoutMs);
    timer.unref();
    child.on('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) {
        resolve();
        return;
      }
      const detail = output.trim() || `command exited with code ${code ?? 'unknown'}`;
      reject(new Error(detail));
    });
  });
}

async function currentCommit(): Promise<string> {
  const git = findExecutable('git');
  if (!git) return 'dev';
  return new Promise<string>((resolve) => {
    let output = '';
    const child = spawn(git, ['rev-parse', '--short', 'HEAD'], {
      cwd: projectRoot,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    child.stdout?.on('data', (chunk: Buffer) => {
      output += chunk.toString();
    });
    child.on('error', () => resolve('dev'));
    child.on('close', (code) => {
      const commit = output.trim();
      resolve(code === 0 && commit ? commit : 'dev');
    });
  });
}

export async function installXjCli(): Promise<XjCliStatus> {
  if (!sourceAvailable()) {
    throw new ConfigError('The xj-cli source is not available in this installation.', 500);
  }
  const goBinary = findGoBinary();
  if (!goBinary) {
    throw new ConfigError(
      'Go is required to build xj-cli, but it was not found on this machine.',
      500,
    );
  }
  const directory = installDirectory();
  const binaryPath = path.join(directory, BINARY_NAME);
  fs.mkdirSync(directory, { recursive: true });
  if (!directoryInPath(directory)) {
    process.env.PATH = `${directory}${path.delimiter}${process.env.PATH ?? ''}`;
  }
  const commit = await currentCommit();
  const tempPath = path.join(
    directory,
    `.${BINARY_NAME}.${process.pid}.${Date.now()}.tmp`,
  );
  try {
    await runCommand(
      goBinary,
      [
        'build',
        '-ldflags',
        `-X xj/cli/internal/cmd.Commit=${commit}`,
        '-o',
        tempPath,
        './cmd/xj-cli',
      ],
      cliDirectory,
      180_000,
    );
    fs.chmodSync(tempPath, 0o755);
    fs.renameSync(tempPath, binaryPath);
  } catch (error) {
    try {
      fs.rmSync(tempPath, { force: true });
    } catch {
      // ignore cleanup errors
    }
    const message = error instanceof Error ? error.message : String(error);
    throw new ConfigError(`Could not install xj-cli: ${message}`, 500);
  }
  return getXjCliStatus();
}

export function uninstallXjCli(): XjCliStatus {
  const status = getXjCliStatus();
  try {
    fs.unlinkSync(status.path);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code !== 'ENOENT') {
      const message = error instanceof Error ? error.message : String(error);
      throw new ConfigError(`Could not uninstall xj-cli: ${message}`, 500);
    }
  }
  return getXjCliStatus();
}
