import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { PageHeader } from '../components';
import CodeEditor, { type SqlCompletionSchema } from '../CodeEditor';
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
  const [searchParams, setSearchParams] = useSearchParams();
  const [connections, setConnections] = useState<DbConnection[]>([]);
  const [configSchema, setConfigSchema] = useState<SqlSchema | null>(null);
  const [selection, setSelection] = useState('config');
  const [schema, setSchema] = useState<SqlSchema | null>(null);
  const [loadingSchema, setLoadingSchema] = useState(true);
  const [schemaError, setSchemaError] = useState<string | null>(null);
  const [initialized, setInitialized] = useState(false);

  const queryParam = searchParams.get('query');
  const connectionParam = searchParams.get('connection');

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
    label: 'Local configuration',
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
        if (!configSchema) throw new Error('Could not read the local configuration.');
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
      setSchemaError(err instanceof Error ? err.message : 'Could not read the schema');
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

        const requestedQueryId = queryParam ? Number(queryParam) : null;
        const requestedConnId = connectionParam ? String(connectionParam) : null;

        const targetQuery =
          requestedQueryId && queryList.some((item) => item.id === requestedQueryId)
            ? queryList.find((item) => item.id === requestedQueryId) ?? null
            : !requestedConnId
              ? queryList[0] ?? null
              : null;

        if (targetQuery) {
          const detail = await api.sql.queries.get(targetQuery.id);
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
              setSchemaError(err instanceof Error ? err.message : 'Could not read the saved connection');
            } finally {
              if (alive) setLoadingSchema(false);
            }
          }
          setInitialized(true);
          return;
        }

        if (
          requestedConnId &&
          connectionList.some((connection) => String(connection.id) === requestedConnId)
        ) {
          try {
            const next = await api.sql.connectionSchema(Number(requestedConnId));
            if (!alive) return;
            setSelection(requestedConnId);
            setSchema(next);
          } catch (err) {
            if (!alive) return;
            setSelection('config');
            setSchema(local);
            setSchemaError(err instanceof Error ? err.message : 'Could not read the connection');
          } finally {
            if (alive) {
              setLoadingSchema(false);
              setInitialized(true);
            }
          }
          return;
        }

        setSelection('config');
        setSchema(local);
        setLoadingSchema(false);
        setInitialized(true);
        const first = config.tables.find((table) => table.name === 'app_settings') ?? config.tables[0];
        if (first) {
          const initial = `SELECT * FROM ${quoteIdentifier(first.name, 'sqlite')} LIMIT 100;`;
          setSql(initial);
          setResult(await api.sql.query(initial, 200));
        }
      } catch (err) {
        if (alive) {
          setError(err instanceof Error ? err.message : 'Could not open the local database');
          setLoadingSchema(false);
          setInitialized(true);
        }
      }
    };

    void load();
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (!initialized) return;
    if (queryParam) {
      const id = Number(queryParam);
      if (Number.isInteger(id) && id !== selectedQueryId) {
        void loadSavedQuery(id);
      }
      return;
    }
    if (connectionParam && connectionParam !== selection) {
      const exists =
        connectionParam === 'config' ||
        connections.some((connection) => String(connection.id) === connectionParam);
      if (exists) {
        void selectConnection(connectionParam);
      }
    }
  }, [queryParam, connectionParam, initialized]);

  useEffect(() => {
    if (!saveMessage) return;
    const timer = window.setTimeout(() => setSaveMessage(null), 2200);
    return () => window.clearTimeout(timer);
  }, [saveMessage]);

  useEffect(() => {
    try {
      localStorage.setItem('xj-sql-panel-collapsed', panelCollapsed ? '1' : '0');
    } catch {
      // no localStorage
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
      setError(err instanceof Error ? err.message : 'Could not format the query');
    }
  };

  const run = async (text = sql) => {
    setRunning(true);
    setError(null);
    try {
      setResult(await execute(selection, text, limit));
    } catch (err) {
      setResult(null);
      setError(err instanceof Error ? err.message : 'Could not run the query');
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

  const sqlCompletionSchema = useMemo<SqlCompletionSchema | null>(
    () => (schema ? { dialect: schema.kind, tables: schema.tables } : null),
    [schema],
  );

  const selectConnection = async (value: string) => {
    if (value === selection) return;
    setResult(null);
    setError(null);
    setSearchParams({}, { replace: true });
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
      setError(err instanceof Error ? err.message : 'Could not open the query');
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
      setError('Write a query before saving.');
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
      setSaveMessage('Saved');
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the query');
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
      setSaveMessage('Duplicated');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not duplicate the query');
    }
  };

  const removeQuery = async (query: SavedSqlQuerySummary) => {
    if (!window.confirm(`Delete the query "${query.name}"?`)) return;
    try {
      await api.sql.queries.remove(query.id);
      const remaining = queries.filter((item) => item.id !== query.id);
      setQueries(remaining);
      if (selectedQueryId === query.id) {
        if (remaining[0]) await loadSavedQuery(remaining[0].id);
        else newQuery();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the query');
    }
  };

  const createFolder = async (parentId: number | null) => {
    const name = window.prompt(parentId ? 'Subfolder name' : 'Folder name')?.trim();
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
      setError(err instanceof Error ? err.message : 'Could not create the folder');
    }
  };

  const renameFolder = async (folder: SqlQueryFolder) => {
    const name = window.prompt('New name', folder.name)?.trim();
    if (!name || name === folder.name) return;
    try {
      const updated = await api.sql.folders.update(folder.id, name);
      setQueryFolders((current) =>
        current.map((item) => (item.id === folder.id ? updated : item)),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not rename the folder');
    }
  };

  const duplicateFolder = async (folder: SqlQueryFolder) => {
    try {
      const copy = await api.sql.folders.duplicate(folder.id);
      setActiveFolderId(copy.id);
      await refreshLists();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not duplicate the folder');
    }
  };

  const removeFolder = async (folder: SqlQueryFolder) => {
    if (!window.confirm(`Delete the folder "${folder.name}" and all its queries?`)) return;
    try {
      await api.sql.folders.remove(folder.id);
      setActiveFolderId(null);
      const list = await refreshLists();
      if (selectedQueryId && !list.some((item) => item.id === selectedQueryId)) newQuery();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not delete the folder');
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
    if (key === 'config') return 'Local configuration';
    return connections.find((connection) => String(connection.id) === key)?.name ?? 'Deleted connection';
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
        title="Duplicate query"
        onClick={() => void duplicateQuery(query)}
      >
        ⧉
      </button>
      <button
        className="http-saved-delete"
        type="button"
        title="Delete query"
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
                  aria-label={isExpanded ? 'Collapse folder' : 'Expand folder'}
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
                  <button type="button" title="New subfolder" onClick={() => void createFolder(folder.id)}>
                    +
                  </button>
                  <button type="button" title="Duplicate" onClick={() => void duplicateFolder(folder)}>
                    ⧉
                  </button>
                  <button type="button" title="Rename" onClick={() => void renameFolder(folder)}>
                    ✎
                  </button>
                  <button type="button" title="Delete" onClick={() => void removeFolder(folder)}>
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
        subtitle="Read-only queries against your connections."
        actions={
          <>
            {saveMessage && <span className="scratchpad-status">{saveMessage}</span>}
            <button
              className="btn"
              type="button"
              onClick={() => setPanelCollapsed((value) => !value)}
            >
              {panelCollapsed ? 'Show panel' : 'Hide panel'}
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
                + Folder
              </button>
            </div>
            <div className="http-saved-list">
              {renderTree(null, 0)}
              {queries.length === 0 && queryFolders.length === 0 && (
                <p className="http-empty">No saved queries.</p>
              )}
            </div>
          </aside>
        )}

        <div className="http-main">
          <section className="settings-block">
            <div className="settings-block-head settings-block-head-row">
              <div>
                <h2>Connection</h2>
                <p>
                  {schema
                    ? `${schema.kind} · ${schema.path ?? schema.label}`
                    : 'Choose a saved connection.'}
                </p>
              </div>
              <Link className="inline-link" to="/settings">
                Manage connections
              </Link>
            </div>

            <label className="field sql-connection-select">
              <span>Connection</span>
              <select
                value={selection}
                disabled={loadingSchema}
                onChange={(event) => void selectConnection(event.target.value)}
              >
                <option value="config">Local configuration (SQLite)</option>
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
              {loadingSchema && <span className="sql-hint">Reading schema…</span>}
              {!loadingSchema && schema?.tables.length === 0 && (
                <span className="sql-hint">No visible tables.</span>
              )}
            </div>
          </section>

          <section className="sql-editor-block">
            <div className="sql-editor-head">
              <span>Query</span>
              <div className="sql-editor-tools">
                <button className="btn btn-sm" type="button" onClick={formatQuery}>
                  Format
                </button>
                <span className="sql-hint">Ctrl+Space autocomplete · Ctrl+Enter to run</span>
              </div>
            </div>

            <div className="sql-save-row">
              <input
                className="http-name"
                value={queryName}
                maxLength={200}
                placeholder="Name to save"
                onChange={(event) => setQueryName(event.target.value)}
              />
              <select
                className="http-folder-select"
                value={queryFolderId ?? ''}
                title="Folder"
                onChange={(event) => {
                  const value = event.target.value ? Number(event.target.value) : null;
                  setQueryFolderId(value);
                  setActiveFolderId(value);
                }}
              >
                <option value="">No folder</option>
                {flattenedFolders.map(({ folder, depth }) => (
                  <option key={folder.id} value={folder.id}>
                    {'— '.repeat(depth)}
                    {folder.name}
                  </option>
                ))}
              </select>
              <button className="btn" type="button" onClick={() => void saveQuery()}>
                {selectedQueryId ? 'Save changes' : 'Save query'}
              </button>
            </div>

            <CodeEditor
              language="sql"
              sqlSchema={sqlCompletionSchema}
              value={sql}
              onChange={setSql}
              onRun={() => void run()}
              placeholderText="SELECT * FROM table LIMIT 100;"
            />
            <div className="sql-actions">
              <label className="field sql-limit">
                <span>Limit</span>
                <select value={limit} onChange={(event) => setLimit(Number(event.target.value))}>
                  {LIMITS.map((value) => (
                    <option key={value} value={value}>
                      {value} rows
                    </option>
                  ))}
                </select>
              </label>
              <button className="btn btn-primary" type="button" onClick={() => void run()} disabled={running}>
                {running ? 'Running…' : 'Run'}
              </button>
            </div>
          </section>

          {error && <div className="alert">{error}</div>}

          <section className="sql-result">
            <div className="sql-result-head">
              <h2>Result</h2>
              {result && (
                <span className="sql-hint">
                  {result.rows.length} row(s) · {result.elapsedMs} ms
                  {result.truncated ? ' · truncated' : ''}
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
                              className={value === null || value === '[hidden]' ? 'sql-null' : 'mono'}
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
                {result.rows.length === 0 && <p className="table-empty">The query returned no rows.</p>}
              </div>
            ) : (
              <p className="connection-empty">
                {running ? 'Running…' : 'Choose a table or write a query to get started.'}
              </p>
            )}
          </section>

          <p className="terminal-hint">
            Connections are queried in read-only mode. Sensitive columns in the configuration
            file are shown as <code>[hidden]</code>. Manage connections in{' '}
            <Link className="inline-link" to="/settings">
              Settings
            </Link>
            .
          </p>
        </div>
      </div>
    </>
  );
}
