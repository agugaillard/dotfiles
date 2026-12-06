import { useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { PageHeader } from '../components';
import { useTheme } from '../theme';
import { api, type TerminalStatus } from '../lib/api';
import { activeProfileId, profileStorageKey } from '../lib/profile';
import { useI18n } from '../lib/i18n';

const TERMINAL_FONT =
  '"JetBrains Mono", "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace';

const SESSION_STORAGE_KEY = 'xj-terminal-session';

// xterm.js replies to tmux terminal queries (DA1, DA2, DECRPM). If those replies
// are replayed or arrive after tmux stopped waiting for them, tmux sends them to
// the shell as typed input. Drop them before forwarding input to the PTY.
const TERMINAL_REPLY_PATTERN =
  /\x1b\[[?>]?[0-9;]*c|\x1b\[\?[0-9;]+\$y/g;

function stripTerminalReplies(data: string): string {
  return data.replace(TERMINAL_REPLY_PATTERN, '');
}

function terminalSessionId(storageKey: string): string {
  try {
    const existing = sessionStorage.getItem(storageKey);
    if (existing) return existing;
    const id = crypto.randomUUID();
    sessionStorage.setItem(storageKey, id);
    return id;
  } catch {
    return crypto.randomUUID();
  }
}

function terminalTheme(mode: 'light' | 'dark') {
  if (mode === 'dark') {
    return {
      background: '#191919',
      foreground: '#e9e9e7',
      cursor: '#e9e9e7',
      cursorAccent: '#191919',
      selectionBackground: '#3a3a3a',
      black: '#2a2a2a',
      red: '#e5a3a3',
      green: '#a3d6a8',
      yellow: '#e2c18d',
      blue: '#b8c4e0',
      magenta: '#d8b4e2',
      cyan: '#a9d6d0',
      white: '#e9e9e7',
      brightBlack: '#7c7c78',
      brightRed: '#f0b8b8',
      brightGreen: '#bce8c0',
      brightYellow: '#efd4a8',
      brightBlue: '#cbd4ea',
      brightMagenta: '#e6c9ee',
      brightCyan: '#c2e8e2',
      brightWhite: '#ffffff',
    };
  }

  return {
    background: '#ffffff',
    foreground: '#37352f',
    cursor: '#37352f',
    cursorAccent: '#ffffff',
    selectionBackground: '#dcdcd8',
    black: '#37352f',
    red: '#b42318',
    green: '#2e7d32',
    yellow: '#9a5b00',
    blue: '#364152',
    magenta: '#7a3e9d',
    cyan: '#0f6b6b',
    white: '#787774',
    brightBlack: '#9b9a97',
    brightRed: '#d9534f',
    brightGreen: '#4caf50',
    brightYellow: '#d99a2b',
    brightBlue: '#52616f',
    brightMagenta: '#9d5ab8',
    brightCyan: '#238b8b',
    brightWhite: '#1f1f1f',
  };
}

export function TerminalSession({
  resolved,
  container,
  shell = 'bash',
  sessionKey = SESSION_STORAGE_KEY,
  samlAccount,
  tmuxWindow,
  tmuxCwd,
}: {
  resolved: 'light' | 'dark';
  container?: string;
  shell?: string;
  sessionKey?: string;
  samlAccount?: string;
  tmuxWindow?: string;
  tmuxCwd?: string;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const themeRef = useRef(resolved);

  useEffect(() => {
    themeRef.current = resolved;
    if (terminalRef.current) terminalRef.current.options.theme = terminalTheme(resolved);
  }, [resolved]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const term = new Terminal({
      cursorBlink: true,
      fontFamily: TERMINAL_FONT,
      fontSize: 14.5,
      lineHeight: 1.3,
      scrollback: 5000,
      theme: terminalTheme(themeRef.current),
    });
    const fit = new FitAddon();
    term.loadAddon(fit);
    term.open(host);
    terminalRef.current = term;

    const fitNow = () => {
      try {
        fit.fit();
      } catch {
        // the container may not be visible yet
      }
    };
    fitNow();
    const raf = requestAnimationFrame(fitNow);

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const sessionId = terminalSessionId(profileStorageKey(sessionKey));
    const params = new URLSearchParams({ session: sessionId, profile: String(activeProfileId) });
    if (tmuxWindow) {
      params.set('window', tmuxWindow);
    }
    if (tmuxCwd) {
      params.set('cwd', tmuxCwd);
    }
    if (samlAccount) {
      params.set('saml', samlAccount);
      params.set('interactive', '1');
    }
    else if (container) {
      params.set('container', container);
      params.set('shell', shell);
    }
    const socket = new WebSocket(
      `${protocol}//${window.location.host}/api/terminal?${params.toString()}`,
    );
    let disposed = false;

    const sendResize = () => {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
      }
    };

    socket.onopen = () => {
      if (disposed) return;
      fitNow();
      sendResize();
      term.focus();
    };

    socket.onmessage = (event) => {
      if (typeof event.data === 'string') term.write(event.data);
    };

    socket.onclose = (event) => {
      if (disposed) return;
      const detail = event.reason ? `: ${event.reason}` : '';
      term.write(`\r\n\x1b[2m[connection closed${detail}]\x1b[0m\r\n`);
    };

    const dataSubscription = term.onData((data) => {
      const payload =
        !container && !samlAccount ? stripTerminalReplies(data) : data;
      if (payload && socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'input', data: payload }));
      }
    });

    const clearNow = () => {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'clear' }));
        socket.send(JSON.stringify({ type: 'input', data: '\x0c' }));
      }
      term.clear();
    };

    const isClearShortcut = (event: KeyboardEvent) =>
      event.ctrlKey &&
      !event.metaKey &&
      !event.shiftKey &&
      !event.altKey &&
      event.code === 'KeyL';

    term.attachCustomKeyEventHandler((event) => {
      if (event.type === 'keydown' && isClearShortcut(event)) {
        event.preventDefault();
        clearNow();
        return false;
      }
      return true;
    });

    const onTerminalShortcut = (event: KeyboardEvent) => {
      if (!isClearShortcut(event)) return;
      if (!host.contains(event.target as Node)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      clearNow();
    };
    window.addEventListener('keydown', onTerminalShortcut, true);

    const onWindowResize = () => {
      fitNow();
      sendResize();
    };
    const observer = new ResizeObserver(() => {
      fitNow();
      sendResize();
    });
    observer.observe(host);
    window.addEventListener('resize', onWindowResize);

    return () => {
      disposed = true;
      cancelAnimationFrame(raf);
      observer.disconnect();
      window.removeEventListener('resize', onWindowResize);
      window.removeEventListener('keydown', onTerminalShortcut, true);
      dataSubscription.dispose();
      socket.close();
      term.dispose();
      terminalRef.current = null;
    };
  }, [container, shell, sessionKey, tmuxWindow, tmuxCwd, samlAccount]);

  return (
    <div className="terminal-card">
      <div
        className="terminal-host"
        ref={hostRef}
        style={{ background: terminalTheme(resolved).background }}
        onClick={() => terminalRef.current?.focus()}
      />
    </div>
  );
}

