import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { EmptyState, PageHeader, Skeleton } from '../components';
import { useUI } from '../ui';
import { useI18n, type I18nContextValue } from '../lib/i18n';
import {
  api,
  formatBytes,
  formatDuration,
  type RedisConnection,
  type RedisKeyDetail,
  type RedisKeySummary,
  type RedisServerInfo,
} from '../lib/api';

const TYPE_TONE: Record<string, string> = {
  string: 'ok',
  hash: 'warn',
  list: 'neutral',
  set: 'neutral',
  zset: 'warn',
  stream: 'bad',
};

const DESTRUCTIVE_COMMANDS = new Set(['FLUSHDB', 'FLUSHALL', 'SWAPDB', 'CONFIG', 'ACL']);

type ConsoleEntry = {
  id: number;
  input: string;
  output: string;
  error: boolean;
  elapsedMs: number | null;
};

function formatTtl(ttl: number, t: I18nContextValue['t']): string {
  if (ttl === -1) return t('no expiry', 'sin caducidad');
  if (ttl < 0) return '—';
  return formatDuration(ttl);
}

function tryPrettyJson(text: string): string {
  const trimmed = text.trim();
  if (!trimmed || (trimmed[0] !== '{' && trimmed[0] !== '[')) return text;
  try {
    return JSON.stringify(JSON.parse(trimmed), null, 2);
  } catch {
    return text;
  }
}

