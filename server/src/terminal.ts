import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import * as pty from 'node-pty';
import { isKnownSamlAccount, samlBinary } from './saml.js';
import {
  ConfigError,
  currentSettingsProfileId,
  getAppSettings,
  resolveSettingsProfileId,
  withSettingsProfile,
} from './db.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '../..');

const host = '127.0.0.1';
const loopbackHosts = new Set(['127.0.0.1', '::1', '[::1]', 'localhost']);

function terminalEnabled(): boolean {
  const mode = getAppSettings().terminalEnabled;
  return mode === 'auto' ? loopbackHosts.has(host) : mode === 'true';
}

export const TERMINAL_SHELL =
  process.platform === 'win32'
    ? process.env.COMSPEC || 'powershell.exe'
    : process.env.SHELL || '/bin/bash';
const MAX_SESSIONS = 10;
const IDLE_MINUTES = 0;
export const TMUX_SESSION = 'xj';
const TMUX_ENABLED = process.platform !== 'win32';

function tmuxOutput(args: string[]): string {
  return execFileSync('tmux', args, {
    encoding: 'utf8',
    timeout: 3_000,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
}

function tmuxRun(args: string[]): void {
  execFileSync('tmux', args, {
    timeout: 3_000,
    stdio: 'ignore',
  });
}

// tmux sends DA/DECRPM queries to the terminal. Replaying them from the history
// buffer makes xterm reply again, and those late replies can be forwarded to the
// shell as typed text. Strip the queries from the replay only.
const TERMINAL_QUERY_PATTERN =
  /\x1b\[[?>]?[0-9;]*c|\x1b\[\?[0-9;]+\$p/g;

function stripTerminalQueries(data: string): string {
  return data.replace(TERMINAL_QUERY_PATTERN, '');
}

export function sanitizeTmuxWindow(value: string | null): string | null {
  if (!value) return null;
  const cleaned = value
    .replace(/[\u0000-\u001f:]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 80);
  return cleaned || null;
}

function resolveTerminalCwd(value: string | null): string | null {
  if (!value) return null;
  const expanded =
    value === '~'
      ? os.homedir()
      : value.startsWith('~/')
        ? path.join(os.homedir(), value.slice(2))
        : value;
  try {
    return fs.statSync(expanded).isDirectory() ? expanded : null;
  } catch {
    return null;
  }
}

/**
 * Creates the window when missing and selects it in the xj session. Reusing an
 * existing window by name keeps the shell history for that branch/worktree.
 */
function ensureTmuxWindow(name: string, cwd: string | null): void {
  let hasSession = true;
  try {
    tmuxRun(['has-session', '-t', TMUX_SESSION]);
  } catch {
    hasSession = false;
  }

  if (!hasSession) {
    tmuxRun([
      'new-session',
      '-d',
      '-s',
      TMUX_SESSION,
      '-n',
      name,
      ...(cwd ? ['-c', cwd] : []),
    ]);
    return;
  }

  const listing = tmuxOutput([
    'list-windows',
    '-t',
    TMUX_SESSION,
    '-F',
    '#{window_name}\t#{window_id}',
  ]);
  let windowId: string | null = null;
  for (const line of listing.split(/\r?\n/)) {
    const separator = line.indexOf('\t');
    if (separator < 0) continue;
    if (line.slice(0, separator) === name) {
      windowId = line.slice(separator + 1).trim() || null;
      break;
    }
  }

  if (!windowId) {
    windowId =
      tmuxOutput([
        'new-window',
        '-t',
        TMUX_SESSION,
        '-n',
        name,
        ...(cwd ? ['-c', cwd] : []),
        '-P',
        '-F',
        '#{window_id}',
      ]).trim() || null;
  }
  if (windowId) tmuxRun(['select-window', '-t', windowId]);
}

export function terminalInfo() {
  const prefix = `${currentSettingsProfileId()}:`;
  return {
    enabled: terminalEnabled(),
    shell: TERMINAL_SHELL,
    cwd: projectRoot,
    host,
    loopback: loopbackHosts.has(host),
    maxSessions: MAX_SESSIONS,
    idleMinutes: IDLE_MINUTES,
    activeSessions: [...sessions.keys()].filter((id) => id.startsWith(prefix)).length,
  };
}

function originAllowed(origin: string | undefined): boolean {
  if (!origin) return false;

  const extra: string[] = [];
  if (extra.includes(origin)) return true;

  try {
    const url = new URL(origin);
    return loopbackHosts.has(url.hostname);
  } catch {
    return false;
  }
}

function reject(socket: Duplex, status: string): void {
  socket.write(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
  socket.destroy();
}

type TerminalSession = {
  id: string;
  pty: pty.IPty;
  buffer: string;
  client: WebSocket | null;
  cols: number;
  rows: number;
  lastUsed: number;
  container: string | null;
  idleTimer?: NodeJS.Timeout;
};

const CONTAINER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]*$/;
const SAML_ACCOUNT_PATTERN = /^[A-Za-z0-9._-]{1,64}$/;
const DOCKER_SHELLS = new Set(['auto', 'zsh', 'bash', 'ash', 'sh']);
const AUTO_DOCKER_SHELL_SCRIPT =
  'case "${SHELL:-}" in */zsh|*/bash|*/fish|*/ash|*/sh) [ -x "$SHELL" ] && exec "$SHELL" ;; esac; for s in zsh bash ash sh; do command -v "$s" >/dev/null 2>&1 && exec "$s"; done; exec sh';

function dockerExecShellArgs(container: string, shell: string): string[] {
  const script =
    shell === 'auto'
      ? AUTO_DOCKER_SHELL_SCRIPT
      : `command -v ${shell} >/dev/null 2>&1 && exec ${shell}; ${AUTO_DOCKER_SHELL_SCRIPT}`;
  return ['exec', '-i', '-t', '-e', 'TERM=xterm-256color', container, 'sh', '-c', script];
}

const sessions = new Map<string, TerminalSession>();
const MAX_BUFFER = 200_000;

function touchSession(session: TerminalSession): void {
  if (IDLE_MINUTES === 0) return;
  if (session.idleTimer) clearTimeout(session.idleTimer);
  session.idleTimer = setTimeout(() => {
    session.client?.close(1000, 'idle timeout');
    killSession(session.id);
  }, IDLE_MINUTES * 60_000);
  session.idleTimer.unref();
}

function createSession(
  id: string,
  container: string | null,
  shell: string,
  saml: string | null = null,
  interactive = false,
  cwd: string | null = null,
): TerminalSession {
  const binary = saml ? samlBinary() : null;
  if (saml && !binary) {
    throw new Error('saml2aws is not installed on this machine');
  }

  const spawnOptions = {
    name: 'xterm-256color',
    cols: 80,
    rows: 24,
    cwd: cwd ?? projectRoot,
    env: {
      ...process.env,
      TERM: 'xterm-256color',
      COLORTERM: 'truecolor',
    },
  };

  const shellProcess = saml && binary
    ? pty.spawn(
        binary,
        interactive ? ['login', '-a', saml] : ['login', '-a', saml, '--skip-prompt'],
        spawnOptions,
      )
    : container
    ? pty.spawn(
        'docker',
        dockerExecShellArgs(container, shell),
        {
          name: 'xterm-256color',
          cols: 80,
          rows: 24,
          cwd: projectRoot,
          env: {
            ...process.env,
            TERM: 'xterm-256color',
            COLORTERM: 'truecolor',
          },
        },
      )
    : TMUX_ENABLED
    ? pty.spawn('tmux', ['new-session', '-A', '-s', TMUX_SESSION], spawnOptions)
    : pty.spawn(TERMINAL_SHELL, [], spawnOptions);

  const session: TerminalSession = {
    id,
    pty: shellProcess,
    buffer: '',
    client: null,
    cols: 80,
    rows: 24,
    lastUsed: Date.now(),
    container,
  };
  sessions.set(id, session);

  shellProcess.onData((data) => {
    session.buffer += data;
    if (session.buffer.length > MAX_BUFFER) {
      session.buffer = session.buffer.slice(-MAX_BUFFER);
    }
    if (session.client?.readyState === WebSocket.OPEN) session.client.send(data);
  });

  shellProcess.onExit(({ exitCode }) => {
    if (session.idleTimer) clearTimeout(session.idleTimer);
    sessions.delete(session.id);
    session.client?.close(1000, `process exited (${exitCode})`);
    session.client = null;
  });

  return session;
}

function killSession(id: string): void {
  const session = sessions.get(id);
  if (!session) return;
  sessions.delete(id);
  if (session.idleTimer) clearTimeout(session.idleTimer);
  try {
    session.client?.close(1000, 'session closed');
  } catch {
    // already closed
  }
  try {
    session.pty.kill();
  } catch {
    // already exited
  }
}

export function attachTerminal(server: Server): void {
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (request, socket, head) => {
    let url: URL;
    try {
      url = new URL(request.url ?? '/', 'http://localhost');
    } catch {
      reject(socket, '400 Bad Request');
      return;
    }

    if (url.pathname !== '/api/terminal') {
      socket.destroy();
      return;
    }

    if (!originAllowed(request.headers.origin)) {
      reject(socket, '403 Forbidden');
      return;
    }

    let profileId: number;
    try {
      profileId = resolveSettingsProfileId(url.searchParams.get('profile'));
      if (!withSettingsProfile(profileId, terminalEnabled)) {
        reject(socket, '403 Forbidden');
        return;
      }
    } catch (error) {
      const status = error instanceof ConfigError
        ? error.status === 404 ? '404 Not Found' : '400 Bad Request'
        : '500 Internal Server Error';
      reject(socket, status);
      return;
    }

    const sessionId = url.searchParams.get('session') ?? '';
    if (!/^[A-Za-z0-9-]{8,64}$/.test(sessionId)) {
      reject(socket, '400 Bad Request');
      return;
    }

    const container = url.searchParams.get('container') || null;
    if (container && !CONTAINER_PATTERN.test(container)) {
      reject(socket, '400 Bad Request');
      return;
    }

    const shell = url.searchParams.get('shell') ?? 'auto';
    if (container && !DOCKER_SHELLS.has(shell)) {
      reject(socket, '400 Bad Request');
      return;
    }

    const saml = url.searchParams.get('saml');
    if (saml && !(SAML_ACCOUNT_PATTERN.test(saml) && isKnownSamlAccount(saml))) {
      reject(socket, '400 Bad Request');
      return;
    }

    const tmuxWindow = sanitizeTmuxWindow(url.searchParams.get('window'));
    const tmuxCwd = resolveTerminalCwd(url.searchParams.get('cwd'));

    const sessionKey = `${profileId}:${sessionId}`;
    if (!sessions.has(sessionKey) && sessions.size >= MAX_SESSIONS) {
      const detached = [...sessions.values()]
        .filter((session) => !session.client)
        .sort((a, b) => a.lastUsed - b.lastUsed);
      if (detached.length > 0) killSession(detached[0].id);
      else {
        reject(socket, '503 Service Unavailable');
        return;
      }
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      connectSession(
        ws,
        sessionKey,
        container,
        shell,
        saml,
        url.searchParams.get('interactive') === '1',
        tmuxWindow,
        tmuxCwd,
      );
    });
  });

  function connectSession(
    ws: WebSocket,
    sessionId: string,
    container: string | null,
    shell: string,
    saml: string | null,
    interactive: boolean,
    tmuxWindow: string | null,
    tmuxCwd: string | null,
  ) {
    if (TMUX_ENABLED && tmuxWindow && !container && !saml) {
      try {
        ensureTmuxWindow(tmuxWindow, tmuxCwd);
      } catch {
        // Fall back to the plain attach; the session will still open.
      }
    }

    let session = sessions.get(sessionId);
    if (session && session.container !== container) {
      killSession(sessionId);
      session = undefined;
    }
    if (!session) {
      try {
        session = createSession(
          sessionId,
          container,
          shell,
          saml,
          interactive,
          tmuxCwd,
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        ws.close(1011, `Could not open the shell: ${message}`);
        return;
      }
    }

    if (session.client && session.client !== ws) {
      const previous = session.client;
      session.client = null;
      previous.close(1000, 'replaced by another connection');
    }

    session.client = ws;
    session.lastUsed = Date.now();
    touchSession(session);

    if (session.buffer) ws.send(stripTerminalQueries(session.buffer));

    ws.on('message', (raw) => {
      if (!session) return;
      session.lastUsed = Date.now();
      touchSession(session);

      let message: { type?: string; data?: string; cols?: number; rows?: number };
      try {
        message = JSON.parse(raw.toString()) as typeof message;
      } catch {
        return;
      }

      if (message.type === 'input' && typeof message.data === 'string') {
        session.pty.write(message.data);
        return;
      }

      if (message.type === 'clear') {
        session.buffer = '';
        return;
      }

      if (
        message.type === 'resize' &&
        Number.isInteger(message.cols) &&
        Number.isInteger(message.rows)
      ) {
        const cols = Math.min(Math.max(message.cols as number, 2), 500);
        const rows = Math.min(Math.max(message.rows as number, 2), 200);
        session.cols = cols;
        session.rows = rows;
        try {
          session.pty.resize(cols, rows);
        } catch {
          // the terminal no longer exists
        }
      }
    });

    ws.on('close', () => {
      if (session?.client === ws) {
        session.client = null;
        session.lastUsed = Date.now();
      }
    });

    ws.on('error', () => {
      if (session?.client === ws) session.client = null;
    });
  }
}

export function terminalStartupWarning(): string | null {
  if (!terminalEnabled() || loopbackHosts.has(host) || process.platform === 'win32') return null;
  return `[terminal] WARNING: enabled on ${host}, not localhost. Anyone with access can open a shell.`;
}