export default function TerminalPage() {
  const { resolved } = useTheme();
  const { t } = useI18n();
  const [info, setInfo] = useState<TerminalStatus | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api.terminal
      .status()
      .then((data) => {
        if (alive) setInfo(data);
      })
      .catch((err: unknown) => {
        if (alive) {
          setError(
            err instanceof Error
              ? err.message
              : t('Could not query the terminal', 'No se pudo consultar la terminal'),
          );
        }
      });
    return () => {
      alive = false;
    };
  }, []);


  if (!info && !error) {
    return (
      <>
        <PageHeader icon="terminal" title={t('Terminal', 'Terminal')} />
        <p className="connection-empty">
          {t('Checking terminal status…', 'Comprobando el estado de la terminal…')}
        </p>
      </>
    );
  }

  if (error) {
    return (
      <>
        <PageHeader icon="terminal" title={t('Terminal', 'Terminal')} />
        <div className="alert">{error}</div>
      </>
    );
  }

  if (info && !info.enabled) {
    return (
      <>
        <PageHeader icon="terminal" title={t('Terminal', 'Terminal')} />
        <section className="placeholder">
          <p>
            {t('The terminal is disabled. Enable it in', 'La terminal está deshabilitada. Habilitala en')}{' '}
            <strong>{t('Settings → Application → Terminal', 'Configuración → Aplicación → Terminal')}</strong>{' '}
            {t(
              'and restart the backend. For security, it is only allowed from localhost by default.',
              'y reiniciá el backend. Por seguridad, solo se permite desde localhost por defecto.',
            )}
          </p>
        </section>
      </>
    );
  }

  return (
    <div className="terminal-page">
      <PageHeader icon="terminal" title={t('Terminal', 'Terminal')} />

      {info && !info.loopback && (
        <div className="alert">
          {t('The terminal is enabled on', 'La terminal está habilitada en')}{' '}
          <code>{info.host}</code>
          {t(
            ', not localhost. Anyone with access to that interface can open a shell.',
            ', no en localhost. Cualquiera con acceso a esa interfaz puede abrir un shell.',
          )}
        </div>
      )}

      {info && <TerminalSession resolved={resolved} />}
    </div>
  );
}
