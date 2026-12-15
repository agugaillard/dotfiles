import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { EmptyState, Skeleton } from '../components';
import { Icon } from '../icons';
import {
  api,
  formatBytes,
  formatDuration,
  type RedisConnection,
  type RedisKeyDetail,
  type RedisKeySummary,
  type RedisServerInfo,
} from '../lib/api';
import { highlightedCode } from '../lib/highlight';
import { useI18n, type I18nContextValue } from '../lib/i18n';
import { profileStorageKey } from '../lib/profile';
import { useSetViewContext } from '../lib/viewContext';
import { useUI } from '../ui';

const PANEL_KEY = profileStorageKey('xj-redis-panel-collapsed');
const CONSOLE_HEIGHT_KEY = profileStorageKey('xj-redis-console-height');
const HISTORY_KEY = profileStorageKey('xj-redis-history');

const DEFAULT_CONSOLE_HEIGHT = 176;
const MIN_CONSOLE_HEIGHT = 96;
const MAX_CONSOLE_HEIGHT = 460;
const MAX_HISTORY_ITEMS = 30;
const MAX_HIGHLIGHT_CHARS = 200_000;

const DESTRUCTIVE_COMMANDS = new Set(['FLUSHDB', 'FLUSHALL', 'SWAPDB', 'CONFIG', 'ACL']);
const QUICK_COMMANDS = ['PING', 'DBSIZE', 'INFO server', 'CLIENT LIST'];
const KEY_TYPES = ['string', 'hash', 'list', 'set', 'zset', 'stream'] as const;

type SidebarTab = 'keys' | 'info' | 'history';

type ConsoleEntry = {
  id: number;
  input: string;
  output: string;
  isJson: boolean;
  error: boolean;
  elapsedMs: number | null;
};

type RedisHistoryEntry = {
  id: string;
  command: string;
  connectionId: number;
  connectionName: string;
  elapsedMs: number | null;
  error: string | null;
  ranAt: number;
};

function loadHistory(): RedisHistoryEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? (parsed as RedisHistoryEntry[]).slice(0, MAX_HISTORY_ITEMS)
      : [];
  } catch {
    return [];
  }
}

function saveHistory(entries: RedisHistoryEntry[]) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(entries.slice(0, MAX_HISTORY_ITEMS)));
  } catch {
    // localStorage unavailable
  }
}

function typeShortLabel(type: string): string {
  switch (type.toLowerCase()) {
    case 'string':
      return 'STR';
    case 'hash':
      return 'HASH';
    case 'list':
      return 'LIST';
    case 'set':
      return 'SET';
    case 'zset':
      return 'ZSET';
    case 'stream':
      return 'STRM';
    default:
      return type.slice(0, 4).toUpperCase();
  }
}

function typeClass(type: string): string {
  switch (type.toLowerCase()) {
    case 'string':
      return 'is-string';
    case 'hash':
      return 'is-hash';
    case 'list':
      return 'is-list';
    case 'set':
      return 'is-set';
    case 'zset':
      return 'is-zset';
    case 'stream':
      return 'is-stream';
    default:
      return 'is-other';
  }
}

function formatTtl(ttl: number, t: I18nContextValue['t']): string {
  if (ttl === -1) return t('no expiry', 'sin caducidad');
  if (ttl < 0) return '—';
  return formatDuration(ttl);
}

