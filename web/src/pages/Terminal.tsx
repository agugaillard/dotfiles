import { useCallback, useEffect, useRef, useState } from 'react';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import { PageHeader } from '../components';
import { useTheme } from '../theme';
import { api, type TerminalStatus } from '../lib/api';

type ConnectionState = 'loading' | 'connecting' | 'connected' | 'closed' | 'error';

const TERMINAL_FONT =
  '"JetBrains Mono", "SFMono-Regular", Consolas, "Liberation Mono", Menlo, monospace';

const SESSION_STORAGE_KEY = 'xj-terminal-session';

function terminalSessionId(): string {
  try {
    const existing = sessionStorage.getItem(SESSION_STORAGE_KEY);
    if (existing) return existing;
    const id = crypto.randomUUID();
    sessionStorage.setItem(SESSION_STORAGE_KEY, id);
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

function TerminalSession({
  info,
  resolved,
  onState,
  onReconnect,
}: {
  info: TerminalStatus;
  resolved: 'light' | 'dark';
  onState: (state: ConnectionState) => void;
  onReconnect: () => void;
}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const terminalRef = useRef<Terminal | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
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
        // el contenedor puede no estar visible todavía
      }
    };
    fitNow();
    const raf = requestAnimationFrame(fitNow);

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const sessionId = terminalSessionId();
    const socket = new WebSocket(
      `${protocol}//${window.location.host}/api/terminal?session=${encodeURIComponent(sessionId)}`,
    );
    socketRef.current = socket;
    let disposed = false;

    onState('connecting');

    const sendResize = () => {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'resize', cols: term.cols, rows: term.rows }));
      }
    };

    socket.onopen = () => {
      if (disposed) return;
      onState('connected');
      fitNow();
      sendResize();
      term.focus();
    };

    socket.onmessage = (event) => {
      if (typeof event.data === 'string') term.write(event.data);
    };

    socket.onerror = () => {
      if (!disposed) onState('error');
    };

    socket.onclose = (event) => {
      if (disposed) return;
      onState('closed');
      const detail = event.reason ? `: ${event.reason}` : '';
      term.write(`\r\n\x1b[2m[conexión cerrada${detail}]\x1b[0m\r\n`);
    };

    const dataSubscription = term.onData((data) => {
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'input', data }));
      }
    });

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
      dataSubscription.dispose();
      socket.close();
      socketRef.current = null;
      term.dispose();
      terminalRef.current = null;
    };
  }, [onState]);

  const clear = () => {
    if (socketRef.current?.readyState === WebSocket.OPEN) {
      socketRef.current.send(JSON.stringify({ type: 'clear' }));
    }
    terminalRef.current?.clear();
  };

  return (
    <div className="terminal-card">
      <div className="terminal-bar">
        <span className="terminal-title" title={`${info.shell} · ${info.cwd}`}>
          {info.shell} · {info.cwd}
        </span>
        <div className="terminal-actions">
          <button className="btn btn-sm" type="button" onClick={clear}>
            Limpiar
          </button>
          <button className="btn btn-sm" type="button" onClick={onReconnect}>
            Reconectar
          </button>
        </div>
      </div>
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
  const [info, setInfo] = useState<TerminalStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<ConnectionState>('loading');
  const [sessionKey, setSessionKey] = useState(0);

  useEffect(() => {
    let alive = true;
    api.terminal
      .status()
      .then((data) => {
        if (alive) setInfo(data);
      })
      .catch((err: unknown) => {
        if (alive) setError(err instanceof Error ? err.message : 'No pude consultar la terminal');
      });
    return () => {
      alive = false;
    };
  }, []);

  const handleState = useCallback((next: ConnectionState) => setState(next), []);

  const pillClass =
    state === 'connected'
      ? 'pill-ok'
      : state === 'error' || state === 'closed'
        ? 'pill-bad'
        : 'pill-muted';

  const pillLabel =
    state === 'connected'
      ? 'conectada'
      : state === 'connecting' || state === 'loading'
        ? 'conectando'
        : state === 'closed'
          ? 'cerrada'
          : 'error';

  if (!info && !error) {
    return (
      <>
        <PageHeader icon="terminal" title="Terminal" subtitle="Cargando…" />
        <p className="connection-empty">Consultando el estado de la terminal…</p>
      </>
    );
  }

  if (error) {
    return (
      <>
        <PageHeader
          icon="terminal"
          title="Terminal"
          actions={<span className="pill pill-bad">error</span>}
        />
        <div className="alert">{error}</div>
      </>
    );
  }

  if (info && !info.enabled) {
    return (
      <>
        <PageHeader
          icon="terminal"
          title="Terminal"
          subtitle="Shell local embebida."
          actions={<span className="pill pill-muted">deshabilitada</span>}
        />
        <section className="placeholder">
          <p>
            La terminal está deshabilitada. Para activarla, iniciá el backend con{' '}
            <code>TERMINAL_ENABLED=true</code>. Por seguridad solo se permite desde localhost.
          </p>
        </section>
      </>
    );
  }

  return (
    <div className="terminal-page">
      <PageHeader
        icon="terminal"
        title="Terminal"
        subtitle={`Shell local · ${info?.shell ?? ''}`}
        actions={<span className={`pill ${pillClass}`}>{pillLabel}</span>}
      />

      {info && !info.loopback && (
        <div className="alert">
          La terminal está habilitada en <code>{info.host}</code>, no en localhost. Cualquiera con
          acceso a esa interfaz puede abrir un shell.
        </div>
      )}

      {info && (
        <TerminalSession
          key={sessionKey}
          info={info}
          resolved={resolved}
          onState={handleState}
          onReconnect={() => setSessionKey((value) => value + 1)}
        />
      )}

      <p className="terminal-hint">
        Se ejecuta con tu usuario en <code>{info?.cwd}</code>. La sesión se mantiene al cambiar de
        sección y al recargar. {info && info.idleMinutes > 0
          ? `Se cierra sola tras ${info.idleMinutes} minutos de inactividad.`
          : 'No se cierra por inactividad.'}{' '}
        No la expongas fuera de localhost.
      </p>
    </div>
  );
}