function formatCommandOutput(value: unknown, indent = ''): string {
  if (value === null || value === undefined) return `${indent}(nil)`;
  if (typeof value === 'number') return `${indent}(integer) ${value}`;
  if (typeof value === 'boolean') return `${indent}${value ? 'true' : 'false'}`;
  if (typeof value === 'string') {
    const pretty = tryPrettyJson(value);
    if (pretty !== value) return pretty;
    return `${indent}${value}`;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return `${indent}(empty array)`;
    return value
      .map((item, index) => {
        const prefix = `${indent}${index + 1}) `;
        if (Array.isArray(item)) {
          return `${prefix}\n${formatCommandOutput(item, `${indent}   `)}`;
        }
        return `${prefix}${formatCommandOutput(item, '')}`;
      })
      .join('\n');
  }
  return `${indent}${JSON.stringify(value, null, 2)}`;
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

  const [pattern, setPattern] = useState('*');
  const [keys, setKeys] = useState<RedisKeySummary[]>([]);
  const [cursor, setCursor] = useState('0');
  const [scanning, setScanning] = useState(false);
  const [scanElapsedMs, setScanElapsedMs] = useState<number | null>(null);

  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [keyDetail, setKeyDetail] = useState<RedisKeyDetail | null>(null);
  const [loadingKey, setLoadingKey] = useState(false);
  const [keyError, setKeyError] = useState<string | null>(null);

  const [commandInput, setCommandInput] = useState('');
  const [runningCommand, setRunningCommand] = useState(false);
  const [consoleLog, setConsoleLog] = useState<ConsoleEntry[]>([]);
  const [history, setHistory] = useState<string[]>([]);
  const [historyIndex, setHistoryIndex] = useState<number>(-1);
  const nextEntryId = useRef(1);

  const connectionParam = searchParams.get('connection');

  const scanKeys = useCallback(
    async (connectionId: number, matchPattern: string, nextCursor = '0', append = false) => {
      setScanning(true);
      setInfoError(null);
      try {
        const res = await api.redis.keys(connectionId, matchPattern, nextCursor, 100);
        setCursor(res.cursor);
        setScanElapsedMs(res.elapsedMs);
        setKeys((current) => {
          if (!append) return res.keys;
          const seen = new Set(current.map((item) => item.key));
          return [...current, ...res.keys.filter((item) => !seen.has(item.key))];
        });
      } catch (err) {
        setInfoError(err instanceof Error ? err.message : t('Could not scan keys', 'No se pudieron escanear las claves'));
      } finally {
        setScanning(false);
      }
    },
    [t],
  );

  const inspectKey = useCallback(async (connectionId: number, key: string) => {
    setSelectedKey(key);
    setLoadingKey(true);
    setKeyError(null);
    try {
      const detail = await api.redis.key(connectionId, key);
      setKeyDetail(detail);
    } catch (err) {
      setKeyDetail(null);
      setKeyError(err instanceof Error ? err.message : t('Could not load key value', 'No se pudo cargar el valor de la clave'));
    } finally {
      setLoadingKey(false);
    }
  }, [t]);

  const loadConnection = useCallback(
    async (connectionId: number, matchPattern = '*') => {
      setSelectedConnectionId(connectionId);
      setSelectedKey(null);
      setKeyDetail(null);
      setKeyError(null);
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
        setInfoError(err instanceof Error ? err.message : t('Could not connect to Redis', 'No se pudo conectar a Redis'));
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
          setInfoError(err instanceof Error ? err.message : t('Could not load Redis connections', 'No se pudieron cargar las conexiones de Redis'));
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

  const activeConnection = useMemo(
    () => connections.find((item) => item.id === selectedConnectionId) ?? null,
    [connections, selectedConnectionId],
  );

  const copyDetailValue = async () => {
    if (!keyDetail) return;
    const text =
      typeof keyDetail.value === 'string'
        ? tryPrettyJson(keyDetail.value)
        : JSON.stringify(keyDetail.value, null, 2);
    try {
      await navigator.clipboard.writeText(text);
      ui.toast(t('Value copied', 'Valor copiado'), 'ok');
    } catch {
      ui.toast(t('Could not copy value', 'No se pudo copiar el valor'), 'danger');
    }
  };

  const executeCommand = async () => {
    const trimmed = commandInput.trim();
    if (!trimmed || !selectedConnectionId || runningCommand) return;

    const firstToken = trimmed.split(/\s+/, 1)[0]?.toUpperCase() ?? '';
    if (DESTRUCTIVE_COMMANDS.has(firstToken)) {
      const ok = await ui.confirm({
        title: t('Run {command}?', '¿Ejecutar {command}?', { command: firstToken }),
        message: t('You are about to execute "{command}" on "{connection}".', 'Vas a ejecutar "{command}" en "{connection}".', {
          command: trimmed,
          connection: activeConnection?.name ?? 'Redis',
        }),
        confirmLabel: t('Run {command}', 'Ejecutar {command}', { command: firstToken }),
        danger: true,
      });
      if (!ok) return;
    }

    setRunningCommand(true);
    setHistory((current) => [trimmed, ...current.filter((item) => item !== trimmed)].slice(0, 50));
    setHistoryIndex(-1);

    try {
      const res = await api.redis.command(selectedConnectionId, trimmed);
      setConsoleLog((current) => [
        {
          id: nextEntryId.current++,
          input: trimmed,
          output: formatCommandOutput(res.result),
          error: false,
          elapsedMs: res.elapsedMs,
        },
        ...current.slice(0, 29),
      ]);
      setCommandInput('');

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
      const message = err instanceof Error ? err.message : t('Command failed', 'El comando falló');
      setConsoleLog((current) => [
        {
          id: nextEntryId.current++,
          input: trimmed,
          output: message,
          error: true,
          elapsedMs: null,
        },
        ...current.slice(0, 29),
      ]);
    } finally {
      setRunningCommand(false);
    }
  };

  const handleConsoleKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'ArrowUp') {
      if (history.length === 0) return;
      event.preventDefault();
      const next = Math.min(historyIndex + 1, history.length - 1);
      setHistoryIndex(next);
      setCommandInput(history[next] ?? '');
    } else if (event.key === 'ArrowDown') {
      if (historyIndex <= 0) {
        setHistoryIndex(-1);
        setCommandInput('');
      } else {
        event.preventDefault();
        const next = historyIndex - 1;
        setHistoryIndex(next);
        setCommandInput(history[next] ?? '');
      }
    }
  };

  return (
    <div className="redis-page">
      <PageHeader
        icon="redis"
        title="Redis"
        subtitle={t('Key browser, value inspector, and command console.', 'Explorador de claves, inspector de valores y consola de comandos.')}
        actions={
          <>
            {activeConnection?.readOnly && (
              <span className="badge badge-warn">{t('Read-only', 'Solo lectura')}</span>
            )}
            {info && (
              <span className="pill pill-ok">
                {t('Connected · {latency} ms', 'Conectado · {latency} ms', { latency: info.latencyMs })}
              </span>
            )}
            {infoError && !info && <span className="pill pill-bad">{t('Disconnected', 'Desconectado')}</span>}
            <Link className="btn" to="/settings">
              {t('Manage connections', 'Gestionar conexiones')}
            </Link>
            {selectedConnectionId && (
              <button
                className="btn"
                type="button"
                disabled={loadingInfo || scanning}
                onClick={() => void loadConnection(selectedConnectionId, pattern)}
              >
                {t('Refresh', 'Actualizar')}
              </button>
            )}
          </>
        }
      />

      {loadingConnections ? (
        <div className="card">
          <Skeleton lines={4} />
        </div>
      ) : connections.length === 0 ? (
        <EmptyState
          icon="redis"
          title={t('No Redis connections configured', 'No hay conexiones de Redis configuradas')}
          description={t('Add a local, staging, or production Redis connection in Settings to browse keys, inspect values, and run commands.', 'Añade una conexión de Redis local, de staging o de producción en Ajustes para explorar claves, inspeccionar valores y ejecutar comandos.')}
          action={
            <Link className="btn btn-primary" to="/settings">
              {t('Add Redis connection', 'Añadir conexión de Redis')}
            </Link>
          }
        />
      ) : (
        <>
          <div className="toolbar">
            <div className="toolbar-group">
              <label className="field">
                <span>{t('Connection', 'Conexión')}</span>
                <select
                  value={selectedConnectionId ?? ''}
                  onChange={(event) => {
                    const nextId = Number(event.target.value);
                    if (!Number.isInteger(nextId)) return;
                    setSearchParams({ connection: String(nextId) }, { replace: true });
                    void loadConnection(nextId, pattern);
                  }}
                >
                  {connections.map((conn) => (
                    <option key={conn.id} value={conn.id}>
                      {conn.name} ({conn.host}:{conn.port}/{conn.db})
                      {conn.readOnly ? ` · ${t('read-only', 'solo lectura')}` : ''}
                    </option>
                  ))}
                </select>
              </label>

              <form
                className="redis-pattern-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  if (selectedConnectionId) {
                    void scanKeys(selectedConnectionId, pattern, '0', false);
                  }
                }}
              >
                <label className="field grow">
                  <span>{t('Key pattern (SCAN MATCH)', 'Patrón de claves (SCAN MATCH)')}</span>
                  <input
                    value={pattern}
                    placeholder={t('* or user:*', '* o user:*')}
                    onChange={(event) => setPattern(event.target.value)}
                  />
                </label>
                <button
                  className="btn btn-primary"
                  type="submit"
                  disabled={scanning || !selectedConnectionId}
                >
                  {scanning ? t('Scanning…', 'Escaneando…') : t('Scan', 'Escanear')}
                </button>
              </form>
            </div>
          </div>

          {infoError && <div className="alert mt">{infoError}</div>}

          <section className="http-card redis-console mt">
            <div className="redis-panel-head">
              <h2>{t('Command Console', 'Consola de comandos')}</h2>
              <div className="redis-inspector-actions">
                <span className="sql-hint">{t('↑↓ history · quotes supported', '↑↓ historial · comillas admitidas')}</span>
                {consoleLog.length > 0 && (
                  <button
                    className="btn btn-sm"
                    type="button"
                    onClick={() => setConsoleLog([])}
                  >
                    {t('Clear', 'Limpiar')}
                  </button>
                )}
              </div>
            </div>

            <form
              className="redis-console-form"
              onSubmit={(event) => {
                event.preventDefault();
                void executeCommand();
              }}
            >
              <span className="redis-console-prompt" aria-hidden="true">
                &gt;
              </span>
              <input
                className="redis-console-input"
                value={commandInput}
                placeholder='SET asd 123  ·  GET asd  ·  HSET user:1 name "Ada"  ·  DEL asd'
                disabled={!selectedConnectionId || runningCommand}
                onChange={(event) => setCommandInput(event.target.value)}
                onKeyDown={handleConsoleKeyDown}
              />
              <button
                className="btn btn-primary"
                type="submit"
                disabled={!selectedConnectionId || runningCommand || !commandInput.trim()}
              >
                {runningCommand ? t('Running…', 'Ejecutando…') : t('Run', 'Ejecutar')}
              </button>
            </form>

            {consoleLog.length > 0 && (
              <div className="redis-console-log">
                {consoleLog.map((entry) => (
                  <div
                    key={entry.id}
                    className={`redis-console-entry${entry.error ? ' is-error' : ''}`}
                  >
                    <div className="redis-console-entry-head">
                      <code className="redis-console-cmd">&gt; {entry.input}</code>
                      <div className="redis-console-entry-meta">
                        {entry.elapsedMs !== null && <span>{entry.elapsedMs} ms</span>}
                        <button
                          type="button"
                          className="link-btn"
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(entry.output);
                              ui.toast(t('Output copied', 'Salida copiada'), 'ok');
                            } catch {
                              // clipboard unavailable
                            }
                          }}
                        >
                          {t('Copy', 'Copiar')}
                        </button>
                      </div>
                    </div>
                    <pre className="redis-console-output">{entry.output}</pre>
                  </div>
                ))}
              </div>
            )}
          </section>

          <div className="redis-layout mt">
            <section className="http-card redis-keys-panel">
              <div className="redis-panel-head">
                <h2>{t('Keys', 'Claves')}</h2>
                <span className="sql-hint">
                  {t('{count} loaded', '{count} cargadas', { count: keys.length })}
                  {scanElapsedMs !== null ? ` · ${scanElapsedMs} ms` : ''}
                  {cursor !== '0' ? t(' · more available', ' · hay más disponibles') : ''}
                </span>
              </div>

              <div className="redis-key-list">
                {keys.map((item) => (
                  <button
                    key={item.key}
                    type="button"
                    className={`redis-key-row${selectedKey === item.key ? ' is-active' : ''}`}
                    onClick={() => {
                      if (selectedConnectionId) void inspectKey(selectedConnectionId, item.key);
                    }}
                  >
                    <span className={`badge badge-${TYPE_TONE[item.type] ?? 'neutral'}`}>
                      {item.type}
                    </span>
                    <span className="redis-key-name" title={item.key}>
                      {item.key}
                    </span>
                    <span className="redis-key-ttl">{formatTtl(item.ttl, t)}</span>
                  </button>
                ))}
                {!scanning && keys.length === 0 && (
                  <p className="http-empty">
                    {t('No keys matched “{pattern}”.', 'Ninguna clave coincide con “{pattern}”.', {
                      pattern: pattern || '*',
                    })}
                  </p>
                )}
              </div>

              {cursor !== '0' && selectedConnectionId && (
                <div className="redis-load-more">
                  <button
                    className="btn btn-sm"
                    type="button"
                    disabled={scanning}
                    onClick={() => void scanKeys(selectedConnectionId, pattern, cursor, true)}
                  >
                    {scanning ? t('Loading…', 'Cargando…') : t('Load more keys', 'Cargar más claves')}
                  </button>
                </div>
              )}
            </section>

            <section className="http-card redis-inspector">
              <div className="http-response-head">
                <div className="redis-inspector-title">
                  <h2>{selectedKey ?? t('Inspector', 'Inspector')}</h2>
                  {keyDetail && (
                    <div className="http-response-meta">
                      <span className={`badge badge-${TYPE_TONE[keyDetail.type] ?? 'neutral'}`}>
                        {keyDetail.type}
                      </span>
                      <span>
                        {t('TTL: {ttl}', 'TTL: {ttl}', { ttl: formatTtl(keyDetail.ttl, t) })}
                      </span>
                      {keyDetail.length !== null && (
                        <span>{t('size: {size}', 'tamaño: {size}', { size: keyDetail.length })}</span>
                      )}
                      {keyDetail.memoryBytes !== null && (
                        <span>
                          {t('mem: {size}', 'mem: {size}', { size: formatBytes(keyDetail.memoryBytes) })}
                        </span>
                      )}
                    </div>
                  )}
                </div>
                {keyDetail && selectedConnectionId && selectedKey && (
                  <div className="redis-inspector-actions">
                    <button
                      className="btn btn-sm"
                      type="button"
                      onClick={() => void inspectKey(selectedConnectionId, selectedKey)}
                    >
                      {t('Reload', 'Recargar')}
                    </button>
                    <button
                      className="btn btn-sm"
                      type="button"
                      onClick={() => void copyDetailValue()}
                    >
                      {t('Copy', 'Copiar')}
                    </button>
                  </div>
                )}
              </div>

              {keyError && <div className="alert mt">{keyError}</div>}

              {loadingKey ? (
                <div className="mt">
                  <Skeleton lines={5} height={16} />
                </div>
              ) : !keyDetail ? (
                <EmptyState
                  icon="redis"
                  title={t('No key selected', 'No hay ninguna clave seleccionada')}
                  description={t('Pick a key from the left list to inspect its type, TTL, and value.', 'Selecciona una clave de la lista de la izquierda para inspeccionar su tipo, TTL y valor.')}
                />
              ) : (
                <div className="redis-value-wrap">
                  {keyDetail.truncated && (
                    <p className="sql-hint">{t('Value truncated for display.', 'Valor truncado para su visualización.')}</p>
                  )}

                  {keyDetail.type === 'string' && typeof keyDetail.value === 'string' && (
                    <pre className="http-response-body">{tryPrettyJson(keyDetail.value)}</pre>
                  )}

                  {keyDetail.type === 'hash' && Array.isArray(keyDetail.value) && (
                    <div className="table-wrap">
                      <table className="table">
                        <thead>
                          <tr>
                            <th>{t('Field', 'Campo')}</th>
                            <th>{t('Value', 'Valor')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(keyDetail.value as { field: string; value: string }[]).map((row) => (
                            <tr key={row.field}>
                              <td className="strong">{row.field}</td>
                              <td className="mono">{row.value}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {(keyDetail.type === 'list' || keyDetail.type === 'set') &&
                    Array.isArray(keyDetail.value) && (
                      <div className="table-wrap">
                        <table className="table">
                          <thead>
                            <tr>
                              <th>#</th>
                              <th>{t('Value', 'Valor')}</th>
                            </tr>
                          </thead>
                          <tbody>
                            {(keyDetail.value as string[]).map((item, idx) => (
                              <tr key={`${idx}-${item}`}>
                                <td className="dim">{idx}</td>
                                <td className="mono">{item}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}

                  {keyDetail.type === 'zset' && Array.isArray(keyDetail.value) && (
                    <div className="table-wrap">
                      <table className="table">
                        <thead>
                          <tr>
                            <th>{t('Member', 'Miembro')}</th>
                            <th>{t('Score', 'Puntuación')}</th>
                          </tr>
                        </thead>
                        <tbody>
                          {(keyDetail.value as { member: string; score: string }[]).map((row) => (
                            <tr key={row.member}>
                              <td className="mono">{row.member}</td>
                              <td className="strong">{row.score}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {keyDetail.type === 'stream' && Array.isArray(keyDetail.value) && (
                    <div className="redis-stream-list">
                      {(
                        keyDetail.value as {
                          id: string;
                          fields: { key: string; value: string }[];
                        }[]
                      ).map((entry) => (
                        <div className="redis-stream-entry" key={entry.id}>
                          <code>{entry.id}</code>
                          <div className="http-response-headers">
                            {entry.fields.map((field, index) => (
                              <div key={`${entry.id}-${field.key}-${index}`}>
                                <span>{field.key}</span>
                                <code>{field.value}</code>
                              </div>
                            ))}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {!['string', 'hash', 'list', 'set', 'zset', 'stream'].includes(keyDetail.type) && (
                    <pre className="http-response-body">
                      {typeof keyDetail.value === 'string'
                        ? keyDetail.value
                        : JSON.stringify(keyDetail.value, null, 2)}
                    </pre>
                  )}
                </div>
              )}
            </section>
          </div>
        </>
      )}

      <p className="terminal-hint">
        {t('Key scanning uses non-blocking ', 'El escaneo de claves usa ')}<code>SCAN</code>
        {t('. You can enable read-only mode per connection in ', '. Puedes activar el modo de solo lectura por conexión en ')}
        <Link className="inline-link" to="/settings">
          {t('Settings', 'Ajustes')}
        </Link>
        .
      </p>
    </div>
  );
}
