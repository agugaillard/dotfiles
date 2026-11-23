import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Server } from 'node:http';
import type { Duplex } from 'node:stream';
import { WebSocket, WebSocketServer } from 'ws';
import * as pty from 'node-pty';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(__dirname, '../..');

const host = process.env.HOST ?? '127.0.0.1';
const loopbackHosts = new Set(['127.0.0.1', '::1', '[::1]', 'localhost']);

function envFlag(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  return value === '1' || value.toLowerCase() === 'true' || value.toLowerCase() === 'yes';
}

function envInt(value: string | undefined, fallback: number, min: number, max: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(Math.trunc(parsed), min), max);
}

export const TERMINAL_ENABLED = envFlag(process.env.TERMINAL_ENABLED, loopbackHosts.has(host));
export const TERMINAL_SHELL =
  process.platform === 'win32'
    ? process.env.COMSPEC || 'powershell.exe'
    : process.env.SHELL || '/bin/bash';
const MAX_SESSIONS = envInt(process.env.TERMINAL_MAX_SESSIONS, 2, 1, 10);
const IDLE_MINUTES = envInt(process.env.TERMINAL_IDLE_MINUTES, 0, 0, 480);

export function terminalInfo() {
  return {
    enabled: TERMINAL_ENABLED,
    shell: TERMINAL_SHELL,
    cwd: projectRoot,
    host,
    loopback: loopbackHosts.has(host),
    maxSessions: MAX_SESSIONS,
    idleMinutes: IDLE_MINUTES,
    activeSessions: sessions.size,
  };
}

function originAllowed(origin: string | undefined): boolean {
  if (!origin) return false;

  const extra = (process.env.TERMINAL_ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((value) => value.trim())
    .filter(Boolean);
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
const DOCKER_SHELLS = new Set(['bash', 'sh']);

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

function createSession(id: string, container: string | null, shell: string): TerminalSession {
  const shellProcess = container
    ? pty.spawn(
        process.env.DOCKER_BIN ?? 'docker',
        ['exec', '-i', '-t', '-e', 'TERM=xterm-256color', container, shell],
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
    : pty.spawn(TERMINAL_SHELL, [], {
        name: 'xterm-256color',
        cols: 80,
        rows: 24,
        cwd: projectRoot,
        env: {
          ...process.env,
          TERM: 'xterm-256color',
          COLORTERM: 'truecolor',
        },
      });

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

    if (!TERMINAL_ENABLED) {
      reject(socket, '403 Forbidden');
      return;
    }

    if (!originAllowed(request.headers.origin)) {
      reject(socket, '403 Forbidden');
      return;
    }

    const sessionId = url.searchParams.get('session') ?? '';
    if (!/^[A-Za-z0-9-]{8,64}$/.test(sessionId)) {
      reject(socket, '400 Bad Request');
      return;
    }

    const container = url.searchParams.get('container') ?? '';
    if (container && !CONTAINER_PATTERN.test(container)) {
      reject(socket, '400 Bad Request');
      return;
    }

    const shell = url.searchParams.get('shell') ?? 'bash';
    if (container && !DOCKER_SHELLS.has(shell)) {
      reject(socket, '400 Bad Request');
      return;
    }

    if (!sessions.has(sessionId) && sessions.size >= MAX_SESSIONS) {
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
      wss.emit('connection', ws, request);
    });
  });

  wss.on('connection', (ws: WebSocket, request) => {
    const url = new URL(request.url ?? '/', 'http://localhost');
    const sessionId = url.searchParams.get('session') ?? '';
    const container = url.searchParams.get('container') || null;
    const shell = url.searchParams.get('shell') ?? 'bash';

    let session = sessions.get(sessionId);
    if (session && session.container !== container) {
      killSession(sessionId);
      session = undefined;
    }
    if (!session) {
      try {
        session = createSession(sessionId, container, shell);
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

    if (session.buffer) ws.send(session.buffer);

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
  });
}

export function terminalStartupWarning(): string | null {
  if (!TERMINAL_ENABLED || loopbackHosts.has(host) || process.platform === 'win32') return null;
  return `[terminal] WARNING: enabled on ${host}, not localhost. Anyone with access can open a shell.`;
}