function formatRelativeTime(timestamp: number, t: (en: string, es: string) => string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 10) return t('just now', 'ahora');
  if (diffSec < 60) return `${diffSec}s`;
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d`;
}

function tryPrettyJson(text: string): { text: string; isJson: boolean } {
  const trimmed = text.trim();
  if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) {
    return { text, isJson: false };
  }
  try {
    return { text: JSON.stringify(JSON.parse(trimmed), null, 2), isJson: true };
  } catch {
    return { text, isJson: false };
  }
}

function formatCommandOutput(value: unknown, indent = ''): { text: string; isJson: boolean } {
  if (value === null || value === undefined) return { text: `${indent}(nil)`, isJson: false };
  if (typeof value === 'number') return { text: `${indent}(integer) ${value}`, isJson: false };
  if (typeof value === 'boolean') {
    return { text: `${indent}${value ? 'true' : 'false'}`, isJson: false };
  }
  if (typeof value === 'string') {
    const pretty = tryPrettyJson(value);
    if (pretty.isJson) return pretty;
    return { text: `${indent}${value}`, isJson: false };
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return { text: `${indent}(empty array)`, isJson: false };
    const text = value
      .map((item, index) => {
        const prefix = `${indent}${index + 1}) `;
        if (Array.isArray(item)) {
          return `${prefix}\n${formatCommandOutput(item, `${indent}   `).text}`;
        }
        return `${prefix}${formatCommandOutput(item, '').text}`;
      })
      .join('\n');
    return { text, isJson: false };
  }
  return { text: `${indent}${JSON.stringify(value, null, 2)}`, isJson: true };
}

function quoteRedisArg(arg: string): string {
  return `"${arg.replaceAll('\\', '\\\\').replaceAll('"', '\\"')}"`;
}

export default function Redis() {
  const ui = useUI();
  const { t } = useI18n();
  const [searchParams, setSearchParams] = useSearchParams();
  const [connections, setConnections] = useState<RedisConnection[]>([]);
  const [loadingConnections, setLoadingConnections] = useState(true);
  const [selectedConnectionId, setSelectedConnectionId] = useState<number | null>(null);

  const [info, setInfo] = useState<RedisServerInfo | null>(null);
  const [loadingInfo, setLoadingInfo] = useState(false);
  const [infoError, setInfoError] = useState<string | null>(null);

  const [panelCollapsed, setPanelCollapsed] = useState(() => {
    try {
      return localStorage.getItem(PANEL_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [sidebarTab, setSidebarTab] = useState<SidebarTab>('keys');
  const [consoleHeight, setConsoleHeight] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(CONSOLE_HEIGHT_KEY));
      if (
        Number.isFinite(saved) &&
        saved >= MIN_CONSOLE_HEIGHT &&
        saved <= MAX_CONSOLE_HEIGHT
      ) {
        return saved;
      }
    } catch {
      // ignore
    }
    return DEFAULT_CONSOLE_HEIGHT;
  });
  const [resizing, setResizing] = useState(false);

  const [pattern, setPattern] = useState('*');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [keys, setKeys] = useState<RedisKeySummary[]>([]);
  const [cursor, setCursor] = useState('0');
  const [scanning, setScanning] = useState(false);
  const [scanElapsedMs, setScanElapsedMs] = useState<number | null>(null);

  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [keyDetail, setKeyDetail] = useState<RedisKeyDetail | null>(null);
  const [loadingKey, setLoadingKey] = useState(false);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [inspectorFilter, setInspectorFilter] = useState('');
  const [prettyMode, setPrettyMode] = useState(true);
  const [wrapLines, setWrapLines] = useState(true);

  const [commandInput, setCommandInput] = useState('');
  const [runningCommand, setRunningCommand] = useState(false);
  const [consoleLog, setConsoleLog] = useState<ConsoleEntry[]>([]);
  const [cmdHistory, setCmdHistory] = useState<RedisHistoryEntry[]>(loadHistory);
  const [historyIndex, setHistoryIndex] = useState<number>(-1);
  const nextEntryId = useRef(1);
  const consoleInputRef = useRef<HTMLInputElement>(null);

  const connectionParam = searchParams.get('connection');

  const scanKeys = useCallback(
    async (connectionId: number, matchPattern: string, nextCursor = '0', append = false) => {
      setScanning(true);
      setInfoError(null);
      try {
        const res = await api.redis.keys(connectionId, matchPattern || '*', nextCursor, 100);
        setCursor(res.cursor);
        setScanElapsedMs(res.elapsedMs);
        setKeys((current) => {
          if (!append) return res.keys;
          const seen = new Set(current.map((item) => item.key));
          return [...current, ...res.keys.filter((item) => !seen.has(item.key))];
        });
      } catch (err) {
        setInfoError(
          err instanceof Error
            ? err.message
            : t('Could not scan keys', 'No se pudieron escanear las claves'),
        );
      } finally {
        setScanning(false);
      }
    },
    [t],
  );

  const inspectKey = useCallback(
    async (connectionId: number, key: string) => {
      setSelectedKey(key);
      setLoadingKey(true);
      setKeyError(null);
      setInspectorFilter('');
      try {
        const detail = await api.redis.key(connectionId, key);
        setKeyDetail(detail);
      } catch (err) {
        setKeyDetail(null);
        setKeyError(
          err instanceof Error
            ? err.message
            : t('Could not load key value', 'No se pudo cargar el valor de la clave'),
        );
      } finally {
        setLoadingKey(false);
      }
    },
    [t],
  );

  const loadConnection = useCallback(
    async (connectionId: number, matchPattern = '*') => {
      setSelectedConnectionId(connectionId);
      setSelectedKey(null);
      setKeyDetail(null);
      setKeyError(null);
      setTypeFilter('all');
      setKeys([]);
      setCursor('0');
      setLoadingInfo(true);
      setInfoError(null);
      try {
        const serverInfo = await api.redis.info(connectionId);
        setInfo(serverInfo);
        await scanKeys(connectionId, matchPattern, '0', false);
      } catch (err) {
        setInfo(null);
        setInfoError(
          err instanceof Error
            ? err.message
            : t('Could not connect to Redis', 'No se pudo conectar a Redis'),
        );
      } finally {
        setLoadingInfo(false);
      }
    },
    [scanKeys, t],
  );

  useEffect(() => {
    let alive = true;
    api.settings.redis
      .list()
      .then((list) => {
        if (!alive) return;
        setConnections(list);
        setLoadingConnections(false);
        if (list.length === 0) return;

        const requestedId = connectionParam ? Number(connectionParam) : null;
        const match =
          requestedId && list.some((item) => item.id === requestedId)
            ? requestedId
            : list[0].id;
        void loadConnection(match, '*');
      })
      .catch((err: unknown) => {
        if (alive) {
          setInfoError(
            err instanceof Error
              ? err.message
              : t(
                  'Could not load Redis connections',
                  'No se pudieron cargar las conexiones de Redis',
                ),
          );
          setLoadingConnections(false);
        }
      });
    return () => {
      alive = false;
    };
  }, [loadConnection]);

  useEffect(() => {
    if (!connectionParam || connections.length === 0) return;
    const requestedId = Number(connectionParam);
    if (
      Number.isInteger(requestedId) &&
      requestedId !== selectedConnectionId &&
      connections.some((item) => item.id === requestedId)
    ) {
      void loadConnection(requestedId, pattern);
    }
  }, [connectionParam, connections, selectedConnectionId, loadConnection, pattern]);

  useEffect(() => {
    try {
      localStorage.setItem(PANEL_KEY, panelCollapsed ? '1' : '0');
    } catch {
      // ignore
    }
  }, [panelCollapsed]);

  useEffect(() => {
    try {
      localStorage.setItem(CONSOLE_HEIGHT_KEY, String(consoleHeight));
    } catch {
      // ignore
    }
  }, [consoleHeight]);

  const activeConnection = useMemo(
    () => connections.find((item) => item.id === selectedConnectionId) ?? null,
    [connections, selectedConnectionId],
  );

  useSetViewContext({
    page: 'Redis',
    route: `/redis${selectedConnectionId ? `?connection=${selectedConnectionId}` : ''}`,
    summary: activeConnection?.name ?? 'Redis',
    details: {
      Connection: activeConnection?.name,
      Host: activeConnection
        ? `${activeConnection.host}:${activeConnection.port}/${activeConnection.db}`
        : undefined,
      Pattern: pattern,
      Key: selectedKey ?? undefined,
      Type: keyDetail?.type,
      TTL: keyDetail ? String(keyDetail.ttl) : undefined,
      Command: commandInput.trim() || undefined,
      'Last result': consoleLog.length
        ? `${consoleLog[0]?.input}: ${consoleLog[0]?.output ?? ''}`.slice(0, 1_000)
        : undefined,
      Value: keyDetail ? JSON.stringify(keyDetail.value).slice(0, 1_500) : undefined,
    },
  });

  const copyText = useCallback(
    async (value: string, label?: string) => {
      try {
        await navigator.clipboard.writeText(value);
        ui.toast(
          label
            ? t('Copied {label}', 'Se copió {label}', { label })
            : t('Copied to clipboard', 'Copiado al portapapeles'),
          'ok',
        );
      } catch {
        ui.toast(
          t('Could not copy to clipboard', 'No se pudo copiar al portapapeles'),
          'danger',
        );
      }
    },
    [ui, t],
  );

  const recordHistory = useCallback((entry: Omit<RedisHistoryEntry, 'id' | 'ranAt'>) => {
    setCmdHistory((current) => {
      const next: RedisHistoryEntry[] = [
        {
          ...entry,
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          ranAt: Date.now(),
        },
        ...current,
      ].slice(0, MAX_HISTORY_ITEMS);
      saveHistory(next);
      return next;
    });
  }, []);

  const executeCommand = async (overrideCmd?: string) => {
    const trimmed = (overrideCmd ?? commandInput).trim();
    if (!trimmed || !selectedConnectionId || runningCommand) return;

    const firstToken = trimmed.split(/\s+/, 1)[0]?.toUpperCase() ?? '';
    if (DESTRUCTIVE_COMMANDS.has(firstToken)) {
      const ok = await ui.confirm({
        title: t('Run {command}?', '¿Ejecutar {command}?', { command: firstToken }),
        message: t(
          'You are about to execute "{command}" on "{connection}".',
          'Vas a ejecutar "{command}" en "{connection}".',
          {
            command: trimmed,
            connection: activeConnection?.name ?? 'Redis',
          },
        ),
        confirmLabel: t('Run {command}', 'Ejecutar {command}', { command: firstToken }),
        danger: true,
      });
      if (!ok) return;
    }

    setRunningCommand(true);
    setHistoryIndex(-1);

    const connName = activeConnection?.name ?? 'Redis';

    try {
      const res = await api.redis.command(selectedConnectionId, trimmed);
      const formatted = formatCommandOutput(res.result);
      setConsoleLog((current) => [
        {
          id: nextEntryId.current++,
          input: trimmed,
          output: formatted.text,
          isJson: formatted.isJson,
          error: false,
          elapsedMs: res.elapsedMs,
        },
        ...current.slice(0, 29),
      ]);
      if (!overrideCmd) setCommandInput('');

      recordHistory({
        command: trimmed,
        connectionId: selectedConnectionId,
        connectionName: connName,
        elapsedMs: res.elapsedMs,
        error: null,
      });

      if (res.mutated) {
        void api.redis
          .info(selectedConnectionId)
          .then(setInfo)
          .catch(() => {});
        void scanKeys(selectedConnectionId, pattern, '0', false);
        if (selectedKey) {
          void inspectKey(selectedConnectionId, selectedKey);
        }
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : t('Command failed', 'El comando falló');
      setConsoleLog((current) => [
        {
          id: nextEntryId.current++,
          input: trimmed,
          output: message,
          isJson: false,
          error: true,
          elapsedMs: null,
        },
        ...current.slice(0, 29),
      ]);
      recordHistory({
        command: trimmed,
        connectionId: selectedConnectionId,
        connectionName: connName,
        elapsedMs: null,
        error: message,
      });
    } finally {
      setRunningCommand(false);
    }
  };

  const deleteSelectedKey = async () => {
    if (!selectedConnectionId || !selectedKey || activeConnection?.readOnly) return;
    const ok = await ui.confirm({
      title: t('Delete key', 'Eliminar clave'),
      message: t(
        'Delete "{key}" from "{connection}"? This cannot be undone.',
        '¿Eliminar "{key}" de "{connection}"? Esta acción no se puede deshacer.',
        { key: selectedKey, connection: activeConnection?.name ?? 'Redis' },
      ),
      confirmLabel: t('Delete', 'Eliminar'),
      danger: true,
    });
    if (!ok) return;
    try {
      await api.redis.command(selectedConnectionId, `DEL ${quoteRedisArg(selectedKey)}`);
      setKeys((current) => current.filter((item) => item.key !== selectedKey));
      setSelectedKey(null);
      setKeyDetail(null);
      void api.redis
        .info(selectedConnectionId)
        .then(setInfo)
        .catch(() => {});
      ui.toast(t('Key deleted', 'Clave eliminada'), 'ok');
    } catch (err) {
      setKeyError(
        err instanceof Error
          ? err.message
          : t('Could not delete key', 'No se pudo eliminar la clave'),
      );
    }
  };

  const uniqueCommandHistory = useMemo(() => {
    const seen = new Set<string>();
    const list: string[] = [];
    for (const item of cmdHistory) {
      if (!seen.has(item.command)) {
        seen.add(item.command);
        list.push(item.command);
      }
    }
    return list;
  }, [cmdHistory]);

  const handleConsoleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowUp') {
      if (uniqueCommandHistory.length === 0) return;
      event.preventDefault();
      const next = Math.min(historyIndex + 1, uniqueCommandHistory.length - 1);
      setHistoryIndex(next);
      setCommandInput(uniqueCommandHistory[next] ?? '');
    } else if (event.key === 'ArrowDown') {
      if (historyIndex <= 0) {
        setHistoryIndex(-1);
        setCommandInput('');
      } else {
        event.preventDefault();
        const next = historyIndex - 1;
        setHistoryIndex(next);
        setCommandInput(uniqueCommandHistory[next] ?? '');
      }
    }
  };

  const startResize = (event: React.MouseEvent<HTMLDivElement>) => {
    event.preventDefault();
    const startY = event.clientY;
    const startHeight = consoleHeight;
    setResizing(true);

    const onMove = (moveEvent: MouseEvent) => {
      const delta = moveEvent.clientY - startY;
      const clamped = Math.min(
        MAX_CONSOLE_HEIGHT,
        Math.max(MIN_CONSOLE_HEIGHT, startHeight + delta),
      );
      setConsoleHeight(clamped);
    };

    const onUp = () => {
      setResizing(false);
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
    };

    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
  };

  const refreshAll = async () => {
    if (!selectedConnectionId) return;
    setLoadingInfo(true);
    setInfoError(null);
    try {
      const serverInfo = await api.redis.info(selectedConnectionId);
      setInfo(serverInfo);
    } catch (err) {
      setInfoError(
        err instanceof Error
          ? err.message
          : t('Could not connect to Redis', 'No se pudo conectar a Redis'),
      );
    } finally {
      setLoadingInfo(false);
    }
    await scanKeys(selectedConnectionId, pattern, '0', false);
    if (selectedKey) {
      await inspectKey(selectedConnectionId, selectedKey);
    }
  };

  const availableTypes = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of keys) {
      counts.set(item.type, (counts.get(item.type) ?? 0) + 1);
    }
    return KEY_TYPES.filter((kind) => (counts.get(kind) ?? 0) > 0).map((kind) => ({
      kind,
      count: counts.get(kind) ?? 0,
    }));
  }, [keys]);

  const filteredKeys = useMemo(() => {
    if (typeFilter === 'all') return keys;
    return keys.filter((item) => item.type === typeFilter);
  }, [keys, typeFilter]);

  const stringValueMeta = useMemo(() => {
    if (!keyDetail || keyDetail.type !== 'string' || typeof keyDetail.value !== 'string') {
      return null;
    }
    return tryPrettyJson(keyDetail.value);
  }, [keyDetail]);

  const displayedStringValue = useMemo(() => {
    if (!keyDetail || keyDetail.type !== 'string' || typeof keyDetail.value !== 'string') {
      return '';
    }
    return prettyMode && stringValueMeta?.isJson ? stringValueMeta.text : keyDetail.value;
  }, [keyDetail, prettyMode, stringValueMeta]);

  const highlightedStringHtml = useMemo(() => {
    if (!stringValueMeta?.isJson || !displayedStringValue || inspectorFilter.trim()) return null;
    if (displayedStringValue.length > MAX_HIGHLIGHT_CHARS) return null;
    return highlightedCode(displayedStringValue, 'json');
  }, [stringValueMeta, displayedStringValue, inspectorFilter]);

  const filteredStringLines = useMemo(() => {
    const needle = inspectorFilter.trim().toLowerCase();
    if (!needle || !displayedStringValue) return null;
    const lines = displayedStringValue.split('\n');
    const matches: { lineNumber: number; text: string }[] = [];
    for (let i = 0; i < lines.length; i += 1) {
      if (lines[i].toLowerCase().includes(needle)) {
        matches.push({ lineNumber: i + 1, text: lines[i] });
      }
    }
    return { matches, totalLines: lines.length };
  }, [displayedStringValue, inspectorFilter]);

  const needle = inspectorFilter.trim().toLowerCase();

  const filteredHashRows = useMemo(() => {
    if (!keyDetail || keyDetail.type !== 'hash' || !Array.isArray(keyDetail.value)) return [];
    const rows = keyDetail.value as { field: string; value: string }[];
    if (!needle) return rows;
    return rows.filter(
      (row) =>
        row.field.toLowerCase().includes(needle) || row.value.toLowerCase().includes(needle),
    );
  }, [keyDetail, needle]);

  const filteredListRows = useMemo(() => {
    if (
      !keyDetail ||
      (keyDetail.type !== 'list' && keyDetail.type !== 'set') ||
      !Array.isArray(keyDetail.value)
    ) {
      return [];
    }
    const items = (keyDetail.value as string[]).map((value, index) => ({ index, value }));
    if (!needle) return items;
    return items.filter(
      (item) =>
        String(item.index).includes(needle) || item.value.toLowerCase().includes(needle),
    );
  }, [keyDetail, needle]);

  const filteredZsetRows = useMemo(() => {
    if (!keyDetail || keyDetail.type !== 'zset' || !Array.isArray(keyDetail.value)) return [];
    const rows = keyDetail.value as { member: string; score: string }[];
    if (!needle) return rows;
    return rows.filter(
      (row) =>
        row.member.toLowerCase().includes(needle) || row.score.toLowerCase().includes(needle),
    );
  }, [keyDetail, needle]);

  const filteredStreamEntries = useMemo(() => {
    if (!keyDetail || keyDetail.type !== 'stream' || !Array.isArray(keyDetail.value)) return [];
    const entries = keyDetail.value as {
      id: string;
      fields: { key: string; value: string }[];
    }[];
    if (!needle) return entries;
    return entries.filter(
      (entry) =>
        entry.id.toLowerCase().includes(needle) ||
        entry.fields.some(
          (f) =>
            f.key.toLowerCase().includes(needle) || f.value.toLowerCase().includes(needle),
        ),
    );
  }, [keyDetail, needle]);

  const copyDetailValue = async () => {
    if (!keyDetail) return;
    const text =
      keyDetail.type === 'string' && typeof keyDetail.value === 'string'
        ? displayedStringValue
        : JSON.stringify(keyDetail.value, null, 2);
    await copyText(text, t('value', 'valor'));
  };

  const connectionStatus =
    loadingConnections || loadingInfo ? 'loading' : info ? 'ok' : infoError ? 'error' : 'idle';

  const clearHistory = () => {
    setCmdHistory([]);
    saveHistory([]);
  };

  return (
    <div className={`redis-wb${resizing ? ' is-resizing' : ''}`}>
      <header className="redis-topbar">
        <div className="redis-topbar-left">
          <button
            type="button"
            className={`redis-icon-btn${!panelCollapsed ? ' is-active' : ''}`}
            disabled={connections.length === 0}
            onClick={() => setPanelCollapsed((value) => !value)}
            title={
              panelCollapsed
                ? t('Show explorer panel', 'Mostrar panel explorador')
                : t('Hide explorer panel', 'Ocultar panel explorador')
            }
            aria-label={
              panelCollapsed
                ? t('Show explorer panel', 'Mostrar panel explorador')
                : t('Hide explorer panel', 'Ocultar panel explorador')
            }
          >
            <Icon name="sidebar" width={15} height={15} />
          </button>

          <div className="redis-conn-picker">
            <span
              className={`redis-conn-dot is-${connectionStatus}`}
              title={
                connectionStatus === 'ok'
                  ? t('Connected', 'Conectado')
                  : connectionStatus === 'loading'
                    ? t('Connecting…', 'Conectando…')
                    : connectionStatus === 'error'
                      ? t('Connection error', 'Error de conexión')
                      : t('Disconnected', 'Sin conexión')
              }
            />
            <span className="redis-db-pill">
              db{activeConnection?.db ?? info?.db ?? 0}
            </span>
            <select
              className="redis-conn-select"
              aria-label={t('Redis connection', 'Conexión de Redis')}
              value={selectedConnectionId ?? ''}
              disabled={loadingConnections || connections.length === 0}
              onChange={(event) => {
                const nextId = Number(event.target.value);
                if (!Number.isInteger(nextId)) return;
                setSearchParams({ connection: String(nextId) }, { replace: true });
                void loadConnection(nextId, pattern);
              }}
            >
              {connections.length === 0 ? (
                <option value="">{t('No connections', 'Sin conexiones')}</option>
              ) : (
                connections.map((conn) => (
                  <option key={conn.id} value={conn.id}>
                    {conn.name} · {conn.host}:{conn.port}
                  </option>
                ))
              )}
            </select>
          </div>

          <span className="redis-conn-meta mono">
            {info ? (
              <>
                {info.version ? `v${info.version} · ` : ''}
                {info.dbSize.toLocaleString()}{' '}
                {info.dbSize === 1 ? t('key', 'clave') : t('keys', 'claves')}
                {info.usedMemoryHuman ? ` · ${info.usedMemoryHuman}` : ''}
                {` · ${info.latencyMs} ms`}
              </>
            ) : loadingInfo ? (
              t('Connecting…', 'Conectando…')
            ) : (
              t('SCAN non-blocking', 'SCAN no bloqueante')
            )}
          </span>
        </div>

        <div className="redis-topbar-right">
          {activeConnection?.tls && (
            <span className="redis-flag-pill">
              <Icon name="lock" width={11} height={11} />
              <span>TLS</span>
            </span>
          )}
          {activeConnection?.readOnly && (
            <span
              className="redis-flag-pill"
              title={t(
                'Write commands are blocked for this connection.',
                'Los comandos de escritura están bloqueados en esta conexión.',
              )}
            >
              <Icon name="lock" width={11} height={11} />
              <span>{t('Read-only', 'Solo lectura')}</span>
            </span>
          )}

          <button
            type="button"
            className="redis-icon-btn"
            disabled={!selectedConnectionId || loadingInfo || scanning}
            onClick={() => void refreshAll()}
            title={t('Refresh server info and keys', 'Actualizar servidor y claves')}
            aria-label={t('Refresh server info and keys', 'Actualizar servidor y claves')}
          >
            <Icon
              name="refresh"
              width={14}
              height={14}
              className={loadingInfo || scanning ? 'sql-spin' : undefined}
            />
          </button>

          <Link className="btn btn-sm redis-topbar-link" to="/settings">
            <Icon name="settings" width={13} height={13} />
            <span>{t('Connections', 'Conexiones')}</span>
          </Link>
        </div>
      </header>

      {loadingConnections ? (
        <div className="redis-empty-card">
          <Skeleton lines={5} height={18} />
        </div>
      ) : connections.length === 0 ? (
        <div className="redis-empty-card">
          <EmptyState
            icon="redis"
            title={t('No Redis connections configured', 'No hay conexiones de Redis configuradas')}
            description={t(
              'Add a local, staging, or production Redis connection in Settings to browse keys, inspect values, and run commands.',
              'Añade una conexión de Redis local, de staging o de producción en Ajustes para explorar claves, inspeccionar valores y ejecutar comandos.',
            )}
            action={
              <Link className="btn btn-primary" to="/settings">
                {t('Add Redis connection', 'Añadir conexión de Redis')}
              </Link>
            }
          />
        </div>
      ) : (
        <div className={`redis-wb-body${panelCollapsed ? ' is-collapsed' : ''}`}>
          {!panelCollapsed && (
            <aside className="redis-sidebar">
              <div className="redis-sidebar-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={sidebarTab === 'keys'}
                  className={`redis-sidebar-tab${sidebarTab === 'keys' ? ' is-active' : ''}`}
                  onClick={() => setSidebarTab('keys')}
                >
                  <span>{t('Keys', 'Claves')}</span>
                  <span className="redis-tab-badge">{keys.length}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={sidebarTab === 'info'}
                  className={`redis-sidebar-tab${sidebarTab === 'info' ? ' is-active' : ''}`}
                  onClick={() => setSidebarTab('info')}
                >
                  <span>{t('Server', 'Servidor')}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={sidebarTab === 'history'}
                  className={`redis-sidebar-tab${sidebarTab === 'history' ? ' is-active' : ''}`}
                  onClick={() => setSidebarTab('history')}
                >
                  <span>{t('History', 'Historial')}</span>
                  {cmdHistory.length > 0 && (
                    <span className="redis-tab-badge">{cmdHistory.length}</span>
                  )}
                </button>
              </div>

              {sidebarTab === 'keys' && (
                <>
                  <form
                    className="redis-scan-bar"
                    onSubmit={(event) => {
                      event.preventDefault();
                      if (selectedConnectionId) {
                        void scanKeys(selectedConnectionId, pattern, '0', false);
                      }
                    }}
                  >
                    <div className="redis-scan-input-wrap">
                      <Icon name="search" width={13} height={13} />
                      <input
                        value={pattern}
                        placeholder="* or user:*"
                        aria-label={t('Key pattern (SCAN MATCH)', 'Patrón de claves (SCAN MATCH)')}
                        onChange={(event) => setPattern(event.target.value)}
                      />
                      {pattern && pattern !== '*' && (
                        <button
                          type="button"
                          className="redis-input-clear"
                          onClick={() => {
                            setPattern('*');
                            if (selectedConnectionId) {
                              void scanKeys(selectedConnectionId, '*', '0', false);
                            }
                          }}
                          aria-label={t('Reset pattern', 'Restablecer patrón')}
                        >
                          <Icon name="x" width={11} height={11} />
                        </button>
                      )}
                    </div>
                    <button
                      className="btn btn-sm btn-primary redis-scan-btn"
                      type="submit"
                      disabled={scanning || !selectedConnectionId}
                    >
                      {scanning ? t('…', '…') : t('Scan', 'Escanear')}
                    </button>
                  </form>

                  {availableTypes.length > 1 && (
                    <div className="redis-type-chips">
                      <button
                        type="button"
                        className={`redis-type-chip${typeFilter === 'all' ? ' is-active' : ''}`}
                        onClick={() => setTypeFilter('all')}
                      >
                        {t('All', 'Todas')}
                      </button>
                      {availableTypes.map(({ kind, count }) => (
                        <button
                          key={kind}
                          type="button"
                          className={`redis-type-chip${typeFilter === kind ? ' is-active' : ''}`}
                          onClick={() => setTypeFilter(kind)}
                        >
                          <span>{typeShortLabel(kind)}</span>
                          <span className="mono">{count}</span>
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="redis-sidebar-scroll">
                    {scanning && keys.length === 0 ? (
                      <div className="redis-sidebar-skeleton">
                        <Skeleton lines={6} height={18} />
                      </div>
                    ) : filteredKeys.length === 0 ? (
                      <p className="redis-sidebar-empty">
                        {t(
                          'No keys matched "{pattern}".',
                          'Ninguna clave coincide con "{pattern}".',
                          { pattern: pattern || '*' },
                        )}
                      </p>
                    ) : (
                      filteredKeys.map((item) => (
                        <button
                          key={item.key}
                          type="button"
                          className={`redis-tree-key${selectedKey === item.key ? ' is-active' : ''}`}
                          onClick={() => {
                            if (selectedConnectionId) {
                              void inspectKey(selectedConnectionId, item.key);
                            }
                          }}
                        >
                          <span className={`redis-type-pill ${typeClass(item.type)}`}>
                            {typeShortLabel(item.type)}
                          </span>
                          <span className="redis-tree-key-name mono" title={item.key}>
                            {item.key}
                          </span>
                          <span className="redis-tree-key-ttl mono">
                            {item.ttl === -1 ? '∞' : formatTtl(item.ttl, t)}
                          </span>
                        </button>
                      ))
                    )}
                  </div>

                  <div className="redis-sidebar-foot">
                    <span className="mono">
                      {filteredKeys.length}
                      {typeFilter !== 'all' ? ` / ${keys.length}` : ''}
                      {scanElapsedMs !== null ? ` · ${scanElapsedMs}ms` : ''}
                    </span>
                    {cursor !== '0' && selectedConnectionId && (
                      <button
                        className="btn btn-sm"
                        type="button"
                        disabled={scanning}
                        onClick={() => void scanKeys(selectedConnectionId, pattern, cursor, true)}
                      >
                        {scanning ? t('Loading…', 'Cargando…') : t('Load more', 'Cargar más')}
                      </button>
                    )}
                  </div>
                </>
              )}

              {sidebarTab === 'info' && (
                <div className="redis-sidebar-scroll">
                  {loadingInfo ? (
                    <div className="redis-sidebar-skeleton">
                      <Skeleton lines={5} height={18} />
                    </div>
                  ) : !info ? (
                    <p className="redis-sidebar-empty">
                      {t('Server info unavailable.', 'Información del servidor no disponible.')}
                    </p>
                  ) : (
                    <div className="redis-info-list">
                      <div className="redis-info-row">
                        <span>{t('Target', 'Destino')}</span>
                        <code className="mono">{info.target}</code>
                      </div>
                      <div className="redis-info-row">
                        <span>{t('Database', 'Base')}</span>
                        <code className="mono">db{info.db}</code>
                      </div>
                      {info.version && (
                        <div className="redis-info-row">
                          <span>{t('Version', 'Versión')}</span>
                          <code className="mono">{info.version}</code>
                        </div>
                      )}
                      {info.mode && (
                        <div className="redis-info-row">
                          <span>{t('Mode', 'Modo')}</span>
                          <code className="mono">{info.mode}</code>
                        </div>
                      )}
                      <div className="redis-info-row">
                        <span>{t('Keys (DBSIZE)', 'Claves (DBSIZE)')}</span>
                        <code className="mono">{info.dbSize.toLocaleString()}</code>
                      </div>
                      {info.usedMemoryHuman && (
                        <div className="redis-info-row">
                          <span>{t('Memory', 'Memoria')}</span>
                          <code className="mono">{info.usedMemoryHuman}</code>
                        </div>
                      )}
                      {info.connectedClients !== null && (
                        <div className="redis-info-row">
                          <span>{t('Clients', 'Clientes')}</span>
                          <code className="mono">{info.connectedClients}</code>
                        </div>
                      )}
                      {info.uptimeSeconds !== null && (
                        <div className="redis-info-row">
                          <span>{t('Uptime', 'Tiempo activo')}</span>
                          <code className="mono">{formatDuration(info.uptimeSeconds)}</code>
                        </div>
                      )}
                      <div className="redis-info-row">
                        <span>{t('Latency', 'Latencia')}</span>
                        <code className="mono">{info.latencyMs} ms</code>
                      </div>

                      {Object.keys(info.keyspace).length > 0 && (
                        <div className="redis-keyspace-section">
                          <span className="redis-keyspace-title">Keyspace</span>
                          {Object.entries(info.keyspace).map(([dbName, stats]) => (
                            <div className="redis-keyspace-item" key={dbName}>
                              <strong className="mono">{dbName}</strong>
                              <span className="mono">{stats}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              {sidebarTab === 'history' && (
                <>
                  {cmdHistory.length > 0 && (
                    <div className="redis-history-head">
                      <span>
                        {t('{count} recent', '{count} recientes', { count: cmdHistory.length })}
                      </span>
                      <button type="button" className="redis-text-btn" onClick={clearHistory}>
                        {t('Clear', 'Limpiar')}
                      </button>
                    </div>
                  )}
                  <div className="redis-sidebar-scroll">
                    {cmdHistory.length === 0 ? (
                      <p className="redis-sidebar-empty">
                        {t(
                          'Executed commands will appear here.',
                          'Los comandos ejecutados aparecerán aquí.',
                        )}
                      </p>
                    ) : (
                      cmdHistory.map((entry) => (
                        <button
                          key={entry.id}
                          type="button"
                          className={`redis-history-item${entry.error ? ' is-error' : ''}`}
                          onClick={() => {
                            setCommandInput(entry.command);
                            consoleInputRef.current?.focus();
                          }}
                        >
                          <div className="redis-history-cmd mono">{entry.command}</div>
                          <div className="redis-history-meta">
                            <span
                              className={`redis-history-dot ${entry.error ? 'is-error' : 'is-ok'}`}
                            />
                            <span className="redis-history-conn">{entry.connectionName}</span>
                            <span className="redis-history-stats mono">
                              {entry.error ? t('Error', 'Error') : `${entry.elapsedMs ?? 0}ms`}
                            </span>
                            <span className="redis-history-time">
                              {formatRelativeTime(entry.ranAt, t)}
                            </span>
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                </>
              )}
            </aside>
          )}

          <div className="redis-workspace">
            {infoError && (
              <div className="redis-error-banner" role="alert">
                <Icon name="alert-triangle" width={15} height={15} className="redis-error-icon" />
                <div className="redis-error-content">
                  <strong>{t('Connection error', 'Error de conexión')}</strong>
                  <span className="mono">{infoError}</span>
                </div>
                <button
                  type="button"
                  className="redis-error-dismiss"
                  onClick={() => setInfoError(null)}
                  aria-label={t('Dismiss', 'Cerrar')}
                >
                  <Icon name="x" width={13} height={13} />
                </button>
              </div>
            )}

            <section className="redis-console-card">
              <div className="redis-console-header">
                <div className="redis-console-title">
                  <Icon name="terminal" width={14} height={14} />
                  <h2>{t('Console', 'Consola')}</h2>
                  <div className="redis-quick-cmds">
                    {QUICK_COMMANDS.map((cmd) => (
                      <button
                        key={cmd}
                        type="button"
                        className="redis-quick-chip mono"
                        disabled={!selectedConnectionId || runningCommand}
                        onClick={() => void executeCommand(cmd)}
                      >
                        {cmd}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="redis-console-header-actions">
                  <span className="redis-shortcut-hint">
                    <kbd className="kbd">↑↓</kbd> {t('history', 'historial')}
                  </span>
                  {consoleLog.length > 0 && (
                    <button
                      type="button"
                      className="btn btn-sm redis-tool-btn"
                      onClick={() => setConsoleLog([])}
                    >
                      {t('Clear', 'Limpiar')}
                    </button>
                  )}
                </div>
              </div>

              <form
                className="redis-cmd-strip"
                onSubmit={(event) => {
                  event.preventDefault();
                  void executeCommand();
                }}
              >
                <div className="redis-cmd-group">
                  <span className="redis-cmd-prompt mono" aria-hidden="true">
                    &gt;
                  </span>
                  <input
                    ref={consoleInputRef}
                    className="redis-cmd-input mono"
                    value={commandInput}
                    placeholder='GET key  ·  SET key "val" EX 60  ·  HGETALL user:1'
                    disabled={!selectedConnectionId || runningCommand}
                    onChange={(event) => setCommandInput(event.target.value)}
                    onKeyDown={handleConsoleKeyDown}
                  />
                </div>
                <button
                  className="btn btn-primary redis-run-btn"
                  type="submit"
                  disabled={!selectedConnectionId || runningCommand || !commandInput.trim()}
                >
                  <Icon
                    name={runningCommand ? 'refresh' : 'play'}
                    width={13}
                    height={13}
                    className={runningCommand ? 'sql-spin' : undefined}
                  />
                  <span>{runningCommand ? t('Running…', 'Ejecutando…') : t('Run', 'Ejecutar')}</span>
                </button>
              </form>

              <div className="redis-console-surface" style={{ height: consoleHeight }}>
                {consoleLog.length === 0 ? (
                  <p className="redis-console-empty">
                    {t(
                      'Run any Redis command above or click a quick command chip.',
                      'Ejecuta cualquier comando Redis arriba o usa un atajo rápido.',
                    )}
                  </p>
                ) : (
                  <div className="redis-log-list">
                    {consoleLog.map((entry) => {
                      const highlighted =
                        !entry.error &&
                        entry.isJson &&
                        entry.output.length <= MAX_HIGHLIGHT_CHARS
                          ? highlightedCode(entry.output, 'json')
                          : null;
                      return (
                        <div
                          key={entry.id}
                          className={`redis-log-entry${entry.error ? ' is-error' : ''}`}
                        >
                          <div className="redis-log-entry-head">
                            <button
                              type="button"
                              className="redis-log-cmd mono"
                              title={t('Load into input', 'Cargar en la consola')}
                              onClick={() => {
                                setCommandInput(entry.input);
                                consoleInputRef.current?.focus();
                              }}
                            >
                              &gt; {entry.input}
                            </button>
                            <div className="redis-log-meta">
                              {entry.elapsedMs !== null && (
                                <span className="mono">{entry.elapsedMs} ms</span>
                              )}
                              <button
                                type="button"
                                className="redis-row-copy-btn"
                                title={t('Copy output', 'Copiar salida')}
                                onClick={() =>
                                  void copyText(entry.output, t('output', 'salida'))
                                }
                              >
                                <Icon name="copy" width={12} height={12} />
                              </button>
                            </div>
                          </div>
                          {highlighted ? (
                            <pre className="redis-log-output">
                              <code dangerouslySetInnerHTML={{ __html: highlighted }} />
                            </pre>
                          ) : (
                            <pre className="redis-log-output">{entry.output}</pre>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>

            <div
              className="redis-resizer"
              role="separator"
              aria-orientation="horizontal"
              aria-label={t('Resize console panel', 'Redimensionar panel de consola')}
              title={t(
                'Drag to resize · Double-click to reset',
                'Arrastra para redimensionar · Doble clic para restablecer',
              )}
              onMouseDown={startResize}
              onDoubleClick={() => setConsoleHeight(DEFAULT_CONSOLE_HEIGHT)}
            >
              <span className="redis-resizer-grip" />
            </div>

            {keyError && (
              <div className="redis-error-banner" role="alert">
                <Icon name="alert-triangle" width={15} height={15} className="redis-error-icon" />
                <div className="redis-error-content">
                  <strong>{t('Inspector error', 'Error en el inspector')}</strong>
                  <span className="mono">{keyError}</span>
                </div>
                <button
                  type="button"
                  className="redis-error-dismiss"
                  onClick={() => setKeyError(null)}
                  aria-label={t('Dismiss', 'Cerrar')}
                >
                  <Icon name="x" width={13} height={13} />
                </button>
              </div>
            )}

            <section className="redis-inspector-card">
              <div className="redis-inspector-header">
                <div className="redis-inspector-meta">
                  {selectedKey ? (
                    <button
                      type="button"
                      className="redis-key-heading mono"
                      title={t('Click to copy key name', 'Haz clic para copiar el nombre de la clave')}
                      onClick={() => void copyText(selectedKey, t('key name', 'clave'))}
                    >
                      {selectedKey}
                    </button>
                  ) : (
                    <h2>{t('Inspector', 'Inspector')}</h2>
                  )}

                  {keyDetail && (
                    <>
                      <span className={`redis-type-pill ${typeClass(keyDetail.type)}`}>
                        {typeShortLabel(keyDetail.type)}
                      </span>
                      <span className="redis-stat-pill mono">
                        TTL: {formatTtl(keyDetail.ttl, t)}
                      </span>
                      {keyDetail.length !== null && (
                        <span className="redis-stat-pill mono">
                          {keyDetail.length}{' '}
                          {keyDetail.type === 'string'
                            ? 'B'
                            : keyDetail.length === 1
                              ? t('item', 'elemento')
                              : t('items', 'elementos')}
                        </span>
                      )}
                      {keyDetail.memoryBytes !== null && (
                        <span className="redis-stat-pill mono">
                          {formatBytes(keyDetail.memoryBytes)}
                        </span>
                      )}
                      {keyDetail.truncated && (
                        <span className="redis-stat-pill is-warn">
                          {t('Truncated', 'Truncado')}
                        </span>
                      )}
                    </>
                  )}
                </div>

                {keyDetail && selectedConnectionId && selectedKey && (
                  <div className="redis-inspector-tools">
                    <div className="redis-inspector-search">
                      <Icon name="search" width={13} height={13} />
                      <input
                        value={inspectorFilter}
                        placeholder={
                          keyDetail.type === 'string'
                            ? t('Filter lines…', 'Filtrar líneas…')
                            : t('Filter entries…', 'Filtrar elementos…')
                        }
                        onChange={(event) => setInspectorFilter(event.target.value)}
                      />
                      {inspectorFilter && (
                        <button
                          type="button"
                          className="redis-input-clear"
                          onClick={() => setInspectorFilter('')}
                          aria-label={t('Clear filter', 'Limpiar filtro')}
                        >
                          <Icon name="x" width={11} height={11} />
                        </button>
                      )}
                    </div>

                    {keyDetail.type === 'string' && stringValueMeta?.isJson && (
                      <div className="redis-segmented">
                        <button
                          type="button"
                          className={prettyMode ? 'is-active' : undefined}
                          onClick={() => setPrettyMode(true)}
                        >
                          {t('Pretty', 'Formateado')}
                        </button>
                        <button
                          type="button"
                          className={!prettyMode ? 'is-active' : undefined}
                          onClick={() => setPrettyMode(false)}
                        >
                          {t('Raw', 'Crudo')}
                        </button>
                      </div>
                    )}

                    {keyDetail.type === 'string' && (
                      <button
                        type="button"
                        className={`redis-icon-btn redis-icon-btn-sm${wrapLines ? ' is-active' : ''}`}
                        onClick={() => setWrapLines((value) => !value)}
                        title={
                          wrapLines
                            ? t('Disable line wrap', 'Desactivar ajuste de línea')
                            : t('Wrap lines', 'Ajustar líneas')
                        }
                        aria-label={t('Toggle line wrap', 'Alternar ajuste de línea')}
                      >
                        <Icon name="wrap" width={13} height={13} />
                      </button>
                    )}

                    <button
                      type="button"
                      className="redis-icon-btn redis-icon-btn-sm"
                      disabled={loadingKey}
                      onClick={() => void inspectKey(selectedConnectionId, selectedKey)}
                      title={t('Reload key', 'Recargar clave')}
                      aria-label={t('Reload key', 'Recargar clave')}
                    >
                      <Icon
                        name="refresh"
                        width={13}
                        height={13}
                        className={loadingKey ? 'sql-spin' : undefined}
                      />
                    </button>

                    <button
                      type="button"
                      className="btn btn-sm redis-tool-btn"
                      onClick={() => void copyDetailValue()}
                    >
                      <Icon name="copy" width={12} height={12} />
                      <span>{t('Copy', 'Copiar')}</span>
                    </button>

                    {!activeConnection?.readOnly && (
                      <button
                        type="button"
                        className="redis-icon-btn redis-icon-btn-sm is-danger"
                        onClick={() => void deleteSelectedKey()}
                        title={t('Delete key', 'Eliminar clave')}
                        aria-label={t('Delete key', 'Eliminar clave')}
                      >
                        <Icon name="trash" width={13} height={13} />
                      </button>
                    )}
                  </div>
                )}
              </div>

              {loadingKey ? (
                <div className="redis-inspector-skeleton">
                  <Skeleton lines={6} height={18} />
                </div>
              ) : !keyDetail ? (
                <div className="redis-inspector-empty">
                  <EmptyState
                    icon="redis"
                    title={t('No key selected', 'No hay ninguna clave seleccionada')}
                    description={t(
                      'Pick a key from the explorer to inspect its type, TTL, memory usage, and value.',
                      'Selecciona una clave del explorador para inspeccionar su tipo, TTL, uso de memoria y valor.',
                    )}
                  />
                </div>
              ) : (
                <div className="redis-inspector-body">
                  {keyDetail.type === 'string' && typeof keyDetail.value === 'string' && (
                    <div className="redis-string-content">
                      {!displayedStringValue ? (
                        <p className="redis-grid-empty">{t('Empty string.', 'Cadena vacía.')}</p>
                      ) : filteredStringLines ? (
                        filteredStringLines.matches.length === 0 ? (
                          <div className="redis-grid-empty">
                            <span>
                              {t(
                                'No lines match "{query}".',
                                'Ninguna línea coincide con "{query}".',
                                { query: inspectorFilter },
                              )}
                            </span>
                            <button
                              type="button"
                              className="btn btn-sm"
                              onClick={() => setInspectorFilter('')}
                            >
                              {t('Clear filter', 'Limpiar filtro')}
                            </button>
                          </div>
                        ) : (
                          <div className={`http-filtered-lines${wrapLines ? ' is-wrap' : ''}`}>
                            {filteredStringLines.matches.map((line) => (
                              <div className="http-filtered-line" key={line.lineNumber}>
                                <span className="http-line-num mono">{line.lineNumber}</span>
                                <code className="http-line-text">{line.text}</code>
                              </div>
                            ))}
                          </div>
                        )
                      ) : highlightedStringHtml ? (
                        <pre className={`http-wb-body-code${wrapLines ? ' is-wrap' : ''}`}>
                          <code dangerouslySetInnerHTML={{ __html: highlightedStringHtml }} />
                        </pre>
                      ) : (
                        <pre className={`http-wb-body-code${wrapLines ? ' is-wrap' : ''}`}>
                          {displayedStringValue}
                        </pre>
                      )}
                    </div>
                  )}

                  {keyDetail.type === 'hash' && Array.isArray(keyDetail.value) && (
                    <div className="redis-grid-wrap">
                      {filteredHashRows.length === 0 ? (
                        <p className="redis-grid-empty">
                          {t('No matching fields.', 'Ningún campo coincide.')}
                        </p>
                      ) : (
                        <table className="redis-grid">
                          <thead>
                            <tr>
                              <th>{t('Field', 'Campo')}</th>
                              <th>{t('Value', 'Valor')}</th>
                              <th className="redis-grid-act" />
                            </tr>
                          </thead>
                          <tbody>
                            {filteredHashRows.map((row) => (
                              <tr key={row.field}>
                                <td className="redis-grid-key mono">{row.field}</td>
                                <td className="redis-grid-val mono">{row.value}</td>
                                <td className="redis-grid-act">
                                  <button
                                    type="button"
                                    className="redis-row-copy-btn"
                                    title={t('Copy value', 'Copiar valor')}
                                    onClick={() => void copyText(row.value, `"${row.field}"`)}
                                  >
                                    <Icon name="copy" width={12} height={12} />
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  )}

                  {(keyDetail.type === 'list' || keyDetail.type === 'set') &&
                    Array.isArray(keyDetail.value) && (
                      <div className="redis-grid-wrap">
                        {filteredListRows.length === 0 ? (
                          <p className="redis-grid-empty">
                            {t('No matching items.', 'Ningún elemento coincide.')}
                          </p>
                        ) : (
                          <table className="redis-grid">
                            <thead>
                              <tr>
                                <th className="redis-grid-num">#</th>
                                <th>{t('Value', 'Valor')}</th>
                                <th className="redis-grid-act" />
                              </tr>
                            </thead>
                            <tbody>
                              {filteredListRows.map((item) => (
                                <tr key={`${item.index}-${item.value}`}>
                                  <td className="redis-grid-num mono">{item.index}</td>
                                  <td className="redis-grid-val mono">{item.value}</td>
                                  <td className="redis-grid-act">
                                    <button
                                      type="button"
                                      className="redis-row-copy-btn"
                                      title={t('Copy value', 'Copiar valor')}
                                      onClick={() => void copyText(item.value)}
                                    >
                                      <Icon name="copy" width={12} height={12} />
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                      </div>
                    )}

                  {keyDetail.type === 'zset' && Array.isArray(keyDetail.value) && (
                    <div className="redis-grid-wrap">
                      {filteredZsetRows.length === 0 ? (
                        <p className="redis-grid-empty">
                          {t('No matching members.', 'Ningún miembro coincide.')}
                        </p>
                      ) : (
                        <table className="redis-grid">
                          <thead>
                            <tr>
                              <th>{t('Member', 'Miembro')}</th>
                              <th className="redis-grid-score">{t('Score', 'Puntuación')}</th>
                              <th className="redis-grid-act" />
                            </tr>
                          </thead>
                          <tbody>
                            {filteredZsetRows.map((row) => (
                              <tr key={row.member}>
                                <td className="redis-grid-val mono">{row.member}</td>
                                <td className="redis-grid-score mono">{row.score}</td>
                                <td className="redis-grid-act">
                                  <button
                                    type="button"
                                    className="redis-row-copy-btn"
                                    title={t('Copy member', 'Copiar miembro')}
                                    onClick={() => void copyText(row.member)}
                                  >
                                    <Icon name="copy" width={12} height={12} />
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  )}

                  {keyDetail.type === 'stream' && Array.isArray(keyDetail.value) && (
                    <div className="redis-stream-wrap">
                      {filteredStreamEntries.length === 0 ? (
                        <p className="redis-grid-empty">
                          {t('No matching stream entries.', 'Ninguna entrada coincide.')}
                        </p>
                      ) : (
                        filteredStreamEntries.map((entry) => (
                          <div className="redis-stream-card" key={entry.id}>
                            <div className="redis-stream-card-head">
                              <code className="mono">{entry.id}</code>
                              <button
                                type="button"
                                className="redis-row-copy-btn"
                                title={t('Copy entry JSON', 'Copiar entrada JSON')}
                                onClick={() =>
                                  void copyText(JSON.stringify(entry, null, 2), entry.id)
                                }
                              >
                                <Icon name="copy" width={12} height={12} />
                              </button>
                            </div>
                            <table className="redis-grid">
                              <tbody>
                                {entry.fields.map((field, index) => (
                                  <tr key={`${entry.id}-${field.key}-${index}`}>
                                    <td className="redis-grid-key mono">{field.key}</td>
                                    <td className="redis-grid-val mono">{field.value}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        ))
                      )}
                    </div>
                  )}

                  {!['string', 'hash', 'list', 'set', 'zset', 'stream'].includes(
                    keyDetail.type,
                  ) && (
                    <div className="redis-string-content">
                      <pre className="http-wb-body-code is-wrap">
                        {typeof keyDetail.value === 'string'
                          ? keyDetail.value
                          : JSON.stringify(keyDetail.value, null, 2)}
                      </pre>
                    </div>
                  )}
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}
