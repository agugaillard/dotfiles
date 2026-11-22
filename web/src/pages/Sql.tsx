import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { PageHeader } from '../components';
import CodeEditor from '../CodeEditor';
import { format as formatSql } from 'sql-formatter';
import {
  api,
  type DbConnection,
  type SavedSqlQuerySummary,
  type SqliteQueryResult,
  type SqliteTable,
  type SqlQueryFolder,
  type SqlSchema,
} from '../lib/api';

const DEFAULT_SQL = 'SELECT name, type FROM sqlite_master ORDER BY name;';
const LIMITS = [100, 200, 500, 1000];

function quoteIdentifier(name: string, kind: SqlSchema['kind']): string {
  if (kind === 'postgres' && name.includes('.')) {
    return name
      .split('.')
      .map((part) => `"${part.replaceAll('"', '""')}"`)
      .join('.');
  }
  if (kind === 'mysql') return `\`${name.replaceAll('`', '``')}\``;
  return `"${name.replaceAll('"', '""')}"`;
}

function cellValue(value: unknown): string {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export default function Sql() {
  const [connections, setConnections] = useState<DbConnection[]>([]);
  const [configSchema, setConfigSchema] = useState<SqlSchema | null>(null);
  const [selection, setSelection] = useState('config');
  const [schema, setSchema] = useState<SqlSchema | null>(null);
  const [loadingSchema, setLoadingSchema] = useState(true);
  const [schemaError, setSchemaError] = useState<string | null>(null);

  const [queries, setQueries] = useState<SavedSqlQuerySummary[]>([]);
  const [queryFolders, setQueryFolders] = useState<SqlQueryFolder[]>([]);
  const [expanded, setExpanded] = useState<Set<number>>(new Set());
  const [activeFolderId, setActiveFolderId] = useState<number | null>(null);
  const [selectedQueryId, setSelectedQueryId] = useState<number | null>(null);
  const [queryName, setQueryName] = useState('');
  const [queryFolderId, setQueryFolderId] = useState<number | null>(null);
  const [panelCollapsed, setPanelCollapsed] = useState(() => {
    try {
      return localStorage.getItem('xj-sql-panel-collapsed') === '1';
    } catch {
      return false;
    }
  });

  const [sql, setSql] = useState(DEFAULT_SQL);
  const [limit, setLimit] = useState(200);
  const [result, setResult] = useState<SqliteQueryResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  const [saveMessage, setSaveMessage] = useState<string | null>(null);

  const buildConfigSchema = (info: Awaited<ReturnType<typeof api.sql.config>>): SqlSchema => ({
    kind: 'sqlite',
    label: 'Configuración local',
    path: info.path,
    readOnly: true,
    tables: info.tables,
  });

  const execute = async (target: string, text: string, maxRows: number) => {
    if (target === 'config') return api.sql.query(text, maxRows);
    return api.sql.connectionQuery(Number(target), text, maxRows);
  };

  const loadSchemaOnly = async (key: string) => {
    setLoadingSchema(true);
    setSchemaError(null);
    try {
      if (key === 'config') {
        if (!configSchema) throw new Error('No pude leer la configuración local.');
        setSchema(configSchema);
        setSelection('config');
        return;
      }
      const next = await api.sql.connectionSchema(Number(key));
      setSchema(next);
      setSelection(key);
    } catch (err) {
      setSchema(null);
      setSelection(key);
      setSchemaError(err instanceof Error ? err.message : 'No pude leer el esquema');
    } finally {
      setLoadingSchema(false);
    }
  };

  const refreshLists = async () => {
    const [list, folderList] = await Promise.all([
      api.sql.queries.list(),
      api.sql.folders.list(),
    ]);
    setQueries(list);
    setQueryFolders(folderList);
    setExpanded((current) => {
      const next = new Set(current);
      for (const folder of folderList) next.add(folder.id);
      return next;
    });
    return list;
  };

  useEffect(() => {
    let alive = true;

    const load = async () => {
      try {
        const [config, connectionList, queryList, folderList] = await Promise.all([
          api.sql.config(),
          api.settings.connections.list(),
          api.sql.queries.list(),
          api.sql.folders.list(),
        ]);
        if (!alive) return;

        const local = buildConfigSchema(config);
        setConnections(connectionList);
        setConfigSchema(local);
        setQueries(queryList);
        setQueryFolders(folderList);
        setExpanded(new Set(folderList.map((folder) => folder.id)));

        if (queryList[0]) {
          const detail = await api.sql.queries.get(queryList[0].id);
          if (!alive) return;
          setSelectedQueryId(detail.id);
          setQueryName(detail.name);
          setQueryFolderId(detail.folderId);
          setActiveFolderId(detail.folderId);
          setSql(detail.query);

          const exists =
            detail.connectionKey === 'config' ||
            connectionList.some((connection) => String(connection.id) === detail.connectionKey);
          const key = exists ? detail.connectionKey : 'config';
          if (key === 'config') {
            setSelection('config');
            setSchema(local);
            setLoadingSchema(false);
          } else {
            try {
              const next = await api.sql.connectionSchema(Number(key));
              if (!alive) return;
              setSelection(key);
              setSchema(next);
            } catch (err) {
              if (!alive) return;
              setSelection('config');
              setSchema(local);
              setSchemaError(err instanceof Error ? err.message : 'No pude leer la conexión guardada');
            } finally {
              if (alive) setLoadingSchema(false);
            }
          }
          return;
        }

        setSelection('config');
        setSchema(local);
        setLoadingSchema(false);
        const first = config.tables.find((table) => table.name === 'app_settings') ?? config.tables[0];
        if (first) {
          const initial = `SELECT * FROM ${quoteIdentifier(first.name, 'sqlite')} LIMIT 100;`;
          setSql(initial);
          setResult(await api.sql.query(initial, 200));
        }
      } catch (err) {
        if (alive) {
          setError(err instanceof Error ? err.message : 'No pude abrir la base local');
          setLoadingSchema(false);
        }
      }
    };

    void load();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!saveMessage) return;
    const timer = window.setTimeout(() => setSaveMessage(null), 2200);
    return () => window.clearTimeout(timer);
  }, [saveMessage]);

  useEffect(() => {
    try {
      localStorage.setItem('xj-sql-panel-collapsed', panelCollapsed ? '1' : '0');
    } catch {
      // sin localStorage
    }
  }, [panelCollapsed]);

  const formatQuery = () => {
    if (!sql.trim()) return;
    const dialect =
      schema?.kind === 'mysql' ? 'mysql' : schema?.kind === 'postgres' ? 'postgresql' : 'sqlite';
    try {
      setSql(formatSql(sql, { language: dialect }));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pude formatear la query');
    }
  };

  const run = async (text = sql) => {
    setRunning(true);
    setError(null);
    try {
      setResult(await execute(selection, text, limit));
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : 'No pude ejecutar la query');
    } finally {
      setRunning(false);
    }
  };

  const openTable = (table: SqliteTable) => {
    if (!schema) return;
    const next = `SELECT * FROM ${quoteIdentifier(table.name, schema.kind)} LIMIT 100;`;
    setSql(next);
    void run(next);
  };

  const selectConnection = async (value: string) => {
    if (value === selection) return;
    setResult(null);
    setError(null);
    await loadSchemaOnly(value);
  };

  const loadSavedQuery = async (id: number) => {
    try {
      const detail = await api.sql.queries.get(id);
      setSelectedQueryId(detail.id);
      setQueryName(detail.name);
      setQueryFolderId(detail.folderId);
      setActiveFolderId(detail.folderId);
      setSql(detail.query);
      setResult(null);
      setError(null);
      const exists =
        detail.connectionKey === 'config' ||
        connections.some((connection) => String(connection.id) === detail.connectionKey);
      await loadSchemaOnly(exists ? detail.connectionKey : 'config');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pude abrir la query');
    }
  };

  const newQuery = () => {
    setSelectedQueryId(null);
    setQueryName('');
    setQueryFolderId(activeFolderId);
    setSql('');
    setResult(null);
    setError(null);
  };

  const saveQuery = async () => {
    if (!sql.trim()) {
      setError('Escribí una query antes de guardar.');
      return;
    }
    const payload = {
      name: queryName.trim(),
      query: sql,
      connectionKey: selection,
      folderId: queryFolderId,
    };
    try {
      const data = selectedQueryId
        ? await api.sql.queries.update(selectedQueryId, payload)
        : await api.sql.queries.create(payload);
      setSelectedQueryId(data.id);
      setQueryName(data.name);
      setQueries((current) => {
        const summary = {
          id: data.id,
          name: data.name,
          connectionKey: data.connectionKey,
          folderId: data.folderId,
          updatedAt: data.updatedAt,
        };
        return current.some((item) => item.id === data.id)
          ? current.map((item) => (item.id === data.id ? summary : item))
          : [summary, ...current];
      });
      setSaveMessage('Guardada');
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pude guardar la query');
    }
  };

  const duplicateQuery = async (query: SavedSqlQuerySummary) => {
    try {
      const data = await api.sql.queries.duplicate(query.id);
      setQueries((current) => [
        {
          id: data.id,
          name: data.name,
          connectionKey: data.connectionKey,
          folderId: data.folderId,
          updatedAt: data.updatedAt,
        },
        ...current,
      ]);
      await loadSavedQuery(data.id);
      setSaveMessage('Duplicada');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pude duplicar la query');
    }
  };

  const removeQuery = async (query: SavedSqlQuerySummary) => {
    if (!window.confirm(`¿Eliminar la query "${query.name}"?`)) return;
    try {
      await api.sql.queries.remove(query.id);
      const remaining = queries.filter((item) => item.id !== query.id);
      setQueries(remaining);
      if (selectedQueryId === query.id) {
        if (remaining[0]) await loadSavedQuery(remaining[0].id);
        else newQuery();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pude eliminar la query');
    }
  };

  const createFolder = async (parentId: number | null) => {
    const name = window.prompt(parentId ? 'Nombre de la subcarpeta' : 'Nombre de la carpeta')?.trim();
    if (!name) return;
    try {
      const folder = await api.sql.folders.create(name, parentId);
      setQueryFolders((current) => [...current, folder]);
      setExpanded((current) => {
        const next = new Set(current);
        next.add(folder.id);
        if (parentId) next.add(parentId);
        return next;
      });
      setActiveFolderId(folder.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pude crear la carpeta');
    }
  };

  const renameFolder = async (folder: SqlQueryFolder) => {
    const name = window.prompt('Nuevo nombre', folder.name)?.trim();
    if (!name || name === folder.name) return;
    try {
      const updated = await api.sql.folders.update(folder.id, name);
      setQueryFolders((current) =>
        current.map((item) => (item.id === folder.id ? updated : item)),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pude renombrar la carpeta');
    }
  };

  const duplicateFolder = async (folder: SqlQueryFolder) => {
    try {
      const copy = await api.sql.folders.duplicate(folder.id);
      setActiveFolderId(copy.id);
      await refreshLists();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pude duplicar la carpeta');
    }
  };

  const removeFolder = async (folder: SqlQueryFolder) => {
    if (!window.confirm(`¿Eliminar la carpeta "${folder.name}" y todas sus queries?`)) return;
    try {
      await api.sql.folders.remove(folder.id);
      setActiveFolderId(null);
      const list = await refreshLists();
      if (selectedQueryId && !list.some((item) => item.id === selectedQueryId)) newQuery();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No pude eliminar la carpeta');
    }
  };

  const toggleFolder = (id: number) => {
    setExpanded((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const flattenedFolders = useMemo(() => {
    const result: { folder: SqlQueryFolder; depth: number }[] = [];
    const walk = (parentId: number | null, depth: number) => {
      for (const folder of queryFolders.filter((item) => item.parentId === parentId)) {
        result.push({ folder, depth });
        walk(folder.id, depth + 1);
      }
    };
    walk(null, 0);
    return result;
  }, [queryFolders]);

  const connectionLabel = (key: string) => {
    if (key === 'config') return 'Configuración local';
    return connections.find((connection) => String(connection.id) === key)?.name ?? 'Conexión eliminada';
  };

  const queryItem = (query: SavedSqlQuerySummary, depth: number) => (
    <div key={query.id} className={`http-saved${query.id === selectedQueryId ? ' is-active' : ''}`}>
      <button
        className="http-saved-main"
        type="button"
        style={{ paddingLeft: 8 + depth * 14 }}
        onClick={() => void loadSavedQuery(query.id)}
      >
        <span className="http-saved-text">
          <strong>{query.name}</strong>
          <small>{connectionLabel(query.connectionKey)}</small>
        </span>
      </button>
      <button
        className="http-saved-duplicate"
        type="button"
        title="Duplicar query"
        onClick={() => void duplicateQuery(query)}
      >
        ⧉
      </button>
      <button
        className="http-saved-delete"
        type="button"
        title="Eliminar query"
        onClick={() => void removeQuery(query)}
      >
        ✕
      </button>
    </div>
  );

  const renderTree = (parentId: number | null, depth: number) => (
    <>
      {queryFolders
        .filter((folder) => folder.parentId === parentId)
        .map((folder) => {
          const isExpanded = expanded.has(folder.id);
          return (
            <div key={folder.id}>
              <div
                className={`http-folder-row${activeFolderId === folder.id ? ' is-active' : ''}`}
                style={{ paddingLeft: 4 + depth * 14 }}
              >
                <button
                  className="http-folder-toggle"
                  type="button"
                  onClick={() => toggleFolder(folder.id)}
                  aria-label={isExpanded ? 'Contraer carpeta' : 'Expandir carpeta'}
                >
                  {isExpanded ? '▾' : '▸'}
                </button>
                <button
                  className="http-folder-main"
                  type="button"
                  onClick={() => {
                    setActiveFolderId(folder.id);
                    if (!isExpanded) toggleFolder(folder.id);
                  }}
                >
                  <span>{folder.name}</span>
                </button>
                <span className="http-folder-actions">
                  <button type="button" title="Nueva subcarpeta" onClick={() => void createFolder(folder.id)}>
                    +
                  </button>
                  <button type="button" title="Duplicar" onClick={() => void duplicateFolder(folder)}>
                    ⧉
                  </button>
                  <button type="button" title="Renombrar" onClick={() => void renameFolder(folder)}>
                    ✎
                  </button>
                  <button type="button" title="Eliminar" onClick={() => void removeFolder(folder)}>
                    ✕
                  </button>
                </span>
              </div>
              {isExpanded && renderTree(folder.id, depth + 1)}
            </div>
          );
        })}
      {queries.filter((query) => query.folderId === parentId).map((query) => queryItem(query, depth))}
    </>
  );

  return (
    <>
      <PageHeader
        icon="database"
        title="SQL"
        subtitle="Consultas de solo lectura sobre tus conexiones."
        actions={
          <>
            {saveMessage && <span className="scratchpad-status">{saveMessage}</span>}
            <button
              className="btn"
              type="button"
              onClick={() => setPanelCollapsed((value) => !value)}
            >
              {panelCollapsed ? 'Mostrar panel' : 'Ocultar panel'}
            </button>
          </>
        }
      />

      <div className={`http-layout${panelCollapsed ? ' is-collapsed' : ''}`}>
        {!panelCollapsed && (
          <aside className="http-list">
            <div className="http-list-head">
              <button className="btn btn-sm" type="button" onClick={newQuery}>
                + Query
              </button>
              <button className="btn btn-sm" type="button" onClick={() => void createFolder(activeFolderId)}>
                + Carpeta
              </button>
            </div>
            <div className="http-saved-list">
              {renderTree(null, 0)}
              {queries.length === 0 && queryFolders.length === 0 && (
                <p className="http-empty">No hay queries guardadas.</p>
              )}
            </div>
          </aside>
        )}

        <div className="http-main">
          <section className="settings-block">
            <div className="settings-block-head settings-block-head-row">
              <div>
                <h2>Conexión</h2>
                <p>
                  {schema
                    ? `${schema.kind} · ${schema.path ?? schema.label}`
                    : 'Elegí una conexión guardada.'}
                </p>
              </div>
              <Link className="inline-link" to="/settings">
                Administrar conexiones
              </Link>
            </div>

            <label className="field sql-connection-select">
              <span>Conexión</span>
              <select
                value={selection}
                disabled={loadingSchema}
                onChange={(event) => void selectConnection(event.target.value)}
              >
                <option value="config">Configuración local (SQLite)</option>
                {connections.map((connection) => (
                  <option key={connection.id} value={connection.id}>
                    {connection.name} · {connection.driver}
                  </option>
                ))}
              </select>
            </label>

            {schemaError && <div className="alert mt">{schemaError}</div>}

            <div className="sql-tables">
              {schema?.tables.map((table) => (
                <button
                  key={table.name}
                  type="button"
                  className="btn btn-sm"
                  title={table.columns.map((column) => `${column.name} ${column.type}`).join('\n')}
                  onClick={() => openTable(table)}
                >
                  {table.name}
                  {table.rows !== null && <span className="sql-table-count">{table.rows}</span>}
                </button>
              ))}
              {loadingSchema && <span className="sql-hint">Leyendo esquema…</span>}
              {!loadingSchema && schema?.tables.length === 0 && (
                <span className="sql-hint">No hay tablas visibles.</span>
              )}
            </div>
          </section>

          <section className="sql-editor-block">
            <div className="sql-editor-head">
              <span>Query</span>
              <div className="sql-editor-tools">
                <button className="btn btn-sm" type="button" onClick={formatQuery}>
                  Formatear
                </button>
                <span className="sql-hint">Ctrl+Enter para ejecutar</span>
              </div>
            </div>

            <div className="sql-save-row">
              <input
                className="http-name"
                value={queryName}
                maxLength={200}
                placeholder="Nombre para guardar"
                onChange={(event) => setQueryName(event.target.value)}
              />
              <select
                className="http-folder-select"
                value={queryFolderId ?? ''}
                title="Carpeta"
                onChange={(event) => {
                  const value = event.target.value ? Number(event.target.value) : null;
                  setQueryFolderId(value);
                  setActiveFolderId(value);
                }}
              >
                <option value="">Sin carpeta</option>
                {flattenedFolders.map(({ folder, depth }) => (
                  <option key={folder.id} value={folder.id}>
                    {'— '.repeat(depth)}
                    {folder.name}
                  </option>
                ))}
              </select>
              <button className="btn" type="button" onClick={() => void saveQuery()}>
                {selectedQueryId ? 'Guardar cambios' : 'Guardar query'}
              </button>
            </div>

            <CodeEditor
              language="sql"
              value={sql}
              onChange={setSql}
              onRun={() => void run()}
              placeholderText="SELECT * FROM tabla LIMIT 100;"
            />
            <div className="sql-actions">
              <label className="field sql-limit">
                <span>Límite</span>
                <select value={limit} onChange={(event) => setLimit(Number(event.target.value))}>
                  {LIMITS.map((value) => (
                    <option key={value} value={value}>
                      {value} filas
                    </option>
                  ))}
                </select>
              </label>
              <button className="btn btn-primary" type="button" onClick={() => void run()} disabled={running}>
                {running ? 'Ejecutando…' : 'Ejecutar'}
              </button>
            </div>
          </section>

          {error && <div className="alert">{error}</div>}

          <section className="sql-result">
            <div className="sql-result-head">
              <h2>Resultado</h2>
              {result && (
                <span className="sql-hint">
                  {result.rows.length} fila(s) · {result.elapsedMs} ms
                  {result.truncated ? ' · truncado' : ''}
                </span>
              )}
            </div>

            {result && result.columns.length > 0 ? (
              <div className="table-wrap sql-result-table">
                <table className="table">
                  <thead>
                    <tr>
                      {result.columns.map((column) => (
                        <th key={column}>{column}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {result.rows.map((row, index) => (
                      <tr key={index}>
                        {result.columns.map((column) => {
                          const value = row[column];
                          return (
                            <td
                              key={column}
                              className={value === null || value === '[oculto]' ? 'sql-null' : 'mono'}
                              title={cellValue(value)}
                            >
                              {cellValue(value)}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {result.rows.length === 0 && <p className="table-empty">La query no devolvió filas.</p>}
              </div>
            ) : (
              <p className="connection-empty">
                {running ? 'Ejecutando…' : 'Elegí una tabla o escribí una query para empezar.'}
              </p>
            )}
          </section>

          <p className="terminal-hint">
            Las conexiones se consultan en modo lectura. Las columnas sensibles del archivo de
            configuración se muestran como <code>[oculto]</code>. Administrá las conexiones en{' '}
            <Link className="inline-link" to="/settings">
              Ajustes
            </Link>
            .
          </p>
        </div>
      </div>
    </>
  );
}
