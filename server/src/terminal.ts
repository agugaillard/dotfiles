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

export function attachTerminal(server: Server): void {
  const wss = new WebSocketServer({ noServer: true });
  let sessions = 0;

  server.on('upgrade', (request, socket, head) => {
    let pathname = '';
    try {
      pathname = new URL(request.url ?? '/', 'http://localhost').pathname;
    } catch {
      // request inválida
    }

    if (pathname !== '/api/terminal') {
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

    if (sessions >= MAX_SESSIONS) {
      reject(socket, '503 Service Unavailable');
      return;
    }

    wss.handleUpgrade(request, socket, head, (ws) => {
      sessions += 1;
      wss.emit('connection', ws, request);
      ws.once('close', () => {
        sessions = Math.max(0, sessions - 1);
      });
    });
  });

  wss.on('connection', (ws: WebSocket) => {
    let shellProcess: pty.IPty;

    try {
      shellProcess = pty.spawn(TERMINAL_SHELL, [], {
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
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      ws.close(1011, `No pude abrir el shell: ${message}`);
      return;
    }

    let idleTimer: NodeJS.Timeout | undefined;
    const resetIdle = () => {
      if (IDLE_MINUTES === 0) return;
      if (idleTimer) clearTimeout(idleTimer);
      idleTimer = setTimeout(() => {
        try {
          ws.send('\r\n\x1b[2mSesión cerrada por inactividad.\x1b[0m\r\n');
        } catch {
          // socket ya cerrado
        }
        ws.close(1000, 'idle timeout');
      }, IDLE_MINUTES * 60_000);
      idleTimer.unref();
    };
    resetIdle();

    shellProcess.onData((data) => {
      if (ws.readyState === WebSocket.OPEN) ws.send(data);
    });

    shellProcess.onExit(({ exitCode }) => {
      if (ws.readyState === WebSocket.OPEN) ws.close(1000, `proceso terminado (${exitCode})`);
    });

    ws.on('message', (raw) => {
      resetIdle();
      let message: { type?: string; data?: string; cols?: number; rows?: number };
      try {
        message = JSON.parse(raw.toString()) as typeof message;
      } catch {
        return;
      }

      if (message.type === 'input' && typeof message.data === 'string') {
        shellProcess.write(message.data);
        return;
      }

      if (
        message.type === 'resize' &&
        Number.isInteger(message.cols) &&
        Number.isInteger(message.rows)
      ) {
        const cols = Math.min(Math.max(message.cols as number, 2), 500);
        const rows = Math.min(Math.max(message.rows as number, 2), 200);
        try {
          shellProcess.resize(cols, rows);
        } catch {
          // la terminal ya no existe
        }
      }
    });

    ws.on('close', () => {
      if (idleTimer) clearTimeout(idleTimer);
      try {
        shellProcess.kill();
      } catch {
        // ya terminó
      }
    });

    ws.on('error', () => {
      try {
        shellProcess.kill();
      } catch {
        // ya terminó
      }
    });
  });
}

export function terminalStartupWarning(): string | null {
  if (!TERMINAL_ENABLED || loopbackHosts.has(host) || process.platform === 'win32') return null;
  return `[terminal] ATENCIÓN: está habilitada en ${host}, no en localhost. Cualquiera con acceso puede abrir un shell.`;
}
